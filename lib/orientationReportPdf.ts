import { OrientationReportModel } from '@/lib/orientationReportData';

export interface OrientationPdfOptions {
  institutionHeader: string;
  schoolName: string;
  periodLabel: string;
  teacherName: string;
  subject: string;
  matriculaFuncional?: string;
  contractPeriod?: string;
  cityState: string;
  observationsText: string;
  orientationMode: 'auto' | 'portrait' | 'landscape';
}

export interface OrientationPdfResult {
  fileName: string;
  sizeKb: number;
  pageCount: number;
  verificationCode: string;
  orientationUsed: 'portrait' | 'landscape';
}

type PdfEngineCache = {
  jsPDF: typeof import('jspdf').jsPDF;
  autoTable: (doc: any, options: any) => void;
};

let engineCache: PdfEngineCache | null = null;
let engineLoadingPromise: Promise<PdfEngineCache> | null = null;

/**
 * Pré-carrega jsPDF e jspdf-autotable em segundo plano quando o modal abre,
 * permitindo que o clique em "Emitir PDF e Abrir GOV.BR" execute sem bloqueio de pop-up.
 */
export async function preloadPdfEngine(): Promise<PdfEngineCache> {
  if (engineCache) return engineCache;
  if (!engineLoadingPromise) {
    engineLoadingPromise = Promise.all([
      import('jspdf'),
      import('jspdf-autotable'),
    ]).then(([jspdfMod, autoTableMod]) => {
      const jsPDF = jspdfMod.jsPDF || (jspdfMod as any).default;
      const autoTableFn =
        (autoTableMod as any).default || (autoTableMod as any).autoTable;
      engineCache = { jsPDF, autoTable: autoTableFn };
      return engineCache;
    });
  }
  return engineLoadingPromise;
}

/**
 * Remove emojis e símbolos fora da tabela Latin-1/WinAnsi das fontes padrão do PDF,
 * preservando integralmente todos os acentos do Português do Brasil.
 */
export function sanitizePdfText(input: string | number | null | undefined): string {
  if (input === null || input === undefined) return '';
  return String(input)
    .replace(/\u2014|\u2013/g, '-')
    .replace(/\u2018|\u2019/g, "'")
    .replace(/\u201C|\u201D/g, '"')
    .replace(/\u2022/g, '-')
    .replace(/\u2514\u2500/g, '->')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function computeReportVerificationCode(
  model: OrientationReportModel,
  schoolName: string,
  teacherName: string
): string {
  const payload = [
    schoolName,
    teacherName,
    model.turmasIncluded.join(','),
    model.summary.totalStudents,
    model.summary.totalDelivered,
    model.summary.totalExpected,
    model.chronologicalActivities.map((a) => `${a.code}:${a.deliveredCount}`).join('|'),
  ].join('::');

  let hash = 2166136261;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const hex = (hash >>> 0).toString(16).toUpperCase().padStart(8, '0');
  const year = new Date().getFullYear();
  return `KM-${year}-${hex}`;
}

function buildSafeFileName(schoolName: string, subject: string): string {
  const cleanPart = (val: string) =>
    sanitizePdfText(val)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 36);

  const dateStamp = new Date().toISOString().slice(0, 10);
  const subPart = cleanPart(subject || 'Disciplina');
  const schoolPart = cleanPart(schoolName || 'Escola');
  return `Registro_Geral_Orientacao_${subPart}_${schoolPart}_${dateStamp}.pdf`;
}

export async function generateOrientationReportPdfDocument(
  model: OrientationReportModel,
  options: OrientationPdfOptions,
  triggerDownload = true
): Promise<{ result: OrientationPdfResult; buffer: ArrayBuffer }> {
  const { jsPDF, autoTable } = await preloadPdfEngine();

  const maxColsInAnyTurma = model.turmas.reduce(
    (max, t) => Math.max(max, t.activities.length),
    0
  );
  const orientationUsed: 'portrait' | 'landscape' =
    options.orientationMode === 'auto'
      ? maxColsInAnyTurma > 7
        ? 'landscape'
        : 'portrait'
      : options.orientationMode;

  const doc = new jsPDF({
    orientation: orientationUsed,
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const marginTop = 14;
  const marginBottom = 16;
  const contentWidth = pageWidth - marginX * 2;

  const verificationCode = computeReportVerificationCode(
    model,
    options.schoolName,
    options.teacherName
  );

  // Paleta editorial institucional sóbria (legível em tela e impressão P&B)
  const SLATE_900: [number, number, number] = [15, 23, 42];
  const SLATE_700: [number, number, number] = [51, 65, 85];
  const SLATE_500: [number, number, number] = [100, 116, 139];
  const SLATE_200: [number, number, number] = [226, 232, 240];
  const SLATE_50: [number, number, number] = [248, 250, 252];
  const EMERALD_700: [number, number, number] = [4, 120, 87];
  const EMERALD_50: [number, number, number] = [236, 253, 245];
  const AMBER_800: [number, number, number] = [146, 64, 14];
  const AMBER_50: [number, number, number] = [255, 251, 235];

  let y = marginTop;

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > pageHeight - marginBottom) {
      doc.addPage();
      y = marginTop;
    }
  };

  // ==========================================================================
  // 1. CABEÇALHO INSTITUCIONAL LIMPO
  // ==========================================================================
  doc.setFillColor(...SLATE_900);
  doc.roundedRect(marginX, y, contentWidth, 21, 2.2, 2.2, 'F');

  doc.setFillColor(...EMERALD_700);
  doc.rect(marginX, y, 3.2, 21, 'F');

  doc.setTextColor(226, 232, 240);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  const instHeader = sanitizePdfText(options.institutionHeader) || 'REGISTRO ESCOLAR OFICIAL';
  doc.text(instHeader.toUpperCase(), marginX + 6.5, y + 6.2);

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  doc.text('REGISTRO GERAL DE ATIVIDADES E RENDIMENTO', marginX + 6.5, y + 12.6);

  doc.setTextColor(167, 243, 208);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  const subtitle = sanitizePdfText(
    `Encaminhamento para Orientacao Educacional e Encerramento de Vinculo${
      options.periodLabel ? `  |  ${options.periodLabel}` : ''
    }`
  );
  doc.text(subtitle, marginX + 6.5, y + 17.8);

  y += 24.5;

  // Bloco de metadados reais (omite campos vazios para zero dado inventado)
  const metaPairs: Array<[string, string]> = [];
  if (options.schoolName.trim()) metaPairs.push(['Unidade Escolar', sanitizePdfText(options.schoolName)]);
  if (options.teacherName.trim()) metaPairs.push(['Docente', sanitizePdfText(options.teacherName)]);
  if (options.subject.trim()) metaPairs.push(['Componente Curricular', sanitizePdfText(options.subject)]);
  if (options.matriculaFuncional?.trim()) {
    metaPairs.push(['Matricula Funcional', sanitizePdfText(options.matriculaFuncional)]);
  }
  if (options.periodLabel.trim()) metaPairs.push(['Periodo de Referencia', sanitizePdfText(options.periodLabel)]);
  if (options.contractPeriod?.trim()) {
    metaPairs.push(['Vigencia do Vinculo', sanitizePdfText(options.contractPeriod)]);
  }
  metaPairs.push([
    'Turmas Contempladas',
    sanitizePdfText(model.turmasIncluded.join(', ') || 'Nenhuma turma ativa'),
  ]);
  metaPairs.push(['Data de Emissao', sanitizePdfText(model.generatedAtDisplay)]);

  const colsPerRow = 2;
  const metaRowsCount = Math.ceil(metaPairs.length / colsPerRow);
  const metaBoxHeight = metaRowsCount * 6.5 + 4;

  doc.setFillColor(...SLATE_50);
  doc.setDrawColor(...SLATE_200);
  doc.setLineWidth(0.3);
  doc.roundedRect(marginX, y, contentWidth, metaBoxHeight, 1.8, 1.8, 'FD');

  const halfW = contentWidth / 2;
  metaPairs.forEach(([label, value], idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const cellX = marginX + 3.5 + col * halfW;
    const cellY = y + 5.8 + row * 6.5;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.4);
    doc.setTextColor(...SLATE_500);
    doc.text(`${label.toUpperCase()}:`, cellX, cellY);

    const labelWidth = doc.getTextWidth(`${label.toUpperCase()}: `);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.3);
    doc.setTextColor(...SLATE_900);
    const maxValWidth = halfW - labelWidth - 6;
    const truncatedVal = doc.splitTextToSize(value, Math.max(20, maxValWidth))[0] || '';
    doc.text(truncatedVal, cellX + labelWidth, cellY);
  });

  y += metaBoxHeight + 4.5;

  // ==========================================================================
  // 2. PAINEL DE ADESÃO REAL (4 CARDS COMPACTOS)
  // ==========================================================================
  const kpis = [
    {
      label: 'TURMAS E ESTUDANTES',
      value: `${model.summary.totalTurmas} turma(s) / ${model.summary.totalStudents} alunos`,
      sub:
        model.summary.totalPneStudents > 0
          ? `${model.summary.totalPneStudents} estudante(s) AEE/PNE`
          : 'Estudantes ativos no vinculo',
    },
    {
      label: 'ATIVIDADES APLICADAS',
      value: `${model.summary.totalFormalActivities} AV + ${model.summary.totalRecoveries} RP`,
      sub:
        model.summary.totalParticipations > 0
          ? `+ ${model.summary.totalParticipations} Participacao (PART)`
          : 'Ordem cronologica + RP',
    },
    {
      label: 'TAXA GERAL DE ADESAO',
      value:
        model.summary.overallAdhesionRate !== null
          ? `${model.summary.overallAdhesionRate}%`
          : '-',
      sub: `${model.summary.totalDelivered} de ${model.summary.totalExpected} entregas previstas`,
    },
    {
      label: 'MEDIA GERAL AVALIADA',
      value:
        model.summary.overallAverageGrade !== null
          ? `${model.summary.overallAverageGrade.toFixed(1)} / 10`
          : '-',
      sub: 'Considerando maior nota AV/RP',
    },
  ];

  const cardGap = 3;
  const cardW = (contentWidth - cardGap * 3) / 4;
  const cardH = 17.5;

  kpis.forEach((kpi, idx) => {
    const cx = marginX + idx * (cardW + cardGap);
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(...SLATE_200);
    doc.roundedRect(cx, y, cardW, cardH, 1.8, 1.8, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.6);
    doc.setTextColor(...SLATE_500);
    doc.text(kpi.label, cx + 3, y + 4.8);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(...(idx === 2 ? EMERALD_700 : SLATE_900));
    doc.text(sanitizePdfText(kpi.value), cx + 3, y + 10.8);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(...SLATE_500);
    const subTrunc = doc.splitTextToSize(sanitizePdfText(kpi.sub), cardW - 5)[0] || '';
    doc.text(subTrunc, cx + 3, y + 15.2);
  });

  y += cardH + 6;

  // ==========================================================================
  // 3. QUADRO GERAL DE ATIVIDADES (SEQUÊNCIA DE DATA + RECUPERAÇÃO PARALELA)
  // ==========================================================================
  ensureSpace(24);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(...SLATE_900);
  doc.text('1. CRONOGRAMA GERAL DE ATIVIDADES E RECUPERACOES PARALELAS', marginX, y);
  y += 2.5;

  const actTableBody = model.chronologicalActivities.map((row) => [
    row.isRecovery ? `-> ${row.code}` : row.code,
    sanitizePdfText(row.title),
    sanitizePdfText(row.type),
    sanitizePdfText(row.dateDisplay),
    sanitizePdfText(row.turmasLabel),
    row.maxGrade.toFixed(1),
    row.expectedCount > 0 ? `${row.deliveredCount}/${row.expectedCount}` : `${row.deliveredCount}`,
    row.adhesionRate !== null ? `${row.adhesionRate}%` : '-',
  ]);

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX, top: marginTop, bottom: marginBottom },
    head: [['Cod.', 'Titulo da Atividade', 'Tipo', 'Data', 'Turmas', 'Max', 'Entregas', 'Adesao']],
    body:
      actTableBody.length > 0
        ? actTableBody
        : [['-', 'Nenhuma atividade registrada no vinculo selecionado.', '-', '-', '-', '-', '-', '-']],
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 7.8,
      cellPadding: { top: 2.1, right: 2.2, bottom: 2.1, left: 2.2 },
      textColor: SLATE_900,
      lineColor: SLATE_200,
      lineWidth: 0.2,
      valign: 'middle',
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: SLATE_900,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.5,
      halign: 'left',
    },
    columnStyles: {
      0: { cellWidth: 16, fontStyle: 'bold' },
      2: { cellWidth: 30 },
      3: { cellWidth: 19, halign: 'center' },
      4: { cellWidth: 22, halign: 'center' },
      5: { cellWidth: 11, halign: 'center' },
      6: { cellWidth: 16, halign: 'center' },
      7: { cellWidth: 14, halign: 'center', fontStyle: 'bold' },
    },
    rowPageBreak: 'avoid',
    didParseCell: (hookData: any) => {
      if (hookData.section !== 'body') return;
      const src = model.chronologicalActivities[hookData.row.index];
      if (!src) return;
      if (src.isRecovery) {
        hookData.cell.styles.fillColor = AMBER_50;
        if (hookData.column.index === 0) {
          hookData.cell.styles.textColor = AMBER_800;
        }
      } else if (src.isParticipation) {
        hookData.cell.styles.fillColor = EMERALD_50;
        if (hookData.column.index === 0) {
          hookData.cell.styles.textColor = EMERALD_700;
        }
      }
    },
  });

  y = ((doc as any).lastAutoTable?.finalY || y + 20) + 6;

  // ==========================================================================
  // 4. PAUTA NOMINAL DE NOTAS POR TURMA (TODOS OS ALUNOS)
  // ==========================================================================
  ensureSpace(24);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(...SLATE_900);
  doc.text('2. REGISTRO NOMINAL DE NOTAS E ADESAO POR TURMA', marginX, y);
  y += 3.5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(...SLATE_500);
  doc.text(
    'Legenda: (-) sem entrega/lancamento | (Pend.) RP necessaria (AV < 60%) | (Disp.) RP opcional (AV >= 60%) | (Corr.) em correcao | (*) entrega adaptada AEE',
    marginX,
    y
  );
  y += 4;

  model.turmas.forEach((turma, tIdx) => {
    ensureSpace(26);

    // Faixa identificadora da Turma
    doc.setFillColor(...SLATE_50);
    doc.setDrawColor(...SLATE_200);
    doc.roundedRect(marginX, y, contentWidth, 7.5, 1.4, 1.4, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.4);
    doc.setTextColor(...SLATE_900);
    doc.text(sanitizePdfText(`TURMA ${turma.turmaName}`), marginX + 3, y + 5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...SLATE_700);
    const turmaInfo = sanitizePdfText(
      `${turma.studentsCount} estudante(s)${
        turma.pneCount > 0 ? ` (${turma.pneCount} AEE)` : ''
      }  |  Adesao: ${turma.adhesionRate !== null ? `${turma.adhesionRate}%` : '-'}  |  Media da Turma: ${
        turma.averageGrade !== null ? turma.averageGrade.toFixed(1) : '-'
      }`
    );
    doc.text(turmaInfo, pageWidth - marginX - 3, y + 5, { align: 'right' });

    y += 9;

    const actHeaders = turma.activities.map((a) =>
      a.date.shortDisplay !== 'S/ data' ? `${a.code}\n${a.date.shortDisplay}` : a.code
    );
    const tableHead = [['N', 'Estudante', ...actHeaders, 'Media', 'Adesao']];

    const tableBody = turma.studentRows.map((row) => [
      String(row.index),
      sanitizePdfText(
        `${row.fullName}${row.isPne ? ' [AEE]' : row.isRad ? ' [RAD]' : ''}`
      ),
      ...row.cells.map((c) => sanitizePdfText(c.display)),
      row.averageGrade !== null ? row.averageGrade.toFixed(1) : '-',
      row.adhesionRate !== null ? `${row.adhesionRate}%` : '-',
    ]);

    const numActCols = turma.activities.length;
    const fixedColsWidth = 8 + 12.5 + 13.5; // N + Media + Adesao
    const minStudentWidth = orientationUsed === 'landscape' ? 68 : 48;
    const availableForActs = Math.max(24, contentWidth - fixedColsWidth - minStudentWidth);
    const perActWidth =
      numActCols > 0 ? Math.min(18, Math.max(9.8, availableForActs / numActCols)) : 0;

    const colStyles: Record<number, any> = {
      0: { cellWidth: 8, halign: 'center', textColor: SLATE_500 },
      1: { cellWidth: 'auto', fontStyle: 'normal' },
    };
    for (let i = 0; i < numActCols; i++) {
      colStyles[2 + i] = { cellWidth: perActWidth, halign: 'center' };
    }
    colStyles[2 + numActCols] = {
      cellWidth: 12.5,
      halign: 'center',
      fontStyle: 'bold',
    };
    colStyles[3 + numActCols] = {
      cellWidth: 13.5,
      halign: 'center',
    };

    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX, top: marginTop, bottom: marginBottom },
      head: tableHead,
      body:
        tableBody.length > 0
          ? tableBody
          : [['-', 'Nenhum estudante ativo cadastrado nesta turma.', ...turma.activities.map(() => '-'), '-', '-']],
      theme: 'grid',
      styles: {
        font: 'helvetica',
        fontSize: numActCols > 8 ? 6.8 : 7.3,
        cellPadding: { top: 1.7, right: 1.5, bottom: 1.7, left: 1.5 },
        textColor: SLATE_900,
        lineColor: SLATE_200,
        lineWidth: 0.18,
        valign: 'middle',
      },
      headStyles: {
        fillColor: [30, 41, 59],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: numActCols > 8 ? 6.5 : 7,
        halign: 'center',
        valign: 'middle',
      },
      alternateRowStyles: {
        fillColor: [250, 252, 254],
      },
      columnStyles: colStyles,
      rowPageBreak: 'avoid',
      didParseCell: (hookData: any) => {
        if (hookData.section === 'head' && hookData.column.index === 1) {
          hookData.cell.styles.halign = 'left';
        }
        if (hookData.section === 'body') {
          const actColIdx = hookData.column.index - 2;
          if (actColIdx >= 0 && actColIdx < numActCols) {
            const actMeta = turma.activities[actColIdx];
            if (actMeta?.isRecovery) {
              hookData.cell.styles.fillColor = AMBER_50;
            } else if (actMeta?.isParticipation) {
              hookData.cell.styles.fillColor = EMERALD_50;
            }
          }
          // Destaque sutil na Média
          if (hookData.column.index === 2 + numActCols) {
            const rowData = turma.studentRows[hookData.row.index];
            if (rowData?.averageGrade !== null && rowData?.averageGrade !== undefined) {
              hookData.cell.styles.textColor =
                rowData.averageGrade >= 6 ? EMERALD_700 : [185, 28, 28];
            }
          }
        }
      },
    });

    y = ((doc as any).lastAutoTable?.finalY || y + 20) + (tIdx < model.turmas.length - 1 ? 6 : 7);
  });

  // ==========================================================================
  // 5. OBSERVAÇÕES PEDAGÓGICAS, TAXAS DE ADESÃO E AGRADECIMENTOS
  // ==========================================================================
  const cleanObs = sanitizePdfText(options.observationsText);
  if (cleanObs) {
    ensureSpace(32);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(...SLATE_900);
    doc.text('3. OBSERVACOES PEDAGOGICAS, ADESAO E AGRADECIMENTOS', marginX, y);
    y += 3.2;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.4);
    const wrappedLines: string[] = doc.splitTextToSize(cleanObs, contentWidth - 8);
    const lineH = 4.2;

    let cursor = 0;
    while (cursor < wrappedLines.length) {
      const availableH = pageHeight - marginBottom - y - 6;
      const maxLinesHere = Math.max(3, Math.floor(availableH / lineH));
      const chunk = wrappedLines.slice(cursor, cursor + maxLinesHere);
      const boxH = chunk.length * lineH + 6;

      doc.setFillColor(...SLATE_50);
      doc.setDrawColor(...SLATE_200);
      doc.roundedRect(marginX, y, contentWidth, boxH, 1.8, 1.8, 'FD');

      doc.setTextColor(...SLATE_700);
      doc.text(chunk, marginX + 4, y + 5.2, { lineHeightFactor: 1.42 });

      y += boxH + 4;
      cursor += chunk.length;
      if (cursor < wrappedLines.length) {
        doc.addPage();
        y = marginTop;
      }
    }
  }

  // ==========================================================================
  // 6. BLOCO DEDICADO PARA ASSINATURA ELETRÔNICA (GOV.BR / ITI)
  // ==========================================================================
  ensureSpace(52);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(...SLATE_900);
  doc.text('4. ENCERRAMENTO E ASSINATURA ELETRONICA (GOV.BR)', marginX, y);
  y += 4;

  const dateExtensive = new Date().toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
  const localLine = sanitizePdfText(
    `${options.cityState.trim() ? `${options.cityState.trim()}, ` : ''}${dateExtensive}.`
  );
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.4);
  doc.setTextColor(...SLATE_700);
  doc.text(localLine, marginX, y + 2);
  y += 6.5;

  // Duas áreas lado a lado: esquerda = Carimbo Digital GOV.BR (espaço livre garantido); direita = Ciência da Orientação
  const sigGap = 6;
  const sigBoxW = (contentWidth - sigGap) / 2;
  const sigBoxH = 33;

  // Quadro Docente (Assinatura Eletrônica GOV.BR)
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(...EMERALD_700);
  doc.setLineWidth(0.35);
  doc.roundedRect(marginX, y, sigBoxW, sigBoxH, 1.8, 1.8, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.setTextColor(...EMERALD_700);
  doc.text('ESPACO RESERVADO - ASSINATURA ELETRONICA GOV.BR (ITI)', marginX + 3, y + 4.8);

  doc.setDrawColor(...SLATE_200);
  doc.setLineWidth(0.25);
  doc.line(marginX + 6, y + 22, marginX + sigBoxW - 6, y + 22);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...SLATE_900);
  doc.text(sanitizePdfText(options.teacherName || 'Professor(a) Responsavel'), marginX + sigBoxW / 2, y + 26, {
    align: 'center',
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(...SLATE_500);
  const teacherMetaLine = sanitizePdfText(
    [
      options.subject ? `Docente de ${options.subject}` : 'Docente',
      options.matriculaFuncional ? `Mat. ${options.matriculaFuncional}` : '',
    ]
      .filter(Boolean)
      .join('  |  ')
  );
  doc.text(teacherMetaLine, marginX + sigBoxW / 2, y + 30.2, { align: 'center' });

  // Quadro Orientação / Gestão Escolar
  const rightX = marginX + sigBoxW + sigGap;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(...SLATE_200);
  doc.setLineWidth(0.3);
  doc.roundedRect(rightX, y, sigBoxW, sigBoxH, 1.8, 1.8, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.setTextColor(...SLATE_500);
  doc.text('RECEBIMENTO / CIENCIA DA ORIENTACAO EDUCACIONAL', rightX + 3, y + 4.8);

  doc.setDrawColor(...SLATE_200);
  doc.line(rightX + 6, y + 22, rightX + sigBoxW - 6, y + 22);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...SLATE_900);
  doc.text('Orientacao Educacional / Supervisao Escolar', rightX + sigBoxW / 2, y + 26, {
    align: 'center',
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(...SLATE_500);
  doc.text(
    sanitizePdfText(options.schoolName || 'Unidade Escolar'),
    rightX + sigBoxW / 2,
    y + 30.2,
    { align: 'center' }
  );

  // ==========================================================================
  // 7. RODAPÉ PADRONIZADO EM TODAS AS PÁGINAS (PAGINAÇÃO + RASTREABILIDADE)
  // ==========================================================================
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    const footY = pageHeight - 8.5;
    doc.setDrawColor(...SLATE_200);
    doc.setLineWidth(0.2);
    doc.line(marginX, footY - 3.5, pageWidth - marginX, footY - 3.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(...SLATE_500);
    doc.text(
      sanitizePdfText(
        `KronoMestre | Registro Geral para Orientacao | Emitido em ${model.generatedAtDisplay} | Ref: ${verificationCode}`
      ),
      marginX,
      footY
    );
    doc.text(`Pagina ${p} de ${totalPages}`, pageWidth - marginX, footY, { align: 'right' });
  }

  const fileName = buildSafeFileName(options.schoolName, options.subject);
  const buffer = doc.output('arraybuffer');
  const sizeKb = Math.max(1, Math.round(buffer.byteLength / 1024));

  if (triggerDownload) {
    doc.save(fileName);
  }

  return {
    result: {
      fileName,
      sizeKb,
      pageCount: totalPages,
      verificationCode,
      orientationUsed,
    },
    buffer,
  };
}
