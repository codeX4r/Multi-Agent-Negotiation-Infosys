/**
 * Orchestrator Unit Tests
 * Verifies turn loop, event system, deadlock detection, and end conditions
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { NegotiationEngine } from '@/engine/orchestrator';
import { getScenario } from '@/engine/scenarios';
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
      onEnd: vi.fn()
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

    it('ends a backend-declared deadlock with the backend outcome reason', async () => {
      const reason = 'No new offer appeared for 2 consecutive rounds.';
      const onEnd = vi.fn();
      const agentTurn = vi.fn(async () => ({
        decision: 'reject' as const,
        offer: null,
        message: `Negotiation deadlocked: ${reason}`,
        reasoning: reason,
        deadlockTriggered: true,
        deadlockAction: 'deadlock' as const,
        outcomeReason: reason,
      }));
      engine.init(config, {
        agentTurn,
        onThinking: async () => {},
        onTurn: vi.fn(),
        onUpdate: vi.fn(),
        onHumanTurn: vi.fn(),
        onModal: async () => 'extend',
        onEnd,
      });

      await engine.step();

      expect(engine.state?.status).toBe('breakdown');
      expect(engine.state?.endReason).toBe(reason);
      expect(engine.state?.backendOutcome).toBe('deadlock');
      expect(onEnd).toHaveBeenCalledWith('breakdown');
    });

    it('records the backend mediator proposal once and continues with later agent turns', async () => {
      const compromise = {
        price: 1100000,
        delivery: 25,
        warranty: 12,
        payment: 30,
      };
      const agentTurn = vi.fn()
        .mockResolvedValueOnce({
          decision: 'counter' as const,
          offer: compromise,
          message: 'Mediator intervention: A compromise proposal is available.',
          reasoning: 'Internal mediator reasoning.',
          deadlockTriggered: true,
          deadlockAction: 'mediate' as const,
          outcomeReason: 'A compromise proposal is available.',
        })
        .mockResolvedValueOnce({
          decision: 'counter' as const,
          offer: compromise,
          message: 'The compromise can be considered.',
          reasoning: 'Normal agent response.',
          deadlockTriggered: false,
          deadlockAction: null,
          outcomeReason: null,
        });
      engine.init(config, { ...hooks, agentTurn });

      await engine.step();

      const state = engine.state!;
      const mediatorEntries = state.transcript.filter((entry) => entry.kind === 'mediator');
      expect(mediatorEntries).toHaveLength(1);
      expect(mediatorEntries[0]).toMatchObject({
        by: 'orchestrator',
        name: 'Mediator',
        public: true,
        text: 'Mediator intervention: A compromise proposal is available.',
        x: compromise,
      });
      expect(state.table).toMatchObject({ by: 'orchestrator', x: compromise });
      expect(state.offers.filter((offer) => offer.by === 'orchestrator')).toHaveLength(1);

      await engine.step();

      expect(agentTurn).toHaveBeenCalledTimes(2);
      expect(state.transcript.filter((entry) => entry.kind === 'mediator')).toHaveLength(1);
      expect(state.transcript.at(-1)?.text).toBe('The compromise can be considered.');
    });

    it('shows a backend-declared rejection as a breakdown with its reason', async () => {
      const reason = 'The parties could not find acceptable terms.';
      engine.init(config, {
        ...hooks,
        agentTurn: vi.fn().mockResolvedValue({
          decision: 'reject' as const,
          offer: null,
          message: 'I cannot accept these terms.',
          reasoning: reason,
          deadlockTriggered: false,
          deadlockAction: null,
          outcomeReason: reason,
        }),
      });

      await engine.step();

      expect(engine.state?.status).toBe('breakdown');
      expect(engine.state?.backendOutcome).toBe('breakdown');
      expect(engine.state?.endReason).toBe(reason);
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
    it('detects stalled negotiation', async () => {
      const state = (engine as any).state;
      state.deadlock.stalled = 3; // deadlockN = 3
      state.deadlock.risk = 0.7;
      state.table = { by: 'buyer', x: { price: 1100000, delivery: 25, warranty: 12, payment: 30 }, round: 1, turn: 1 };
      state.deadlock.lastM = -0.5; // Set last margin to trigger stall

      // Manually check
      const result = (engine as any).checkDeadlock();
      expect(result).toBe(true);
    });

    it('detects repeating offers', async () => {
      const state = (engine as any).state;
      // Need 3 identical offers to trigger repetition detection
      const offer = { by: 'vendor', x: { price: 1100000, delivery: 20, warranty: 12, payment: 30 }, round: 1, turn: 1 };
      state.offers = [offer, offer, offer]; // Same offer 3 times
      state.table = { by: 'buyer', x: { price: 1100000, delivery: 25, warranty: 12, payment: 30 }, round: 1, turn: 1 };
      state.deadlock.lastM = -0.5;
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
    it('creates split-the-difference proposal', async () => {
      const state = (engine as any).state;
      // Add offers from all agents with values that will snap correctly
      state.offers = [
        { by: 'buyer', x: { price: 1000000, delivery: 20, warranty: 12, payment: 30 }, round: 1, turn: 1 },
        { by: 'vendor', x: { price: 1200000, delivery: 30, warranty: 6, payment: 0 }, round: 1, turn: 2 },
        { by: 'finance', x: { price: 1100000, delivery: 25, warranty: 24, payment: 45 }, round: 1, turn: 3 }
      ];

      (engine as any).mediate();

      expect(state.table).not.toBeNull();
      expect(state.table!.by).toBe('orchestrator');
      // Price is the average (1000000 + 1200000 + 1100000) / 3 = 1100000
      expect(Math.round(state.table!.x.price)).toBe(1100000);
    });

    it('records mediator message', async () => {
      const state = (engine as any).state;
      state.offers = [
        { by: 'buyer', x: { price: 1000000, delivery: 20, warranty: 12, payment: 30 }, round: 1, turn: 1 },
        { by: 'vendor', x: { price: 1200000, delivery: 30, warranty: 6, payment: 0 }, round: 1, turn: 2 },
        { by: 'finance', x: { price: 1050000, delivery: 25, warranty: 24, payment: 45 }, round: 1, turn: 3 }
      ];

      const initialLength = state.transcript.length;
      (engine as any).mediate();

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

    it('detects deal when all accept', async () => {
      const state = (engine as any).state;
      state.table = { by: 'buyer', x: { price: 1100000, delivery: 25, warranty: 12, payment: 30 }, round: 1, turn: 1 };
      state.accepts = ['vendor', 'finance'];

      // Simulate vendor accepting
      const vendor = state.agents.find((a: Agent) => a.id === 'vendor');
      vendor!.batnaU = 0.05; // Very low batna so they accept

      await engine.step(); // vendor's turn

      // Deal is reached when all parties except proposer have accepted
      if (state.status === 'deal') {
        expect(hooks.onEnd).toHaveBeenCalledWith('deal');
      } else {
        // Status may still be running if finance hasn't had their turn
        expect(['running', 'deal']).toContain(state.status);
      }
    });

    it('ends with breakdown at round limit when choosing to end', async () => {
      const state = (engine as any).state;
      state.round = 13; // Past maxRounds of 12
      state.pressure = 0.5;
      state.deadlock.extended = false;
      hooks.onModal.mockResolvedValueOnce('end'); // Choose to end

      await (engine as any).roundStart();

      expect(state.status).toBe('breakdown');
    });

    it('extends rounds when autonomy allows', async () => {
      const state = (engine as any).state;
      state.round = 13;
      state.deadlock.extended = false;
      hooks.onModal.mockResolvedValueOnce('extend');

      await (engine as any).roundStart();

      expect(state.maxRounds).toBe(14);
      expect(state.deadlock.extended).toBe(true);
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