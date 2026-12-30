"use client";
import { AnalyticsSummaryCard } from "./AnalyticsSummaryCard";
import { useEffect, useState } from "react";
import { ArrowLeft, Play } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useConfigStore } from "@/stores/config-store";
import { useUIStore } from "@/stores/ui-store";
import { SCENARIOS } from "@/engine/scenarios";
import { KIND_FORMATTERS, type PersonalityType } from "@/engine/types";
import { buildBackendScenarioConfig } from "@/lib/backendAdapter";
import { formatOutcomeReason, getOutcomeTitle } from "@/lib/backendResultPresentation";
import {
  runBackendNegotiationStream,
  toBackendPersonality,
  type BackendNegotiationRequest,
  type BackendNegotiationResult,
  type BackendTranscriptEntry,
  type BackendTerms,
} from "./backend-simulation-api";
import { saveNegotiationSession } from "@/features/sessions/session-api";

const BACKEND_ROLES = {
  vendor: { opener: "vendor", responder: "buyer" },
  job: { opener: "recruiter", responder: "candidate" },
  budget: { opener: "eng", responder: "mkt" },
} as const;

const SCENARIO_DESCRIPTIONS: Record<string, string> = {
  vendor: "Negotiate price, delivery, warranty and payment terms between a supplier and a buyer.",
  job: "The candidate, recruiter, and hiring manager negotiate salary, bonus, start date, and remote days.",
  budget: "Engineering, Marketing, and Operations divide one shared ₹50 lakh budget and agree on a timeline.",
};

function buildRequest(
  draft: ReturnType<typeof useConfigStore.getState>["draft"],
): BackendNegotiationRequest {
  const { scenarioId, roleOverrides, rounds } = draft;
  if (scenarioId !== "vendor" && scenarioId !== "job" && scenarioId !== "budget") {
    throw new Error("The backend supports the vendor, job, and budget templates only. Select a built-in scenario to continue.");
  }
  if (!Number.isInteger(rounds) || rounds < 1) {
    throw new Error("The round limit must be a positive whole number.");
  }

  const scenario = SCENARIOS[scenarioId];
  const roleIds = BACKEND_ROLES[scenarioId];
  const getPersonality = (roleId: string) => {
    const role = scenario.roles.find((candidate) => candidate.id === roleId);
    const personality: PersonalityType =
      roleOverrides?.[roleId]?.personality ?? role?.personality ?? "collaborative";
    return toBackendPersonality(personality);
  };

  const request: BackendNegotiationRequest = {
    scenario: scenarioId,
    opener_personality: getPersonality(roleIds.opener),
    responder_personality: getPersonality(roleIds.responder),
    max_rounds: rounds,
  };

  {
    const engineConfig = useConfigStore.getState().buildEngineConfig(scenario);
    const backendConfig = buildBackendScenarioConfig(engineConfig);
    const openerIndex = engineConfig.agents.findIndex((agent) => agent.id === backendConfig.opener_id);
    const responder = engineConfig.agents[(openerIndex + 1) % engineConfig.agents.length];
    const opener = engineConfig.agents[openerIndex];
    if (!opener || !responder) {
      throw new Error("The Vendor setup needs an opener and a responding seat.");
    }
    request.opener_personality = toBackendPersonality(opener.personality);
    request.responder_personality = toBackendPersonality(responder.personality);
    request.config = backendConfig;
  }

  return request;
}

function formatTerms(scenario: BackendNegotiationResult["scenario"], terms: BackendTerms) {
  const number = (value: number) => value.toLocaleString("en-IN");
  const formatIssue = (id: string, value: number) => {
    const issue = SCENARIOS[scenario].issues.find((item) => item.id === id);
    return issue ? KIND_FORMATTERS[issue.kind](value) : number(value);
  };
  const payment = terms.payment_days === undefined
    ? []
    : [[
      scenario === "job" ? "Payment days" : "Payment",
      scenario === "job"
        ? `${number(terms.payment_days)} days`
        : `${number(terms.payment_days)} days after delivery`,
    ]];

  if (scenario === "vendor") {
    return [
      ["Price", formatIssue("price", terms.price ?? 0)],
      ["Delivery", `${number(terms.delivery_days ?? 0)} days`],
      ["Warranty", `${number(terms.warranty_months ?? 0)} months`],
      ...payment,
    ];
  }
  if (scenario === "job") {
    return [
      ["Base salary", formatIssue("salary", terms.salary ?? 0)],
      ["Joining bonus", formatIssue("bonus", terms.bonus ?? 0)],
      ["Joining date", `${number(terms.start ?? 0)} weeks`],
      ["Remote days", `${number(terms.remote ?? 0)} days/week`],
    ];
  }
  if (scenario === "budget") {
    return [
      ["Engineering", terms.eng === undefined ? "Missing" : formatIssue("eng", terms.eng)],
      ["Marketing", terms.mkt === undefined ? "Missing" : formatIssue("mkt", terms.mkt)],
      ["Operations", terms.ops === undefined ? "Missing" : formatIssue("ops", terms.ops)],
      ["Timeline", terms.timeline === undefined ? "Missing" : `${number(terms.timeline)} months`],
    ];
  }
  return [];
}

export function BackendSimulationScreen() {
  const draft = useConfigStore((state) => state.draft);
  const setScreen = useUIStore((state) => state.setScreen);
  const [result, setResult] = useState<BackendNegotiationResult | null>(null);
  const [streamedTranscript, setStreamedTranscript] = useState<BackendTranscriptEntry[]>([]);
  const [thinkingSpeaker, setThinkingSpeaker] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    async function run() {
      setBusy(true);
      setError(null);
      setResult(null);
      setStreamedTranscript([]);
      setThinkingSpeaker(null);
      try {
        const request = buildRequest(draft);
        const response = await runBackendNegotiationStream(
          request,
          (entry) => {
            if (!controller.signal.aborted) {
              setStreamedTranscript((entries) => [...entries, entry]);
              if (entry.kind === "turn_assignment" && entry.assigned_party_id) {
                const assigned = request.config?.parties.find(
                  (party) => party.id === entry.assigned_party_id,
                );
                setThinkingSpeaker(assigned?.role ?? entry.assigned_party_id);
              } else if (entry.speaker_id && entry.speaker_id !== "orchestrator") {
                setThinkingSpeaker(null);
              }
            }
          },
          controller.signal,
        );
        if (!controller.signal.aborted) {
          setResult(response);

          // Save completed negotiation session to MongoDB
          try {
            await saveNegotiationSession({
              scenario: response.scenario,
              opener_personality: request.opener_personality,
              responder_personality: request.responder_personality,
              max_rounds: request.max_rounds,
              config: (request.config as unknown as Record<string, unknown>) ?? null,
              outcome: response.outcome,
              outcome_reason: response.outcome_reason,
              rounds: response.rounds,
              final_terms: (response.final_terms as unknown as Record<string, unknown>) ?? null,
              satisfaction: response.satisfaction,
              transcript: (response.transcript as unknown as Array<Record<string, unknown>>),
              analytics: (response.analytics as unknown as Record<string, unknown>) ?? null,
              parties: (response.parties ?? []).map((party) => ({
                id: party.id,
                role: party.role,
                personality: party.personality,
                skill: party.skill,
              })),
              total_input_tokens: response.total_input_tokens,
              total_output_tokens: response.total_output_tokens,
            });
          } catch {
            // Don't fail the UI if saving fails
          }
        }
      } catch (reason) {
        if (!controller.signal.aborted) {
          setError(reason instanceof Error ? reason.message : "The backend negotiation failed.");
        }
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    }

    void run();
    return () => controller.abort();
  }, [
    attempt,
    draft.deadlockN,
    draft.openingOffer,
    draft.roleOverrides,
    draft.rounds,
    draft.scenarioId,
    draft.seats,
  ]);

  const scenarioName = draft.scenarioId && draft.scenarioId in SCENARIOS
    ? SCENARIOS[draft.scenarioId].name
    : "Negotiation";
  const scenarioDescription = draft.scenarioId
    ? SCENARIO_DESCRIPTIONS[draft.scenarioId] ?? "Negotiate the terms of the selected scenario."
    : "Negotiate the terms of the selected scenario.";
  const participantIds = new Set((result?.parties ?? []).map((party) => party.id));
  const transcript = result?.transcript ?? streamedTranscript;
  const publicTranscript = transcript.filter((entry) =>
    (entry.speaker_id === "orchestrator" && Boolean(entry.kind) && entry.kind !== "turn_assignment") ||
    (entry.speaker_id
      ? !participantIds.size || participantIds.has(entry.speaker_id)
      : result?.parties?.some((party) => party.role === entry.speaker) ?? true),
  );
  const transcriptScenario = result?.scenario ??
    (draft.scenarioId === "vendor" || draft.scenarioId === "job" || draft.scenarioId === "budget"
      ? draft.scenarioId
      : "vendor");

  return (
    <section className="screen active">
      <h1 className="heading">{scenarioName}</h1>
      <p className="sub">{scenarioDescription}</p>

      {busy && (
        <Card>
          <p role="status">
            {thinkingSpeaker
              ? `Thinking: ${thinkingSpeaker}`
              : streamedTranscript.length
                ? "Preparing the next turn…"
                : "Starting negotiation…"}
          </p>
        </Card>
      )}

      {error && (
        <Card>
          <p role="alert" style={{ color: "var(--color-red)" }}>{error}</p>
          <p className="mini">Check that FastAPI is running and that the configured API URL is correct.</p>
        </Card>
      )}

      {result && (
        <>
          <div className="grid g3 backend-summary-grid">
            <Card className="backend-summary-card">
              <span className="pill info">OUTCOME</span>
              <h3>{getOutcomeTitle(result.outcome)}</h3>
              <p className="mini">{formatOutcomeReason(result.outcome, result.outcome_reason)}</p>
            </Card>
            <Card className="backend-summary-card">
              <span className="pill info">ROUNDS</span>
              <h3>{result.rounds}</h3>
            </Card>
            <Card className="backend-summary-card">
              <span className="pill info">FINAL TERMS</span>
              {result.final_terms ? (
                <div className="backend-term-list">
                  {formatTerms(result.scenario, result.final_terms).map(([label, value]) => (
                    <div className="metricline" key={label}>
                      <span>{label}</span><strong>{value}</strong>
                    </div>
                  ))}
                </div>
              ) : <p className="mini">No agreement was reached.</p>}
            </Card>
            {result.total_input_tokens !== undefined && result.total_output_tokens !== undefined && (
              <Card className="backend-summary-card">
                <span className="pill info">LLM TOKENS</span>
                <div className="backend-term-list">
                  <div className="metricline">
                    <span>Input</span><strong>{result.total_input_tokens?.toLocaleString()}</strong>
                  </div>
                  <div className="metricline">
                    <span>Output</span><strong>{result.total_output_tokens?.toLocaleString()}</strong>
                  </div>
                  <div className="metricline">
                    <span>Total</span><strong>{(result.total_input_tokens + result.total_output_tokens)?.toLocaleString()}</strong>
                  </div>
                </div>
              </Card>
            )}
          </div>

          {result.analytics?.deadlock && (
            <Card className="backend-satisfaction-card" aria-label="Deadlock and mediation status">
              <div className="metricline">
                <h3>Deadlock and mediation</h3>
                <span className={`pill ${result.analytics.deadlock.detected ? "warn" : "info"}`}>
                  {result.analytics.deadlock.detected ? "DEADLOCK DETECTED" : "NO DEADLOCK"}
                </span>
              </div>
              <div className="backend-satisfaction-list">
                <div className="metricline">
                  <span>Stalled rounds at end</span>
                  <strong>{result.analytics.deadlock.stalled_rounds}</strong>
                </div>
                <div className="metricline">
                  <span>Peak stalled rounds / trigger</span>
                  <strong>
                    {result.analytics.deadlock.stalled_rounds_peak} / {result.analytics.deadlock.threshold}
                  </strong>
                </div>
                <div className="metricline">
                  <span>Final deadlock risk</span>
                  <strong>{Math.round(result.analytics.deadlock.final_risk * 100)}%</strong>
                </div>
                {result.analytics.deadlock.interventions.map((intervention, index) => (
                  <div className="metricline" key={`${intervention.round}-${index}`}>
                    <span>
                      Round {intervention.round} · {intervention.stalled_rounds} stalled
                    </span>
                    <strong>
                      {intervention.action === "mediate" ? "Mediator intervened" : "Breakdown after deadlock"}
                    </strong>
                  </div>
                ))}
              </div>
            </Card>
          )}

          <Card className="backend-satisfaction-card">
            <h3>Party satisfaction</h3>
            {result.parties && (
              <p className="mini" aria-label="Configured party personalities">
                {result.parties.map((party) =>
                  `${party.role} · ${party.personality.replace("_", "-")} · ${party.skill}`,
                ).join("  |  ")}
              </p>
            )}
            <div className="backend-satisfaction-list">
              {Object.entries(result.satisfaction).map(([party, satisfaction]) => (
                <div className="metricline" key={party}>
                  <span>{party}</span><strong>{(satisfaction * 100).toFixed(0)}%</strong>
                </div>
              ))}
            </div>
          </Card>
          <AnalyticsSummaryCard analytics={result.analytics} />

        </>
      )}

      {publicTranscript.length > 0 && (
        <Card className="backend-run">
          <h3>Negotiation transcript</h3>
          <div className="backend-transcript" aria-live="polite">
            {publicTranscript.map((entry, index) => (
              entry.kind === "round" ? (
                <div className="backend-round-separator" key={`${entry.round}-${index}`}>
                  Round {Math.max(1, entry.round)} / {entry.max_rounds ?? result?.rounds ?? draft.rounds}
                </div>
              ) : (
              <article
                className={`backend-turn ${entry.speaker_id === "orchestrator" ? "orchestrator-event" : index === 0 || entry.speaker === publicTranscript[0]?.speaker ? "opener" : "responder"}`}
                key={`${entry.round}-${index}`}
              >
                <div className="metricline">
                  <strong>{entry.speaker_id === "orchestrator" ? "Orchestrator" : entry.speaker}</strong>
                  <span>Round {Math.max(1, entry.round)} · {entry.decision}{entry.speaker_id === "orchestrator" ? "" : ` · utility ${entry.utility.toFixed(2)}`}</span>
                </div>
                {entry.kind && entry.kind !== "system" && (
                  <span className={`pill ${entry.kind === "deadlock" ? "warn" : "info"}`}>
                    {entry.kind === "deadlock"
                      ? "DEADLOCK DETECTED"
                      : entry.kind === "mediator_analysis"
                        ? "MEDIATOR ANALYSIS"
                        : entry.kind === "mediator_recommendation"
                          ? "MEDIATOR RECOMMENDATION"
                          : "MEDIATOR EVENT"}
                  </span>
                )}
                <p>{entry.message}</p>
                {entry.offer && (
                  <p className="mini">
                    Offer: {formatTerms(transcriptScenario, entry.offer).map(([label, value]) => `${label}: ${value}`).join(" · ")}
                  </p>
                )}
                {entry.reasoning && <p className="mini">{entry.reasoning}</p>}
                {entry.deadlock_status && (
                  <p className="mini">
                    Deadlock monitor: {entry.deadlock_status.stalled_rounds} stalled round(s) /{" "}
                    {entry.deadlock_status.threshold} threshold ·{" "}
                    {Math.round(entry.deadlock_status.risk * 100)}% risk
                  </p>
                )}
              </article>
              )
            ))}
          </div>
        </Card>
      )}

      <div className="actions">
        <Button variant="ghost" onClick={() => setScreen("briefing")}>
          <ArrowLeft size={15} /> Back to setup
        </Button>
        <Button variant="primary" loading={busy} onClick={() => setAttempt((value) => value + 1)}>
          <Play size={15} /> Run again
        </Button>
      </div>
    </section>
  );
}
