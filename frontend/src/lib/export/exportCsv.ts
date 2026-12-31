/**
 * CSV Export - Transcript and data export for spreadsheet applications
 */

import type { ExportData, ExportTranscriptEntry, ExportOffer, ExportAgent } from './exportTypes';

/**
 * CSV escaping - handles commas, quotes, newlines
 * Also prepends ' to prevent formula injection
 */
function escapeCsvField(field: string): string {
  if (field === null || field === undefined) {
    return '';
  }

  let str = String(field);

  // Prevent formula injection - prepend ' if starts with =, +, -, @
  // Do this BEFORE quote escaping and wrapping
  if (/^[@=+\-]/.test(str)) {
    str = `'${str}`;
  }

  // Escape quotes by doubling them
  const escaped = str.replace(/"/g, '""');

  // Check if field contains special characters requiring quotes
  const needsQuotes = escaped.includes(',') || escaped.includes('"') || escaped.includes('\n') || escaped.includes('\r');

  if (needsQuotes) {
    return `"${escaped}"`;
  }

  return escaped;
}

/**
 * Generate CSV from transcript entries
 */
export function generateCsvTranscript(
  data: ExportData,
  options: { includeHeader?: boolean } = {}
): string {
  const { includeHeader = true } = options;

  // Headers for transcript CSV
  const headers = [
    'Round',
    'Turn',
    'Speaker',
    'Speaker ID',
    'Role',
    'Event',
    'Action',
    'Message',
    'Offer Details',
    'Utility',
    'Tone',
    'Is Human',
  ];

  const rows: string[][] = [];

  if (includeHeader) {
    rows.push(headers);
  }

  for (const entry of data.transcript) {
    // Format offer details
    let offerDetails = '';
    if (entry.offer) {
      offerDetails = Object.entries(entry.offer)
        .map(([key, value]) => `${key}: ${value}`)
        .join('; ');
    }

    rows.push([
      escapeCsvField(String(entry.round)),
      escapeCsvField(String(entry.turn)),
      escapeCsvField(entry.speaker),
      escapeCsvField(entry.speakerId),
      escapeCsvField(entry.role),
      escapeCsvField(entry.kind),
      escapeCsvField(entry.action || ''),
      escapeCsvField(entry.message),
      escapeCsvField(offerDetails),
      escapeCsvField(entry.utility !== null ? String(entry.utility) : ''),
      escapeCsvField(entry.tone || ''),
      escapeCsvField(entry.isHuman ? 'Yes' : 'No'),
    ]);
  }

  rows.push([
    escapeCsvField(String(data.outcome.roundsCompleted)),
    escapeCsvField(String(data.outcome.turnsCompleted + 1)),
    escapeCsvField('Final outcome'),
    escapeCsvField(''),
    escapeCsvField('System'),
    escapeCsvField(data.outcome.status),
    escapeCsvField(data.outcome.label),
    escapeCsvField(data.outcome.reason),
    escapeCsvField(''),
    escapeCsvField(''),
    escapeCsvField(''),
    escapeCsvField('No'),
  ]);

  return rows.map(row => row.join(',')).join('\n');
}

/**
 * Generate CSV from all offers
 */
export function generateCsvOffers(data: ExportData): string {
  const headers = [
    'Round',
    'Turn',
    'Agent',
    'Issue',
    'Value',
  ];

  const rows: string[][] = [headers];

  for (const offer of data.offers) {
    for (const [issueId, value] of Object.entries(offer.terms)) {
      rows.push([
        escapeCsvField(String(offer.round)),
        escapeCsvField(String(offer.turn)),
        escapeCsvField(offer.by),
        escapeCsvField(issueId),
        escapeCsvField(String(value)),
      ]);
    }
  }

  return rows.map(row => row.join(',')).join('\n');
}

/**
 * Generate CSV from agent satisfaction
 */
export function generateCsvAgentSummary(data: ExportData): string {
  const headers = [
    'Agent',
    'Role',
    'Personality',
    'Skill',
    'Is Human',
    'Satisfaction (%)',
    'BATNA Utility',
    'Offers Made',
    'Concession Points',
    'First Giver Turn',
  ];

  const rows: string[][] = [headers];

  for (const agent of data.agents) {
    rows.push([
      escapeCsvField(agent.name),
      escapeCsvField(agent.role),
      escapeCsvField(agent.personality),
      escapeCsvField(agent.skill),
      escapeCsvField(agent.isHuman ? 'Yes' : 'No'),
      escapeCsvField(agent.satisfaction !== null ? String(agent.satisfaction) : 'N/A'),
      escapeCsvField(String(agent.batna)),
      escapeCsvField(String(agent.offersMade || 0)),
      escapeCsvField(String(agent.concessionPoints || 0)),
      escapeCsvField(agent.firstGiverTurn !== null ? String(agent.firstGiverTurn) : 'N/A'),
    ]);
  }

  return rows.map(row => row.join(',')).join('\n');
}

/**
 * Generate comprehensive CSV with multiple sheets (as separate files)
 * Returns object with filenames and CSV content
 */
export function generateCsvExports(data: ExportData): Record<string, string> {
  return {
    'transcript.csv': generateCsvTranscript(data),
    'offers.csv': generateCsvOffers(data),
    'agent-summary.csv': generateCsvAgentSummary(data),
  };
}

/**
 * Download CSV file(s)
 */
export function downloadCsvExport(data: ExportData, baseFilename?: string): void {
  const exports = generateCsvExports(data);
  const dateStr = new Date().toISOString().split('T')[0];
  const base = baseFilename || `negotiation-${dateStr}`;

  for (const [suffix, content] of Object.entries(exports)) {
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
    const filename = `${base}-${suffix}`;
    downloadBlob(blob, filename);
  }
}

/**
 * Download single CSV (e.g., just transcript)
 */
export function downloadSingleCsv(
  csvContent: string,
  filename: string
): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  downloadBlob(blob, filename);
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