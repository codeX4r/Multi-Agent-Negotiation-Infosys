"use client";
import { DeadlockModal, type DeadlockAction, type DeadlockModalData } from '@/features/arena/DeadlockModal';
import { createElement } from 'react';

import { useEffect, useRef, useCallback, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  createSimulation,
  type Simulation,
  type SessionDraft,
} from "@/engine/simulation";
import type {
  TranscriptEntry,
  Agent,
  ToneResult,
  SimulationState,
  Scenario,
} from "@/engine/types";
import { useUIStore } from "@/stores/ui-store";
import { useConfigStore } from "@/stores/config-store";
import { useSessionStore } from "@/stores/session-store";
import { getScenario } from "@/engine/scenarios";
import { computeFrontendAnalytics, persistPracticeSession } from "@/engine/analytics";
import {
  adaptBackendTranscriptEntry,
  buildBackendScenarioConfig,
  getProgressiveStateFromTranscript,
  runBackendScenarioNegotiation,
  adaptBackendResult,
  mapUIScenarioToBackend,
  getBackendWording,
  BackendUnavailableError,
  runBackendNegotiationStep,
  runBackendMediation,
  checkBackendDeadlock,
  analyzeBackendNegotiation,
  classifyBackendMessageIntent,
  toBackendIssueValues,
  toEngineIssueValues,
  type BackendArenaUpdate,
  type BackendScenario,
  type WordingRequest,
  type WordingResponse,
} from "@/lib/backendAdapter";
import {
  computeConcessionLines,
  computeStanceBars,
  computeZopaOverlap,
  computeAgreementLikelihood,
} from "@/engine/orchestrator";
import { getOffTopicResponse } from "@/lib/offTopicResponse";
import { CLIMATES, clamp, r2 } from "@/engine/types";
import type { BackendRoundMetrics } from "@/lib/backendAdapter";


let activeSim: Simulation | null = null;

function backendAgentUtility(agent: Agent, terms: Record<string, number>): number {
  let total = 0;
  for (const [issueId, preference] of Object.entries(agent.prefs)) {
    const weight = agent.w[issueId] ?? preference.w;
    const value = terms[issueId];
    if (!weight || !Number.isFinite(value)) continue;
    const span = preference.ideal - preference.reserve;
    const score = span === 0
      ? 1
      : clamp((value - preference.reserve) / span, 0, 1);
    total += weight * score;
  }
  return clamp(total, 0, 1);
}

function parseOfferKey(value: string | null | undefined): Record<string, number> | null {
  if (!value) return null;
  const parsed: unknown = JSON.parse(value);
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    Array.isArray(parsed) ||
    Object.values(parsed).some(
      (term) => typeof term !== 'number' || !Number.isFinite(term),
    )
  ) {
    throw new Error('The saved deadlock offer state is invalid.');
  }
  return parsed as Record<string, number>;
}

function clearPendingTurn() {
  const session = useSessionStore.getState();
  const id = session.currentSpeaker;
  if (id && session.agentStates.get(id)?.lastDecision === 'thinking') {
    session.updateAgentState(id, { lastDecision: null });
    session.setCurrentSpeaker(null);
  }
}

export function useSimulation() {
  const simRef = useRef<Simulation | null>(activeSim);
  const isLoopingRef = useRef(false);
  const [backendPhase, setBackendPhase] = useState('');
  const [isInitialized, setIsInitialized] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ui = useUIStore(
    useShallow((s) => ({
      mindReveal: s.mindReveal,
      arenaPaused: s.arenaPaused,
      arenaPlaying: s.arenaPlaying,
      simulationSpeed: s.simulationSpeed,
      setArenaPlaying: s.setArenaPlaying,
      setArenaPaused: s.setArenaPaused,
      showToast: s.showToast,
      setScreen: s.setScreen,
    }))
  );

  const buildEngineConfig = useConfigStore((s) => s.buildEngineConfig);

  const session = useSessionStore(
    useShallow((s) => ({
      setEngineState: s.setEngineState,
      setBackendAnalytics: s.setBackendAnalytics,
      setTokenUsage: s.setTokenUsage,
      setTranscript: s.setTranscript,
      appendTranscript: s.appendTranscript,
      setTableOffer: s.setTableOffer,
      setConcessionLines: s.setConcessionLines,
      setStanceBars: s.setStanceBars,
      setZopaOverlap: s.setZopaOverlap,
      setDeadlockRisk: s.setDeadlockRisk,
      setDeadlockStalled: s.setDeadlockStalled,
      setAgreementLikelihood: s.setAgreementLikelihood,
      updateAgentState: s.updateAgentState,
      setInnerVoiceText: s.setInnerVoiceText,
      setCurrentSpeaker: s.setCurrentSpeaker,
      replayPlaying: s.replayPlaying,
      setReplayTurn: s.setReplayTurn,
      setReplayPlaying: s.setReplayPlaying,
      setReplayPerspective: s.setReplayPerspective,
      replaySession: s.replaySession,
      setReplaySession: s.setReplaySession,
      forkedFrom: s.forkedFrom,
      setForkedFrom: s.setForkedFrom,
      reset: s.reset,
    }))
  );

  // Initialize simulation
  const initialize = useCallback(
    async (draft?: SessionDraft) => {
      try {
        setError(null);
        if (
          session.forkedFrom !== null &&
          activeSim?.getState()?.forkedFrom === session.forkedFrom
        ) {
          simRef.current = activeSim;
          setIsInitialized(true);
          session.setForkedFrom(null);
          return activeSim;
        }
        session.reset()
        const sim = createSimulation();
        activeSim = sim;
        simRef.current = sim;

        // Convert config draft to SessionDraft for buildEngineConfig
        const configDraft = useConfigStore.getState().draft;
        const sessionDraft: SessionDraft = {
          scenarioId: configDraft.scenarioId || 'vendor',
          mode: configDraft.mode || 'simulation',
          seats: configDraft.seats && configDraft.seats.length ? configDraft.seats : ['buyer', 'vendor', 'finance'],
          human: configDraft.human,
          climate: configDraft.climate || 'volatile',
          eventFreq: configDraft.eventFreq ?? 2,
          rounds: configDraft.rounds || 12,
          deadlockN: configDraft.deadlockN || 3,
          backdrop: configDraft.backdrop || 'tradefloor',
          roles: configDraft.roles || ['timekeeper', 'mediator', 'enforcer', 'injector', 'auditor'],
          autonomy: configDraft.autonomy ?? 2,
          roleOverrides: configDraft.roleOverrides,
          openingOffer: configDraft.openingOffer,
        };

        const engineConfig = buildEngineConfig(draft || sessionDraft);
        if (!engineConfig) {
          throw new Error("Invalid configuration");
        }

        const isBuiltInBackendScenario = [
          'vendor',
          'job',
          'budget',
          'vendor_pricing',
          'job_offer',
          'project_budget',
        ].includes(engineConfig.scenario);
        const isSimMode = engineConfig.mode === 'simulation' && isBuiltInBackendScenario;
        const useBackendAgentTurns = engineConfig.mode === 'practice' && isBuiltInBackendScenario;
        const backendScenario: BackendScenario | null = isBuiltInBackendScenario
          ? engineConfig.scenario === 'vendor' || engineConfig.scenario === 'job' || engineConfig.scenario === 'budget'
            ? engineConfig.scenario
            : mapUIScenarioToBackend(
              engineConfig.scenario as 'vendor_pricing' | 'job_offer' | 'project_budget'
            )
          : null;
        const backendConfig = useBackendAgentTurns && backendScenario
          ? buildBackendScenarioConfig({ ...engineConfig, scenario: backendScenario })
          : null;
        if (backendConfig && backendScenario) {
          engineConfig.openingOffer = undefined;
        }

        // Set up hooks - minimal for simulation mode (backend runs negotiation)
        sim.setHooks({
          onThinking: async (agent: Agent) => {
            if (isSimMode) return; // Backend handles thinking display
            session.setCurrentSpeaker(agent.id);
            session.updateAgentState(agent.id, { lastDecision: "thinking" });
            document.getElementById(`seat-${agent.id}`)?.querySelector('.bubble')?.classList.remove('show');
          },
          onTurn: (entry: TranscriptEntry) => {
            if (isSimMode) return; // Backend transcript played by playBackendTranscript
            const currentSim = simRef.current || activeSim;
            const committedTranscript = currentSim?.getTranscript() ?? [];
            session.setTranscript([...committedTranscript]);

            // Update current speaker and show bubble
            if (entry.by !== "orchestrator") {
              session.setCurrentSpeaker(entry.by);
              const seatEl = document.getElementById(`seat-${entry.by}`);
              const bubble = seatEl?.querySelector('.bubble');
              if (seatEl && bubble) {
                document.querySelectorAll('.seat').forEach(s => s.classList.remove('speaking', 'waiting'));
                seatEl.classList.add('speaking');
                bubble.className = 'bubble show';
                bubble.textContent = entry.text && entry.text.length > 120 ? entry.text.slice(0, 117) + '…' : (entry.text || '');
                const speed = useUIStore.getState().simulationSpeed;
                setTimeout(() => {
                  bubble.classList.remove('show');
                  seatEl.classList.remove('speaking');
                }, 2600 / Math.min(2, speed || 1));
              }
            }

            // Update table offer
            if (entry.x) {
              session.setTableOffer({
                by: entry.by,
                x: entry.x,
                round: entry.round,
                turn: entry.turn,
              });
            }

            // Update agent state
            if (entry.by !== "orchestrator") {
              const agent = currentSim
                ?.getState()
                ?.agents.find((candidate) => candidate.id === entry.by);
              if (agent) {
                session.updateAgentState(agent.id, {
                  lastDecision: entry.decision || "message",
                  currentTone: entry.tone || "neutral",
                });
              }
            }

            // Update metrics
            const state = currentSim?.getState();
            if (state) {
              session.setEngineState(state);
              // Compute and set derived metrics
              const scenario = getScenario(state.scenario);
              session.setConcessionLines(computeConcessionLines(state, scenario));
              session.setStanceBars(computeStanceBars(state, scenario));
              session.setZopaOverlap(computeZopaOverlap(state, scenario));
              session.setDeadlockRisk(state.deadlock.risk);
              session.setDeadlockStalled(state.deadlock.stalled);
              session.setAgreementLikelihood(computeAgreementLikelihood(state, scenario));
            }
          },
          onUpdate: () => {
            if (isSimMode) return; // Backend handles state updates
            const currentSim = simRef.current || activeSim;
            const state = currentSim?.getState();
            if (state) {
              session.setTranscript([...state.transcript]);
              session.setEngineState(state);
              // Compute and set derived metrics
              const scenario = getScenario(state.scenario);
              session.setConcessionLines(computeConcessionLines(state, scenario));
              session.setStanceBars(computeStanceBars(state, scenario));
              session.setZopaOverlap(computeZopaOverlap(state, scenario));
              session.setDeadlockRisk(state.deadlock.risk);
              session.setDeadlockStalled(state.deadlock.stalled);
              session.setAgreementLikelihood(computeAgreementLikelihood(state, scenario));
            }
          },
          onHumanTurn: (agent: Agent) => {
            if (isSimMode) return; // No human turns in simulation mode
            session.setCurrentSpeaker(agent.id);
            session.updateAgentState(agent.id, { lastDecision: "your-turn" });
            // Focus composer input
            setTimeout(() => {
              const input = document.getElementById("msginput");
              input?.focus();
            }, 60);
          },
          agentTurn: useBackendAgentTurns && backendScenario && backendConfig
            ? async (agent, state) => {
              const participantIds = new Set(state.agents.map((candidate) => candidate.id));
              const transcript = state.transcript
                .filter((entry) =>
                  participantIds.has(entry.by) ||
                  (entry.by === 'orchestrator' &&
                    (Boolean(entry.x) || entry.kind === 'mediator_analysis')),
                )
                .map((entry) => ({
                round: entry.round,
                speaker: entry.kind === 'mediator_analysis' || entry.kind === 'mediator_recommendation'
                  ? 'Mediator'
                  : entry.name,
                speaker_id: entry.by,
                decision: entry.decision ?? (entry.kind === 'walk' ? 'walk' : (entry.x ? 'counter' : 'message')),
                message: entry.text,
                offer: entry.x
                  ? toBackendIssueValues(entry.x, backendScenario)
                  : null,
                human: entry.human ?? false,
                }));
              const effectiveConfig = state.maxRounds > backendConfig.rounds_limit
                ? { ...backendConfig, rounds_limit: state.maxRounds }
                : backendConfig;
              const response = await runBackendNegotiationStep({
                scenario: backendScenario,
                config: effectiveConfig,
                current_round: state.table ? state.round : state.turnCount === 0 ? 0 : state.round,
                table: state.table
                  ? toBackendIssueValues(state.table.x, backendScenario)
                  : null,
                transcript_so_far: transcript,
                acting_party_id: agent.id,
              });
              if (response.token_usage) {
                const prev = useSessionStore.getState().tokenUsage ?? { input: 0, output: 0 };
                useSessionStore.getState().setTokenUsage({
                  input: prev.input + (response.token_usage.input_tokens ?? 0),
                  output: prev.output + (response.token_usage.output_tokens ?? 0),
                });
              }
              return {
                decision: response.decision,
                offer: response.offer
                  ? toEngineIssueValues(response.offer, backendScenario)
                  : null,
                message: response.message,
                reasoning: response.reasoning,
              };
            }
            : undefined,
          deadlockCheck: useBackendAgentTurns && backendScenario && backendConfig
            ? async (state) => {
              const previousTerms = parseOfferKey(state.deadlock.lastOfferKey);
              const repeatedOffer = state.offers.length >= 3 &&
                JSON.stringify(state.offers.at(-1)!.x) ===
                JSON.stringify(state.offers.at(-3)!.x);
              const response = await checkBackendDeadlock({
                scenario: backendScenario,
                config: backendConfig,
                current_round: Math.max(1, state.round - 1),
                table: state.table
                  ? toBackendIssueValues(state.table.x, backendScenario)
                  : null,
                table_by: state.table?.by ?? null,
                previous_table: previousTerms
                  ? toBackendIssueValues(previousTerms, backendScenario)
                  : null,
                stalled_rounds: state.deadlock.stalled,
                last_progress_score: state.deadlock.lastProgressScore ?? null,
                accepts: [...state.accepts],
                last_accepts: [...(state.deadlock.lastAccepts ?? [])],
                repeated_offer: repeatedOffer,
              });
              return {
                stalledRounds: response.stalled_rounds,
                risk: response.risk,
                progressScore: response.progress_score,
                meaningfulProgress: response.meaningful_progress,
                detected: response.detected,
              };
            }
            : undefined,
          mediatorTurn: useBackendAgentTurns && backendScenario && backendConfig
            ? async (state) => {
              const transcript = state.transcript.map((entry) => ({
                round: entry.round,
                speaker: entry.name,
                speaker_id: entry.by,
                decision: entry.decision ??
                  (entry.kind === 'walk'
                    ? 'walk'
                    : entry.x
                      ? 'counter'
                      : 'message'),
                message: entry.text,
                offer: entry.x
                  ? toBackendIssueValues(entry.x, backendScenario)
                  : null,
                human: entry.human ?? false,
                kind: entry.kind,
              }));
              const effectiveConfig = state.maxRounds > backendConfig.rounds_limit
                ? { ...backendConfig, rounds_limit: state.maxRounds }
                : backendConfig;
              const response = await runBackendMediation({
                scenario: backendScenario,
                config: effectiveConfig,
                current_round: state.round,
                table: state.table
                  ? toBackendIssueValues(state.table.x, backendScenario)
                  : null,
                transcript_so_far: transcript,
              });
              if (response.token_usage) {
                const prev = useSessionStore.getState().tokenUsage ?? { input: 0, output: 0 };
                useSessionStore.getState().setTokenUsage({
                  input: prev.input + (response.token_usage.input_tokens ?? 0),
                  output: prev.output + (response.token_usage.output_tokens ?? 0),
                });
              }
              return {
                terms: toEngineIssueValues(response.terms, backendScenario),
                analysis: response.analysis,
                reasoning: response.reasoning,
                tokenUsage: {
                  input: response.token_usage?.input_tokens ?? 0,
                  output: response.token_usage?.output_tokens ?? 0,
                },
              };
            }
            : undefined,
          onModal: async (type, data) => {
            if (type === "deadlock") {
              const sessionState = useSessionStore.getState();
              const modalData: DeadlockModalData = {
                canExtend: Boolean(data?.canExtend),
                stalled: typeof data?.stalled === "number" ? data.stalled : sessionState.deadlockStalled,
                deadlockThreshold: typeof data?.deadlockN === "number" ? data.deadlockN : (configDraft.deadlockN || 3),
                risk: typeof data?.risk === "number" ? data.risk : sessionState.deadlockRisk,
                round: typeof data?.round === "number" ? data.round : undefined,
                maxRounds: typeof data?.maxRounds === "number" ? data.maxRounds : undefined,
              };
              return new Promise<DeadlockAction>((resolve) => {
                let settled = false;
                const finish = (choice: DeadlockAction) => {
                  if (settled) return;
                  settled = true;
                  useUIStore.getState().closeModal();
                  resolve(choice);
                };
                useUIStore.getState().openModal(
                  createElement(DeadlockModal, { data: modalData, onChoice: finish }),
                  false,
                );
              });
            }
            return "extend";
          },
          onEnd: (status: import('@/engine/types').SessionStatus) => {
            useUIStore.getState().setArenaPlaying(false);
            const finalSim = simRef.current || activeSim;
            const finalState = finalSim?.getState();
            if (finalState && !isSimMode) {
              const resolvedScenario = useConfigStore.getState().getResolvedScenario(finalState.scenario);
              const fallbackAnalytics = resolvedScenario
                ? computeFrontendAnalytics(finalState, resolvedScenario)
                : null;
              if (fallbackAnalytics) {
                useSessionStore.getState().setBackendAnalytics(fallbackAnalytics);
              }
              if (backendScenario && backendConfig) {
                const finalTerms =
                  status === "deal" && finalState.table
                    ? toBackendIssueValues(finalState.table.x, backendScenario)
                    : null;
                analyzeBackendNegotiation({
                  scenario: backendScenario,
                  config: backendConfig,
                  final_terms: finalTerms,
                }).then((remoteAnalytics) => {
                  const chosen = remoteAnalytics ?? fallbackAnalytics;
                  if (chosen) {
                    useSessionStore.getState().setBackendAnalytics(chosen);
                  }
                  if (resolvedScenario) {
                    void persistPracticeSession(finalState, resolvedScenario, chosen);
                  }
                });
              } else if (resolvedScenario) {
                void persistPracticeSession(finalState, resolvedScenario, fallbackAnalytics);
              }
            }
            if (status === "deal") {
              ui.showToast("Deal reached! Opening the outcome report...");
              setTimeout(() => {
                ui.setScreen("outcome");
              }, 2200);
            } else if (status === "breakdown") {
              ui.showToast("No deal. Opening the outcome report...");
              setTimeout(() => {
                ui.setScreen("outcome");
              }, 2200);
            }
          },
          rephrase: async (agent: Agent, info: import('@/engine/types').RephraseInfo) => {
            // Get current state to build the request
            const sim = simRef.current || activeSim;
            const state = sim?.getState();
            if (!state) return null;

            const draft = useConfigStore.getState().draft;
            const scenarioMap: Record<string, 'vendor' | 'job' | 'budget'> = {
              vendor_pricing: 'vendor',
              job_offer: 'job',
              project_budget: 'budget',
            };
            const backendScenario = scenarioMap[draft.scenarioId || 'vendor_pricing'];

            if (!backendScenario) return null;

            // Build transcript for request
            const participantIds = new Set(state.agents.map((candidate) => candidate.id));
            const transcript = state.transcript
              .filter((entry) => participantIds.has(entry.by))
              .map(entry => ({
              speaker: entry.name,
              message: entry.text,
              offer: entry.x || null,
              decision: entry.decision || 'message',
              round: entry.round,
              deal_reached: entry.kind === 'deal',
              }));

            // Build current offer from table
            const currentOffer = state.table?.x || null;

            // Build target, walk_away, weights from agent prefs
            const target: Record<string, number> = {};
            const walk_away: Record<string, number> = {};
            const weights: Record<string, number> = {};
            for (const [issueId, pref] of Object.entries(agent.prefs)) {
              target[issueId] = pref.ideal;
              walk_away[issueId] = pref.reserve;
              weights[issueId] = agent.w[issueId] || pref.w;
            }

            const request: WordingRequest = {
              agent: {
                id: agent.id,
                role: agent.name,
                personality: agent.personality as 'aggressive' | 'collaborative' | 'risk_averse',
                skill: agent.skill,
                wants_higher_price: agent.name.toLowerCase().includes('vendor') || agent.name.toLowerCase().includes('supplier') || agent.name.toLowerCase().includes('seller'),
                target,
                walk_away,
                weights,
              },
              scenario: backendScenario,
              decision: info.decision,
              current_offer: currentOffer,
              transcript,
              round_number: state.round,
              max_rounds: state.maxRounds,
              deal_reached: info.decision === 'accept' && state.table != null &&
                state.agents.filter(a => a.id !== state.table!.by).every(a => state.accepts.includes(a.id)) || undefined,
              approved_terms: info.decision === 'counter' ? info.terms as any : undefined,
            };

            try {
              const response = await getBackendWording(request);
              return response.message;
            } catch {
              // Fallback to template message
              return null;
            }
          },
        });

        await sim.init(engineConfig);
        activeSim = sim;
        simRef.current = sim;

        const initialState = sim.getState();
        if (initialState) {
          session.setEngineState(initialState);
          session.setTranscript(initialState.transcript);
          session.setTableOffer(initialState.table);
          session.setCurrentSpeaker(initialState.table?.by ?? null);
          // Compute initial metrics
          const scenario = getScenario(initialState.scenario);
          session.setConcessionLines(computeConcessionLines(initialState, scenario));
          session.setStanceBars(computeStanceBars(initialState, scenario));
          session.setZopaOverlap(computeZopaOverlap(initialState, scenario));
          session.setDeadlockRisk(initialState.deadlock.risk);
          session.setDeadlockStalled(initialState.deadlock.stalled);
          session.setAgreementLikelihood(computeAgreementLikelihood(initialState, scenario));
          session.setInnerVoiceText(
            isSimMode
              ? 'Negotiation in progress. Notes on each move will appear here.'
              : 'Coaching notes appear here. Press Hint whenever you want one.'
          );
        }



        setIsInitialized(true);
        return sim;

      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : "Failed to initialize simulation";
        setError(msg);
        ui.showToast(msg);
        throw err;
      }
    },
    [ui, session, buildEngineConfig],
  );

  // Main simulation loop - runs backend negotiation and plays back transcript
  const runLoop = useCallback(async (force = false) => {
    const sim = simRef.current;
    const state = sim?.getState();

    if (!state || (state.status !== "running" && !force) || isLoopingRef.current) return;
    if (!force && !useUIStore.getState().arenaPlaying && !session.replayPlaying) return;

    isLoopingRef.current = true;

    try {
      const draft = useConfigStore.getState().draft;

      // Build backend config from engine config
      const engineConfig = useConfigStore.getState().buildEngineConfig(draft);
      if (!engineConfig) {
        throw new Error("Invalid configuration");
      }

      const isBuiltInBackend = [
        'vendor',
        'job',
        'budget',
        'vendor_pricing',
        'job_offer',
        'project_budget',
      ].includes(engineConfig.scenario);

      if (!isBuiltInBackend || engineConfig.mode === 'practice') {
        ui.setArenaPlaying(true);
        ui.setArenaPaused(false);
        session.setBackendAnalytics(null);

        while (true) {
          const cur = sim?.getState();
          if (!cur || cur.status !== 'running' || cur.blocked) break;
          if (useUIStore.getState().arenaPaused) {
            await new Promise((resolve) => {
              const timer = setInterval(() => {
                if (!useUIStore.getState().arenaPaused) {
                  clearInterval(timer);
                  resolve(true);
                }
              }, 100);
            });
          }
          if (!useUIStore.getState().arenaPlaying && !force) break;
          const stepped = await sim!.step();
          const nextState = sim!.getState();
          if (nextState) {
            session.setEngineState({ ...nextState });
          }
          if (!stepped || !nextState || nextState.status !== 'running') break;
          const speed = useUIStore.getState().simulationSpeed || 1;
          await new Promise((r) => setTimeout(r, Math.max(200, 750 / speed)));
        }
        return;
      }

      // Map UI scenario ID to backend canonical ID
      let backendScenario: 'vendor' | 'job' | 'budget';
      if (engineConfig.scenario === 'vendor' || engineConfig.scenario === 'job' || engineConfig.scenario === 'budget') {
        backendScenario = engineConfig.scenario;
      } else {
        backendScenario = mapUIScenarioToBackend(
          engineConfig.scenario as 'vendor_pricing' | 'job_offer' | 'project_budget'
        );
      }

      const backendConfig = buildBackendScenarioConfig({
        ...engineConfig,
        scenario: backendScenario,
      });

      ui.setArenaPlaying(true);
      ui.setArenaPaused(false);

      setBackendPhase(`Round 1/${backendConfig.rounds_limit}`);
      let backendResult: Awaited<ReturnType<typeof runBackendScenarioNegotiation>>;
      let streamedEntryCount = 0;
      let lastMetricsRound = -1;
      const participantIds = new Set(engineConfig.agents.map((agent) => agent.id));
      const updateProgressiveState = (metrics?: BackendRoundMetrics) => {
        const store = useSessionStore.getState();
        const transcript = store.transcript;
        const progressive = getProgressiveStateFromTranscript(
          transcript,
          engineConfig.agents,
        );
        const baseState = store.engineState ?? state;
        const latestDeadlockEntry = [...transcript]
          .reverse()
          .find((entry) => entry.deadlockStatus)?.deadlockStatus;
        const stalled = metrics?.stalled_rounds ??
          latestDeadlockEntry?.stalledRounds ??
          baseState.deadlock.stalled;
        const risk = metrics?.risk ??
          latestDeadlockEntry?.risk ??
          baseState.deadlock.risk;
        const deadlockStatus: SimulationState['deadlock']['status'] = metrics?.status === 'mediating'
          ? 'mediating'
          : metrics?.detected || latestDeadlockEntry?.detected
            ? 'deadlock'
            : stalled > 0
              ? 'stalled'
              : 'progressing';
        const appendRisk = metrics !== undefined && metrics.round > lastMetricsRound;
        if (metrics) lastMetricsRound = Math.max(lastMetricsRound, metrics.round);
        const detections = [...(baseState.deadlock.detections ?? [])];
        if (
          metrics?.detected &&
          !detections.some((detection) => detection.round === metrics.round)
        ) {
          detections.push({
            round: metrics.round,
            stalledRounds: metrics.stalled_rounds,
            threshold: metrics.threshold,
            risk: metrics.risk,
            resolution: 'pending',
          });
        }
        const deadlock = {
          ...baseState.deadlock,
          stalled,
          risk,
          status: deadlockStatus,
          lastRoundMadeProgress: metrics?.meaningful_progress ??
            baseState.deadlock.lastRoundMadeProgress,
          riskHist: appendRisk
            ? [...baseState.deadlock.riskHist, risk]
            : baseState.deadlock.riskHist,
          detections,
        };
        const latestPressure = [...transcript]
          .reverse()
          .find((entry) => entry.climatePressure !== undefined)?.climatePressure;
        const pressure = metrics?.climate_pressure ??
          latestPressure ??
          baseState.pressure;
        const offers = progressive.offers;
        const uHist = offers.map((offer) => ({
          turn: offer.turn,
          round: offer.round,
          u: Object.fromEntries(engineConfig.agents.map((agent) => [
            agent.id,
            backendAgentUtility(agent, offer.x),
          ])),
          risk,
          x: offer.x,
          by: offer.by,
        }));
        const events = transcript.flatMap((entry) =>
          entry.kind === 'event' && entry.event
            ? [{ id: entry.event.id, round: entry.round }]
            : [],
        );
        const currentRoundTurns = transcript.filter((entry) =>
          entry.round === progressive.round && participantIds.has(entry.by),
        ).length;
        const lastEntry = transcript.at(-1);
        const nextState: SimulationState = {
          ...baseState,
          round: progressive.round,
          turnIdx: Math.min(currentRoundTurns, Math.max(0, engineConfig.agents.length - 1)),
          turnCount: transcript.length,
          offers,
          table: progressive.table,
          accepts: progressive.accepts,
          transcript,
          uHist,
          deadlock,
          pressure,
          pressureBump: pressure - CLIMATES[baseState.climate].pressure,
          events,
          usedEvents: events.map((event) => event.id),
          status: lastEntry?.kind === 'deal'
            ? 'deal'
            : lastEntry?.kind === 'breakdown'
              ? 'breakdown'
              : 'running',
        };
        store.setEngineState(nextState);
        store.setTableOffer(progressive.table);
        store.setDeadlockRisk(deadlock.risk);
        store.setDeadlockStalled(deadlock.stalled);
        for (const agent of engineConfig.agents) {
          store.updateAgentState(agent.id, {
            accepted: progressive.accepts.includes(agent.id),
          });
        }
        const scenario = getScenario(backendScenario);
        store.setConcessionLines(computeConcessionLines(nextState, scenario));
        store.setStanceBars(computeStanceBars(nextState, scenario));
        store.setZopaOverlap(computeZopaOverlap(nextState, scenario));
        store.setAgreementLikelihood(computeAgreementLikelihood(nextState, scenario));
      };
      try {
        backendResult = await runBackendScenarioNegotiation(
          backendScenario,
          backendConfig,
          undefined,
          (backendEntry, emittedAtMs) => {
            const uiStarted = performance.now();
            const entry = adaptBackendTranscriptEntry(
              backendEntry,
              streamedEntryCount++,
              backendScenario,
              engineConfig.agents,
            );
            if (!entry) return;
            session.appendTranscript(entry);
            if (entry.kind === 'turn_assignment' && entry.assignedPartyId) {
              document.querySelectorAll('.seat .bubble.show').forEach((bubble) => {
                bubble.classList.remove('show');
                bubble.textContent = '';
              });
              const assigned = engineConfig.agents.find(
                (agent) => agent.id === entry.assignedPartyId,
              );
              session.setCurrentSpeaker(entry.assignedPartyId);
              session.updateAgentState(entry.assignedPartyId, { lastDecision: 'thinking' });
              setBackendPhase(`Thinking: ${assigned?.name ?? entry.name}`);
            } else if (entry.kind === 'round') {
              session.setCurrentSpeaker(null);
              setBackendPhase(
                `Round ${entry.round}/${entry.maxRounds ?? backendConfig.rounds_limit}`,
              );
            } else if (entry.by !== 'orchestrator') {
              session.setCurrentSpeaker(entry.by);
              setBackendPhase(`Last turn: ${entry.name}`);
            }
            updateProgressiveState();
            if (entry.kind !== 'turn_assignment' && entry.by !== 'orchestrator') {
              session.updateAgentState(entry.by, {
                lastDecision: entry.decision || 'message',
              });
              const bubble = document.querySelector(`#seat-${CSS.escape(entry.by)} .bubble`);
              if (bubble) {
                bubble.textContent = entry.text;
                bubble.classList.add('show');
              }
            }
            if (emittedAtMs !== undefined) {
              console.info('[SIMULATION STREAM UI]', {
                scenario: backendScenario,
                round: entry.round,
                uiDelayMs: Math.max(0, Date.now() - emittedAtMs),
                handlerMs: performance.now() - uiStarted,
              });
            }
          },
          undefined,
          (metrics: BackendRoundMetrics) => {
            updateProgressiveState(metrics);
            if (metrics.emitted_at_ms) {
              console.info('[SIMULATION ROUND UI]', {
                scenario: backendScenario,
                round: metrics.round,
                status: metrics.status,
                uiDelayMs: Math.max(0, Date.now() - metrics.emitted_at_ms),
              });
            }
          },
        );
      } catch (error) {
        if (!(error instanceof BackendUnavailableError)) throw error;

        ui.showToast('The backend is not running, so this is an offline game without live AI. Start the backend and begin a new session for AI agents.');
        setBackendPhase('Running local simulation…');
        clearPendingTurn();
        session.setTranscript([]);
        session.setTableOffer(null);
        session.setCurrentSpeaker(null);
        session.setBackendAnalytics(null);
        session.setTokenUsage(null);

        while (true) {
          const currentState = sim?.getState();
          if (!currentState || currentState.status !== 'running' || currentState.blocked) break;
          if (useUIStore.getState().arenaPaused) {
            await new Promise((resolve) => {
              const timer = setInterval(() => {
                if (!useUIStore.getState().arenaPaused) {
                  clearInterval(timer);
                  resolve(true);
                }
              }, 100);
            });
          }
          if (!useUIStore.getState().arenaPlaying) break;
          if (!sim) break;

          const stepped = await sim.step();
          const nextState = sim.getState();
          if (nextState) {
            session.setTranscript([...nextState.transcript]);
            session.setEngineState({ ...nextState });
            session.setTableOffer(nextState.table);
            session.setCurrentSpeaker(nextState.transcript.at(-1)?.by ?? null);

            const scenario = getScenario(nextState.scenario);
            session.setConcessionLines(computeConcessionLines(nextState, scenario));
            session.setStanceBars(computeStanceBars(nextState, scenario));
            session.setZopaOverlap(computeZopaOverlap(nextState, scenario));
            session.setDeadlockRisk(nextState.deadlock.risk);
            session.setDeadlockStalled(nextState.deadlock.stalled);
            session.setAgreementLikelihood(computeAgreementLikelihood(nextState, scenario));

            if (nextState.status !== 'running') {
              session.setBackendAnalytics(computeFrontendAnalytics(nextState, scenario));
            }
          }
          if (!stepped || !nextState || nextState.status !== 'running') break;
          // Without a network round trip the whole game would finish in about a second.
          const speed = useUIStore.getState().simulationSpeed || 1;
          await new Promise((resolve) => setTimeout(resolve, Math.max(400, 1800 / speed)));
        }
        return;
      }

      // Play back the transcript progressively
      const update = adaptBackendResult(backendResult, state, engineConfig.agents);
      session.setBackendAnalytics(update.analytics ?? null);
      // Store token usage from the backend response
      if (update.totalInputTokens !== undefined && update.totalOutputTokens !== undefined) {
        session.setTokenUsage({
          input: update.totalInputTokens,
          output: update.totalOutputTokens,
        });
      } else {
        session.setTokenUsage(null);
      }
      // Base state carries the UI scenario id; getScenario needs the canonical id
      update.state.scenario = backendScenario;
      setBackendPhase('Finalizing negotiation…');
      await playBackendTranscript(
        update,
        engineConfig.agents,
        session,
        ui,
        true,
      );

    } catch (err) {
      const msg = err instanceof Error ? err.message : "Backend negotiation failed";
      ui.showToast(msg);
      console.error(err);
    } finally {
      clearPendingTurn();
      if (useConfigStore.getState().draft.mode === 'simulation') {
        document.querySelectorAll('.seat .bubble.show').forEach((bubble) => {
          bubble.classList.remove('show');
          bubble.textContent = '';
        });
        session.setCurrentSpeaker(null);
      }
      setBackendPhase('');
      isLoopingRef.current = false;
      useUIStore.getState().setArenaPlaying(false);
    }
  }, [session, ui, isInitialized]);

  // Toggle play/pause
  const togglePlay = useCallback(
    async (force?: boolean) => {
      const sim = simRef.current || activeSim;
      const state = sim?.getState();
      const draft = useConfigStore.getState().draft;

      // If status is idle, we need to start the negotiation
      if (state && state.status === "idle") {
        // Set status to running first
        session.setEngineState({ ...state, status: "running" });

        // For simulation mode, run backend negotiation
        if (draft.mode === 'simulation') {
          runLoop(true);
          return;
        }

        // For practice mode, start local simulation loop
        ui.setArenaPlaying(true);
        ui.setArenaPaused(false);
        runLoop(true);
        return;
      }

      // Normal toggle play/pause for running state
      if (!state || state.status !== "running") {
        ui.showToast("Session finished, open the outcome report.");
        return;
      }
      const playing = force === true ? true : !ui.arenaPlaying;
      ui.setArenaPlaying(playing);
      ui.setArenaPaused(false);
      if (playing) runLoop(true);
    },
    [ui, runLoop, session],
  );

  // Play back backend transcript progressively (turn by turn)
  const playBackendTranscript = useCallback(
    async (
      update: BackendArenaUpdate,
      participants: Agent[],
      sessionStore: typeof session,
      uiStore: typeof ui,
      alreadyStreamed = false,
    ) => {
      if (alreadyStreamed) {
        sessionStore.setEngineState(update.state);
        sessionStore.setTranscript(update.transcript);
        sessionStore.setTableOffer(update.tableOffer);
        sessionStore.setCurrentSpeaker(update.transcript.at(-1)?.by ?? null);

        const scenario = getScenario(update.state.scenario);
        sessionStore.setConcessionLines(computeConcessionLines(update.state, scenario));
        sessionStore.setStanceBars(computeStanceBars(update.state, scenario));
        sessionStore.setZopaOverlap(computeZopaOverlap(update.state, scenario));
        sessionStore.setDeadlockRisk(update.state.deadlock.risk);
        sessionStore.setDeadlockStalled(update.state.deadlock.stalled);
        sessionStore.setAgreementLikelihood(computeAgreementLikelihood(update.state, scenario));
        uiStore.setArenaPlaying(false);
        uiStore.setArenaPaused(false);
        return;
      }

      // Start with empty transcript and initial state
      sessionStore.setEngineState({
        ...update.state,
        transcript: [],
        offers: [],
        uHist: [],
        accepts: [],
        table: null,
      });
      sessionStore.setConcessionLines([]);
      sessionStore.setTranscript([]);
      sessionStore.setTableOffer(null);
      sessionStore.setCurrentSpeaker(null);

      uiStore.setArenaPlaying(true);
      uiStore.setArenaPaused(false);

      // The backend returns the entire history before playback starts.
      let visibleOffers = 0;
      const moodHistory = new Map<string, { hist: number[]; ahist: number[] }>();
      // Play each transcript entry with delay
      for (let i = 0; i < update.transcript.length; i++) {
        const entry = update.transcript[i];

        // Check if paused (read live store state — captured snapshot goes stale)
        const liveUI = useUIStore.getState();
        if (liveUI.arenaPaused) {
          await new Promise((resolve) => {
            const checkPaused = setInterval(() => {
              if (!useUIStore.getState().arenaPaused) {
                clearInterval(checkPaused);
                resolve(true);
              }
            }, 100);
          });
        }

        // Check if stopped
        if (!useUIStore.getState().arenaPlaying) return;

        // Append this entry
        sessionStore.appendTranscript(entry);
        sessionStore.setCurrentSpeaker(entry.by);

        // Visual reaction: speaking bubble + .speaking class (matches local engine onTurn)
        if (entry.by !== "orchestrator") {
          const seatEl = document.getElementById(`seat-${entry.by}`);
          const bubble = seatEl?.querySelector('.bubble');
          if (seatEl && bubble) {
            document.querySelectorAll('.seat').forEach((s) => s.classList.remove('speaking', 'waiting'));
            seatEl.classList.add('speaking');
            bubble.className = 'bubble show';
            bubble.textContent = entry.text && entry.text.length > 120 ? entry.text.slice(0, 117) + '…' : (entry.text || '');
            const speed = useUIStore.getState().simulationSpeed;
            setTimeout(() => {
              bubble.classList.remove('show');
              seatEl.classList.remove('speaking');
            }, 2600 / Math.min(2, speed || 1));
          }
        }

        // Update table offer if this entry has one
        if (entry.x) {
          visibleOffers++;
          sessionStore.setTableOffer({
            by: entry.by,
            x: entry.x,
            round: entry.round,
            turn: entry.turn,
          });
        }

        // Update agent states
        const agent = participants.find((a) => a.id === entry.by);
        if (agent) {
          sessionStore.updateAgentState(agent.id, {
            lastDecision: entry.decision || "message",
            currentTone: entry.tone || "neutral",
          });
        }

        // Update engine state progressively
        let currentState: SimulationState;
        if (i === update.transcript.length - 1) {
          // Last entry - set final state
          currentState = update.state;
          sessionStore.setEngineState(currentState);
          sessionStore.setTableOffer(update.tableOffer);
        } else {
          // Intermediate state — recompute accepts and emo progressively
          const slice = update.transcript.slice(0, i + 1);
          const progressiveState = getProgressiveStateFromTranscript(slice, participants);
          const currentDeadlockStatus = [...slice]
            .reverse()
            .find((entry) => entry.deadlockStatus)?.deadlockStatus;
          const visibleDetections = (update.state.deadlock.detections ?? []).filter(
            (detection) => slice.some(
              (entry) => entry.kind === 'deadlock' && entry.round === detection.round,
            ),
          );
          const deadlock = {
            ...update.state.deadlock,
            stalled: currentDeadlockStatus?.stalledRounds ?? 0,
            risk: currentDeadlockStatus?.risk ?? 0.08,
            detections: visibleDetections,
          };

          // Build emo per agent from their last seen utility (backend returns uSelf per turn)
          const emo: Record<string, { v: number; a: number; hist: number[]; ahist: number[] }> = {};
          participants.forEach((p) => {
            const lastSelf = slice.filter((e) => e.by === p.id).pop();
            const u = lastSelf?.uSelf ?? 0.45;
            const v = clamp((u - 0.45) / 0.55 * 1.2 - 0.45, -1, 1) * 0.8;
            const a = clamp(0.3 + Math.abs(u - 0.45) * 0.9, 0, 1);
            const history = moodHistory.get(p.id) ?? { hist: [], ahist: [] };
            if (entry.by === p.id || !history.hist.length) {
              history.hist = [...history.hist.slice(-19), r2(v)];
              history.ahist = [...history.ahist.slice(-19), r2(a)];
              moodHistory.set(p.id, history);
            }
            emo[p.id] = { v, a, ...history };
          });

          currentState = {
            ...update.state,
            round: progressiveState.round,
            status: 'running',
            backendOutcome: undefined,
            endReason: '',
            transcript: slice,
            offers: progressiveState.offers,
            uHist: update.state.uHist.slice(0, visibleOffers),
            turnCount: i + 1,
            table: progressiveState.table,
            accepts: progressiveState.accepts,
            deadlock,
            emo,
          };
          sessionStore.setEngineState(currentState);
        }

        // Compute and set derived metrics for current state
        const scenario = getScenario(update.state.scenario);
        sessionStore.setConcessionLines(computeConcessionLines(currentState, scenario));
        sessionStore.setStanceBars(computeStanceBars(currentState, scenario));
        sessionStore.setZopaOverlap(computeZopaOverlap(currentState, scenario));
        sessionStore.setDeadlockRisk(currentState.deadlock.risk);
        sessionStore.setDeadlockStalled(currentState.deadlock.stalled);
        sessionStore.setAgreementLikelihood(computeAgreementLikelihood(currentState, scenario));

        // Delay based on simulation speed
        const speed = useUIStore.getState().simulationSpeed;
        const delay = speed > 0 ? 800 / speed : 400;
        await new Promise((resolve) => setTimeout(resolve, delay));
      }

      // Negotiation complete
      uiStore.setArenaPlaying(false);
      uiStore.setArenaPaused(false);
    },
    [session, ui]
  );

  const stepOnce = useCallback(async () => {
    const sim = simRef.current || activeSim;
    const state = sim?.getState();
    const draft = useConfigStore.getState().draft;

    // If status is idle, start the negotiation first
    if (state && state.status === "idle") {
      session.setEngineState({ ...state, status: "running" });

      // For simulation mode, run backend negotiation (single step plays one transcript entry)
      if (draft.mode === 'simulation') {
        runLoop(true);
        return;
      }

      // For practice mode, use local engine
      ui.setArenaPlaying(true);
      ui.setArenaPaused(false);
      runLoop(true);
      return;
    }

    if (!state || state.status !== "running") return;
    useUIStore.getState().setArenaPlaying(false);
    useUIStore.getState().setArenaPaused(false);
    if (!sim) return;
    const { currentSpeaker, agentStates } = useSessionStore.getState();
    if (currentSpeaker && agentStates.get(currentSpeaker)?.lastDecision === 'thinking') return;
    try {
      await sim.step();
      session.setEngineState(sim.getState());
    } finally {
      clearPendingTurn();
    }
  }, [session, ui, runLoop]);

  const togglePause = useCallback(() => {
    const sim = simRef.current || activeSim;
    if (
      !sim?.getState() ||
      sim.getState()?.status !== "running"
    )
      return;
    const paused = !useUIStore.getState().arenaPaused;
    useUIStore.getState().setArenaPaused(paused);
    useUIStore.getState().setArenaPlaying(false);
    ui.showToast(paused ? "Paused, the turn timer is frozen." : "Resumed.");
  }, [ui]);

  const handleSend = useCallback(
    async (text: string, x?: Record<string, number>) => {
      const sim = simRef.current || activeSim;
      if (!sim) return { err: "Not initialized" };

      // Classify tone if text provided
      let toneResult: ToneResult = {
        label: "neutral",
        p: { warm: 0, firm: 0, wary: 0, pushy: 0, neutral: 1 },
      };
      if (text) {
        const { toneModel } = await import("@/engine/tone-classifier");
        toneResult = toneModel.classify(text);
      }

      const state = sim.getState();
      const engineConfig = sim.getConfig();
      const scenarioIds: Record<string, BackendScenario> = {
        vendor: 'vendor',
        job: 'job',
        budget: 'budget',
        vendor_pricing: 'vendor',
        job_offer: 'job',
        project_budget: 'budget',
      };
      const backendScenario = state ? scenarioIds[state.scenario] : undefined;
      if (
        !x &&
        text.trim() &&
        state &&
        engineConfig?.mode === 'practice' &&
        backendScenario
      ) {
        const participantIds = new Set(state.agents.map((candidate) => candidate.id));
        const transcript = state.transcript
          .filter((entry) =>
            participantIds.has(entry.by) ||
            (entry.by === 'orchestrator' &&
              (Boolean(entry.x) ||
                entry.kind === 'mediator_analysis' ||
                entry.kind === 'mediator_recommendation')),
          )
          .map((entry) => ({
            round: entry.round,
            speaker: entry.kind === 'mediator_analysis' || entry.kind === 'mediator_recommendation'
              ? 'Mediator'
              : entry.name,
            speaker_id: entry.by,
            decision: entry.decision ?? (entry.kind === 'walk' ? 'walk' : (entry.x ? 'counter' : 'message')),
            message: entry.text,
            offer: entry.x ? toBackendIssueValues(entry.x, backendScenario) : null,
            human: entry.human ?? false,
            kind: entry.kind,
          }));
        let classification;
        try {
          classification = await classifyBackendMessageIntent({
            scenario: backendScenario,
            message: text,
            current_round: state.round,
            table: state.table
              ? toBackendIssueValues(state.table.x, backendScenario)
              : null,
            transcript_so_far: transcript,
          });
        } catch (error) {
          return {
            err: error instanceof Error
              ? error.message
              : 'Could not classify the chat message. Please try again.',
            tone: toneResult,
          };
        }

        if (classification.intent === 'off_topic') {
          const result = sim.recordOffTopicExchange(
            text,
            getOffTopicResponse(text),
          );
          session.setEngineState(sim.getState());
          return { ...result, tone: toneResult, offTopic: true };
        }
      }

      const result = sim.humanAct({ type: x ? "offer" : "message", text, x });
      session.setEngineState(sim.getState());
      return { ...result, tone: toneResult };
    },
    [session],
  );

  const acceptOffer = useCallback(
    async (text?: string) => {
      const sim = simRef.current || activeSim;
      if (!sim) return { err: "Not initialized" };
      const result = sim.humanAct({ type: "accept", text });
      session.setEngineState(sim.getState());
      return result;
    },
    [session],
  );

  const walkAway = useCallback(
    async (text?: string) => {
      const sim = simRef.current || activeSim;
      if (!sim) return { err: "Not initialized" };
      const result = sim.humanAct({ type: "walk", text });
      session.setEngineState(sim.getState());
      return result;
    },
    [session],
  );

  const suggestConcession = useCallback(() => {
    const sim = simRef.current || activeSim;
    if (!sim) return null;
    const x = sim.suggestConcession();
    return x;
  }, []);

  const getCoachHints = useCallback(() => {
    const sim = simRef.current || activeSim;
    if (!sim) return [];
    return sim.coach();
  }, []);

  const getReplaySnapshots = useCallback(() => {
    return (activeSim || simRef.current)?.getSnapshots() ?? [];
  }, []);

  const forkAt = useCallback((turn: number): { ok: boolean; error?: string } => {
    const current = activeSim || simRef.current;
    const fork = current?.forkAt(turn);
    const state = fork?.getState();
    if (!fork || !state) {
      return { ok: false, error: 'This turn does not have a saved engine snapshot to fork.' };
    }

    activeSim = fork;
    simRef.current = fork;
    session.reset();
    session.setEngineState(state);
    session.setTranscript(state.transcript);
    session.setTableOffer(state.table);
    session.setCurrentSpeaker(state.table?.by ?? null);
    session.setForkedFrom(turn);
    session.setReplayTurn(0);
    session.setReplayPlaying(false);
    session.setBackendAnalytics(null);
    session.setTokenUsage(null);

    const scenario = useConfigStore.getState().getResolvedScenario(state.scenario) ?? fork.getScenario();
    if (scenario) {
      session.setConcessionLines(computeConcessionLines(state, scenario));
      session.setStanceBars(computeStanceBars(state, scenario));
      session.setZopaOverlap(computeZopaOverlap(state, scenario));
      session.setDeadlockRisk(state.deadlock.risk);
      session.setDeadlockStalled(state.deadlock.stalled);
      session.setAgreementLikelihood(computeAgreementLikelihood(state, scenario));
    }

    ui.setArenaPlaying(false);
    ui.setArenaPaused(false);
    ui.showToast(`Forked negotiation from turn ${turn}.`);
    ui.setScreen('arena');
    return { ok: true };
  }, [session, ui]);

  // Cleanup
  useEffect(() => {
    return () => {
      simRef.current = null;
      setIsInitialized(false);
    };
  }, []);

  return {
    isInitialized,
    error,
    initialize,
    togglePlay,
    stepOnce,
    togglePause,
    sendMessage: handleSend,
    acceptOffer,
    walkAway,
    suggestConcession,
    getCoachHints,
    getReplaySnapshots,
    forkAt,
    backendPhase,
    runLoop,
  };
}
