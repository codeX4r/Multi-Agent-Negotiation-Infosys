/**
 * Adapter connecting Frontend Practice (Human vs AI) mode to FastAPI /api/v1/negotiate/step.
 */

import type {
  Agent,
  EngineConfig,
  Offer,
  SimulationState,
  ToneResult,
  TranscriptEntry,
} from '@/engine/types';
import {
  buildBackendScenarioConfig,
  mapUIScenarioToBackend,
  type BackendArenaUpdate,
  type BackendScenarioConfig,
} from '@/lib/backendAdapter';
import { clamp, r2 } from '@/engine/types';

export type BackendAnalytics = NonNullable<BackendArenaUpdate['analytics']>;

export interface HumanStepActionPayload {
  type: 'offer' | 'accept' | 'message' | 'walk';
  terms?: Record<string, number>;
  text?: string;
}

export interface BackendHumanStepResponse {
  status: 'running' | 'deal' | 'breakdown' | 'deadlock';
  outcome: 'deal' | 'breakdown' | 'deadlock' | null;
  outcome_reason: string | null;
  waiting_human: boolean;
  round_number: number;
  turn_index: number;
  table_offer: Record<string, number> | null;
  last_proposer_id: string | null;
  approvals: string[];
  last_offers_by_party: Record<string, Record<string, number>>;
  new_entries: Array<Record<string, unknown>>;
  transcript: Array<Record<string, unknown>>;
  utilities: Record<string, number>;
  stalled_rounds: number;
  climate_pressure: number;
  analytics: BackendAnalytics | null;
  total_input_tokens?: number;
  total_output_tokens?: number;
  parties: Array<Record<string, unknown>>;
}

export interface HumanBackendCursor {
  scenario: 'vendor' | 'job' | 'budget';
  config: BackendScenarioConfig;
  humanPartyId: string;
  roundNumber: number;
  turnIndex: number;
  tableOffer: Record<string, number> | null;
  lastProposerId: string | null;
  approvals: string[];
  lastOffersByParty: Record<string, Record<string, number>>;
  transcript: Array<Record<string, unknown>>;
  stalledRounds: number;
}

const API_URL = (
  process.env.NEXT_PUBLIC_API_URL ??
  process.env.NEXT_PUBLIC_API_BASE_URL ??
  'http://localhost:8000'
).replace(/\/+$/, '');

const BACKEND_TO_UI_FIELD: Record<string, string> = {
  price: 'price',
  delivery_days: 'delivery',
  warranty_months: 'warranty',
  payment_days: 'payment',
  salary: 'salary',
  bonus: 'bonus',
  start: 'start',
  remote: 'remote',
  eng: 'eng',
  mkt: 'mkt',
  ops: 'ops',
  timeline: 'timeline',
};

export function mapOfferToUIFields(raw: Record<string, number> | null | undefined): Record<string, number> | null {
  if (!raw) return null;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'number') {
      out[BACKEND_TO_UI_FIELD[k] ?? k] = v;
    }
  }
  return out;
}

export function createHumanBackendCursor(engineConfig: EngineConfig): HumanBackendCursor | null {
  const humanAgent = engineConfig.agents.find((a) => a.human);
  if (!humanAgent) return null;

  let backendScenario: 'vendor' | 'job' | 'budget';
  if (
    engineConfig.scenario === 'vendor' ||
    engineConfig.scenario === 'job' ||
    engineConfig.scenario === 'budget'
  ) {
    backendScenario = engineConfig.scenario;
  } else if (
    engineConfig.scenario === 'vendor_pricing' ||
    engineConfig.scenario === 'job_offer' ||
    engineConfig.scenario === 'project_budget'
  ) {
    backendScenario = mapUIScenarioToBackend(engineConfig.scenario);
  } else {
    return null;
  }

  const firstSeatId = engineConfig.agents[0]?.id;
  const configuredOpener = engineConfig.scenarioDef.opener;
  const safeOpener =
    configuredOpener && engineConfig.agents.some((a) => a.id === configuredOpener)
      ? configuredOpener
      : firstSeatId;

  const backendConfig = buildBackendScenarioConfig({
    ...engineConfig,
    scenario: backendScenario,
    scenarioDef: {
      ...engineConfig.scenarioDef,
      opener: safeOpener,
    },
  });

  return {
    scenario: backendScenario,
    config: backendConfig,
    humanPartyId: humanAgent.id,
    roundNumber: 1,
    turnIndex: 0,
    tableOffer: null,
    lastProposerId: null,
    approvals: [],
    lastOffersByParty: {},
    transcript: [],
    stalledRounds: 0,
  };
}

async function postJsonStep(
  endpointPath: string,
  payload: Record<string, unknown>,
): Promise<BackendHumanStepResponse> {
  const response = await fetch(`${API_URL}${endpointPath}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    let detail = `Backend request failed (${response.status})`;
    try {
      const errBody = await response.json();
      if (typeof errBody?.detail === 'string') {
        detail = errBody.detail;
      } else if (Array.isArray(errBody?.details) && errBody.details.length > 0) {
        detail = errBody.details
          .map((d: { field?: string; message?: string }) =>
            d.field ? `${d.field}: ${d.message}` : (d.message ?? ''),
          )
          .filter(Boolean)
          .join('; ');
      } else if (typeof errBody?.message === 'string') {
        detail = errBody.message;
      }
    } catch {
      // ignore parse failure
    }
    throw new Error(detail);
  }

  return (await response.json()) as BackendHumanStepResponse;
}

export async function callHumanNegotiationStep(
  cursor: HumanBackendCursor,
  humanAction: HumanStepActionPayload | null,
): Promise<BackendHumanStepResponse> {
  const basePayload = {
    scenario: cursor.scenario,
    config: cursor.config,
    human_party_id: cursor.humanPartyId,
    round_number: cursor.roundNumber,
    turn_index: cursor.turnIndex,
    table_offer: cursor.tableOffer,
    last_proposer_id: cursor.lastProposerId,
    approvals: cursor.approvals,
    last_offers_by_party: cursor.lastOffersByParty,
    transcript: cursor.transcript,
    stalled_rounds: cursor.stalledRounds,
    human_action: humanAction,
  };

  // 1. If human submitted an action, evaluate it first via /api/v1/evaluation/human-turn
  if (humanAction !== null) {
    const evalRes = await postJsonStep('/api/v1/evaluation/human-turn', basePayload);
    if (evalRes.status !== 'running' || evalRes.waiting_human) {
      return evalRes;
    }
    // 2. Hand over to AI counterparties via /api/v1/negotiate/ai-turn
    const aiRes = await postJsonStep('/api/v1/negotiate/ai-turn', {
      scenario: cursor.scenario,
      config: cursor.config,
      human_party_id: cursor.humanPartyId,
      round_number: evalRes.round_number,
      turn_index: evalRes.turn_index,
      table_offer: evalRes.table_offer,
      last_proposer_id: evalRes.last_proposer_id,
      approvals: evalRes.approvals,
      last_offers_by_party: evalRes.last_offers_by_party,
      transcript: evalRes.transcript,
      stalled_rounds: evalRes.stalled_rounds,
      human_action: null,
    });
    return {
      ...aiRes,
      new_entries: [...evalRes.new_entries, ...aiRes.new_entries],
    };
  }

  // Initial Practice Mode entry: AI opener takes Turn 1 via /api/v1/negotiate/ai-turn
  return postJsonStep('/api/v1/negotiate/ai-turn', basePayload);
}

export function mapStepEntriesToTranscript(
  rawEntries: Array<Record<string, unknown>>,
  agents: Agent[],
  startTurnCount: number,
  humanTone?: ToneResult,
): TranscriptEntry[] {
  return rawEntries.map((entry, idx) => {
    const speakerId = String(entry.speaker_id ?? '');
    const agent = agents.find((a) => a.id === speakerId);
    const isHuman = Boolean(entry.human ?? agent?.human);
    const decision = String(entry.decision ?? 'message') as TranscriptEntry['decision'];
    const mappedOffer = mapOfferToUIFields(
      (entry.offer as Record<string, number> | null | undefined) ?? null,
    );

    let kind: TranscriptEntry['kind'] = 'message';
    if (entry.deal_reached) kind = 'deal';
    else if (decision === 'accept') kind = 'accept';
    else if (decision === 'reject') kind = 'walk';
    else if (mappedOffer) kind = 'offer';

    return {
      turn: startTurnCount + idx + 1,
      round: Number(entry.round ?? 1),
      by: speakerId || 'orchestrator',
      name: isHuman ? 'You' : (agent?.name ?? String(entry.speaker ?? speakerId)),
      human: isHuman,
      kind,
      decision,
      text: String(entry.message ?? ''),
      tone: isHuman && humanTone ? humanTone.label : 'neutral',
      toneP: isHuman && humanTone ? humanTone.p : {},
      x: mappedOffer ?? undefined,
      uSelf: typeof entry.utility === 'number' ? r2(entry.utility) : undefined,
      inner: typeof entry.reasoning === 'string' ? entry.reasoning : undefined,
    };
  });
}

export function applyStepResponseToState(
  prevState: SimulationState,
  res: BackendHumanStepResponse,
  addedTranscript: TranscriptEntry[],
): {
  nextState: SimulationState;
  tableOffer: Offer | null;
} {
  const mappedTable = mapOfferToUIFields(res.table_offer);
  const tableOffer: Offer | null =
    mappedTable && res.last_proposer_id
      ? {
          by: res.last_proposer_id,
          x: mappedTable,
          round: res.round_number,
          turn: prevState.turnCount + addedTranscript.length,
        }
      : prevState.table;

  const newOffers: Offer[] = addedTranscript
    .filter((e) => e.x)
    .map((e) => ({
      by: e.by,
      x: e.x!,
      round: e.round,
      turn: e.turn,
    }));

  const status: SimulationState['status'] =
    res.status === 'deal'
      ? 'deal'
      : res.status === 'running'
        ? 'running'
        : 'breakdown';

  const risk = clamp(0.08 + res.stalled_rounds * 0.25, 0.08, 0.98);
  const uPoint = {
    turn: prevState.turnCount + addedTranscript.length,
    round: res.round_number,
    u: { ...res.utilities },
    risk,
    x: mappedTable ?? {},
    by: res.last_proposer_id ?? '',
  };

  const emo: SimulationState['emo'] = { ...prevState.emo };
  for (const agent of prevState.agents) {
    const u = res.utilities[agent.id] ?? 0.45;
    const v = clamp(((u - 0.45) / 0.55) * 1.2 - 0.45, -1, 1) * 0.8;
    const a = clamp(0.3 + Math.abs(u - 0.45) * 0.9, 0, 1);
    const prev = emo[agent.id] ?? { v: 0, a: 0.3, hist: [], ahist: [] };
    emo[agent.id] = {
      v,
      a,
      hist: [...prev.hist, clamp(r2(v), -1, 1)],
      ahist: [...prev.ahist, r2(a)],
    };
  }

  const nextState: SimulationState = {
    ...prevState,
    round: res.round_number,
    turnCount: prevState.turnCount + addedTranscript.length,
    status,

    backendOutcome: res.outcome ?? undefined,
    waitingHuman: res.waiting_human,
    pressure: res.climate_pressure,
    table: tableOffer,
    accepts: [...res.approvals],
    transcript: [...prevState.transcript, ...addedTranscript],
    offers: [...prevState.offers, ...newOffers],
    uHist: mappedTable ? [...prevState.uHist, uPoint] : prevState.uHist,
    emo,
    deadlock: {
      ...prevState.deadlock,
      stalled: res.stalled_rounds,
      risk: clamp(0.08 + res.stalled_rounds * 0.25, 0.08, 0.98),
    },
  };

  return { nextState, tableOffer };
}
