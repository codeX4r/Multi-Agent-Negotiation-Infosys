import type {
  Agent,
  EngineConfig,
  Offer,
  SimulationState,
  TranscriptEntry,
} from '@/engine/types';
import { CLIMATES } from '@/engine/types';
import type { BackendAnalytics } from '@/features/arena/backend-simulation-api';
import { apiEventStream } from '@/lib/api-client';
import {
  normalizeFinalOutcomeReason,
} from '@/lib/backendResultPresentation';

export type BackendDecision = 'open' | 'counter' | 'accept' | 'reject' | 'message' | 'walk';
export type BackendOutcome = 'deal' | 'breakdown' | 'deadlock';
type BackendPersonality = 'aggressive' | 'collaborative' | 'risk_averse';
export type BackendScenario = 'vendor' | 'job' | 'budget';

export interface WordingRequest {
  agent: {
    id: string;
    role: string;
    personality: BackendPersonality;
    skill: Agent['skill'];
    wants_higher_price: boolean;
    target: Record<string, number>;
    walk_away: Record<string, number>;
    weights: Record<string, number>;
  };
  scenario: BackendScenario;
  decision: BackendDecision;
  current_offer: Record<string, number> | null;
  transcript: Array<{
    speaker: string;
    message: string;
    offer: Record<string, number> | null;
    decision: BackendDecision;
    round: number;
    deal_reached?: boolean;
  }>;
  round_number: number;
  max_rounds: number;
  deal_reached?: boolean;
  approved_terms?: Record<string, number>;
}

export interface WordingResponse {
  message: string | null;
  source: 'llm' | 'fallback';
  provider: string | null;
  model: string | null;
  token_usage?: {
    input_tokens: number;
    output_tokens: number;
    total_tokens: number;
  };
}

// Frontend UI scenario IDs (for display)
export type UISenarioId = 'vendor_pricing' | 'job_offer' | 'project_budget';

/** Map UI scenario IDs to backend canonical scenario IDs */
export function mapUIScenarioToBackend(ui: UISenarioId): BackendScenario {
  switch (ui) {
    case 'vendor_pricing': return 'vendor';
    case 'job_offer': return 'job';
    case 'project_budget': return 'budget';
  }
}

/** Map backend canonical scenario IDs to UI scenario IDs */
export function mapBackendScenarioToUI(backend: BackendScenario): UISenarioId {
  switch (backend) {
    case 'vendor': return 'vendor_pricing';
    case 'job': return 'job_offer';
    case 'budget': return 'project_budget';
  }
}

export interface BackendVendorTerms {
  pricePerUnit: number;
  deliveryDays: number;
  warrantyMonths: number;
  paymentDays?: number;
}

// ─── Standardized Error Response Types ───

export interface BackendErrorDetail {
  code: string;
  field?: string;
  message: string;
}

export interface BackendErrorResponse {
  error: string;
  message: string;
  details?: BackendErrorDetail[];
}

export class BackendApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly errorResponse: BackendErrorResponse,
  ) {
    super(errorResponse.message);
    this.name = 'BackendApiError';
  }
}

export class BackendUnavailableError extends Error {
  constructor(message = 'FastAPI could not be reached.') {
    super(message);
    this.name = 'BackendUnavailableError';
  }
}

export interface BackendTerms {
  price?: number;
  delivery_days?: number;
  warranty_months?: number;
  payment_days?: number;
  salary?: number;
  bonus?: number;
  start?: number;
  remote?: number;
  eng?: number;
  mkt?: number;
  ops?: number;
  timeline?: number;
}

export interface BackendTranscriptEntry {
  round: number;
  speaker: string;
  speaker_id?: string;
  assigned_party_id?: string;
  max_rounds?: number;
  decision: BackendDecision;
  kind?: TranscriptEntry['kind'] | null;
  offer_version?: number;
  accepted_parties?: string[];
  climate_pressure?: number;
  event?: TranscriptEntry['event'];
  deadlock_status?: { stalled_rounds: number; risk: number; threshold: number } | null;
  utility: number;
  message: string;
  offer: BackendTerms | null;
  reasoning: string;
  generation_source?: 'llm' | 'fallback' | null;
}

interface BackendRunResponse {
  scenario: BackendScenario;
  outcome: BackendOutcome;
  outcome_reason: string;
  rounds: number;
  final_terms: BackendTerms | null;
  satisfaction: Record<string, number>;
  personalities: Record<string, string>;
  parties: Array<{
    id: string;
    role: string;
    personality: BackendPersonality;
    skill: 'novice' | 'skilled' | 'expert';
  }>;
  transcript: BackendTranscriptEntry[];
  analytics?: BackendAnalytics | null;
  total_input_tokens?: number;
  total_output_tokens?: number;
}

export interface BackendScenarioConfig {
  currency: 'INR';
  parties: Array<{
    id: string;
    role: string;
    personality: BackendPersonality;
    skill: Agent['skill'];
    target: Record<string, number>;
    walk_away: Record<string, number>;
    weights: Record<string, number>;
    goal: string;
    constraints: string[];
    batna_text: string;
  }>;
  issues: Array<{ id: string; min: number; max: number; step: number; derived?: boolean; unit?: string }>;
  opener_id: string;
  opening_offer?: BackendTerms;
  rounds_limit: number;
  deadlock_after_stalled_rounds: number;
  constraint?: { type: 'sum'; total: number; derived: string; of: string[] };
  climate?: 'stable' | 'volatile' | 'crisis';
  event_frequency?: number;
  orchestrator_autonomy?: number;
  environment_events?: Array<{
    id: string;
    title: string;
    text: string;
    fx?: Record<string, unknown>;
  }>;
}

export interface BackendStepRequest {
  scenario: BackendScenario;
  config: BackendScenarioConfig;
  current_round: number;
  table: BackendTerms | null;
  transcript_so_far: Array<{
    round: number;
    speaker: string;
    speaker_id: string;
    decision: BackendDecision;
    message: string;
    offer: BackendTerms | null;
    human?: boolean;
    kind?: string;
  }>;
  acting_party_id: string;
}

export interface BackendStepResponse {
  round: number;
  speaker: string;
  speaker_id: string;
  decision: BackendDecision;
  utility: number;
  message: string;
  offer: BackendTerms | null;
  reasoning: string;
  deal_reached: boolean;
  token_usage?: {
    input_tokens?: number;
    output_tokens?: number;
    total_tokens?: number;
  } | null;
}

export interface BackendTurnText {
  round: number;
  speaker: string;
  speaker_id: string;
  delta: string;
  reset: boolean;
  emitted_at_ms: number;
}

export interface BackendRoundMetrics {
  round: number;
  stalled_rounds: number;
  risk: number;
  threshold: number;
  meaningful_progress: boolean;
  detected: boolean;
  status: string;
  climate_pressure: number;
  emitted_at_ms: number;
}

export interface BackendMessageIntentRequest {
  scenario: BackendScenario;
  message: string;
  current_round: number;
  table: BackendTerms | null;
  transcript_so_far: BackendStepRequest['transcript_so_far'];
}

export interface BackendMessageIntentResponse {
  intent: 'negotiation_related' | 'off_topic';
  method: 'rule' | 'llm';
}

export interface BackendMediationRequest {
  scenario: BackendScenario;
  config: BackendScenarioConfig;
  current_round: number;
  table: BackendTerms | null;
  transcript_so_far: Array<{
    round: number;
    speaker: string;
    speaker_id: string;
    decision: BackendDecision;
    message: string;
    offer: BackendTerms | null;
    human?: boolean;
    kind?: string;
  }>;
}

export interface BackendMediationResponse {
  analysis: string;
  reasoning: string;
  terms: BackendTerms;
  token_usage?: {
    input_tokens?: number;
    output_tokens?: number;
    total_tokens?: number;
  } | null;
}

export interface BackendDeadlockCheckRequest {
  scenario: BackendScenario;
  config: BackendScenarioConfig;
  current_round: number;
  table: BackendTerms | null;
  table_by: string | null;
  previous_table: BackendTerms | null;
  stalled_rounds: number;
  last_progress_score: number | null;
  accepts: string[];
  last_accepts: string[];
  repeated_offer: boolean;
}

export interface BackendDeadlockCheckResponse {
  stalled_rounds: number;
  risk: number;
  progress_score: number | null;
  meaningful_progress: boolean;
  detected: boolean;
  threshold: number;
}

export type BackendVendorConfig = BackendScenarioConfig;

export function buildBackendScenarioConfig(engineConfig: EngineConfig): BackendScenarioConfig {
  if (!['vendor', 'job', 'budget'].includes(engineConfig.scenario)) {
    throw new Error('The backend config requires a built-in Vendor, Job, or Budget scenario.');
  }
  const requiredParties: Record<string, string[]> = {
    job: ['candidate', 'recruiter', 'manager'],
    budget: ['eng', 'mkt', 'ops'],
  };
  const expectedParties = requiredParties[engineConfig.scenario];
  if (
    expectedParties &&
    (engineConfig.agents.length !== expectedParties.length ||
      expectedParties.some((id) => !engineConfig.agents.some((agent) => agent.id === id)))
  ) {
    throw new Error(`The ${engineConfig.scenario} backend setup requires all three scenario parties.`);
  }
  const issues = engineConfig.scenarioDef.issues.map(({ id, min, max, step, derived, unit }) => ({
    id,
    min,
    max,
    step,
    ...(derived ? { derived: true } : {}),
    ...(unit ? { unit } : {}),
  }));
  const issuesById = new Map(engineConfig.scenarioDef.issues.map((issue) => [issue.id, issue]));
  const parties = engineConfig.agents.map((agent) => {
    const target: Record<string, number> = {};
    const walkAway: Record<string, number> = {};
    const weights: Record<string, number> = {};
    for (const { id } of issues) {
      const preference = agent.prefs[id];
      if (!preference) {
        throw new Error(`${agent.name} is missing preferences for the ${id} issue.`);
      }
      target[id] = preference.ideal;
      walkAway[id] = preference.reserve;
      weights[id] = agent.w[id] ?? preference.w;
    }

    if (engineConfig.scenarioDef.constraint?.type === 'sum') {
      const { total, derived, of } = engineConfig.scenarioDef.constraint;
      const adjustToPreference = (values: Record<string, number>, preferredDerived: number) => {
        let remaining = total - preferredDerived - of.reduce((sum, id) => sum + values[id], 0);
        const adjustable = [...of].sort((a, b) => weights[a] - weights[b]);
        for (const id of adjustable) {
          if (Math.abs(remaining) < 1e-8) break;
          const issue = issuesById.get(id);
          if (!issue) throw new Error(`The Budget constraint references unknown issue ${id}.`);
          const raw = Math.max(issue.min, Math.min(issue.max, values[id] + remaining));
          const snapped = issue.min + Math.round((raw - issue.min) / issue.step) * issue.step;
          const change = snapped - values[id];
          values[id] = snapped;
          remaining -= change;
        }
        if (Math.abs(remaining) >= 1e-8) {
          throw new Error(`${agent.name}'s Budget preferences cannot satisfy the shared total.`);
        }
        values[derived] = preferredDerived;
      };
      adjustToPreference(target, agent.prefs[derived].ideal);
      adjustToPreference(walkAway, agent.prefs[derived].reserve);
    }

    return {
      id: agent.id,
      role: agent.name,
      personality: toBackendPersonality(agent.personality),
      skill: agent.skill,
      target,
      walk_away: walkAway,
      weights,
      goal: agent.goal,
      constraints: [...agent.constraints],
      batna_text: agent.batnaText,
    };
  });
  const openerId = engineConfig.scenarioDef.opener;
  const opener = parties.find((party) => party.id === openerId);
  if (!openerId || !opener) {
    throw new Error('The configured scenario opener must have a seat at the table.');
  }
  const openingIssueValues = engineConfig.openingOffer;
  if (openingIssueValues && (
    Object.keys(openingIssueValues).length !== issues.length ||
    issues.some((issue) => !(issue.id in openingIssueValues))
  )) {
    throw new Error('The opening offer must define every scenario issue exactly once.');
  }
  if (openingIssueValues) {
    for (const issue of engineConfig.scenarioDef.issues) {
      const value = openingIssueValues[issue.id];
      if (!isFiniteNumber(value) || value < issue.min || value > issue.max) {
        throw new Error(`The opening offer has an invalid ${issue.label} value.`);
      }
      const stepCount = (value - issue.min) / issue.step;
      if (Math.abs(stepCount - Math.round(stepCount)) > 1e-8) {
        throw new Error(`The opening offer ${issue.label} value must align with its step.`);
      }
    }
  }
  if (openingIssueValues && engineConfig.scenarioDef.constraint?.type === 'sum') {
    const { total, derived, of } = engineConfig.scenarioDef.constraint;
    const constrainedTotal = openingIssueValues[derived] +
      of.reduce((sum, id) => sum + openingIssueValues[id], 0);
    if (Math.abs(constrainedTotal - total) > 1e-8) {
      throw new Error('The Budget opening offer must equal the shared total.');
    }
  }
  const openingOffer = openingIssueValues
    ? toBackendIssueValues(openingIssueValues, engineConfig.scenario as BackendScenario)
    : undefined;
  const practiceEvents = engineConfig.mode === 'practice' &&
    engineConfig.orchestrator.roles.includes('injector')
    ? engineConfig.scenarioDef.events.map((event) => ({
      id: event.id,
      title: event.title,
      text: event.text,
      fx: event.fx as Record<string, unknown>,
    }))
    : undefined;

  return {
    currency: engineConfig.scenarioDef.currency ?? 'INR',
    parties,
    issues,
    opener_id: openerId,
    ...(openingOffer ? { opening_offer: openingOffer } : {}),
    rounds_limit: engineConfig.rounds,
    deadlock_after_stalled_rounds: engineConfig.deadlockN,
    climate: engineConfig.climate,
    event_frequency: engineConfig.eventFreq,
    orchestrator_autonomy: engineConfig.orchestrator.autonomy,
    ...(practiceEvents ? { environment_events: practiceEvents } : {}),
    ...(engineConfig.scenarioDef.constraint
      ? { constraint: engineConfig.scenarioDef.constraint }
      : {}),
  };
}

export function buildBackendVendorConfig(engineConfig: EngineConfig): BackendVendorConfig {
  if (engineConfig.scenario !== 'vendor') {
    throw new Error('Backend Vendor config requires the Vendor Pricing scenario.');
  }
  return buildBackendScenarioConfig(engineConfig);
}

export interface BackendArenaUpdate {
  state: SimulationState;
  transcript: TranscriptEntry[];
  tableOffer: Offer | null;
  analytics?: BackendAnalytics | null;
  totalInputTokens?: number;
  totalOutputTokens?: number;
}

export function getProgressiveStateFromTranscript(
  transcript: TranscriptEntry[],
  participants: Agent[],
): Pick<SimulationState, 'round' | 'table' | 'offers' | 'accepts'> {
  let latestOfferIndex = -1;
  transcript.forEach((entry, index) => {
    if (entry.x) latestOfferIndex = index;
  });
  const latestOffer = latestOfferIndex >= 0 ? transcript[latestOfferIndex] : null;
  const table = latestOffer?.x
    ? {
      by: latestOffer.by,
      x: latestOffer.x,
      round: latestOffer.round,
      turn: latestOffer.turn,
      offerVersion: latestOffer.offerVersion,
    }
    : null;
  const acceptedAfterOffer = new Set(
    transcript
      .filter((entry, index) =>
        entry.decision === 'accept' &&
        (latestOffer?.offerVersion === undefined
          ? index > latestOfferIndex
          : entry.offerVersion === latestOffer.offerVersion),
      )
      .map((entry) => entry.by),
  );
  const accepts = table
    ? participants
      .filter((participant) => participant.id !== table.by)
      .filter((participant) => acceptedAfterOffer.has(participant.id))
      .map((participant) => participant.id)
    : [];
  const offers = transcript.flatMap((entry) => entry.x
    ? [{
      by: entry.by,
      x: entry.x,
      round: entry.round,
      turn: entry.turn,
      offerVersion: entry.offerVersion,
    }]
    : []);
  const lastEntry = transcript.at(-1);

  return {
    round: Math.max(1, lastEntry?.round ?? 1),
    table,
    offers,
    accepts,
  };
}

// API URL configuration - supports NEXT_PUBLIC_API_URL or NEXT_PUBLIC_API_BASE_URL
// Defaults to the IPv4 loopback address used by the local Uvicorn server.
const API_URL = (
  process.env.NEXT_PUBLIC_API_URL ??
  process.env.NEXT_PUBLIC_API_BASE_URL ??
  'http://127.0.0.1:8000'
).replace(/\/api\/v1\/?$/, '').replace(/\/+$/, '');
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isBackendDecision(value: unknown): value is BackendDecision {
  return value === 'open' ||
    value === 'counter' ||
    value === 'accept' ||
    value === 'reject' ||
    value === 'message' ||
    value === 'walk';
}

function isBackendOutcome(value: unknown): value is BackendOutcome {
  return value === 'deal' || value === 'breakdown' || value === 'deadlock';
}

function isBackendTerms(value: unknown, scenario: BackendScenario): value is BackendTerms {
  if (!isRecord(value)) return false;
  if (scenario === 'job') {
    return ['salary', 'bonus', 'start', 'remote'].every((field) =>
      isFiniteNumber(value[field]),
    );
  }
  if (scenario === 'budget') {
    return ['eng', 'mkt', 'ops', 'timeline'].every((field) =>
      isFiniteNumber(value[field]),
    ) &&
      isFiniteNumber(value.eng) &&
      isFiniteNumber(value.mkt) &&
      isFiniteNumber(value.ops) &&
      value.eng + value.mkt + value.ops === 50;
  }
  return isFiniteNumber(value.price) &&
    isFiniteNumber(value.delivery_days) &&
    isFiniteNumber(value.warranty_months) &&
    (value.payment_days === undefined || isNonNegativeInteger(value.payment_days));
}

function isBackendTranscriptEntry(
  value: unknown,
  scenario: BackendScenario,
): value is BackendTranscriptEntry {
  return isRecord(value) &&
    isNonNegativeInteger(value.round) &&
    typeof value.speaker === 'string' &&
    (value.speaker_id === undefined || typeof value.speaker_id === 'string') &&
    (value.assigned_party_id === undefined || typeof value.assigned_party_id === 'string') &&
    (value.max_rounds === undefined ||
      (isNonNegativeInteger(value.max_rounds) && value.max_rounds >= 1)) &&
    (value.kind === undefined ||
      value.kind === null ||
      ['system', 'turn_assignment', 'round', 'deadlock', 'breakdown', 'deal', 'event', 'mediator_analysis', 'mediator_recommendation']
        .includes(String(value.kind))) &&
    (value.offer_version === undefined || isNonNegativeInteger(value.offer_version)) &&
    (value.accepted_parties === undefined ||
      (Array.isArray(value.accepted_parties) &&
        value.accepted_parties.every((partyId) => typeof partyId === 'string'))) &&
    (value.climate_pressure === undefined ||
      (isFiniteNumber(value.climate_pressure) &&
        value.climate_pressure >= 0 &&
        value.climate_pressure <= 1)) &&
    (value.event === undefined || isRecord(value.event)) &&
    (value.deadlock_status === undefined ||
      value.deadlock_status === null ||
      (isRecord(value.deadlock_status) &&
        isNonNegativeInteger(value.deadlock_status.stalled_rounds) &&
        isFiniteNumber(value.deadlock_status.risk) &&
        value.deadlock_status.risk >= 0 &&
        value.deadlock_status.risk <= 1 &&
        isNonNegativeInteger(value.deadlock_status.threshold) &&
        value.deadlock_status.threshold >= 1)) &&
    value.speaker.trim().length > 0 &&
    isBackendDecision(value.decision) &&
    (value.generation_source === undefined ||
      value.generation_source === null ||
      value.generation_source === 'llm' ||
      value.generation_source === 'fallback') &&
    isFiniteNumber(value.utility) &&
    typeof value.message === 'string' &&
    typeof value.reasoning === 'string' &&
    (value.offer === null || isBackendTerms(value.offer, scenario));
}

function isBackendResponse(
  value: unknown,
  expectedScenario: BackendScenario,
): value is BackendRunResponse {
  return isRecord(value) &&
    value.scenario === expectedScenario &&
    isBackendOutcome(value.outcome) &&
    typeof value.outcome_reason === 'string' &&
    isNonNegativeInteger(value.rounds) &&
    isRecord(value.satisfaction) &&
    Object.values(value.satisfaction).every(
      (score) => isFiniteNumber(score) && score >= 0 && score <= 1,
    ) &&
    (value.parties === undefined ||
      (Array.isArray(value.parties) && value.parties.every((party) =>
        isRecord(party) &&
        typeof party.id === 'string' &&
        typeof party.role === 'string' &&
        (party.personality === 'aggressive' ||
          party.personality === 'collaborative' ||
          party.personality === 'risk_averse') &&
        (party.skill === 'novice' || party.skill === 'skilled' || party.skill === 'expert'),
      ))) &&
    (value.final_terms === null || isBackendTerms(value.final_terms, expectedScenario)) &&
    Array.isArray(value.transcript) &&
    value.transcript.every((entry) =>
      isBackendTranscriptEntry(entry, expectedScenario),
    ) &&
    // Token usage fields are optional but must be non-negative integers if present
    (value.total_input_tokens === undefined || isNonNegativeInteger(value.total_input_tokens)) &&
    (value.total_output_tokens === undefined || isNonNegativeInteger(value.total_output_tokens));
}

function toBackendPersonality(personality: Agent['personality']): BackendPersonality {
  // Personality types are now standardized to use underscore (risk_averse)
  return personality;
}

export function mapBackendVendorTerms(terms: {
  price: number;
  delivery_days: number;
  warranty_months: number;
  payment_days?: number;
}): BackendVendorTerms {
  return {
    pricePerUnit: terms.price,
    deliveryDays: terms.delivery_days,
    warrantyMonths: terms.warranty_months,
    paymentDays: terms.payment_days,
  };
}

export function toEngineIssueValues(
  terms: BackendTerms,
  scenario: BackendScenario,
): Record<string, number> {
  if (scenario === 'vendor') {
    if (
      !isFiniteNumber(terms.price) ||
      !isFiniteNumber(terms.delivery_days) ||
      !isFiniteNumber(terms.warranty_months)
    ) {
      throw new Error('FastAPI returned incomplete Vendor terms.');
    }
    return {
      price: terms.price,
      delivery: terms.delivery_days,
      warranty: terms.warranty_months,
      ...(isFiniteNumber(terms.payment_days) ? { payment: terms.payment_days } : {}),
    };
  }
  const fields: Array<keyof Pick<
    BackendTerms,
    'salary' | 'bonus' | 'start' | 'remote' | 'eng' | 'mkt' | 'ops' | 'timeline'
  >> = scenario === 'job'
      ? ['salary', 'bonus', 'start', 'remote']
      : ['eng', 'mkt', 'ops', 'timeline'];
  const values: Record<string, number> = {};
  for (const field of fields) {
    const value = terms[field];
    if (!isFiniteNumber(value)) {
      throw new Error(`FastAPI returned incomplete ${scenario} terms.`);
    }
    values[field] = value;
  }
  return values;
}

export function toBackendIssueValues(
  terms: Record<string, number>,
  scenario: BackendScenario,
): BackendTerms {
  if (scenario === 'vendor') {
    if (
      !isFiniteNumber(terms.price) ||
      !isFiniteNumber(terms.delivery) ||
      !isFiniteNumber(terms.warranty)
    ) {
      throw new Error('The current Vendor offer is missing required terms.');
    }
    return {
      price: terms.price,
      delivery_days: terms.delivery,
      warranty_months: terms.warranty,
      ...(isFiniteNumber(terms.payment) ? { payment_days: terms.payment } : {}),
    };
  }

  const fields: Array<keyof Pick<
    BackendTerms,
    'salary' | 'bonus' | 'start' | 'remote' | 'eng' | 'mkt' | 'ops' | 'timeline'
  >> = scenario === 'job'
      ? ['salary', 'bonus', 'start', 'remote']
      : ['eng', 'mkt', 'ops', 'timeline'];
  const values: BackendTerms = {};
  for (const field of fields) {
    const value = terms[field];
    if (!isFiniteNumber(value)) {
      throw new Error(`The current ${scenario} offer is missing ${field}.`);
    }
    values[field] = value;
  }
  return values;
}

function isBackendStepResponse(value: unknown, request: BackendStepRequest): value is BackendStepResponse {
  return isRecord(value) &&
    isNonNegativeInteger(value.round) &&
    value.round === request.current_round &&
    typeof value.speaker === 'string' &&
    value.speaker.trim().length > 0 &&
    value.speaker_id === request.acting_party_id &&
    (value.decision === 'open' ||
      value.decision === 'counter' ||
      value.decision === 'accept' ||
      value.decision === 'reject' ||
      value.decision === 'message' ||
      value.decision === 'walk') &&
    isFiniteNumber(value.utility) &&
    value.utility >= 0 &&
    value.utility <= 1 &&
    typeof value.message === 'string' &&
    typeof value.reasoning === 'string' &&
    typeof value.deal_reached === 'boolean' &&
    (value.offer === null || isBackendTerms(value.offer, request.scenario)) &&
    ((value.decision === 'open' || value.decision === 'counter')
      ? value.offer !== null
      : value.offer === null) &&
    (value.token_usage === undefined || value.token_usage === null || isRecord(value.token_usage));
}

export async function runBackendNegotiationStep(
  request: BackendStepRequest,
  signal?: AbortSignal,
): Promise<BackendStepResponse> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}/api/v1/negotiate/step`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      signal,
      cache: 'no-store',
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new BackendUnavailableError();
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new BackendApiError(response.status, {
      error: 'parse_error',
      message: 'FastAPI returned a response that was not valid JSON.',
    });
  }

  if (!response.ok) {
    const errorResponse = isRecord(payload) && 'error' in payload
      ? payload as unknown as BackendErrorResponse
      : {
        error: 'http_error',
        message: isRecord(payload) && typeof payload.detail === 'string'
          ? payload.detail
          : `FastAPI request failed (${response.status}).`,
      };
    throw new BackendApiError(response.status, errorResponse);
  }

  if (!isBackendStepResponse(payload, request)) {
    throw new BackendApiError(response.status, {
      error: 'invalid_response',
      message: 'FastAPI returned data that does not match the single-turn response contract.',
    });
  }
  return payload;
}

export async function classifyBackendMessageIntent(
  request: BackendMessageIntentRequest,
  signal?: AbortSignal,
): Promise<BackendMessageIntentResponse> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}/api/v1/negotiate/message-intent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      signal,
      cache: 'no-store',
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new BackendUnavailableError();
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new BackendApiError(response.status, {
      error: 'parse_error',
      message: 'FastAPI returned a response that was not valid JSON.',
    });
  }

  if (!response.ok) {
    const errorResponse = isRecord(payload) && 'error' in payload
      ? payload as unknown as BackendErrorResponse
      : {
        error: 'http_error',
        message: isRecord(payload) && typeof payload.detail === 'string'
          ? payload.detail
          : `FastAPI message classification failed (${response.status}).`,
      };
    throw new BackendApiError(response.status, errorResponse);
  }

  if (
    !isRecord(payload) ||
    (payload.intent !== 'negotiation_related' && payload.intent !== 'off_topic') ||
    (payload.method !== 'rule' && payload.method !== 'llm')
  ) {
    throw new BackendApiError(response.status, {
      error: 'invalid_response',
      message: 'FastAPI returned data that does not match the message-intent response contract.',
    });
  }
  return payload as unknown as BackendMessageIntentResponse;
}

export async function runBackendMediation(
  request: BackendMediationRequest,
  signal?: AbortSignal,
): Promise<BackendMediationResponse> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}/api/v1/negotiate/mediate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      signal,
      cache: 'no-store',
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    const detail = error instanceof Error ? error.message : String(error);
    throw new BackendUnavailableError(
      `FastAPI mediation endpoint ${API_URL}/api/v1/negotiate/mediate could not be reached (${detail}). Check that the backend is running and reachable.`,
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new BackendApiError(response.status, {
      error: 'parse_error',
      message: 'FastAPI returned a response that was not valid JSON.',
    });
  }

  if (!response.ok) {
    const errorResponse = isRecord(payload) && 'error' in payload
      ? payload as unknown as BackendErrorResponse
      : {
        error: 'http_error',
        message: isRecord(payload) && typeof payload.detail === 'string'
          ? payload.detail
          : `FastAPI mediation request failed (${response.status}).`,
      };
    throw new BackendApiError(response.status, errorResponse);
  }

  if (
    !isRecord(payload) ||
    typeof payload.analysis !== 'string' ||
    !payload.analysis.trim() ||
    typeof payload.reasoning !== 'string' ||
    !payload.reasoning.trim() ||
    !isBackendTerms(payload.terms, request.scenario) ||
    (payload.token_usage !== undefined && payload.token_usage !== null &&
      !isRecord(payload.token_usage))
  ) {
    throw new BackendApiError(response.status, {
      error: 'invalid_response',
      message: 'FastAPI returned data that does not match the mediation response contract.',
    });
  }
  return payload as unknown as BackendMediationResponse;
}

export async function checkBackendDeadlock(
  request: BackendDeadlockCheckRequest,
  signal?: AbortSignal,
): Promise<BackendDeadlockCheckResponse> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}/api/v1/negotiate/deadlock-check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      signal,
      cache: 'no-store',
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new BackendUnavailableError();
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new BackendApiError(response.status, {
      error: 'parse_error',
      message: 'FastAPI returned a response that was not valid JSON.',
    });
  }

  if (!response.ok) {
    const errorResponse = isRecord(payload) && 'error' in payload
      ? payload as unknown as BackendErrorResponse
      : {
        error: 'http_error',
        message: isRecord(payload) && typeof payload.detail === 'string'
          ? payload.detail
          : `FastAPI deadlock check failed (${response.status}).`,
      };
    throw new BackendApiError(response.status, errorResponse);
  }

  if (
    !isRecord(payload) ||
    !isNonNegativeInteger(payload.stalled_rounds) ||
    !isFiniteNumber(payload.risk) ||
    payload.risk < 0 ||
    payload.risk > 1 ||
    (payload.progress_score !== null && !isFiniteNumber(payload.progress_score)) ||
    typeof payload.meaningful_progress !== 'boolean' ||
    typeof payload.detected !== 'boolean' ||
    !isNonNegativeInteger(payload.threshold) ||
    payload.threshold < 1
  ) {
    throw new BackendApiError(response.status, {
      error: 'invalid_response',
      message: 'FastAPI returned data that does not match the deadlock-check response contract.',
    });
  }
  return payload as unknown as BackendDeadlockCheckResponse;
}

async function postBackendNegotiation(
  request: {
    scenario: BackendScenario;
    opener_personality: BackendPersonality;
    responder_personality: BackendPersonality;
    max_rounds: number;
    config?: BackendScenarioConfig;
  },
  signal?: AbortSignal,
): Promise<BackendRunResponse> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}/api/v1/negotiate/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      signal,
      cache: 'no-store',
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new BackendUnavailableError();
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new BackendApiError(response.status, {
      error: 'parse_error',
      message: 'FastAPI returned a response that was not valid JSON.',
    });
  }

  if (!response.ok) {
    let errorResponse: BackendErrorResponse;
    if (isRecord(payload) && 'error' in payload) {
      // Standardized error format
      errorResponse = payload as unknown as BackendErrorResponse;
    } else if (isRecord(payload) && typeof payload.detail === 'string') {
      // Legacy format (fallback)
      errorResponse = {
        error: 'http_error',
        message: payload.detail,
      };
    } else {
      errorResponse = {
        error: 'http_error',
        message: `FastAPI request failed (${response.status}).`,
      };
    }
    throw new BackendApiError(response.status, errorResponse);
  }

  if (!isBackendResponse(payload, request.scenario)) {
    throw new BackendApiError(response.status, {
      error: 'invalid_response',
      message: `FastAPI returned data that does not match the ${request.scenario} response contract.`,
    });
  }
  return payload;
}

export async function runBackendNegotiation(
  opener: Agent,
  responder: Agent,
  maxRounds: number,
  signal?: AbortSignal,
  config?: BackendVendorConfig,
): Promise<BackendRunResponse> {
  return postBackendNegotiation({
    scenario: 'vendor',
    opener_personality: toBackendPersonality(opener.personality),
    responder_personality: toBackendPersonality(responder.personality),
    max_rounds: maxRounds,
    ...(config ? { config } : {}),
  }, signal);
}

export function runBackendScenarioNegotiation(
  scenario: BackendScenario,
  config: BackendScenarioConfig,
  signal?: AbortSignal,
  onTranscriptEntry?: (entry: BackendTranscriptEntry, emittedAtMs?: number) => void,
  onTurnText?: (update: BackendTurnText) => void,
  onRoundMetrics?: (update: BackendRoundMetrics) => void,
): Promise<BackendRunResponse> {
  const openerIndex = config.parties.findIndex((party) => party.id === config.opener_id);
  const opener = config.parties[openerIndex];
  const responder = config.parties[(openerIndex + 1) % config.parties.length];
  if (!opener || !responder || openerIndex < 0 || config.parties.length < 2) {
    throw new Error('The backend setup needs a configured opener and a responding party.');
  }
  const request = {
    scenario,
    opener_personality: opener.personality,
    responder_personality: responder.personality,
    max_rounds: config.rounds_limit,
    config,
  };

  return (async () => {
    let result: BackendRunResponse | null = null;
    try {
      for await (const { event, data } of apiEventStream(
        '/api/v1/negotiate/run/stream',
        request,
        signal,
      )) {
        if (event === 'transcript') {
          const envelope = isRecord(data) && isRecord(data.entry) ? data : null;
          const entryData = envelope ? envelope.entry : data;
          if (!isBackendTranscriptEntry(entryData, scenario)) {
            throw new BackendApiError(502, {
              error: 'invalid_response',
              message: 'FastAPI sent a transcript event that does not match the response contract.',
            });
          }
          onTranscriptEntry?.(
            entryData,
            envelope && isFiniteNumber(envelope.emitted_at_ms)
              ? envelope.emitted_at_ms
              : undefined,
          );
        } else if (event === 'turn_text') {
          if (
            !isRecord(data) ||
            !isNonNegativeInteger(data.round) ||
            typeof data.speaker !== 'string' ||
            typeof data.speaker_id !== 'string' ||
            typeof data.delta !== 'string' ||
            typeof data.reset !== 'boolean' ||
            !isFiniteNumber(data.emitted_at_ms)
          ) {
            throw new BackendApiError(502, {
              error: 'invalid_response',
              message: 'FastAPI sent a malformed streamed participant response.',
            });
          }
          onTurnText?.({
            round: data.round,
            speaker: data.speaker,
            speaker_id: data.speaker_id,
            delta: data.delta,
            reset: data.reset,
            emitted_at_ms: data.emitted_at_ms,
          });
        } else if (event === 'round_metrics') {
          if (
            !isRecord(data) ||
            !isNonNegativeInteger(data.round) ||
            !isNonNegativeInteger(data.stalled_rounds) ||
            !isFiniteNumber(data.risk) ||
            data.risk < 0 ||
            data.risk > 1 ||
            !isNonNegativeInteger(data.threshold) ||
            typeof data.meaningful_progress !== 'boolean' ||
            typeof data.detected !== 'boolean' ||
            typeof data.status !== 'string' ||
            !isFiniteNumber(data.climate_pressure) ||
            data.climate_pressure < 0 ||
            data.climate_pressure > 1 ||
            !isFiniteNumber(data.emitted_at_ms)
          ) {
            throw new BackendApiError(502, {
              error: 'invalid_response',
              message: 'FastAPI sent malformed round metrics.',
            });
          }
          onRoundMetrics?.({
            round: data.round,
            stalled_rounds: data.stalled_rounds,
            risk: data.risk,
            threshold: data.threshold,
            meaningful_progress: data.meaningful_progress,
            detected: data.detected,
            status: data.status,
            climate_pressure: data.climate_pressure,
            emitted_at_ms: data.emitted_at_ms,
          });
        } else if (event === 'result') {
          if (!isBackendResponse(data, scenario)) {
            throw new BackendApiError(502, {
              error: 'invalid_response',
              message: `FastAPI returned data that does not match the ${scenario} response contract.`,
            });
          }
          result = data;
        } else if (event === 'error') {
          const detail = isRecord(data) && typeof data.detail === 'string'
            ? data.detail
            : 'FastAPI negotiation failed.';
          throw new BackendApiError(502, {
            error: 'simulation_error',
            message: detail,
          });
        }
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      if (error instanceof TypeError) throw new BackendUnavailableError();
      throw error;
    }
    if (!result) {
      throw new BackendApiError(502, {
        error: 'invalid_response',
        message: 'FastAPI ended the negotiation stream without a final result.',
      });
    }
    return result;
  })();
}

function normalizeRole(value: string): string {
  return value.toLowerCase().replace(/[^a-z]/g, '');
}

function backendRoleForSpeaker(speaker: string): 'vendor' | 'buyer' | null {
  const normalized = normalizeRole(speaker);
  if (normalized.includes('vendor') || normalized.includes('supplier')) return 'vendor';
  if (normalized.includes('buyer') || normalized.includes('purchas') || normalized.includes('procurement')) return 'buyer';
  return null;
}

function findSpeakerAgent(
  speaker: string,
  participants: Agent[],
): Agent | undefined {
  const normalized = normalizeRole(speaker);
  const exactMatch = participants.find((agent) =>
    [agent.id, agent.name, agent.title].some((value) => normalizeRole(value) === normalized),
  );
  if (exactMatch) return exactMatch;

  const backendRole = backendRoleForSpeaker(speaker);
  return backendRole
    ? participants.find((agent) =>
      [agent.id, agent.name, agent.title].some((value) => {
        const role = normalizeRole(value);
        return backendRole === 'vendor'
          ? role.includes('vendor') || role.includes('supplier')
          : role.includes('buyer') || role.includes('purchas') || role.includes('procurement');
      }),
    )
    : undefined;
}

export function adaptBackendTranscriptEntry(
  entry: BackendTranscriptEntry,
  index: number,
  scenario: BackendScenario,
  participants: Agent[],
): TranscriptEntry | null {
  if (entry.speaker_id === 'orchestrator' && !entry.kind) return null;

  let agent = entry.speaker_id
    ? participants.find((participant) => participant.id === entry.speaker_id)
    : undefined;
  agent ??= findSpeakerAgent(entry.speaker, participants);

  const terms = entry.offer ? toEngineIssueValues(entry.offer, scenario) : null;
  const isOrchestrator = entry.speaker_id === 'orchestrator';
  return {
    turn: index + 1,
    round: Math.max(1, entry.round),
    by: isOrchestrator ? 'orchestrator' : agent?.id ?? entry.speaker_id ?? 'orchestrator',
    name: isOrchestrator ? 'Moderator' : agent?.name ?? entry.speaker,
    kind: entry.kind ?? (
      entry.decision === 'accept'
        ? 'accept'
        : entry.decision === 'reject'
          ? 'breakdown'
          : 'offer'
    ),
    decision: entry.decision,
    text: entry.message,
    x: terms ?? undefined,
    rationale: entry.reasoning,
    ...(entry.generation_source ? {
      generationSource: entry.generation_source,
    } : {}),
    uSelf: entry.utility,
    ...(entry.offer_version !== undefined ? { offerVersion: entry.offer_version } : {}),
    ...(entry.accepted_parties ? { acceptedParties: entry.accepted_parties } : {}),
    ...(entry.assigned_party_id ? { assignedPartyId: entry.assigned_party_id } : {}),
    ...(entry.max_rounds !== undefined ? { maxRounds: entry.max_rounds } : {}),
    ...(entry.climate_pressure !== undefined ? { climatePressure: entry.climate_pressure } : {}),
    ...(entry.event ? { event: entry.event } : {}),
    ...(entry.deadlock_status ? {
      deadlockStatus: {
        stalledRounds: entry.deadlock_status.stalled_rounds,
        risk: entry.deadlock_status.risk,
        threshold: entry.deadlock_status.threshold,
        meaningfulProgress: entry.deadlock_status.stalled_rounds === 0,
        detected: entry.kind === 'deadlock' ||
          entry.deadlock_status.stalled_rounds >= entry.deadlock_status.threshold,
        status: entry.kind === 'mediator_analysis' ||
          entry.kind === 'mediator_recommendation'
          ? 'mediating'
          : entry.kind === 'deadlock'
            ? 'deadlock'
            : entry.deadlock_status.stalled_rounds > 0
              ? 'stalled'
              : entry.deadlock_status.risk >= 0.5
                ? 'monitoring'
                : 'progressing',
      },
    } : {}),
  };
}

export function adaptBackendResult(
  result: BackendRunResponse,
  baseState: SimulationState,
  participants: Agent[],
): BackendArenaUpdate {
  const transcript = result.transcript.flatMap((entry, index): TranscriptEntry[] => {
    const adapted = adaptBackendTranscriptEntry(entry, index, result.scenario, participants);
    return adapted ? [adapted] : [];
  });

  const offers: Offer[] = transcript.flatMap((entry) =>
    entry.x
      ? [{
        by: entry.by,
        x: entry.x,
        round: entry.round,
        turn: entry.turn,
      }]
      : [],
  );
  const lastOffer = offers.at(-1) ?? null;
  const finalTerms = result.final_terms
    ? toEngineIssueValues(result.final_terms, result.scenario)
    : null;
  const tableOffer = finalTerms
    ? {
      by: lastOffer?.by ?? participants[0].id,
      x: finalTerms,
      round: result.rounds,
      turn: transcript.length,
      offerVersion: lastOffer?.offerVersion,
    }
    : lastOffer;

  const latestOfferTurn = lastOffer?.turn ?? transcript.length;
  const accepts = tableOffer
    ? participants
      .filter((participant) => participant.id !== tableOffer.by)
      .filter((participant) => transcript.some((entry) =>
        entry.by === participant.id &&
        entry.decision === 'accept' &&
        (tableOffer.offerVersion === undefined
          ? entry.turn > latestOfferTurn
          : entry.offerVersion === tableOffer.offerVersion),
      ))
      .map((participant) => participant.id)
    : [];
  const finalPressure = [...transcript]
    .reverse()
    .find((entry) => entry.climatePressure !== undefined)?.climatePressure
    ?? baseState.pressure;
  const deadlock = result.analytics?.deadlock;
  const finalIntervention = deadlock?.interventions.at(-1);
  const finalDeadlockStatus = result.outcome === 'deal'
    ? 'progressing'
    : finalIntervention?.action === 'mediate'
      ? 'mediating'
      : deadlock?.interventions.length
        ? 'deadlock'
        : (deadlock?.stalled_rounds ?? 0) > 0
          ? 'stalled'
          : 'progressing';
  const computeUtilitySnapshot = (termsMap: Record<string, number>): Record<string, number> => {
    const scores: Record<string, number> = {};
    for (const participant of participants) {
      let total = 0;
      for (const [issueId, pref] of Object.entries(participant.prefs || {})) {
        const weight = participant.w?.[issueId] ?? pref.w ?? 0;
        if (!weight || !(issueId in termsMap)) continue;
        const span = pref.ideal - pref.reserve;
        const norm = span === 0 ? 1 : Math.max(0, Math.min(1, (termsMap[issueId] - pref.reserve) / span));
        total += weight * norm;
      }
      scores[participant.id] = Math.round(Math.max(0, Math.min(1, total)) * 100) / 100;
    }
    return scores;
  };

  const firstOfferByParty: Record<string, Record<string, number>> = {};
  for (const participant of participants) {
    const firstEntry = transcript.find((entry) => entry.by === participant.id && entry.x);
    if (firstEntry?.x) {
      firstOfferByParty[participant.id] = { ...firstEntry.x };
    } else {
      const idealTerms: Record<string, number> = {};
      for (const [issueId, pref] of Object.entries(participant.prefs || {})) {
        idealTerms[issueId] = pref.ideal;
      }
      firstOfferByParty[participant.id] = idealTerms;
    }
  }

  const ownLatestTerms: Record<string, Record<string, number>> = { ...firstOfferByParty };
  let activeTerms: Record<string, number> | null = null;
  const offerEntries = transcript.filter((entry) => entry.x);
  const uHist = offerEntries.map((entry, idx) => {
    activeTerms = entry.x!;
    ownLatestTerms[entry.by] = { ...entry.x! };
    const isFinalDealPoint = result.outcome === 'deal' && idx === offerEntries.length - 1;
    const u: Record<string, number> = {};
    for (const participant of participants) {
      const refTerms = isFinalDealPoint && tableOffer ? tableOffer.x : ownLatestTerms[participant.id];
      u[participant.id] = computeUtilitySnapshot(refTerms)[participant.id] ?? 0;
    }
    return {
      turn: entry.turn,
      round: entry.round,
      u,
      risk: 0.2,
      x: { ...activeTerms },
      by: entry.by,
    };
  });

  const state: SimulationState = {
    ...baseState,
    agents: participants,
    order: participants.map((_, index) => index),
    round: Math.max(1, result.rounds),
    pressure: finalPressure,
    pressureBump: finalPressure - CLIMATES[baseState.climate].pressure,
    turnCount: transcript.length,
    offers,
    table: tableOffer,
    accepts,
    transcript,
    uHist,
    deadlock: {
      ...baseState.deadlock,
      stalled: result.analytics?.deadlock?.stalled_rounds ?? baseState.deadlock.stalled,
      risk: result.analytics?.deadlock?.final_risk ?? baseState.deadlock.risk,
      status: finalDeadlockStatus,
      riskHist: result.analytics?.deadlock?.risk_history ?? baseState.deadlock.riskHist,
      detections: result.analytics?.deadlock?.interventions.map((intervention) => ({
        round: intervention.round,
        stalledRounds: intervention.stalled_rounds,
        threshold: result.analytics?.deadlock?.threshold ?? 3,
        risk: intervention.risk ?? result.analytics?.deadlock?.final_risk ?? 0,
        resolution: intervention.action === 'mediate' ? 'mediated' : 'breakdown',
      })) ?? baseState.deadlock.detections,
    },
    status: result.outcome === 'deal' ? 'deal' : 'breakdown',
    roundStarted: false,
    waitingHuman: false,
    blocked: false,
    endReason: normalizeFinalOutcomeReason(result.outcome, result.outcome_reason),
    backendOutcome: result.outcome === 'deal' ? 'deal' : 'breakdown',
  };

  return {
    state,
    transcript,
    tableOffer,
    analytics: result.analytics ?? null,
    totalInputTokens: result.total_input_tokens,
    totalOutputTokens: result.total_output_tokens,
  };
}

// ─── LLM Wording API ───

export async function getBackendWording(
  request: WordingRequest,
  signal?: AbortSignal,
): Promise<WordingResponse> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}/api/v1/negotiate/wording`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      signal,
      cache: 'no-store',
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new BackendUnavailableError();
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new BackendApiError(response.status, {
      error: 'parse_error',
      message: 'FastAPI returned a response that was not valid JSON.',
    });
  }

  if (!response.ok) {
    let errorResponse: BackendErrorResponse;
    if (isRecord(payload) && 'error' in payload) {
      errorResponse = payload as unknown as BackendErrorResponse;
    } else if (isRecord(payload) && typeof payload.detail === 'string') {
      errorResponse = {
        error: 'http_error',
        message: payload.detail,
      };
    } else {
      errorResponse = {
        error: 'http_error',
        message: `FastAPI request failed (${response.status}).`,
      };
    }
    throw new BackendApiError(response.status, errorResponse);
  }

  return payload as WordingResponse;
}

export async function analyzeBackendNegotiation(
  request: {
    scenario: 'vendor' | 'job' | 'budget';
    config: BackendScenarioConfig;
    final_terms: BackendTerms | null;
  },
  signal?: AbortSignal,
): Promise<BackendAnalytics | null> {
  try {
    const response = await fetch(`${API_URL}/api/v1/negotiate/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      signal,
      cache: 'no-store',
    });
    if (!response.ok) return null;
    const payload = await response.json();
    if (isRecord(payload) && isRecord(payload.zopa)) {
      return payload as unknown as BackendAnalytics;
    }
    return null;
  } catch {
    return null;
  }
}
