import { Activity, ActivitySubmission, StudentUser, TeacherUser } from '@/lib/types';
import {
  canStudentAccessActivity,
  evaluateStudentRecoveryStatus,
  findParentActivityForRecovery,
  getChildAdaptations,
  getSubmissionTotalGrade,
  isActivityAdapted,
  isActivityParticipation,
  isActivityRecovery,
  isStudentPNE,
} from '@/lib/studentUtils';

export interface ParsedActivityDate {
  timestamp: number | null;
  display: string;
  shortDisplay: string;
}

export interface OrientationActivityColumn {
  id: string;
  code: string;
  title: string;
  type: string;
  date: ParsedActivityDate;
  maxGrade: number;
  isRecovery: boolean;
  isParticipation: boolean;
  parentActivityId: string | null;
  activity: Activity;
}

export interface OrientationChronologicalRow {
  id: string;
  code: string;
  title: string;
  type: string;
  dateDisplay: string;
  turmasLabel: string;
  maxGrade: number;
  deliveredCount: number;
  expectedCount: number;
  adhesionRate: number | null;
  isRecovery: boolean;
  isParticipation: boolean;
}

export interface OrientationStudentCell {
  activityId: string;
  code: string;
  display: string;
  numericGrade: number | null;
  isAdapted: boolean;
  isPending: boolean;
  isDispensed: boolean;
}

export interface OrientationStudentRow {
  index: number;
  studentId: string;
  fullName: string;
  matricula: string;
  isPne: boolean;
  isRad: boolean;
  cells: OrientationStudentCell[];
  averageGrade: number | null;
  deliveredCount: number;
  expectedCount: number;
  adhesionRate: number | null;
}

export interface OrientationTurmaReport {
  turmaName: string;
  studentsCount: number;
  pneCount: number;
  activities: OrientationActivityColumn[];
  studentRows: OrientationStudentRow[];
  deliveredTotal: number;
  expectedTotal: number;
  adhesionRate: number | null;
  averageGrade: number | null;
}

export interface OrientationReportModel {
  generatedAtIso: string;
  generatedAtDisplay: string;
  turmasIncluded: string[];
  summary: {
    totalTurmas: number;
    totalStudents: number;
    totalPneStudents: number;
    totalFormalActivities: number;
    totalRecoveries: number;
    totalParticipations: number;
    totalDelivered: number;
    totalExpected: number;
    overallAdhesionRate: number | null;
    overallAverageGrade: number | null;
    allMaxGradesAreTen: boolean;
    undatedActivitiesCount: number;
  };
  chronologicalActivities: OrientationChronologicalRow[];
  turmas: OrientationTurmaReport[];
}

export interface OrientationObservationsMetadata {
  periodLabel?: string;
  schoolName?: string;
  directorName?: string;
  supervisorName?: string;
  advisorName?: string;
  secretaryName?: string;
}

export function extractActiveTurmas(students: StudentUser[]): string[] {
  return Array.from(
    new Set(
      (students || [])
        .filter((s) => !s.isArchived)
        .map((s) => (s.turma || '').trim())
        .filter(Boolean)
    )
  ).sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }));
}

export function formatTurmaTitle(turmaName: string): string {
  const clean = (turmaName || '').trim();
  if (!clean) return 'Turma';
  if (/^turma\b/i.test(clean)) return clean;
  return `Turma ${clean}`;
}

export function formatDateStringBR(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  const clean = raw.trim();
  if (!clean) return '';

  const iso = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    return `${iso[3]}/${iso[2]}/${iso[1]}`;
  }

  const br = clean.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (br) {
    return `${br[1].padStart(2, '0')}/${br[2].padStart(2, '0')}/${br[3]}`;
  }

  return clean;
}

export function parseActivityDate(act: Activity): ParsedActivityDate {
  const candidates = [act.deadline, act.dueDate, act.completedDate];
  for (const raw of candidates) {
    if (!raw || typeof raw !== 'string') continue;
    const clean = raw.trim();
    if (!clean) continue;

    // Formato brasileiro DD/MM/YYYY (com ou sem hora)
    const br = clean.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (br) {
      const d = Number(br[1]);
      const m = Number(br[2]);
      const y = Number(br[3]);
      const dt = new Date(y, m - 1, d, 12, 0, 0);
      if (!isNaN(dt.getTime()) && dt.getDate() === d && dt.getMonth() === m - 1) {
        const dd = String(d).padStart(2, '0');
        const mm = String(m).padStart(2, '0');
        return {
          timestamp: dt.getTime(),
          display: `${dd}/${mm}/${y}`,
          shortDisplay: `${dd}/${mm}`,
        };
      }
    }

    // Formato ISO YYYY-MM-DD (evita deslocamento de fuso UTC-3)
    const iso = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) {
      const y = Number(iso[1]);
      const m = Number(iso[2]);
      const d = Number(iso[3]);
      const dt = new Date(y, m - 1, d, 12, 0, 0);
      if (!isNaN(dt.getTime())) {
        const dd = String(d).padStart(2, '0');
        const mm = String(m).padStart(2, '0');
        return {
          timestamp: dt.getTime(),
          display: `${dd}/${mm}/${y}`,
          shortDisplay: `${dd}/${mm}`,
        };
      }
    }
  }

  return {
    timestamp: null,
    display: 'Não informada',
    shortDisplay: 'S/ data',
  };
}

function compareByDateThenOriginalIndex(
  a: { act: Activity; originalIdx: number; parsedDate: ParsedActivityDate },
  b: { act: Activity; originalIdx: number; parsedDate: ParsedActivityDate }
): number {
  const ta = a.parsedDate.timestamp;
  const tb = b.parsedDate.timestamp;
  if (ta !== null && tb !== null && ta !== tb) return ta - tb;
  if (ta !== null && tb === null) return -1;
  if (ta === null && tb !== null) return 1;
  return a.originalIdx - b.originalIdx;
}

/**
 * Ordena atividades pela data real cronológica mantendo a árvore oficial:
 * AV1 -> RP1 -> AV2 -> RP2 -> ... -> RPs avulsas -> PART.
 * Exclui atividades adaptadas (AEE) como colunas isoladas porque suas notas
 * são consolidadas diretamente na coluna da atividade mãe do estudante.
 */
export function buildChronologicalActivityColumns(
  list: Activity[],
  referenceAllActivities: Activity[],
  globalCodeMap?: Map<string, string>
): OrientationActivityColumn[] {
  const nonAdapted = list.filter((a) => !isActivityAdapted(a));

  const canonicalAvs = nonAdapted
    .map((act, originalIdx) => ({ act, originalIdx, parsedDate: parseActivityDate(act) }))
    .filter((item) => !isActivityRecovery(item.act) && !isActivityParticipation(item.act))
    .sort(compareByDateThenOriginalIndex);

  const recoveries = nonAdapted
    .map((act, originalIdx) => ({ act, originalIdx, parsedDate: parseActivityDate(act) }))
    .filter((item) => isActivityRecovery(item.act))
    .sort(compareByDateThenOriginalIndex);

  const participations = nonAdapted
    .map((act, originalIdx) => ({ act, originalIdx, parsedDate: parseActivityDate(act) }))
    .filter((item) => isActivityParticipation(item.act))
    .sort(compareByDateThenOriginalIndex);

  const avIdSet = new Set(canonicalAvs.map((item) => item.act.id));
  const recByParent = new Map<string, typeof recoveries>();
  const orphanRecs: typeof recoveries = [];

  recoveries.forEach((recItem) => {
    const parent = findParentActivityForRecovery(recItem.act, referenceAllActivities);
    if (parent && avIdSet.has(parent.id)) {
      const bucket = recByParent.get(parent.id) || [];
      bucket.push(recItem);
      recByParent.set(parent.id, bucket);
    } else {
      orphanRecs.push(recItem);
    }
  });

  const columns: OrientationActivityColumn[] = [];

  canonicalAvs.forEach((avItem, idx) => {
    const avNum = idx + 1;
    const defaultCode = `AV${avNum}`;
    columns.push({
      id: avItem.act.id,
      code: globalCodeMap?.get(avItem.act.id) || defaultCode,
      title: avItem.act.title || `Avaliação ${avNum}`,
      type: avItem.act.type || 'Avaliação',
      date: avItem.parsedDate,
      maxGrade: Number(avItem.act.maxGrade || 10),
      isRecovery: false,
      isParticipation: false,
      parentActivityId: null,
      activity: avItem.act,
    });

    const childRecs = recByParent.get(avItem.act.id) || [];
    childRecs.forEach((recItem, rIdx) => {
      const defaultRecCode = childRecs.length > 1 ? `RP${avNum}.${rIdx + 1}` : `RP${avNum}`;
      columns.push({
        id: recItem.act.id,
        code: globalCodeMap?.get(recItem.act.id) || defaultRecCode,
        title: recItem.act.title || `Recuperação ${defaultRecCode}`,
        type: recItem.act.type || 'Recuperação Paralela',
        date: recItem.parsedDate,
        maxGrade: Number(recItem.act.maxGrade || 10),
        isRecovery: true,
        isParticipation: false,
        parentActivityId: avItem.act.id,
        activity: recItem.act,
      });
    });
  });

  orphanRecs.forEach((recItem, idx) => {
    const defaultRecCode = `RP${canonicalAvs.length + idx + 1}`;
    columns.push({
      id: recItem.act.id,
      code: globalCodeMap?.get(recItem.act.id) || defaultRecCode,
      title: recItem.act.title || `Recuperação ${defaultRecCode}`,
      type: recItem.act.type || 'Recuperação Paralela',
      date: recItem.parsedDate,
      maxGrade: Number(recItem.act.maxGrade || 10),
      isRecovery: true,
      isParticipation: false,
      parentActivityId: null,
      activity: recItem.act,
    });
  });

  participations.forEach((partItem, idx) => {
    const defaultPartCode = participations.length > 1 ? `PART${idx + 1}` : 'PART';
    columns.push({
      id: partItem.act.id,
      code: globalCodeMap?.get(partItem.act.id) || defaultPartCode,
      title: partItem.act.title || 'Participação e Comportamento',
      type: partItem.act.type || 'Participação e Comportamento',
      date: partItem.parsedDate,
      maxGrade: Number(partItem.act.maxGrade || 10),
      isRecovery: false,
      isParticipation: true,
      parentActivityId: null,
      activity: partItem.act,
    });
  });

  return columns;
}

function findStudentSubmissionInActivity(
  act: Activity,
  student: StudentUser,
  allActivities: Activity[]
): { sub: ActivitySubmission | null; isAdapted: boolean } {
  const matchStudent = (s: ActivitySubmission) =>
    s.studentId === student.id ||
    (Boolean(student.matricula) &&
      (s.matricula === student.matricula || s.studentId === student.matricula)) ||
    (Boolean(student.fullName) &&
      s.studentName?.trim().toLowerCase() === student.fullName.trim().toLowerCase());

  const direct = (act.submissions || []).find(matchStudent);
  if (direct) return { sub: direct, isAdapted: Boolean(act.isAdapted) };

  // Verifica se o estudante entregou pela versão adaptada (AEE) vinculada a esta AV
  if (!isActivityRecovery(act) && !isActivityParticipation(act)) {
    const childAdaps = getChildAdaptations(act, allActivities);
    for (const adp of childAdaps) {
      const adpSub = (adp.submissions || []).find(matchStudent);
      if (adpSub) return { sub: adpSub, isAdapted: true };
    }
  }

  return { sub: null, isAdapted: false };
}

function isSubmissionGraded(sub: ActivitySubmission | null): boolean {
  if (!sub) return false;
  if (sub.status === 'graded') return true;
  if (sub.status === 'pending' || sub.status === 'draft' || sub.status === 'returned') return false;
  return Number(sub.objectiveScore || 0) > 0 || Number(sub.essayScore || 0) > 0;
}

export function buildOrientationReportModel(params: {
  activities: Activity[];
  students: StudentUser[];
  teacher?: TeacherUser;
  selectedTurmas?: string[];
  includeArchived?: boolean;
}): OrientationReportModel {
  const { activities = [], students = [], selectedTurmas, includeArchived = false } = params;

  const scopedStudents = includeArchived
    ? students
    : students.filter((s) => !s.isArchived);
  const scopedActivities = includeArchived
    ? activities
    : activities.filter((a) => !a.isArchived);

  const availableTurmas = Array.from(
    new Set(scopedStudents.map((s) => (s.turma || '').trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }));

  const turmasIncluded =
    selectedTurmas && selectedTurmas.length > 0 && !selectedTurmas.includes('all')
      ? availableTurmas.filter((t) => selectedTurmas.includes(t))
      : availableTurmas;

  const activeStudentsInScope = scopedStudents.filter((st) =>
    turmasIncluded.some((t) => t.trim().toLowerCase() === (st.turma || '').trim().toLowerCase())
  );

  // Atividades relevantes para o escopo de turmas selecionado
  const activitiesInScope = scopedActivities.filter((act) =>
    turmasIncluded.length === 0
      ? true
      : turmasIncluded.some((t) => canStudentAccessActivity(act.turma, t))
  );

  const globalColumns = buildChronologicalActivityColumns(activitiesInScope, scopedActivities);
  const globalCodeMap = new Map<string, string>();
  globalColumns.forEach((col) => globalCodeMap.set(col.id, col.code));

  // 1. Quadro consolidado cronológico de atividades + adesão real
  const chronologicalActivities: OrientationChronologicalRow[] = globalColumns.map((col) => {
    const eligibleStudents = activeStudentsInScope.filter((st) =>
      canStudentAccessActivity(col.activity, st)
    );

    let deliveredCount = 0;
    let expectedCount = 0;

    eligibleStudents.forEach((st) => {
      const { sub } = findStudentSubmissionInActivity(col.activity, st, scopedActivities);

      if (col.isParticipation) {
        expectedCount++;
        if (sub && sub.status === 'graded') {
          deliveredCount++;
        }
        return;
      }

      if (col.isRecovery) {
        const recEval = evaluateStudentRecoveryStatus(col.activity, st, scopedActivities);
        if (recEval.countsInDenominator) expectedCount++;
        if (recEval.countsAsDelivered) deliveredCount++;
        return;
      }

      expectedCount++;
      if (sub && (sub.status === 'graded' || sub.status === 'pending')) {
        deliveredCount++;
      }
    });

    const adhesionRate =
      expectedCount > 0 ? Math.min(100, Math.round((deliveredCount / expectedCount) * 100)) : null;

    const matchingTurmas = turmasIncluded.filter((t) =>
      canStudentAccessActivity(col.activity.turma, t)
    );
    const turmasLabel =
      matchingTurmas.length > 0
        ? matchingTurmas.join(', ')
        : col.activity.turma || '—';

    return {
      id: col.id,
      code: col.code,
      title: col.title,
      type: col.type,
      dateDisplay: col.date.display,
      turmasLabel,
      maxGrade: col.maxGrade,
      deliveredCount,
      expectedCount,
      adhesionRate,
      isRecovery: col.isRecovery,
      isParticipation: col.isParticipation,
    };
  });

  // 2. Pauta nominal por turma com todas as notas dos alunos (usando os MESMOS códigos da Seção 1)
  let globalDelivered = 0;
  let globalExpected = 0;
  const globalStudentAverages: number[] = [];

  const turmas: OrientationTurmaReport[] = turmasIncluded.map((turmaName) => {
    const turmaStudents = activeStudentsInScope
      .filter((s) => (s.turma || '').trim().toLowerCase() === turmaName.trim().toLowerCase())
      .sort((a, b) => a.fullName.localeCompare(b.fullName, 'pt-BR'));

    const turmaScopedActs = scopedActivities.filter((act) =>
      canStudentAccessActivity(act.turma, turmaName)
    );
    const turmaColumns = buildChronologicalActivityColumns(
      turmaScopedActs,
      scopedActivities,
      globalCodeMap
    );

    let turmaDelivered = 0;
    let turmaExpected = 0;
    const turmaStudentAverages: number[] = [];

    const studentRows: OrientationStudentRow[] = turmaStudents.map((st, idx) => {
      let studentDelivered = 0;
      let studentExpected = 0;

      // Mapeia nota da AV mãe e de suas RPs para cálculo fiel da média (SED/SC: maior nota prevalece)
      const gradeByActivityId = new Map<string, number>();
      const cells: OrientationStudentCell[] = turmaColumns.map((col) => {
        const { sub, isAdapted } = findStudentSubmissionInActivity(col.activity, st, scopedActivities);
        const graded = isSubmissionGraded(sub);
        const numericGrade = graded && sub ? getSubmissionTotalGrade(sub) : null;
        if (numericGrade !== null) {
          gradeByActivityId.set(col.id, numericGrade);
        }

        if (col.isParticipation) {
          return {
            activityId: col.id,
            code: col.code,
            display: numericGrade !== null ? numericGrade.toFixed(1) : '—',
            numericGrade,
            isAdapted: false,
            isPending: false,
            isDispensed: false,
          };
        }

        if (col.isRecovery) {
          const recEval = evaluateStudentRecoveryStatus(col.activity, st, scopedActivities);
          if (recEval.countsInDenominator) studentExpected++;
          if (recEval.countsAsDelivered) studentDelivered++;

          if (numericGrade !== null) {
            return {
              activityId: col.id,
              code: col.code,
              display: numericGrade.toFixed(1),
              numericGrade,
              isAdapted,
              isPending: false,
              isDispensed: false,
            };
          }
          if (sub && sub.status === 'pending') {
            return {
              activityId: col.id,
              code: col.code,
              display: 'Corr.',
              numericGrade: null,
              isAdapted,
              isPending: false,
              isDispensed: false,
            };
          }
          if (recEval.state === 'required_returned') {
            return {
              activityId: col.id,
              code: col.code,
              display: 'Dev.',
              numericGrade: null,
              isAdapted: false,
              isPending: true,
              isDispensed: false,
            };
          }
          if (recEval.state === 'required_pending') {
            return {
              activityId: col.id,
              code: col.code,
              display: 'Pend.',
              numericGrade: null,
              isAdapted: false,
              isPending: true,
              isDispensed: false,
            };
          }
          if (recEval.state === 'optional_dispensed') {
            return {
              activityId: col.id,
              code: col.code,
              display: 'Disp.',
              numericGrade: null,
              isAdapted: false,
              isPending: false,
              isDispensed: true,
            };
          }
          return {
            activityId: col.id,
            code: col.code,
            display: '—',
            numericGrade: null,
            isAdapted: false,
            isPending: false,
            isDispensed: true,
          };
        }

        // Avaliação formal obrigatória
        studentExpected++;
        if (numericGrade !== null) {
          studentDelivered++;
          return {
            activityId: col.id,
            code: col.code,
            display: `${numericGrade.toFixed(1)}${isAdapted ? '*' : ''}`,
            numericGrade,
            isAdapted,
            isPending: false,
            isDispensed: false,
          };
        }
        if (sub && sub.status === 'pending') {
          studentDelivered++;
          return {
            activityId: col.id,
            code: col.code,
            display: isAdapted ? 'Corr.*' : 'Corr.',
            numericGrade: null,
            isAdapted,
            isPending: false,
            isDispensed: false,
          };
        }
        if (sub && sub.status === 'returned') {
          return {
            activityId: col.id,
            code: col.code,
            display: isAdapted ? 'Dev.*' : 'Dev.',
            numericGrade: null,
            isAdapted,
            isPending: true,
            isDispensed: false,
          };
        }

        return {
          activityId: col.id,
          code: col.code,
          display: '—',
          numericGrade: null,
          isAdapted: false,
          isPending: true,
          isDispensed: false,
        };
      });

      // Cálculo da média efetiva: para cada AV mãe, prevalece a maior nota entre AV e suas RPs;
      // RPs avulsas e PART entram quando avaliadas.
      const effectiveGrades: number[] = [];
      turmaColumns.forEach((col) => {
        if (!col.isRecovery && !col.isParticipation) {
          const avGrade = gradeByActivityId.get(col.id);
          const childRecGrades = turmaColumns
            .filter((c) => c.isRecovery && c.parentActivityId === col.id)
            .map((c) => gradeByActivityId.get(c.id))
            .filter((g): g is number => g !== undefined);

          const pool = [
            ...(avGrade !== undefined ? [avGrade] : []),
            ...childRecGrades,
          ];
          if (pool.length > 0) {
            effectiveGrades.push(Math.max(...pool));
          }
        } else if (col.isRecovery && !col.parentActivityId) {
          const g = gradeByActivityId.get(col.id);
          if (g !== undefined) effectiveGrades.push(g);
        } else if (col.isParticipation) {
          const g = gradeByActivityId.get(col.id);
          if (g !== undefined) effectiveGrades.push(g);
        }
      });

      const averageGrade =
        effectiveGrades.length > 0
          ? Number((effectiveGrades.reduce((acc, v) => acc + v, 0) / effectiveGrades.length).toFixed(1))
          : null;

      if (averageGrade !== null) {
        turmaStudentAverages.push(averageGrade);
        globalStudentAverages.push(averageGrade);
      }

      turmaDelivered += studentDelivered;
      turmaExpected += studentExpected;
      globalDelivered += studentDelivered;
      globalExpected += studentExpected;

      return {
        index: idx + 1,
        studentId: st.id,
        fullName: st.fullName,
        matricula: st.matricula || '',
        isPne: isStudentPNE(st),
        isRad: st.tag?.toUpperCase() === 'RAD',
        cells,
        averageGrade,
        deliveredCount: studentDelivered,
        expectedCount: studentExpected,
        adhesionRate:
          studentExpected > 0
            ? Math.min(100, Math.round((studentDelivered / studentExpected) * 100))
            : null,
      };
    });

    return {
      turmaName,
      studentsCount: turmaStudents.length,
      pneCount: turmaStudents.filter((s) => isStudentPNE(s)).length,
      activities: turmaColumns,
      studentRows,
      deliveredTotal: turmaDelivered,
      expectedTotal: turmaExpected,
      adhesionRate:
        turmaExpected > 0 ? Math.min(100, Math.round((turmaDelivered / turmaExpected) * 100)) : null,
      averageGrade:
        turmaStudentAverages.length > 0
          ? Number(
              (
                turmaStudentAverages.reduce((acc, v) => acc + v, 0) / turmaStudentAverages.length
              ).toFixed(1)
            )
          : null,
    };
  });

  const now = new Date();
  const totalFormalActivities = globalColumns.filter((c) => !c.isRecovery && !c.isParticipation).length;
  const totalRecoveries = globalColumns.filter((c) => c.isRecovery).length;
  const totalParticipations = globalColumns.filter((c) => c.isParticipation).length;
  const undatedActivitiesCount = globalColumns.filter((c) => c.date.timestamp === null).length;
  const allMaxGradesAreTen =
    globalColumns.length > 0 && globalColumns.every((c) => Math.abs(c.maxGrade - 10) < 0.001);

  return {
    generatedAtIso: now.toISOString(),
    generatedAtDisplay: now.toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }),
    turmasIncluded,
    summary: {
      totalTurmas: turmas.length,
      totalStudents: activeStudentsInScope.length,
      totalPneStudents: activeStudentsInScope.filter((s) => isStudentPNE(s)).length,
      totalFormalActivities,
      totalRecoveries,
      totalParticipations,
      totalDelivered: globalDelivered,
      totalExpected: globalExpected,
      overallAdhesionRate:
        globalExpected > 0
          ? Math.min(100, Math.round((globalDelivered / globalExpected) * 100))
          : null,
      overallAverageGrade:
        globalStudentAverages.length > 0
          ? Number(
              (
                globalStudentAverages.reduce((acc, v) => acc + v, 0) / globalStudentAverages.length
              ).toFixed(1)
            )
          : null,
      allMaxGradesAreTen,
      undatedActivitiesCount,
    },
    chronologicalActivities,
    turmas,
  };
}

export function buildDefaultOrientationObservations(
  model: OrientationReportModel,
  meta: OrientationObservationsMetadata = {}
): string {
  const period = meta.periodLabel?.trim() || 'este trimestre letivo';
  const overallPct =
    model.summary.overallAdhesionRate !== null
      ? `${model.summary.overallAdhesionRate}% (${model.summary.totalDelivered} de ${model.summary.totalExpected} entregas previstas)`
      : 'sem entregas obrigatórias previstas no período';

  const perTurmaSummary = model.turmas
    .map((t) => {
      const rate = t.adhesionRate !== null ? `${t.adhesionRate}%` : 'sem previsão';
      const avg = t.averageGrade !== null ? ` | média ${t.averageGrade.toFixed(1)}` : '';
      return `${formatTurmaTitle(t.turmaName)}: ${rate} de adesão (${t.studentsCount} alunos${avg})`;
    })
    .join('; ');

  const teamParts: string[] = [];
  teamParts.push(
    meta.directorName?.trim()
      ? `Direção (${meta.directorName.trim()})`
      : 'Direção Escolar'
  );
  teamParts.push(
    meta.supervisorName?.trim()
      ? `Supervisão Escolar (${meta.supervisorName.trim()})`
      : 'Supervisão Escolar'
  );
  teamParts.push(
    meta.advisorName?.trim()
      ? `Orientação Educacional (${meta.advisorName.trim()})`
      : 'Orientação Educacional'
  );
  teamParts.push(
    meta.secretaryName?.trim()
      ? `Secretaria Escolar (${meta.secretaryName.trim()})`
      : 'Secretaria Escolar'
  );

  const teamLine =
    teamParts.length > 1
      ? `${teamParts.slice(0, -1).join(', ')} e ${teamParts[teamParts.length - 1]}`
      : teamParts[0];

  const lines = [
    `Síntese de Adesão: No encerramento de ${period}, registrou-se taxa geral de adesão de ${overallPct}, contemplando ${model.summary.totalStudents} estudante(s) em ${model.summary.totalTurmas} turma(s), com ${model.summary.totalFormalActivities} avaliação(ões) regular(es) e ${model.summary.totalRecoveries} oportunidade(s) de Recuperação Paralela.`,
  ];

  if (perTurmaSummary) {
    lines.push(`Desempenho por turma: ${perTurmaSummary}.`);
  }

  lines.push(
    `É com grande alegria e senso de dever cumprido que concluímos mais um trimestre de caminhada pedagógica junto aos nossos estudantes. Deixo registrado meu sincero agradecimento à ${teamLine} pelo acolhimento, parceria diária e suporte fundamental para a realização deste trabalho.`
  );

  return lines.join('\n\n');
}
