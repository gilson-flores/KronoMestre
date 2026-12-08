import { formatTurmaTitle, OrientationReportModel } from '@/lib/orientationReportData';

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
 * Remove emojis e símbolos fora da tabela WinAnsi/Latin-1 das fontes padrão do PDF,
 * preservando integralmente todos os acentos do Português do Brasil (á, ã, ç, é, ê, í, ó, õ, ú, º, ª).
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
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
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

function drawFittedSingleLine(
  doc: any,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  startFontSize: number,
  minFontSize: number,
  align: 'left' | 'center' | 'right' = 'left'
) {
  let size = startFontSize;
  doc.setFontSize(size);
  while (size > minFontSize && doc.getTextWidth(text) > maxWidth) {
    size = Number((size - 0.4).toFixed(1));
    doc.setFontSize(size);
  }
  const finalLine = doc.splitTextToSize(text, Math.max(12, maxWidth))[0] || '';
  doc.text(finalLine, x, y, align === 'left' ? undefined : { align });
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
      ? maxColsInAnyTurma >= 6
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
  doc.roundedRect(marginX, y, contentWidth, 21.5, 2.2, 2.2, 'F');

  doc.setFillColor(...EMERALD_700);
  doc.rect(marginX, y, 3.2, 21.5, 'F');

  doc.setTextColor(226, 232, 240);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  const instHeader = sanitizePdfText(options.institutionHeader) || 'REGISTRO ESCOLAR OFICIAL';
  drawFittedSingleLine(doc, instHeader.toUpperCase(), marginX + 6.5, y + 6.2, contentWidth - 10, 7.5, 6.2);

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  drawFittedSingleLine(
    doc,
    'REGISTRO GERAL DE ATIVIDADES E RENDIMENTO',
    marginX + 6.5,
    y + 12.8,
    contentWidth - 10,
    12.5,
    10
  );

  doc.setTextColor(167, 243, 208);
  doc.setFont('helvetica', 'normal');
  const subtitle = sanitizePdfText(
    `Encaminhamento para Orientação Educacional e Encerramento de Vínculo${
      options.periodLabel ? `  |  ${options.periodLabel}` : ''
    }`
  );
  drawFittedSingleLine(doc, subtitle, marginX + 6.5, y + 18.0, contentWidth - 10, 8.2, 6.8);

  y += 24.5;

  // Bloco de metadados reais com quebra automática (ZERO corte de turmas ou escola longa)
  const twoColPairs: Array<[string, string]> = [];
  if (options.teacherName.trim()) twoColPairs.push(['Docente', sanitizePdfText(options.teacherName)]);
  if (options.subject.trim()) twoColPairs.push(['Componente Curricular', sanitizePdfText(options.subject)]);
  if (options.matriculaFuncional?.trim()) {
    twoColPairs.push(['Matrícula Funcional', sanitizePdfText(options.matriculaFuncional)]);
  }
  if (options.periodLabel.trim()) {
    twoColPairs.push(['Período de Referência', sanitizePdfText(options.periodLabel)]);
  }
  if (options.contractPeriod?.trim()) {
    twoColPairs.push(['Vigência do Vínculo', sanitizePdfText(options.contractPeriod)]);
  }
  twoColPairs.push(['Data de Emissão', sanitizePdfText(model.generatedAtDisplay)]);

  const fullWidthTopPairs: Array<[string, string]> = [];
  if (options.schoolName.trim()) {
    fullWidthTopPairs.push(['Unidade Escolar', sanitizePdfText(options.schoolName)]);
  }

  const allTurmasFormatted =
    model.turmasIncluded.length > 0
      ? `${model.turmasIncluded.join(', ')} (${model.turmasIncluded.length} turma${
          model.turmasIncluded.length > 1 ? 's' : ''
        })`
      : 'Nenhuma turma ativa';
  const fullWidthBottomPairs: Array<[string, string]> = [
    ['Turmas Contempladas', sanitizePdfText(allTurmasFormatted)],
  ];

  // Pré-calcula layout exato com wrap real para que nenhum campo seja cortado
  const metaLineH = 4.2;
  const rowGap = 2.0;
  const padX = 3.5;
  const padTop = 4.8;
  const padBottom = 3.2;
  const halfW = (contentWidth - padX * 2) / 2;

  type MetaFullItem = { label: string; labelWidth: number; lines: string[]; height: number };
  const measureFullItem = (label: string, value: string): MetaFullItem => {
    const labelText = `${label.toUpperCase()}: `;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.4);
    const labelWidth = doc.getTextWidth(labelText);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    const firstLineMaxW = Math.max(30, contentWidth - padX * 2 - labelWidth);
    const fullMaxW = Math.max(30, contentWidth - padX * 2);

    // Se couber em 1 linha ao lado do rótulo, mantém na mesma linha; se não, quebra perfeitamente sem cortar
    if (doc.getTextWidth(value) <= firstLineMaxW) {
      return { label: labelText, labelWidth, lines: [value], height: metaLineH };
    }
    const wrapped: string[] = doc.splitTextToSize(value, fullMaxW);
    return {
      label: labelText,
      labelWidth: 0, // sinaliza renderização do valor a partir da linha seguinte com largura total
      lines: wrapped,
      height: metaLineH + wrapped.length * metaLineH,
    };
  };

  type MetaGridRow = {
    left: { label: string; labelWidth: number; lines: string[] };
    right?: { label: string; labelWidth: number; lines: string[] };
    height: number;
  };
  const measureGridCell = (label: string, value: string) => {
    const labelText = `${label.toUpperCase()}: `;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.4);
    const labelWidth = doc.getTextWidth(labelText);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    const availW = Math.max(22, halfW - labelWidth - 3);
    const lines: string[] = doc.splitTextToSize(value, availW);
    return { label: labelText, labelWidth, lines };
  };

  const topMeasured = fullWidthTopPairs.map(([l, v]) => measureFullItem(l, v));
  const bottomMeasured = fullWidthBottomPairs.map(([l, v]) => measureFullItem(l, v));
  const gridRows: MetaGridRow[] = [];
  for (let i = 0; i < twoColPairs.length; i += 2) {
    const left = measureGridCell(twoColPairs[i][0], twoColPairs[i][1]);
    const right = twoColPairs[i + 1]
      ? measureGridCell(twoColPairs[i + 1][0], twoColPairs[i + 1][1])
      : undefined;
    const maxLines = Math.max(left.lines.length, right ? right.lines.length : 1);
    gridRows.push({ left, right, height: maxLines * metaLineH });
  }

  const totalItemsCount = topMeasured.length + gridRows.length + bottomMeasured.length;
  const metaBoxHeight =
    padTop +
    padBottom +
    topMeasured.reduce((s, r) => s + r.height, 0) +
    gridRows.reduce((s, r) => s + r.height, 0) +
    bottomMeasured.reduce((s, r) => s + r.height, 0) +
    Math.max(0, totalItemsCount - 1) * rowGap;

  doc.setFillColor(...SLATE_50);
  doc.setDrawColor(...SLATE_200);
  doc.setLineWidth(0.3);
  doc.roundedRect(marginX, y, contentWidth, metaBoxHeight, 1.8, 1.8, 'FD');

  let curMetaY = y + padTop + 1.0;

  const renderFullItem = (item: MetaFullItem) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.4);
    doc.setTextColor(...SLATE_500);
    doc.text(item.label, marginX + padX, curMetaY);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(...SLATE_900);

    if (item.labelWidth > 0) {
      doc.text(item.lines[0], marginX + padX + item.labelWidth, curMetaY);
    } else {
      item.lines.forEach((line, lineIdx) => {
        doc.text(line, marginX + padX, curMetaY + (lineIdx + 1) * metaLineH);
      });
    }
    curMetaY += item.height + rowGap;
  };

  topMeasured.forEach(renderFullItem);

  gridRows.forEach((row) => {
    // Coluna esquerda
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.4);
    doc.setTextColor(...SLATE_500);
    doc.text(row.left.label, marginX + padX, curMetaY);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(...SLATE_900);
    row.left.lines.forEach((line, lIdx) => {
      doc.text(line, marginX + padX + row.left.labelWidth, curMetaY + lIdx * metaLineH);
    });

    // Coluna direita
    if (row.right) {
      const rightX = marginX + padX + halfW + 1;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.4);
      doc.setTextColor(...SLATE_500);
      doc.text(row.right.label, rightX, curMetaY);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.2);
      doc.setTextColor(...SLATE_900);
      row.right.lines.forEach((line, lIdx) => {
        doc.text(line, rightX + row.right!.labelWidth, curMetaY + lIdx * metaLineH);
      });
    }

    curMetaY += row.height + rowGap;
  });

  bottomMeasured.forEach(renderFullItem);

  y += metaBoxHeight + 4.5;

  // ==========================================================================
  // 2. PAINEL DE ADESÃO REAL (4 CARDS COMPACTOS COM AUTOAJUSTE DE FONTE)
  // ==========================================================================
  const kpis = [
    {
      label: 'TURMAS E ESTUDANTES',
      value: `${model.summary.totalTurmas} turmas | ${model.summary.totalStudents} alunos`,
      sub:
        model.summary.totalPneStudents > 0
          ? `${model.summary.totalPneStudents} estudante(s) AEE/PNE`
          : 'Estudantes ativos no vínculo',
    },
    {
      label: 'ATIVIDADES APLICADAS',
      value: `${model.summary.totalFormalActivities} AV + ${model.summary.totalRecoveries} RP`,
      sub:
        model.summary.totalParticipations > 0
          ? `+ ${model.summary.totalParticipations} Participação (PART)`
          : 'Ordem cronológica + RP',
    },
    {
      label: 'TAXA GERAL DE ADESÃO',
      value:
        model.summary.overallAdhesionRate !== null
          ? `${model.summary.overallAdhesionRate}%`
          : '-',
      sub: `${model.summary.totalDelivered} de ${model.summary.totalExpected} entregas previstas`,
    },
    {
      label: 'MÉDIA GERAL AVALIADA',
      value:
        model.summary.overallAverageGrade !== null
          ? `${model.summary.overallAverageGrade.toFixed(1)}${
              model.summary.allMaxGradesAreTen ? ' / 10' : ''
            }`
          : '-',
      sub: 'Considerando maior nota AV/RP',
    },
  ];

  const cardGap = 3;
  const cardW = (contentWidth - cardGap * 3) / 4;
  const cardH = 17.8;

  kpis.forEach((kpi, idx) => {
    const cx = marginX + idx * (cardW + cardGap);
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(...SLATE_200);
    doc.roundedRect(cx, y, cardW, cardH, 1.8, 1.8, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...SLATE_500);
    drawFittedSingleLine(doc, kpi.label, cx + 2.8, y + 4.8, cardW - 5.6, 6.5, 5.5);

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...(idx === 2 ? EMERALD_700 : SLATE_900));
    drawFittedSingleLine(
      doc,
      sanitizePdfText(kpi.value),
      cx + 2.8,
      y + 11.0,
      cardW - 5.6,
      9.8,
      7.4
    );

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...SLATE_500);
    drawFittedSingleLine(
      doc,
      sanitizePdfText(kpi.sub),
      cx + 2.8,
      y + 15.4,
      cardW - 5.6,
      6.7,
      5.6
    );
  });

  y += cardH + 6;

  // ==========================================================================
  // 3. QUADRO GERAL DE ATIVIDADES (SEQUÊNCIA DE DATA + RECUPERAÇÃO PARALELA)
  // ==========================================================================
  ensureSpace(24);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(...SLATE_900);
  doc.text('1. CRONOGRAMA GERAL DE ATIVIDADES E RECUPERAÇÕES PARALELAS', marginX, y);
  y += 2.6;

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

  const turmasColW = orientationUsed === 'landscape' ? 46 : 30;
  const typeColW = orientationUsed === 'landscape' ? 36 : 27;

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX, top: marginTop, bottom: marginBottom },
    head: [['Cód.', 'Título da Atividade', 'Tipo', 'Data', 'Turmas', 'Máx.', 'Entregas', 'Adesão']],
    body:
      actTableBody.length > 0
        ? actTableBody
        : [['-', 'Nenhuma atividade registrada no vínculo selecionado.', '-', '-', '-', '-', '-', '-']],
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 7.7,
      cellPadding: { top: 2.0, right: 2.0, bottom: 2.0, left: 2.0 },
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
      fontSize: 7.4,
      halign: 'left',
    },
    columnStyles: {
      0: { cellWidth: 15.5, fontStyle: 'bold' },
      2: { cellWidth: typeColW },
      3: { cellWidth: 18.5, halign: 'center' },
      4: { cellWidth: turmasColW, halign: 'left' },
      5: { cellWidth: 11, halign: 'center' },
      6: { cellWidth: 15.5, halign: 'center' },
      7: { cellWidth: 13.5, halign: 'center', fontStyle: 'bold' },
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
  doc.text('2. REGISTRO NOMINAL DE NOTAS E ADESÃO POR TURMA', marginX, y);
  y += 3.5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.1);
  doc.setTextColor(...SLATE_500);
  const legendLines: string[] = doc.splitTextToSize(
    'Legenda: (-) sem entrega/lançamento | (Pend.) RP necessária (AV < 60%) | (Disp.) RP opcional (AV >= 60%) | (Corr.) em correção | (Dev.) devolvida p/ refazer | (*) entrega adaptada AEE',
    contentWidth
  );
  doc.text(legendLines, marginX, y);
  y += legendLines.length * 3.4 + 2;

  model.turmas.forEach((turma, tIdx) => {
    ensureSpace(28);

    // Faixa identificadora da Turma
    doc.setFillColor(...SLATE_50);
    doc.setDrawColor(...SLATE_200);
    doc.roundedRect(marginX, y, contentWidth, 7.6, 1.4, 1.4, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.4);
    doc.setTextColor(...SLATE_900);
    doc.text(sanitizePdfText(formatTurmaTitle(turma.turmaName).toUpperCase()), marginX + 3, y + 5.1);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...SLATE_700);
    const turmaInfo = sanitizePdfText(
      `${turma.studentsCount} estudante(s)${
        turma.pneCount > 0 ? ` (${turma.pneCount} AEE)` : ''
      }  |  Adesão: ${turma.adhesionRate !== null ? `${turma.adhesionRate}%` : '-'}  |  Média da Turma: ${
        turma.averageGrade !== null ? turma.averageGrade.toFixed(1) : '-'
      }`
    );
    doc.text(turmaInfo, pageWidth - marginX - 3, y + 5.1, { align: 'right' });

    y += 9;

    const actHeaders = turma.activities.map((a) =>
      a.date.shortDisplay !== 'S/ data' ? `${a.code}\n${a.date.shortDisplay}` : a.code
    );
    const tableHead = [['Nº', 'Estudante', ...actHeaders, 'Média', 'Adesão']];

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
    const fixedColsWidth = 7.5 + 12 + 13; // Nº + Média + Adesão = 32.5 mm
    const minStudentWidth = orientationUsed === 'landscape' ? 62 : 48;
    const maxBudgetForActs = Math.max(20, contentWidth - fixedColsWidth - minStudentWidth);
    let perActWidth =
      numActCols > 0 ? Math.min(17.5, maxBudgetForActs / numActCols) : 0;
    if (numActCols > 0 && perActWidth < 8.5) {
      // Ainda preserva pelo menos 38 mm para o nome do aluno sem estourar margem direita
      perActWidth = Math.max(7.2, (contentWidth - fixedColsWidth - 38) / numActCols);
    }

    const colStyles: Record<number, any> = {
      0: { cellWidth: 7.5, halign: 'center', textColor: SLATE_500 },
      1: { cellWidth: 'auto', fontStyle: 'normal' },
    };
    for (let i = 0; i < numActCols; i++) {
      colStyles[2 + i] = { cellWidth: perActWidth, halign: 'center' };
    }
    colStyles[2 + numActCols] = {
      cellWidth: 12,
      halign: 'center',
      fontStyle: 'bold',
    };
    colStyles[3 + numActCols] = {
      cellWidth: 13,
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
        fontSize: numActCols > 9 ? 6.6 : 7.3,
        cellPadding: { top: 1.7, right: 1.4, bottom: 1.7, left: 1.4 },
        textColor: SLATE_900,
        lineColor: SLATE_200,
        lineWidth: 0.18,
        valign: 'middle',
      },
      headStyles: {
        fillColor: [30, 41, 59],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: numActCols > 9 ? 6.3 : 7.0,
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
    ensureSpace(34);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(...SLATE_900);
    doc.text('3. OBSERVAÇÕES PEDAGÓGICAS, ADESÃO E AGRADECIMENTOS', marginX, y);
    y += 3.2;

    const obsFontSize = 8.4;
    const obsLineFactor = 1.42;
    const lineH = obsFontSize * 0.352778 * obsLineFactor; // ~4.21 mm exato

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(obsFontSize);
    const wrappedLines: string[] = doc.splitTextToSize(cleanObs, contentWidth - 8);

    let cursor = 0;
    while (cursor < wrappedLines.length) {
      let availableH = pageHeight - marginBottom - y - 4;
      if (availableH < lineH * 3 + 7) {
        doc.addPage();
        y = marginTop;
        availableH = pageHeight - marginBottom - y - 4;
      }

      const maxLinesHere = Math.max(1, Math.floor((availableH - 7) / lineH));
      const chunk = wrappedLines.slice(cursor, cursor + maxLinesHere);
      const boxH = chunk.length * lineH + 6.5;

      doc.setFillColor(...SLATE_50);
      doc.setDrawColor(...SLATE_200);
      doc.roundedRect(marginX, y, contentWidth, boxH, 1.8, 1.8, 'FD');

      doc.setTextColor(...SLATE_700);
      doc.text(chunk, marginX + 4, y + 5.2, { lineHeightFactor: obsLineFactor });

      y += boxH + 4;
      cursor += chunk.length;
    }
  }

  // ==========================================================================
  // 6. BLOCO DEDICADO PARA ASSINATURA ELETRÔNICA (GOV.BR / ITI)
  // ==========================================================================
  ensureSpace(54);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(...SLATE_900);
  doc.text('4. ENCERRAMENTO E ASSINATURA ELETRÔNICA (GOV.BR)', marginX, y);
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
  const sigBoxH = 34;

  // Quadro Docente (Assinatura Eletrônica GOV.BR)
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(...EMERALD_700);
  doc.setLineWidth(0.35);
  doc.roundedRect(marginX, y, sigBoxW, sigBoxH, 1.8, 1.8, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...EMERALD_700);
  drawFittedSingleLine(
    doc,
    'ESPAÇO RESERVADO - ASSINATURA ELETRÔNICA GOV.BR (ITI)',
    marginX + 3,
    y + 4.8,
    sigBoxW - 6,
    7.0,
    5.8
  );

  doc.setDrawColor(...SLATE_200);
  doc.setLineWidth(0.25);
  doc.line(marginX + 6, y + 22.5, marginX + sigBoxW - 6, y + 22.5);

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...SLATE_900);
  drawFittedSingleLine(
    doc,
    sanitizePdfText(options.teacherName || 'Professor(a) Responsável'),
    marginX + sigBoxW / 2,
    y + 26.6,
    sigBoxW - 8,
    8.0,
    6.6,
    'center'
  );

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...SLATE_500);
  const teacherMetaLine = sanitizePdfText(
    [
      options.subject ? `Docente de ${options.subject}` : 'Docente',
      options.matriculaFuncional ? `Mat. ${options.matriculaFuncional}` : '',
    ]
      .filter(Boolean)
      .join('  |  ')
  );
  drawFittedSingleLine(
    doc,
    teacherMetaLine,
    marginX + sigBoxW / 2,
    y + 30.8,
    sigBoxW - 8,
    7.2,
    6.0,
    'center'
  );

  // Quadro Orientação / Gestão Escolar
  const rightX = marginX + sigBoxW + sigGap;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(...SLATE_200);
  doc.setLineWidth(0.3);
  doc.roundedRect(rightX, y, sigBoxW, sigBoxH, 1.8, 1.8, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...SLATE_500);
  drawFittedSingleLine(
    doc,
    'RECEBIMENTO / CIÊNCIA DA ORIENTAÇÃO EDUCACIONAL',
    rightX + 3,
    y + 4.8,
    sigBoxW - 6,
    7.0,
    5.8
  );

  doc.setDrawColor(...SLATE_200);
  doc.line(rightX + 6, y + 22.5, rightX + sigBoxW - 6, y + 22.5);

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...SLATE_900);
  drawFittedSingleLine(
    doc,
    'Orientação Educacional / Supervisão Escolar',
    rightX + sigBoxW / 2,
    y + 26.6,
    sigBoxW - 8,
    8.0,
    6.6,
    'center'
  );

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...SLATE_500);
  drawFittedSingleLine(
    doc,
    sanitizePdfText(options.schoolName || 'Unidade Escolar'),
    rightX + sigBoxW / 2,
    y + 30.8,
    sigBoxW - 8,
    7.2,
    6.0,
    'center'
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
        `KronoMestre | Registro Geral para Orientação | Emitido em ${model.generatedAtDisplay} | Ref: ${verificationCode}`
      ),
      marginX,
      footY
    );
    doc.text(`Página ${p} de ${totalPages}`, pageWidth - marginX, footY, { align: 'right' });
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
