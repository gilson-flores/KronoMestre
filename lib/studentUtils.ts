import { StudentUser, Activity, ActivitySubmission, ActivityQuestion } from './types';

export const DEFAULT_TURMAS: string[] = ["101", "102", "103", "104", "105", "106", "201", "202", "203", "204", "301", "302"];

export function getYearFromTurma(turma: string): number {
  if (!turma) return 999;
  const t = turma.trim();
  const match = t.match(/^([1-9])/);
  if (match) {
    return parseInt(match[1], 10);
  }
  return 999;
}

export function sortTurmas(turmas: string[]): string[] {
  return [...turmas].sort((a, b) => {
    const yearA = getYearFromTurma(a);
    const yearB = getYearFromTurma(b);
    if (yearA !== yearB) {
      return yearA - yearB;
    }
    if (a.length !== b.length) {
      return a.length - b.length;
    }
    const numA = parseInt(a.replace(/\D/g, ''), 10);
    const numB = parseInt(b.replace(/\D/g, ''), 10);
    if (!isNaN(numA) && !isNaN(numB) && numA !== numB) {
      return numA - numB;
    }
    return a.localeCompare(b, undefined, { numeric: true });
  });
}

export function getOriginalTurmas(students: StudentUser[] = []): string[] {
  const set = new Set<string>();
  students.forEach((s) => {
    if (s.isArchived) return;
    if (!s.turma) return;
    const parts = s.turma.split(/[,;]+/).map((t) => t.trim()).filter(Boolean);
    parts.forEach((t) => {
      if (t && t.toLowerCase() !== 'todas' && t.toLowerCase() !== 'todas as turmas' && t.toLowerCase() !== 'branco' && !t.includes(',')) {
        set.add(t);
      }
    });
  });

  return sortTurmas(Array.from(set));
}

export function isValidTurmaCode(turma: string): boolean {
  if (!turma) return false;
  const trimmed = turma.trim();
  return /^[1-9]$/.test(trimmed) || /^[1-9]\d{2}$/.test(trimmed) || /^[1-9]\d{3}$/.test(trimmed) || trimmed.length >= 2;
}

export function getTurmaLabel(turma: string): string {
  if (!turma) return '';
  return turma.trim();
}

export const canStudentAccessActivity = (actOrActivityTurma: any, studentOrStudentTurma: any): boolean => {
  let isLegacyString = false;
  if (typeof actOrActivityTurma === 'string') isLegacyString = true;
  if (typeof studentOrStudentTurma === 'string') isLegacyString = true;

  if (isLegacyString) {
    let aTurma = '';
    if (typeof actOrActivityTurma === 'string') aTurma = actOrActivityTurma;
    else if (actOrActivityTurma && actOrActivityTurma.turma) aTurma = actOrActivityTurma.turma;

    let sTurma = '';
    if (typeof studentOrStudentTurma === 'string') sTurma = studentOrStudentTurma;
    else if (studentOrStudentTurma && studentOrStudentTurma.turma) sTurma = studentOrStudentTurma.turma;

    const actList = aTurma.split(/[,;]+/).map((s: string) => s.trim().toLowerCase()).filter(Boolean);
    if (actList.includes('aee_exclusivo')) return false;
    if (actList.length === 0) return true;
    if (actList.includes('todas')) return true;
    if (actList.includes('branco')) return true;

    const studentList = sTurma.split(/[,;]+/).map((s: string) => s.trim().toLowerCase()).filter(Boolean);
    if (studentList.length === 0) return false;

    return actList.some((actStr: string) => {
      if (actStr === 'todas') return true;
      if (actStr === 'branco') return true;
      return studentList.some((studStr: string) => {
        if (/^[1-9]$/.test(actStr)) return studStr.startsWith(actStr);
        return actStr === studStr;
      });
    });
  }

  const act = actOrActivityTurma as Activity;
  const student = studentOrStudentTurma as StudentUser;

  if (!act) return false;
  if (!student) return false;

  const actOwner = (act as any).ownerTeacherId;
  const stuOwner = (student as any).ownerTeacherId;
  if (actOwner && stuOwner && actOwner !== stuOwner) {
    return false;
  }

  const isAdapted = isActivityAdapted(act);
  const isStudentAdaptive = isStudentPNE(student);

  // ISOLAMENTO ABSOLUTO AEE: Nunca vaza para aluno regular; verifica apenas os alunos PNE selecionados
  if (isAdapted) {
    if (!isStudentAdaptive) return false;
    const ids = act.includedPneStudentIds || [];
    if (ids.length > 0) {
      return (
        Boolean(ids.includes(student.id)) ||
        Boolean(student.matricula && ids.includes(student.matricula)) ||
        Boolean(student.fullName && ids.includes(student.fullName))
      );
    }
    return true;
  } else {
    if (isStudentAdaptive) {
      const hasSevere = student.pneConditions?.some(isSevereCondition);
      if (hasSevere) {
        const isIncluded =
          Boolean(act.includedPneStudentIds?.includes(student.id)) ||
          Boolean(student.matricula && act.includedPneStudentIds?.includes(student.matricula)) ||
          Boolean(student.fullName && act.includedPneStudentIds?.includes(student.fullName));
        if (!isIncluded) return false;
      }
    }
  }

  const actTurmaStr = act.turma ? act.turma : '';
  const stuTurmaStr = student.turma ? student.turma : '';

  const actListFinal = actTurmaStr.split(/[,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (actListFinal.includes('aee_exclusivo')) return false;
  if (actListFinal.length === 0) return true;
  if (actListFinal.includes('todas')) return true;
  if (actListFinal.includes('branco')) return true;

  const studentListFinal = stuTurmaStr.split(/[,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (studentListFinal.length === 0) return false;

  return actListFinal.some((actStr) => {
    if (actStr === 'todas') return true;
    if (actStr === 'branco') return true;
    return studentListFinal.some((studStr) => {
      if (/^[1-9]$/.test(actStr)) return studStr.startsWith(actStr);
      return actStr === studStr;
    });
  });
};

export function isStudentPNE(student: StudentUser | { tag?: string; pneConditions?: string[] } | null | undefined): boolean {
  if (!student) return false;
  const tagUpper = student.tag ? String(student.tag).trim().toUpperCase() : '';
  if (tagUpper === 'PNE' || tagUpper === 'AEE' || tagUpper === 'INCLUSÃO' || tagUpper === 'INCLUSAO') return true;
  if (student.pneConditions && Array.isArray(student.pneConditions) && student.pneConditions.length > 0) return true;
  return false;
}

export function doesTurmaHavePNEStudent(activityTurma: string | undefined, students: StudentUser[] | undefined): boolean {
  if (!students || students.length === 0) return false;
  if (!activityTurma) return false;

  const actList = activityTurma.split(/[,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (actList.length === 0) return false;

  const pneStudents = students.filter((s) => isStudentPNE(s));
  if (pneStudents.length === 0) return false;

  if (actList.includes('todas') || actList.includes('branco')) {
    return pneStudents.length > 0;
  }

  return pneStudents.some((s) => {
    if (!s.turma) return false;
    const studentList = s.turma.split(/[,;]+/).map((t) => t.trim().toLowerCase()).filter(Boolean);
    return actList.some((act) => {
      return studentList.some((stud) => {
        if (/^[1-9]$/.test(act)) {
          return stud.startsWith(act);
        }
        return act === stud;
      });
    });
  });
}

export function isSevereCondition(condition: string): boolean {
  if (!condition) return false;
  const lower = condition.toLowerCase().trim();
  return (
    lower.includes('sever') ||
    lower.includes('paralisia') ||
    lower.includes('down') ||
    lower.includes('múltipla') ||
    lower.includes('multipla') ||
    lower.includes('profund') ||
    lower.includes('grave')
  );
}

export interface AdaptationRecommendation {
  recommendedType: 'mild_moderate' | 'severe_playful' | 'both';
  hasMildModerate: boolean;
  hasSeverePlayful: boolean;
  severeConditions: string[];
  mildConditions: string[];
  summaryText: string;
  matchedStudents: Array<{ id: string; name: string; conditions: string[]; isSevere: boolean }>;
}

export function getRecommendedAdaptationForClass(
  activityTurma: string | undefined,
  students: StudentUser[] | undefined
): AdaptationRecommendation {
  if (!students || students.length === 0) {
    return {
      recommendedType: 'mild_moderate',
      hasMildModerate: true,
      hasSeverePlayful: false,
      severeConditions: [],
      mildConditions: [],
      summaryText: 'Deficiência Leve e Moderada recomendada como padrão para adaptação curricular.',
      matchedStudents: [],
    };
  }

  const relevantStudents = students.filter((st) => {
    if (!isStudentPNE(st)) return false;
    return canStudentAccessActivity(activityTurma, st.turma);
  });

  if (relevantStudents.length === 0) {
    return {
      recommendedType: 'mild_moderate',
      hasMildModerate: true,
      hasSeverePlayful: false,
      severeConditions: [],
      mildConditions: [],
      summaryText: 'Nenhum aluno PNE específico cadastrado nesta turma; modalidade Leve/Moderada pré-selecionada.',
      matchedStudents: [],
    };
  }

  const severeConditionsSet = new Set<string>();
  const mildConditionsSet = new Set<string>();
  const matchedStudents: AdaptationRecommendation['matchedStudents'] = [];

  relevantStudents.forEach((st) => {
    const conditions = st.pneConditions && st.pneConditions.length > 0 ? st.pneConditions : ['Necessidade Específica'];
    let studentHasSevere = false;

    conditions.forEach((c) => {
      if (isSevereCondition(c)) {
        severeConditionsSet.add(c);
        studentHasSevere = true;
      } else {
        mildConditionsSet.add(c);
      }
    });

    matchedStudents.push({
      id: st.id,
      name: st.fullName,
      conditions,
      isSevere: studentHasSevere,
    });
  });

  const severeConditions = Array.from(severeConditionsSet);
  const mildConditions = Array.from(mildConditionsSet);
  const hasSeverePlayful = severeConditions.length > 0;
  const hasMildModerate = mildConditions.length > 0 || !hasSeverePlayful;

  let recommendedType: 'mild_moderate' | 'severe_playful' | 'both' = 'mild_moderate';
  let summaryText = '';

  if (hasSeverePlayful && mildConditions.length > 0) {
    recommendedType = 'both';
    summaryText = `Decisão pedagógica automática: Turma possui perfis diversos (${severeConditions.join(', ')} e ${mildConditions.join(', ')}). Ambas as modalidades selecionadas.`;
  } else if (hasSeverePlayful) {
    recommendedType = 'severe_playful';
    summaryText = `Decisão pedagógica automática: Aluno(s) com ${severeConditions.join(', ')} detectado(s). Jogo Lúdico selecionado.`;
  } else {
    recommendedType = 'mild_moderate';
    summaryText = `Decisão pedagógica automática: Aluno(s) com ${mildConditions.join(', ')} detectado(s). Redução cognitiva selecionada.`;
  }

  return {
    recommendedType,
    hasMildModerate,
    hasSeverePlayful,
    severeConditions,
    mildConditions,
    summaryText,
    matchedStudents,
  };
}

export function getActivityGradeDistribution(activity: {
  maxGrade?: number;
  type?: string;
  questions?: Array<{ type: 'multiple_choice' | 'essay' }>;
}) {
  const maxGrade = activity.maxGrade ?? 10.0;
  const questions = activity.questions || [];

  let hasObjective = questions.some((q) => q.type === 'multiple_choice');
  let hasEssay = questions.some((q) => q.type === 'essay');

  if (questions.length === 0) {
    if (
      activity.type === 'Redação' ||
      activity.type === 'Projeto de pesquisa' ||
      activity.type === 'Participação e Comportamento'
    ) {
      hasObjective = false;
      hasEssay = true;
    } else if (activity.type === 'Simulado') {
      hasObjective = true;
      hasEssay = false;
    } else {
      hasObjective = false;
      hasEssay = true;
    }
  }

  let maxObjectiveGrade = 0;
  let maxEssayGrade = 0;
  let distributionLabel = '';

  if (hasObjective && hasEssay) {
    maxObjectiveGrade = Math.round(maxGrade * 0.6 * 100) / 100;
    maxEssayGrade = Math.round(maxGrade * 0.4 * 100) / 100;
    distributionLabel = `60% Objetivas (${maxObjectiveGrade.toFixed(1)} pts) + 40% Dissertativas (${maxEssayGrade.toFixed(1)} pts)`;
  } else if (hasObjective) {
    maxObjectiveGrade = Math.round(maxGrade * 100) / 100;
    maxEssayGrade = 0;
    distributionLabel = `100% Objetivas (${maxObjectiveGrade.toFixed(1)} pts)`;
  } else {
    maxObjectiveGrade = 0;
    maxEssayGrade = Math.round(maxGrade * 100) / 100;
    distributionLabel =
      activity.type === 'Participação e Comportamento'
        ? `100% Participação e Comportamento (${maxEssayGrade.toFixed(1)} pts)`
        : `100% Dissertativas (${maxEssayGrade.toFixed(1)} pts)`;
  }

  return { maxGrade, hasObjective, hasEssay, maxObjectiveGrade, maxEssayGrade, distributionLabel };
}

export function normalizeStudentName(name: string): string {
  if (!name) return '';
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function validateStudentName(rawName: string): {
  isValid: boolean;
  normalized: string;
  errorMessage?: string;
  hasSpecialCharsRemoved?: boolean;
} {
  if (!rawName || !rawName.trim()) {
    return { isValid: false, normalized: '', errorMessage: 'O nome do aluno é obrigatório.' };
  }
  const normalized = normalizeStudentName(rawName);
  if (normalized.length < 3) {
    return { isValid: false, normalized, errorMessage: 'Mínimo de 3 caracteres válidos (A-Z).' };
  }
  return { isValid: true, normalized, hasSpecialCharsRemoved: rawName.toUpperCase().trim() !== normalized };
}

export function isActivityParticipation(act?: Activity | null): boolean {
  if (!act) return false;
  return act.type === 'Participação e Comportamento';
}

export function isActivityRecovery(act?: Activity | null): boolean {
  if (!act) return false;
  if (act.isRecovery) return true;
  if (Boolean(act.recoveryFromId)) return true;
  if (act.type === 'Recuperação Paralela') return true;
  const title = (act.title || '').trim().toLowerCase();
  if (title.startsWith('[recuperação') || title.startsWith('[recuperacao')) return true;
  if (title.includes('recuperação paralela') || title.includes('recuperacao paralela')) return true;
  if (title.startsWith('recuperação') || title.startsWith('recuperacao')) return true;
  return false;
}

export function isActivityAdapted(act?: Activity | null): boolean {
  if (!act) return false;
  const anyAct = act as any;
  if (anyAct.activityDomain === 'adapted_aee') return true;
  if (act.isAdapted === true) return true;
  if (Boolean(act.adaptedFromId)) return true;
  if (Boolean(act.adaptationType)) return true;
  if (Boolean(anyAct.aeeMechanic)) return true;
  const turmaUpper = (act.turma || '').trim().toUpperCase();
  if (turmaUpper === 'AEE_EXCLUSIVO' || turmaUpper.startsWith('AEE')) return true;
  const title = (act.title || '').trim().toLowerCase();
  if (
    title.startsWith('[pne') ||
    title.startsWith('pne') ||
    title.startsWith('[aee') ||
    title.includes('[aee') ||
    title.includes('adaptação pedagógica') ||
    title.includes('adaptacao pedagogica') ||
    title.includes('atividade adaptada')
  ) {
    return true;
  }
  if (anyAct.activityDomain === 'interactive_game' || act.isGameActivity || act.type === 'Jogo Avaliativo') {
    return false;
  }
  return false;
}

export function getActivityStudentAndSubmissionCounts(
  act: Activity,
  allActivities: Activity[],
  students: StudentUser[]
) {
  const isAdaptedAct = isActivityAdapted(act);
  const isRecoveryAct = isActivityRecovery(act);

  const enrolledStudents = students.filter((st) => canStudentAccessActivity(act, st));

  const parentAct = isAdaptedAct ? allActivities.find((a) => a.id === act.adaptedFromId) : null;
  const includedProficientPneIds = new Set(
    isAdaptedAct ? (parentAct?.includedPneStudentIds || []) : (act.includedPneStudentIds || [])
  );

  const isProficientPne = (st: StudentUser) => {
    return includedProficientPneIds.has(st.id) || (Boolean(st.matricula) && includedProficientPneIds.has(st.matricula)) || (Boolean(st.fullName) && includedProficientPneIds.has(st.fullName));
  };

  const pneEnrolledTakingAdaptation = enrolledStudents.filter((st) => isStudentPNE(st) && !isProficientPne(st));
  const studentsTakingNormal = enrolledStudents.filter((st) => !isStudentPNE(st) || isProficientPne(st));

  const hasAdaptationChild = !isAdaptedAct && !isRecoveryAct && allActivities.some(
    (a) => a.id !== act.id && (a.adaptedFromId === act.id || (isActivityAdapted(a) && canStudentAccessActivity(a.turma, act.turma) && a.title && act.title && a.title.toLowerCase().startsWith(act.title.toLowerCase().slice(0, 15))))
  );

  let expectedStudentsCount = 0;
  let submissionsList: ActivitySubmission[] = [];

  const findAndHydrateStudentSub = (s: ActivitySubmission) => {
    const st =
      enrolledStudents.find(
        (x) =>
          x.id === s.studentId ||
          (Boolean(x.matricula) && (x.matricula === s.matricula || x.matricula === s.studentId))
      ) ||
      (students || []).find(
        (x) =>
          x.id === s.studentId ||
          (Boolean(x.matricula) && (x.matricula === s.matricula || x.matricula === s.studentId))
      );
    if (!st) return { st: undefined, hydrated: s };
    const resolvedName =
      (s.studentName && s.studentName.trim()) ||
      st.fullName ||
      (st as any).name ||
      s.studentName ||
      '';
    return {
      st,
      hydrated: {
        ...s,
        studentName: resolvedName,
        avatarUrl: s.avatarUrl || st.avatarUrl,
        matricula: s.matricula || st.matricula,
      },
    };
  };

  if (isAdaptedAct) {
    expectedStudentsCount = students && students.length > 0 ? pneEnrolledTakingAdaptation.length : 1;
    submissionsList = (act.submissions || [])
      .map(findAndHydrateStudentSub)
      .filter(({ st }) => Boolean(st && isStudentPNE(st) && !isProficientPne(st)))
      .map(({ hydrated }) => hydrated);
  } else if (hasAdaptationChild) {
    expectedStudentsCount = students && students.length > 0 ? studentsTakingNormal.length : (act.totalStudents || 35);
    submissionsList = (act.submissions || [])
      .map(findAndHydrateStudentSub)
      .filter(({ st }) => Boolean(st && (!isStudentPNE(st) || isProficientPne(st))))
      .map(({ hydrated }) => hydrated);
  } else {
    expectedStudentsCount = students && students.length > 0 ? enrolledStudents.length : (act.totalStudents || 35);
    submissionsList = (act.submissions || [])
      .map(findAndHydrateStudentSub)
      .filter(({ st }) => Boolean(st))
      .map(({ hydrated }) => hydrated);
  }

  const subCount = submissionsList.length;
  const gradedCount = submissionsList.filter((s) => s.status === 'graded').length;
  const pendingCount = submissionsList.filter((s) => s.status === 'pending' || s.status === 'draft').length;
  const ret1x = submissionsList.filter((s) => s.status === 'returned' && (s.returnCount === 1 || !s.returnCount)).length;
  const ret2x = submissionsList.filter((s) => s.status === 'returned' && s.returnCount === 2).length;
  const ret3x = submissionsList.filter((s) => s.status === 'returned' && s.returnCount === 3).length;

  return { expectedStudentsCount, subCount, gradedCount, pendingCount, ret1x, ret2x, ret3x, submissionsList };
}

export function getCanonicalActivities(activities: Activity[]): Activity[] {
  if (!activities || activities.length === 0) return [];
  return activities.filter((act) => !isActivityRecovery(act) && !isActivityAdapted(act));
}

export function getChildAdaptations(canonicalAct: Activity, allActivities: Activity[]): Activity[] {
  if (!canonicalAct || !allActivities || allActivities.length === 0) return [];
  return allActivities.filter((child) =>
    child.id !== canonicalAct.id &&
    (child.adaptedFromId === canonicalAct.id || child.linkedActivityId === canonicalAct.id || (
      isActivityAdapted(child) &&
      !isActivityRecovery(child) &&
      canStudentAccessActivity(child.turma, canonicalAct.turma) &&
      child.title &&
      canonicalAct.title &&
      child.title.toLowerCase().includes(canonicalAct.title.toLowerCase().slice(0, 15))
    ))
  );
}

export function getChildRecoveryActivities(canonicalAct: Activity, allActivities: Activity[]): Activity[] {
  if (!canonicalAct || !allActivities || allActivities.length === 0) return [];
  return allActivities.filter((child) =>
    child.id !== canonicalAct.id &&
    (child.recoveryFromId === canonicalAct.id || (child.isRecovery && child.linkedActivityId === canonicalAct.id) ||
      (isActivityRecovery(child) &&
        canStudentAccessActivity(child.turma, canonicalAct.turma) &&
        (!child.recoveryFromId || child.recoveryFromId === canonicalAct.id ||
          (child.title && canonicalAct.title &&
            (child.title.toLowerCase().includes(canonicalAct.title.toLowerCase().slice(0, 15)) ||
              child.title.toLowerCase().includes(canonicalAct.title.toLowerCase().replace(/^\[.*?\]\s*/i, '').slice(0, 10))
            )
          )
        )
      )
    )
  );
}

export function createParallelRecoveryActivity(
  parentActivity: Activity,
  options: { recoveryTitle?: string; recoveryDescription?: string; recoveryApproach?: string; deadline?: string; turma?: string; questions?: ActivityQuestion[] }
): Activity {
  const cleanParentTitle = parentActivity.title.replace(/^\[(PNE.*?|Recuperação.*?)\]\s*/i, '');
  const title = options.recoveryTitle || `[Recuperação Paralela] ${cleanParentTitle}`;
  const description = options.recoveryDescription || `Avaliação de Recuperação Paralela vinculada à atividade "${cleanParentTitle}". Abordagem focada em reavaliação.`;

  return {
    id: `act-rec-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    title,
    subject: parentActivity.subject || 'Sociologia',
    description,
    supportMaterial: parentActivity.supportMaterial || '',
    turma: options.turma || parentActivity.turma,
    type: 'Recuperação Paralela',
    status: 'Ativo',
    deadline: options.deadline || parentActivity.deadline,
    maxGrade: parentActivity.maxGrade || 10,
    allowGroupWork: false,
    securityFocusLock: parentActivity.securityFocusLock ?? true,
    securityBlockCopyStatement: parentActivity.securityBlockCopyStatement ?? true,
    securityBlockPasteEssay: parentActivity.securityBlockPasteEssay ?? true,
    isRecovery: true,
    recoveryFromId: parentActivity.id,
    recoveryApproach: options.recoveryApproach || 'Estudos de caso práticos',
    questions: options.questions && options.questions.length > 0 ? options.questions : parentActivity.questions || [],
    totalSubmissions: 0,
    totalStudents: parentActivity.totalStudents || 35,
    pendingCorrection: 0,
    submissions: [],
  };
}

export function getUnifiedActivityMetrics(
  canonicalAct: Activity,
  allActivities: Activity[],
  targetStudents: StudentUser[]
) {
  const childAdaptations = getChildAdaptations(canonicalAct, allActivities);
  const childRecoveries = getChildRecoveryActivities(canonicalAct, allActivities);

  const enrolledStudents = (targetStudents || []).filter((st) => canStudentAccessActivity(canonicalAct, st));
  const expectedStudentsCount = enrolledStudents.length;

  const mainSubmissions = canonicalAct.submissions || [];
  const recoverySubmissions = childRecoveries.flatMap((r) => r.submissions || []);
  const adaptedSubmissions = childAdaptations.flatMap((c) => c.submissions || []);

  const submittedStudentMap = new Map<string, ActivitySubmission>();
  const mainStudentIds = new Set<string>();
  const recoveryStudentIds = new Set<string>();
  const adaptedStudentIds = new Set<string>();

  mainSubmissions.forEach((s) => {
    const st = enrolledStudents.find((x) => x.id === s.studentId || (Boolean(x.matricula) && x.matricula === s.matricula));
    if (st) {
      mainStudentIds.add(st.id);
      if (!submittedStudentMap.has(st.id)) submittedStudentMap.set(st.id, s);
    }
  });

  recoverySubmissions.forEach((s) => {
    const st = enrolledStudents.find((x) => x.id === s.studentId || (Boolean(x.matricula) && x.matricula === s.matricula));
    if (st) {
      recoveryStudentIds.add(st.id);
      if (!submittedStudentMap.has(st.id)) {
        submittedStudentMap.set(st.id, s);
      } else {
        const existing = submittedStudentMap.get(st.id)!;
        if (getSubmissionTotalGrade(s) > getSubmissionTotalGrade(existing)) {
          submittedStudentMap.set(st.id, s);
        }
      }
    }
  });

  adaptedSubmissions.forEach((s) => {
    const st = enrolledStudents.find((x) => x.id === s.studentId || (Boolean(x.matricula) && x.matricula === s.matricula));
    if (st) {
      adaptedStudentIds.add(st.id);
      if (!submittedStudentMap.has(st.id)) submittedStudentMap.set(st.id, s);
    }
  });

  const submissionsList = Array.from(submittedStudentMap.values());
  const subCount = submissionsList.length;
  const gradedCount = submissionsList.filter((s) => s.status === 'graded').length;
  const pendingCount = submissionsList.filter((s) => s.status === 'pending' || s.status === 'draft').length;
  const completionRate = expectedStudentsCount > 0 ? Math.min(100, Math.round((subCount / expectedStudentsCount) * 100)) : 0;

  const mainCount = mainStudentIds.size;
  const recoveryCount = recoveryStudentIds.size;
  const adaptedCount = adaptedStudentIds.size;
  const recoveryOnlyCount = Array.from(recoveryStudentIds).filter((id) => !mainStudentIds.has(id)).length;

  const mainGraded = mainSubmissions.filter((s) => s.status === 'graded');
  const mainAvg = mainGraded.length > 0 ? Number((mainGraded.reduce((acc, s) => acc + getSubmissionTotalGrade(s), 0) / mainGraded.length).toFixed(1)) : null;

  const recoveryGraded = recoverySubmissions.filter((s) => s.status === 'graded');
  const recoveryAvg = recoveryGraded.length > 0 ? Number((recoveryGraded.reduce((acc, s) => acc + getSubmissionTotalGrade(s), 0) / recoveryGraded.length).toFixed(1)) : null;

  const mainRate = expectedStudentsCount > 0 ? Math.min(100, Math.round((mainCount / expectedStudentsCount) * 100)) : 0;
  const recoveryRate = expectedStudentsCount > 0 ? Math.min(100, Math.round((recoveryCount / expectedStudentsCount) * 100)) : 0;
  const recoveredCount = Array.from(recoveryStudentIds).filter((id) => mainStudentIds.has(id)).length;

  return { expectedStudentsCount, subCount, gradedCount, pendingCount, completionRate, submissionsList, childAdaptations, childRecoveries, hasRecovery: childRecoveries.length > 0, breakdown: { mainCount, mainRate, recoveryCount, recoveryRate, adaptedCount, recoveryOnlyCount, recoveredCount, mainAvg, recoveryAvg } };
}

export function getSubmissionTotalGrade(sub: ActivitySubmission): number {
  const obj = Number(sub.objectiveScore) || 0;
  const ess = Number(sub.essayScore) || 0;
  const ext = Number(sub.extraPoints) || 0;
  return Number((obj + ess + ext).toFixed(1));
}

export function getActivityAverageGrade(act: Activity): number | null {
  if (act.averageGrade !== undefined && act.averageGrade !== null && act.averageGrade > 0) return act.averageGrade;
  const subs = act.submissions || [];
  if (subs.length === 0) return null;
  const gradedSubs = subs.filter((s) => s.status === 'graded' || (s.essayScore !== undefined && s.essayScore !== null) || Number(s.objectiveScore) > 0);
  if (gradedSubs.length === 0) return null;
  const sum = gradedSubs.reduce((acc, s) => acc + getSubmissionTotalGrade(s), 0);
  return Number((sum / gradedSubs.length).toFixed(1));
}


/**
 * Retorna a lista de Avaliações Formais (AV1, AV2...) e Recuperações (RP1, RP2, RP3...)
 * prontas para vínculo direto com KronoGames, Atividades Simples ou AEE.
 */
export function getLinkableActivitiesWithLabels(activities: Activity[] = []) {
  const formalList = (activities || []).filter(
    (a) => !isActivityRecovery(a) && !isActivityAdapted(a)
  );
  const recoveryList = (activities || []).filter((a) => isActivityRecovery(a));

  return {
    formalOptions: formalList.map((a, idx) => ({
      id: a.id,
      badge: `AV${idx + 1}`,
      title: a.title,
      turma: a.turma,
      label: `[AV${idx + 1}] ${a.title} (${a.turma})`,
    })),
    recoveryOptions: recoveryList.map((r, idx) => ({
      id: r.id,
      badge: `RP${idx + 1}`,
      parentAvId: r.recoveryFromId || r.id,
      title: r.title,
      turma: r.turma,
      label: `[RP${idx + 1}] ${r.title} (${r.turma})`,
    })),
  };
}


export function isActivityKronoGame(act?: Activity | null): boolean {
  if (!act) return false;
  if (isActivityAdapted(act)) return false;
  const anyAct = act as any;
  return Boolean(
    anyAct.activityDomain === 'interactive_game' ||
      act.isGameActivity === true ||
      act.type === 'Jogo Avaliativo' ||
      Boolean(act.gameData)
  );
}


export interface ObjectiveRecalculationResult {
  updatedActivity: Activity;
  totalSubmissions: number;
  recalculatedCount: number;
  changedCount: number;
  skippedWithoutAnswersCount: number;
}

export function recalculateActivityObjectiveSubmissions(
  activity: Activity,
  targetStudentId?: string
): ObjectiveRecalculationResult {
  const rawQuestions: any[] = Array.isArray(activity.questions) ? activity.questions : [];
  const objQuestions = rawQuestions.filter(
    (q: any) => q.type === 'multiple_choice' || (q.type !== 'essay' && Array.isArray(q.options))
  );

  const submissions = Array.isArray(activity.submissions) ? activity.submissions : [];
  if (objQuestions.length === 0 || submissions.length === 0) {
    return {
      updatedActivity: activity,
      totalSubmissions: submissions.length,
      recalculatedCount: 0,
      changedCount: 0,
      skippedWithoutAnswersCount: submissions.length,
    };
  }

  const hasExplicitPoints = objQuestions.some(
    (q: any) => q.points !== undefined && q.points !== null && Number(q.points) > 0
  );
  const distribution = getActivityGradeDistribution(activity as any);

  let recalculatedCount = 0;
  let changedCount = 0;
  let skippedWithoutAnswersCount = 0;

  const updatedSubmissions = submissions.map((sub) => {
    if (targetStudentId && sub.studentId !== targetStudentId) {
      return sub;
    }

    const answersMap = sub.selectedObjectiveAnswers;
    const hasSavedAnswers =
      answersMap &&
      typeof answersMap === 'object' &&
      !Array.isArray(answersMap) &&
      Object.keys(answersMap).length > 0;

    if (!hasSavedAnswers) {
      skippedWithoutAnswersCount++;
      return sub;
    }

    let earnedScore = 0;
    let computedMaxObj = 0;

    if (hasExplicitPoints) {
      objQuestions.forEach((q: any) => {
        const pts = Number(q.points || 1);
        computedMaxObj += pts;
        const chosenIdx = answersMap[q.id];
        const correctIdx = Number(q.correctOptionIndex ?? q.correctAnswer ?? 0);
        if (chosenIdx !== undefined && chosenIdx !== null && Number(chosenIdx) === correctIdx) {
          earnedScore += pts;
        }
      });
    } else {
      const targetMax =
        distribution.maxObjectiveGrade > 0
          ? distribution.maxObjectiveGrade
          : Number(sub.maxObjectiveScore) > 0
          ? Number(sub.maxObjectiveScore)
          : objQuestions.length;
      const ptsPerQuestion = targetMax / objQuestions.length;
      computedMaxObj = targetMax;

      objQuestions.forEach((q: any) => {
        const chosenIdx = answersMap[q.id];
        const correctIdx = Number(q.correctOptionIndex ?? q.correctAnswer ?? 0);
        if (chosenIdx !== undefined && chosenIdx !== null && Number(chosenIdx) === correctIdx) {
          earnedScore += ptsPerQuestion;
        }
      });
    }

    const nextObjectiveScore = Math.round(earnedScore * 100) / 100;
    const nextMaxObjectiveScore = Math.round(computedMaxObj * 100) / 100;
    const nextMaxEssayScore =
      distribution.hasEssay && distribution.maxEssayGrade > 0
        ? distribution.maxEssayGrade
        : sub.maxEssayScore;
    const prevScore = Number(sub.objectiveScore || 0);

    recalculatedCount++;
    if (
      Math.abs(nextObjectiveScore - prevScore) > 0.001 ||
      Math.abs(nextMaxObjectiveScore - Number(sub.maxObjectiveScore || 0)) > 0.001
    ) {
      changedCount++;
    }

    return {
      ...sub,
      objectiveScore: nextObjectiveScore,
      maxObjectiveScore: nextMaxObjectiveScore,
      maxEssayScore: nextMaxEssayScore,
    };
  });

  return {
    updatedActivity: {
      ...activity,
      submissions: updatedSubmissions,
    },
    totalSubmissions: targetStudentId ? 1 : submissions.length,
    recalculatedCount,
    changedCount,
    skippedWithoutAnswersCount,
  };
}


export interface ClassEssaySimilarityMatch {
  studentId: string;
  studentName: string;
  similarityPercent: number;
}

export interface ClassEssaySimilarityReport {
  turma: string;
  threshold: number;
  matchCount: number;
  maxSimilarity: number;
  matches: ClassEssaySimilarityMatch[];
}

function cleanEssayForSimilarity(raw: string): string {
  return (raw || '')
    .replace(/\[Questão Dissertativa \d+\]:[^\n]*/gi, ' ')
    .replace(/\bResposta:\s*/gi, ' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const SIMILARITY_STOPWORDS = new Set([
  'que', 'para', 'com', 'uma', 'uns', 'umas', 'dos', 'das', 'nos', 'nas', 'por', 'mais',
  'como', 'mas', 'foi', 'ser', 'sao', 'esta', 'este', 'esse', 'essa', 'isso', 'isto',
  'pelo', 'pela', 'pelos', 'pelas', 'sobre', 'entre', 'muito', 'muita', 'tambem', 'quando',
  'onde', 'porque', 'pois', 'assim', 'entao', 'ainda', 'mesmo', 'cada', 'todo', 'toda',
  'todos', 'todas', 'pode', 'podem', 'fazer', 'fez', 'ter', 'tem', 'tinha', 'seu', 'sua',
  'seus', 'suas', 'ele', 'ela', 'eles', 'elas', 'nao', 'sim', 'bem', 'mal', 'ja', 'ate'
]);

function buildWordNgrams(tokens: string[], n: number): Set<string> {
  const set = new Set<string>();
  if (tokens.length < n) {
    if (tokens.length > 0) set.add(tokens.join(' '));
    return set;
  }
  for (let i = 0; i <= tokens.length - n; i++) {
    set.add(tokens.slice(i, i + n).join(' '));
  }
  return set;
}

function jaccardSet(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  a.forEach((item) => {
    if (b.has(item)) inter++;
  });
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

export function calculateEssaySimilarityPercent(textA: string, textB: string): number {
  const cleanA = cleanEssayForSimilarity(textA);
  const cleanB = cleanEssayForSimilarity(textB);
  if (cleanA.length < 25 || cleanB.length < 25) return 0;
  if (cleanA === cleanB) return 100;

  const wordsA = cleanA.split(' ').filter(Boolean);
  const wordsB = cleanB.split(' ').filter(Boolean);
  if (wordsA.length < 5 || wordsB.length < 5) return 0;

  // 1. Similaridade de bigramas (captura trechos copiados e paráfrases próximas)
  const biA = buildWordNgrams(wordsA, 2);
  const biB = buildWordNgrams(wordsB, 2);
  const biScore = jaccardSet(biA, biB);

  // 2. Similaridade de trigramas (alta precisão para cópia direta)
  const triA = buildWordNgrams(wordsA, 3);
  const triB = buildWordNgrams(wordsB, 3);
  const triScore = jaccardSet(triA, triB);

  // 3. Sobreposição de vocabulário significativo (sem stopwords)
  const lexA = new Set(wordsA.filter((w) => w.length >= 3 && !SIMILARITY_STOPWORDS.has(w)));
  const lexB = new Set(wordsB.filter((w) => w.length >= 3 && !SIMILARITY_STOPWORDS.has(w)));
  const lexScore = jaccardSet(lexA, lexB);

  // Combinação ponderada que captura cópia literal e textos quase idênticos de IA
  const combined = Math.max(
    biScore * 0.55 + lexScore * 0.45,
    triScore * 0.5 + biScore * 0.3 + lexScore * 0.2
  );
  return Math.min(100, Math.round(combined * 100));
}

export function computeClassEssaySimilarity(
  activity: Activity,
  students: StudentUser[],
  targetSub: ActivitySubmission,
  threshold: number = 50
): ClassEssaySimilarityReport {
  const resolveTurma = (sub: any): string => {
    const st = students.find(
      (s) =>
        s.id === sub.studentId ||
        (Boolean(s.matricula) && (s.matricula === sub.matricula || s.matricula === sub.studentId))
    );
    return getTurmaLabel(st?.turma || sub.turma || '');
  };

  const resolveName = (sub: any): string => {
    const st = students.find(
      (s) =>
        s.id === sub.studentId ||
        (Boolean(s.matricula) && (s.matricula === sub.matricula || s.matricula === sub.studentId))
    );
    return (sub.studentName && sub.studentName.trim()) || st?.fullName || (st as any)?.name || 'Aluno';
  };

  const targetTurma = resolveTurma(targetSub);
  const targetText = (targetSub.essayAnswer || '').trim();
  if (!targetTurma || targetText.length < 25) {
    return { turma: targetTurma, threshold, matchCount: 0, maxSimilarity: 0, matches: [] };
  }

  const isGroupWork = Boolean(activity.allowGroupWork || activity.type === 'Trabalho em grupo');
  const targetGroupSet = new Set(
    String(targetSub.groupMembers || '')
      .split(',')
      .map((n) => normalizeStudentName(n))
      .filter(Boolean)
  );

  const matches: ClassEssaySimilarityMatch[] = [];
  const subs = Array.isArray(activity.submissions) ? activity.submissions : [];

  for (const other of subs) {
    if (!other || other.studentId === targetSub.studentId) continue;
    const otherTurma = resolveTurma(other);
    // Comparação estritamente na MESMA turma
    if (!otherTurma || otherTurma !== targetTurma) continue;

    // Se for trabalho em grupo, ignora colegas do mesmo grupo
    if (isGroupWork && targetGroupSet.size > 0) {
      const otherNameNorm = normalizeStudentName(resolveName(other));
      if (otherNameNorm && targetGroupSet.has(otherNameNorm)) continue;
    }

    const otherText = (other.essayAnswer || '').trim();
    if (otherText.length < 25) continue;

    const sim = calculateEssaySimilarityPercent(targetText, otherText);
    if (sim > threshold) {
      matches.push({
        studentId: other.studentId,
        studentName: resolveName(other),
        similarityPercent: sim,
      });
    }
  }

  matches.sort((a, b) => b.similarityPercent - a.similarityPercent);
  return {
    turma: targetTurma,
    threshold,
    matchCount: matches.length,
    maxSimilarity: matches.length > 0 ? matches[0].similarityPercent : 0,
    matches,
  };
}


// ============================================================================
// HIERARQUIA UNIFICADA DE AVALIAÇÕES (AV -> RP -> AEE -> PART) E REGRA DE RP
// ============================================================================

export function findParentActivityForRecovery(
  recoveryAct: Activity,
  allActivities: Activity[]
): Activity | null {
  if (!recoveryAct || !Array.isArray(allActivities) || allActivities.length === 0) return null;

  const canonicalAvs = allActivities.filter(
    (a) => !isActivityRecovery(a) && !isActivityAdapted(a) && !isActivityParticipation(a)
  );

  if (recoveryAct.recoveryFromId) {
    const direct = canonicalAvs.find((a) => a.id === recoveryAct.recoveryFromId);
    if (direct) return direct;
  }

  if (recoveryAct.linkedActivityId) {
    const linked = canonicalAvs.find((a) => a.id === recoveryAct.linkedActivityId);
    if (linked) return linked;
  }

  for (const av of canonicalAvs) {
    const childRecs = getChildRecoveryActivities(av, allActivities);
    if (childRecs.some((r) => r.id === recoveryAct.id)) {
      return av;
    }
  }

  return null;
}

export function findParentActivityForAdaptation(
  adaptedAct: Activity,
  allActivities: Activity[]
): Activity | null {
  if (!adaptedAct || !Array.isArray(allActivities) || allActivities.length === 0) return null;

  const canonicalAvs = allActivities.filter(
    (a) => !isActivityRecovery(a) && !isActivityAdapted(a) && !isActivityParticipation(a)
  );

  if (adaptedAct.adaptedFromId) {
    const direct = canonicalAvs.find((a) => a.id === adaptedAct.adaptedFromId);
    if (direct) return direct;
  }

  if (adaptedAct.linkedActivityId) {
    const linked = canonicalAvs.find((a) => a.id === adaptedAct.linkedActivityId);
    if (linked) return linked;
  }

  for (const av of canonicalAvs) {
    const childAdaps = getChildAdaptations(av, allActivities);
    if (childAdaps.some((ad) => ad.id === adaptedAct.id)) {
      return av;
    }
  }

  return null;
}

/**
 * Ordena qualquer lista de atividades na hierarquia padrão do professor:
 * AV1 -> RP1 (e AEE da AV1) -> AV2 -> RP2 -> ... -> RPs/AEEs avulsas -> PART (Participação).
 */
export function orderActivitiesHierarchically(
  list: Activity[],
  referenceAllActivities?: Activity[]
): Activity[] {
  if (!Array.isArray(list) || list.length <= 1) return Array.isArray(list) ? [...list] : [];

  const pool =
    Array.isArray(referenceAllActivities) && referenceAllActivities.length > 0
      ? referenceAllActivities
      : list;

  const listIds = new Set(list.map((a) => a.id));
  const byId = new Map<string, Activity>();
  list.forEach((a) => byId.set(a.id, a));

  const canonicalAvs = list.filter(
    (a) => !isActivityRecovery(a) && !isActivityAdapted(a) && !isActivityParticipation(a)
  );
  const recoveries = list.filter((a) => isActivityRecovery(a));
  const adaptations = list.filter((a) => isActivityAdapted(a) && !isActivityRecovery(a));
  const participations = list.filter((a) => isActivityParticipation(a));

  const recByParent = new Map<string, Activity[]>();
  const orphanRecoveries: Activity[] = [];
  recoveries.forEach((rec) => {
    const parent = findParentActivityForRecovery(rec, pool);
    if (parent && listIds.has(parent.id)) {
      const bucket = recByParent.get(parent.id) || [];
      bucket.push(rec);
      recByParent.set(parent.id, bucket);
    } else {
      orphanRecoveries.push(rec);
    }
  });

  const adapByParent = new Map<string, Activity[]>();
  const orphanAdaptations: Activity[] = [];
  adaptations.forEach((adp) => {
    const parent = findParentActivityForAdaptation(adp, pool);
    if (parent && listIds.has(parent.id)) {
      const bucket = adapByParent.get(parent.id) || [];
      bucket.push(adp);
      adapByParent.set(parent.id, bucket);
    } else {
      orphanAdaptations.push(adp);
    }
  });

  const ordered: Activity[] = [];
  const placed = new Set<string>();

  const pushUnique = (item: Activity) => {
    if (!placed.has(item.id) && byId.has(item.id)) {
      placed.add(item.id);
      ordered.push(item);
    }
  };

  canonicalAvs.forEach((av) => {
    pushUnique(av);
    (recByParent.get(av.id) || []).forEach(pushUnique);
    (adapByParent.get(av.id) || []).forEach(pushUnique);
  });

  orphanRecoveries.forEach(pushUnique);
  orphanAdaptations.forEach(pushUnique);
  participations.forEach(pushUnique);

  // Garantia absoluta contra perda de qualquer registro fora das categorias acima
  list.forEach(pushUnique);

  return ordered;
}

/**
 * Rótulo curto padronizado em todo o sistema:
 * - Avaliações regulares: AV1 • Tipo, AV2 • Tipo...
 * - Recuperação Paralela: RP1, RP2... (sincronizada com o número da AV mãe)
 * - Adaptação AEE: (AEE) AV1...
 * - Participação e Comportamento: PART (ou PART 1, PART 2 se houver múltiplas)
 */
export function formatShortActivityName(act: Activity, allList: Activity[]): string {
  const safeList = Array.isArray(allList) && allList.length > 0 ? allList : [act];

  if (isActivityParticipation(act)) {
    const partList = safeList.filter((a) => isActivityParticipation(a));
    if (partList.length <= 1) return 'PART • Participação';
    const idx = partList.findIndex((a) => a.id === act.id);
    return `PART${idx >= 0 ? idx + 1 : 1} • Participação`;
  }

  const canonicalAvs = safeList.filter(
    (a) => !isActivityRecovery(a) && !isActivityAdapted(a) && !isActivityParticipation(a)
  );

  if (isActivityRecovery(act)) {
    const parent = findParentActivityForRecovery(act, safeList);
    if (parent) {
      const parentIdx = canonicalAvs.findIndex((a) => a.id === parent.id);
      if (parentIdx >= 0) {
        const siblingRecs = safeList.filter(
          (a) => isActivityRecovery(a) && findParentActivityForRecovery(a, safeList)?.id === parent.id
        );
        if (siblingRecs.length > 1) {
          const subIdx = siblingRecs.findIndex((a) => a.id === act.id);
          return `RP${parentIdx + 1}.${subIdx >= 0 ? subIdx + 1 : 1}`;
        }
        return `RP${parentIdx + 1}`;
      }
    }
    const recList = safeList.filter((a) => isActivityRecovery(a));
    const idx = recList.findIndex((a) => a.id === act.id);
    return `RP${idx >= 0 ? idx + 1 : 1}`;
  }

  if (isActivityAdapted(act)) {
    const parent = findParentActivityForAdaptation(act, safeList);
    if (parent) {
      const parentIdx = canonicalAvs.findIndex((a) => a.id === parent.id);
      if (parentIdx >= 0) {
        return `(AEE) AV${parentIdx + 1}`;
      }
    }
    const adpList = safeList.filter((a) => isActivityAdapted(a) && !isActivityRecovery(a));
    const idx = adpList.findIndex((a) => a.id === act.id);
    return `(AEE) AV${idx >= 0 ? idx + 1 : 1}`;
  }

  const idx = canonicalAvs.findIndex((a) => a.id === act.id);
  const num = idx >= 0 ? idx + 1 : 1;
  const modeLabel =
    act.isGameActivity || act.gameData || act.type === 'Jogo Avaliativo'
      ? 'KronoGame'
      : act.type || 'Avaliação';

  return `AV${num} • ${modeLabel}`;
}

export interface StudentRecoveryEvaluation {
  state:
    | 'required_pending'
    | 'required_returned'
    | 'submitted_pending_grade'
    | 'completed'
    | 'optional_dispensed'
    | 'awaiting_parent';
  countsInDenominator: boolean;
  countsAsPending: boolean;
  countsAsDelivered: boolean;
  parentActivity: Activity | null;
  parentGrade: number | null;
  cutoffGrade: number;
}

/**
 * Regra condicional da Recuperação Paralela por aluno:
 * Só entra na contagem de entregas esperadas e pendências se o aluno obteve nota
 * inferior a 60% da nota máxima (ex.: < 6,0 em 10,0) na atividade mãe — ou se o aluno enviou a RP.
 */
export function evaluateStudentRecoveryStatus(
  recoveryAct: Activity,
  student: StudentUser,
  allActivities: Activity[],
  thresholdRatio = 0.6
): StudentRecoveryEvaluation {
  const findSubForStudent = (act?: Activity | null) =>
    act?.submissions?.find(
      (s) =>
        s.studentId === student.id ||
        (Boolean(student.matricula) &&
          (s.matricula === student.matricula || s.studentId === student.matricula)) ||
        (Boolean(student.fullName) &&
          s.studentName?.trim().toLowerCase() === student.fullName.trim().toLowerCase())
    );

  const parentActivity = findParentActivityForRecovery(recoveryAct, allActivities);
  const recSub = findSubForStudent(recoveryAct);

  let parentSub = findSubForStudent(parentActivity);
  let parentMaxGrade = Number(parentActivity?.maxGrade || 10);

  if (!parentSub && parentActivity) {
    const childAdaps = getChildAdaptations(parentActivity, allActivities);
    for (const adp of childAdaps) {
      const adpSub = findSubForStudent(adp);
      if (adpSub) {
        parentSub = adpSub;
        parentMaxGrade = Number(adp.maxGrade || parentActivity.maxGrade || 10);
        break;
      }
    }
  }

  const isParentGraded = Boolean(
    parentSub &&
      (parentSub.status === 'graded' ||
        (parentSub.status !== 'pending' &&
          parentSub.status !== 'draft' &&
          parentSub.status !== 'returned' &&
          (Number(parentSub.objectiveScore || 0) > 0 || Number(parentSub.essayScore || 0) > 0)))
  );

  const parentGrade = isParentGraded && parentSub ? getSubmissionTotalGrade(parentSub) : null;
  const cutoffGrade = Math.round(parentMaxGrade * thresholdRatio * 10) / 10;
  const isBelowCutoff = parentGrade !== null && parentGrade < cutoffGrade;

  if (recSub && recSub.status === 'graded') {
    return {
      state: 'completed',
      countsInDenominator: true,
      countsAsPending: false,
      countsAsDelivered: true,
      parentActivity,
      parentGrade,
      cutoffGrade,
    };
  }

  if (recSub && recSub.status === 'pending') {
    return {
      state: 'submitted_pending_grade',
      countsInDenominator: true,
      countsAsPending: false,
      countsAsDelivered: true,
      parentActivity,
      parentGrade,
      cutoffGrade,
    };
  }

  if (recSub && recSub.status === 'returned') {
    return {
      state: 'required_returned',
      countsInDenominator: true,
      countsAsPending: true,
      countsAsDelivered: false,
      parentActivity,
      parentGrade,
      cutoffGrade,
    };
  }

  if (isBelowCutoff) {
    return {
      state: 'required_pending',
      countsInDenominator: true,
      countsAsPending: true,
      countsAsDelivered: false,
      parentActivity,
      parentGrade,
      cutoffGrade,
    };
  }

  if (parentGrade !== null && parentGrade >= cutoffGrade) {
    return {
      state: 'optional_dispensed',
      countsInDenominator: false,
      countsAsPending: false,
      countsAsDelivered: false,
      parentActivity,
      parentGrade,
      cutoffGrade,
    };
  }

  return {
    state: 'awaiting_parent',
    countsInDenominator: false,
    countsAsPending: false,
    countsAsDelivered: false,
    parentActivity,
    parentGrade,
    cutoffGrade,
  };
}
