'use client';

import React, { useState, useMemo, useEffect } from 'react';
import { X, FileText, CheckCircle2, Clock, MessageSquare, Save, Eye, Lock, Unlock, FileCheck, TrendingUp, Award, AlertTriangle, BarChart3, ChevronDown, ChevronUp, } from 'lucide-react';
import { StudentUser, Activity } from '@/lib/types';
import { canStudentAccessActivity, isStudentPNE, isActivityAdapted, isActivityRecovery, isActivityParticipation, orderActivitiesHierarchically, formatShortActivityName as formatCanonicalShortActivityName, evaluateStudentRecoveryStatus, getSubmissionTotalGrade } from '@/lib/studentUtils';

interface StudentSupervisionModalProps {
  isOpen: boolean;
  student: StudentUser | null;
  activities: Activity[];
  onClose: () => void;
  onSaveNotes?: (studentId: string, notes: string) => void;
  onSendMessage?: () => void;
  onSimulateStudent?: (student: StudentUser) => void;
  onMarkPhysicalDelivery?: (activityId: string, student: StudentUser, score: number, feedback: string) => void;
  onToggleRecoveryAuthorization?: (recoveryActivityId: string, student: StudentUser) => void;
}

export function formatShortActivityName(act: Activity, allList: Activity[]): string {
  return formatCanonicalShortActivityName(act, allList);
}

export const StudentSupervisionModal: React.FC<StudentSupervisionModalProps> = ({
  isOpen,
  student,
  activities,
  onClose,
  onSaveNotes,
  onSendMessage,
  onSimulateStudent,
  onMarkPhysicalDelivery,
  onToggleRecoveryAuthorization,
}) => {
  const [notes, setNotes] = useState('');
  const [savedSuccess, setSavedSuccess] = useState(false);
  
  // Estados para lançamento manual dentro de Detalhes
  const [expandedActivityId, setExpandedActivityId] = useState<string | null>(null);
  const [physicalGrade, setPhysicalGrade] = useState<string>('');
  const [physicalFeedback, setPhysicalFeedback] = useState<string>('');

  const studentActivities = useMemo(() => {
    if (!student) return [];
    const isPne = isStudentPNE(student);

    const filtered = activities.filter((act) => {
      const adapted = isActivityAdapted(act);
      const targetIds = act.includedPneStudentIds || [];
      const isExplicitlySelected =
        targetIds.includes(student.id) ||
        (Boolean(student.matricula) && targetIds.includes(student.matricula)) ||
        (Boolean(student.fullName) && targetIds.includes(student.fullName));

      if (adapted) {
        if (!isPne) return false;
        if (targetIds.length > 0) return isExplicitlySelected;
        return canStudentAccessActivity(act, student);
      }

      if (!canStudentAccessActivity(act, student)) return false;
      return true;
    });

    return orderActivitiesHierarchically(filtered, activities);
  }, [activities, student]);

  useEffect(() => {
    if (student) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setNotes(student.pedagogicalNotes || '');
      setSavedSuccess(false);
      setExpandedActivityId(null);
    }
  }, [student]);

  const performanceStats = useMemo(() => {
    if (!student) {
      return {
        total: 0,
        deliveredCount: 0,
        gradedCount: 0,
        pendingCorrectionCount: 0,
        missingCount: 0,
        returnedCount: 0,
        averageGrade: 0,
        deliveryRate: 0,
      };
    }

    let deliverableTotal = 0;
    let deliveredCount = 0;
    let gradedCount = 0;
    let pendingCorrectionCount = 0;
    let missingCount = 0;
    let returnedCount = 0;
    let sumGrades = 0;

    studentActivities.forEach((act) => {
      const sub = act.submissions?.find(
        (s) =>
          s.studentId === student.id ||
          (Boolean(student.matricula) && (s.matricula === student.matricula || s.studentId === student.matricula)) ||
          s.studentName?.trim().toLowerCase() === student.fullName?.trim().toLowerCase()
      );

      // Participação e Comportamento: lançamento exclusivo do professor (nunca conta como pendência do aluno)
      if (isActivityParticipation(act)) {
        if (sub && sub.status === 'graded') {
          gradedCount++;
          sumGrades += getSubmissionTotalGrade(sub);
        }
        return;
      }

      // Recuperação Paralela: só conta em entregas/pendências se nota da AV mãe < 60% (ou se aluno enviou)
      if (isActivityRecovery(act)) {
        const recEval = evaluateStudentRecoveryStatus(act, student, activities);
        if (recEval.countsInDenominator) deliverableTotal++;
        if (recEval.countsAsDelivered) deliveredCount++;

        if (sub?.status === 'graded') {
          gradedCount++;
          sumGrades += getSubmissionTotalGrade(sub);
        } else if (sub?.status === 'pending') {
          pendingCorrectionCount++;
        } else if (recEval.state === 'required_returned') {
          returnedCount++;
        } else if (recEval.state === 'required_pending') {
          missingCount++;
        }
        return;
      }

      // Avaliações regulares / AEE obrigatórias
      deliverableTotal++;
      if (!sub || sub.status === 'draft') {
        missingCount++;
      } else if (sub.status === 'graded') {
        gradedCount++;
        deliveredCount++;
        sumGrades += getSubmissionTotalGrade(sub);
      } else if (sub.status === 'pending') {
        pendingCorrectionCount++;
        deliveredCount++;
      } else if (sub.status === 'returned') {
        returnedCount++;
      }
    });

    return {
      total: deliverableTotal,
      deliveredCount,
      gradedCount,
      pendingCorrectionCount,
      missingCount,
      returnedCount,
      averageGrade: gradedCount > 0 ? Number((sumGrades / gradedCount).toFixed(1)) : 0,
      deliveryRate: deliverableTotal > 0 ? Math.min(100, Math.round((deliveredCount / deliverableTotal) * 100)) : 0,
    };
  }, [student, studentActivities, activities]);

  if (!isOpen || !student) return null;

  const handleSave = () => {
    onSaveNotes?.(student.id, notes);
    setSavedSuccess(true);
    setTimeout(() => setSavedSuccess(false), 3000);
  };

  const handleConfirmPhysicalSelect = (actId: string) => {
    if (!onMarkPhysicalDelivery) return;
    const parsedGrade = parseFloat(physicalGrade.replace(',', '.'));
    
    if (isNaN(parsedGrade) || parsedGrade < 0 || parsedGrade > 10) {
      alert('Por favor, insira uma nota válida entre 0 e 10.');
      return;
    }

    onMarkPhysicalDelivery(actId, student, parsedGrade, physicalFeedback);
    setPhysicalGrade('');
    setPhysicalFeedback('');
    setExpandedActivityId(null); // Recolhe após lançar
  };

  const toggleExpand = (actId: string) => {
    if (expandedActivityId === actId) {
      setExpandedActivityId(null);
    } else {
      setExpandedActivityId(actId);
      setPhysicalGrade('');
      setPhysicalFeedback('');
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-2.5 sm:p-4 animate-fadeIn">
      <div className="bg-surface border border-border rounded-3xl w-full max-w-4xl max-h-[94vh] flex flex-col shadow-2xl overflow-hidden">
        
        {/* TOP HEADER */}
        <div className="p-4 sm:p-6 border-b border-border bg-background/70 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3.5 min-w-0">
            <img src={student.avatarUrl || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=100'} alt={student.fullName} className="w-12 h-12 sm:w-14 sm:h-14 rounded-full object-cover border-2 border-primary shrink-0 shadow-md" />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-primary/15 text-primary border border-primary/30">Dashboard de Supervisão</span>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-surface border border-border text-foreground">Turma {student.turma}</span>
                {student.tag && <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-500/20 text-amber-300 border border-amber-500/30">{student.tag}</span>}
              </div>
              <h2 className="text-base sm:text-xl font-black text-foreground truncate mt-1">{student.fullName}</h2>
              <p className="text-[11px] text-muted">Matrícula: {student.matricula}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onSimulateStudent && (
              <button type="button" onClick={() => onSimulateStudent(student)} className="px-3.5 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 font-extrabold text-xs flex items-center gap-1.5 transition-all cursor-pointer shadow-sm">
                <Eye className="w-4 h-4 text-emerald-400" /><span>Simular Aluno</span>
              </button>
            )}
            {onSendMessage && (
              <button type="button" onClick={onSendMessage} className="px-3.5 py-2 rounded-xl bg-primary/15 hover:bg-primary/25 text-primary border border-primary/30 font-bold text-xs flex items-center gap-1.5 transition-all cursor-pointer">
                <MessageSquare className="w-4 h-4" /><span>Mensagem</span>
              </button>
            )}
            <button type="button" onClick={onClose} className="p-2 rounded-full bg-surface hover:bg-rose-500/20 text-muted hover:text-rose-400 border border-border transition-colors cursor-pointer">
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* CORPO DO DASHBOARD */}
        <div className="p-4 sm:p-6 overflow-y-auto custom-scrollbar flex-1 space-y-6">
          
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3.5">
            <div className="p-3.5 rounded-2xl bg-background border border-border space-y-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-muted flex items-center gap-1"><Award className="w-3.5 h-3.5 text-primary" /> Média Geral</span>
              <div className="text-xl sm:text-2xl font-black text-foreground">{performanceStats.gradedCount > 0 ? performanceStats.averageGrade.toFixed(1) : '-'}<span className="text-xs font-normal text-muted"> / 10</span></div>
              <span className={`text-[10px] font-bold block ${performanceStats.averageGrade >= 6 ? 'text-emerald-400' : 'text-amber-400'}`}>{performanceStats.gradedCount === 0 ? 'Sem notas' : performanceStats.averageGrade >= 6 ? '✅ Aprovado' : '⚠️ Abaixo da média'}</span>
            </div>
            <div className="p-3.5 rounded-2xl bg-background border border-border space-y-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-muted flex items-center gap-1"><TrendingUp className="w-3.5 h-3.5 text-emerald-400" /> Entrega</span>
              <div className="text-xl sm:text-2xl font-black text-emerald-400">{performanceStats.deliveryRate}%</div>
              <span className="text-[10px] text-muted block">{performanceStats.deliveredCount} de {performanceStats.total} entregues</span>
            </div>
            <div className="p-3.5 rounded-2xl bg-background border border-border space-y-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-muted flex items-center gap-1"><Clock className="w-3.5 h-3.5 text-sky-400" /> Em Correção</span>
              <div className="text-xl sm:text-2xl font-black text-sky-400">{performanceStats.pendingCorrectionCount}</div>
              <span className="text-[10px] text-muted block">Aguardando avaliação</span>
            </div>
            <div className="p-3.5 rounded-2xl bg-background border border-border space-y-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-muted flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5 text-rose-400" /> Pendentes</span>
              <div className="text-xl sm:text-2xl font-black text-rose-400">{performanceStats.missingCount + performanceStats.returnedCount}</div>
              <span className="text-[10px] text-muted block">{performanceStats.returnedCount > 0 ? `${performanceStats.returnedCount} devolvida(s)` : 'Não realizadas'}</span>
            </div>
          </div>

          <div className="space-y-3">
            <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider text-foreground flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-primary" />
              <span>Histórico de Avaliações & Trava de Recuperação ({studentActivities.length})</span>
            </h3>

            <div className="space-y-2.5">
              {studentActivities.map((act) => {
                const shortName = formatShortActivityName(act, studentActivities);
                const sub = act.submissions?.find(
                  (s) =>
                    s.studentId === student.id ||
                    (Boolean(student.matricula) && (s.matricula === student.matricula || s.studentId === student.matricula)) ||
                    s.studentName?.trim().toLowerCase() === student.fullName?.trim().toLowerCase()
                );
                const isRecovery = isActivityRecovery(act);
                const isParticipation = isActivityParticipation(act);
                const recEval = isRecovery
                  ? evaluateStudentRecoveryStatus(act, student, activities)
                  : null;

                const totalScore = sub ? getSubmissionTotalGrade(sub) : null;
                const isExpanded = expandedActivityId === act.id;

                return (
                  <div
                    key={act.id}
                    className={`p-3.5 rounded-2xl bg-background border space-y-2.5 transition-all ${
                      isRecovery
                        ? 'ml-4 sm:ml-7 border-amber-500/30 border-l-4 border-l-amber-400 bg-amber-500/[0.02]'
                        : isParticipation
                        ? 'border-emerald-500/30 bg-emerald-500/[0.02]'
                        : 'border-border'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div className="flex items-center gap-2 flex-wrap min-w-0">
                        {isRecovery && (
                          <span className="text-xs font-black text-amber-400/80 select-none" aria-hidden="true">
                            └─
                          </span>
                        )}
                        <span
                          className={`text-xs font-black px-2.5 py-1 rounded-lg border shrink-0 ${
                            isRecovery
                              ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                              : isParticipation
                              ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                              : 'bg-primary/20 text-primary border-primary/40'
                          }`}
                        >
                          {shortName}
                        </span>
                        <span
                          className="text-xs font-semibold text-muted truncate max-w-[200px] sm:max-w-[290px]"
                          title={act.title}
                        >
                          {act.title}
                        </span>

                        {sub?.isPhysicalDelivery && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-cyan-500/20 text-cyan-300 border border-cyan-500/40">
                            📄 Analógica
                          </span>
                        )}

                        {sub && sub.status === 'graded' ? (
                          <span className="text-[11px] font-extrabold px-2.5 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                            Nota: {totalScore?.toFixed(1)} / {act.maxGrade || 10}
                            {isRecovery &&
                            recEval?.parentGrade !== null &&
                            totalScore !== null &&
                            totalScore > (recEval?.parentGrade ?? 0)
                              ? ' ↑ Recuperou'
                              : ''}
                          </span>
                        ) : sub && sub.status === 'pending' ? (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-sky-500/20 text-sky-300 border border-sky-500/40">
                            ⏳ A Corrigir
                          </span>
                        ) : sub && sub.status === 'returned' ? (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-orange-500/20 text-orange-300 border border-orange-500/40">
                            ↩️ Devolvida
                          </span>
                        ) : isParticipation ? (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-slate-500/15 text-slate-300 border border-slate-500/30">
                            Lançamento do Professor
                          </span>
                        ) : isRecovery && recEval ? (
                          recEval.state === 'required_pending' ? (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-rose-500/15 text-rose-300 border border-rose-500/35">
                              ⚠️ RP Necessária (AV {recEval.parentGrade?.toFixed(1)})
                            </span>
                          ) : recEval.state === 'optional_dispensed' ? (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-300/90 border border-emerald-500/25">
                              Dispensado • Opcional (AV {recEval.parentGrade?.toFixed(1)})
                            </span>
                          ) : (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-indigo-500/15 text-indigo-300 border border-indigo-400/30">
                              Opcional • Aguardando nota da AV
                            </span>
                          )
                        ) : (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-rose-500/15 text-rose-400 border border-rose-500/30">
                            Pendente
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {/* Botão de Autorizar RP removido (Direito Universal de SC) */}
                        <button type="button" onClick={() => toggleExpand(act.id)} className="px-3 py-1.5 rounded-xl bg-surface hover:bg-surface-hover text-muted hover:text-foreground border border-border text-[11px] font-bold flex items-center gap-1 cursor-pointer">
                          <span>Detalhes</span>{isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>

                    {/* CONTEÚDO EXPANDIDO */}
                    {isExpanded && (
                      <div className="p-4 rounded-xl bg-surface border border-border text-xs space-y-4 animate-fadeIn">
                        <div className="space-y-1">
                          <p className="font-bold text-foreground">Título Original: {act.title}</p>
                          <p className="text-muted">Prazo: {act.deadline || 'Sem data'}</p>
                        </div>
                        
                        {/* Se já foi corrigida, exibe as notas */}
                        {sub && sub.status === 'graded' && (
                          <div className="pt-3 border-t border-border space-y-1.5">
                            <p className="text-emerald-400 font-bold">Atividade Concluída e Avaliada.</p>
                            <p className="text-muted">Objetiva: <strong>{sub.objectiveScore?.toFixed(1) || 0}</strong> | Dissertativa: <strong>{sub.essayScore?.toFixed(1) || 0}</strong></p>
                            {sub.essayAnswer && <p className="text-foreground italic bg-background p-2 rounded-lg border border-border">&ldquo;{sub.essayAnswer}&rdquo;</p>}
                            {sub.teacherFeedback && <p className="text-primary mt-2"><strong>Parecer:</strong> {sub.teacherFeedback}</p>}
                          </div>
                        )}

                        {/* Se estiver pendente ou devolvida, mostra formulário manual */}
                        {(!sub || sub.status === 'returned' || sub.status === 'pending') && (
                          <div className="pt-3 border-t border-border space-y-3">
                            <div className="flex items-center gap-2">
                              <FileCheck className="w-4 h-4 text-cyan-400 shrink-0" />
                              <h4 className="font-bold text-cyan-400">Lançamento de Atividade Analógica / Feita Manualmente</h4>
                            </div>
                            
                            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                              <div className="sm:col-span-3">
                                <label className="text-[10px] font-bold text-muted uppercase tracking-wider mb-1 block">Nota (0 a 10)</label>
                                <input type="number" step="0.1" min="0" max="10" placeholder="Ex: 8.5" value={physicalGrade} onChange={(e) => setPhysicalGrade(e.target.value)} className="w-full bg-background border border-border rounded-xl px-3 py-2 text-xs text-foreground font-semibold focus:outline-none focus:border-cyan-400" />
                              </div>

                              <div className="sm:col-span-6">
                                <label className="text-[10px] font-bold text-muted uppercase tracking-wider mb-1 block">Parecer do Professor (Opcional)</label>
                                <input type="text" placeholder="Excelente trabalho, entregue em papel." value={physicalFeedback} onChange={(e) => setPhysicalFeedback(e.target.value)} className="w-full bg-background border border-border rounded-xl px-3 py-2 text-xs text-foreground focus:outline-none focus:border-cyan-400" />
                              </div>

                              <div className="sm:col-span-3">
                                <button type="button" onClick={() => handleConfirmPhysicalSelect(act.id)} className="w-full h-[36px] rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-black text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-md">
                                  <CheckCircle2 className="w-4 h-4" /><span>Lançar</span>
                                </button>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-border">
            <label className="text-xs font-bold text-muted uppercase tracking-wider block">Anotações Pedagógicas do Aluno:</label>
            <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Registre observações individuais ou acompanhamentos..." className="w-full bg-background border border-border rounded-2xl p-3 text-xs text-foreground focus:outline-none focus:border-primary" />
            <div className="flex items-center justify-between">
              {savedSuccess ? <span className="text-xs font-bold text-emerald-400 flex items-center gap-1"><CheckCircle2 className="w-4 h-4" /> Salvo com sucesso!</span> : <span />}
              <button type="button" onClick={handleSave} className="px-5 py-2.5 rounded-xl bg-primary hover:bg-primary-hover text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-md"><Save className="w-4 h-4" /><span>Salvar Anotações</span></button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};