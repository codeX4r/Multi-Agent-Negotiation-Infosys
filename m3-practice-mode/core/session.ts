import { PATCHES, buildEngineConfig, createSimulation, getScenario, type SimulationState } from './engine';
import { ALL_ON, CHECKS_ONLY, attachPracticeKit, type KitOptions, type PracticeKit } from './kit';

export interface SessionOptions {
  scenario: 'vendor' | 'job' | 'budget';
  /** role the human plays (default: the scenario's first role) */
  seat?: string;
  /** true = full kit, false = current engine with checks only, or a custom option set */
  kit?: boolean | KitOptions;
  rounds?: number;
  climate?: 'stable' | 'volatile' | 'crisis';
  /** custom wording hook for AI turns (the live mode plugs Gemini in here); set before the kit attaches */
  rephrase?: (agent: any, info: any) => Promise<string | null>;
  /** give every agent slightly different limits, priorities and openings each session (live mode) */
  randomize?: boolean;
}

/**
 * Shift each agent's ideal and walk-away values by a few slider steps (up to about 12% of the range),
 * and its priorities by up to 15%, so no two sessions open with the same numbers. Directions are kept
 * (a buyer still wants a lower price) and every value stays inside the scenario's ranges.
 */
function jitterRoles(sc: ReturnType<typeof getScenario>) {
  const r = (a: number, b: number) => a + Math.random() * (b - a);
  const overrides: Record<string, any> = {};
  for (const role of sc.roles) {
    const prefs: Record<string, any> = {};
    for (const [id, p] of Object.entries(role.prefs) as [string, any][]) {
      const is = sc.issues.find(i => i.id === id);
      if (!is) { prefs[id] = p; continue; }
      const maxSteps = Math.max(1, Math.round((0.12 * (is.max - is.min)) / is.step));
      const shift = () => Math.round(r(-maxSteps, maxSteps)) * is.step;
      const clampV = (v: number) => Math.min(is.max, Math.max(is.min, v));
      const dir = Math.sign(p.ideal - p.reserve) || 1;
      let ideal = clampV(p.ideal + shift()), reserve = clampV(p.reserve + shift());
      if (Math.sign(ideal - reserve) !== dir || Math.abs(ideal - reserve) < 2 * is.step) { ideal = p.ideal; reserve = p.reserve; }
      prefs[id] = { ...p, ideal, reserve, w: p.w * r(0.85, 1.15) };
    }
    const total = Object.values(prefs).reduce((a: number, p: any) => a + p.w, 0) as number;
    for (const p of Object.values(prefs) as any[]) p.w = p.w / total;
    overrides[role.id] = { prefs, batnaU: Math.min(0.42, Math.max(0.22, role.batnaU + r(-0.04, 0.04))) };
  }
  return overrides;
}

/** A headless practice-mode session on the team's real engine (used by the demos and validator). */
/** finer steps for money terms in live sessions, so numbers look like real quotes (₹12,37,000, not ₹12,40,000) */
function finerSteps(sc: { issues: { kind: string; step: number }[] }) {
  for (const is of sc.issues) {
    if (is.kind === 'inr') is.step = 1000;
    if (is.kind === 'lpa') is.step = 0.1;
  }
}

export async function createPracticeSession(o: SessionOptions) {
  const sc = getScenario(o.scenario);
  if (o.randomize) finerSteps(sc);
  const seat = o.seat ?? sc.roles[0].id;
  const draft = {
    scenarioId: o.scenario, mode: 'practice' as const, seats: sc.roles.map(r => r.id),
    human: sc.roles.findIndex(r => r.id === seat), climate: o.climate ?? 'volatile', eventFreq: 2,
    rounds: o.rounds ?? 12, deadlockN: 3, backdrop: sc.backdrop,
    roles: ['timekeeper', 'mediator', 'enforcer', 'injector', 'auditor'], autonomy: 2 as const,
    ...(o.randomize ? { roleOverrides: jitterRoles(sc) } : {}),
  };
  if (draft.human < 0) throw new Error(`Unknown seat "${seat}" for ${o.scenario}`);
  // the own-limits engine fix is part of the kit; without the kit the original engine runs unchanged
  PATCHES.ownLimits = o.kit !== false;
  const sim = createSimulation();
  const config = buildEngineConfig(draft);
  if (o.randomize) finerSteps(config.scenarioDef as any);
  await sim.init(config);
  const engine = (sim as any).engine;
  engine.delay = async () => {};            // skip the UI's thinking animation delay
  if (o.rephrase) { engine.hooks = engine.hooks || {}; engine.hooks.rephrase = o.rephrase; }
  const options = o.kit === true || o.kit === undefined ? ALL_ON : o.kit === false ? CHECKS_ONLY : { ...ALL_ON, ...o.kit };
  const kit: PracticeKit = attachPracticeKit(sim, options);
  const state = (): SimulationState => sim.getState()!;
  return {
    sim, engine, kit, scenario: sc, seat,
    state,
    human: () => sim.getHumanAgent()!,
    /** let the AI agents play until it is the human's turn or the session ends */
    async runAI(maxSteps = 60) {
      for (let i = 0; i < maxSteps && state().status === 'running' && !sim.isHumanTurn(); i++) await sim.step();
    },
    act: (a: { type: 'offer' | 'accept' | 'message' | 'walk'; text?: string; x?: Record<string, number> }) =>
      sim.humanAct(a) as ReturnType<typeof sim.humanAct> & { kit?: { notes: string[] } },
  };
}
export type PracticeSession = Awaited<ReturnType<typeof createPracticeSession>>;
