'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  FileText,
  Download,
  ExternalLink,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Users,
  Building2,
} from 'lucide-react';
import { Activity, StudentUser, TeacherUser } from '@/lib/types';
import {
  buildDefaultOrientationObservations,
  buildOrientationReportModel,
  extractActiveTurmas,
  formatDateStringBR,
  formatTurmaTitle,
} from '@/lib/orientationReportData';
import {
  generateOrientationReportPdfDocument,
  OrientationPdfResult,
  preloadPdfEngine,
} from '@/lib/orientationReportPdf';

interface OrientationGeneralReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  activities: Activity[];
  students: StudentUser[];
  teacher?: TeacherUser;
}

const GOV_BR_SIGNER_URL = 'https://assinador.iti.br';

export const OrientationGeneralReportModal: React.FC<OrientationGeneralReportModalProps> = ({
  isOpen,
  onClose,
  activities,
  students,
  teacher,
}) => {
  const activeStudents = useMemo(() => students.filter((s) => !s.isArchived), [students]);
  const activeActivities = useMemo(() => activities.filter((a) => !a.isArchived), [activities]);
  const allTurmas = useMemo(() => extractActiveTurmas(activeStudents), [activeStudents]);

  const defaultContractRange = useMemo(() => {
    if (teacher?.contractStartDate && teacher?.contractEndDate) {
      return `${formatDateStringBR(teacher.contractStartDate)} a ${formatDateStringBR(teacher.contractEndDate)}`;
    }
    return '';
  }, [teacher?.contractStartDate, teacher?.contractEndDate]);

  const [institutionHeader, setInstitutionHeader] = useState(
    'Estado de Santa Catarina - Secretaria de Estado da Educação'
  );
  const [schoolName, setSchoolName] = useState(teacher?.school || '');
  const [periodLabel, setPeriodLabel] = useState(`3º Trimestre / ${new Date().getFullYear()}`);
  const [cityState, setCityState] = useState('Joinville/SC');
  const [selectedTurmas, setSelectedTurmas] = useState<string[]>(['all']);
  const [orientationMode, setOrientationMode] = useState<'auto' | 'portrait' | 'landscape'>('auto');

  const [directorName, setDirectorName] = useState('');
  const [supervisorName, setSupervisorName] = useState('');
  const [advisorName, setAdvisorName] = useState('');
  const [secretaryName, setSecretaryName] = useState('');

  const [observationsText, setObservationsText] = useState('');
  const [obsEditedManually, setObsEditedManually] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [lastResult, setLastResult] = useState<OrientationPdfResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Pré-carrega o motor de PDF assim que o modal abre para permitir abrir GOV.BR sem bloqueio de pop-up
  useEffect(() => {
    if (isOpen) {
      preloadPdfEngine().catch(() => {});
      setLastResult(null);
      setErrorMsg(null);
      if (teacher?.school && !schoolName) {
        setSchoolName(teacher.school);
      }
    }
  }, [isOpen, teacher?.school, schoolName]);

  const reportModel = useMemo(
    () =>
      buildOrientationReportModel({
        activities: activeActivities,
        students: activeStudents,
        teacher,
        selectedTurmas,
        includeArchived: false,
      }),
    [activeActivities, activeStudents, teacher, selectedTurmas]
  );

  const autoObservations = useMemo(
    () =>
      buildDefaultOrientationObservations(reportModel, {
        periodLabel,
        schoolName,
        directorName,
        supervisorName,
        advisorName,
        secretaryName,
      }),
    [reportModel, periodLabel, schoolName, directorName, supervisorName, advisorName, secretaryName]
  );

  useEffect(() => {
    if (!obsEditedManually) {
      setObservationsText(autoObservations);
    }
  }, [autoObservations, obsEditedManually]);

  if (!isOpen) return null;

  const toggleTurma = (turma: string) => {
    setLastResult(null);
    if (turma === 'all') {
      setSelectedTurmas(['all']);
      return;
    }
    setSelectedTurmas((prev) => {
      const clean = prev.filter((t) => t !== 'all');
      if (clean.includes(turma)) {
        const next = clean.filter((t) => t !== turma);
        return next.length === 0 ? ['all'] : next;
      }
      return [...clean, turma];
    });
  };

  const handleEmitPdf = async (openGovBrAfter: boolean) => {
    setErrorMsg(null);
    if (!schoolName.trim()) {
      setErrorMsg('Informe o nome da escola no cabeçalho antes de emitir o documento oficial.');
      return;
    }
    if (reportModel.turmas.length === 0) {
      setErrorMsg('Não há turmas ou estudantes ativos no vínculo atual para emitir o registro.');
      return;
    }

    setIsGenerating(true);
    try {
      const { result } = await generateOrientationReportPdfDocument(
        reportModel,
        {
          institutionHeader,
          schoolName: schoolName.trim(),
          periodLabel: periodLabel.trim(),
          teacherName: teacher?.name || '',
          subject: teacher?.subject || '',
          matriculaFuncional: teacher?.matriculaFuncional || '',
          contractPeriod: defaultContractRange,
          cityState: cityState.trim(),
          observationsText: observationsText.trim(),
          orientationMode,
        },
        true
      );
      setLastResult(result);

      if (openGovBrAfter && typeof window !== 'undefined') {
        window.open(GOV_BR_SIGNER_URL, '_blank', 'noopener,noreferrer');
      }
    } catch (err: any) {
      console.error('Erro ao gerar PDF da Orientação:', err);
      setErrorMsg(err?.message || 'Não foi possível gerar o PDF vetorial. Tente novamente.');
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4 animate-fadeIn">
      <div className="bg-surface border border-border rounded-3xl w-full max-w-4xl max-h-[94vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Cabeçalho do Modal */}
        <div className="p-4 sm:p-5 border-b border-border bg-background/70 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-400 flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-black text-foreground truncate">
                Registro Geral para Orientação (PDF Leve + GOV.BR)
              </h2>
              <p className="text-[11px] text-muted">
                Documento vetorial com cronograma AV → RP → PART, notas reais de todos os alunos, taxas de adesão e quadro para assinatura digital.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full bg-surface hover:bg-rose-500/20 text-muted hover:text-rose-400 border border-border transition-colors cursor-pointer shrink-0"
            aria-label="Fechar modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Corpo com rolagem */}
        <div className="p-4 sm:p-6 overflow-y-auto custom-scrollbar flex-1 space-y-5">
          {/* Resumo dos Dados Reais que vão para o PDF */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="p-3 rounded-2xl bg-background border border-border">
              <span className="text-[10px] font-bold uppercase text-muted block">Turmas / Alunos</span>
              <span className="text-base font-black text-foreground">
                {reportModel.summary.totalTurmas} / {reportModel.summary.totalStudents}
              </span>
            </div>
            <div className="p-3 rounded-2xl bg-background border border-border">
              <span className="text-[10px] font-bold uppercase text-muted block">Atividades</span>
              <span className="text-base font-black text-foreground">
                {reportModel.summary.totalFormalActivities} AV + {reportModel.summary.totalRecoveries} RP
              </span>
            </div>
            <div className="p-3 rounded-2xl bg-background border border-border">
              <span className="text-[10px] font-bold uppercase text-muted block">Adesão Real</span>
              <span className="text-base font-black text-emerald-400">
                {reportModel.summary.overallAdhesionRate !== null
                  ? `${reportModel.summary.overallAdhesionRate}%`
                  : '—'}
              </span>
            </div>
            <div className="p-3 rounded-2xl bg-background border border-border">
              <span className="text-[10px] font-bold uppercase text-muted block">Média Geral</span>
              <span className="text-base font-black text-foreground">
                {reportModel.summary.overallAverageGrade !== null
                  ? `${reportModel.summary.overallAverageGrade.toFixed(1)}${
                      reportModel.summary.allMaxGradesAreTen ? ' / 10' : ''
                    }`
                  : '—'}
              </span>
            </div>
          </div>

          {reportModel.summary.undatedActivitiesCount > 0 && (
            <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>
                <strong>Atenção (Zero Invenção):</strong> {reportModel.summary.undatedActivitiesCount} atividade(s) não possuem data cadastrada e aparecerão como <strong>&ldquo;Não informada&rdquo;</strong> no PDF.
              </span>
            </div>
          )}

          {/* Bloco 1: Cabeçalho Institucional */}
          <div className="p-4 rounded-2xl bg-background border border-border space-y-3">
            <h3 className="text-xs font-black uppercase tracking-wider text-foreground flex items-center gap-2">
              <Building2 className="w-4 h-4 text-emerald-400" />
              <span>Dados Oficiais do Cabeçalho (Conferência)</span>
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-muted mb-1">
                  Nome da Escola *
                </label>
                <input
                  type="text"
                  value={schoolName}
                  onChange={(e) => setSchoolName(e.target.value)}
                  placeholder="Ex.: EEB Prof. Jandira D'Ávila"
                  className="w-full bg-surface border border-border rounded-xl px-3 py-2 text-xs text-foreground font-semibold focus:outline-none focus:border-emerald-400"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-muted mb-1">
                  Período / Trimestre
                </label>
                <input
                  type="text"
                  value={periodLabel}
                  onChange={(e) => setPeriodLabel(e.target.value)}
                  placeholder="Ex.: 3º Trimestre / 2026"
                  className="w-full bg-surface border border-border rounded-xl px-3 py-2 text-xs text-foreground font-semibold focus:outline-none focus:border-emerald-400"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-muted mb-1">
                  Cabeçalho da Rede / Órgão
                </label>
                <input
                  type="text"
                  value={institutionHeader}
                  onChange={(e) => setInstitutionHeader(e.target.value)}
                  className="w-full bg-surface border border-border rounded-xl px-3 py-2 text-xs text-foreground focus:outline-none focus:border-emerald-400"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-bold text-muted mb-1">
                    Cidade / UF
                  </label>
                  <input
                    type="text"
                    value={cityState}
                    onChange={(e) => setCityState(e.target.value)}
                    placeholder="Joinville/SC"
                    className="w-full bg-surface border border-border rounded-xl px-3 py-2 text-xs text-foreground focus:outline-none focus:border-emerald-400"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-muted mb-1">
                    Folha A4
                  </label>
                  <select
                    value={orientationMode}
                    onChange={(e) => setOrientationMode(e.target.value as any)}
                    className="w-full bg-surface border border-border rounded-xl px-2.5 py-2 text-xs text-foreground focus:outline-none focus:border-emerald-400"
                  >
                    <option value="auto">Automática</option>
                    <option value="portrait">Retrato</option>
                    <option value="landscape">Paisagem</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Filtro de Turmas */}
            {allTurmas.length > 0 && (
              <div className="pt-1 space-y-2">
                <label className="block text-[11px] font-bold text-muted flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Turmas incluídas no documento ({reportModel.turmasIncluded.length} de {allTurmas.length})</span>
                </label>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => toggleTurma('all')}
                    className={`px-3 py-1 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                      selectedTurmas.includes('all')
                        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                        : 'bg-surface text-muted border-border hover:text-foreground'
                    }`}
                  >
                    Todas ({allTurmas.length})
                  </button>
                  {allTurmas.map((t) => {
                    const active = !selectedTurmas.includes('all') && selectedTurmas.includes(t);
                    return (
                      <button
                        key={t}
                        type="button"
                        onClick={() => toggleTurma(t)}
                        className={`px-3 py-1 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                          active
                            ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                            : 'bg-surface text-muted border-border hover:text-foreground'
                        }`}
                      >
                        {formatTurmaTitle(t)}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[10px] text-muted">
                  Lista que sairá integralmente no cabeçalho do PDF:{' '}
                  <strong className="text-foreground">
                    {reportModel.turmasIncluded.join(', ')}
                  </strong>
                </p>
              </div>
            )}
          </div>

          {/* Bloco 2: Nomes Opcionais da Equipe Gestora (para personalizar agradecimentos) */}
          <div className="p-4 rounded-2xl bg-background border border-border space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-black uppercase tracking-wider text-foreground">
                Nomes da Equipe nos Agradecimentos (Opcional)
              </h3>
              <span className="text-[10px] text-muted">
                Se deixar em branco, usa o cargo institucional
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
              <input
                type="text"
                value={directorName}
                onChange={(e) => setDirectorName(e.target.value)}
                placeholder="Direção (opcional)"
                className="bg-surface border border-border rounded-xl px-3 py-2 text-xs text-foreground focus:outline-none focus:border-emerald-400"
              />
              <input
                type="text"
                value={supervisorName}
                onChange={(e) => setSupervisorName(e.target.value)}
                placeholder="Supervisão (opcional)"
                className="bg-surface border border-border rounded-xl px-3 py-2 text-xs text-foreground focus:outline-none focus:border-emerald-400"
              />
              <input
                type="text"
                value={advisorName}
                onChange={(e) => setAdvisorName(e.target.value)}
                placeholder="Orientação (opcional)"
                className="bg-surface border border-border rounded-xl px-3 py-2 text-xs text-foreground focus:outline-none focus:border-emerald-400"
              />
              <input
                type="text"
                value={secretaryName}
                onChange={(e) => setSecretaryName(e.target.value)}
                placeholder="Secretaria (opcional)"
                className="bg-surface border border-border rounded-xl px-3 py-2 text-xs text-foreground focus:outline-none focus:border-emerald-400"
              />
            </div>
          </div>

          {/* Bloco 3: Observações, Taxas de Adesão e Agradecimentos */}
          <div className="p-4 rounded-2xl bg-background border border-border space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-black uppercase tracking-wider text-foreground">
                Observações, Taxas de Adesão e Agradecimentos
              </h3>
              {obsEditedManually && (
                <button
                  type="button"
                  onClick={() => {
                    setObsEditedManually(false);
                    setObservationsText(autoObservations);
                  }}
                  className="text-[11px] font-bold text-emerald-400 hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Restaurar texto automático</span>
                </button>
              )}
            </div>
            <textarea
              rows={5}
              value={observationsText}
              onChange={(e) => {
                setObsEditedManually(true);
                setObservationsText(e.target.value);
              }}
              className="w-full bg-surface border border-border rounded-xl p-3 text-xs text-foreground leading-relaxed focus:outline-none focus:border-emerald-400"
            />
          </div>

          {errorMsg && (
            <div className="p-3 rounded-2xl bg-rose-500/15 border border-rose-500/35 text-rose-300 text-xs font-semibold">
              {errorMsg}
            </div>
          )}

          {lastResult && (
            <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/35 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-emerald-300 font-black text-xs">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    PDF emitido com sucesso! ({lastResult.sizeKb} KB • {lastResult.pageCount} página(s) • Ref. {lastResult.verificationCode})
                  </span>
                </div>
                <a
                  href={GOV_BR_SIGNER_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-[11px] flex items-center gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Abrir Assinador GOV.BR</span>
                </a>
              </div>
              <p className="text-[11px] text-muted leading-relaxed">
                Arquivo salvo em <strong>Downloads</strong> como <code className="text-foreground">{lastResult.fileName}</code>. No portal do <strong>GOV.BR</strong>, selecione este PDF, posicione a assinatura no quadro verde reservado da última página e baixe pelo botão <strong>Baixar</strong> do portal (nunca por &ldquo;Imprimir&rdquo;) para preservar a validade digital.
              </p>
            </div>
          )}
        </div>

        {/* Rodapé de Ações */}
        <div className="p-4 sm:p-5 border-t border-border bg-background/80 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 shrink-0">
          <div className="text-[11px] text-muted flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>Compatível com assinatura eletrônica GOV.BR (Prata/Ouro)</span>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <button
              type="button"
              disabled={isGenerating}
              onClick={() => handleEmitPdf(false)}
              className="px-4 py-2.5 rounded-xl bg-surface hover:bg-surface-hover text-foreground border border-border font-bold text-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Download className="w-4 h-4" />
              <span>{isGenerating ? 'Gerando PDF...' : 'Apenas Baixar PDF'}</span>
            </button>

            <button
              type="button"
              disabled={isGenerating}
              onClick={() => handleEmitPdf(true)}
              className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs flex items-center justify-center gap-2 cursor-pointer shadow-lg shadow-emerald-500/20 disabled:opacity-50"
            >
              <ExternalLink className="w-4 h-4" />
              <span>
                {isGenerating ? 'Gerando PDF...' : 'Emitir PDF e Abrir GOV.BR'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default OrientationGeneralReportModal;
