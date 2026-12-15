/**
 * The one place that points at the team's practice-mode engine.
 * engine/ is an unchanged copy of frontend/src/engine (dev/parth, commit efc98b0), so this
 * folder runs on any branch. Inside the app, point these paths at frontend/src/engine instead.
 * Each name is imported from the file that defines it, so this works whether the engine
 * is loaded as ES modules (Next.js, Vite, esbuild) or CommonJS (plain Node + tsx).
 * If this folder moves inside the frontend, only these paths change.
 */
export { utility, snap, applyConstraint, progress, idealOffer, PATCHES } from '../engine/utility';
export { fmtVal, clamp } from '../engine/types';
export { toneModel } from '../engine/tone-classifier';
export { createSimulation, buildEngineConfig } from '../engine/simulation';
export { getScenario } from '../engine/scenarios';
export { NegotiationEngine } from '../engine/orchestrator';
export type {
  Agent, Issue, IssueKind, PersonalityType, Scenario, SimulationState, ToneLabel, ToneResult, TranscriptEntry,
} from '../engine/types';
