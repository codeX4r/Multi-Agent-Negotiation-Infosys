import { apiEventStream, apiRequest } from "@/lib/api-client";
import type { BackendScenarioConfig } from "@/lib/backendAdapter";
import type { PersonalityType } from "@/engine/types";

export type BackendScenario = "vendor" | "job" | "budget";
export type BackendPersonality = "aggressive" | "collaborative" | "risk_averse";

export interface BackendNegotiationRequest {
  scenario: BackendScenario;
  opener_personality: BackendPersonality;
  responder_personality: BackendPersonality;
  max_rounds: number;
  config?: BackendScenarioConfig;
}

export interface BackendTerms {
  price?: number;
  delivery_days?: number;
  warranty_months?: number;
  payment_days?: number;
  eng?: number;
  mkt?: number;
  ops?: number;
  timeline?: number;
  salary?: number;
  bonus?: number;
  start?: number;
  remote?: number;
}

export type VendorTerms = BackendTerms;
export type JobTerms = BackendTerms;
export type BudgetTerms = BackendTerms;

export interface BackendTranscriptEntry<Terms = BackendTerms> {
  round: number;
  speaker: string;
  speaker_id?: string;
  decision: string;
  kind?: 'system' | 'turn_assignment' | 'round' | 'deadlock' | 'breakdown' | 'deal' | 'event' | 'mediator_analysis' | 'mediator_recommendation';
  assigned_party_id?: string;
  max_rounds?: number;
  deadlock_status?: { stalled_rounds: number; risk: number; threshold: number };
  utility: number;
  message: string;
  offer: Terms | null;
  reasoning?: string;
}
export interface IssueZopa {
  issue_id: string;
  has_zopa: boolean;
  low: number | null;
  high: number | null;
  width: number;
  overlap_ratio: number;
}

export interface ZopaReport {
  deal_possible: boolean;
  average_overlap_ratio: number;
  issues: Record<string, IssueZopa>;
}

export interface ParetoReport {
  is_pareto_optimal: boolean;
  efficiency_score: number;
  agreement_joint_utility: number;
  best_feasible_joint_utility: number;
  value_left_on_table: number;
  party_utilities: Record<string, number>;
}

export interface BackendAnalytics {
  zopa: ZopaReport;
  pareto: ParetoReport | null;
  deadlock?: {
    detected: boolean;
    threshold: number;
    stalled_rounds: number;
    stalled_rounds_peak: number;
    final_risk: number;
    risk_history: number[];
    interventions: Array<{
      round: number;
      action: 'mediate' | 'declare_breakdown' | 'declare_deadlock';
      stalled_rounds: number;
      risk?: number;
    }>;
  };
}

export interface TokenUsage {
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
}

interface BackendResultBase<Scenario extends BackendScenario, Terms> {
  scenario: Scenario;
  outcome: "deal" | "breakdown" | "deadlock";
  outcome_reason: string;
  rounds: number;
  final_terms: Terms | null;
  satisfaction: Record<string, number>;
  personalities?: Record<string, string>;
  parties?: Array<{
    id: string;
    role: string;
    personality: BackendPersonality;
    skill: "novice" | "skilled" | "expert";
  }>;
  transcript: BackendTranscriptEntry<Terms>[];
  analytics?: BackendAnalytics | null;
  total_input_tokens?: number;
  total_output_tokens?: number;
}

export type BackendNegotiationResult =
  | BackendResultBase<"vendor", VendorTerms>
  | BackendResultBase<"job", JobTerms>
  | BackendResultBase<"budget", BudgetTerms>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasBackendTerms(value: unknown, scenario: BackendScenario): value is BackendTerms {
  if (!isRecord(value)) return false;

  if (scenario === "budget") {
    const fieldsValid = ["eng", "mkt", "ops", "timeline"].every((field) =>
      typeof value[field] === "number" && Number.isFinite(value[field]),
    );
    const eng = value.eng;
    const mkt = value.mkt;
    const ops = value.ops;
    return fieldsValid &&
      typeof eng === "number" &&
      typeof mkt === "number" &&
      typeof ops === "number" &&
      eng + mkt + ops === 50;
  }

  if (scenario === "job") {
    return ["salary", "bonus", "start", "remote"].every((field) =>
      typeof value[field] === "number" && Number.isFinite(value[field]),
    );
  }

  return ["price", "delivery_days", "warranty_months"].every((field) =>
    typeof value[field] === "number" && Number.isFinite(value[field]),
  ) && (
    value.payment_days === undefined ||
    (typeof value.payment_days === "number" &&
      Number.isInteger(value.payment_days) &&
      value.payment_days >= 0)
  );
}

function isBackendNegotiationResult(
  value: unknown,
  expectedScenario: BackendScenario,
): value is BackendNegotiationResult {
  if (
    !isRecord(value) ||
    value.scenario !== expectedScenario ||
    !["deal", "breakdown", "deadlock"].includes(String(value.outcome)) ||
    typeof value.outcome_reason !== "string" ||
    typeof value.rounds !== "number" ||
    !isRecord(value.satisfaction) ||
    (value.personalities !== undefined &&
      (!isRecord(value.personalities) ||
        Object.values(value.personalities).some((personality) => typeof personality !== "string"))) ||
    (value.parties !== undefined &&
      (!Array.isArray(value.parties) || value.parties.some((party) =>
        !isRecord(party) ||
        typeof party.id !== "string" ||
        typeof party.role !== "string" ||
        !["aggressive", "collaborative", "risk_averse"].includes(String(party.personality)) ||
        !["novice", "skilled", "expert"].includes(String(party.skill)),
      ))) ||
    !Array.isArray(value.transcript)
  ) {
    return false;
  }

  if (
    Object.values(value.satisfaction).some((score) => typeof score !== "number") ||
    (value.final_terms !== null && !hasBackendTerms(value.final_terms, expectedScenario))
  ) {
    return false;
  }

  return value.transcript.every((entry) =>
    isRecord(entry) &&
    typeof entry.round === "number" &&
    typeof entry.speaker === "string" &&
    (entry.speaker_id === undefined || typeof entry.speaker_id === "string") &&
    typeof entry.decision === "string" &&
    typeof entry.utility === "number" &&
    typeof entry.message === "string" &&
    (entry.reasoning === undefined || typeof entry.reasoning === "string") &&
    (entry.offer === null || hasBackendTerms(entry.offer, expectedScenario)),
  );
}

function isTranscriptEntry(
  value: unknown,
  scenario: BackendScenario,
): value is BackendTranscriptEntry {
  return isRecord(value) &&
    typeof value.round === "number" &&
    typeof value.speaker === "string" &&
    (value.speaker_id === undefined || typeof value.speaker_id === "string") &&
    typeof value.decision === "string" &&
    typeof value.utility === "number" &&
    typeof value.message === "string" &&
    (value.offer === null || hasBackendTerms(value.offer, scenario));
}

function mapPartyName(name: string): string {
  const normalized = name.trim().toLowerCase();
  if (normalized === "supplier" || normalized === "vendor") return "Vendor";
  if (normalized === "buyer") return "Buyer";
  return name;
}

function mapPartyRecord<T>(record: Record<string, T>): Record<string, T> {
  return Object.fromEntries(
    Object.entries(record).map(([party, value]) => [mapPartyName(party), value]),
  );
}

function normalizeBackendResult<Scenario extends BackendScenario, Terms>(
  result: BackendResultBase<Scenario, Terms>,
): BackendResultBase<Scenario, Terms> {
  return {
    ...result,
    satisfaction: mapPartyRecord(result.satisfaction),
    personalities: mapPartyRecord(result.personalities ?? {}),
    parties: result.parties?.map((party) => ({
      ...party,
      role: mapPartyName(party.role),
    })),
    transcript: result.transcript.map((entry) => ({
      ...entry,
      speaker: mapPartyName(entry.speaker),
      reasoning: entry.reasoning ?? "",
    })),
  };
}

export function toBackendPersonality(personality: PersonalityType): BackendPersonality {
  // Personality types are now standardized to use underscore (risk_averse)
  return personality;
}

export function runBackendNegotiation(
  request: BackendNegotiationRequest,
  signal?: AbortSignal,
) : Promise<BackendNegotiationResult> {
  return apiRequest<unknown>("/api/v1/negotiate/run", {
    method: "POST",
    body: request,
    signal,
  }).then((result) => {
    if (!isBackendNegotiationResult(result, request.scenario)) {
      throw new Error(
        `FastAPI returned an outdated or invalid ${request.scenario} response. Stop and restart the backend so it loads the latest code, then click “Run again.”`,
      );
    }
    switch (result.scenario) {
      case "vendor":
        return normalizeBackendResult(result);
      case "job":
        return normalizeBackendResult(result);
      case "budget":
        return normalizeBackendResult(result);
    }
  });
}

export async function runBackendNegotiationStream(
  request: BackendNegotiationRequest,
  onTranscriptEntry: (entry: BackendTranscriptEntry) => void,
  signal?: AbortSignal,
): Promise<BackendNegotiationResult> {
  let result: BackendNegotiationResult | null = null;

  for await (const { event, data } of apiEventStream(
    "/api/v1/negotiate/run/stream",
    request,
    signal,
  )) {
    if (event === "transcript") {
      const payload = data;
      if (!isTranscriptEntry(payload, request.scenario)) {
        throw new Error("The backend sent an invalid transcript event.");
      }
      onTranscriptEntry(payload);
      continue;
    }
    if (event === "error") {
      const payload = data;
      const detail = isRecord(payload) && typeof payload.detail === "string"
        ? payload.detail
        : "The backend simulation failed.";
      throw new Error(detail);
    }
    if (event === "result") {
      const payload = data;
      if (!isBackendNegotiationResult(payload, request.scenario)) {
        throw new Error(
          `FastAPI returned an outdated or invalid ${request.scenario} response. Stop and restart the backend so it loads the latest code, then click “Run again.”`,
        );
      }
      switch (payload.scenario) {
        case "vendor":
          result = normalizeBackendResult(payload);
          break;
        case "job":
          result = normalizeBackendResult(payload);
          break;
        case "budget":
          result = normalizeBackendResult(payload);
          break;
      }
    }
  }
  if (!result) {
    throw new Error("The backend simulation stream ended without a final result.");
  }
  return result;
}
