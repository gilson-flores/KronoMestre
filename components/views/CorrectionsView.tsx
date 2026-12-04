'use client';
import { TurmaFilterDropdown, extractAllTurmasFromData, isTurmaMatchedByFilter } from '@/components/TurmaFilterDropdown';

import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  CheckCircle2, AlertTriangle, RefreshCw, Search, Filter, Users, ChevronDown, ChevronUp, FileCheck, FileText, Clock, Crown, Sparkles, Star
} from 'lucide-react';
import { Activity, StudentUser } from '@/lib/types';
import { getOriginalTurmas, getTurmaLabel, getYearFromTurma, isActivityAdapted, getActivityStudentAndSubmissionCounts, recalculateActivityObjectiveSubmissions, computeClassEssaySimilarity, getActivityGradeDistribution, isActivityParticipation, canStudentAccessActivity } from '@/lib/studentUtils';
import { resolveGroupReplicationTargets } from '@/lib/groupActivityUtils';

interface CorrectionsViewProps {
  onSaveActivity?: (updatedActivity: Activity, options?: { silent?: boolean; skipScroll?: boolean; customMessage?: string; rcoOnly?: boolean }) => void;
  activities: Activity[];
  students: StudentUser[];
  isLoading: boolean;
  hasError: boolean;
  onRetry: () => void;
  onUpdateSubmission: (
    activityId: string,
    studentId: string,
    essayScore: number,
    feedback: string,
    status: 'graded' | 'returned' | 'draft',
    extraPoints?: number,
    registeredInStateSystem?: boolean
  ) => void;
  initialSelectedActivityId?: string | null;
}

export function formatShortActivityName(act: Activity, allList: Activity[]): string {
  const isRec = Boolean(act.isRecovery || act.type === 'Recuperação Paralela' || act.recoveryFromId);
  if (isRec) {
    const recList = allList.filter((a) => a.isRecovery || a.type === 'Recuperação Paralela' || Boolean(a.recoveryFromId));
    const idx = recList.findIndex((a) => a.id === act.id);
    return `RP${idx >= 0 ? idx + 1 : 1}`;
  }
  const isAdapted = isActivityAdapted(act) || act.activityDomain === 'adapted_aee';
  if (isAdapted) {
    const adpList = allList.filter((a) => isActivityAdapted(a) || a.activityDomain === 'adapted_aee');
    const idx = adpList.findIndex((a) => a.id === act.id);
    return `(AEE) AV${idx >= 0 ? idx + 1 : 1}`;
  }
  const regList = allList.filter((a) => !a.isRecovery && a.type !== 'Recuperação Paralela' && !a.recoveryFromId && !isActivityAdapted(a) && a.activityDomain !== 'adapted_aee');
  const idx = regList.findIndex((a) => a.id === act.id);
  const num = idx >= 0 ? idx + 1 : 1;
  const modeLabel = act.isGameActivity || act.gameData || act.type === 'Jogo Avaliativo' ? 'KronoGame' : act.type || 'Avaliação';
  return `(${modeLabel}) AV${num}`;
}

export const CorrectionsView: React.FC<CorrectionsViewProps> = ({
  onSaveActivity,
  activities,
  students,
  isLoading,
  hasError,
  onRetry,
  onUpdateSubmission,
  initialSelectedActivityId,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTurma, setSelectedTurma] = useState<string>('Todas');
  const [selectedTurmas, setSelectedTurmas] = useState<string[]>(['all']);
  const [isFilterExpanded, setIsFilterExpanded] = useState(false);
  
  // Novo Estado de Filtro de Correção
  const [correctionFilter, setCorrectionFilter] = useState<'pendentes' | 'corrigidas' | 'inativas' | 'todas'>('todas');
  const [rcoFilterByAct, setRcoFilterByAct] = useState<Record<string, 'todos' | 'sem_rco' | 'com_rco'>>({});
  const [behaviorTagsMap, setBehaviorTagsMap] = useState<Record<string, string[]>>({});
  const [batchAiActId, setBatchAiActId] = useState<string | null>(null);
  const rcoShadowRef = useRef<Record<string, { list: string[]; ts: number }>>({});

  const PARTICIPATION_QUICK_TAGS = [
    'Participativo',
    'Respeitoso',
    'Focado em aula',
    'Colaborou com a turma',
    'Conversas paralelas',
    'Uso de celular',
    'Faltas / atrasos',
    'Evoluiu bem',
  ];

  const getParticipationRowsForActivity = (act: Activity) => {
    const existingSubs = Array.isArray(act.submissions) ? act.submissions : [];
    const eligibleStudents = students.filter(
      (st) => !st.isArchived && canStudentAccessActivity(act, st)
    );
    const byId = new Map<string, any>();
    existingSubs.forEach((s) => byId.set(s.studentId, s));
    eligibleStudents.forEach((st) => {
      if (!byId.has(st.id)) {
        byId.set(st.id, {
          studentId: st.id,
          studentName: st.fullName,
          matricula: st.matricula || '',
          tag: st.tag,
          avatarUrl: st.avatarUrl || '',
          submittedAt: '',
          objectiveScore: 0,
          maxObjectiveScore: 0,
          essayScore: undefined,
          maxEssayScore: act.maxGrade || 10,
          status: 'pending',
          essayAnswer: '',
          teacherFeedback: '',
          _isParticipationStub: true,
        });
      }
    });
    return Array.from(byId.values());
  };
  
  const [expandedActId, setExpandedActId] = useState<string | null>(initialSelectedActivityId || null);
  const [expandedStudentId, setExpandedStudentId] = useState<string | null>(null);

  const [draftScores, setDraftScores] = useState<{ [key: string]: string }>({});
  const [draftFeedbacks, setDraftFeedbacks] = useState<{ [key: string]: string }>({});
  const [aiLoadingKey, setAiLoadingKey] = useState<string | null>(null);
  const [localToast, setLocalToast] = useState<{ type: 'success' | 'info' | 'error'; message: string } | null>(null);
  const triggerLocalToast = (type: 'success' | 'info' | 'error', message: string) => {
    setLocalToast({ type, message });
    setTimeout(() => {
      setLocalToast((prev) => (prev?.message === message ? null : prev));
    }, 4500);
  };

  const [aiAnalysisMap, setAiAnalysisMap] = useState<Record<string, {
    suggestedScore: number;
    feedback: string;
    themeFidelity: string;
    keywordsCheck: string;
    structureCheck: string;
    grammarCheck: string;
    aiUsagePercentage: number;
    aiUsageAnalysis: string;
    charCount: number;
    minChars: number;
    analysisSource?: 'gemini' | 'local_fallback';
    fallbackReason?: string;
  }>>({});

  const handleReevaluateObjectives = (originalAct: Activity, targetStudentId?: string, studentName?: string) => {
    if (!onSaveActivity) return;
    const result = recalculateActivityObjectiveSubmissions(originalAct, targetStudentId);
    if (result.recalculatedCount === 0) {
      triggerLocalToast(
        'info',
        targetStudentId
          ? `Nenhuma resposta objetiva gravada encontrada para ${studentName || 'este aluno'}.`
          : 'Nenhuma entrega possui respostas objetivas individuais salvas para reavaliar.'
      );
      return;
    }
    onSaveActivity(result.updatedActivity);
    if (targetStudentId) {
      triggerLocalToast(
        'success',
        result.changedCount > 0
          ? `Nota objetiva de ${studentName || 'aluno'} atualizada conforme o gabarito!`
          : `Gabarito conferido para ${studentName || 'aluno'}: pontuação já estava atualizada.`
      );
    } else {
      triggerLocalToast(
        'success',
        `Reavaliação concluída: ${result.recalculatedCount} entrega(s) verificada(s), ${result.changedCount} nota(s) objetiva(s) atualizada(s)${result.skippedWithoutAnswersCount > 0 ? ` (${result.skippedWithoutAnswersCount} sem marcação individual)` : ''}.`
      );
    }
  };

  const handleToggleStudentRco = (originalAct: Activity, studentId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!onSaveActivity) return;
    const shadow = rcoShadowRef.current[originalAct.id];
    const currentList =
      shadow && Date.now() - shadow.ts < 1500
        ? shadow.list
        : Array.isArray(originalAct.rcoPostedStudentIds)
        ? originalAct.rcoPostedStudentIds
        : [];
    const exists = currentList.includes(studentId);
    const nextList = exists ? currentList.filter((id) => id !== studentId) : [...currentList, studentId];
    rcoShadowRef.current[originalAct.id] = { list: nextList, ts: Date.now() };
    const totalSubs = (originalAct.submissions || []).length;
    const allPosted = totalSubs > 0 && (originalAct.submissions || []).every((s) => nextList.includes(s.studentId));
    onSaveActivity(
      {
        ...originalAct,
        rcoPostedStudentIds: nextList,
        isRcoPosted: allPosted,
      },
      { silent: true, rcoOnly: true }
    );
  };

  const handleRunAiEssayCorrection = async (act: Activity, sub: any, studentTurma?: string, sameClassSimilarity?: { matchCount: number; maxSimilarity: number; turma: string }) => {
    const subKey = `${act.id}_${sub.studentId}`;
    const essayText = (sub.essayAnswer || "").trim();
    if (!essayText) return;
    setAiLoadingKey(subKey);
    try {
      const essayQuestions = (act.questions || []).filter((q: any) => q.type === "essay");
      const essayQuestion: any = essayQuestions[0] || (act.questions || [])[0];
      const questionStatement =
        essayQuestions.length > 1
          ? essayQuestions.map((q: any, i: number) => `Questão ${i + 1}: ${q.statement || ''}`).join(' | ')
          : essayQuestion?.statement || act.description || act.title || "Questão dissertativa de Sociologia";
      const keywords = essayQuestions
        .map((q: any) => q.keywords || '')
        .filter(Boolean)
        .join(', ') || (act as any).keywords || "";
      const minChars = Number(
        essayQuestion?.minCharacters || essayQuestion?.minChars || (act as any).minCharacters || (act as any).minChars || 150
      );
      const gradeDist = getActivityGradeDistribution(act as any);
      const maxEssayScore = Number(
        gradeDist.hasEssay && gradeDist.maxEssayGrade > 0
          ? gradeDist.maxEssayGrade
          : sub.maxEssayScore > 0
          ? sub.maxEssayScore
          : act.maxGrade || 10
      );

      const res = await fetch("/api/gemini/correct-essay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          essayAnswer: essayText,
          questionStatement,
          activityTitle: act.title || "",
          activityDescription: act.description || "",
          supportMaterial: act.supportMaterial || "",
          keywords,
          turma: studentTurma || act.turma || "Ensino Médio",
          maxEssayScore,
          minChars,
          sameClassSimilarity: sameClassSimilarity || null,
        }),
      });
      const data = await res.json();
      if (data && !data.error) {
        const suggested = data.suggestedScore !== undefined ? Number(data.suggestedScore) : 0;
        const fb = data.feedback || "";
        setDraftScores((prev) => ({ ...prev, [subKey]: String(suggested) }));
        setDraftFeedbacks((prev) => ({ ...prev, [subKey]: fb }));
        setAiAnalysisMap((prev) => ({
          ...prev,
          [subKey]: {
            suggestedScore: suggested,
            feedback: fb,
            themeFidelity: data.themeFidelity || "",
            keywordsCheck: data.keywordsCheck || "",
            structureCheck: data.structureCheck || "",
            grammarCheck: data.grammarCheck || "",
            aiUsagePercentage: Number(data.aiUsagePercentage ?? 0),
            aiUsageAnalysis: data.aiUsageAnalysis || "",
            charCount: essayText.length,
            minChars,
            analysisSource: data.analysisSource || 'gemini',
            fallbackReason: data.fallbackReason,
          },
        }));
        triggerLocalToast(
          data.analysisSource === 'local_fallback' ? 'info' : 'success',
          data.analysisSource === 'local_fallback'
            ? 'Análise concluída via motor local (API Gemini indisponível no momento).'
            : 'Análise pedagógica da IA concluída com base nos 4 critérios!'
        );
      }
    } catch (err) {
      console.error("Erro na correção por IA:", err);
      triggerLocalToast('error', 'Falha ao consultar a IA para correção dissertativa.');
    } finally {
      setAiLoadingKey(null);
    }
  };

  const handleToggleBehaviorTag = (subKey: string, tag: string) => {
    setBehaviorTagsMap((prev) => {
      const current = prev[subKey] || [];
      const next = current.includes(tag) ? current.filter((t) => t !== tag) : [...current, tag];
      return { ...prev, [subKey]: next };
    });
  };

  const handleRunParticipationAiFeedback = async (
    act: Activity,
    sub: any,
    studentName: string
  ) => {
    const subKey = `${act.id}_${sub.studentId}`;
    const rawScore =
      draftScores[subKey] !== undefined
        ? draftScores[subKey]
        : sub.essayScore !== undefined
        ? String(sub.essayScore)
        : '';
    const parsedScore = parseFloat(String(rawScore).replace(',', '.'));
    if (rawScore === '' || isNaN(parsedScore)) {
      triggerLocalToast('info', `Digite a nota de participação de ${studentName} antes de gerar o feedback da IA.`);
      return;
    }

    setAiLoadingKey(subKey);
    try {
      const res = await fetch('/api/gemini/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studentName,
          activityTitle: act.title,
          grade: parsedScore,
          maxGrade: act.maxGrade || 10,
          evaluationFormat: 'participation_behavior',
          behaviorTags: behaviorTagsMap[subKey] || [],
          customInstructions: act.description || '',
          feedbackType: 'serious',
        }),
      });
      const data = await res.json();
      if (data?.feedback) {
        setDraftFeedbacks((prev) => ({ ...prev, [subKey]: data.feedback }));
        triggerLocalToast('success', `Feedback de participação gerado pela IA para ${studentName}!`);
      }
    } catch {
      triggerLocalToast('error', 'Falha ao gerar feedback de participação com a IA.');
    } finally {
      setAiLoadingKey(null);
    }
  };

  const handleBatchParticipationAiFeedback = async (act: Activity, rows: any[]) => {
    const candidates = rows.filter((sub) => {
      const subKey = `${act.id}_${sub.studentId}`;
      const rawScore =
        draftScores[subKey] !== undefined
          ? draftScores[subKey]
          : sub.essayScore !== undefined
          ? String(sub.essayScore)
          : '';
      const hasScore = rawScore !== '' && !isNaN(parseFloat(String(rawScore).replace(',', '.')));
      const existingFb =
        draftFeedbacks[subKey] !== undefined
          ? draftFeedbacks[subKey]
          : (sub.teacherFeedback || '');
      return hasScore && !String(existingFb).trim();
    });

    if (candidates.length === 0) {
      triggerLocalToast('info', 'Nenhum aluno com nota lançada e sem feedback pendente para gerar em lote.');
      return;
    }

    setBatchAiActId(act.id);
    let generatedCount = 0;
    try {
      for (const sub of candidates) {
        const subKey = `${act.id}_${sub.studentId}`;
        const matched = students.find((s) => s.id === sub.studentId);
        const studentName = sub.studentName || matched?.fullName || 'Estudante';
        const rawScore =
          draftScores[subKey] !== undefined
            ? draftScores[subKey]
            : String(sub.essayScore ?? 0);
        const parsedScore = parseFloat(String(rawScore).replace(',', '.'));

        const res = await fetch('/api/gemini/feedback', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            studentName,
            activityTitle: act.title,
            grade: parsedScore,
            maxGrade: act.maxGrade || 10,
            evaluationFormat: 'participation_behavior',
            behaviorTags: behaviorTagsMap[subKey] || [],
            customInstructions: act.description || '',
            feedbackType: 'serious',
          }),
        });
        const data = await res.json();
        if (data?.feedback) {
          onUpdateSubmission(act.id, sub.studentId, parsedScore, data.feedback, 'graded');
          setDraftFeedbacks((prev) => {
            const next = { ...prev };
            delete next[subKey];
            return next;
          });
          setDraftScores((prev) => {
            const next = { ...prev };
            delete next[subKey];
            return next;
          });
          generatedCount++;
        }
      }
      triggerLocalToast('success', `${generatedCount} feedback(s) de participação gerados e salvos pela IA!`);
    } catch {
      triggerLocalToast('error', 'Erro parcial ao gerar feedbacks de participação em lote.');
    } finally {
      setBatchAiActId(null);
    }
  };

  const turmasDisponiveis = useMemo(() => extractAllTurmasFromData(students, activities.map((a) => a.turma)), [students, activities]);

  useEffect(() => {
    if (initialSelectedActivityId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setExpandedActId(initialSelectedActivityId);
      // Se abriu via atalho, garante que o filtro seja "todas" para não esconder a atividade se ela já estiver corrigida
      setCorrectionFilter('todas');
    }
  }, [initialSelectedActivityId]);

  // Filtra as atividades que possuem envios baseados no filtro atual (Pendentes, Corrigidas ou Todas com entregas)
  const filteredActivities = useMemo(() => {
    return activities.filter((act) => {
      if (!isTurmaMatchedByFilter(act.turma, selectedTurmas, turmasDisponiveis, 'activity')) {
        return false;
      }

      const targetStudents = students.filter((s) =>
        isTurmaMatchedByFilter(s.turma, selectedTurmas, turmasDisponiveis, 'student')
      );
      const metrics = getActivityStudentAndSubmissionCounts(act, activities, targetStudents);
      const subs = (metrics.submissionsList && metrics.submissionsList.length > 0)
        ? metrics.submissionsList
        : (act.submissions || []);

      const isInactiveOrClosed = act.status === 'Inativo' || act.status === 'Prazo Encerrado';

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchesTitle = Boolean(act.title && act.title.toLowerCase().includes(q));
        const matchesTurma = Boolean(act.turma && act.turma.toLowerCase().includes(q));
        const matchesStudent = subs.some((sub) => {
          const st = students.find((s) => s.id === sub.studentId || (s.matricula && s.matricula === sub.matricula));
          const nameToMatch = (st ? (st.fullName || st.name) : sub.studentName) || '';
          return nameToMatch.toLowerCase().includes(q);
        });
        if (!matchesTitle && !matchesTurma && !matchesStudent) return false;
        return true;
      }

      if (correctionFilter === 'inativas') {
        return isInactiveOrClosed;
      }
      const isParticipationAct = isActivityParticipation(act);
      if (correctionFilter === 'pendentes') {
        if (isParticipationAct) {
          const rows = getParticipationRowsForActivity(act);
          return rows.some((r) => r.status !== 'graded');
        }
        return subs.some((s) => s.status === 'pending');
      }
      if (correctionFilter === 'corrigidas') {
        return subs.length > 0 && subs.some((s) => s.status === 'graded' || s.status === 'returned');
      }

      // 'todas': exibe atividades com entregas, inativas/encerradas OU Participação e Comportamento
      return subs.length > 0 || isInactiveOrClosed || isParticipationAct;
    });
  }, [activities, selectedTurmas, turmasDisponiveis, searchQuery, correctionFilter, students]);

  const totalPendingGlobal = useMemo(() => {
    let count = 0;
    activities.forEach(act => {
      count += (act.submissions?.filter(s => s.status === 'pending').length || 0);
    });
    return count;
  }, [activities]);

  const handleScoreChange = (subKey: string, val: string) => {
    setDraftScores((prev) => ({ ...prev, [subKey]: val }));
  };

  const handleFeedbackChange = (subKey: string, val: string) => {
    setDraftFeedbacks((prev) => ({ ...prev, [subKey]: val }));
  };

  const handleSaveGrade = (act: Activity, studentId: string, action: 'graded' | 'returned', existingSub?: any, studentLabel?: string) => {
    const subKey = `${act.id}_${studentId}`;
    const isGameScoreMode = Boolean((act.isGameActivity || act.type === 'Jogo Avaliativo') && !(Number(existingSub?.maxEssayScore || 0) > 0));
    const fallbackExistingScore = isGameScoreMode
      ? (existingSub?.objectiveScore !== undefined ? String(existingSub.objectiveScore) : '0')
      : (existingSub?.essayScore !== undefined ? String(existingSub.essayScore) : '0');
    const rawScore = draftScores[subKey] !== undefined ? draftScores[subKey] : fallbackExistingScore;
    let parsedScore = parseFloat(String(rawScore).replace(',', '.') || '0');

    if (action === 'graded' && (isNaN(parsedScore) || parsedScore < 0)) {
      parsedScore = 0;
    }

    const feedback = draftFeedbacks[subKey] !== undefined
      ? draftFeedbacks[subKey]
      : (existingSub?.teacherFeedback || '');
    onUpdateSubmission(act.id, studentId, parsedScore, feedback, action);

    setDraftScores(prev => { const next = {...prev}; delete next[subKey]; return next; });
    setDraftFeedbacks(prev => { const next = {...prev}; delete next[subKey]; return next; });
    setExpandedStudentId(null);
    triggerLocalToast(
      'success',
      action === 'returned'
        ? `Atividade devolvida para ${studentLabel || 'o aluno'} refazer.`
        : `Nota de ${studentLabel || 'aluno'} salva com sucesso!`
    );
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center p-12 text-muted animate-pulse">
        <RefreshCw className="w-6 h-6 animate-spin mr-3" /> Carregando mesa de correções...
      </div>
    );
  }

  if (hasError) {
    return (
      <div className="p-8 text-center bg-rose-500/10 border border-rose-500/20 rounded-3xl">
        <AlertTriangle className="w-10 h-10 text-rose-400 mx-auto mb-3" />
        <p className="text-rose-400 font-bold mb-4">Falha ao carregar as pendências de correção.</p>
        <button onClick={onRetry} className="px-4 py-2 bg-rose-500 hover:bg-rose-600 text-white rounded-xl font-bold">
          Tentar Novamente
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6 sm:space-y-8 animate-fadeIn pb-12">
      {/* Header Central de Correções */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-border">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="p-2 rounded-xl bg-sky-500/10 border border-sky-500/30 text-sky-400">
              <FileCheck className="w-5 h-5" />
            </span>
            <span className="text-xs font-black uppercase tracking-wider text-sky-400">
              Mesa de Trabalho do Professor
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl md:text-4xl font-black text-foreground tracking-tight flex items-center gap-3">
            Central de Correções
            {totalPendingGlobal > 0 && (
              <span className="text-xs px-3 py-1 rounded-full bg-rose-500 text-white shadow-lg shadow-rose-500/30">
                {totalPendingGlobal} na fila geral
              </span>
            )}
          </h1>
          <p className="text-xs sm:text-sm text-muted mt-1 max-w-2xl leading-relaxed">
            Avalie redações, revise entregas físicas e devolva missões para os alunos refazerem. Foco total no rendimento.
          </p>
        </div>
      </div>

      {/* Barra de Filtros Inteligente */}
      <div className="glass-panel p-4 sm:p-5 rounded-3xl border border-border bg-surface shadow-md space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-1 items-center gap-2">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar atividade por título ou turma..."
                className="w-full bg-background border border-border rounded-2xl pl-10 pr-4 py-2.5 text-xs text-foreground focus:outline-none focus:border-sky-400 transition-all"
              />
            </div>
            
            <TurmaFilterDropdown
              turmasList={turmasDisponiveis}
              selectedTurmas={selectedTurmas}
              onChange={setSelectedTurmas}
              students={students}
              totalCountLabel="alunos"
            />
          </div>

          {/* Filtro de Status de Correção (Pílulas) */}
          <div className="flex items-center gap-1.5 p-1 bg-background rounded-2xl border border-border overflow-x-auto">
            <button
              onClick={() => setCorrectionFilter('pendentes')}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                correctionFilter === 'pendentes'
                  ? 'bg-sky-500 text-slate-900 shadow-sm'
                  : 'text-muted hover:text-foreground hover:bg-surface-hover'
              }`}
            >
              Fila Pendente
            </button>
            <button
              onClick={() => setCorrectionFilter('corrigidas')}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                correctionFilter === 'corrigidas'
                  ? 'bg-sky-500 text-slate-900 shadow-sm'
                  : 'text-muted hover:text-foreground hover:bg-surface-hover'
              }`}
            >
              Já Corrigidas
            </button>
            <button
              onClick={() => setCorrectionFilter('inativas')}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                correctionFilter === 'inativas'
                  ? 'bg-amber-500 text-slate-900 shadow-sm'
                  : 'text-amber-400 hover:bg-amber-500/10'
              }`}
            >
              Inativas / Encerradas
            </button>
            <button
              onClick={() => setCorrectionFilter('todas')}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                correctionFilter === 'todas'
                  ? 'bg-sky-500 text-slate-900 shadow-sm'
                  : 'text-muted hover:text-foreground hover:bg-surface-hover'
              }`}
            >
              Ver Todas
            </button>
          </div>
        </div>

        {isFilterExpanded && (
          <div className="pt-3 border-t border-border animate-fadeIn flex flex-wrap gap-2">
            <button
              onClick={() => { setSelectedTurma('Todas'); setIsFilterExpanded(false); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer border ${
                selectedTurma === 'Todas' ? 'bg-sky-500 text-slate-900 border-sky-500' : 'bg-background text-muted border-border hover:border-sky-500/50'
              }`}
            >
              Todas as Turmas
            </button>
            {turmasDisponiveis.map((t) => (
              <button
                key={t}
                onClick={() => { setSelectedTurma(t); setIsFilterExpanded(false); }}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer border flex items-center gap-1.5 ${
                  selectedTurma === t ? 'bg-sky-500 text-slate-900 border-sky-500' : 'bg-background text-muted border-border hover:border-sky-500/50'
                }`}
              >
                <Users className="w-3.5 h-3.5 opacity-70" />
                Turma {getTurmaLabel(t)}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Lista de Atividades para Correção */}
      <div className="space-y-4">
        {filteredActivities.length === 0 ? (
          <div className="p-12 text-center rounded-3xl border border-dashed border-border bg-surface text-muted space-y-3 shadow-sm">
            <CheckCircle2 className="w-12 h-12 mx-auto text-emerald-500/50" />
            <p className="text-base font-bold text-foreground">Sua mesa está limpa!</p>
            <p className="text-xs">Não há nenhuma entrega de aluno correspondente a este filtro.</p>
          </div>
        ) : (
          filteredActivities.map((originalAct) => {
            const targetStudents = students.filter((s) => isTurmaMatchedByFilter(s.turma, selectedTurmas, turmasDisponiveis, 'student'));
            const metrics = getActivityStudentAndSubmissionCounts(originalAct, activities, targetStudents);
            const act = { ...originalAct, submissions: metrics.submissionsList, totalStudents: metrics.expectedStudentsCount };
            const subs = act.submissions || [];
            let displaySubs = subs;
          if (searchQuery) {
            const q = searchQuery.toLowerCase();
            displaySubs = subs.filter(sub => {
              const st = students.find(s => s.id === sub.studentId || (s.matricula && s.matricula === sub.matricula));
              const nameToMatch = (st ? (st.fullName || st.name) : sub.studentName) || "";
              return nameToMatch.toLowerCase().includes(q) || (act.title && act.title.toLowerCase().includes(q));
            });
            if (displaySubs.length === 0) return null; // Oculta tudo se não for o aluno pesquisado
          }
          const pendingSubs = displaySubs.filter((s) => s.status === 'pending');
          const gradedSubs = displaySubs.filter((s) => s.status === 'graded');
          const returnedSubs = displaySubs.filter((s) => s.status === 'returned');
          if (searchQuery.trim()) {
            if (correctionFilter === 'pendentes' && pendingSubs.length === 0 && returnedSubs.length === 0) return null;
            if (correctionFilter === 'corrigidas' && gradedSubs.length === 0) return null;
          }

          const isExpanded = expandedActId === act.id || Boolean(searchQuery.trim());
            const shortName = formatShortActivityName(act, activities);
            const isRec = Boolean(act.isRecovery || act.type === 'Recuperação Paralela' || act.recoveryFromId);

            const totalStudents = act.totalStudents || 1;
            const totalDelivered = subs.length;
            const progress = totalStudents > 0 ? Math.round((totalDelivered / totalStudents) * 100) : 0;

            return (
              <div key={act.id} className="glass-panel rounded-3xl border border-border bg-surface shadow-md transition-all overflow-hidden">
                {/* Card Minimalista da Atividade (Com Progress Bar) */}
                <div className="p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="flex items-start gap-4 min-w-0 flex-1">
                    <div className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 border shadow-sm ${
                      pendingSubs.length > 0 ? 'bg-sky-500/10 border-sky-500/30 text-sky-400' : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                    }`}>
                      {pendingSubs.length > 0 ? <FileCheck className="w-6 h-6" /> : <CheckCircle2 className="w-6 h-6" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 mb-1 flex-wrap">
                        <span className={`text-[10px] font-black px-2 py-0.5 rounded-md border ${
                          isRec ? 'bg-amber-500/20 text-amber-300 border-amber-500/40' : 'bg-sky-500/20 text-sky-400 border-sky-500/40'
                        }`}>
                          {shortName}
                        </span>
                        
                        {pendingSubs.length > 0 && (
                          <span className="text-[10px] font-bold text-rose-400 bg-rose-500/10 px-2 py-0.5 rounded-md border border-rose-500/20">
                            {pendingSubs.length} na fila
                          </span>
                        )}
                        {gradedSubs.length > 0 && (
                          <span className="text-[10px] font-bold text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-md border border-emerald-500/20">
                            {gradedSubs.length} corrigidas
                          </span>
                        )}
                        {act.isRcoPosted && (
                          <span className="text-[10px] font-bold text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-md border border-emerald-500/20">✅ RCO Lançado</span>
                        )}
                      </div>
                      
                      <h3 className="text-base sm:text-lg font-black text-foreground truncate">{act.title}</h3>
                      
                      {/* Barra de Progresso Visível */}
                      <div className="flex items-center gap-3 mt-2 max-w-sm">
                        <div className="flex-1 h-1.5 bg-background rounded-full overflow-hidden border border-border">
                          <div className={`h-full rounded-full ${pendingSubs.length > 0 ? 'bg-sky-400' : 'bg-emerald-400'}`} style={{ width: `${progress}%` }} />
                        </div>
                        <span className="text-[10px] font-bold text-muted whitespace-nowrap">
                          {totalDelivered}/{totalStudents} entregas
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="shrink-0 border-t md:border-t-0 border-border pt-3 md:pt-0 mt-3 md:mt-0 flex flex-wrap items-center gap-2">
                    {(originalAct.questions || []).some((q: any) => q.type === 'multiple_choice' || (q.type !== 'essay' && Array.isArray(q.options))) && subs.length > 0 && (
                      <button
                        type="button"
                        onClick={() => handleReevaluateObjectives(originalAct)}
                        className="py-2 px-3.5 font-bold text-xs rounded-xl flex items-center gap-1.5 border bg-sky-500/10 hover:bg-sky-500/20 border-sky-500/35 text-sky-300 transition-all cursor-pointer active:scale-95"
                        title="Recalcular notas objetivas de todas as entregas (já corrigidas e pendentes) com base no gabarito atual"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Reavaliar Objetivas</span>
                      </button>
                    )}
                    <div className="py-2 px-3.5 font-bold text-xs rounded-xl flex items-center gap-1.5 border bg-background border-border text-muted">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                      <span>
                        RCO: {subs.filter((s) => (originalAct.rcoPostedStudentIds || []).includes(s.studentId)).length}/{subs.length} lançados
                      </span>
                    </div>
                    <button
                      onClick={() => setExpandedActId(isExpanded ? null : act.id)}
                      className={`w-full md:w-auto py-2 px-6 font-bold text-xs rounded-xl transition-all cursor-pointer flex items-center justify-center gap-2 border ${
                        isExpanded ? 'bg-sky-500/20 border-sky-500/50 text-sky-400 shadow-inner' : 'bg-[#171f33] hover:bg-sky-500 text-white border-border hover:border-sky-400 shadow-sm'
                      }`}
                    >
                      {isExpanded ? (
                        <><ChevronUp className="w-4 h-4" /> Fechar Fila</>
                      ) : (
                        <><FileText className="w-4 h-4" /> Abrir Correções</>
                      )}
                    </button>
                  </div>
                </div>

                {/* Gaveta de Alunos Pendentes / Corrigidos */}
                {isExpanded && (() => {
                  const isParticipationAct = isActivityParticipation(originalAct);
                  const drawerBaseSubs = isParticipationAct
                    ? getParticipationRowsForActivity(originalAct)
                    : displaySubs;
                  const activeRcoFilter = rcoFilterByAct[originalAct.id] || 'todos';
                  const rcoPostedSet = new Set(originalAct.rcoPostedStudentIds || []);
                  const statusFilteredSubs = drawerBaseSubs.filter((sub) => {
                    if (correctionFilter === 'pendentes') return sub.status === 'pending' || sub.status === 'returned';
                    if (correctionFilter === 'corrigidas') return sub.status === 'graded';
                    return true;
                  });
                  const rcoPostedCountInView = statusFilteredSubs.filter((s) => rcoPostedSet.has(s.studentId)).length;
                  const rcoPendingCountInView = statusFilteredSubs.length - rcoPostedCountInView;
                  const finalDrawerSubs = statusFilteredSubs.filter((sub) => {
                    const isPosted = rcoPostedSet.has(sub.studentId);
                    if (activeRcoFilter === 'com_rco') return isPosted;
                    if (activeRcoFilter === 'sem_rco') return !isPosted;
                    return true;
                  });
                  const actGradeDist = getActivityGradeDistribution(originalAct as any);

                  return (
                  <div className="border-t border-border bg-background/50 divide-y divide-border">
                    {/* Barra Interna: Filtro RCO + Ações Rápidas de Participação */}
                    <div className="px-4 py-2.5 bg-surface/60 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] font-black uppercase tracking-wider text-muted flex items-center gap-1 mr-1">
                          <Filter className="w-3 h-3 text-emerald-400" />
                          <span>Filtro RCO:</span>
                        </span>
                        {([
                          { key: 'todos', label: `Todos (${statusFilteredSubs.length})` },
                          { key: 'sem_rco', label: `Sem RCO (${rcoPendingCountInView})` },
                          { key: 'com_rco', label: `Com RCO (${rcoPostedCountInView})` },
                        ] as const).map((opt) => (
                          <button
                            key={opt.key}
                            type="button"
                            onClick={() =>
                              setRcoFilterByAct((prev) => ({ ...prev, [originalAct.id]: opt.key }))
                            }
                            className={
                              'px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-all cursor-pointer ' +
                              (activeRcoFilter === opt.key
                                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                                : 'bg-background text-muted hover:text-foreground border-border')
                            }
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {actGradeDist.hasObjective && actGradeDist.hasEssay && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-sky-500/10 text-sky-300 border border-sky-500/25">
                            {actGradeDist.distributionLabel}
                          </span>
                        )}
                        {isParticipationAct && (
                          <button
                            type="button"
                            disabled={batchAiActId === originalAct.id}
                            onClick={() => handleBatchParticipationAiFeedback(originalAct, drawerBaseSubs)}
                            className="px-3 py-1 rounded-lg text-[10px] font-black bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                            title="Gera e salva feedbacks automáticos pela IA para todos os alunos com nota lançada e ainda sem parecer"
                          >
                            <Sparkles className="w-3 h-3" />
                            <span>
                              {batchAiActId === originalAct.id
                                ? 'Gerando Feedbacks IA...'
                                : 'Gerar Feedbacks IA em Lote'}
                            </span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Lista de alunos ordenada por turma e nome */}
                    {finalDrawerSubs
                      .sort((a, b) => {
                        const stA = students.find(
                          (s) => s.id === a.studentId || (Boolean(s.matricula) && (s.matricula === a.matricula || s.matricula === a.studentId))
                        );
                        const stB = students.find(
                          (s) => s.id === b.studentId || (Boolean(s.matricula) && (s.matricula === b.matricula || s.matricula === b.studentId))
                        );
                        const turmaA = getTurmaLabel(stA?.turma || (a as any).turma || '');
                        const turmaB = getTurmaLabel(stB?.turma || (b as any).turma || '');

                        if (turmaA !== turmaB) {
                          if (!turmaA) return 1;
                          if (!turmaB) return -1;
                          const yearA = getYearFromTurma(turmaA);
                          const yearB = getYearFromTurma(turmaB);
                          if (yearA !== yearB) return yearA - yearB;
                          const cmpTurma = turmaA.localeCompare(turmaB, 'pt-BR', { numeric: true, sensitivity: 'base' });
                          if (cmpTurma !== 0) return cmpTurma;
                        }

                        const nameA = (a.studentName && a.studentName.trim()) || stA?.fullName || (stA as any)?.name || '';
                        const nameB = (b.studentName && b.studentName.trim()) || stB?.fullName || (stB as any)?.name || '';
                        return nameA.localeCompare(nameB, 'pt-BR', { sensitivity: 'base' });
                      })
                      .map((sub) => {
                      const isStudentExpanded = expandedStudentId === sub.studentId;
                      const subKey = `${act.id}_${sub.studentId}`;
                      const matchedStudent = students.find(
                        (s) =>
                          s.id === sub.studentId ||
                          (Boolean(s.matricula) && (s.matricula === sub.matricula || s.matricula === sub.studentId))
                      );
                      const resolvedStudentName =
                        (sub.studentName && sub.studentName.trim()) ||
                        matchedStudent?.fullName ||
                        (matchedStudent as any)?.name ||
                        `Aluno (${sub.matricula || sub.studentId || 'Sem ID'})`;
                      const resolvedAvatarUrl =
                        sub.avatarUrl ||
                        matchedStudent?.avatarUrl ||
                        'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=100';
                      const resolvedStudentTurma = getTurmaLabel(
                        matchedStudent?.turma || (sub as any).turma || ''
                      );
                      const classSimilarity = isParticipationAct
                        ? { matchCount: 0, maxSimilarity: 0, turma: '', matches: [] as ReturnType<typeof computeClassEssaySimilarity>['matches'] }
                        : computeClassEssaySimilarity(originalAct, students, sub, 50);
                      const groupRole = resolveGroupReplicationTargets(originalAct, students, sub.studentId, sub);
                      const isGameNoEssay = Boolean((originalAct.isGameActivity || originalAct.type === 'Jogo Avaliativo') && !(Number(sub.maxEssayScore || 0) > 0));
                      
                      return (
                        <div key={sub.studentId} className="animate-fadeIn">
                          {/* Linha do Aluno */}
                          <div 
                            className={`p-4 flex items-center justify-between gap-4 cursor-pointer transition-colors ${isStudentExpanded ? 'bg-surface' : 'hover:bg-surface-hover'}`}
                            onClick={() => setExpandedStudentId(isStudentExpanded ? null : sub.studentId)}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <img src={resolvedAvatarUrl} alt={resolvedStudentName} className="w-10 h-10 rounded-full border border-border shrink-0 object-cover bg-slate-900" />
                              <div className="min-w-0 flex-1">
                                <h4 className="text-sm font-bold text-foreground flex items-center gap-2 flex-wrap">
                                  {resolvedStudentTurma && (
                                    <span className="text-[10px] font-black px-2 py-0.5 rounded-md bg-sky-500/15 text-sky-300 border border-sky-500/30 shrink-0">
                                      Turma {resolvedStudentTurma}
                                    </span>
                                  )}
                                  <span className="truncate">{resolvedStudentName}</span>
                                  {groupRole.isGroupMember && (
                                    <span
                                      className={
                                        'text-[10px] font-black px-2 py-0.5 rounded-md border shrink-0 inline-flex items-center gap-1 ' +
                                        (groupRole.shouldReplicate
                                          ? 'bg-amber-500/20 text-amber-300 border-amber-400/40'
                                          : 'bg-indigo-500/15 text-indigo-300 border-indigo-400/30')
                                      }
                                      title={
                                        groupRole.shouldReplicate
                                          ? 'Líder do grupo: salvar a nota aqui replica automaticamente para todos os integrantes'
                                          : 'Integrante do grupo: editar aqui altera somente a nota individual deste aluno'
                                      }
                                    >
                                      {groupRole.shouldReplicate ? (
                                        <>
                                          <Crown className="w-3 h-3" />
                                          <span>Líder{groupRole.groupName ? ' • ' + groupRole.groupName : ''}</span>
                                        </>
                                      ) : (
                                        <>
                                          <Users className="w-3 h-3" />
                                          <span>{groupRole.groupName || 'Integrante'}</span>
                                        </>
                                      )}
                                    </span>
                                  )}
                                  {sub.status === 'graded' && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />}
                                  {sub.status === 'returned' && <RefreshCw className="w-3.5 h-3.5 text-orange-400" />}
                                  {classSimilarity.matchCount > 0 && (
                                    <span
                                      className="text-[10px] font-black px-2 py-0.5 rounded-md bg-rose-500/20 text-rose-300 border border-rose-500/40 shrink-0"
                                      title={`Semelhança >50% com ${classSimilarity.matchCount} outra(s) resposta(s) da Turma ${classSimilarity.turma} (máx. ${classSimilarity.maxSimilarity}%)`}
                                    >
                                      ⚠️ Plágio/Cópia ({classSimilarity.maxSimilarity}% • +{classSimilarity.matchCount} na Turma {classSimilarity.turma})
                                    </span>
                                  )}
                                </h4>
                                <div className="flex flex-wrap items-center gap-2 text-[10px] text-muted mt-0.5">
                                  {sub.isPhysicalDelivery ? (
                                    <span className="bg-cyan-500/20 text-cyan-300 px-1.5 py-0.5 rounded">📄 Físico</span>
                                  ) : (
                                    <span>
                                      {isParticipationAct && sub.status !== 'graded'
                                        ? 'Aguardando nota de participação'
                                        : `${sub.status === 'graded' ? 'Avaliada' : 'Entregue'}: ${sub.submittedAt || 'Recente'}`}
                                    </span>
                                  )}
                                  {sub.status === 'graded' && (
                                    <span className="text-emerald-400 font-bold ml-1">Nota: {(Number(sub.objectiveScore||0) + Number(sub.essayScore||0) + Number(sub.extraPoints||0)).toFixed(1)}</span>
                                  )}
                                  {sub.returnCount ? <span className="text-orange-400">↩️ Devolvida {sub.returnCount}x</span> : null}
                                </div>
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={(e) => handleToggleStudentRco(originalAct, sub.studentId, e)}
                                className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-all cursor-pointer flex items-center gap-1 ${
                                  (originalAct.rcoPostedStudentIds || []).includes(sub.studentId)
                                    ? "bg-emerald-500/20 text-emerald-400 border-emerald-500/40 hover:bg-emerald-500/30"
                                    : "bg-background hover:bg-surface-hover text-muted hover:text-foreground border-border"
                                }`}
                                title="Marcar/Desmarcar que a nota deste aluno já foi lançada no RCO"
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                <span>
                                  {(originalAct.rcoPostedStudentIds || []).includes(sub.studentId)
                                    ? "RCO Lançado"
                                    : "Marcar RCO"}
                                </span>
                              </button>
                              {sub.status === 'pending' && <span className="hidden sm:inline text-[10px] font-bold text-sky-400">Avaliar</span>}
                              {isStudentExpanded ? <ChevronUp className="w-4 h-4 text-muted" /> : <ChevronDown className="w-4 h-4 text-muted" />}
                            </div>
                          </div>

                          {/* Formulário de Correção / Re-Correção do Aluno */}
                          {isStudentExpanded && (
                            <div className="p-4 bg-surface/50 border-t border-border space-y-4">
                              
                              {/* Respostas do Aluno ou Painel de Participação */}
                              <div className="space-y-3">
                                {isParticipationAct ? (
                                  <div className="bg-emerald-950/20 p-4 rounded-2xl border border-emerald-500/30 space-y-3">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="text-[10px] font-black uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
                                        <Star className="w-3.5 h-3.5" />
                                        <span>Avaliação de Participação & Comportamento</span>
                                      </span>
                                      <button
                                        type="button"
                                        disabled={aiLoadingKey === subKey}
                                        onClick={() => handleRunParticipationAiFeedback(originalAct, sub, resolvedStudentName)}
                                        className="px-3 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-400/40 text-[11px] font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                                      >
                                        <Sparkles className="w-3.5 h-3.5" />
                                        <span>
                                          {aiLoadingKey === subKey
                                            ? 'Gerando Feedback...'
                                            : 'Gerar Feedback IA pela Nota'}
                                        </span>
                                      </button>
                                    </div>
                                    <p className="text-[11px] text-muted">
                                      Digite a nota abaixo, marque observações opcionais e clique em <strong>Gerar Feedback IA pela Nota</strong> para criar o parecer personalizado.
                                    </p>
                                    <div className="flex flex-wrap gap-1.5">
                                      {PARTICIPATION_QUICK_TAGS.map((tag) => {
                                        const active = (behaviorTagsMap[subKey] || []).includes(tag);
                                        return (
                                          <button
                                            key={tag}
                                            type="button"
                                            onClick={() => handleToggleBehaviorTag(subKey, tag)}
                                            className={
                                              'px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-all cursor-pointer ' +
                                              (active
                                                ? 'bg-emerald-500/25 text-emerald-200 border-emerald-400/50'
                                                : 'bg-background text-muted hover:text-foreground border-border')
                                            }
                                          >
                                            {active ? '✓ ' : '+ '}
                                            {tag}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                ) : sub.isPhysicalDelivery ? (
                                  <div className="bg-cyan-950/20 p-4 rounded-xl border border-cyan-500/30 text-xs text-cyan-200">
                                    <strong>Atenção:</strong> Esta avaliação foi entregue fisicamente (em papel). Digite a nota final e o parecer abaixo.
                                  </div>
                                ) : (
                                  <>
                                    {(Number(sub.maxObjectiveScore) > 0 || (originalAct.questions || []).some((q: any) => q.type === 'multiple_choice')) && (
                                      <div className="flex flex-wrap items-center justify-between bg-[#171f33] p-3 rounded-xl border border-border gap-2">
                                        <div className="flex items-center gap-2 flex-wrap">
                                          <span className="text-xs font-bold text-muted">Nota Objetiva (Automática):</span>
                                          {(() => {
                                            const objQs = (originalAct.questions || []).filter((q: any) => q.type === 'multiple_choice');
                                            if (!sub.selectedObjectiveAnswers || objQs.length === 0) return null;
                                            const hits = objQs.filter((q: any) => Number(sub.selectedObjectiveAnswers?.[q.id]) === Number(q.correctOptionIndex ?? 0)).length;
                                            return (
                                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-background border border-border text-sky-300">
                                                {hits}/{objQs.length} acertos no gabarito atual
                                              </span>
                                            );
                                          })()}
                                        </div>
                                        <div className="flex items-center gap-2">
                                          <span className="text-sm font-black text-emerald-400">
                                            {Number(sub.objectiveScore || 0).toFixed(1)} / {Number(sub.maxObjectiveScore || 0).toFixed(1)} pts
                                          </span>
                                          {sub.selectedObjectiveAnswers && Object.keys(sub.selectedObjectiveAnswers).length > 0 && (
                                            <button
                                              type="button"
                                              onClick={() => handleReevaluateObjectives(originalAct, sub.studentId, resolvedStudentName)}
                                              className="px-2.5 py-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/35 text-[10px] font-bold flex items-center gap-1 cursor-pointer transition-all"
                                              title="Recalcular nota objetiva deste aluno pelo gabarito atual"
                                            >
                                              <RefreshCw className="w-3 h-3" />
                                              <span>Reavaliar</span>
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                    )}
                                    
                                    <div className="bg-[#171f33] p-4 rounded-2xl border border-border space-y-3">
                                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-3">
                                          <div className="flex items-center gap-2 flex-wrap">
                                            <span className="text-[10px] font-black uppercase tracking-wider text-sky-400">
                                              Resposta Dissertativa do Aluno
                                            </span>
                                            {(() => {
                                              const charLen = (sub.essayAnswer || "").trim().length;
                                              const essayQ = (act.questions || []).find((q: any) => q.type === "essay") || (act.questions || [])[0];
                                              const minC = Number((essayQ as any)?.minCharacters || (essayQ as any)?.minChars || (act as any).minCharacters || (act as any).minChars || 150);
                                              const reachedMin = charLen >= minC;
                                              return (
                                                <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-lg border ${
                                                  reachedMin
                                                    ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                                                    : "bg-amber-500/10 text-amber-400 border-amber-500/30"
                                                }`}>
                                                  📏 {charLen} / mín. {minC} caracteres {reachedMin ? "✓ Meta atingida" : "⚠️ Abaixo do mínimo"}
                                                </span>
                                              );
                                            })()}
                                          </div>

                                          {Boolean(sub.essayAnswer && sub.essayAnswer.trim()) && (
                                            <button
                                              type="button"
                                              onClick={() => handleRunAiEssayCorrection(act, sub, resolvedStudentTurma, { matchCount: classSimilarity.matchCount, maxSimilarity: classSimilarity.maxSimilarity, turma: classSimilarity.turma })}
                                              disabled={aiLoadingKey === subKey}
                                              className="px-3.5 py-1.5 rounded-xl bg-purple-500/20 hover:bg-purple-500/30 text-purple-300 border border-purple-500/40 text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 shadow-sm disabled:opacity-50 active:scale-95"
                                            >
                                              <RefreshCw className={`w-3.5 h-3.5 ${aiLoadingKey === subKey ? "animate-spin" : ""}`} />
                                              <span>
                                                {aiLoadingKey === subKey
                                                  ? "Analisando texto com IA..."
                                                  : aiAnalysisMap[subKey]
                                                  ? "✨ Reanalisar com IA"
                                                  : "✨ Analisar Resposta com IA"}
                                              </span>
                                            </button>
                                          )}
                                        </div>

                                        {classSimilarity.matchCount > 0 && (
                                          <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/35 space-y-1.5">
                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                              <span className="text-[11px] font-black text-rose-300 flex items-center gap-1.5">
                                                <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                                                Alerta de Similaridade na Turma {classSimilarity.turma}: {classSimilarity.matchCount} outra(s) resposta(s) com mais de 50% de semelhança (máx. {classSimilarity.maxSimilarity}%)
                                              </span>
                                            </div>
                                            <div className="flex flex-wrap gap-1.5">
                                              {classSimilarity.matches.slice(0, 6).map((m) => (
                                                <span key={m.studentId} className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-background/80 border border-rose-500/30 text-rose-200">
                                                  {m.studentName} ({m.similarityPercent}%)
                                                </span>
                                              ))}
                                              {classSimilarity.matches.length > 6 && (
                                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-background/80 text-rose-300">
                                                  +{classSimilarity.matches.length - 6} colega(s)
                                                </span>
                                              )}
                                            </div>
                                          </div>
                                        )}

                                        <p className="text-xs sm:text-sm text-foreground whitespace-pre-wrap leading-relaxed bg-background/60 p-3.5 rounded-xl border border-border/50">
                                          {sub.essayAnswer || <span className="text-muted italic">Nenhum texto dissertativo enviado.</span>}
                                        </p>

                                        {/* Painel Completo de Diagnóstico da IA (Restaurado do GradingView) */}
                                        {aiAnalysisMap[subKey] && (
                                          <div className="mt-3 p-4 rounded-2xl bg-background/90 border border-purple-500/30 space-y-3 animate-fadeIn">
                                            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-border">
                                              <div className="flex items-center gap-2">
                                                <span className="text-xs font-black uppercase tracking-wider text-purple-300">
                                                  🤖 Laudo Pedagógico da IA
                                                </span>
                                                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                                                  aiAnalysisMap[subKey].analysisSource === 'local_fallback'
                                                    ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                                                    : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                                                }`} title={aiAnalysisMap[subKey].fallbackReason || 'Avaliação gerada pelo modelo Gemini'}>
                                                  {aiAnalysisMap[subKey].analysisSource === 'local_fallback' ? '⚠️ Motor Local' : '⚡ Gemini IA'}
                                                </span>
                                                <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-lg bg-sky-500/20 text-sky-300 border border-sky-500/30">
                                                  Nota Sugerida: {aiAnalysisMap[subKey].suggestedScore.toFixed(1)} pts
                                                </span>
                                              </div>

                                              <div className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border flex items-center gap-1.5 ${
                                                aiAnalysisMap[subKey].aiUsagePercentage <= 25
                                                  ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                                                  : aiAnalysisMap[subKey].aiUsagePercentage <= 60
                                                  ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                                                  : "bg-rose-500/15 text-rose-300 border-rose-500/30"
                                              }`}>
                                                <span>🤖 Uso Estimado de IA: {Math.round(aiAnalysisMap[subKey].aiUsagePercentage)}%</span>
                                                <span>
                                                  {aiAnalysisMap[subKey].aiUsagePercentage <= 25
                                                    ? "(Autoral)"
                                                    : aiAnalysisMap[subKey].aiUsagePercentage <= 60
                                                    ? "(Misto / Suspeito)"
                                                    : "(Alta Probabilidade de IA)"}
                                                </span>
                                              </div>
                                            </div>

                                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                                              <div className="p-3 rounded-xl bg-surface border border-border space-y-1">
                                                <span className="text-[10px] font-black uppercase tracking-wider text-emerald-400 block">
                                                  ✅ Resposta Correta & Fidelidade ao Tema
                                                </span>
                                                <p className="text-muted leading-relaxed">{aiAnalysisMap[subKey].themeFidelity}</p>
                                              </div>

                                              <div className="p-3 rounded-xl bg-surface border border-border space-y-1">
                                                <span className="text-[10px] font-black uppercase tracking-wider text-sky-400 block">
                                                  🔑 Uso das Palavras-Chave
                                                </span>
                                                <p className="text-muted leading-relaxed">{aiAnalysisMap[subKey].keywordsCheck}</p>
                                              </div>

                                              <div className="p-3 rounded-xl bg-surface border border-border space-y-1">
                                                <span className="text-[10px] font-black uppercase tracking-wider text-amber-400 block">
                                                  ✍️ Gramática, Ortografia e Acentuação
                                                </span>
                                                <p className="text-muted leading-relaxed">{aiAnalysisMap[subKey].grammarCheck}</p>
                                              </div>

                                              <div className="p-3 rounded-xl bg-surface border border-border space-y-1">
                                                <span className="text-[10px] font-black uppercase tracking-wider text-purple-300 block">
                                                  📐 Extensão ({aiAnalysisMap[subKey].charCount}/{aiAnalysisMap[subKey].minChars} caract.) & Autoria
                                                </span>
                                                <p className="text-muted leading-relaxed">
                                                  {aiAnalysisMap[subKey].structureCheck} {aiAnalysisMap[subKey].aiUsageAnalysis ? `— ${aiAnalysisMap[subKey].aiUsageAnalysis}` : ""}
                                                </p>
                                              </div>
                                            </div>
                                          </div>
                                        )}
                                      </div>
                                  </>
                                )}
                              </div>

                              {/* Aviso contextual de Governança de Grupo */}
                              {groupRole.isGroupMember && (
                                <div
                                  className={
                                    'px-3 py-2 rounded-xl border text-[11px] font-semibold flex items-center gap-2 ' +
                                    (groupRole.shouldReplicate
                                      ? 'bg-amber-500/10 border-amber-400/35 text-amber-200'
                                      : 'bg-indigo-500/10 border-indigo-400/30 text-indigo-200')
                                  }
                                >
                                  {groupRole.shouldReplicate ? (
                                    <>
                                      <Crown className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                      <span>
                                        <strong>Nota do Líder:</strong> ao aprovar/atualizar aqui, a nota será replicada automaticamente para todos os integrantes do grupo ({Math.max(1, groupRole.targetMembers.length)} alunos).
                                      </span>
                                    </>
                                  ) : (
                                    <>
                                      <Users className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                                      <span>
                                        <strong>Ajuste individual:</strong> alterar esta nota modifica apenas este integrante sem mudar o restante do grupo.
                                      </span>
                                    </>
                                  )}
                                </div>
                              )}

                              {/* Campos de Correção / Edição */}
                              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end pt-2">
                                <div className="sm:col-span-3">
                                  <label className="text-[10px] font-bold text-muted uppercase tracking-wider block mb-1">
                                    {isParticipationAct
                                      ? 'Nota de Participação'
                                      : isGameNoEssay
                                      ? 'Nota do Jogo'
                                      : actGradeDist.hasObjective && actGradeDist.hasEssay
                                      ? `Nota Dissertativa (40% • Máx ${actGradeDist.maxEssayGrade.toFixed(1)})`
                                      : 'Nota Dissertativa'}
                                  </label>
                                  <input
                                    type="number"
                                    step="0.5"
                                    min="0"
                                    max={
                                      isParticipationAct || isGameNoEssay
                                        ? (act.maxGrade || 10)
                                        : actGradeDist.hasEssay && actGradeDist.maxEssayGrade > 0
                                        ? actGradeDist.maxEssayGrade
                                        : (sub.maxEssayScore || act.maxGrade || 10)
                                    }
                                    placeholder={`Máx: ${
                                      isParticipationAct || isGameNoEssay
                                        ? (act.maxGrade || 10)
                                        : actGradeDist.hasEssay && actGradeDist.maxEssayGrade > 0
                                        ? actGradeDist.maxEssayGrade
                                        : (sub.maxEssayScore || act.maxGrade || 10)
                                    }`}
                                    value={
                                      draftScores[subKey] !== undefined
                                        ? draftScores[subKey]
                                        : isGameNoEssay
                                        ? (sub.objectiveScore !== undefined ? sub.objectiveScore : '')
                                        : (sub.essayScore !== undefined ? sub.essayScore : '')
                                    }
                                    onChange={(e) => handleScoreChange(subKey, e.target.value)}
                                    className="w-full bg-background border border-border rounded-xl px-3 py-2.5 text-xs text-foreground font-bold focus:outline-none focus:border-sky-400"
                                  />
                                </div>
                                <div className="sm:col-span-5">
                                  <label className="text-[10px] font-bold text-muted uppercase tracking-wider block mb-1">Parecer / Feedback</label>
                                  <input
                                    type="text"
                                    placeholder="Deixe um comentário encorajador..."
                                    value={draftFeedbacks[subKey] !== undefined ? draftFeedbacks[subKey] : (sub.teacherFeedback || '')}
                                    onChange={(e) => handleFeedbackChange(subKey, e.target.value)}
                                    className="w-full bg-background border border-border rounded-xl px-3 py-2.5 text-xs text-foreground focus:outline-none focus:border-sky-400"
                                  />
                                </div>
                                <div className="sm:col-span-4 flex flex-col sm:flex-row gap-2">
                                  <button
                                    onClick={() => handleSaveGrade(act, sub.studentId, 'graded', sub, resolvedStudentName)}
                                    className={`flex-1 py-2.5 px-3 font-black text-xs rounded-xl transition-all shadow-md flex items-center justify-center gap-1.5 ${
                                      sub.status === 'graded' 
                                        ? 'bg-[#171f33] hover:bg-sky-500 text-sky-400 hover:text-white border border-border hover:border-sky-400' 
                                        : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                                    }`}
                                  >
                                    <CheckCircle2 className="w-4 h-4" /> {sub.status === 'graded' ? 'Atualizar Nota' : 'Aprovar Nota'}
                                  </button>
                                  {!isParticipationAct && (
                                    <button
                                      onClick={() => handleSaveGrade(act, sub.studentId, 'returned', sub, resolvedStudentName)}
                                      className="py-2.5 px-3 bg-background hover:bg-orange-500/10 text-orange-400 border border-border hover:border-orange-500/40 font-bold text-[10px] rounded-xl transition-all flex items-center justify-center gap-1.5"
                                      title="Devolver para o aluno refazer"
                                    >
                                      <RefreshCw className="w-4 h-4" /> <span className="sm:hidden">Devolver (Refazer)</span>
                                    </button>
                                  )}
                                </div>
                              </div>

                            </div>
                          )}
                        </div>
                      );
                    })}
                    
                    {/* Mensagem se não houver alunos no filtro atual da gaveta */}
                    {finalDrawerSubs.length === 0 && (
                      <div className="p-6 text-center text-xs text-muted">
                        {activeRcoFilter === 'sem_rco'
                          ? 'Todos os alunos exibidos já tiveram a nota lançada no RCO.'
                          : activeRcoFilter === 'com_rco'
                          ? 'Nenhum aluno marcado com RCO lançado nesta visualização.'
                          : 'Nenhuma entrega encontrada para o filtro selecionado.'}
                      </div>
                    )}
                  </div>
                  );
                })()}
              </div>
            );
          })
        )}
      </div>

      {/* Pop-up Flutuante de Confirmação (sem rolar a tela para o topo) */}
      {localToast && (
        <div className="fixed bottom-5 right-5 z-50 max-w-sm w-[calc(100%-2.5rem)] sm:w-auto animate-fadeIn">
          <div className={`px-4 py-3 rounded-2xl border shadow-2xl backdrop-blur-md flex items-center justify-between gap-3 text-xs font-bold ${
            localToast.type === 'error'
              ? 'bg-rose-950/95 border-rose-500/50 text-rose-200'
              : localToast.type === 'info'
              ? 'bg-amber-950/95 border-amber-500/50 text-amber-200'
              : 'bg-emerald-950/95 border-emerald-500/50 text-emerald-200'
          }`}>
            <div className="flex items-center gap-2 min-w-0">
              {localToast.type === 'error' ? (
                <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
              )}
              <span className="leading-snug">{localToast.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setLocalToast(null)}
              className="text-current opacity-70 hover:opacity-100 px-1 cursor-pointer shrink-0"
              aria-label="Fechar notificação"
            >
              ✕
            </button>
          </div>
        </div>
      )}
    </div>
  );
};