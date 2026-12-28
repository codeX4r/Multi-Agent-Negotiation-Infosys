/**
 * Saved Session Export & Formatting Adapter
 * Normalizes MongoDB-persisted Simulation and Practice sessions for UI display and export.
 */

import { fmtVal, getScenario } from '@/engine/scenarios';
import { SEAT_COLORS, type Issue } from '@/engine/types';
import { normalizeFinalOutcomeReason } from '@/lib/backendResultPresentation';
import type { StoredNegotiationSession } from '@/features/sessions/session-api';
import { downloadCsvExport } from './exportCsv';
import { downloadJsonExport } from './exportJson';
import { downloadPdfExport } from './exportPdf';
import type {
  ExportAgent,
  ExportAnalytics,
  ExportConstraint,
  ExportData,
  ExportFormat,
  ExportIssue,
  ExportOffer,
  ExportOptions,
  ExportOutcome,
  ExportParetoReport,
  ExportScenario,
  ExportTerms,
  ExportTranscriptEntry,
  ExportZopaReport,
} from './exportTypes';

const TERM_KEY_ALIASES: Record<string, string> = {
  delivery_days: 'delivery',
  warranty_months: 'warranty',
  payment_days: 'payment',
};

const VALID_ACTIONS = new Set(['open', 'counter', 'accept', 'reject', 'message', 'walk']);
const VALID_TONES = new Set(['warm', 'firm', 'wary', 'pushy', 'neutral']);
const VALID_PERSONALITIES = new Set(['aggressive', 'collaborative', 'risk_averse']);
const VALID_SKILLS = new Set(['novice', 'skilled', 'expert']);
const VALID_CLIMATES = new Set(['stable', 'volatile', 'crisis']);

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function getScenarioDef(scenarioId: string) {
  try {
    return getScenario(scenarioId as Parameters<typeof getScenario>[0]) ?? null;
  } catch {
    return null;
  }
}

export function normalizeSavedTermKey(key: string): string {
  return TERM_KEY_ALIASES[key] ?? key;
}

export function normalizeSavedTerms(terms: Record<string, unknown> | null | undefined): ExportTerms | null {
  if (!isRecord(terms)) return null;
  const out: ExportTerms = {};
  for (const [rawKey, rawVal] of Object.entries(terms)) {
    const num = toFiniteNumber(rawVal);
    if (num !== null) {
      out[normalizeSavedTermKey(rawKey)] = num;
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

export function getSavedScenarioTitle(scenarioId: string): string {
  const def = getScenarioDef(scenarioId);
  if (def?.name) return def.name;
  const clean = scenarioId.replace(/_/g, ' ').trim();
  return clean ? `${clean.charAt(0).toUpperCase()}${clean.slice(1)} negotiation` : 'Negotiation';
}

export function getSavedOutcomeLabel(outcome: string): string {
  return outcome === 'deal' ? 'Agreement' : 'Breakdown';
}

export function formatSavedTermLabel(scenarioId: string, rawKey: string): string {
  const key = normalizeSavedTermKey(rawKey);
  const def = getScenarioDef(scenarioId);
  const issue = def?.issues?.find((item: Issue) => item.id === key);
  if (issue?.label) return issue.label;
  const clean = key.replace(/_/g, ' ').trim();
  return clean ? `${clean.charAt(0).toUpperCase()}${clean.slice(1)}` : rawKey;
}

export function formatSavedTermValue(scenarioId: string, rawKey: string, rawValue: unknown): string {
  const num = toFiniteNumber(rawValue);
  if (num === null) return String(rawValue ?? '');
  const key = normalizeSavedTermKey(rawKey);
  const def = getScenarioDef(scenarioId);
  const issue = def?.issues?.find((item: Issue) => item.id === key);
  if (issue) return fmtVal(issue, num);
  return Number.isInteger(num) ? String(num) : String(Math.round(num * 100) / 100);
}

export function formatSavedTermsInline(
  scenarioId: string,
  terms: Record<string, unknown> | null | undefined,
): string {
  if (!isRecord(terms)) return '';
  return Object.entries(terms)
    .filter(([, value]) => value !== null && value !== undefined)
    .map(([key, value]) => `${formatSavedTermLabel(scenarioId, key)}: ${formatSavedTermValue(scenarioId, key, value)}`)
    .join(' · ');
}

function normalizeAction(raw: unknown): ExportTranscriptEntry['action'] {
  if (typeof raw === 'string' && VALID_ACTIONS.has(raw)) {
    return raw as ExportTranscriptEntry['action'];
  }
  return null;
}

function normalizeTone(raw: unknown): ExportTranscriptEntry['tone'] {
  if (typeof raw === 'string' && VALID_TONES.has(raw)) {
    return raw as ExportTranscriptEntry['tone'];
  }
  return null;
}

function normalizeZopa(raw: unknown): ExportZopaReport | null {
  if (!isRecord(raw)) return null;
  const rawIssues = isRecord(raw.issues) ? raw.issues : {};
  const issues: ExportZopaReport['issues'] = {};
  for (const [key, entry] of Object.entries(rawIssues)) {
    if (!isRecord(entry)) continue;
    issues[normalizeSavedTermKey(key)] = {
      hasZopa: Boolean(entry.hasZopa ?? entry.has_zopa),
      low: toFiniteNumber(entry.low),
      high: toFiniteNumber(entry.high),
      width: toFiniteNumber(entry.width) ?? 0,
      overlapRatio: toFiniteNumber(entry.overlapRatio ?? entry.overlap_ratio) ?? 0,
    };
  }
  return {
    dealPossible: Boolean(raw.dealPossible ?? raw.deal_possible),
    averageOverlapRatio: toFiniteNumber(raw.averageOverlapRatio ?? raw.average_overlap_ratio) ?? 0,
    issues,
  };
}

function normalizePareto(raw: unknown): ExportParetoReport | null {
  if (!isRecord(raw)) return null;
  const rawPartyUtils = isRecord(raw.partyUtilities ?? raw.party_utilities)
    ? ((raw.partyUtilities ?? raw.party_utilities) as Record<string, unknown>)
    : {};
  const partyUtilities: Record<string, number> = {};
  for (const [party, val] of Object.entries(rawPartyUtils)) {
    const num = toFiniteNumber(val);
    if (num !== null) partyUtilities[party] = num;
  }
  return {
    isParetoOptimal: Boolean(raw.isParetoOptimal ?? raw.is_pareto_optimal),
    efficiencyScore: toFiniteNumber(raw.efficiencyScore ?? raw.efficiency_score) ?? 0,
    agreementJointUtility: toFiniteNumber(raw.agreementJointUtility ?? raw.agreement_joint_utility) ?? 0,
    bestFeasibleJointUtility: toFiniteNumber(raw.bestFeasibleJointUtility ?? raw.best_feasible_joint_utility) ?? 0,
    valueLeftOnTable: toFiniteNumber(raw.valueLeftOnTable ?? raw.value_left_on_table) ?? 0,
    partyUtilities,
  };
}

function normalizeAnalytics(raw: unknown): ExportAnalytics | null {
  if (!isRecord(raw)) return null;
  const zopa = normalizeZopa(raw.zopa);
  const pareto = normalizePareto(raw.pareto);
  if (!zopa && !pareto) return null;
  return { zopa, pareto };
}

export function buildSavedSessionExportData(session: StoredNegotiationSession): ExportData {
  const def = getScenarioDef(session.scenario);
  const issues: ExportIssue[] = (def?.issues ?? []).map((issue: Issue) => ({
    id: issue.id,
    label: issue.label,
    kind: issue.kind,
    min: issue.min,
    max: issue.max,
    step: issue.step,
    unit: issue.unit,
    derived: (issue as Issue & { derived?: boolean }).derived,
  }));

  const rawClimate = (def as { climate?: string } | null)?.climate;
  const climate: ExportScenario['climate'] =
    rawClimate && VALID_CLIMATES.has(rawClimate)
      ? (rawClimate as ExportScenario['climate'])
      : 'stable';

  const rawConstraint = (def as { constraint?: ExportConstraint | null } | null)?.constraint ?? null;
  const scenario: ExportScenario = {
    id: def?.id ?? session.scenario,
    name: getSavedScenarioTitle(session.scenario),
    description: (def as { blurb?: string } | null)?.blurb ?? '',
    issues,
    constraint: rawConstraint,
    climate,
    backdrop: (def as { backdrop?: string } | null)?.backdrop ?? '',
  };

  const partyById = new Map((session.parties ?? []).map((party) => [party.id, party]));
  const partyByRole = new Map((session.parties ?? []).map((party) => [party.role, party]));

  const offers: ExportOffer[] = [];
  const transcript: ExportTranscriptEntry[] = (session.transcript ?? []).map((entry, idx) => {
    const turn = idx + 1;
    const round = toFiniteNumber(entry.round) ?? 0;
    const speakerId = String(entry.speaker_id ?? entry.by ?? '');
    const speaker = String(entry.speaker ?? entry.name ?? (speakerId || 'Participant'));
    const party = partyById.get(speakerId) ?? partyByRole.get(speaker);
    const role = party?.role ?? (speakerId === 'orchestrator' ? 'Orchestrator' : speaker);
    const offer = normalizeSavedTerms(entry.offer as Record<string, unknown> | null | undefined);
    if (offer) {
      offers.push({
        turn,
        round,
        by: party?.id ?? (speakerId || speaker),
        terms: offer,
      });
    }
    const rawRationale = typeof entry.reasoning === 'string' && entry.reasoning.trim()
      ? entry.reasoning.trim()
      : typeof entry.rationale === 'string' && entry.rationale.trim()
        ? entry.rationale.trim()
        : null;
    const rawMessage = typeof entry.message === 'string'
      ? entry.message
      : typeof entry.text === 'string'
        ? entry.text
        : '';

    return {
      turn,
      round,
      speaker,
      speakerId,
      role,
      message: rawMessage,
      kind: typeof entry.kind === 'string' ? entry.kind : 'message',
      action: normalizeAction(entry.decision ?? entry.action),
      offer,
      rationale: rawRationale,
      utility: toFiniteNumber(entry.utility),
      tone: normalizeTone(entry.tone),
      isHuman: Boolean(entry.is_human ?? entry.isHuman),
    };
  });

  const offersByParty = new Map<string, number>();
  for (const offer of offers) {
    offersByParty.set(offer.by, (offersByParty.get(offer.by) ?? 0) + 1);
  }

  const agents: ExportAgent[] = (session.parties ?? []).map((party, idx) => {
    const personality = VALID_PERSONALITIES.has(party.personality)
      ? (party.personality as ExportAgent['personality'])
      : 'collaborative';
    const skill = VALID_SKILLS.has(party.skill)
      ? (party.skill as ExportAgent['skill'])
      : 'skilled';
    const satisfaction =
      toFiniteNumber(session.satisfaction?.[party.role]) ??
      toFiniteNumber(session.satisfaction?.[party.id]);

    return {
      id: party.id,
      name: party.role,
      role: party.role,
      personality,
      skill,
      color: SEAT_COLORS[idx % SEAT_COLORS.length],
      isHuman: Boolean((party as Record<string, unknown>).is_human),
      target: {},
      walkAway: {},
      weights: {},
      satisfaction,
      batna: 0,
      offersMade: offersByParty.get(party.id) ?? 0,
      concessionPoints: 0,
      firstGiverTurn: null,
    };
  });

  const status: ExportOutcome['status'] = session.outcome === 'deal' ? 'deal' : 'breakdown';

  const inputTokens = toFiniteNumber(session.total_input_tokens);
  const outputTokens = toFiniteNumber(session.total_output_tokens);
  const tokenUsage =
    inputTokens !== null || outputTokens !== null
      ? {
          inputTokens: inputTokens ?? 0,
          outputTokens: outputTokens ?? 0,
          totalTokens: (inputTokens ?? 0) + (outputTokens ?? 0),
        }
      : null;

  const configMode = isRecord(session.config) && session.config.mode === 'practice'
    ? 'practice'
    : 'simulation';

  return {
    metadata: {
      sessionId: session.id,
      exportedAt: new Date().toISOString(),
      mode: configMode,
      durationSeconds: null,
      version: '1.0.0',
    },
    scenario,
    agents,
    outcome: {
      status,
      label: status === 'deal' ? 'Agreement' : 'Breakdown',
      reason: normalizeFinalOutcomeReason(session.outcome, session.outcome_reason || ''),
      roundsCompleted: session.rounds,
      totalRounds: session.max_rounds || session.rounds,
      turnsCompleted: transcript.length,
    },
    finalTerms: normalizeSavedTerms(session.final_terms),
    transcript,
    offers,
    analytics: normalizeAnalytics(session.analytics),
    tokenUsage,
  };
}

export function getSavedSessionFilenameBase(session: StoredNegotiationSession): string {
  const datePart = (() => {
    const parsed = new Date(session.created_at);
    return Number.isNaN(parsed.getTime())
      ? new Date().toISOString().split('T')[0]
      : parsed.toISOString().split('T')[0];
  })();
  const scenarioSlug = session.scenario.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const outcomeSlug = session.outcome === 'deal' ? 'agreement' : 'breakdown';
  const shortId = session.id.slice(-8).replace(/[^a-z0-9]/gi, '') || 'session';
  return `${scenarioSlug}-${outcomeSlug}-${datePart}-${shortId}`;
}

export function downloadSavedSessionExport(
  session: StoredNegotiationSession,
  format: ExportFormat,
): void {
  const exportData = buildSavedSessionExportData(session);
  const baseFilename = getSavedSessionFilenameBase(session);
  const options: ExportOptions = {
    format,
    includeTranscript: true,
    includeOffers: true,
    includeAnalytics: true,
    includeTokenUsage: true,
    filename: baseFilename,
  };

  if (format === 'pdf') {
    downloadPdfExport(exportData, options, `${baseFilename}.pdf`);
  } else if (format === 'json') {
    downloadJsonExport(exportData, options, `${baseFilename}.json`);
  } else {
    downloadCsvExport(exportData, baseFilename);
  }
}
