import { getScenario } from '@/engine/scenarios';
import type { Scenario, TranscriptEntry } from '@/engine/types';
import type { StoredNegotiationSession } from '@/features/sessions/session-api';

export interface ReplayPerspective {
  value: string;
  label: string;
}

export interface ConcessionChange {
  turn: number;
  round: number;
  speaker: string;
  kind: 'opening' | 'counter';
  changes: Array<{ issueId: string; from?: number; to: number }>;
}

export interface ReplayRoundMarker {
  round: number;
  turn: number;
}

export function normalizeReplayScenarioId(id: string): string {
  if (id === 'vendor_pricing') return 'vendor';
  if (id === 'job_offer') return 'job';
  if (id === 'project_budget') return 'budget';
  return id;
}

export function clampReplayTurn(turn: number, maxTurn: number): number {
  return Math.max(0, Math.min(maxTurn, Math.trunc(turn)));
}

export function getReplayEntriesAtTurn(
  entries: TranscriptEntry[],
  turn: number,
): TranscriptEntry[] {
  return entries.filter((entry) => entry.turn <= turn);
}

export function getReplayRoundAtTurn(
  entries: TranscriptEntry[],
  turn: number,
  initialRound = 1,
): number {
  for (let index = entries.length - 1; index >= 0; index--) {
    if (entries[index].turn <= turn) return entries[index].round;
  }
  return initialRound;
}

export function getReplayRoundMarkers(entries: TranscriptEntry[]): ReplayRoundMarker[] {
  const firstTurnsByRound = new Map<number, { first: number; participant?: number }>();
  for (const entry of entries) {
    const marker = firstTurnsByRound.get(entry.round) ?? { first: entry.turn };
    if (entry.by !== 'orchestrator' && marker.participant === undefined) {
      marker.participant = entry.turn;
    }
    firstTurnsByRound.set(entry.round, marker);
  }
  return [...firstTurnsByRound].map(([round, turns]) => ({
    round,
    turn: turns.participant ?? turns.first,
  }));
}

export function getPerspectiveEntry(
  entries: TranscriptEntry[],
  perspective: string,
  turn: number,
): TranscriptEntry | null {
  const isMatch = (entry: TranscriptEntry) =>
    perspective === 'you'
      ? entry.human === true || entry.name === 'You' || entry.by === 'you'
      : entry.by === perspective;
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index];
    if (entry.turn <= turn && isMatch(entry)) return entry;
  }
  return null;
}

export function getConcessionChanges(
  entries: TranscriptEntry[],
  scenario: Scenario,
  turn: number,
): ConcessionChange[] {
  const changes: ConcessionChange[] = [];
  let previous: Record<string, number> | null = null;

  for (const entry of entries) {
    if (entry.turn > turn || !entry.x) continue;

    const changedTerms = scenario.issues.flatMap((issue) => {
      const nextValue = entry.x?.[issue.id];
      if (typeof nextValue !== 'number' || !Number.isFinite(nextValue)) return [];
      const previousValue = previous?.[issue.id];
      return previousValue === nextValue
        ? []
        : [{ issueId: issue.id, ...(previousValue === undefined ? {} : { from: previousValue }), to: nextValue }];
    });

    if (changedTerms.length > 0) {
      changes.push({
        turn: entry.turn,
        round: entry.round,
        speaker: entry.name,
        kind: previous ? 'counter' : 'opening',
        changes: changedTerms,
      });
    }
    previous = { ...entry.x };
  }

  return changes;
}

export function buildSavedReplay(
  saved: StoredNegotiationSession,
): { scenario: Scenario; entries: TranscriptEntry[]; perspectives: ReplayPerspective[] } {
  const scenario = getScenario(normalizeReplayScenarioId(saved.scenario));
  const parties = saved.parties ?? [];
  let inferredTurn = 0;
  let lastRound = 1;

  const entries = (saved.transcript ?? []).map((record): TranscriptEntry => {
    const by = firstString(record.speaker_id, record.agent_id) ?? 'unknown';
    const name = firstString(record.speaker, record.name) ?? by;
    const round = finiteNumber(record.round) ?? lastRound;
    lastRound = round;
    const isParticipant = parties.some((party) => party.id === by);
    const explicitTurn = finiteNumber(record.turn);
    const turn = explicitTurn ?? (isParticipant ? ++inferredTurn : inferredTurn);
    inferredTurn = Math.max(inferredTurn, turn);
    const decision = firstString(record.decision, record.action);
    const offer = normalizeSavedOffer(record.offer, scenario);
    const kind = normalizeSavedKind(record.kind, by, decision, offer, record.message);

    return {
      turn,
      round,
      by,
      name,
      kind,
      ...(isTranscriptDecision(decision) ? { decision } : {}),
      text: firstString(record.message, record.text) ?? '',
      ...(offer ? { x: offer } : {}),
      ...(firstString(record.reasoning, record.rationale)
        ? { rationale: firstString(record.reasoning, record.rationale) }
        : {}),
      human: name === 'You',
    };
  });

  const nameById = new Map(entries.map((entry) => [entry.by, entry.name]));
  const perspectives: ReplayPerspective[] = parties.map((party) => {
    const label = nameById.get(party.id) ?? party.role;
    return {
      value: label === 'You' ? 'you' : party.id,
      label,
    };
  });

  return {
    scenario,
    entries,
    perspectives: perspectives.filter((option, index, all) =>
      all.findIndex((candidate) => candidate.value === option.value) === index,
    ),
  };
}

function normalizeSavedOffer(
  value: unknown,
  scenario: Scenario,
): Record<string, number> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const savedTerms = value as Record<string, unknown>;
  const aliases: Record<string, string[]> = {
    delivery: ['delivery_days'],
    warranty: ['warranty_months'],
    payment: ['payment_days'],
    salary: ['salary_lpa'],
    bonus: ['bonus_lakh'],
    start: ['start_weeks'],
    remote: ['remote_days'],
    eng: ['engineering'],
    mkt: ['marketing'],
    ops: ['operations'],
    timeline: ['timeline_weeks'],
  };
  const offer: Record<string, number> = {};

  for (const issue of scenario.issues) {
    const keys = [issue.id, ...(aliases[issue.id] ?? [])];
    const rawValue = keys.map((key) => savedTerms[key]).find(
      (candidate) => typeof candidate === 'number' && Number.isFinite(candidate),
    );
    if (typeof rawValue === 'number') offer[issue.id] = rawValue;
  }

  return Object.keys(offer).length > 0 ? offer : undefined;
}

function normalizeSavedKind(
  kind: unknown,
  by: string,
  decision: string | undefined,
  offer: Record<string, number> | undefined,
  message: unknown,
): TranscriptEntry['kind'] {
  const allowed: TranscriptEntry['kind'][] = [
    'offer', 'accept', 'message', 'system', 'turn_assignment', 'event', 'deal',
    'breakdown', 'mediator', 'mediator_analysis', 'mediator_recommendation',
    'deadlock', 'walk', 'round',
  ];
  if (typeof kind === 'string' && allowed.includes(kind as TranscriptEntry['kind'])) {
    return kind as TranscriptEntry['kind'];
  }
  if (decision === 'accept') return 'accept';
  if (decision === 'walk') return 'walk';
  if (by === 'orchestrator') {
    const text = typeof message === 'string' ? message.toLowerCase() : '';
    if (text.includes('recommendation')) return 'mediator_recommendation';
    if (text.includes('analysis')) return 'mediator_analysis';
    if (text.includes('deadlock')) return 'deadlock';
    if (text.includes('mediator')) return 'mediator';
    return 'system';
  }
  return offer ? 'offer' : 'message';
}

function isTranscriptDecision(
  value: string | undefined,
): value is NonNullable<TranscriptEntry['decision']> {
  return value === 'open' || value === 'counter' || value === 'accept' ||
    value === 'reject' || value === 'message' || value === 'walk';
}

function firstString(...values: unknown[]): string | undefined {
  return values.find((value): value is string =>
    typeof value === 'string' && value.trim().length > 0,
  );
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}
