/**
 * Live practice mode: a human talks to the AI agents in plain language, in real time.
 *
 *   human text -> understand (rules, then Gemini) -> negotiation move?  -> the team's engine + practice kit
 *                                                 -> not a move?        -> in-character reply, turn kept
 *   engine decision (accept / reject / counter + exact numbers) -> voice (Gemini, checked) -> chat
 *
 * Every step is emitted as an event, so the browser demo and the terminal can show what happened
 * underneath: how the message was read, which calls went to the model, what was checked.
 */
import { ALL_ON } from './kit';
import { fmtVal, getScenario, toneModel, type Agent, type TranscriptEntry } from './engine';
import { TURN_INTENTS, understand, type Understanding } from './intent';
import { makeLLM, onLLMCall, type LLM, type LLMCall } from './llm';
import { isCounterpart } from './moves';
import { createPracticeSession, type PracticeSession } from './session';
import { applyHumanTone } from './tone';
import type { Check } from './types';
import { makeVoice, offScriptReply, type VoiceResult } from './voice';
import { getPack } from '../packs';

export type LiveEvent =
  | { type: 'human'; text: string }
  | { type: 'understood'; u: Understanding; turnUsed: boolean }
  | { type: 'ai'; agentId: string; name: string; color: string; decision: string; text: string; terms?: string; tone?: string; voice?: VoiceResult; checks: Check[] }
  | { type: 'reply'; agentId: string; name: string; color: string; text: string; voice: VoiceResult; intent: string }
  | { type: 'system'; text: string }
  | { type: 'note'; text: string }
  | { type: 'checks'; actor: string; checks: Check[] }
  | { type: 'llm'; call: LLMCall }
  | { type: 'thinking'; on: boolean }
  | { type: 'state'; state: LiveSnapshot };

export interface LiveSnapshot {
  status: string; endReason: string; round: number; maxRounds: number;
  scenario: string; provider: string; model: string;
  you: { id: string; name: string; title: string; goal: string; limits: string[] };
  table: null | { by: string; byName: string; terms: string };
  agents: { id: string; name: string; title: string; color: string; trustInYou: number; counterpart: boolean }[];
  checks: { pass: number; fail: number };
  pending: null | 'accept' | 'walk';
}

export interface LiveOptions {
  scenario: 'vendor' | 'job' | 'budget';
  seat?: string;
  /** 'gemini' | 'offline' | 'auto' (Gemini when a key is found), or a ready LLM (tests) */
  provider?: string | LLM | null;
  /** let Gemini read the human's messages too (default true when a model is on) */
  llmUnderstanding?: boolean;
  rounds?: number;
  /** different limits and openings every session (default true) */
  randomize?: boolean;
}

export async function createLiveSession(o: LiveOptions) {
  const llm: LLM | null = typeof o.provider === 'object' ? o.provider : makeLLM(o.provider ?? 'auto');
  const listeners = new Set<(e: LiveEvent) => void>();
  const emit = (e: LiveEvent) => listeners.forEach(fn => { try { fn(e); } catch { /* keep going */ } });
  const pack = getPack(o.scenario) ?? undefined;
  const voices = new Map<string, VoiceResult>();

  let s!: PracticeSession;
  const voice = makeVoice(llm, {
    scenario: getScenario(o.scenario), pack, state: () => s.state(), humanId: () => s.human()?.id,
    moveFor: id => s.kit.lastMove[id],
    onVoice: (agent, r) => voices.set(agent.id, r),
  });
  s = await createPracticeSession({ scenario: o.scenario, seat: o.seat, kit: { ...ALL_ON, reactions: false }, rounds: o.rounds, rephrase: voice, randomize: o.randomize ?? true });

  const unsubscribe = onLLMCall(call => emit({ type: 'llm', call }));
  const sc = s.scenario, S = () => s.state(), me = () => s.human();
  let shown = S().transcript.length;
  let offStreak = 0;
  let pending: null | 'accept' | 'walk' = null;
  let busy: Promise<void> = Promise.resolve();
  let checksPass = 0, checksFail = 0;
  const humanChecks: Check[][] = [];

  s.kit.onReport(r => {
    for (const c of r.checks) c.pass ? checksPass++ : checksFail++;
    if (r.human) humanChecks.push(r.checks);
  });

  const agentById = (id: string) => S().agents.find(a => a.id === id);
  const termsText = (x?: Record<string, number> | null) => x ? sc.issues.map(i => `${i.label} ${fmtVal(i, x[i.id])}`).join(', ') : '';
  const tableNumbers = () => {
    const t = S().table; if (!t) return [];
    return sc.issues.flatMap(i => { const v = t.x[i.id]; return [v, Math.round(v)]; });
  };
  const tableLine = () => {
    const t = S().table, h = me();
    if (!t) return 'No offer is on the table yet. What would you propose?';
    if (t.by === h.id) return `Your offer is on the table: ${termsText(t.x)}.`;
    return `${agentById(t.by)?.name ?? t.by}'s offer is on the table: ${termsText(t.x)}.`;
  };
  const counterparts = () => S().agents.filter(a => !a.human && isCounterpart(a, me(), sc));
  const speaker = (): Agent => {
    const t = S().table;
    const byTable = t && t.by !== me().id ? agentById(t.by) : undefined;
    if (byTable && counterparts().some(c => c.id === byTable.id)) return byTable;
    const lastAI = [...S().transcript].reverse().find(e => e.by && agentById(e.by) && !agentById(e.by)!.human);
    const la = lastAI ? agentById(lastAI.by!) : undefined;
    if (la && counterparts().some(c => c.id === la.id)) return la;
    return counterparts()[0] ?? S().agents.find(a => !a.human)!;
  };
  const history = () => S().transcript.filter(e => e.by && e.text && e.kind !== 'round').slice(-6).map(e => `${e.name}: ${e.text}`);

  function snapshot(): LiveSnapshot {
    const st = S(), h = me(), t = st.table;
    return {
      status: st.status, endReason: st.endReason || '', round: st.round, maxRounds: st.maxRounds,
      scenario: sc.name, provider: llm ? llm.provider : 'offline', model: llm ? llm.model : 'rules + engine',
      you: { id: h.id, name: h.name, title: h.title, goal: h.goal,
        limits: sc.issues.filter(i => h.prefs[i.id] && h.w[i.id] > 0.001).map(i => `${i.label}: best ${fmtVal(i, h.prefs[i.id].ideal)}, worst ${fmtVal(i, h.prefs[i.id].reserve)}`) },
      table: t ? { by: t.by, byName: t.by === h.id ? 'You' : agentById(t.by)?.name ?? t.by, terms: termsText(t.x) } : null,
      agents: st.agents.filter(a => !a.human).map(a => ({ id: a.id, name: a.name, title: a.title, color: a.color,
        trustInYou: Math.round((st.trust[a.id]?.[h.id] ?? 0.5) * 100), counterpart: isCounterpart(a, h, sc) })),
      checks: { pass: checksPass, fail: checksFail }, pending,
    };
  }

  /** push transcript entries the engine added since last time */
  function flush() {
    const T = S().transcript;
    for (; shown < T.length; shown++) {
      const e = T[shown] as TranscriptEntry & Record<string, any>;
      if (e.kind === 'round') continue;
      const a = e.by ? agentById(e.by) : undefined;
      if (a?.human) continue;
      if (a) {
        const rep = [...s.kit.reports].reverse().find(r => r.actorId === a.id && r.turn === e.turn);
        emit({ type: 'ai', agentId: a.id, name: a.name, color: a.color, decision: e.decision || e.kind, text: e.text,
          terms: e.x ? termsText(e.x) : undefined, tone: e.tone, voice: voices.get(a.id), checks: rep?.checks ?? [] });
        voices.delete(a.id);
      } else if (e.text) emit({ type: 'system', text: e.text });
    }
  }

  async function runAI() {
    emit({ type: 'thinking', on: true });
    for (let i = 0; i < 60 && S().status === 'running' && !s.sim.isHumanTurn(); i++) {
      await s.sim.step();
      flush();
    }
    emit({ type: 'thinking', on: false });
    flush();
  }

  function endLine() {
    const st = S();
    return st.status === 'deal' ? `Deal reached: ${termsText(st.table?.x)}.` : `The negotiation ended without a deal${st.endReason ? ` (${st.endReason})` : ''}.`;
  }

  function act(a: { type: 'offer' | 'accept' | 'message' | 'walk'; text?: string; x?: Record<string, number> }) {
    const before = humanChecks.length;
    const r: any = s.act(a);
    shown = Math.max(shown, S().transcript.length);
    if (r?.err) emit({ type: 'system', text: `The engine refused that: ${r.err}` });
    for (const n of r?.kit?.notes ?? []) emit({ type: 'note', text: n });
    if (r?.tone?.label && r.tone.label !== 'neutral' && a.text) emit({ type: 'note', text: `Tone read as ${r.tone.label} (${Math.round((r.tone.p?.[r.tone.label] ?? 0) * 100)}%).` });
    for (const cs of humanChecks.slice(before)) if (cs.length) emit({ type: 'checks', actor: 'You', checks: cs });
    return r;
  }

  function queue(fn: () => Promise<void>) { const p = busy.then(fn); busy = p.catch(() => {}); return p; }

  async function handle(text: string) {
    emit({ type: 'human', text });
    // never act out of turn: if the agents are still talking, let them finish first
    if (S().status === 'running' && !s.sim.isHumanTurn()) await runAI();
    if (S().status !== 'running') {
      emit({ type: 'system', text: `${endLine()} Start a new session to practise again.` });
      return;
    }
    const lines = history();
    const u = await understand(text, { scenario: sc, pack, table: S().table?.x, tableText: S().table ? termsText(S().table!.x) : '', lastLines: lines },
      o.llmUnderstanding === false ? null : llm);
    let intent = u.intent;

    // answers to a pending confirmation come first
    if (pending) {
      const p = pending; pending = null;
      if (intent === 'yes' || (p === 'accept' && intent === 'accept') || (p === 'walk' && intent === 'walk')) {
        emit({ type: 'understood', u: { ...u, why: `confirms: ${p}` }, turnUsed: true });
        act(p === 'accept' ? { type: 'accept', text: text.length > 3 ? text : 'I accept these terms.' } : { type: 'walk', text: 'We are walking away from this.' });
        await runAI(); emit({ type: 'state', state: snapshot() }); return;
      }
      if (intent === 'no') {
        emit({ type: 'understood', u, turnUsed: false });
        emit({ type: 'system', text: p === 'walk' ? 'Okay, staying at the table.' : 'Okay, not accepting yet.' });
        emit({ type: 'state', state: snapshot() }); return;
      }
    }

    const t = S().table, h = me();
    if (intent === 'accept' || intent === 'yes') {
      if (!t) intent = 'unclear';
      else if (t.by === h.id) {
        emit({ type: 'understood', u, turnUsed: false });
        emit({ type: 'system', text: 'The offer on the table is your own. The others have to respond to it, or you can change it.' });
        emit({ type: 'state', state: snapshot() }); return;
      } else if (intent === 'yes' || u.confidence < 0.8) {
        pending = 'accept';
        emit({ type: 'understood', u, turnUsed: false });
        emit({ type: 'system', text: `Do you accept ${agentById(t.by)?.name}'s offer: ${termsText(t.x)}? (yes / no)` });
        emit({ type: 'state', state: snapshot() }); return;
      }
    }
    if (intent === 'walk') {
      pending = 'walk';
      emit({ type: 'understood', u, turnUsed: false });
      emit({ type: 'system', text: `Walk away and fall back on your alternative (${h.batnaText})? (yes / no)` });
      emit({ type: 'state', state: snapshot() }); return;
    }

    if (TURN_INTENTS.includes(intent)) {
      offStreak = 0;
      emit({ type: 'understood', u: { ...u, intent }, turnUsed: true });
      if (intent === 'offer' && u.terms) act({ type: 'offer', text, x: u.terms });
      else if (intent === 'accept') act({ type: 'accept', text });
      else act({ type: 'message', text });
      await runAI();
      emit({ type: 'state', state: snapshot() });
      return;
    }

    // not a negotiation move: answer in character, keep the turn, and let tone still count
    // questions about the deal are fair at any time; only stalling (nonsense, small talk, insults) counts
    const stalling = !['status', 'probe', 'meta', 'help', 'no'].includes(intent);
    if (stalling) offStreak++;
    const passTurn = offStreak >= 3;
    emit({ type: 'understood', u: { ...u, intent }, turnUsed: passTurn });
    if (intent === 'abuse' || intent === 'thanks' || intent === 'greeting') {
      const tone = toneModel.classify(text);
      if (intent === 'abuse' && tone.label !== 'pushy') tone.label = 'pushy';
      const d = applyHumanTone(S(), h.id, tone);
      if (d) emit({ type: 'note', text: `Tone ${tone.label}: trust ${d > 0 ? '+' : ''}${d} across the table.` });
    }
    const who = speaker();
    const r = await offScriptReply({ intent, agent: who, scenario: sc, humanText: text, tableLine: tableLine(),
      tableNumbers: tableNumbers(), history: lines, streak: Math.max(0, offStreak - 1) }, llm);
    emit({ type: 'reply', agentId: who.id, name: who.name, color: who.color, text: r.text, voice: r, intent });
    if (passTurn) {
      offStreak = 0;
      emit({ type: 'note', text: 'Three messages in a row without a move: the turn passes, as it would at a real table.' });
      act({ type: 'message', text });
      await runAI();
    }
    emit({ type: 'state', state: snapshot() });
  }

  return {
    llm, scenario: sc, session: s,
    on(fn: (e: LiveEvent) => void) { listeners.add(fn); return () => listeners.delete(fn); },
    snapshot,
    /** start: let the AI agents open, until it is the human's turn */
    start() { return queue(async () => { emit({ type: 'state', state: snapshot() }); await runAI(); emit({ type: 'state', state: snapshot() }); }); },
    /** handle one message; the opening and all messages are processed strictly one at a time */
    say(text: string) { return queue(() => handle(String(text ?? ''))); },
    close() { unsubscribe(); listeners.clear(); },
  };
}
export type LiveSession = Awaited<ReturnType<typeof createLiveSession>>;
