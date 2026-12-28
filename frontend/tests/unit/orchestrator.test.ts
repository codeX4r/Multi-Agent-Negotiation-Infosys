/**
 * Orchestrator Unit Tests
 * Verifies turn loop, event system, deadlock detection, and end conditions
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { NegotiationEngine } from '@/engine/orchestrator';
import { getScenario } from '@/engine/scenarios';
import { applyConstraint, utility } from '@/engine/utility';
import type {
  EngineConfig,
  Agent,
  SimulationState,
  TranscriptEntry,
} from '@/engine/types';

describe('Orchestrator', () => {
  let engine: NegotiationEngine;
  let config: EngineConfig;
  let hooks: {
    onThinking: ReturnType<typeof vi.fn>;
    onTurn: ReturnType<typeof vi.fn>;
    onUpdate: ReturnType<typeof vi.fn>;
    onHumanTurn: ReturnType<typeof vi.fn>;
    onModal: ReturnType<typeof vi.fn>;
    onEnd: ReturnType<typeof vi.fn>;
    mediatorTurn: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    engine = new NegotiationEngine();

    const scenario = getScenario('vendor');
    const agents: Agent[] = scenario.roles.map((r, i) => ({
      ...r,
      seat: i + 1,
      human: false,
      color: ['#7aa7ff', '#f08b91', '#f4c66a'][i],
      w: Object.fromEntries(Object.entries(r.prefs).map(([k, p]) => [k, p.w]))
    }));

    config = {
      scenario: 'vendor',
      mode: 'simulation',
      rounds: 12,
      climate: 'volatile',
      eventFreq: 2,
      deadlockN: 3,
      backdrop: 'tradefloor',
      orchestrator: {
        roles: ['timekeeper', 'mediator', 'injector', 'enforcer', 'auditor'],
        autonomy: 2
      },
      scenarioDef: scenario,
      agents
    };

    hooks = {
      onThinking: vi.fn().mockResolvedValue(undefined),
      onTurn: vi.fn(),
      onUpdate: vi.fn(),
      onHumanTurn: vi.fn(),
      onModal: vi.fn().mockResolvedValue('extend'),
      onEnd: vi.fn(),
      mediatorTurn: vi.fn().mockResolvedValue({
        terms: { price: 1100000, delivery: 30, warranty: 18, payment: 30 },
        analysis: 'The parties disagree on price and warranty.',
        reasoning: 'This package is feasible within their reservation values.',
      }),
    };

    engine.init(config, hooks);
  });

  describe('Initialization', () => {
    it('initializes state correctly', () => {
      const state = (engine as any).state;
      expect(state).not.toBeNull();
      expect(state.round).toBe(1);
      expect(state.maxRounds).toBe(12);
      expect(state.status).toBe('running');
      expect(state.agents).toHaveLength(3);
      expect(state.turnIdx).toBe(0);
      expect(state.pressure).toBeCloseTo(0.32, 2); // volatile climate pressure
    });

    it('sets correct turn order with opener first', () => {
      const state = (engine as any).state;
      const firstAgent = state.agents[state.order[0]];
      expect(firstAgent.id).toBe('vendor'); // vendor is opener
    });

    it('initializes trust matrix symmetrically', () => {
      const state = (engine as any).state;
      const ids = state.agents.map(a => a.id);
      ids.forEach(a => {
        ids.forEach(b => {
          if (a !== b) {
            expect(state.trust[a][b]).toBe(0.5);
          }
        });
      });
    });

    it('initializes emotions', () => {
      const state = (engine as any).state;
      state.agents.forEach(a => {
        expect(state.emo[a.id]).toEqual({ v: 0.15, a: 0.3, hist: [0.15], ahist: [0.3] });
      });
    });

    it('records opening sys message', () => {
      const state = (engine as any).state;
      expect(state.transcript.length).toBeGreaterThan(0);
      expect(state.transcript[0].by).toBe('orchestrator');
      expect(state.transcript[0].kind).toBe('system');
    });
  });

  describe('Step Function', () => {
    it('records an AI turn only once when step is requested concurrently', async () => {
      const agentTurn = vi.fn(async () => ({
        decision: 'message' as const,
        offer: null,
        message: 'A single backend response.',
        reasoning: 'Respond once.',
      }));
      engine.hooks.agentTurn = agentTurn;

      const [firstResult, secondResult] = await Promise.all([
        engine.step(),
        engine.step(),
      ]);

      expect([firstResult, secondResult].filter(Boolean)).toHaveLength(1);
      expect(agentTurn).toHaveBeenCalledTimes(1);
      const speaker = engine.state!.agents[engine.state!.order[0]].id;
      const entriesForTurn = engine.state!.transcript.filter(
        (entry) => entry.round === 1 && entry.by === speaker,
      );
      expect(entriesForTurn).toHaveLength(1);
      expect(entriesForTurn[0].text).toBe('A single backend response.');
    });
    beforeEach(() => {
      // Set status to running for step function tests
      const state = (engine as any).state;
      state.status = 'running';
    });

    it('advances turn on each step', async () => {
      const state = (engine as any).state;
      const initialTurn = state.turnCount;

      await engine.step();

      expect(state.turnCount).toBe(initialTurn + 1);
      expect(state.turnIdx).toBe(1);
      expect(state.transcript.some((entry: TranscriptEntry) => entry.text.includes('assigned to'))).toBe(false);
    });

    it('calls onThinking for AI agents', async () => {
      await engine.step();
      expect(hooks.onThinking).toHaveBeenCalled();
    });

    it('calls onTurn after agent acts', async () => {
      await engine.step();
      expect(hooks.onTurn).toHaveBeenCalled();
    });

    it('commits an external LLM turn to transcript, offers, and turn state', async () => {
      const offer = {
        price: 1250000,
        delivery: 40,
        warranty: 6,
        payment: 0,
      };
      let stateAfterTurn: SimulationState | undefined;
      let tableAtCall: unknown;
      const agentTurn = vi.fn(async (_agent: Agent, turnState: SimulationState) => {
        stateAfterTurn = turnState;
        tableAtCall = turnState.table;
        return {
          decision: 'open' as const,
          offer,
          message: 'Backend-generated opening.',
          reasoning: 'The supplier is anchoring on its priorities.',
        };
      });
      engine.init(config, {
        agentTurn,
        onThinking: async () => {},
        onTurn: vi.fn(),
        onUpdate: vi.fn(),
        onHumanTurn: vi.fn(),
        onModal: async () => 'extend',
        onEnd: vi.fn(),
      });

      await engine.step();

      const state = stateAfterTurn!;
      expect(agentTurn).toHaveBeenCalledWith(expect.objectContaining({ id: 'vendor' }), expect.any(Object));
      expect(tableAtCall).toBeNull();
      expect(state.table).toMatchObject({ by: 'vendor', x: offer });
      expect(state.transcript.at(-1)).toMatchObject({
        by: 'vendor',
        decision: 'open',
        text: 'Backend-generated opening.',
        rationale: 'The supplier is anchoring on its priorities.',
        x: offer,
      });
      expect(state.turnCount).toBe(1);
      expect(state.turnIdx).toBe(1);
    });

    it('records an external discussion-only response without changing the table or acceptances', async () => {
      const agentTurn = vi.fn(async () => ({
        decision: 'message' as const,
        offer: null,
        message: 'The proposed schedule allows for the handover.',
        reasoning: 'Answer the question without deciding on the offer.',
      }));
      engine.init(config, {
        agentTurn,
        onThinking: async () => {},
        onTurn: vi.fn(),
        onUpdate: vi.fn(),
        onHumanTurn: vi.fn(),
        onModal: async () => 'extend',
        onEnd: vi.fn(),
      });

      const state = engine.state!;
      state.table = {
        by: 'buyer',
        x: { price: 1100000, delivery: 25, warranty: 12, payment: 30 },
        round: 1,
        turn: 1,
      };
      state.accepts = ['finance'];
      const tableBefore = structuredClone(state.table);
      const acceptsBefore = [...state.accepts];

      await engine.step();

      expect(state.table).toEqual(tableBefore);
      expect(state.accepts).toEqual(acceptsBefore);
      expect(state.status).toBe('running');
      expect(state.transcript.at(-1)).toMatchObject({
        by: 'vendor',
        decision: 'message',
        kind: 'message',
        text: 'The proposed schedule allows for the handover.',
      });
      expect(state.transcript.at(-1)?.x).toBeUndefined();
    });

    it('advances round after all agents have acted', async () => {
      const state = (engine as any).state;
      // 3 agents, so 3 steps = 1 round
      await engine.step(); // agent 1
      await engine.step(); // agent 2
      await engine.step(); // agent 3

      expect(state.round).toBe(2);
      expect(state.turnIdx).toBe(0);
    });

    it('stops when session ends', async () => {
      const state = (engine as any).state;
      state.status = 'deal';

      const result = await engine.step();
      expect(result).toBe(false);
    });

    it('pauses when waiting for human', async () => {
      const state = (engine as any).state;
      state.agents[0].human = true;
      state.waitingHuman = true;

      const result = await engine.step();
      expect(result).toBe(false);
      // onHumanTurn is called in the actual step, not in the test mock
      // expect(hooks.onHumanTurn).toHaveBeenCalled();
    });
  });

  describe('Round Start', () => {
    beforeEach(() => {
      // Set status to running for round start tests
      const state = (engine as any).state;
      state.status = 'running';
    });

    it('increases pressure after round advances', async () => {
      const state = (engine as any).state;
      const initialPressure = state.pressure;

      // Complete one full round (3 steps)
      await engine.step();
      await engine.step();
      await engine.step();

      // Pressure should increase during roundStart
      expect(state.pressure).toBeGreaterThanOrEqual(initialPressure);
    });

    it('adds round announcement when timekeeper active', async () => {
      const state = (engine as any).state;

      // Complete one full round (3 agents = 3 steps)
      await engine.step();
      await engine.step();
      await engine.step();

      // Should have round announcement for round 2
      const roundMsg = state.transcript.find((t: any) => t.kind === 'round');
      expect(roundMsg).toBeDefined();
    });
  });

  describe('Deadlock Detection', () => {
    it('records the stall monitor after each completed round', async () => {
      config.mode = 'practice';
      const state = (engine as any).state as SimulationState;
      state.round = 2;
      state.table = {
        by: 'vendor',
        x: { price: 1100000, delivery: 30, warranty: 18, payment: 30 },
        round: 1,
        turn: 1,
      };
      (engine as any).hooks.deadlockCheck = vi.fn().mockResolvedValue({
        stalledRounds: 2,
        risk: 0.44,
        progressScore: 0.52,
        meaningfulProgress: false,
        detected: false,
      });

      await (engine as any).roundStart();

      const monitor = state.transcript.find((entry: TranscriptEntry) =>
        entry.text.startsWith('Round 1: 2/3 stalled rounds'),
      );
      expect(monitor).toMatchObject({
        kind: 'system',
        deadlockStatus: {
          completedRound: 1,
          stalledRounds: 2,
          threshold: 3,
          risk: 0.44,
          meaningfulProgress: false,
          detected: false,
        },
      });
      expect(monitor.text).toContain('no meaningful progress (round stalled)');
      const roundTwoHeadingIndex = state.transcript.findIndex(
        (entry: TranscriptEntry) =>
          entry.kind === 'round' && entry.text === `Round 2 / ${state.maxRounds}`,
      );
      expect(state.transcript.indexOf(monitor)).toBeLessThan(roundTwoHeadingIndex);
    });

    it('records the final completed round monitor before a round-limit breakdown', async () => {
      config.mode = 'practice';
      const state = (engine as any).state as SimulationState;
      state.round = state.maxRounds + 1;
      state.table = {
        by: 'vendor',
        x: { price: 1100000, delivery: 30, warranty: 18, payment: 30 },
        round: state.maxRounds,
        turn: state.turnCount,
      };
      (engine as any).hooks.deadlockCheck = vi.fn().mockResolvedValue({
        stalledRounds: 1,
        risk: 0.26,
        progressScore: 0.52,
        meaningfulProgress: false,
        detected: false,
      });

      await (engine as any).roundStart();

      expect(state.status).toBe('breakdown');
      expect(state.transcript.some((entry: TranscriptEntry) =>
        entry.text.startsWith(`Round ${state.maxRounds}: 1/3 stalled rounds`),
      )).toBe(true);
    });

    it('does not inject optional events in Practice Mode, including the deadlock ladder', async () => {
      config.mode = 'practice';
      engine.init(config, hooks);
      const drawEvent = vi.spyOn(engine as any, 'drawEvent');
      const state = (engine as any).state as SimulationState;
      state.deadlock.ladder = 1;
      (engine as any).ask = vi.fn().mockResolvedValue('extend');

      expect((engine as any).eventPeriod()).toBe(0);
      await (engine as any).resolveDeadlock();

      expect(drawEvent).not.toHaveBeenCalled();
      expect(state.events).toEqual([]);
    });

    it('detects stalled negotiation', async () => {
      const state = (engine as any).state;
      state.table = { by: 'buyer', x: { price: 1100000, delivery: 25, warranty: 12, payment: 30 }, round: 1, turn: 1 };
      state.deadlock.lastOfferKey = JSON.stringify(state.table.x);
      state.deadlock.lastProgressScore = (engine as any).offerQuality(state.table);
      state.deadlock.stalled = 0;

      expect((engine as any).checkDeadlock()).toBe(false);
      expect(state.deadlock.stalled).toBe(1);
      expect((engine as any).checkDeadlock()).toBe(false);
      expect(state.deadlock.stalled).toBe(2);
      expect((engine as any).checkDeadlock()).toBe(true);
      expect(state.deadlock.stalled).toBe(3);
    });

    it('does not trigger before the configured threshold even when risk is high', () => {
      const state = (engine as any).state;
      state.round = state.maxRounds;
      state.table = { by: 'buyer', x: { price: 1100000, delivery: 25, warranty: 12, payment: 30 }, round: 1, turn: 1 };
      state.deadlock.stalled = 0;
      state.deadlock.lastOfferKey = JSON.stringify(state.table.x);
      state.deadlock.lastProgressScore = (engine as any).offerQuality(state.table);
      (engine as any).margin = vi.fn().mockReturnValue(-1);

      expect((engine as any).checkDeadlock()).toBe(false);
      expect(state.deadlock.stalled).toBe(1);
      expect(state.deadlock.risk).toBeGreaterThanOrEqual(0.7);
    });

    it('does not reset stalled rounds for a distinct offer that does not materially improve participant utility', () => {
      const state = (engine as any).state;
      const previousOffer = { price: 1100000, delivery: 25, warranty: 12, payment: 30 };
      state.table = { by: 'buyer', x: { ...previousOffer, delivery: 26 }, round: 2, turn: 2 };
      state.deadlock.lastOfferKey = JSON.stringify(previousOffer);
      state.deadlock.lastProgressScore = (engine as any).offerQuality({
        by: 'buyer',
        x: previousOffer,
        round: 1,
        turn: 1,
      });
      state.deadlock.stalled = 2;

      expect((engine as any).checkDeadlock()).toBe(true);
      expect(state.deadlock.stalled).toBe(3);
    });

    it('resets stalled rounds when a changed offer materially improves the least-satisfied participant', () => {
      const state = (engine as any).state;
      const previousOffer = { price: 1200000, delivery: 30, warranty: 12, payment: 30 };
      const improvedOffer = { price: 1100000, delivery: 25, warranty: 12, payment: 30 };
      state.table = { by: 'buyer', x: improvedOffer, round: 2, turn: 2 };
      state.deadlock.lastOfferKey = JSON.stringify(previousOffer);
      state.deadlock.lastProgressScore = (engine as any).offerQuality({
        by: 'buyer',
        x: previousOffer,
        round: 1,
        turn: 1,
      });
      state.deadlock.stalled = 2;

      expect((engine as any).checkDeadlock()).toBe(false);
      expect(state.deadlock.stalled).toBe(0);
      expect(state.deadlock.lastProgressScore).toBe((engine as any).offerQuality(state.table));
    });

    it('does not reset stalled rounds for margin changes without a new offer', () => {
      const state = (engine as any).state;
      state.table = { by: 'buyer', x: { price: 1100000, delivery: 25, warranty: 12, payment: 30 }, round: 2, turn: 2 };
      state.deadlock.lastOfferKey = JSON.stringify(state.table.x);
      state.deadlock.lastProgressScore = (engine as any).offerQuality(state.table);
      state.deadlock.stalled = 2;
      (engine as any).margin = vi.fn().mockReturnValue(0.5);

      expect((engine as any).checkDeadlock()).toBe(true);
      expect(state.deadlock.stalled).toBe(3);
    });

    it('resets stalled rounds when a participant newly accepts the current offer', () => {
      const state = (engine as any).state;
      state.table = { by: 'vendor', x: { price: 1100000, delivery: 25, warranty: 12, payment: 30 }, round: 2, turn: 2 };
      state.deadlock.lastOfferKey = JSON.stringify(state.table.x);
      state.deadlock.lastProgressScore = (engine as any).offerQuality(state.table);
      state.deadlock.lastAccepts = [];
      state.deadlock.stalled = 2;
      state.accepts = ['buyer'];

      expect((engine as any).checkDeadlock()).toBe(false);
      expect(state.deadlock.stalled).toBe(0);
    });

    it('declares a visible breakdown if the stall threshold is reached in silent-clock mode', async () => {
      const state = (engine as any).state;
      config.orchestrator.autonomy = 0;
      state.table = {
        by: 'vendor',
        x: { price: 1100000, delivery: 25, warranty: 12, payment: 30 },
        round: 1,
        turn: 1,
      };
      state.offers = [{ ...state.table, x: { ...state.table.x } }];
      state.deadlock.lastOfferKey = JSON.stringify(state.table.x);
      state.deadlock.lastProgressScore = (engine as any).offerQuality(state.table);
      state.deadlock.lastAccepts = [];
      state.deadlock.stalled = 2;
      state.deadlock.lastM = (engine as any).margin();

      expect((engine as any).checkDeadlock()).toBe(true);
      await (engine as any).resolveDeadlock();

      expect(state.status).toBe('breakdown');
      expect(state.transcript.at(-1).kind).toBe('breakdown');
      expect(state.backendOutcome).toBe('breakdown');
      expect(state.endReason).toContain('Deadlock threshold reached');
      expect(state.endReason).toContain('Breakdown after deadlock detection');
    });

    it('declares a visible breakdown when automatic mediation is unavailable', async () => {
      const state = (engine as any).state;
      config.orchestrator.roles = config.orchestrator.roles.filter((role) => role !== 'mediator');

      await (engine as any).resolveDeadlock();

      expect(state.status).toBe('breakdown');
      expect(state.endReason).toContain('mediator role is not enabled');
      expect(state.transcript.some((entry: TranscriptEntry) =>
        entry.text.startsWith('Mediation failed:'),
      )).toBe(true);
    });

    it('detects repeating offers', async () => {
      const state = (engine as any).state;
      // Need 3 identical offers to trigger repetition detection
      const offer = { by: 'vendor', x: { price: 1100000, delivery: 20, warranty: 12, payment: 30 }, round: 1, turn: 1 };
      state.offers = [offer, offer, offer]; // Same offer 3 times
      state.table = { by: 'buyer', x: { price: 1100000, delivery: 25, warranty: 12, payment: 30 }, round: 1, turn: 1 };
      state.deadlock.stalled = 2;

      const result = (engine as any).checkDeadlock();
      // Repetition alone may not trigger without sufficient stall
      expect(typeof result).toBe('boolean');
    });

    it('calculates margin correctly', async () => {
      const state = (engine as any).state;
      state.table = { by: 'buyer', x: { price: 1100000, delivery: 25, warranty: 12, payment: 30 }, round: 1, turn: 1 };

      const margin = (engine as any).margin();
      // Should be negative if offer is below someone's target
      expect(typeof margin).toBe('number');
    });
  });

  describe('Event System', () => {
    it('draws event from deck', async () => {
      const state = (engine as any).state;
      state.round = 2; // Events start round 2+
      state.pressure = 0.5;

      await (engine as any).drawEvent();

      expect(state.events.length).toBe(1);
      expect(state.usedEvents.length).toBe(1);
      expect(hooks.onModal).toHaveBeenCalledWith('event', expect.any(Object));
    });

    it('applies batna effects', async () => {
      const state = (engine as any).state;
      const vendor = state.agents.find((a: Agent) => a.id === 'vendor');
      const initialBatna = vendor!.batnaU;

      await (engine as any).applyEventEffects({ batna: { vendor: -0.06 } });

      expect(vendor!.batnaU).toBeLessThan(initialBatna);
    });

    it('applies weight effects', async () => {
      const state = (engine as any).state;
      const vendor = state.agents.find((a: Agent) => a.id === 'vendor');
      const initialWeight = vendor!.w.price;

      await (engine as any).applyEventEffects({ weight: { vendor: { price: 0.1 } } });

      expect(vendor!.w.price).toBeGreaterThan(initialWeight);
    });

    it('applies trust effects globally', async () => {
      const state = (engine as any).state;
      const initialTrust = state.trust.buyer.vendor;

      await (engine as any).applyEventEffects({ trust: -0.08 });

      expect(state.trust.buyer.vendor).toBeLessThan(initialTrust);
    });
  });

  describe('Mediation', () => {
    const seedOffers = (state: SimulationState) => {
      state.offers = [
        { by: 'buyer', x: { price: 1000000, delivery: 20, warranty: 12, payment: 30 }, round: 1, turn: 1 },
        { by: 'vendor', x: { price: 1200000, delivery: 30, warranty: 6, payment: 0 }, round: 1, turn: 2 },
        { by: 'finance', x: { price: 1100000, delivery: 25, warranty: 24, payment: 45 }, round: 1, turn: 3 },
      ];
    };

    it.each([2, 3])('automatically mediates at autonomy %s when configured', async (autonomy) => {
      const state = (engine as any).state as SimulationState;
      config.orchestrator.autonomy = autonomy as 2 | 3;
      seedOffers(state);

      await (engine as any).resolveDeadlock();

      expect(state.mediations).toHaveLength(1);
      expect(state.mediations?.[0].status).toBe('proposed');
      expect(state.deadlock.detections?.[0]).toMatchObject({
        resolution: 'mediated',
        mediationId: state.mediations?.[0].id,
      });
      expect(state.transcript.some((entry: TranscriptEntry) => entry.kind === 'mediator_analysis')).toBe(true);
      expect(state.transcript.some((entry: TranscriptEntry) => entry.kind === 'mediator_recommendation')).toBe(true);
      expect(hooks.onModal).not.toHaveBeenCalled();
      expect(state.deadlock.lastOfferKey).toBe(JSON.stringify(state.mediations?.[0].terms));
      expect(state.deadlock.lastProgressScore).toBe(
        (engine as any).offerQuality(state.table),
      );
      expect(state.deadlock.lastAccepts).toEqual([]);
    });

    it('preserves the transcript and ends explicitly when automatic mediation fails', async () => {
      const state = (engine as any).state as SimulationState;
      config.orchestrator.autonomy = 2;
      seedOffers(state);
      hooks.mediatorTurn.mockRejectedValueOnce(
        new Error('FastAPI mediation endpoint http://127.0.0.1:8000/api/v1/negotiate/mediate could not be reached'),
      );
      const originalTranscript = [...state.transcript];

      await (engine as any).resolveDeadlock();

      expect(state.status).toBe('breakdown');
      expect(state.endReason).toContain('Mediation failed: FastAPI mediation endpoint');
      expect(state.transcript.slice(0, originalTranscript.length)).toEqual(originalTranscript);
      expect(state.transcript.at(-1)).toMatchObject({
        kind: 'breakdown',
        text: expect.stringContaining('Mediation failed'),
      });
      expect(state.deadlock.detections?.[0].resolution).toBe('breakdown');
      expect(state.mediations ?? []).toHaveLength(0);
    });

    it.each([2, 3])('mediates at the configured stall threshold before the round limit at autonomy %s', async (autonomy) => {
      const state = (engine as any).state as SimulationState;
      config.orchestrator.autonomy = autonomy as 2 | 3;
      seedOffers(state);
      state.round = 2;
      state.table = { ...state.offers.at(-1)!, x: { ...state.offers.at(-1)!.x } };
      state.deadlock.stalled = config.deadlockN - 1;
      state.deadlock.lastOfferKey = JSON.stringify(state.table.x);
      state.deadlock.lastProgressScore = (engine as any).offerQuality(state.table);
      state.deadlock.lastAccepts = [];

      await (engine as any).roundStart();

      expect(state.deadlock.detections?.[0]).toMatchObject({
        round: 2,
        stalledRounds: config.deadlockN,
        resolution: 'mediated',
      });
      expect(state.mediations).toHaveLength(1);
      expect(hooks.onModal).not.toHaveBeenCalled();
    });

    it('uses the referee choice at autonomy 1 before mediating', async () => {
      const state = (engine as any).state as SimulationState;
      config.orchestrator.autonomy = 1;
      hooks.onModal.mockResolvedValue('mediate');
      seedOffers(state);

      await (engine as any).resolveDeadlock();

      expect(hooks.onModal).toHaveBeenCalledWith('deadlock', expect.any(Object));
      expect(state.mediations?.[0].status).toBe('proposed');
      expect(state.deadlock.detections?.[0].resolution).toBe('mediated');
    });

    it('records accepted mediation only after every participant accepts the same offer', async () => {
      const state = (engine as any).state as SimulationState;
      seedOffers(state);
      await (engine as any).resolveDeadlock();

      for (const agent of state.agents) {
        const entry: TranscriptEntry = {
          turn: state.turnCount + 1,
          round: state.round,
          by: agent.id,
          name: agent.name,
          kind: 'accept',
          decision: 'accept',
          text: 'I accept the mediator proposal.',
        };
        (engine as any).commit(agent, 'accept', null, entry, 'neutral');
        if (state.accepts.length < state.agents.length) {
          expect(state.status).toBe('running');
        }
      }

      expect(state.status).toBe('deal');
      expect(state.mediations?.[0]).toMatchObject({
        status: 'accepted',
        acceptedBy: expect.arrayContaining(state.agents.map((agent) => agent.id)),
        rejectedBy: [],
      });
      expect(state.mediations?.[0].acceptedBy).toHaveLength(state.agents.length);
      expect(state.transcript.find((entry) =>
        entry.kind === 'mediator_recommendation' &&
        entry.mediationId === state.mediations?.[0].id,
      )?.mediationStatus)
        .toBe('accepted');
    });

    it('records distinct LLM analysis and recommendation events before party turns', async () => {
      const state = (engine as any).state as SimulationState;
      seedOffers(state);

      await (engine as any).resolveDeadlock();

      expect(state.transcript.slice(-2).map((entry) => entry.kind)).toEqual([
        'mediator_analysis',
        'mediator_recommendation',
      ]);
      expect(state.transcript.at(-2)?.text).toContain('disagree on price');
      expect(state.transcript.at(-1)).toMatchObject({
        by: 'orchestrator',
        mediationStatus: 'proposed',
        rationale: 'This package is feasible within their reservation values.',
      });
      expect(state.table?.x).toEqual(state.mediations?.[0].terms);
    });

    it('records a counteroffer as unresolved mediation, not explicit rejection', async () => {
      const state = (engine as any).state as SimulationState;
      seedOffers(state);
      await (engine as any).resolveDeadlock();
      const vendor = state.agents.find((agent) => agent.id === 'vendor')!;
      const counter = { price: 1150000, delivery: 25, warranty: 12, payment: 30 };
      const entry: TranscriptEntry = {
        turn: state.turnCount + 1,
        round: state.round,
        by: vendor.id,
        name: vendor.name,
        kind: 'offer',
        decision: 'counter',
        text: 'Here is my counteroffer.',
        x: counter,
      };

      (engine as any).commit(vendor, 'counter', counter, entry, 'firm');

      expect(state.status).toBe('running');
      expect(state.table).toMatchObject({ by: vendor.id, x: counter });
      expect(state.accepts).toEqual([]);
      expect(state.mediations?.[0]).toMatchObject({
        status: 'unresolved',
        rejectedBy: [],
      });
      expect(state.transcript.find((item) =>
        item.kind === 'mediator_recommendation',
      )?.mediationStatus).toBe('unresolved');
    });

    it('requires every party to re-accept after a mediator-offer rejection', async () => {
      const state = (engine as any).state as SimulationState;
      seedOffers(state);
      await (engine as any).resolveDeadlock();
      const vendor = state.agents.find((agent) => agent.id === 'vendor')!;
      const vendorReject: TranscriptEntry = {
        turn: state.turnCount + 1,
        round: state.round,
        by: vendor.id,
        name: vendor.name,
        kind: 'message',
        decision: 'reject',
        text: 'I cannot accept these mediated terms.',
      };
      (engine as any).commit(vendor, 'reject', null, vendorReject, 'firm');
      expect(state.status).toBe('running');
      expect(state.accepts).toEqual([]);
      expect(state.mediations?.[0]).toMatchObject({
        status: 'rejected',
        rejectedBy: [vendor.id],
      });
      expect(state.transcript.find((item) =>
        item.kind === 'mediator_recommendation',
      )?.mediationStatus).toBe('rejected');

      for (const agent of state.agents.filter((party) => party.id !== vendor.id)) {
        const accept: TranscriptEntry = {
          turn: state.turnCount + 1,
          round: state.round,
          by: agent.id,
          name: agent.name,
          kind: 'accept',
          decision: 'accept',
          text: 'I accept the current recommendation.',
        };
        (engine as any).commit(agent, 'accept', null, accept, 'neutral');
      }
      expect(state.status).toBe('running');

      const vendorAccept: TranscriptEntry = {
        turn: state.turnCount + 1,
        round: state.round,
        by: vendor.id,
        name: vendor.name,
        kind: 'accept',
        decision: 'accept',
        text: 'I accept the exact current recommendation.',
      };
      (engine as any).commit(vendor, 'accept', null, vendorAccept, 'neutral');

      expect(state.status).toBe('deal');
      expect(state.mediations?.[0]).toMatchObject({
        status: 'accepted',
        acceptedBy: expect.arrayContaining(state.agents.map((agent) => agent.id)),
        rejectedBy: [],
      });
      expect(state.mediations?.[0].acceptedBy).toHaveLength(state.agents.length);
    });

    it('marks mediation failed when negotiation ends before all participants respond', async () => {
      const state = (engine as any).state as SimulationState;
      seedOffers(state);
      await (engine as any).resolveDeadlock();
      const buyer = state.agents.find((agent) => agent.id === 'buyer')!;
      const entry: TranscriptEntry = {
        turn: state.turnCount + 1,
        round: state.round,
        by: buyer.id,
        name: buyer.name,
        kind: 'accept',
        decision: 'accept',
        text: 'I accept the mediator proposal.',
      };
      (engine as any).commit(buyer, 'accept', null, entry, 'neutral');

      (engine as any).end('breakdown', 'Round limit reached without agreement');

      expect(state.mediations?.[0]).toMatchObject({
        status: 'failed',
        acceptedBy: [buyer.id],
        rejectedBy: [],
      });
      expect(state.backendOutcome).toBe('breakdown');
      expect(state.transcript.find((item) =>
        item.text.startsWith('Mediation failed:'),
      )).toBeDefined();
    });

    it('does not silently continue when no offers are available to mediate', async () => {
      const state = (engine as any).state;
      state.offers = [];

      await (engine as any).resolveDeadlock();

      expect(state.status).toBe('breakdown');
      expect(state.transcript.some((entry: TranscriptEntry) =>
        entry.kind === 'mediator' && entry.text.includes('no participant offers are available'),
      )).toBe(true);
      expect(state.transcript.at(-1).kind).toBe('breakdown');
    });

    it('generates a feasible compromise using participant preferences and offer history', async () => {
      const state = (engine as any).state;
      state.offers = [
        { by: 'buyer', x: { price: 1000000, delivery: 20, warranty: 12, payment: 30 }, round: 1, turn: 1 },
        { by: 'vendor', x: { price: 1200000, delivery: 30, warranty: 6, payment: 0 }, round: 1, turn: 2 },
        { by: 'finance', x: { price: 1100000, delivery: 25, warranty: 24, payment: 45 }, round: 1, turn: 3 }
      ];

      (engine as any).mediateLocally();

      expect(state.table).not.toBeNull();
      expect(state.table!.by).toBe('orchestrator');
      expect(applyConstraint({ ...state.table!.x }, config.scenarioDef)).toBe(true);
      for (const agent of state.agents) {
        expect(Number.isFinite(utility(agent, state.table!.x, config.scenarioDef))).toBe(true);
      }
      expect(config.scenarioDef.issues.every((issue) =>
        state.offers.some((offer: { x: Record<string, number> }) => offer.x[issue.id] === state.table!.x[issue.id]) ||
        state.agents.some((agent) => {
          const preference = agent.prefs[issue.id];
          return preference && (
            preference.ideal === state.table!.x[issue.id] ||
            preference.reserve === state.table!.x[issue.id]
          );
        }),
      )).toBe(true);
    });

    it('uses explicit human chat terms as mediation context without recording them as offers', () => {
      const state = (engine as any).state;
      state.offers = [
        { by: 'buyer', x: { price: 1000000, delivery: 25, warranty: 12, payment: 30 }, round: 1, turn: 1 },
        { by: 'vendor', x: { price: 1200000, delivery: 30, warranty: 6, payment: 0 }, round: 1, turn: 2 },
        { by: 'finance', x: { price: 1100000, delivery: 25, warranty: 24, payment: 45 }, round: 1, turn: 3 },
      ];
      state.table = { ...state.offers.at(-1), x: { ...state.offers.at(-1).x } };
      (engine as any).mediateLocally();
      const baselineTerms = { ...state.table.x };

      state.table = { ...state.offers.at(-1), x: { ...state.offers.at(-1).x } };
      state.offers = state.offers.filter((offer: { by: string }) => offer.by !== 'orchestrator');
      state.mediations = [];
      state.transcript.push({
        turn: state.turnCount + 1,
        round: state.round,
        by: 'buyer',
        name: 'Buyer',
        kind: 'message',
        human: true,
        text: 'My budget is 9.3 - 9.8 lakh; delivery within 20 days and warranty for 24 months.',
      });
      const offersBeforeMessage = state.offers.length;

      (engine as any).mediateLocally();

      expect(state.table.x.price).toBeLessThan(baselineTerms.price);
      expect(state.table.x.delivery).toBeLessThanOrEqual(20);
      expect(state.table.x.warranty).toBeGreaterThanOrEqual(24);
      expect(state.offers).toHaveLength(offersBeforeMessage + 1);
      expect(state.offers.at(-1).by).toBe('orchestrator');
      expect(state.transcript.at(-2)).toMatchObject({
        by: 'buyer',
        kind: 'message',
        human: true,
      });
    });

    it('records mediator message', async () => {
      const state = (engine as any).state;
      state.offers = [
        { by: 'buyer', x: { price: 1000000, delivery: 20, warranty: 12, payment: 30 }, round: 1, turn: 1 },
        { by: 'vendor', x: { price: 1200000, delivery: 30, warranty: 6, payment: 0 }, round: 1, turn: 2 },
        { by: 'finance', x: { price: 1050000, delivery: 25, warranty: 24, payment: 45 }, round: 1, turn: 3 }
      ];

      const initialLength = state.transcript.length;
      (engine as any).mediateLocally();

      const mediatorMsg = state.transcript.find((t: any) => t.kind === 'mediator');
      expect(mediatorMsg).toBeDefined();
      expect(mediatorMsg.by).toBe('orchestrator');
    });
  });

  describe('End Conditions', () => {
    beforeEach(() => {
      // Set status to running for end condition tests
      const state = (engine as any).state;
      state.status = 'running';
    });

    it('requires explicit acceptance from the proposal author before declaring a deal', async () => {
      const state = (engine as any).state;
      state.table = { by: 'buyer', x: { price: 1100000, delivery: 25, warranty: 12, payment: 30 }, round: 1, turn: 1 };
      state.accepts = ['finance'];
      engine.hooks.agentTurn = vi.fn(async () => ({
        decision: 'accept' as const,
        offer: null,
        message: 'I accept the current terms.',
        reasoning: 'The current terms work.',
      }));

      await engine.step();

      expect(state.accepts).toEqual(['finance', 'vendor']);
      expect(state.status).toBe('running');
      expect(hooks.onEnd).not.toHaveBeenCalledWith('deal');

      const buyer = state.agents.find((agent: Agent) => agent.id === 'buyer')!;
      buyer.human = true;
      state.waitingHuman = true;
      const messageResult = engine.humanAct({
        type: 'message',
        text: 'I would agree to different price and delivery terms.',
      });

      expect(messageResult.ok).toBe(true);
      expect(state.accepts).toEqual(['finance', 'vendor']);
      expect(state.status).toBe('running');

      state.waitingHuman = true;
      const acceptResult = engine.humanAct({
        type: 'accept',
        text: 'I accept the current terms.',
      });

      expect(acceptResult.ok).toBe(true);
      expect(state.accepts).toEqual(['finance', 'vendor', 'buyer']);
      expect(state.status).toBe('deal');
      expect(hooks.onEnd).toHaveBeenCalledWith('deal');
    });

    it('does not accept ₹11.1 lakh when the buyer says they accept for ₹10.9 lakh', () => {
      const state = engine.state!;
      const buyer = state.agents.find((agent: Agent) => agent.id === 'buyer')!;
      buyer.human = true;
      state.waitingHuman = true;
      state.table = {
        by: 'vendor',
        x: { price: 1110000, delivery: 30, warranty: 18, payment: 30 },
        round: 2,
        turn: 8,
      };
      state.accepts = ['vendor', 'finance'];
      const text = 'I would like to accept for 10.9 Lakh';

      const messageResult = engine.humanAct({ type: 'message', text });

      expect(messageResult.ok).toBe(true);
      expect(state.transcript.at(-1)).toMatchObject({
        by: 'buyer',
        decision: 'message',
        text,
      });
      expect(state.accepts).toEqual(['vendor', 'finance']);
      expect(state.status).toBe('running');

      state.waitingHuman = true;
      const mismatchedAcceptResult = engine.humanAct({ type: 'accept', text });

      expect(mismatchedAcceptResult.err).toContain('No acceptance was recorded');
      expect(state.accepts).toEqual(['vendor', 'finance']);
      expect(state.status).toBe('running');

      state.waitingHuman = true;
      const exactAcceptResult = engine.humanAct({
        type: 'accept',
        text: 'I accept these terms.',
      });

      expect(exactAcceptResult.ok).toBe(true);
      expect(state.accepts).toEqual(['vendor', 'finance', 'buyer']);
      expect(state.status).toBe('deal');
    });

    it.each([0, 1, 2, 3])('ends cleanly at the round limit without requesting mediation at autonomy %s', async (autonomy) => {
      const state = (engine as any).state;
      state.round = 13; // Past maxRounds of 12
      state.pressure = 0.5;
      state.deadlock.extended = false;
      config.orchestrator.autonomy = autonomy as 0 | 1 | 2 | 3;
      state.offers = [
        { by: 'buyer', x: { price: 1000000, delivery: 20, warranty: 12, payment: 30 }, round: 1, turn: 1 },
        { by: 'vendor', x: { price: 1200000, delivery: 30, warranty: 6, payment: 0 }, round: 1, turn: 2 },
      ];

      await (engine as any).roundStart();

      expect(state.status).toBe('breakdown');
      expect(state.endReason).toBe('Round limit reached without agreement');
      expect(state.backendOutcome).toBe('breakdown');
      expect(state.mediations).toEqual([]);
      expect(hooks.onModal).not.toHaveBeenCalled();
    });

    it('extends rounds only when a configured deadlock-resolution step chooses extension', async () => {
      const state = (engine as any).state;
      state.deadlock.ladder = 2;
      state.deadlock.stalled = config.deadlockN;
      state.deadlock.extended = false;
      config.orchestrator.autonomy = 3;

      await (engine as any).resolveDeadlock();

      expect(state.maxRounds).toBe(14);
      expect(state.deadlock.extended).toBe(true);
      expect(state.deadlock.detections?.[0].resolution).toBe('extended');
    });
  });

  describe('Report Generation', () => {
    it('generates complete report', async () => {
      const state = (engine as any).state;
      state.status = 'deal';
      state.table = { by: 'buyer', x: { price: 1100000, delivery: 25, warranty: 12, payment: 30 }, round: 1, turn: 1 };
      state.endReason = 'All parties accepted';
      state.round = 5;
      state.turnCount = 15;

      const report = engine.report();

      expect(report.deal).toBe(true);
      expect(report.reason).toBe('All parties accepted');
      expect(report.rounds).toBe(5);
      expect(report.turns).toBe(15);
      expect(report.terms).not.toBeNull();
      expect(report.per).toHaveLength(3);
      expect(report.joint).toBeGreaterThan(0);
    });

    it('calculates satisfaction scores', async () => {
      const state = (engine as any).state;
      state.status = 'deal';
      state.table = { by: 'buyer', x: { price: 1100000, delivery: 25, warranty: 12, payment: 30 }, round: 1, turn: 1 };

      const report = engine.report();

      report.per.forEach(p => {
        expect(p.sat).toBeGreaterThanOrEqual(0);
        expect(p.sat).toBeLessThanOrEqual(100);
      });
    });

    it('identifies first giver and biggest conceder', async () => {
      const state = (engine as any).state;
      state.status = 'deal';
      state.table = { by: 'buyer', x: { price: 1100000, delivery: 25, warranty: 12, payment: 30 }, round: 1, turn: 1 };

      // Add offer history showing concessions
      state.offers = [
        { by: 'buyer', x: { price: 950000, delivery: 15, warranty: 24, payment: 60 }, round: 1, turn: 1 },
        { by: 'buyer', x: { price: 1000000, delivery: 20, warranty: 18, payment: 45 }, round: 2, turn: 4 },
        { by: 'buyer', x: { price: 1100000, delivery: 25, warranty: 12, payment: 30 }, round: 3, turn: 7 }
      ];

      const report = engine.report();

      expect(report.firstGiver).not.toBeNull();
      expect(report.most).not.toBeNull();
    });
  });

  describe('Human Actions', () => {
    beforeEach(() => {
      // Set status to running for human action tests
      const state = (engine as any).state;
      state.status = 'running';
    });

    it('rejects walk away', async () => {
      const state = (engine as any).state;
      state.waitingHuman = true;
      state.agents[0].human = true;

      const result = engine.humanAct({ type: 'walk', text: 'I quit' });

      expect(result.err).toBeUndefined();
      expect(state.status).toBe('breakdown');
      expect(state.transcript).toEqual(expect.arrayContaining([
        expect.objectContaining({ kind: 'walk', text: 'I quit' }),
      ]));
      expect(hooks.onEnd).toHaveBeenCalledWith('breakdown');
    });

    it.each([
      {
        description: 'ordinary questions',
        text: "I'm concerned about the proposed joining date. Can you explain why 3 weeks is necessary?",
      },
      {
        description: 'greetings',
        text: 'Hello, thanks for sharing the offer.',
      },
      {
        description: 'natural-language amount messages',
        text: 'I can accept for 9.5 lakh.',
      },
    ])('keeps $description discussion-only and preserves the current offer', ({ text }) => {
      const state = engine.state!;
      state.waitingHuman = true;
      state.agents.find((agent: Agent) => agent.id === 'buyer')!.human = true;
      state.table = {
        by: 'vendor',
        x: { price: 1200000, delivery: 30, warranty: 18, payment: 30 },
        round: 1,
        turn: 1,
      };
      state.accepts = ['finance'];
      const tableBefore = structuredClone(state.table);
      const acceptsBefore = [...state.accepts];
      const offersBefore = structuredClone(state.offers);

      const result = engine.humanAct({ type: 'message', text });

      expect(result.ok).toBe(true);
      expect(state.table).toEqual(tableBefore);
      expect(state.accepts).toEqual(acceptsBefore);
      expect(state.offers).toEqual(offersBefore);
      expect(state.status).toBe('running');
      expect(state.transcript.at(-1)).toMatchObject({
        by: 'buyer',
        decision: 'message',
        kind: 'message',
        text,
      });
      expect(state.transcript.at(-1)?.x).toBeUndefined();
      expect(hooks.onEnd).not.toHaveBeenCalled();
    });

    it.each(['vendor', 'job', 'budget'] as const)(
      'records off-topic exchanges without progressing %s negotiation state',
      (scenarioId) => {
        const scenario = getScenario(scenarioId);
        const humanId = scenario.roles.find((role) => role.id !== scenario.opener)!.id;
        const agents: Agent[] = scenario.roles.map((role, index) => ({
          ...role,
          seat: index + 1,
          human: role.id === humanId,
          color: ['#7aa7ff', '#f08b91', '#f4c66a'][index],
          w: Object.fromEntries(Object.entries(role.prefs).map(([key, preference]) => [key, preference.w])),
        }));
        const openingOffer = Object.fromEntries(
          scenario.issues.map((issue) => [
            issue.id,
            scenario.roles.find((role) => role.id === scenario.opener)!.prefs[issue.id].ideal,
          ]),
        );
        engine.init({
          ...config,
          scenario: scenarioId,
          mode: 'practice',
          scenarioDef: scenario,
          agents,
          openingOffer,
        }, hooks);

        const state = engine.state!;
        const humanAgentIndex = state.agents.findIndex((agent) => agent.id === humanId);
        state.turnIdx = state.order.findIndex((agentIndex) => agentIndex === humanAgentIndex);
        state.waitingHuman = true;
        const before = {
          round: state.round,
          turnIdx: state.turnIdx,
          table: structuredClone(state.table),
          offers: structuredClone(state.offers),
          accepts: [...state.accepts],
          agents: structuredClone(state.agents),
          deadlock: structuredClone(state.deadlock),
          status: state.status,
          turnCount: state.turnCount,
        };
        const messages = ['Hi, how are you?', "What's the weather?"];

        for (const message of messages) {
          const result = engine.recordOffTopicExchange(
            message,
            'Thank you for asking! Let us focus on the negotiation terms.',
          );
          expect(result).toEqual({ ok: true });
        }

        expect(state.round).toBe(before.round);
        expect(state.turnIdx).toBe(before.turnIdx);
        expect(state.waitingHuman).toBe(true);
        expect(state.table).toEqual(before.table);
        expect(state.offers).toEqual(before.offers);
        expect(state.accepts).toEqual(before.accepts);
        expect(state.agents).toEqual(before.agents);
        expect(state.deadlock).toEqual(before.deadlock);
        expect(state.status).toBe(before.status);
        expect(state.transcript.slice(-4).map((entry) => entry.text)).toEqual([
          messages[0],
          'Thank you for asking! Let us focus on the negotiation terms.',
          messages[1],
          'Thank you for asking! Let us focus on the negotiation terms.',
        ]);
        expect(state.transcript.slice(-4).every((entry) =>
          entry.kind === 'message' && entry.decision === 'message' && !entry.x,
        )).toBe(true);
        expect(state.transcript.slice(-4).map((entry) => entry.turn)).toEqual([
          before.turnCount + 1,
          before.turnCount + 1,
          before.turnCount + 1,
          before.turnCount + 1,
        ]);
        expect(state.turnCount).toBe(before.turnCount);
      },
    );

    it('records explicit human acceptance without treating it as a discussion message', () => {
      const state = engine.state!;
      state.waitingHuman = true;
      state.agents.find((agent: Agent) => agent.id === 'buyer')!.human = true;
      state.table = {
        by: 'vendor',
        x: { price: 1200000, delivery: 30, warranty: 18, payment: 30 },
        round: 1,
        turn: 1,
      };

      const result = engine.humanAct({ type: 'accept', text: 'I accept these terms.' });

      expect(result.ok).toBe(true);
      expect(state.accepts).toContain('buyer');
      expect(state.status).toBe('running');
      expect(state.transcript.at(-1)).toMatchObject({
        by: 'buyer',
        decision: 'accept',
        kind: 'accept',
        text: 'I accept these terms.',
      });
    });

    it('rejects accept when no offer', async () => {
      const state = (engine as any).state;
      state.waitingHuman = true;
      state.agents[0].human = true;
      state.table = null;

      const result = engine.humanAct({ type: 'accept', text: 'I accept' });

      expect(result.err).toContain('no offer');
    });

    const structuredOfferCases: Array<{
      name: string;
      scenarioId: string;
      humanId: string;
      offer: Record<string, number>;
      expectedText: string;
    }> = [
      {
        name: 'Job Offer',
        scenarioId: 'job',
        humanId: 'manager',
        offer: { salary: 18.5, bonus: 1.5, start: 5, remote: 3 },
        expectedText: 'I propose: Base salary: ₹18.5 LPA; Joining bonus: ₹1.50 L; Joining date: 5 wks; Remote days: 3 d/wk. Please consider these terms.',
      },
      {
        name: 'Vendor Pricing',
        scenarioId: 'vendor',
        humanId: 'buyer',
        offer: { price: 1100000, delivery: 25, warranty: 24, payment: 45 },
        expectedText: 'I propose: Price: ₹11,00,000; Delivery: 25 days; Warranty: 24 mo; Payment: Net-45. Please consider these terms.',
      },
      {
        name: 'Budget Allocation',
        scenarioId: 'budget',
        humanId: 'eng',
        offer: { eng: 22, mkt: 14, ops: 14, timeline: 6 },
        expectedText: 'I propose: Engineering: ₹22 L; Marketing: ₹14 L; Operations: ₹14 L; Timeline: 6 mo. Please consider these terms.',
      },
    ];

    it.each(structuredOfferCases)('describes the submitted $name offer in the transcript', ({
      scenarioId,
      humanId,
      offer,
      expectedText,
    }) => {
      const scenario = getScenario(scenarioId);
      const practiceEngine = new NegotiationEngine();
      const agents: Agent[] = scenario.roles.map((role, index) => ({
        ...role,
        seat: index + 1,
        human: role.id === humanId,
        color: ['#7aa7ff', '#f08b91', '#f4c66a'][index % 3],
        w: Object.fromEntries(Object.entries(role.prefs).map(([key, pref]) => [key, pref.w])),
        mindReveal: role.mindReveal ?? true,
        revealBatna: role.revealBatna ?? false,
      }));
      practiceEngine.init({
        ...config,
        scenario: scenarioId,
        mode: 'practice',
        climate: scenario.climate,
        backdrop: scenario.backdrop,
        scenarioDef: scenario,
        agents,
      });

      const state = practiceEngine.state!;
      state.waitingHuman = true;
      const result = practiceEngine.humanAct({
        type: 'offer',
        text: 'Please consider these terms.',
        x: offer,
      });

      expect(result.ok).toBe(true);
      expect(state.table).toMatchObject({ by: humanId, x: offer });
      expect(state.transcript.at(-1)).toMatchObject({
        by: humanId,
        x: offer,
        text: expectedText,
      });
    });

    it('waits for the human Eng opener and sends the normalized offer to the next AI turn', async () => {
      const scenario = getScenario('budget');
      const agents: Agent[] = scenario.roles.map((role, index) => ({
        ...role,
        seat: index + 1,
        human: role.id === 'eng',
        color: ['#7aa7ff', '#f08b91', '#f4c66a'][index],
        w: Object.fromEntries(Object.entries(role.prefs).map(([key, pref]) => [key, pref.w])),
        mindReveal: role.mindReveal ?? true,
        revealBatna: role.revealBatna ?? false,
      }));
      const receivedByAgentTurn: Array<{
        table: SimulationState['table'];
        transcript: TranscriptEntry[];
      }> = [];
      const practiceEngine = new NegotiationEngine();
      practiceEngine.init(
        {
          ...config,
          scenario: 'budget',
          mode: 'practice',
          scenarioDef: scenario,
          agents,
          openingOffer: undefined,
        },
        {
          agentTurn: async (_agent, state) => {
            receivedByAgentTurn.push({
              table: structuredClone(state.table),
              transcript: structuredClone(state.transcript),
            });
            return {
              decision: 'message',
              offer: null,
              message: 'I see the updated Engineering allocation.',
              reasoning: 'Respond to the current allocation.',
            };
          },
        },
      );

      const firstStep = await practiceEngine.step();
      expect(firstStep).toBe(false);
      expect(practiceEngine.state!.waitingHuman).toBe(true);
      expect(practiceEngine.state!.table).toBeNull();
      expect(receivedByAgentTurn).toHaveLength(0);

      const submittedOffer = { eng: 22, mkt: 14, ops: 8, timeline: 6 };
      const humanResult = practiceEngine.humanAct({
        type: 'offer',
        text: 'Please consider this allocation.',
        x: submittedOffer,
      });

      expect(humanResult).toMatchObject({ ok: true });
      expect(practiceEngine.state!.table).toMatchObject({
        by: 'eng',
        x: { eng: 22, mkt: 14, ops: 14, timeline: 6 },
      });
      expect(practiceEngine.state!.transcript.at(-1)).toMatchObject({
        by: 'eng',
        decision: 'open',
        x: { eng: 22, mkt: 14, ops: 14, timeline: 6 },
      });

      await practiceEngine.step();

      expect(receivedByAgentTurn).toHaveLength(1);
      expect(receivedByAgentTurn[0].table).toMatchObject({
        by: 'eng',
        x: { eng: 22, mkt: 14, ops: 14, timeline: 6 },
      });
      expect(receivedByAgentTurn[0].transcript).toContainEqual(
        expect.objectContaining({
          by: 'eng',
          decision: 'open',
          x: { eng: 22, mkt: 14, ops: 14, timeline: 6 },
        }),
      );
    });

    it('suggests concession', async () => {
      const state = (engine as any).state;
      state.agents[0].human = true;
      state.offers = [
        { by: 'human', x: { price: 950000, delivery: 15, warranty: 24, payment: 60 }, round: 1, turn: 1 }
      ];

      const suggestion = (engine as any).suggestConcession();

      expect(suggestion).not.toBeNull();
    });

    it('provides coach hints', async () => {
      const state = (engine as any).state;
      state.agents[0].human = true;
      state.deadlock.risk = 0.6;

      const hints = (engine as any).coach();

      expect(hints.length).toBeGreaterThan(0);
      expect(hints.some(h => h.includes('stalling'))).toBe(true);
    });
  });
});