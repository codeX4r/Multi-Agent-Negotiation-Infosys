import { describe, expect, it, vi, afterEach } from 'vitest';
import { fmtVal, type Agent, type SimulationState, type TranscriptEntry } from '@/engine/types';
import { buildEngineConfig } from '@/engine/simulation';
import { SCENARIOS } from '@/engine/scenarios';
import {
  adaptBackendResult,
  BackendUnavailableError,
  buildBackendScenarioConfig,
  buildBackendVendorConfig,
  checkBackendDeadlock,
  classifyBackendMessageIntent,
  getProgressiveStateFromTranscript,
  mapBackendVendorTerms,
  runBackendNegotiation,
  runBackendMediation,
  runBackendNegotiationStep,
  runBackendScenarioNegotiation,
  toBackendIssueValues,
  toEngineIssueValues,
} from '@/lib/backendAdapter';

const vendor: Agent = {
  id: 'vendor',
  name: 'Vendor',
  title: 'Senior sales rep',
  persona: '',
  goal: '',
  constraints: [],
  batnaText: '',
  batnaU: 0.3,
  hidden: '',
  personality: 'risk_averse',
  skill: 'skilled',
  prefs: {},
  w: {},
  color: '#fff',
  seat: 1,
  human: false,
  mindReveal: true,
  revealBatna: false,
};

const buyer: Agent = { ...vendor, id: 'buyer', name: 'Buyer', seat: 2 };

const baseState = {
  round: 0,
  maxRounds: 8,
  turnIdx: 0,
  turnCount: 0,
  order: [0, 1, 2],
  agents: [buyer, vendor, { ...buyer, id: 'finance', name: 'Finance', seat: 3 }],
  offers: [],
  table: null,
  accepts: [],
  trust: {},
  emo: {},
  climate: 'volatile',
  pressure: 0.32,
  pressureBump: 0,
  events: [],
  usedEvents: [],
  deadlock: { stalled: 0, risk: 0, ladder: 0, lastM: null, extended: false, riskHist: [] },
  transcript: [],
  uHist: [],
  status: 'running',
  roundStarted: false,
  waitingHuman: false,
  blocked: false,
  endReason: '',
  lastTone: {},
  forkedFrom: null,
  scenario: 'vendor',
} as SimulationState;

const response = {
  scenario: 'vendor',
  outcome: 'deal',
  outcome_reason: 'Vendor accepted at round 2.',
  rounds: 2,
  final_terms: { price: 1100000, delivery_days: 25, warranty_months: 18, payment_days: 30 },
  satisfaction: { Vendor: 0.8, Buyer: 0.7 },
  personalities: { Supplier: 'aggressive', Buyer: 'collaborative', Finance: 'risk_averse' },
  parties: [
    { id: 'vendor', role: 'Supplier', personality: 'aggressive', skill: 'skilled' },
    { id: 'buyer', role: 'Buyer', personality: 'collaborative', skill: 'skilled' },
    { id: 'finance', role: 'Finance', personality: 'risk_averse', skill: 'skilled' },
  ],
  transcript: [
    {
      round: 0,
      speaker: 'Supplier',
      decision: 'open',
      utility: 1,
      message: 'Opening proposal.',
      offer: { price: 1200000, delivery_days: 35, warranty_months: 12, payment_days: 45 },
      reasoning: 'Starting position.',
    },
    {
      round: 2,
      speaker: 'Buyer',
      decision: 'accept',
      utility: 0.7,
      message: 'Accepted.',
      offer: null,
      reasoning: 'Within limits.',
    },
    {
      round: 2,
      speaker: 'Finance',
      speaker_id: 'finance',
      decision: 'accept',
      utility: 0.7,
      message: 'Accepted.',
      offer: null,
      reasoning: 'Within limits.',
    },
  ],
} satisfies Parameters<typeof adaptBackendResult>[0];

describe('backend adapter', () => {
  it('accepts and returns the detector progress classification', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({
        stalled_rounds: 2,
        risk: 0.44,
        progress_score: 0.52,
        meaningful_progress: false,
        detected: false,
        threshold: 3,
      }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(checkBackendDeadlock({
      scenario: 'vendor',
      config: buildBackendScenarioConfig(buildEngineConfig({
        scenarioId: 'vendor',
        mode: 'practice',
        seats: ['vendor', 'buyer', 'finance'],
        human: 0,
        climate: 'volatile',
        eventFreq: 2,
        rounds: 8,
        deadlockN: 3,
        backdrop: 'tradefloor',
        roles: [],
        autonomy: 2,
      })),
      current_round: 2,
      table: { price: 1100000, delivery_days: 30, warranty_months: 18, payment_days: 30 },
      table_by: 'vendor',
      previous_table: null,
      stalled_rounds: 1,
      last_progress_score: 0.52,
      accepts: [],
      last_accepts: [],
      repeated_offer: true,
    })).resolves.toMatchObject({ stalled_rounds: 2, meaningful_progress: false });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('maps backend term fields to frontend aliases', () => {
    expect(mapBackendVendorTerms({
      price: 100,
      delivery_days: 20,
      warranty_months: 12,
      payment_days: 30,
    })).toEqual({
      pricePerUnit: 100,
      deliveryDays: 20,
      warrantyMonths: 12,
      paymentDays: 30,
    });
  });

  it('maps engine terms to backend fields and back for single-turn requests', () => {
    const engineTerms = {
      price: 1100000,
      delivery: 25,
      warranty: 18,
      payment: 30,
    };
    const backendTerms = {
      price: 1100000,
      delivery_days: 25,
      warranty_months: 18,
      payment_days: 30,
    };

    expect(toBackendIssueValues(engineTerms, 'vendor')).toEqual(backendTerms);
    expect(toEngineIssueValues(backendTerms, 'vendor')).toEqual(engineTerms);
  });

  it('uses INR formatting and unit metadata for monetary issues in every built-in scenario', () => {
    const cases = [
      { scenario: SCENARIOS.vendor, issueId: 'price', value: 1250000, expected: '₹12,50,000' },
      { scenario: SCENARIOS.job, issueId: 'salary', value: 22, expected: '₹22.0 LPA' },
      { scenario: SCENARIOS.job, issueId: 'bonus', value: 1.25, expected: '₹1.25 L' },
      { scenario: SCENARIOS.budget, issueId: 'eng', value: 22, expected: '₹22 L' },
    ];

    for (const { scenario, issueId, value, expected } of cases) {
      const issue = scenario.issues.find(({ id }) => id === issueId);
      expect(scenario.currency).toBe('INR');
      expect(issue).toBeDefined();
      expect(issue && fmtVal(issue, value)).toBe(expected);
    }
  });

  it('builds the backend config from the selected Vendor seats and issue definitions', () => {
    const engineConfig = buildEngineConfig({
      scenarioId: 'vendor',
      mode: 'simulation',
      seats: ['vendor', 'buyer', 'finance'],
      human: -1,
      climate: 'volatile',
      eventFreq: 2,
      rounds: 10,
      deadlockN: 2,
      backdrop: 'tradefloor',
      roles: [],
      autonomy: 2,
    });
    engineConfig.agents[0].personality = 'collaborative';

    expect(buildBackendVendorConfig(engineConfig)).toMatchObject({
      currency: 'INR',
      opener_id: 'vendor',
      rounds_limit: 10,
      deadlock_after_stalled_rounds: 2,
      issues: [
        { id: 'price', min: 900000, max: 1300000, step: 10000, unit: 'INR' },
        { id: 'delivery', min: 10, max: 45, step: 1 },
        { id: 'warranty', min: 6, max: 36, step: 6 },
        { id: 'payment', min: 0, max: 60, step: 15 },
      ],
      parties: [
        { id: 'vendor', personality: 'collaborative', skill: 'skilled' },
        { id: 'buyer', personality: 'collaborative', skill: 'skilled' },
        { id: 'finance', personality: 'risk_averse', skill: 'skilled' },
      ],
    });
  });

  it('builds a three-party Job config with the frontend limits and opener', () => {
    const scenario = SCENARIOS.job;
    const config = buildBackendScenarioConfig(buildEngineConfig({
      scenarioId: 'job',
      mode: 'simulation',
      seats: scenario.roles.map((role) => role.id),
      human: -1,
      climate: 'stable',
      eventFreq: 6,
      rounds: 12,
      deadlockN: 3,
      backdrop: 'glassoffice',
      roles: [],
      autonomy: 2,
    }));

    expect(config.opener_id).toBe('recruiter');
    expect(config.opening_offer).toBeUndefined();
    expect(config.currency).toBe('INR');
    expect(config.parties.map(({ id, role }) => [id, role])).toEqual([
      ['candidate', 'Candidate'],
      ['recruiter', 'Recruiter'],
      ['manager', 'Hiring Mgr'],
    ]);
    expect(config.issues).toEqual([
      { id: 'salary', min: 12, max: 24, step: 0.5, unit: 'INR lakh/year' },
      { id: 'bonus', min: 0, max: 3, step: 0.25, unit: 'INR lakh' },
      { id: 'start', min: 2, max: 12, step: 1 },
      { id: 'remote', min: 0, max: 5, step: 1 },
    ]);
    expect(config.parties.map(({ id, target, walk_away }) => [id, target, walk_away])).toEqual([
      ['candidate',
        { salary: 22, bonus: 3, start: 8, remote: 4 },
        { salary: 15, bonus: 0, start: 3, remote: 1 }],
      ['recruiter',
        { salary: 14, bonus: 0, start: 3, remote: 2 },
        { salary: 21, bonus: 2.5, start: 10, remote: 4 }],
      ['manager',
        { salary: 15, bonus: 0, start: 2, remote: 1 },
        { salary: 22, bonus: 3, start: 8, remote: 4 }],
    ]);
  });

  it('builds Budget preferences that preserve all three shares and mark Operations as derived', () => {
    const scenario = SCENARIOS.budget;
    const config = buildBackendScenarioConfig(buildEngineConfig({
      scenarioId: 'budget',
      mode: 'simulation',
      seats: scenario.roles.map((role) => role.id),
      human: -1,
      climate: 'crisis',
      eventFreq: 1,
      rounds: 9,
      deadlockN: 2,
      backdrop: 'warroom',
      roles: [],
      autonomy: 2,
    }));

    expect(config.constraint).toEqual({
      type: 'sum',
      total: 50,
      derived: 'ops',
      of: ['eng', 'mkt'],
    });
    expect(config.opening_offer).toBeUndefined();
    expect(config.currency).toBe('INR');
    expect(config.issues.find(({ id }) => id === 'ops')).toMatchObject({
      min: 5,
      max: 28,
      step: 1,
      derived: true,
      unit: 'INR lakh',
    });
    for (const party of config.parties) {
      expect(party.target.eng + party.target.mkt + party.target.ops).toBe(50);
      expect(party.walk_away.eng + party.walk_away.mkt + party.walk_away.ops).toBe(50);
    }
    expect(config.parties.map(({ id, target, walk_away }) => [
      id,
      target.eng,
      target.mkt,
      target.ops,
      target.timeline,
      walk_away.eng,
      walk_away.mkt,
      walk_away.ops,
      walk_away.timeline,
    ])).toEqual([
      ['eng', 28, 14, 8, 9, 14, 30, 6, 4],
      ['mkt', 10, 22, 18, 4, 30, 10, 10, 9],
      ['ops', 10, 22, 18, 7, 30, 12, 8, 3],
    ]);
  });

  it.each([
    ['vendor', { price: 1200000, delivery: 30, warranty: 12, payment: 15 }, {
      price: 1200000, delivery_days: 30, warranty_months: 12, payment_days: 15,
    }],
    ['job', { salary: 16.5, bonus: 1.25, start: 4, remote: 3 }, {
      salary: 16.5, bonus: 1.25, start: 4, remote: 3,
    }],
    ['budget', { eng: 26, mkt: 14, ops: 10, timeline: 7 }, {
      eng: 26, mkt: 14, ops: 10, timeline: 7,
    }],
  ] as const)('maps a custom %s opening offer without changing its values', (scenarioId, openingOffer, expected) => {
    const scenario = SCENARIOS[scenarioId];
    const engineConfig = buildEngineConfig({
      scenarioId,
      mode: 'simulation',
      seats: scenario.roles.map((role) => role.id),
      human: -1,
      climate: scenario.climate,
      eventFreq: 2,
      rounds: 12,
      deadlockN: 3,
      backdrop: scenario.backdrop,
      roles: [],
      autonomy: 2,
      openingOffer: openingOffer as Record<string, number>,
    });

    expect(buildBackendScenarioConfig(engineConfig).opening_offer).toEqual(expected);
  });

  it('reconstructs the current table and acceptances from each transcript prefix', () => {
    const participants = [
      vendor,
      buyer,
      { ...buyer, id: 'finance', name: 'Finance', seat: 3 },
    ];
    const transcript = [
      {
        by: 'vendor', name: 'Vendor', turn: 1, round: 0, kind: 'offer' as const,
        decision: 'open' as const, text: 'Opening.', x: { price: 1200000, delivery: 35, warranty: 12, payment: 45 },
      },
      {
        by: 'buyer', name: 'Buyer', turn: 2, round: 1, kind: 'accept' as const,
        decision: 'accept' as const, text: 'Accepted.',
      },
      {
        by: 'finance', name: 'Finance', turn: 3, round: 1, kind: 'offer' as const,
        decision: 'counter' as const, text: 'Counter.', x: { price: 1100000, delivery: 25, warranty: 18, payment: 30 },
      },
    ];

    const afterCounter = getProgressiveStateFromTranscript(transcript, participants);
    expect(afterCounter.table).toEqual({
      by: 'finance',
      x: { price: 1100000, delivery: 25, warranty: 18, payment: 30 },
      round: 1,
      turn: 3,
    });
    expect(afterCounter.offers).toHaveLength(2);
    expect(afterCounter.accepts).toEqual([]);

    const afterLatestAcceptance = getProgressiveStateFromTranscript([
      ...transcript,
      {
        by: 'buyer', name: 'Buyer', turn: 4, round: 2, kind: 'accept' as const,
        decision: 'accept' as const, text: 'Accepted.',
      },
    ], participants);
    expect(afterLatestAcceptance.accepts).toEqual(['buyer']);
    expect(afterLatestAcceptance.round).toBe(2);
  });

  it('maps backend turns to the Arena transcript and uses only backend participants', () => {
    const finance = { ...buyer, id: 'finance', name: 'Finance', seat: 3 };
    const update = adaptBackendResult(response, baseState, [vendor, buyer, finance]);

    expect(update.transcript.map(({ by, name, kind, decision, text }) => ({
      by, name, kind, decision, text,
    }))).toEqual([
      { by: 'vendor', name: 'Vendor', kind: 'offer', decision: 'open', text: 'Opening proposal.' },
      { by: 'buyer', name: 'Buyer', kind: 'accept', decision: 'accept', text: 'Accepted.' },
      { by: 'finance', name: 'Finance', kind: 'accept', decision: 'accept', text: 'Accepted.' },
    ]);
    expect(update.transcript[0].x).toEqual({
      price: 1200000,
      delivery: 35,
      warranty: 12,
      payment: 45,
    });
    expect(update.transcript[0].x).toHaveProperty('payment', 45);
    expect(update.state.agents.map((agent) => agent.id)).toEqual(['vendor', 'buyer', 'finance']);
    expect(update.tableOffer?.x).toEqual({
      price: 1100000,
      delivery: 25,
      warranty: 18,
      payment: 30,
    });
    expect(update.state.status).toBe('deal');
    expect(update.state.backendOutcome).toBe('deal');
    expect(update.state.endReason).toBe('Vendor accepted at round 2.');
    expect(update.state.accepts).toEqual(['buyer', 'finance']);
  });

  it('preserves specific private LLM reasons and generation source for Mind Reveal', () => {
    const responseWithPrivateReason = {
      ...response,
      transcript: [
        {
          ...response.transcript[0],
          reasoning: 'The current price is within my reservation boundary.',
          generation_source: 'llm' as const,
        },
        ...response.transcript.slice(1),
      ],
    };

    const update = adaptBackendResult(
      responseWithPrivateReason,
      baseState,
      [vendor, buyer, { ...buyer, id: 'finance', name: 'Finance', seat: 3 }],
    );

    expect(update.transcript[0].rationale).toBe(
      'The current price is within my reservation boundary.',
    );
    expect(update.transcript[0].generationSource).toBe('llm');
  });

  it('maps accepted parties on a non-deal result from their latest decisions', () => {
    const breakdownResult = {
      ...response,
      outcome: 'breakdown',
      outcome_reason: 'Finance rejected at round 3: payment terms were beyond their walk-away limit.',
      final_terms: null,
      personalities: { Supplier: 'aggressive', Buyer: 'collaborative', Finance: 'risk_averse' },
      parties: [
        { id: 'vendor', role: 'Supplier', personality: 'aggressive', skill: 'skilled' },
        { id: 'buyer', role: 'Buyer', personality: 'collaborative', skill: 'skilled' },
        { id: 'finance', role: 'Finance', personality: 'risk_averse', skill: 'skilled' },
      ],
      transcript: [
        response.transcript[0],
        response.transcript[1],
        {
          round: 3,
          speaker: 'Finance',
          speaker_id: 'finance',
          decision: 'reject',
          utility: 0.1,
          message: 'I cannot accept this.',
          offer: null,
          reasoning: 'Outside my limits.',
        },
      ],
    } satisfies Parameters<typeof adaptBackendResult>[0];

    const participants = [
      vendor,
      buyer,
      { ...buyer, id: 'finance', name: 'Finance', seat: 3 },
    ];
    const update = adaptBackendResult(breakdownResult, baseState, participants);

    expect(update.state.accepts).toEqual(['buyer']);
    expect(update.transcript.at(-1)?.decision).toBe('reject');
  });

  it('normalizes legacy deadlock outcomes to breakdown and preserves the deadlock event', () => {
    const deadlockResult = {
      ...response,
      outcome: 'deadlock',
      outcome_reason: 'No meaningful progress was made for 3 consecutive rounds; the configured deadlock threshold was reached.',
      transcript: [
        ...response.transcript,
        {
          round: 3,
          speaker: 'Orchestrator',
          speaker_id: 'orchestrator',
          decision: 'message',
          utility: 0,
          message: 'Deadlock detected.',
          offer: null,
          reasoning: '',
          kind: 'deadlock',
        },
        {
          round: 3,
          speaker: 'Orchestrator',
          speaker_id: 'orchestrator',
          decision: 'message',
          utility: 0,
          message: 'Breakdown after deadlock detection: no agreement.',
          offer: null,
          reasoning: '',
          kind: 'breakdown',
        },
      ],
      final_terms: null,
      personalities: { Supplier: 'aggressive', Buyer: 'collaborative', Finance: 'risk_averse' },
      parties: [
        { id: 'vendor', role: 'Supplier', personality: 'aggressive', skill: 'skilled' },
        { id: 'buyer', role: 'Buyer', personality: 'collaborative', skill: 'skilled' },
        { id: 'finance', role: 'Finance', personality: 'risk_averse', skill: 'skilled' },
      ],
    } satisfies Parameters<typeof adaptBackendResult>[0];

    const update = adaptBackendResult(deadlockResult, baseState, [vendor, buyer]);

    expect(update.state.status).toBe('breakdown');
    expect(update.state.backendOutcome).toBe('breakdown');
    expect(update.state.endReason).toContain('Breakdown after deadlock detection');
    expect(update.transcript.map((entry) => entry.kind)).toContain('deadlock');
    expect(update.transcript.at(-1)?.kind).toBe('breakdown');
  });

  it('maps Job terms and acceptance from all other parties', () => {
    const participants = [
      { ...vendor, id: 'candidate', name: 'Candidate' },
      { ...buyer, id: 'recruiter', name: 'Recruiter' },
      { ...buyer, id: 'manager', name: 'Hiring Mgr', seat: 3 },
    ];
    const jobResult = {
      scenario: 'job',
      outcome: 'deal',
      outcome_reason: 'All parties accepted the offer at round 2.',
      rounds: 2,
      final_terms: { salary: 18, bonus: 1, start: 5, remote: 3 },
      satisfaction: { Candidate: 0.7, Recruiter: 0.6, 'Hiring Mgr': 0.7 },
      personalities: { Candidate: 'collaborative', Recruiter: 'collaborative', 'Hiring Mgr': 'risk_averse' },
      parties: [
        { id: 'candidate', role: 'Candidate', personality: 'collaborative', skill: 'skilled' },
        { id: 'recruiter', role: 'Recruiter', personality: 'collaborative', skill: 'skilled' },
        { id: 'manager', role: 'Hiring Mgr', personality: 'risk_averse', skill: 'skilled' },
      ],
      transcript: [
        {
          round: 0,
          speaker: 'Recruiter',
          speaker_id: 'recruiter',
          decision: 'open',
          utility: 0.9,
          message: 'Opening proposal.',
          offer: { salary: 18, bonus: 1, start: 5, remote: 3 },
          reasoning: 'Starting position.',
        },
        {
          round: 2,
          speaker: 'Candidate',
          speaker_id: 'candidate',
          decision: 'accept',
          utility: 0.7,
          message: 'Accepted.',
          offer: null,
          reasoning: 'Within limits.',
        },
        {
          round: 2,
          speaker: 'Hiring Mgr',
          speaker_id: 'manager',
          decision: 'accept',
          utility: 0.7,
          message: 'Accepted.',
          offer: null,
          reasoning: 'Within limits.',
        },
        {
          round: 2,
          speaker: 'Recruiter',
          speaker_id: 'recruiter',
          decision: 'accept',
          utility: 0.7,
          message: 'Accepted.',
          offer: null,
          reasoning: 'Within limits.',
        },
      ],
    } satisfies Parameters<typeof adaptBackendResult>[0];

    const update = adaptBackendResult(jobResult, { ...baseState, scenario: 'job' }, participants);

    expect(update.transcript[0].x).toEqual({ salary: 18, bonus: 1, start: 5, remote: 3 });
    expect(update.state.agents.map((agent) => agent.id)).toEqual([
      'candidate', 'recruiter', 'manager',
    ]);
    expect(update.state.accepts).toEqual(['candidate', 'manager']);
  });

  it('does not display acceptances from before the latest counteroffer', () => {
    const participants = [
      { ...vendor, id: 'candidate', name: 'Candidate' },
      { ...buyer, id: 'recruiter', name: 'Recruiter' },
      { ...buyer, id: 'manager', name: 'Hiring Mgr', seat: 3 },
    ];
    const counterResult = {
      ...response,
      scenario: 'job',
      outcome: 'breakdown',
      final_terms: null,
      parties: [
        { id: 'candidate', role: 'Candidate', personality: 'collaborative', skill: 'skilled' },
        { id: 'recruiter', role: 'Recruiter', personality: 'collaborative', skill: 'skilled' },
        { id: 'manager', role: 'Hiring Mgr', personality: 'risk_averse', skill: 'skilled' },
      ],
      transcript: [
        {
          round: 1,
          speaker: 'Recruiter',
          speaker_id: 'recruiter',
          decision: 'open',
          utility: 0.8,
          message: 'Initial package.',
          offer: { salary: 18, bonus: 1, start: 6, remote: 3 },
          reasoning: '',
        },
        {
          round: 1,
          speaker: 'Candidate',
          speaker_id: 'candidate',
          decision: 'accept',
          utility: 0.7,
          message: 'Accepted.',
          offer: null,
          reasoning: '',
        },
        {
          round: 1,
          speaker: 'Hiring Mgr',
          speaker_id: 'manager',
          decision: 'accept',
          utility: 0.7,
          message: 'Accepted.',
          offer: null,
          reasoning: '',
        },
        {
          round: 2,
          speaker: 'Candidate',
          speaker_id: 'candidate',
          decision: 'counter',
          utility: 0.65,
          message: 'Revised package.',
          offer: { salary: 18.5, bonus: 1.5, start: 5, remote: 3 },
          reasoning: '',
        },
        {
          round: 2,
          speaker: 'Hiring Mgr',
          speaker_id: 'manager',
          decision: 'accept',
          utility: 0.7,
          message: 'Accepted.',
          offer: null,
          reasoning: '',
        },
      ],
    } satisfies Parameters<typeof adaptBackendResult>[0];

    const update = adaptBackendResult(
      counterResult,
      { ...baseState, scenario: 'job' },
      participants,
    );

    expect(update.state.accepts).toEqual(['manager']);
  });

  it.each([
    {
      scenario: 'Vendor Pricing',
      ids: ['vendor', 'buyer', 'finance'],
      opener: 'vendor',
      counterer: 'buyer',
      firstOffer: { price: 1200000, delivery_days: 35, warranty_months: 12, payment_days: 45 },
      counterOffer: { price: 1100000, delivery_days: 30, warranty_months: 18, payment_days: 30 },
    },
    {
      scenario: 'Job Offer',
      ids: ['candidate', 'recruiter', 'manager'],
      opener: 'recruiter',
      counterer: 'candidate',
      firstOffer: { salary: 18, bonus: 1, start: 6, remote: 3 },
      counterOffer: { salary: 19, bonus: 1.5, start: 5, remote: 3 },
    },
    {
      scenario: 'Project Budget',
      ids: ['eng', 'mkt', 'ops'],
      opener: 'eng',
      counterer: 'mkt',
      firstOffer: { eng: 20, mkt: 15, ops: 15, timeline: 6 },
      counterOffer: { eng: 18, mkt: 17, ops: 15, timeline: 5 },
    },
  ])('clears old acceptance badges when a new $scenario offer arrives', ({
    ids,
    opener,
    counterer,
    firstOffer,
    counterOffer,
  }) => {
    const participants = ids.map((id, index) => ({
      ...vendor,
      id,
      name: id,
      seat: index + 1,
    }));
    const oldAcceptances = ids
      .filter((id) => id !== opener)
      .map((id, index): TranscriptEntry => ({
        turn: index + 2,
        round: 1,
        by: id,
        name: id,
        kind: 'accept',
        decision: 'accept',
        text: 'Accepted.',
        offerVersion: 1,
      }));
    const transcript: TranscriptEntry[] = [
      {
        turn: 1,
        round: 1,
        by: opener,
        name: opener,
        kind: 'offer',
        decision: 'open',
        text: 'Opening offer.',
        x: firstOffer,
        offerVersion: 1,
      },
      ...oldAcceptances,
      {
        turn: ids.length + 1,
        round: 2,
        by: counterer,
        name: counterer,
        kind: 'offer',
        decision: 'counter',
        text: 'Counteroffer.',
        x: counterOffer,
        offerVersion: 2,
      },
    ];

    const state = getProgressiveStateFromTranscript(transcript, participants);

    expect(state.table?.offerVersion).toBe(2);
    expect(state.accepts).toEqual([]);
  });

  it('accepts older Vendor terms without payment_days', () => {
    const legacyResult = {
      ...response,
      final_terms: {
        price: response.final_terms.price,
        delivery_days: response.final_terms.delivery_days,
        warranty_months: response.final_terms.warranty_months,
      },
      personalities: { Supplier: 'aggressive', Buyer: 'collaborative', Finance: 'risk_averse' },
      parties: [
        { id: 'vendor', role: 'Supplier', personality: 'aggressive', skill: 'skilled' },
        { id: 'buyer', role: 'Buyer', personality: 'collaborative', skill: 'skilled' },
        { id: 'finance', role: 'Finance', personality: 'risk_averse', skill: 'skilled' },
      ],
      transcript: response.transcript.map((entry) => ({
        ...entry,
        offer: entry.offer && {
          price: entry.offer.price,
          delivery_days: entry.offer.delivery_days,
          warranty_months: entry.offer.warranty_months,
        },
      })),
    } as Parameters<typeof adaptBackendResult>[0];

    const update = adaptBackendResult(legacyResult, baseState, [vendor, buyer]);

    expect(update.transcript[0].x).not.toHaveProperty('payment');
    expect(update.tableOffer?.x).not.toHaveProperty('payment');
  });

  it('filters unclassified coordinator internals from the public transcript', async () => {
    const responseWithInternalEvent = {
      ...response,
      transcript: [
        ...response.transcript,
        {
          round: 2,
          speaker: 'Orchestrator',
          speaker_id: 'orchestrator',
          decision: 'message' as const,
          utility: 0,
          message: 'Internal round status.',
          offer: null,
          reasoning: '',
        },
      ],
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(responseWithInternalEvent), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const backendResult = await runBackendNegotiation(vendor, buyer, 8);
    const update = adaptBackendResult(backendResult, baseState, [buyer, vendor]);

    expect(update.transcript.some((entry) => entry.text === 'Internal round status.')).toBe(false);
  });

  it('maps typed coordinator events and their live deadlock status', () => {
    const responseWithCoordinatorEvents = {
      ...response,
      transcript: [
        {
          round: 1,
          speaker: 'Orchestrator',
          speaker_id: 'orchestrator',
          decision: 'message' as const,
          utility: 0,
          message: 'Negotiation started.',
          offer: null,
          reasoning: '',
          kind: 'system' as const,
        },
        {
          round: 1,
          speaker: 'Orchestrator',
          speaker_id: 'orchestrator',
          decision: 'message' as const,
          utility: 0,
          message: 'Orchestrator assigned the Round 1 turn to Vendor.',
          offer: null,
          reasoning: '',
          kind: 'turn_assignment' as const,
        },
        {
          round: 1,
          speaker: 'Orchestrator',
          speaker_id: 'orchestrator',
          decision: 'message' as const,
          utility: 0,
          message: 'Round 1 / 10',
          offer: null,
          reasoning: '',
          kind: 'round' as const,
          deadlock_status: { stalled_rounds: 0, risk: 0.08, threshold: 3 },
        },
        {
          round: 3,
          speaker: 'Orchestrator',
          speaker_id: 'orchestrator',
          decision: 'message' as const,
          utility: 0,
          message: 'Deadlock detected.',
          offer: null,
          reasoning: '',
          kind: 'deadlock' as const,
          deadlock_status: { stalled_rounds: 3, risk: 0.71, threshold: 3 },
        },
      ],
    } satisfies Parameters<typeof adaptBackendResult>[0];

    const update = adaptBackendResult(responseWithCoordinatorEvents, baseState, [vendor, buyer]);
    expect(update.transcript.map(({ kind, text }) => [kind, text])).toEqual([
      ['system', 'Negotiation started.'],
      ['turn_assignment', 'Orchestrator assigned the Round 1 turn to Vendor.'],
      ['round', 'Round 1 / 10'],
      ['deadlock', 'Deadlock detected.'],
    ]);
    expect(update.transcript.at(-1)?.deadlockStatus).toEqual({
      stalledRounds: 3,
      risk: 0.71,
      threshold: 3,
      meaningfulProgress: false,
      detected: true,
      status: 'deadlock',
    });
  });

  it('posts the expected request to the configured backend origin', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(response), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await runBackendNegotiation(vendor, buyer, 8);

    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:8000/api/v1/negotiate/run',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          scenario: 'vendor',
          opener_personality: 'risk_averse',
          responder_personality: 'risk_averse',
          max_rounds: 8,
        }),
      }),
    );
  });

  it('accepts explicit nulls for optional transcript metadata from FastAPI', async () => {
    const responseWithNullMetadata = {
      ...response,
      transcript: response.transcript.map((entry) => ({
        ...entry,
        kind: null,
        deadlock_status: null,
      })),
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(responseWithNullMetadata), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(runBackendNegotiation(vendor, buyer, 8))
      .resolves.toEqual(responseWithNullMetadata);
  });

  it('posts human free-text and transcript context to the message-intent endpoint', async () => {
    const request = {
      scenario: 'budget' as const,
      message: 'I need more time to consider the allocation.',
      current_round: 3,
      table: { eng: 20, mkt: 15, ops: 15, timeline: 6 },
      transcript_so_far: [{
        round: 2,
        speaker: 'You',
        speaker_id: 'eng',
        decision: 'message' as const,
        message: 'Earlier message.',
        offer: null,
      }],
    };
    const classification = { intent: 'negotiation_related', method: 'llm' };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(classification), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(classifyBackendMessageIntent(request)).resolves.toEqual(classification);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:8000/api/v1/negotiate/message-intent',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify(request),
      }),
    );
  });

  it('posts and validates one configured Practice turn at the step endpoint', async () => {
    const engineConfig = buildEngineConfig({
      scenarioId: 'vendor',
      mode: 'practice',
      seats: ['vendor', 'buyer', 'finance'],
      human: 0,
      climate: 'volatile',
      eventFreq: 2,
      rounds: 8,
      deadlockN: 2,
      backdrop: 'tradefloor',
      roles: [],
      autonomy: 2,
    });

    const config = buildBackendScenarioConfig(engineConfig);
    const request = {
      scenario: 'vendor' as const,
      config,
      current_round: 1,
      table: {
        price: 1250000,
        delivery_days: 40,
        warranty_months: 6,
        payment_days: 0,
      },
      transcript_so_far: [{
        round: 0,
        speaker: 'Vendor',
        speaker_id: 'vendor',
        decision: 'open' as const,
        message: 'Backend opening.',
        offer: {
          price: 1250000,
          delivery_days: 40,
          warranty_months: 6,
          payment_days: 0,
        },
      }],
      acting_party_id: 'buyer',
    };
    const stepResponse = {
      round: 1,
      speaker: 'Buyer',
      speaker_id: 'buyer',
      decision: 'counter',
      utility: 0.72,
      message: 'Here is our counter.',
      offer: {
        price: 1050000,
        delivery_days: 20,
        warranty_months: 24,
        payment_days: 45,
      },
      reasoning: 'Improves the buyer’s high-priority price and delivery terms.',
      deal_reached: false,
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(stepResponse), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(runBackendNegotiationStep(request)).resolves.toEqual(stepResponse);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:8000/api/v1/negotiate/step',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify(request),
      }),
    );

    const discussionResponse = {
      ...stepResponse,
      decision: 'message',
      message: 'Three weeks supports the handover.',
      offer: null,
    };
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(discussionResponse), { status: 200 }),
    );
    await expect(runBackendNegotiationStep(request)).resolves.toEqual(discussionResponse);
  });

  it('posts the complete negotiation context to the LLM mediation endpoint', async () => {
    const config = buildBackendScenarioConfig(buildEngineConfig({
      scenarioId: 'vendor',
      mode: 'practice',
      seats: ['vendor', 'buyer', 'finance'],
      human: 0,
      climate: 'volatile',
      eventFreq: 2,
      rounds: 8,
      deadlockN: 2,
      backdrop: 'tradefloor',
      roles: [],
      autonomy: 2,
    }));
    const request = {
      scenario: 'vendor' as const,
      config,
      current_round: 4,
      table: { price: 1100000, delivery_days: 30, warranty_months: 18, payment_days: 30 },
      transcript_so_far: [
        {
          round: 3,
          speaker: 'You',
          speaker_id: 'buyer',
          human: true,
          decision: 'message' as const,
          message: 'The current price is unaffordable; I could accept ₹9.3 lakh.',
          offer: null,
        },
        {
          round: 3,
          speaker: 'Mediator',
          speaker_id: 'orchestrator',
          decision: 'message' as const,
          message: 'Price and delivery are the remaining disagreements.',
          offer: null,
          kind: 'mediator_analysis',
        },
      ],
    };
    const mediationResponse = {
      analysis: 'The parties disagree on price.',
      reasoning: 'These terms are feasible for both sides.',
      terms: { price: 1100000, delivery_days: 28, warranty_months: 24, payment_days: 30 },
      token_usage: { input_tokens: 40, output_tokens: 20, total_tokens: 60 },
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(mediationResponse), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(runBackendMediation(request)).resolves.toEqual(mediationResponse);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:8000/api/v1/negotiate/mediate',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify(request),
      }),
    );

    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(runBackendMediation(request)).rejects.toThrow(
      'FastAPI mediation endpoint http://127.0.0.1:8000/api/v1/negotiate/mediate could not be reached (Failed to fetch)',
    );
  });

  it('includes the chosen Vendor config in the backend request', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(response), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const config = buildBackendVendorConfig(buildEngineConfig({
      scenarioId: 'vendor',
      mode: 'simulation',
      seats: ['vendor', 'buyer', 'finance'],
      human: -1,
      climate: 'volatile',
      eventFreq: 2,
      rounds: 12,
      deadlockN: 3,
      backdrop: 'tradefloor',
      roles: [],
      autonomy: 2,
    }));

    await runBackendNegotiation(vendor, buyer, 12, undefined, config);

    const requestBody = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(requestBody.config).toEqual(config);
  });

  it('posts the selected Job config to the backend', async () => {
    const progressEntry = {
      round: 1,
      speaker: 'Candidate',
      speaker_id: 'candidate',
      decision: 'accept',
      utility: 0.7,
      message: 'I accept the current proposal.',
      offer: null,
      reasoning: 'The terms work.',
    };
    const jobResponse = {
      scenario: 'job',
      outcome: 'deal',
      outcome_reason: 'All parties accepted the offer at round 3.',
      rounds: 3,
      final_terms: { salary: 18, bonus: 1, start: 5, remote: 3 },
      satisfaction: { Candidate: 0.7, Recruiter: 0.6, 'Hiring Mgr': 0.7 },
      transcript: [progressEntry],
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response([
        `event: transcript\ndata: ${JSON.stringify(progressEntry)}\n\n`,
        `event: result\ndata: ${JSON.stringify(jobResponse)}\n\n`,
      ].join(''), {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const scenario = SCENARIOS.job;
    const config = buildBackendScenarioConfig(buildEngineConfig({
      scenarioId: 'job',
      mode: 'simulation',
      seats: scenario.roles.map((role) => role.id),
      human: -1,
      climate: 'stable',
      eventFreq: 6,
      rounds: 12,
      deadlockN: 3,
      backdrop: 'glassoffice',
      roles: [],
      autonomy: 2,
    }));

    const streamedEntries: unknown[] = [];
    await runBackendScenarioNegotiation('job', config, undefined, (entry) => {
      streamedEntries.push(entry);
    });

    const requestBody = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(requestBody).toMatchObject({
      scenario: 'job',
      max_rounds: 12,
      config,
    });
    expect(fetchMock.mock.calls[0][0]).toBe(
      'http://127.0.0.1:8000/api/v1/negotiate/run/stream',
    );
    expect(streamedEntries).toEqual([progressEntry]);
  });

  it('identifies a network failure so the Arena can start its scripted fallback', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

    await expect(runBackendNegotiation(vendor, buyer, 8))
      .rejects.toBeInstanceOf(BackendUnavailableError);
  });
});
