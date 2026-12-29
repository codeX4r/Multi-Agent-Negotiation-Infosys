import { apiRequest } from "@/lib/api-client";
import type { PublicSessionState, SessionConfiguration } from "@/types/negotiation";

export interface StoredNegotiationSession {
  id: string;
  scenario: string;
  opener_personality: string;
  responder_personality: string;
  max_rounds: number;
  config: Record<string, unknown> | null;
  outcome: string;
  outcome_reason: string;
  rounds: number;
  final_terms: Record<string, unknown> | null;
  satisfaction: Record<string, number>;
  transcript: Array<Record<string, unknown>>;
  analytics: Record<string, unknown> | null;
  parties: Array<{ id: string; role: string; personality: string; skill: string }>;
  total_input_tokens?: number;
  total_output_tokens?: number;
  created_at: string;
  updated_at: string;
}

export function createSession(configuration: SessionConfiguration) {
  return apiRequest<PublicSessionState>("/api/v1/sessions", { method: "POST", body: configuration });
}

export function getSession(sessionId: string) {
  return apiRequest<PublicSessionState>(`/api/v1/sessions/${encodeURIComponent(sessionId)}`);
}

export function submitParticipantMessage(sessionId: string, content: string) {
  return apiRequest<PublicSessionState>(`/api/v1/sessions/${encodeURIComponent(sessionId)}/turns`, {
    method: "POST",
    body: { content }
  });
}

export function requestNextAgentTurn(sessionId: string) {
  return apiRequest<PublicSessionState>(`/api/v1/sessions/${encodeURIComponent(sessionId)}/turns/next`, {
    method: "POST",
    body: {}
  });
}

export function getSessionReport(sessionId: string) {
  return apiRequest<Record<string, unknown>>(`/api/v1/sessions/${encodeURIComponent(sessionId)}/report`);
}

export function listSessions(params?: { scenario?: string; outcome?: string; limit?: number; skip?: number }) {
  const qs = new URLSearchParams();
  if (params?.scenario) qs.set("scenario", params.scenario);
  if (params?.outcome) qs.set("outcome", params.outcome);
  if (params?.limit !== undefined) qs.set("limit", String(params.limit));
  if (params?.skip !== undefined) qs.set("skip", String(params.skip));
  const path = `/api/v1/sessions${qs.toString() ? `?${qs.toString()}` : ""}`;
  return apiRequest<StoredNegotiationSession[]>(path);
}

export type SessionSummary = Pick<StoredNegotiationSession, 'id' | 'scenario' | 'outcome' | 'rounds' | 'created_at'> & {
  message_count: number;
};

export function countSessions() {
  return apiRequest<number>("/api/v1/sessions/count");
}

export function getSessionSummaries(skip: number, limit: number) {
  return apiRequest<SessionSummary[]>(`/api/v1/sessions/summaries?skip=${skip}&limit=${limit}`);
}

export function getSavedSession(id: string) {
  return apiRequest<StoredNegotiationSession>(`/api/v1/sessions/${encodeURIComponent(id)}`);
}

export function saveNegotiationSession(payload: {
  scenario: string;
  opener_personality: string;
  responder_personality: string;
  max_rounds: number;
  config: Record<string, unknown> | null;
  outcome: string;
  outcome_reason: string;
  rounds: number;
  final_terms: Record<string, unknown> | null;
  satisfaction: Record<string, number>;
  transcript: Array<Record<string, unknown>>;
  analytics: Record<string, unknown> | null;
  parties: Array<{ id: string; role: string; personality: string; skill: string }>;
  total_input_tokens?: number;
  total_output_tokens?: number;
}) {
  return apiRequest<StoredNegotiationSession>("/api/v1/sessions", {
    method: "POST",
    body: payload,
  });
}

export function deleteSession(sessionId: string) {
  return apiRequest<void>(`/api/v1/sessions/${encodeURIComponent(sessionId)}`, { method: "DELETE" });
}
