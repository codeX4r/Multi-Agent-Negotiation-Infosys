/**
 * PDF Export - Professional negotiation report generation
 * Uses jsPDF with autotable for tables
 */

import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { ExportOptions, ExportData } from './exportTypes';

/** Page margins */
function getLastAutoTableFinalY(doc: unknown, fallback: number): number {
  if (typeof doc === 'object' && doc !== null && 'lastAutoTable' in doc) {
    const table = (doc as { lastAutoTable?: { finalY?: number } }).lastAutoTable;
    if (typeof table?.finalY === 'number') {
      return table.finalY;
    }
  }
  return fallback;
}

const MARGIN = 15;
const PAGE_WIDTH = 210; // A4 in mm
const CONTENT_WIDTH = PAGE_WIDTH - 2 * MARGIN;

function replacePdfCurrencySymbols(value: unknown): unknown {
  if (typeof value === 'string') return value.replace(/₹/g, 'Rs. ');
  if (Array.isArray(value)) return value.map(replacePdfCurrencySymbols);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, nestedValue]) => [key, replacePdfCurrencySymbols(nestedValue)]),
    );
  }
  return value;
}

/** Color palette */
const COLORS = {
  primary: [11, 16, 32] as [number, number, number],      // #0b1020 (header & table headers)
  secondary: [59, 130, 246] as [number, number, number],  // #3b82f6
  accent: [14, 116, 144] as [number, number, number],     // #0e7490 (section subheaders on white)
  success: [103, 214, 163] as [number, number, number],   // #67d6a3
  warning: [244, 198, 106] as [number, number, number],   // #f4c66a
  danger: [240, 139, 145] as [number, number, number],    // #f08b91
  muted: [71, 85, 105] as [number, number, number],       // #475569 (labels on white)
  text: [15, 23, 42] as [number, number, number],         // #0f172a (body text on white)
  headerText: [238, 243, 255] as [number, number, number],// #eef3ff (light text on dark fills)
  headerMuted: [154, 169, 194] as [number, number, number],
  altRow: [241, 245, 249] as [number, number, number],    // #f1f5f9 (striped table rows)
  panel: [19, 27, 46] as [number, number, number],        // #131b2e
  line: [43, 56, 83] as [number, number, number],         // #2b3853
};

/**
 * Generate professional PDF report
 */
export function generatePdfExport(data: ExportData, options: ExportOptions): Blob {
  const pdfData = replacePdfCurrencySymbols(data) as ExportData;
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  // Set default font
  doc.setFont('helvetica');
  doc.setCharSpace(0);

  let y = MARGIN;

  // ============================================================
  // HEADER SECTION
  // ============================================================
  y = drawHeader(doc, pdfData, y);

  // ============================================================
  // NEGOTIATION OVERVIEW
  // ============================================================
  y = drawNegotiationOverview(doc, pdfData, y);

  // ============================================================
  // PARTICIPANTS
  // ============================================================
  y = drawParticipants(doc, pdfData, y);

  // ============================================================
  // FINAL OUTCOME
  // ============================================================
  y = drawFinalOutcome(doc, pdfData, y);

  // ============================================================
  // ANALYTICS (if available and option enabled)
  // ============================================================
  if (options.includeAnalytics && pdfData.analytics) {
    y = drawAnalytics(doc, pdfData, y);
  }

  // ============================================================
  // TOKEN USAGE (if available and option enabled)
  // ============================================================
  if (options.includeTokenUsage && pdfData.tokenUsage) {
    y = drawTokenUsage(doc, pdfData, y);
  }

  // ============================================================
  // TRANSCRIPT (if option enabled)
  // ============================================================
  if (options.includeTranscript && pdfData.transcript.length > 0) {
    y = drawTranscript(doc, pdfData, y);
  }

  // ============================================================
  // OFFERS (if option enabled)
  // ============================================================
  if (options.includeOffers && pdfData.offers.length > 0) {
    y = drawOffers(doc, pdfData, y);
  }

  // ============================================================
  // FOOTER / PAGE NUMBERS
  // ============================================================
  addPageNumbers(doc);

  // Return as blob
  return doc.output('blob');
}

/**
 * Download PDF file
 */
export function downloadPdfExport(
  data: ExportData,
  options: ExportOptions,
  filename?: string
): void {
  const blob = generatePdfExport(data, options);
  const defaultFilename = `negotiation-report-${new Date().toISOString().split('T')[0]}.pdf`;
  downloadBlob(blob, filename || defaultFilename);
}

/**
 * Helper to trigger browser download
 */
function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Draw report header
 */
function drawHeader(doc: jsPDF, data: ExportData, y: number): number {
  // Background bar
  doc.setFillColor(...COLORS.primary);
  doc.rect(0, 0, PAGE_WIDTH, 35, 'F');

  // Title
  doc.setTextColor(...COLORS.headerText);
  doc.setFontSize(22);
  doc.setFont('helvetica', 'bold');
  doc.text('Negotiation Arena', MARGIN, 14);

  // Subtitle
  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...COLORS.headerMuted);
  doc.text('Multi-Agent Negotiation Simulation Report', MARGIN, 20);

  // Mode badge
  const mode = data.metadata.mode === 'simulation' ? 'SIMULATION' : 'PRACTICE';
  const modeColor = data.metadata.mode === 'simulation' ? COLORS.secondary : COLORS.accent;
  doc.setFillColor(...modeColor);
  doc.setTextColor(0, 0, 0);
  doc.setFontSize(8);
  doc.setFont('helvetica', 'bold');
  const modeWidth = doc.getTextWidth(mode) + 6;
  doc.roundedRect(PAGE_WIDTH - MARGIN - modeWidth, 8, modeWidth, 10, 2, 2, 'F');
  doc.text(mode, PAGE_WIDTH - MARGIN - modeWidth + 3, 15);

  // Scenario name
  doc.setTextColor(...COLORS.headerText);
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text(data.scenario.name, PAGE_WIDTH - MARGIN - modeWidth, 25);

  // Export info
  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...COLORS.headerMuted);
  const exportTime = new Date(data.metadata.exportedAt).toLocaleString();
  doc.text(`Exported: ${exportTime}`, MARGIN, 30);

  // Line separator
  doc.setDrawColor(...COLORS.line);
  doc.setLineWidth(0.5);
  doc.line(MARGIN, 33, PAGE_WIDTH - MARGIN, 33);

  return 40;
}

/**
 * Draw negotiation overview section
 */
function drawNegotiationOverview(doc: jsPDF, data: ExportData, y: number): number {
  y = checkPageBreak(doc, y, 30);

  // Section title
  doc.setFontSize(13);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...COLORS.text);
  doc.text('Negotiation Overview', MARGIN, y);
  y += 8;

  // Outcome badge
  const outcome = data.outcome;
  const statusColors: Record<string, [number, number, number]> = {
    deal: COLORS.success,
    breakdown: COLORS.danger,
  };
  const statusColor = statusColors[outcome.status] || COLORS.muted;

  doc.setFillColor(...statusColor);
  doc.setTextColor(0, 0, 0);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  const statusText = outcome.label.toUpperCase();
  const statusWidth = doc.getTextWidth(statusText) + 8;
  doc.roundedRect(MARGIN, y, statusWidth, 7, 2, 2, 'F');
  doc.text(statusText, MARGIN + 4, y + 5);
  y += 12;

  // Overview grid - 2 columns
  const col1 = MARGIN;
  const col2 = MARGIN + CONTENT_WIDTH / 2 + 5;
  const rowHeight = 7;

  const overviewItems = [
    { label: 'Rounds Completed', value: `${outcome.roundsCompleted} / ${outcome.totalRounds}` },
    { label: 'Total Turns', value: String(outcome.turnsCompleted) },
    { label: 'Negotiation Mode', value: data.metadata.mode.charAt(0).toUpperCase() + data.metadata.mode.slice(1) },
    { label: 'Scenario', value: data.scenario.name },
    { label: 'Climate', value: data.scenario.climate.charAt(0).toUpperCase() + data.scenario.climate.slice(1) },
  ];

  for (let i = 0; i < overviewItems.length; i += 2) {
    y = checkPageBreak(doc, y, rowHeight);

    const item1 = overviewItems[i];
    const item2 = overviewItems[i + 1];

    // Label 1
    doc.setFontSize(8);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...COLORS.muted);
    doc.text(item1.label, col1, y);

    // Value 1
    doc.setFontSize(9);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...COLORS.text);
    doc.text(item1.value, col1, y + 4);

    if (item2) {
      // Label 2
      doc.setFontSize(8);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(...COLORS.muted);
      doc.text(item2.label, col2, y);

      // Value 2
      doc.setFontSize(9);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...COLORS.text);
      doc.text(item2.value, col2, y + 4);
    }

    y += rowHeight + 2;
  }

  const reasonLines = doc.splitTextToSize(outcome.reason || 'Not provided', CONTENT_WIDTH);
  y = checkPageBreak(doc, y, 10 + reasonLines.length * 4.5);
  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...COLORS.muted);
  doc.text('Outcome Reason', MARGIN, y);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...COLORS.text);
  doc.text(reasonLines, MARGIN, y + 4);
  y += 8 + reasonLines.length * 4.5;

  y += 4;
  return y;
}

/**
 * Draw participants section
 */
function drawParticipants(doc: jsPDF, data: ExportData, y: number): number {
  const transcriptDeadlocks = data.transcript
    .filter((entry) => entry.kind === 'deadlock')
    .map((entry) => ({ round: entry.round, message: entry.message }));
  const deadlockEvents = data.deadlockEvents?.length ? data.deadlockEvents : transcriptDeadlocks;
  const deadlockLines = deadlockEvents.flatMap((entry) =>
    doc.splitTextToSize(
      `Round ${entry.round}: ${entry.message || 'Negotiation reached a deadlock.'}`,
      CONTENT_WIDTH,
    ),
  );
  const deadlockNoticeHeight = deadlockLines.length ? 9 + deadlockLines.length * 4.5 : 0;
  y = checkPageBreak(doc, y, deadlockNoticeHeight + 20);

  if (deadlockLines.length) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(...COLORS.danger);
    doc.text('Deadlock Detected', MARGIN, y);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(...COLORS.text);
    doc.text(deadlockLines, MARGIN, y + 5);
    y += deadlockNoticeHeight;
  }

  // Section title
  doc.setFontSize(13);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...COLORS.text);
  doc.text('Participants', MARGIN, y);
  y += 8;

  // Table
  const tableData = data.agents.map((agent, idx) => [
    `${idx + 1}`,
    agent.name,
    agent.role,
    agent.personality.charAt(0).toUpperCase() + agent.personality.slice(1).replace('_', '-'),
    agent.skill.charAt(0).toUpperCase() + agent.skill.slice(1),
    agent.isHuman ? 'Yes' : 'No',
    agent.satisfaction !== null ? `${agent.satisfaction}%` : 'N/A',
  ]);

  // @ts-ignore - autotable types
  autoTable(doc, {
    startY: y,
    head: [['#', 'Name', 'Role', 'Personality', 'Skill', 'Human', 'Satisfaction']],
    body: tableData,
    theme: 'striped',
    styles: { font: 'helvetica' },
    headStyles: {
      fillColor: COLORS.primary,
      textColor: COLORS.headerText,
      fontStyle: 'bold',
      fontSize: 8,
    },
    bodyStyles: {
      fontSize: 8,
      textColor: COLORS.text,
    },
    alternateRowStyles: {
      fillColor: COLORS.altRow,
    },
    columnStyles: {
      0: { cellWidth: 10, halign: 'center' },
      1: { cellWidth: 25 },
      2: { cellWidth: 30 },
      3: { cellWidth: 28 },
      4: { cellWidth: 20, halign: 'center' },
      5: { cellWidth: 18, halign: 'center' },
      6: { cellWidth: 22, halign: 'center' },
    },
    margin: { left: MARGIN, right: MARGIN },
    tableWidth: CONTENT_WIDTH,
  });

  return getLastAutoTableFinalY(doc, y) + 6;
}

/**
 * Draw final outcome section
 */
function drawFinalOutcome(doc: jsPDF, data: ExportData, y: number): number {
  y = checkPageBreak(doc, y, 40);

  doc.setFontSize(13);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...COLORS.text);
  doc.text(data.outcome.status === 'deal' ? 'Final Agreement Terms' : 'Final Offer on Table', MARGIN, y);
  y += 8;

  if (!data.finalTerms) {
    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...COLORS.muted);
    doc.text('No agreement was reached. No final terms available.', MARGIN, y);
    return y + 10;
  }

  // Terms table
  const termsData = data.scenario.issues.map((issue) => {
    const value = data.finalTerms![issue.id];
    const formatted = formatIssueValue(issue, value);

    // Find best agent for this issue
    let bestAgent = '—';
    let bestScore = -1;
    for (const agent of data.agents) {
      const weight = agent.weights[issue.id] || 0;
      if (weight > 0 && value !== undefined) {
        const pref = agent.target[issue.id];
        const reserve = agent.walkAway[issue.id];
        const range = pref - reserve;
        if (range !== 0) {
          const score = Math.max(0, Math.min(1, (value - reserve) / range)) * weight;
          if (score > bestScore) {
            bestScore = score;
            bestAgent = agent.isHuman ? 'You' : agent.name;
          }
        }
      }
    }

    return [issue.label, formatted, bestAgent];
  });

  // @ts-ignore
  autoTable(doc, {
    startY: y,
    head: [['Issue', data.outcome.status === 'deal' ? 'Agreed Value' : 'Last Offer', 'Best For']],
    body: termsData,
    theme: 'striped',
    styles: { font: 'helvetica' },
    headStyles: {
      fillColor: data.outcome.status === 'deal' ? COLORS.success : COLORS.danger,
      textColor: data.outcome.status === 'deal' ? [0, 0, 0] : [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 9,
    },
    bodyStyles: {
      fontSize: 9,
      textColor: COLORS.text,
    },
    alternateRowStyles: {
      fillColor: COLORS.altRow,
    },
    columnStyles: {
      0: { cellWidth: 50 },
      1: { cellWidth: 60, halign: 'center' },
      2: { cellWidth: 50, halign: 'center' },
    },
    margin: { left: MARGIN, right: MARGIN },
    tableWidth: CONTENT_WIDTH,
  });

  return getLastAutoTableFinalY(doc, y) + 6;
}

/**
 * Draw analytics section
 */
function drawAnalytics(doc: jsPDF, data: ExportData, y: number): number {
  if (!data.analytics) return y;

  y = checkPageBreak(doc, y, 40);

  doc.setFontSize(13);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...COLORS.text);
  doc.text('Negotiation Analytics', MARGIN, y);
  y += 8;

  // ZOPA
  if (data.analytics.zopa) {
    const z = data.analytics.zopa;

    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...COLORS.accent);
    doc.text('Zone of Possible Agreement (ZOPA)', MARGIN, y);
    y += 6;

    const zopaItems = [
      { label: 'Deal Mathematically Possible', value: z.dealPossible ? 'Yes' : 'No' },
      { label: 'Average Overlap Ratio', value: `${(z.averageOverlapRatio * 100).toFixed(1)}%` },
    ];

    for (const item of zopaItems) {
      doc.setFontSize(8);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(...COLORS.muted);
      doc.text(item.label, MARGIN, y);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...COLORS.text);
      doc.text(item.value, MARGIN + 70, y);
      y += 5;
    }

    // ZOPA issues table
    const zopaIssueData = Object.entries(z.issues).map(([id, issue]) => [
      id,
      issue.hasZopa ? 'Yes' : 'No',
      issue.low !== null ? issue.low.toFixed(2) : 'N/A',
      issue.high !== null ? issue.high.toFixed(2) : 'N/A',
      `${(issue.overlapRatio * 100).toFixed(1)}%`,
    ]);

    // @ts-ignore
    autoTable(doc, {
      startY: y,
      head: [['Issue', 'ZOPA Exists', 'Low', 'High', 'Overlap']],
      body: zopaIssueData,
      theme: 'striped',
      styles: { font: 'helvetica' },
      headStyles: { fillColor: COLORS.secondary, textColor: [0, 0, 0], fontSize: 8 },
      bodyStyles: { fontSize: 8, textColor: COLORS.text },
      margin: { left: MARGIN, right: MARGIN },
      tableWidth: CONTENT_WIDTH,
    });

    y = getLastAutoTableFinalY(doc, y) + 8;
  }

  // Pareto
  if (data.analytics.pareto) {
    const p = data.analytics.pareto;

    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...COLORS.accent);
    doc.text('Pareto Efficiency', MARGIN, y);
    y += 6;

    const paretoItems = [
      { label: 'Pareto Optimal', value: p.isParetoOptimal ? 'Yes' : 'No' },
      { label: 'Efficiency Score', value: `${(p.efficiencyScore * 100).toFixed(1)}%` },
      { label: 'Agreement Joint Utility', value: p.agreementJointUtility.toFixed(3) },
      { label: 'Best Feasible Joint Utility', value: p.bestFeasibleJointUtility.toFixed(3) },
      { label: 'Value Left on Table', value: p.valueLeftOnTable.toFixed(3) },
    ];

    for (const item of paretoItems) {
      doc.setFontSize(8);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(...COLORS.muted);
      doc.text(item.label, MARGIN, y);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...COLORS.text);
      doc.text(item.value, MARGIN + 70, y);
      y += 5;
    }

    // Party utilities
    if (p.partyUtilities && Object.keys(p.partyUtilities).length > 0) {
      y += 2;
      doc.setFontSize(9);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...COLORS.text);
      doc.text('Party Utilities:', MARGIN, y);
      y += 5;

      for (const [agentId, utility] of Object.entries(p.partyUtilities)) {
        const agent = data.agents.find(a => a.id === agentId);
        const name = agent ? (agent.isHuman ? 'You' : agent.name) : agentId;
        doc.setFontSize(8);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(...COLORS.muted);
        doc.text(name, MARGIN + 10, y);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(...COLORS.text);
        doc.text(utility.toFixed(3), MARGIN + 70, y);
        y += 5;
      }
    }

    y += 4;
  }

  return y;
}

/**
 * Draw token usage section
 */
function drawTokenUsage(doc: jsPDF, data: ExportData, y: number): number {
  if (!data.tokenUsage) return y;

  y = checkPageBreak(doc, y, 25);

  doc.setFontSize(13);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...COLORS.text);
  doc.text('LLM Token Usage', MARGIN, y);
  y += 8;

  const t = data.tokenUsage;
  const items = [
    { label: 'Input Tokens', value: t.inputTokens.toLocaleString() },
    { label: 'Output Tokens', value: t.outputTokens.toLocaleString() },
    { label: 'Total Tokens', value: t.totalTokens.toLocaleString() },
  ];

  for (const item of items) {
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...COLORS.muted);
    doc.text(item.label, MARGIN, y);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...COLORS.text);
    doc.text(item.value, MARGIN + 50, y);
    y += 6;
  }

  return y + 4;
}

/**
 * Draw transcript section
 */
function drawTranscript(doc: jsPDF, data: ExportData, y: number): number {
  if (data.transcript.length === 0) return y;

  y = checkPageBreak(doc, y, 20);

  doc.setFontSize(13);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...COLORS.text);
  doc.text('Negotiation Transcript', MARGIN, y);
  y += 8;

  const columnWidths = [12, 12, 24, 16, 82, 14, 20];
  const cellContentWidths = columnWidths.map((width) => width - 2);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setCharSpace(0);

  const tableData = data.transcript.map((entry) => {
    const values = [
      `R${entry.round}`,
      `T${entry.turn}`,
      entry.speaker,
      entry.action?.toUpperCase() || entry.kind.toUpperCase(),
      entry.message,
      entry.offer ? 'Yes' : 'No',
      entry.utility !== null ? entry.utility.toFixed(2) : '—',
    ];
    return values.map((value, index) =>
      doc.splitTextToSize(String(value), cellContentWidths[index]).join('\n'),
    );
  });

  // @ts-ignore
  autoTable(doc, {
    startY: y,
    head: [['Round', 'Turn', 'Speaker', 'Action', 'Message', 'Offer?', 'Utility']],
    body: tableData,
    theme: 'striped',
    styles: {
      font: 'helvetica',
      fontStyle: 'normal',
      fontSize: 7,
      textColor: COLORS.text,
      lineWidth: 0,
      cellPadding: { top: 2, right: 1, bottom: 2, left: 1 },
      overflow: 'linebreak',
      valign: 'top',
    },
    headStyles: {
      fillColor: COLORS.primary,
      textColor: COLORS.headerText,
      font: 'helvetica',
      fontStyle: 'normal',
      fontSize: 7,
      halign: 'left',
      valign: 'middle',
    },
    bodyStyles: {
      font: 'helvetica',
      fontStyle: 'normal',
      fontSize: 7,
      textColor: COLORS.text,
      overflow: 'linebreak',
      valign: 'top',
    },
    alternateRowStyles: { fillColor: COLORS.altRow },
    columnStyles: {
      0: { cellWidth: columnWidths[0], halign: 'center' },
      1: { cellWidth: columnWidths[1], halign: 'center' },
      2: { cellWidth: columnWidths[2], halign: 'left' },
      3: { cellWidth: columnWidths[3], halign: 'center' },
      4: { cellWidth: columnWidths[4], halign: 'left' },
      5: { cellWidth: columnWidths[5], halign: 'center' },
      6: { cellWidth: columnWidths[6], halign: 'center' },
    },
    rowPageBreak: 'auto',
    margin: { left: MARGIN, right: MARGIN },
    tableWidth: CONTENT_WIDTH,
    didDrawPage: (pageInfo: { settings: { margin: { top: number } } }) => {
      // Add header on each page
      doc.setFontSize(8);
      doc.setTextColor(...COLORS.muted);
      doc.text('Negotiation Transcript (continued)', MARGIN, pageInfo.settings.margin.top - 3);
    },
  });

  return getLastAutoTableFinalY(doc, y) + 4;
}

/**
 * Draw offers section
 */
function drawOffers(doc: jsPDF, data: ExportData, y: number): number {
  if (data.offers.length === 0) return y;

  y = checkPageBreak(doc, y, 20);

  doc.setFontSize(13);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...COLORS.text);
  doc.text('All Offers & Counteroffers', MARGIN, y);
  y += 8;

  // Group offers by round
  const offersByRound = new Map<number, typeof data.offers>();
  for (const offer of data.offers) {
    if (!offersByRound.has(offer.round)) {
      offersByRound.set(offer.round, []);
    }
    offersByRound.get(offer.round)!.push(offer);
  }

  for (const [round, offers] of offersByRound.entries()) {
    y = checkPageBreak(doc, y, 5 + offers.length * 8);

    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...COLORS.accent);
    doc.text(`Round ${round}`, MARGIN, y);
    y += 6;

    for (const offer of offers) {
      y = checkPageBreak(doc, y, 8);
      const agent = data.agents.find(a => a.id === offer.by);
      const agentName = agent ? (agent.isHuman ? 'You' : agent.name) : offer.by;

      doc.setFontSize(8);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(...COLORS.text);
      doc.text(`${agentName} (T${offer.turn}):`, MARGIN + 5, y);

      const termsStr = Object.entries(offer.terms)
        .map(([k, v]) => `${k}: ${v}`)
        .join(', ');
      doc.setFontSize(7);
      doc.setTextColor(...COLORS.muted);
      doc.text(termsStr, MARGIN + 10, y + 4);
      y += 7;
    }
    y += 3;
  }

  return y;
}

/**
 * Add page numbers to all pages
 */
function addPageNumbers(doc: jsPDF): void {
  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(7);
    doc.setTextColor(...COLORS.muted);
    doc.setFont('helvetica', 'normal');
    doc.text(
      `Page ${i} of ${pageCount} | Negotiation Arena Report`,
      PAGE_WIDTH / 2,
      290,
      { align: 'center' }
    );
  }
}

/**
 * Check if we need a page break
 */
function checkPageBreak(doc: jsPDF, y: number, neededSpace: number): number {
  if (y + neededSpace > 280) {
    doc.addPage();
    return MARGIN;
  }
  return y;
}

/**
 * Format issue value for display
 */
function formatIssueValue(issue: ExportData['scenario']['issues'][0], value: number | undefined): string {
  if (value === undefined || value === null) return 'N/A';

  const formatters: Record<string, (v: number) => string> = {
    inr: (v) => 'Rs. ' + Math.round(v).toLocaleString('en-IN'),
    days: (v) => Math.round(v) + ' days',
    net: (v) => 'Net-' + Math.round(v),
    months: (v) => Math.round(v) + ' mo',
    lpa: (v) => 'Rs. ' + (+v).toFixed(1) + ' LPA',
    lakh: (v) => 'Rs. ' + (+v).toFixed(2).replace(/\.00$/, '') + ' L',
    weeks: (v) => Math.round(v) + ' wks',
    dpw: (v) => Math.round(v) + ' d/wk',
    share: (v) => 'Rs. ' + Math.round(v) + ' L',
    num: (v) => (Math.round(v * 100) / 100) + '',
  };

  const f = formatters[issue.kind] || formatters.num;
  return f(value) + (issue.kind === 'num' && issue.unit ? ' ' + issue.unit : '');
}