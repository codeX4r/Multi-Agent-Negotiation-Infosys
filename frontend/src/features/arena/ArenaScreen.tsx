'use client';

import React, { memo, useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { VoiceMicButton } from '@/features/voice/VoiceMicButton';
import { VoiceListenButton } from '@/features/voice/VoiceListenButton';
import './arena.css';
import { NegotiatorPortrait, portraitForSeat } from './NegotiatorPortrait';
import { expressionFor, speechRate, trackStatements, type Statement } from './statementEmotion';
import { Scale } from 'lucide-react';
import { m, useReducedMotion } from 'framer-motion';
import { useUIStore } from '@/stores/ui-store';
import { useSessionStore } from '@/stores/session-store';
import { useConfigStore } from '@/stores/config-store';
import { useSimulation } from '@/hooks/useSimulation';
import { Button } from '@/components/ui/Button';
import { getScenario, fmtVal } from '@/engine/scenarios';
import {
  adaptBackendResult,
  BackendUnavailableError,
  buildBackendScenarioConfig,
  runBackendScenarioNegotiation,
} from '@/lib/backendAdapter';
import {
  formatOutcomeReason,
  getOutcomeTitle,
  getSatisfactionTitle,
} from '@/lib/backendResultPresentation';
import {
  CLIMATES, AUTONOMY, BACKDROPS,
  getEmotionLabel,
} from '@/engine/types';
import { toneModel } from '@/engine';
import type { Agent, Offer, SimulationState, Scenario } from '@/engine/types';

/* ─────────────────────────── helpers ─────────────────────────── */

function calculateUtility(agent: Agent, x: Record<string, number>, scenario: any): number {
  if (!x) return 0;
  let u = 0;
  for (const issue of scenario?.issues || []) {
    const p = agent.prefs[issue.id];
    const w = agent.w[issue.id] || 0;
    if (!p || !w) continue;
    const den = p.ideal - p.reserve;
    const v = den === 0 ? 1 : Math.max(0, Math.min(1, (x[issue.id] - p.reserve) / den));
    u += w * v;
  }
  return u;
}

function changeOfferValue(
  scenario: any,
  values: Record<string, number>,
  issueId: string,
  value: number,
): Record<string, number> {
  const next = { ...values, [issueId]: value };
  const constraint = scenario?.constraint;
  if (constraint?.type === 'sum') {
    next[constraint.derived] = constraint.total -
      constraint.of.reduce((sum: number, id: string) => sum + next[id], 0);
  }
  return next;
}

/* ─────────────────────────── sub-components ─────────────────────────── */

function OfferForm({
  values, onChange, onClose, onSend, scenario, human, sendRef, myTurn,
}: {
  sendRef: React.Ref<HTMLButtonElement>;
  myTurn: boolean;
  values: Record<string, number>;
  onChange: (v: Record<string, number>) => void;
  onClose: () => void;
  onSend: () => void;
  scenario: any;
  human: Agent;
}) {
  const u = calculateUtility(human, values, scenario);
  const isValid = (scenario?.issues.every((issue: any) => {
    const value = values[issue.id];
    if (!Number.isFinite(value) || value < issue.min || value > issue.max) return false;
    const stepCount = (value - issue.min) / issue.step;
    return Math.abs(stepCount - Math.round(stepCount)) < 1e-8;
  }) ?? true) &&
    (!scenario?.constraint ||
      Math.abs(
        values[scenario.constraint.derived] +
          scenario.constraint.of.reduce(
            (sum: number, id: string) => sum + values[id],
            0,
          ) -
          scenario.constraint.total,
      ) < 1e-8);

  return (
    <div className="offerform">
      <div className="offer-heading" role="note">
        <strong>Structured offer</strong>
        <span>Sending replaces the current terms and includes your message.</span>
      </div>
      {scenario?.issues.map((is: any) =>
        is.derived ? (
          <div key={is.id} className="of">
            <label>
              {is.label} <b>{fmtVal(is, values[is.id])}</b>
            </label>
            <div className="u">auto: remainder</div>
          </div>
        ) : (
          <div key={is.id} className="of">
            <label htmlFor={`offer-${is.id}`}>
              {is.label} <b>{fmtVal(is, values[is.id])}</b>
            </label>
            <input
              id={`offer-${is.id}`}
              aria-describedby={`offer-help-${is.id}`}
              type="range"
              min={is.min}
              max={is.max}
              step={is.step}
              value={values[is.id] || is.min}
              onChange={(e) => onChange(
                changeOfferValue(scenario, values, is.id, Number(e.target.value)),
              )}
            />
            <div className="u" id={`offer-help-${is.id}`}>
              {human.prefs[is.id] && (human.w[is.id] || 0) > 0.001
                ? `Ideal ${fmtVal(is, human.prefs[is.id].ideal)} · Weight ${Math.round(human.w[is.id] * 100)}%`
                : 'Not a priority for you'}
            </div>
          </div>
        ),
      )}
      <div className="offer-footer">
        <div className="of offer-score">
          <label>
            Value to you{' '}
            <b style={{ color: u < human.batnaU ? 'var(--color-red)' : 'var(--color-green)' }}>
              {Math.round(u * 100)} / 100
            </b>
          </label>
          <div className="bar">
            <span style={{ width: `${u * 100}%` }}></span>
          </div>
          {(!isValid || u < human.batnaU) && (
            <span className="offer-warning">
              {!isValid ? 'Check the offer terms.' : `Below your minimum of ${Math.ceil(human.batnaU * 100)} / 100`}
            </span>
          )}
        </div>
        <div className="offer-buttons">
          <Button ref={sendRef} className="btn sm primary" onClick={onSend} disabled={!myTurn || !isValid || u < human.batnaU}>
            Send offer
          </Button>
          <Button className="btn sm ghost" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </div>
  );
}

/* ── Seat avatar rendered on the round table ── */
function Seat({
  agent, state, isHumanTurn, isSpeaking, voiceActive, playback, thinking, latest, preview,
}: {
  agent: Agent;
  state: SimulationState;
  isHumanTurn: boolean;
  isSpeaking: boolean;
  voiceActive: boolean;
  thinking: boolean;
  playback?: Playback;
  latest?: Statement;
  preview?: Pick<Statement, 'tone' | 'emotion'>;
}) {
  const n = state.agents.length;
  const rot = state.agents.findIndex((a) => a.human);
  const rotation = rot < 0 ? 0 : rot;
  const idx = state.agents.findIndex((a) => a.id === agent.id);
  const pos = Array.from({ length: n }, (_, i) => {
    const a = Math.PI / 2 + i * 2 * Math.PI / n;
    return { x: 50 + 38 * Math.cos(a), y: 49 + 33 * Math.sin(a) };
  })[(idx - rotation + n) % n];

  const lastEntry = playback?.entry ?? latest;
  const expression = playback?.entry ?? preview ?? latest;
  const responseEmotion = expression?.emotion;
  const label = getEmotionLabel(responseEmotion);
  const reducedMotion = useUIStore(state => state.reducedMotion);
  const systemReducedMotion = useReducedMotion();
  const reduce = reducedMotion || systemReducedMotion;

  const dotStyle = responseEmotion && {
    left: `${10 + responseEmotion.a * 80}%`,
    top: `${50 - responseEmotion.v * 40}%`,
    background:
      responseEmotion.v > 0.1 ? '#67d6a3' : responseEmotion.v > -0.2 ? '#f4c66a' : '#f08b91',
  };

  const hist = lastEntry?.emotion?.hist ?? [];
  const points = hist
    .map((v, i) =>
      `${((i / Math.max(1, hist.length - 1)) * 62 + 1).toFixed(1)},${(12 - v * 10).toFixed(1)}`,
    )
    .join(' ');

  const tone = expression?.tone;
  const toneChipClass = `chipx stc ${tone}`;

  let decisionChip: React.ReactNode = null;
  if (lastEntry?.decision && lastEntry.decision !== 'message') {
    decisionChip = (
      <span
        className={`chipx dec ${lastEntry.decision === 'open' ? 'open' : lastEntry.decision
          }`}
      >
        {lastEntry.decision}
      </span>
    );
  }
  if (state.accepts.includes(agent.id) && state.table) {
    decisionChip = <span className="chipx dec accept">Accepted</span>;
  }

  return (
    <div
      className={`seat ${pos.y < 45 ? 'top' : ''} ${isSpeaking ? 'speaking' : ''} ${isHumanTurn ? 'waiting' : ''}`}
      id={`seat-${agent.id}`}
      style={{ left: `${pos.x}%`, top: `${pos.y}%` }}
    >
      <div className="bubble"></div>
      {isSpeaking && (
        <m.span
          className="speaker-light"
          aria-hidden="true"
          initial={reduce ? false : { opacity: 0 }}
          animate={{ opacity: 0.35 }}
          transition={{ duration: 0.24 }}
          style={{ background: `radial-gradient(ellipse, ${agent.color}, transparent 70%)` }}
        />
      )}
      <div className="portrait" data-voice={voiceActive} data-thinking={thinking} style={{ '--seat-color': agent.color } as React.CSSProperties}>
        <span className="negotiator-character" role="img" aria-label={`${agent.name} is ${label}`}>
          <NegotiatorPortrait seat={idx} mood={label} speaking={voiceActive} thinking={thinking} audio={playback?.audio}
            emotion={responseEmotion} reduced={!!reduce}
            statement={lastEntry && (playback || !preview) ? `${lastEntry.turn}:${lastEntry.text}` : undefined} />
        </span>
        {thinking && (
          <span className="thought-bubble" role="status">
            <span className="sr-only">{agent.name} is thinking</span>
            <i /><i /><i />
          </span>
        )}
        {voiceActive && (
          <span className="voice-badge" role="img" aria-label={agent.human ? 'You are speaking' : `${agent.name} is speaking`}>
            <i /><i /><i /><i /><i />
          </span>
        )}
      </div>
      <div className="plate">
        <div className="nm">
          <span className="dot" style={{ width: 9, height: 9, background: agent.color }}></span>
          {agent.human ? `You (${agent.name})` : agent.name}
        </div>
        <div className="chips">
          {tone && <span className={toneChipClass}>{tone}</span>}
          {decisionChip}
        </div>
        <div className="emo" title="Mood history. The dot shows mood vertically and energy horizontally.">
          <div className="orb">
            {dotStyle && <i style={dotStyle} />}
          </div>
          <svg className="spark" viewBox="0 0 64 24">
            <line x1="0" x2="64" y1="12" y2="12" stroke="#ffffff18" />
            <polyline
              points={points}
              fill="none"
              stroke={agent.color}
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
            {hist.length > 0 && (
              <circle
                cx={`${((hist.length - 1) / Math.max(1, hist.length - 1)) * 62 + 1}`}
                cy={`${12 - hist[hist.length - 1] * 10}`}
                r="2.5"
                fill={agent.color}
              />
            )}
          </svg>
          <span className="mini emolbl" style={{ minWidth: 44, textAlign: 'left' }}>
            {responseEmotion ? label : '—'}
          </span>
        </div>
      </div>
    </div>
  );
}

/* ── Offer card displayed on the round table ── */
function OfferCard({
  offer, scenario, agents, accepts,
}: {
  offer: Offer; scenario: any; agents: any[]; accepts: string[];
}) {
  const need = agents.filter((a) => a.id !== offer.by);
  return (
    <div className="offercard" id="offercard">
      <div className="hd">
        <span>OFFER ON TABLE</span>
        <span style={{ color: 'var(--color-text)' }}>
          by {agents.find((a) => a.id === offer.by)?.name || offer.by}
        </span>
      </div>
      {scenario?.issues.map((is: any) => (
        <div key={is.id} className="tr">
          <span>{is.label}</span>
          <b key={offer.x[is.id]}>
            {offer.x[is.id] == null
              ? 'Not provided by backend'
              : fmtVal(is, offer.x[is.id])}
          </b>
        </div>
      ))}
      <div className="acc">
        <span>Accepted:</span>
        {need.map((a) => (
          <span
            key={a.id}
            className="tk"
            style={{ background: accepts.includes(a.id) ? a.color : '#2b3853' }}
            title={a.name}
          >
            {accepts.includes(a.id) ? '✓' : ''}
          </span>
        ))}
        <span style={{ marginLeft: 'auto' }}>
          {accepts.length}/{need.length}
        </span>
      </div>
    </div>
  );
}

/* ── Trust-thread SVG ── */
function TrustThreads({ state }: { state: SimulationState }) {
  const W = 600, H = 500;
  const seatXY: Record<string, { x: number; y: number }> = {};
  const n = state.agents.length;
  const rot = state.agents.findIndex((a) => a.human);
  const rotation = rot < 0 ? 0 : rot;

  state.agents.forEach((agent, idx) => {
    const pos = Array.from({ length: n }, (_, i) => {
      const a = Math.PI / 2 + i * 2 * Math.PI / n;
      return { x: 50 + 38 * Math.cos(a), y: 49 + 33 * Math.sin(a) };
    })[(idx - rotation + n) % n];
    seatXY[agent.id] = pos;
  });

  const connections = [];
  for (let i = 0; i < state.agents.length; i++) {
    for (let j = i + 1; j < state.agents.length; j++) {
      const a = state.agents[i].id;
      const b = state.agents[j].id;
      const t = ((state.trust[a]?.[b] ?? 0.5) + (state.trust[b]?.[a] ?? 0.5)) / 2;
      const p = seatXY[a];
      const q = seatXY[b];
      if (!p || !q) continue;
      const col = t > 0.6 ? '#67d6a3' : t > 0.4 ? '#7aa7ff' : '#f08b91';
      connections.push({ a: state.agents[i], b: state.agents[j], p, q, t, col });
    }
  }
  return (
    <>
      <svg id="threads" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true"
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}>
        {connections.map(({ a, b, p, q, t, col }) => (
          <line key={`${a.id}-${b.id}`} x1={p.x * W / 100} y1={p.y * H / 100}
            x2={q.x * W / 100} y2={q.y * H / 100} stroke={col} strokeOpacity=".55"
            strokeWidth={1 + t * 7} strokeLinecap="round" strokeDasharray={t < 0.38 ? '6 7' : undefined} />
        ))}
      </svg>
      <details className="trust-list">
        <summary>Trust between participants</summary>
        {connections.map(({ a, b, t, col }) => (
          <div key={`${a.id}-${b.id}`}>{a.name} &amp; {b.name} <b style={{ color: col }}>{Math.round(t * 100)}%</b></div>
        ))}
      </details>
    </>
  );
}

/* ── Concession chart ── */
function ConcessionChart({ lines, agents }: {
  lines: { agentId: string; values: (number | null)[] }[];
  agents: Agent[];
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const count = Math.max(0, ...lines.map(line => line.values.length));
  const x = (i: number) => 30 + 234 * i / Math.max(1, count - 1);
  const y = (v: number) => 124 - 112 * v;
  const series = agents.map(agent => {
    const values = lines.find(line => line.agentId === agent.id)?.values ?? [];
    const points = values.flatMap((value, i) => value == null ? [] : [{ value, i }]);
    return { agent, points, last: points.at(-1) };
  });
  const practice = agents.some(agent => agent.human);
  return (
    <>
      {series.some(item => item.last) ? (
        <svg id="chart" viewBox="0 0 272 148" role="img" aria-label="Offer scores from zero to 100 in chronological order">
          {[0, 25, 50, 75, 100].map(tick => (
            <g key={tick} className="chart-grid">
              <line x1="30" x2="264" y1={y(tick / 100)} y2={y(tick / 100)} stroke="#ffffff18" />
              <text x="22" textAnchor="end" y={y(tick / 100) + 4}>{tick}</text>
            </g>
          ))}
          {series.map(({ agent, points, last }) => last && (
            <g key={agent.id} stroke={agent.color} opacity={selected && selected !== agent.id ? 0.15 : 1}>
              {(!practice || agent.human) && (
                <line x1="30" x2="264" y1={y(agent.batnaU)} y2={y(agent.batnaU)} strokeDasharray="4 4" opacity=".65" />
              )}
              <polyline points={points.map(({ value, i }) => `${x(i)},${y(value)}`).join(' ')}
                fill="none" strokeWidth={agent.human || selected === agent.id ? 2.6 : 1.8} strokeLinejoin="round" />
              <circle cx={x(last.i)} cy={y(last.value)} r="3.5" fill={agent.color} stroke="#10232b" />
            </g>
          ))}
          <text x="30" y="143">Start</text>
          <text x="264" textAnchor="end" y="143">Latest</text>
        </svg>
      ) : <p className="mini">Scores appear with the first offer.</p>}
      <div id="chartleg" role="group" aria-label="Highlight a participant's score history">
        {series.map(({ agent, last }) => (
          <button key={agent.id} type="button" aria-pressed={selected === agent.id}
            onClick={() => setSelected(selected === agent.id ? null : agent.id)}>
            <i style={{ background: agent.color }} />
            {agent.human ? 'You' : agent.name}
            <b>{last ? Math.round(last.value * 100) : '--'}</b>
          </button>
        ))}
      </div>
      <p className="chart-key">Dashed lines show {practice ? 'your walk-away score' : 'walk-away scores'}.</p>
    </>
  );
}

function ZOPAGauge({ value }: { value: number }) {
  const v = Math.max(0, Math.min(1, value));
  const a = Math.PI * (1 - v);
  const x = +(80 + 62 * Math.cos(a)).toFixed(2);
  const y = +(82 - 62 * Math.sin(a)).toFixed(2);
  const col = v > 0.66 ? '#67d6a3' : v > 0.4 ? '#7aa7ff' : '#f4c66a';
  // Avoid degenerate zero-length arc (at v=0 needle is already at left edge M18,82)
  const showArc = v > 0.005;
  return (
    <svg className="gauge" viewBox="0 0 160 92" width="160" role="img" aria-label={`Estimated deal zone overlap: ${Math.round(v * 100)}%`}>
      {/* Full background semicircle: left (18,82) → right (142,82) */}
      <path d="M18 82 A62 62 0 0 1 142 82" stroke="#25324c" strokeWidth="12" fill="none" strokeLinecap="round" />
      {/* Active arc from left edge to current needle position */}
      {showArc && (
        <path
          d={`M18 82 A62 62 0 0 1 ${x} ${y}`}
          stroke={col}
          strokeWidth="12"
          fill="none"
          strokeLinecap="round"
        />
      )}
      {/* Needle */}
      <line x1="80" y1="82" x2={x} y2={y} stroke="#eef3ff" strokeWidth="3" strokeLinecap="round"
        style={{ transition: 'all 0.6s ease' }} />
      {/* Centre pivot dot */}
      <circle cx="80" cy="82" r="6" fill="#eef3ff" />
      {/* Percentage label */}
      <text x="80" y="62" textAnchor="middle" fill="#eef3ff" fontSize="17" fontWeight="800">
        {Math.round(value * 100)}%
      </text>
    </svg>
  );
}

/* ═══════════════════════════════════════════════════════════════
   ARENA SCREEN — main export
══════════════════════════════════════════════════════════════ */
export function ArenaScreen() {
  const {
    setScreen,
    mindReveal, setMindReveal,
    arenaPaused, setArenaPaused,
    arenaPlaying, setArenaPlaying,
    simulationSpeed, setSimulationSpeed,
    showToast,
  } = useUIStore(useShallow(state => ({
    setScreen: state.setScreen,
    mindReveal: state.mindReveal, setMindReveal: state.setMindReveal,
    arenaPaused: state.arenaPaused, setArenaPaused: state.setArenaPaused,
    arenaPlaying: state.arenaPlaying, setArenaPlaying: state.setArenaPlaying,
    simulationSpeed: state.simulationSpeed, setSimulationSpeed: state.setSimulationSpeed,
    showToast: state.showToast,
  })));

  const { engineState, transcript, tableOffer, concessionLines, stanceBars,
    zopaOverlap, deadlockRisk, agreementLikelihood, currentSpeaker, replayPlaying } = useSessionStore(useShallow(state => ({
      engineState: state.engineState, transcript: state.transcript, tableOffer: state.tableOffer,
      concessionLines: state.concessionLines, stanceBars: state.stanceBars,
      zopaOverlap: state.zopaOverlap, deadlockRisk: state.deadlockRisk,
      agreementLikelihood: state.agreementLikelihood, currentSpeaker: state.currentSpeaker,
      replayPlaying: state.replayPlaying,
    })));
  const configDraft = useConfigStore(state => state.draft);

  const { initialize, togglePlay, stepOnce, togglePause, sendMessage,
    acceptOffer, walkAway, suggestConcession,
    backendPhase, runLoop } = useSimulation();

  const initializationPromiseRef = useRef<ReturnType<typeof initialize> | null>(null);

  useEffect(() => {
    let cancelled = false;

    const startSession = async () => {
      try {
        const initialDraft = useConfigStore.getState().draft;
        if (!initialDraft.scenarioId) {
          useConfigStore.getState().resetToTemplate(getScenario('vendor'));
          useConfigStore.getState().setMode('simulation');
        }

        initializationPromiseRef.current ??= initialize();
        await initializationPromiseRef.current;

        if (cancelled) return;

        const state = useSessionStore.getState().engineState;

        if (state?.agents.some((agent) => agent.human)) {
          await runLoop(true);
          return;
        }

        const draft = useConfigStore.getState().draft;
        const backendScenarioMap = {
          vendor: 'vendor',
          job: 'job',
          budget: 'budget',
          vendor_pricing: 'vendor',
          job_offer: 'job',
          project_budget: 'budget',
        } as const;

        const backendScenario = backendScenarioMap[
          draft.scenarioId as keyof typeof backendScenarioMap
        ];

        // In simulation mode, we DO NOT auto-run the backend or local simulation.
        // The user must explicitly press Play to start the negotiation.
        // Backend/local simulation will be started in togglePlay() when user clicks Play.
      } catch {
        // initialize() already displays the error.
      }
    };

    void startSession();

    return () => {
      cancelled = true;
    };

    // Initialize once whenever the Arena screen is entered.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* Derived values */
  const scenarioId = engineState?.scenario;
  const scenario = useMemo(() => scenarioId
    ? useConfigStore.getState().getResolvedScenario(scenarioId) : null, [scenarioId, configDraft]);
  const isSim = !engineState?.agents.some((a) => a.human);
  const prac = !isSim;
  const human = engineState?.agents.find((a) => a.human) || null;
  const [micSpeaking, setMicSpeaking] = useState(false);
  const [playback, setPlayback] = useState<Playback | null>(null);
  const voiceSpeaker = micSpeaking && human ? human.id : playback?.by;
  const pendingAgent = useSessionStore(state => {
    const id = state.currentSpeaker;
    return id && state.agentStates.get(id)?.lastDecision === 'thinking' ? id : null;
  });
  const myTurn = Boolean(prac && engineState?.waitingHuman && human);
  const seatsRef = useRef<HTMLDivElement>(null);
  const attention = voiceSpeaker ?? pendingAgent ?? (myTurn ? human?.id : currentSpeaker);
  const seatCount = scenario ? engineState?.agents.length : 0;
  useEffect(() => {
    const seats = seatsRef.current;
    if (!seats) return;
    // The compact table wraps seats into rows instead of using the desktop ellipse.
    const portraits = Array.from(seats.querySelectorAll<HTMLElement>('.portrait'));
    const lookAtSpeaker = () => {
      const positions = portraits.map(portrait => {
        const rect = portrait.getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      });
      const target = positions[portraits.findIndex(p => p.closest('.seat')?.id === `seat-${attention}`)];
      portraits.forEach((portrait, i) => {
        const dx = target ? target.x - positions[i].x : 0;
        const dy = target ? target.y - positions[i].y : 0;
        const length = Math.hypot(dx, dy) || 1;
        portrait.style.setProperty('--gaze-x', `${2.6 * dx / length}px`);
        portrait.style.setProperty('--gaze-y', `${1.8 * dy / length}px`);
      });
    };
    const observer = new ResizeObserver(lookAtSpeaker);
    observer.observe(seats.parentElement ?? seats);
    portraits.forEach(portrait => observer.observe(portrait));
    return () => observer.disconnect();
  }, [attention, seatCount]);
  const agents = engineState?.agents;
  const { messages: publicTranscript, latest } = useMemo(() => {
    const participantIds = new Set(agents?.map(agent => agent.id) ?? []);
    return trackStatements(transcript.filter(
    (entry) =>
      entry.kind !== 'turn_assignment' &&
      (
        entry.by === 'orchestrator' ||
        participantIds.has(entry.by) ||
        entry.kind === 'mediator' ||
        entry.kind === 'mediator_analysis' ||
        entry.kind === 'mediator_recommendation' ||
        entry.kind === 'deadlock'
      ),
    ), participantIds);
  }, [transcript, agents]);
  const transcriptPanelRef = useRef<HTMLDivElement>(null);
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const latestMessage = publicTranscript.at(-1)?.text;

  useEffect(() => {
    const panel = transcriptPanelRef.current;
    if (panel) panel.scrollTop = panel.scrollHeight;
  }, [publicTranscript.length, latestMessage, leftCollapsed]);

  const msgInputRef = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState('');
  const lastHumanEmotion = human && latest.get(human.id)?.emotion;
  const preview = useMemo(() => {
    if (!myTurn || !draft.trim()) return;
    const result = toneModel.classify(draft);
    return { tone: result.label, emotion: expressionFor(draft, result, lastHumanEmotion ?? undefined) };
  }, [myTurn, draft, lastHumanEmotion]);
  const [showOfferForm, setShowOfferForm] = useState(false);
  const sendOfferRef = useRef<HTMLButtonElement>(null);
  const [offerFormValues, setOfferFormValues] = useState<Record<string, number>>({});
  const [rightCollapsed, setRightCollapsed] = useState(false);

  /* ── Start the simulation loop once initialised (simulation mode only) ──
     In practice mode the loop is driven by user input.
  */
  const autoStartedRef = useRef(false);
  useEffect(() => {
    if (engineState && isSim && engineState.status === 'running' && !replayPlaying && !autoStartedRef.current) {
      // Auto-start once; the manual Play button drives subsequent runs.
      autoStartedRef.current = true;
      togglePlay();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engineState, isSim, replayPlaying, togglePlay]);

  /* ── Keyboard shortcuts: Space → play/pause, N → next turn ── */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
      if ((e.key === 'n' || e.key === 'N') && isSim) stepOnce();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isSim, togglePlay, stepOnce]);

  useEffect(() => {
    const el = msgInputRef.current;
    if (!el) return;
    const prevScrollTop = el.scrollTop;
    const wasAtBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 36;
    el.style.height = 'auto';
    const nextHeight = Math.min(Math.max(el.scrollHeight, 40), 132);
    el.style.height = `${nextHeight}px`;
    el.scrollTop = wasAtBottom ? el.scrollHeight : prevScrollTop;
  }, [draft]);

  /* ── Practice mode: message handlers ── */
  const handleSend = useCallback(async () => {
    if (!draft.trim() && !showOfferForm) return;
    if (!myTurn) {
      showToast('Wait until it is your turn before sending an action.');
      return;
    }
    const result = await sendMessage(draft, showOfferForm ? offerFormValues : undefined);
    if (result.err) {
      showToast(result.err);
      return;
    }
    if ('adjusted' in result && result.adjusted) {
      showToast('The offer was adjusted to meet the scenario constraints. Review it and send again.');
      return;
    }
    setDraft('');
    setShowOfferForm(false);
    setOfferFormValues({});
    if (
      (!('offTopic' in result) || !result.offTopic) &&
      useSessionStore.getState().engineState?.status === 'running'
    ) {
      await runLoop(true);
    }
  }, [draft, showOfferForm, offerFormValues, myTurn, sendMessage, showToast, runLoop]);

  const handleAccept = useCallback(async () => {
    if (!myTurn) return;
    const result = await acceptOffer(draft || 'I accept these terms.');
    if (result.err) {
      showToast(result.err);
      return;
    }
    setDraft('');
    if (useSessionStore.getState().engineState?.status === 'running') {
      await runLoop(true);
    }
  }, [draft, myTurn, acceptOffer, showToast, runLoop]);

  const handleWalkAway = useCallback(async () => {
    if (!myTurn) return;
    const result = await walkAway(draft || 'This is not working for us. We are walking away.');
    if (result.err) {
      showToast(result.err);
      return;
    }
    setDraft('');
  }, [draft, myTurn, walkAway, showToast]);

  const handleMakeOffer = useCallback(() => {
    if (!human || !scenario) return;
    const configuredOpening = useConfigStore.getState().draft.openingOffer;
    setOfferFormValues(Object.fromEntries(
      scenario.issues.map((issue) => [
        issue.id,
        !tableOffer && configuredOpening?.[issue.id] !== undefined
          ? configuredOpening[issue.id]
          : human.prefs[issue.id]?.ideal ?? issue.min,
      ]),
    ));
    setShowOfferForm(true);
  }, [human, scenario, tableOffer]);

  const handleCounter = useCallback(() => {
    if (!human || !scenario) return;
    const initialOffer = tableOffer?.x ?? Object.fromEntries(
      scenario.issues.map((issue) => [issue.id, human.prefs[issue.id]?.ideal ?? issue.min]),
    );
    setOfferFormValues({ ...initialOffer });
    setShowOfferForm(true);
  }, [human, scenario, tableOffer]);

  const handleConcede = useCallback(() => {
    const x = suggestConcession();
    if (x) {
      setShowOfferForm(true);
      setOfferFormValues(x);
      useSessionStore.getState().setInnerVoiceText(
        'Suggested concession computed from your priorities — it gives ground on your low-weight issues first. Adjust, then Send.',
      );
    }
  }, [suggestConcession]);

  /* ── Loading state ── */
  if (!engineState || !scenario) {
    return (
      <section id="arena" className="screen active">
        <div style={{ padding: 40, textAlign: 'center' }}>
          <div className="eyebrow" style={{ marginBottom: 12 }}>Initialising arena…</div>
          <div className="mini">Loading the negotiation engine. This takes a moment.</div>
        </div>
      </section>
    );
  }

  /* ── Computed display values ── */
  const lim = engineState.maxRounds;
  const roundProgress = engineState.round
    ? ((engineState.round - 1) / Math.max(1, lim)) * 100
    : 0;
  const pressure = engineState.pressure * 100;
  const backendOutcome = engineState.backendOutcome;
  const showBackendResult = Boolean(backendOutcome && engineState.status !== 'running');
  const backendOutcomeTitle = backendOutcome ? getOutcomeTitle(backendOutcome) : null;

  /* ───────────────────── JSX ───────────────────── */
  return (
    <section id="arena" className="screen active">

      {/* ══ Top bar ══ */}
      <div className="arenatop">
        <div className="lt">
          {/* Scenario name + status pills */}
          <div>
            <div className="eyebrow" id="a-scen">
              {scenario.name}
              {BACKDROPS[scenario.backdrop as keyof typeof BACKDROPS]
                ? `, ${BACKDROPS[scenario.backdrop as keyof typeof BACKDROPS].name}`
                : ''}
            </div>
            <div className="row" style={{ gap: 6, marginTop: 3 }}>
              <span
                className={`pill ${engineState.status === 'running' && !arenaPaused
                  ? 'live'
                  : engineState.status === 'deal'
                    ? 'live'
                    : engineState.status === 'idle'
                      ? 'info'
                      : 'bad'
                  }`}
                id="a-status"
              >
                {engineState.status === 'running' && !arenaPaused
                  ? 'Live'
                  : engineState.status === 'idle'
                    ? 'Ready'
                    : backendOutcomeTitle ?? (engineState.status === 'deal' ? 'Agreement' : 'Breakdown')}
              </span>
              <span className="pill" id="a-mode">
                {isSim ? 'Simulation' : 'Practice'}
              </span>
              <span role="status">{backendPhase}</span>
              {engineState.forkedFrom && (
                <span className="pill info" id="a-fork">
                  Forked timeline
                </span>
              )}
            </div>
          </div>

          {/* Round counter */}
          <div className="roundbox">
            <div className="metricline" style={{ margin: 0 }}>
              <span>Round</span>
              <strong id="a-round">
                {Math.min(engineState.round, engineState.maxRounds)} /{' '}
                {engineState.maxRounds}
              </strong>
            </div>
            <div className="bar">
              <span id="a-roundbar" style={{ width: `${roundProgress}%` }}></span>
            </div>
          </div>

          {/* Climate pressure */}
          <div className="roundbox">
            <div className="metricline" style={{ margin: 0 }}>
              <span>Climate pressure</span>
              <strong id="a-pressure">{Math.round(pressure)}%</strong>
            </div>
            <div className="bar risk">
              <span id="a-pressurebar" style={{ width: `${pressure}%` }}></span>
            </div>
          </div>

          {/* Climate selector — switches climate & pressure in real-time */}
          <div className="seg" id="a-climate">
            {Object.entries(CLIMATES).map(([k, c]) => (
              <button
                key={k}
                className={engineState.climate === k ? 'on' : ''}
                onClick={() => {
                  useSessionStore.getState().setEngineClimate(k as 'stable' | 'volatile' | 'crisis');
                  showToast(`Climate: ${c.label}`);
                }}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>

        {/* Right-side controls */}
        <div className="row" style={{ gap: 8 }}>
          {/* Mind Reveal toggle — simulation only */}
          {isSim && (
            <label
              className="tgl"
              id="mindtgl"
              data-tip="Show agents' private thoughts (Simulation only)"
            >
              <input
                type="checkbox"
                id="mindreveal"
                checked={mindReveal}
                onChange={() => setMindReveal(!mindReveal)}
              />
              <span className="tr"></span>
              <span className="t">Mind Reveal</span>
            </label>
          )}

          {/* Pause / Resume */}
          <button
            className={`ibtn ${arenaPaused ? '' : 'on'}`}
            id="a-pause"
            data-tip={arenaPaused ? 'Resume' : 'Pause (Space)'}
            onClick={() => togglePause()}
          >
            {arenaPaused ? '▶' : 'II'}
          </button>

          {/* Finish button */}
          <button
            className="btn sm ghost"
            onClick={() => {
              if (engineState.status !== 'running') {
                setScreen('outcome');
              } else {
                showToast('The session is still running. Walk away or wait for a decision.');
              }
            }}
            disabled={engineState.status === 'idle'}
          >
            Finish
          </button>
        </div>
      </div>

      {showBackendResult && backendOutcome && (
        <section
          className={`card backend-result-summary ${backendOutcome === 'deal' ? 'success' : 'ended'}`}
          aria-live="polite"
          aria-label="Negotiation result"
        >
          <div className="backend-result-heading">
            <span className={`pill ${backendOutcome === 'deal' ? 'live' : 'bad'}`}>Result</span>
            <h2>{backendOutcomeTitle}</h2>
            <p className="mini">{formatOutcomeReason(backendOutcome, engineState.endReason)}</p>
          </div>
          <div className="backend-result-parties">
            <h3>{getSatisfactionTitle(backendOutcome)}</h3>
            <p className="mini">
              {backendOutcome === 'deal'
                ? 'How each party felt about the agreed offer.'
                : 'How close the last offer came to each party’s preferences.'}
            </p>
            <div className="backend-result-party-list">
              {engineState.agents.map((agent) => {
                const satisfaction = engineState.table
                  ? Math.round(calculateUtility(agent, engineState.table.x, scenario) * 100)
                  : null;
                return (
                  <div className="metricline" key={agent.id}>
                    <span>{agent.human ? 'You' : agent.name}</span>
                    <strong>{satisfaction === null ? 'No offer' : `${satisfaction}%`}</strong>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* ══ 3-column arena layout ══ */}
      <div
        className={`arena${leftCollapsed ? ' noleft' : ''}${rightCollapsed ? ' noright' : ''}`}
        id="arenagrid"
      >

        {/* ── Left sidebar: Transcript ── */}
        <aside
          className={`card side${leftCollapsed ? ' collapsed' : ''}`}
          id="leftside"
        >
          <button
            className="colbtn"
            onClick={() => setLeftCollapsed((v) => !v)}
            aria-expanded={!leftCollapsed}
            aria-label={leftCollapsed ? "Expand transcript" : "Collapse transcript"}
            title={leftCollapsed ? 'Expand' : 'Collapse'}
          >
            {leftCollapsed ? '⟩' : '⟨'}
          </button>
          {!leftCollapsed && (
            <>
              <h3>Transcript</h3>
              <p className="mini" style={{ marginBottom: 8 }}>
                Public messages, offers and decisions
              </p>
              <div className="transcript" id="transcript" ref={transcriptPanelRef} role="log" aria-label="Public negotiation transcript" tabIndex={0}>
                {publicTranscript.length === 0 && (
                  <div className="msg sys">
                    {engineState.status === 'idle'
                      ? 'Ready to negotiate. Press Play to begin.'
                      : 'Waiting for the first move…'}
                  </div>
                )}
                {publicTranscript.map((entry, i) => (
                  <TranscriptMsg
                    key={i}
                    entry={entry}
                    agents={engineState.agents}
                    scenario={scenario}
                    showMindReveal={isSim && mindReveal}
                    onSpeakerChange={setPlayback}
                  />
                ))}
              </div>
            </>
          )}
        </aside>

        {/* ── Centre: Round table ── */}
        <main className="card stage">
          {/* Table wrap: seats + offer card */}
          <div className="tablewrap" id="tablewrap" data-count={engineState.agents.length}>
            <div className="floor"></div>
            <TrustThreads state={engineState} />
            <div className="bigtable" id="bigtable"></div>
            {voiceSpeaker === 'mediator' && <span className="mediator-speaking" role="status">Mediator speaking</span>}

            {tableOffer && (
              <OfferCard
                offer={tableOffer}
                scenario={scenario}
                agents={engineState.agents}
                accepts={engineState.accepts}
              />
            )}

            <div
              id="seats"
              ref={seatsRef}
              className={engineState.agents.length >= 4 ? 'many' : ''}
            >
              {engineState.agents.map((agent) => (
                <Seat
                  key={agent.id}
                  agent={agent}
                  latest={latest.get(agent.id)}
                  preview={agent.human ? preview : undefined}
                  state={engineState}
                  isHumanTurn={prac && (engineState.waitingHuman ?? false) && human?.id === agent.id}
                  thinking={pendingAgent === agent.id && !agent.human && voiceSpeaker !== agent.id && engineState.status === 'running'}
                  isSpeaking={voiceSpeaker ? voiceSpeaker === agent.id : !pendingAgent && currentSpeaker === agent.id}
                  voiceActive={voiceSpeaker === agent.id}
                  playback={!micSpeaking && playback?.by === agent.id ? playback : undefined}
                />
              ))}
            </div>
          </div>

          {/* Composer — shown in Practice mode */}
          {prac && (
            <div id="composer" className="composer">
              {!showOfferForm && (
                <div className="mini" id="offer-state-note" role="note">
                  Messages don’t change terms. Use <strong>Make offer</strong> or <strong>Counter</strong> to update them.
                </div>
              )}
              {showOfferForm && human && (
                <OfferForm
                  sendRef={sendOfferRef}
                  myTurn={myTurn}
                  values={offerFormValues}
                  onChange={setOfferFormValues}
                  onClose={() => {
                    setShowOfferForm(false);
                    setOfferFormValues({});
                  }}
                  onSend={handleSend}
                  scenario={scenario}
                  human={human}
                />
              )}

              <div className="line">
                <textarea
                  ref={msgInputRef}
                  className="message-input"
                  aria-label="Message to the other parties"
                  id="msginput"
                  rows={1}
                  placeholder={showOfferForm ? 'Add a message to your offer (optional)' : 'Write a message to the other parties'}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      if (showOfferForm) sendOfferRef.current?.click();
                      else void handleSend();
                    }
                  }}
                  style={{
                    width: '100%',
                    minWidth: 0,
                    minHeight: 40,
                    maxHeight: 132,
                    resize: 'none',
                    overflowX: 'hidden',
                    overflowY: 'auto',
                    whiteSpace: 'pre-wrap',
                    overflowWrap: 'anywhere',
                    lineHeight: 1.45,
                    fontFamily: 'inherit',
                    boxSizing: 'border-box',
                  }}
                />

                <VoiceMicButton
                  onSpeakingChange={setMicSpeaking}
                  scenarioId={scenario.id}
                  currentText={draft}
                  disabled={!myTurn}
                  onTranscriptChange={(nextText) => {
                    const el = msgInputRef.current;
                    const nearBottom = el
                      ? el.scrollHeight - el.scrollTop - el.clientHeight < 36
                      : true;
                    setDraft(nextText);
                    if (nearBottom) {
                      requestAnimationFrame(() => {
                        const target = msgInputRef.current;
                        if (target) target.scrollTop = target.scrollHeight;
                      });
                    }
                  }}
                  onFinish={() => msgInputRef.current?.focus()}
                  onError={(msg) => showToast(msg)}
                />

                <div className="toneprev" data-tip="Live tone preview (trained classifier)">
                  <div
                    className="toneorb"
                    id="toneorb"
                    style={{
                      background: preview
                        ? { warm: '#67d6a3', firm: '#7aa7ff', wary: '#f4c66a', pushy: '#f08b91', neutral: '#556' }[preview.tone]
                        : '#556',
                    }}
                  ></div>
                  <div>
                    <div className="mini" id="tonelbl">
                      {preview ? `${preview.tone} · ${Math.round(preview.emotion.a * 100)}%` : 'tone —'}
                    </div>
                    <div className="meter" title="Estimated emotional intensity">
                      <span
                        id="tonemeter"
                        style={{
                          width: preview
                            ? `${preview.emotion.a * 100}%`
                            : '0%',
                        }}
                      ></span>
                    </div>
                  </div>
                </div>

                {!showOfferForm && <button
                  className="btn primary"
                  onClick={() => void handleSend()}
                  disabled={!myTurn || !draft.trim()}
                >
                  Send
                </button>}
              </div>

              <div className="composer-actions">
                <button
                  className="btn sm"
                  onClick={handleMakeOffer}
                  disabled={!myTurn}
                >
                  Make offer
                </button>
                <button
                  className="btn sm"
                  onClick={handleCounter}
                  disabled={!myTurn || !tableOffer || tableOffer.by === human?.id}
                >
                  Counter
                </button>
                <button className="btn sm" onClick={handleConcede} disabled={!myTurn}>
                  Concede
                </button>
                <button
                  className="btn sm"
                  data-action="accept"
                  onClick={() => void handleAccept()}
                  disabled={!myTurn || !tableOffer || tableOffer.by === human?.id}
                >
                  Accept
                </button>
                <span className="mini" id="turnhint">
                  {myTurn
                    ? tableOffer && tableOffer.by !== human?.id
                      ? 'Respond to the offer on the table'
                      : 'Make your move'
                    : ''}
                </span>
                <button
                  className="btn sm danger"
                  onClick={() => void handleWalkAway()}
                  disabled={!myTurn}
                >
                  Walk away
                </button>
              </div>
            </div>
          )}
        </main>

        {/* ── Right sidebar: Metrics ── */}
        <aside
          className={`card side${rightCollapsed ? ' collapsed' : ''}`}
          id="rightside"
        >
          <button
            className="colbtn"
            onClick={() => setRightCollapsed((v) => !v)}
            aria-expanded={!rightCollapsed}
            aria-label={rightCollapsed ? "Expand metrics" : "Collapse metrics"}
            title={rightCollapsed ? 'Expand' : 'Collapse'}
          >
            {rightCollapsed ? '⟨' : '⟩'}
          </button>

          {!rightCollapsed && (
            <>
              <h3>Metrics</h3>
              <p className="mini">Round {Math.min(engineState.round, engineState.maxRounds)} &middot; {engineState.agents.length} participants</p>
              <div className="sect">
                <h4>Concession lines</h4>
                <p className="mini">Offer scores out of 100. Select a name to highlight its line.</p>
                <ConcessionChart lines={concessionLines} agents={engineState.agents} />
              </div>

              <div className="sect">
                <h4>Stance</h4>
                {engineState.agents.map((agent) => {
                  const target =
                    stanceBars.find((item) => item.agentId === agent.id)?.target || 0;
                  return (
                    <div key={agent.id} className="stance">
                      <span style={{ color: agent.color, fontWeight: 700 }}>
                        {agent.human ? 'You' : agent.name}
                      </span>
                      <div>
                        <div className="bar" style={{ margin: 0 }}>
                          <span
                            style={{
                              width: `${target * 100}%`,
                              background: `linear-gradient(90deg, ${agent.color}88, ${agent.color})`,
                            }}
                          ></span>
                        </div>
                      </div>
                      <b>{Math.round(target * 100)}%</b>
                    </div>
                  );
                })}
                <div className="row between mini">
                  <span>flexible</span>
                  <span>firm</span>
                </div>
              </div>

              <div className="sect">
                <h4>ZOPA overlap</h4>
                {tableOffer ? <ZOPAGauge value={zopaOverlap} /> : <p className="mini">Waiting for an offer</p>}
                <div className="mini" style={{ textAlign: 'center', marginTop: 4 }}>
                  {prac ? 'estimated, opponents hidden' : 'deal zone overlap'}
                </div>
              </div>

              <div className="sect">
                <h4>Deadlock risk</h4>
                <div className="metricline" style={{ marginTop: 0 }}>
                  <span>
                    Stalled {engineState.deadlock.stalled} rd
                    {engineState.deadlock.stalled === 1 ? '' : 's'}, trigger at {useConfigStore.getState().draft.deadlockN || 3}
                  </span>
                  <strong>{Math.round(deadlockRisk * 100)}%</strong>
                </div>
                {engineState.deadlock.detections?.at(-1) && (
                  <div className="metricnote">
                    Last detected in round {engineState.deadlock.detections.at(-1)!.round}: {engineState.deadlock.detections.at(-1)!.stalledRounds} stalled rounds, {Math.round(engineState.deadlock.detections.at(-1)!.risk * 100)}% risk
                  </div>
                )}
                <div className="bar risk">
                  <span style={{ width: `${deadlockRisk * 100}%` }}></span>
                </div>
              </div>

              <div className="sect">
                <h4>Agreement likelihood</h4>
                <div className="metricline" style={{ marginTop: 0 }}>
                  <span>Engine estimate</span>
                  <strong>{Math.round(agreementLikelihood * 100)}%</strong>
                </div>
                <div className="bar">
                  <span style={{ width: `${agreementLikelihood * 100}%` }}></span>
                </div>
              </div>

              {isSim && (
                <div id="simctl" className="simctl">
                  <button
                    className="btn primary"
                    id="playbtn"
                    onClick={() => togglePlay()}
                    disabled={engineState.status === 'deal' || engineState.status === 'breakdown'}
                  >
                    {engineState.status === 'idle' ? 'Start Negotiation' : arenaPlaying ? 'Pause' : 'Play'}
                  </button>
                  <button className="btn" onClick={() => stepOnce()}>
                    Next turn
                  </button>
                  <span className="mini">Speed</span>
                  <div className="seg" id="speedseg">
                    {[0.5, 1, 2, 4].map((speed) => (
                      <button
                        key={speed}
                        className={simulationSpeed === speed ? 'on' : ''}
                        onClick={() => setSimulationSpeed(speed)}
                      >
                        {speed}×
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </aside>
      </div>
    </section>
  );
}

/* ── Transcript message bubble ── */
type Playback = { by: string; entry: Statement; audio: HTMLAudioElement };

const TranscriptMsg = memo(function TranscriptMsg({
  onSpeakerChange,
  entry,
  agents,
  scenario,
  showMindReveal,
}: {
  entry: Statement;
  onSpeakerChange: (playback: Playback | null) => void;
  agents: Agent[];
  scenario: Scenario | null;
  showMindReveal: boolean;
}) {
  const seat = agents.findIndex(item => item.id === entry.by);
  const agent = agents[seat];
  const isMe = Boolean(agent?.human);
  const isOrchestrator = entry.by === 'orchestrator';
  const isMediatorAnalysis = entry.kind === 'mediator_analysis';
  const isMediatorRecommendation = entry.kind === 'mediator_recommendation';
  const isMediator = entry.kind === 'mediator' || isMediatorAnalysis || isMediatorRecommendation;
  const speakerId = isMediator ? 'mediator' : entry.by;
  const voicePreset = isMediator || seat < 0 ? speakerId : portraitForSeat(seat).voicePreset;
  const statementRef = useRef(entry);
  useEffect(() => { statementRef.current = entry; }, [entry]);
  const handlePlayback = useCallback((audio: HTMLAudioElement | null) => {
    onSpeakerChange(audio ? { by: speakerId, entry: statementRef.current, audio } : null);
  }, [onSpeakerChange, speakerId]);
  const isDeadlock = entry.kind === 'deadlock';
  const isDeadlockMonitor = entry.kind === 'system' && Boolean(entry.deadlockStatus);
  const isEvent = entry.kind === 'event';
  const isRound = entry.kind === 'round';
  const isDeal = entry.kind === 'deal';
  const isBreakdown = entry.kind === 'breakdown';
  const why = agent && showMindReveal
    ? safeWhy(entry.rationale, entry.decision ?? entry.kind, scenario)
    : null;
  let className = 'msg';
  if (isMe) className += ' me';
  else if (isMediator) {
    className += ' mediator';
    if (isMediatorAnalysis) className += ' mediator-analysis';
    if (isMediatorRecommendation) className += ' mediator-recommendation';
  }
  else if (isDeadlock) className += ' deadlock';
  else if (isDeadlockMonitor) className += ' deadlock-monitor';
  else if (isRound) className += ' round';
  else if (isEvent) className += ' ev';
  else if (isDeal) className += ' deal';
  else if (isBreakdown) className += ' brk';
  else if (isOrchestrator) className += ' sys';

  return (
    <div className={className}>
      {(isMediator || isDeadlock || isDeadlockMonitor) && (
        <div className={`mediator-label${isDeadlock ? ' deadlock-label' : isDeadlockMonitor ? ' deadlock-monitor-label' : ''}`}>
          <Scale size={14} aria-hidden="true" />
          <span>
            {isDeadlock
              ? 'DEADLOCK DETECTED'
              : isDeadlockMonitor
                ? `DEADLOCK MONITOR · ROUND ${entry.deadlockStatus?.completedRound ?? entry.round}`
                : isMediatorAnalysis
                ? 'MEDIATOR ANALYSIS'
                : isMediatorRecommendation
                  ? 'MEDIATOR RECOMMENDATION'
                  : 'MEDIATOR INTERVENTION'}
          </span>
        </div>
      )}
      <div className="msghead">
        <strong style={{ color: `color-mix(in srgb, ${isMediator ? '#ffd779' : agent?.color || '#9aa9c2'}, black var(--participant-ink, 0%))` }}>
          {isMediator ? 'Mediator' : agent?.name || (isOrchestrator ? 'Orchestrator' : entry.by)}
        </strong>
        {entry.tone && <span className={`chipx stc ${entry.tone}`}>{entry.tone}</span>}
        {entry.decision && entry.decision !== 'message' && (
          <span className={`chipx dec ${entry.decision}`}>{entry.decision}</span>
        )}
        {isMediatorRecommendation && entry.mediationStatus && (
          <span className={`chipx dec ${entry.mediationStatus}`}>
            {{
              proposed: 'awaiting responses',
              rejected: 'participant rejected',
              unresolved: 'mediation unresolved',
              accepted: 'accepted by all participants',
              failed: 'mediation failed',
            }[entry.mediationStatus]}
          </span>
        )}
        {!isOrchestrator && !isRound && !isEvent && !isDeal && !isBreakdown && !isDeadlock && !isDeadlockMonitor && entry.text.trim() && (
          <VoiceListenButton text={entry.text} speakerId={voicePreset} rate={speechRate(entry)} onSpeakerChange={handlePlayback} />
        )}
      </div>
      <div className="msgbody">
        {entry.text.trim() || <span className="msgempty">No response text was provided.</span>}
      </div>
      {why && (
        <p className="msgreason why">
          <strong>Why:</strong> {why}
        </p>
      )}
      {isMediatorRecommendation && entry.x && scenario && (
        <p className="msgreason">
          <strong>Proposed terms:</strong>{' '}
          {scenario.issues
            .map((issue) => `${issue.label}: ${fmtVal(issue, entry.x![issue.id])}`)
            .join(' · ')}
        </p>
      )}
      {entry.deadlockStatus && (
        <p className="msgreason">
          {entry.deadlockStatus.completedRound !== undefined
            ? `Round ${entry.deadlockStatus.completedRound} monitor: `
            : 'Deadlock monitor: '}
          {entry.deadlockStatus.stalledRounds}/
          {entry.deadlockStatus.threshold} stalled rounds ·{' '}
          {Math.round(entry.deadlockStatus.risk * 100)}% risk ·{' '}
          {entry.deadlockStatus.status === 'mediating'
            ? 'mediator response pending'
            : entry.deadlockStatus.status === 'deadlock' || entry.deadlockStatus.detected
              ? 'deadlock detected'
              : entry.deadlockStatus.status === 'stalled'
                ? 'round stalled'
                : entry.deadlockStatus.status === 'monitoring'
                  ? 'elevated risk · monitoring'
                : 'progressing'}
        </p>
      )}
    </div>
  );
});

function safeWhy(
  reason: string | undefined,
  action: string,
  scenario: Scenario | null,
): string {
  const text = reason?.trim();
  const privateDetail =
    /[\d₹$€£¥]|\b(?:batna|walk[\s-]?away|reserve|reservation|reserved|lakh|crore|lpa|rupees?|inr|thousand|million|billion|dozen|half|quarter|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)\b|\b(?:my|our)\s+(?:private\s+|hidden\s+)?target\b|\b(?:system prompt|chain of thought|(?:private|internal|confidential|hidden)\s+(?:instructions?|objectives?|strategy))\b/i;
  const firstSentence = text?.split(/(?<=[.!?])\s+/)[0].trim();
  const actionPatterns: Record<string, RegExp> = {
    open: /\b(?:open(?:ed|ing)?|start(?:ed|ing)?|propos(?:e|ed|ing|al)|anchor(?:ed|ing)?)\b/i,
    counter: /\b(?:counter(?:ed|ing|offer)?|revis(?:e|ed|ing)|adjust(?:ed|ing)|conced(?:e|ed|ing)|mov(?:e|ed|ing))\b/i,
    accept: /\b(?:accept(?:ed|ing)?|agree(?:d|ing)?|approv(?:e|ed|ing)|workable|suitable|works?)\b/i,
    reject: /\b(?:reject(?:ed|ing)?|declin(?:e|ed|ing)|unacceptable|did not meet|does not meet|failed to meet)\b/i,
    message: /\b(?:address(?:ed|ing)?|respond(?:ed|ing)?|answer(?:ed|ing)?|clarif(?:y|ied|ying)|discuss(?:ed|ing)?)\b/i,
    walk: /\b(?:walk(?:ed|ing)? away|leave|left|withdraw(?:ing)?)\b/i,
    offer: /\b(?:open(?:ed|ing)?|propos(?:e|ed|ing|al))\b/i,
  };
  const factorTerms = (scenario?.issues ?? []).flatMap((issue) => [
    issue.label,
    issue.id.replace(/_/g, ' '),
    ...(issue.aliases ?? []),
  ]);
  const hasFactor = (value: string) => factorTerms.some((factor) => {
    const escaped = factor.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return escaped && new RegExp(`(^|[^\\w])${escaped}($|[^\\w])`, 'i').test(value);
  });
  const pattern = actionPatterns[action];
  const contradictory =
    (action === 'accept' && /\b(?:reject|decline|cannot accept|won't accept|not acceptable)\b/i.test(firstSentence ?? '')) ||
    (action !== 'accept' && /\b(?:i|we)\s+(?:accept|agree|approve)(?:ed|s|d)?\b/i.test(firstSentence ?? ''));
  if (
    firstSentence &&
    firstSentence.length <= 180 &&
    !privateDetail.test(text ?? '') &&
    pattern?.test(firstSentence) &&
    !contradictory &&
    hasFactor(firstSentence)
  ) {
    return firstSentence;
  }

  const factors = (scenario?.issues ?? []).slice(0, 2).map((issue) => issue.label.toLowerCase());
  const factorText = factors.length > 1
    ? `${factors[0]} and ${factors[1]}`
    : factors[0] ?? 'the current terms';
  if (action === 'open' || action === 'offer') {
    return `I opened by putting ${factorText} on the table for discussion.`;
  }
  if (action === 'counter') {
    return `I countered to keep ${factorText} under discussion against the current offer.`;
  }
  if (action === 'accept') {
    return `I accepted because the current package works across ${factorText}.`;
  }
  if (action === 'walk') {
    return `I walked away because the available package did not meet my needs on ${factorText}.`;
  }
  if (action === 'reject') {
    return `I rejected because the current package did not meet my needs on ${factorText}.`;
  }
  return `I addressed the current point on ${factorText} without changing the offer.`;
}
