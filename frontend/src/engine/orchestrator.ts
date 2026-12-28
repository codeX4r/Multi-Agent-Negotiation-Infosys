/**
 * Orchestrator - Turn Loop, Events, Deadlock Resolution
 * Pure TypeScript port of the prototype's Orchestrator module
 */

import type {
  Agent,
  Scenario,
  SimulationState,
  EngineConfig,
  EngineHooks,
  TranscriptEntry,
  Offer,
  Event,
  EventRecord,
  DeadlockState,
  DeadlockDetection,
  MediationRecord,
  UtilityHistory,
  OrchestratorRole,
  AutonomyLevel,
  SessionStatus
} from './types';
import { clamp, clone, r2 } from './types';
import { fmtVal } from './scenarios';

import { utility, target, progress, limit, applyConstraint, idealOffer, similarity, generateOffer, rangeOf, snap } from './utility';
import { updateEmotions, updateTrust, phrase, emotionLabel } from './agent';
import { PERSONALITIES, CLIMATES, AUTONOMY, ORCH_ROLES, ORCH_ROLE_LABELS, ORCH_ROLE_DESCS } from './types';
import type { AgentThought } from './types';

function formatStructuredOfferMessage(
  scenario: Scenario,
  offer: Record<string, number>,
  note?: string,
): string {
  const terms = scenario.issues
    .map((issue) => `${issue.label}: ${fmtVal(issue, offer[issue.id])}`)
    .join('; ');
  const message = `I propose: ${terms}.`;
  const additionalText = note?.trim();
  return additionalText ? `${message} ${additionalText}` : message;
}

// ============================================================================
// Engine Class
// ============================================================================

export class NegotiationEngine {
  public config: EngineConfig | null = null;
  public scenario: Scenario | null = null;
  public state: SimulationState | null = null;
  public snapshots: SimulationState[] = [];
  public hooks: EngineHooks = {};
  private stepInProgress = false;

  // ---------------------------------------------------------------------------
  // Initialization
  // ---------------------------------------------------------------------------

  init(config: EngineConfig, hooks: EngineHooks = {}): void {
    this.config = config;
    this.scenario = config.scenarioDef;
    this.hooks = hooks;
    this.snapshots = [];

    // Build agents with normalized weights
    const agents: Agent[] = config.agents.map(a => ({
      ...clone(a),
      w: Object.fromEntries(
        Object.entries(a.prefs).map(([k, p]) => [k, p.w])
      )
    }));

    agents.forEach(a => this.normalizeWeights(a));

    // Determine turn order (opener goes first)
    let order = agents.map((_, i) => i);
    const openerIdx = agents.findIndex(a => a.id === this.scenario!.opener);
    if (openerIdx > 0) {
      order = order.slice(openerIdx).concat(order.slice(0, openerIdx));
    }

    // Initialize trust matrix
    const trust: Record<string, Record<string, number>> = {};
    agents.forEach(a => {
      trust[a.id] = {};
      agents.forEach(b => {
        if (a.id !== b.id) trust[a.id][b.id] = 0.5;
      });
    });

    // Initialize emotions
    const emo: Record<string, { v: number; a: number; hist: number[]; ahist: number[] }> = {};
    agents.forEach(a => {
      emo[a.id] = { v: 0.15, a: 0.3, hist: [0.15], ahist: [0.3] };
    });

    const climate = CLIMATES[config.climate];

    this.state = {
      round: 1,
      maxRounds: config.rounds,
      turnIdx: 0,
      turnCount: 0,
      order,
      agents,
      offers: [],
      table: null,
      accepts: [],
      trust,
      emo,
      climate: config.climate,
      pressure: climate.pressure,
      pressureBump: 0,
      events: [],
      usedEvents: [],
      deadlock: {
        stalled: 0,
        risk: 0.2,
        lastRoundMadeProgress: false,
        ladder: 0,
        lastOfferKey: null,
        lastProgressScore: null,
        lastAccepts: [],
        extended: false,
        riskHist: [0.2],
        detections: []
      },
      mediations: [],
      transcript: [],
      uHist: [],
      status: 'running', // Match prototype: start running immediately
      roundStarted: false,
      waitingHuman: false,
      blocked: false,
      endReason: '',
      lastTone: {},
      forkedFrom: null,
      scenario: config.scenario
    };

    this.sys(`Session opened. ${this.scenario.name}, ${config.mode === 'simulation' ? 'simulation' : 'practice'} mode, ${climate.label.toLowerCase()} climate, ${config.rounds} rounds.`);
    if (config.openingOffer) {
      const openerIndex = agents.findIndex((agent) => agent.id === this.scenario!.opener);
      if (openerIndex < 0 || this.state.order[0] !== openerIndex) {
        throw new Error('The configured opener must have a seat at the table.');
      }
      const openingTerms = clone(config.openingOffer);
      const originalTerms = clone(openingTerms);
      if (
        !applyConstraint(openingTerms, this.scenario) ||
        this.scenario.issues.some((issue) => openingTerms[issue.id] !== originalTerms[issue.id])
      ) {
        throw new Error('The configured opening offer is outside the scenario constraints.');
      }
      const opener = agents[openerIndex];
      this.state.order = [...this.state.order.slice(1), openerIndex];
      this.state.table = {
        by: opener.id,
        x: clone(openingTerms),
        round: 0,
        turn: 1,
      };
      this.state.offers.push({
        by: opener.id,
        x: clone(openingTerms),
        round: 0,
        turn: 1,
      });
      this.state.turnCount = 1;
      this.state.transcript.push({
        turn: 1,
        round: 0,
        by: opener.id,
        name: opener.name,
        kind: 'offer',
        decision: 'open',
        text: formatStructuredOfferMessage(this.scenario, openingTerms),
        x: clone(openingTerms),
        uSelf: r2(utility(opener, openingTerms, this.scenario)),
      });
    }
    this.state.deadlock.lastOfferKey = this.state.table
      ? JSON.stringify(this.state.table.x)
      : null;
    this.state.deadlock.lastProgressScore = this.offerQuality(this.state.table);
    this.state.deadlock.lastAccepts = [];
    this.recordUtility();
    this.snapshot();
  }

  private normalizeWeights(agent: Agent): void {
    const total = Object.values(agent.w).reduce((s, v) => s + Math.max(0, v), 0) || 1;
    for (const k in agent.w) {
      agent.w[k] = Math.max(0, agent.w[k]) / total;
    }
  }

  // ---------------------------------------------------------------------------
  // Core Turn Loop
  // ---------------------------------------------------------------------------

  async step(): Promise<boolean> {
    const S = this.state!;
    if (
      this.stepInProgress ||
      S.status !== 'running' ||
      S.blocked ||
      S.waitingHuman
    ) return false;

    this.stepInProgress = true;
    try {
      if (S.turnIdx === 0 && !S.roundStarted) {
        S.roundStarted = true;
        await this.roundStart();
        if (S.status !== 'running') return false;
      }

      const agent = S.agents[S.order[S.turnIdx]];
      this.hooks.onUpdate?.();

      if (agent.human) {
        S.waitingHuman = true;
        this.hooks.onHumanTurn?.(agent);
        return false;
      }

      this.hooks.onThinking?.(agent);
      await this.delay(100); // Small delay for thinking animation

      if (this.state !== S || S.status !== 'running') return false;

      await this.aiAct(agent);

      if (this.state !== S) return false;

      if (S.status === 'running') {
        this.advance();
        this.snapshot();
      }

      return true;
    } finally {
      this.stepInProgress = false;
    }
  }

  private advance(): void {
    const S = this.state!;
    S.turnIdx++;
    if (S.turnIdx >= S.order.length) {
      S.turnIdx = 0;
      S.round++;
      S.roundStarted = false;
    }
  }

  private async delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  // ---------------------------------------------------------------------------
  // Round Start Logic
  // ---------------------------------------------------------------------------

  private async roundStart(): Promise<void> {
    const S = this.state!;
    const config = this.config!;
    const auto = config.orchestrator.autonomy;

    const prog = clamp((S.round - 1) / Math.max(1, this.effectiveLimit() - 1), 0, 1);
    S.pressure = clamp(
      CLIMATES[S.climate].pressure + 0.35 * prog + S.pressureBump,
      0, 1
    );

    if (S.round > this.effectiveLimit()) {
      if (config.mode === 'practice' && S.round > 1) {
        const deadlockResult = this.hooks.deadlockCheck
          ? await this.hooks.deadlockCheck(S)
          : null;
        const deadlockReached = deadlockResult
          ? this.applyDeadlockRoundResult(deadlockResult)
          : this.checkDeadlock();
        this.appendDeadlockMonitor(S.round - 1, deadlockReached);
        if (deadlockReached) {
          this.sys(
            `Deadlock threshold reached at the round limit; the negotiation cannot continue to mediation.`,
            'deadlock',
            {
              deadlockStatus: {
                completedRound: S.round - 1,
                stalledRounds: S.deadlock.stalled,
                risk: S.deadlock.risk,
                threshold: config.deadlockN,
              },
            },
          );
        }
      }
      return this.end('breakdown', 'Round limit reached without agreement');
    }

    const practiceMode = config.mode === 'practice';
    if (practiceMode && S.round >= 2) {
      const deadlockResult = this.hooks.deadlockCheck
        ? await this.hooks.deadlockCheck(S)
        : null;
      const deadlockReached = deadlockResult
        ? this.applyDeadlockRoundResult(deadlockResult)
        : this.checkDeadlock();
      this.appendDeadlockMonitor(S.round - 1, deadlockReached);
      if (deadlockReached) {
        await this.resolveDeadlock();
      }
      if (S.status !== 'running') return;
    }

    S.transcript.push({
      turn: S.turnCount,
      round: S.round,
      kind: 'round',
      text: `Round ${S.round} / ${S.maxRounds}`,
      by: 'orchestrator',
      name: 'Moderator'
    });
    this.hooks.onUpdate?.();

    // Keep Simulation Mode event and deadlock ordering unchanged.
    if (!practiceMode && S.round >= 2) {
      const period = this.eventPeriod();
      if (period && (S.round - 1) % period === 0) {
        await this.drawEvent();
      }
      if (S.status !== 'running') return;

      const deadlockResult = this.hooks.deadlockCheck
        ? await this.hooks.deadlockCheck(S)
        : null;
      const deadlockReached = deadlockResult
        ? this.applyDeadlockRoundResult(deadlockResult)
        : this.checkDeadlock();
      if (deadlockReached) {
        await this.resolveDeadlock();
      }
    }
  }

  private effectiveLimit(): number {
    return this.config!.orchestrator.roles.includes('timekeeper')
      ? this.state!.maxRounds
      : Math.max(this.state!.maxRounds, 20);
  }

  private eventPeriod(): number {
    const config = this.config!;
    if (config.mode === 'practice' ||
        config.orchestrator.autonomy < 2 ||
        !config.orchestrator.roles.includes('injector') ||
        !config.eventFreq) return 0;

    const mult = ({ 1: 1.6, 2: 1, 3: 0.5 } as Record<number, number>)[config.eventFreq] ?? 1;
    return Math.max(1, Math.round(CLIMATES[this.state!.climate].period * mult));
  }

  // ---------------------------------------------------------------------------
  // Event System
  // ---------------------------------------------------------------------------

  private async drawEvent(): Promise<void> {
    const S = this.state!;
    const deck = this.scenario!.events;
    let pool = deck.filter(e => !S.usedEvents.includes(e.id));
    if (!pool.length) {
      S.usedEvents = [];
      pool = deck;
    }

    const ev = pool[Math.floor(Math.random() * pool.length)];
    S.usedEvents.push(ev.id);
    S.events.push({ id: ev.id, round: S.round });

    this.applyEventEffects(ev.fx);
    this.sys(`Event: ${ev.title}. ${ev.text}`, 'event', { event: ev });
    updateEmotions(this.state!, null, 'neutral', this.scenario!);
    await this.ask('event', ev);
  }

  private applyEventEffects(fx: Event['fx']): void {
    const S = this.state!;

    if (fx.batna) {
      for (const id in fx.batna) {
        const agent = this.agent(id);
        if (agent) agent.batnaU = clamp(agent.batnaU + fx.batna[id], 0.05, 0.7);
      }
    }

    if (fx.weight) {
      for (const id in fx.weight) {
        const agent = this.agent(id);
        if (!agent) continue;
        for (const k in fx.weight[id]) {
          agent.w[k] = (agent.w[k] || 0) + fx.weight[id][k];
        }
        this.normalizeWeights(agent);
      }
    }

    if (fx.trust) {
      for (const a in S.trust) {
        for (const b in S.trust[a]) {
          S.trust[a][b] = clamp(S.trust[a][b] + fx.trust, 0.02, 0.98);
        }
      }
    }

    if (fx.rounds) {
      S.maxRounds = Math.max(S.round + 1, S.maxRounds + fx.rounds);
    }

    if (fx.pressure) {
      S.pressureBump += fx.pressure;
      S.pressure = clamp(S.pressure + fx.pressure, 0, 1);
    }
  }

  // ---------------------------------------------------------------------------
  // Deadlock Detection & Resolution
  // ---------------------------------------------------------------------------

  private margin(): number {
    const S = this.state!;
    if (!S.table) return -0.6;
    return Math.min(...S.agents
      .filter(a => a.id !== S.table!.by)
      .map(a => utility(a, S.table!.x, this.scenario!) - target(a, S))
    );
  }

  private checkDeadlock(): boolean {
    const S = this.state!;
    const D = S.deadlock;
    if (!S.table) return false;
    const m = this.margin();

    const offs = S.offers;
    const rep = offs.length >= 3 &&
      JSON.stringify(offs[offs.length - 1].x) === JSON.stringify(offs[offs.length - 3].x);
    const offerKey = S.table ? JSON.stringify(S.table.x) : null;
    const offerChanged = offerKey !== D.lastOfferKey;
    const accepted = [...S.accepts].sort();
    const acceptanceAdvanced = accepted.some((id) => !D.lastAccepts?.includes(id));
    const currentQuality = this.offerQuality(S.table);
    const hadProgressBaseline = D.lastProgressScore != null;
    if (!hadProgressBaseline && currentQuality != null) {
      D.lastProgressScore = currentQuality;
    }
    const meaningfulOfferProgress =
      hadProgressBaseline &&
      offerChanged &&
      !rep &&
      currentQuality != null &&
      D.lastProgressScore != null &&
      currentQuality - D.lastProgressScore >= 0.02;
    const madeProgress =
      (!hadProgressBaseline && currentQuality != null) ||
      meaningfulOfferProgress ||
      acceptanceAdvanced;
    D.lastRoundMadeProgress = madeProgress;
    D.lastOfferKey = offerKey;
    D.lastAccepts = accepted;
    D.stalled = madeProgress ? 0 : D.stalled + 1;
    if (madeProgress && currentQuality != null) {
      D.lastProgressScore = currentQuality;
    }

    const prog = progress(S);
    D.risk = clamp(
      0.08 + D.stalled * 0.18 + Math.max(0, -m) * (0.15 + 0.45 * prog) + prog * 0.12 + (rep ? 0.1 : 0),
      0.03, 0.97
    );
    D.riskHist.push(r2(D.risk));

    return D.stalled >= this.config!.deadlockN;
  }

  private applyDeadlockRoundResult(
    result: {
      stalledRounds: number;
      risk: number;
      progressScore: number | null;
      meaningfulProgress?: boolean;
      detected: boolean;
    },
  ): boolean {
    const deadlock = this.state!.deadlock;
    deadlock.stalled = result.stalledRounds;
    deadlock.risk = result.risk;
    deadlock.lastRoundMadeProgress = result.meaningfulProgress
      ?? result.stalledRounds === 0;
    deadlock.lastProgressScore = result.progressScore;
    deadlock.lastOfferKey = this.state!.table
      ? JSON.stringify(this.state!.table.x)
      : null;
    deadlock.lastAccepts = [...this.state!.accepts].sort();
    deadlock.riskHist.push(r2(result.risk));
    return result.detected;
  }

  private appendDeadlockMonitor(completedRound: number, detected: boolean): void {
    const S = this.state!;
    const threshold = this.config!.deadlockN;
    this.sys(
      `Round ${completedRound}: ${S.deadlock.stalled}/${threshold} stalled rounds — ` +
        `${S.deadlock.lastRoundMadeProgress ? 'meaningful progress occurred' : 'no meaningful progress (round stalled)'}` +
        `${detected ? ' — deadlock detected' : ''}.`,
      'system',
      {
        deadlockStatus: {
          completedRound,
          stalledRounds: S.deadlock.stalled,
          risk: S.deadlock.risk,
          threshold,
          meaningfulProgress: S.deadlock.lastRoundMadeProgress,
          detected,
        },
      },
    );
    this.hooks.onUpdate?.();
  }

  private offerQuality(offer: Offer | null): number | null {
    if (!offer) return null;
    const qualities = this.state!.agents.map((agent) =>
      utility(agent, offer.x, this.scenario!),
    );
    return qualities.length ? Math.min(...qualities) : null;
  }

  private async resolveDeadlock(): Promise<void> {
    const S = this.state!;
    const D = S.deadlock;
    const config = this.config!;
    const auto = config.orchestrator.autonomy;
    const detection: DeadlockDetection = {
      round: S.round,
      stalledRounds: D.stalled,
      threshold: config.deadlockN,
      risk: D.risk,
      resolution: 'pending',
    };
    (D.detections ??= []).push(detection);
    this.sys(
      `Deadlock detected after ${D.stalled} consecutive stalled rounds (threshold ${config.deadlockN}).`,
      'deadlock',
      {
        deadlockStatus: {
          stalledRounds: D.stalled,
          risk: D.risk,
          threshold: config.deadlockN,
        },
      },
    );
    this.hooks.onUpdate?.();

    if (auto === 0) {
      D.stalled = 0;
      this.declareDeadlock(
        detection,
        'Deadlock threshold reached with the orchestrator in silent-clock mode',
      );
      return;
    }

    // Ladder 1: Mediator
    if (auto >= 2 && D.ladder === 0) {
      D.ladder = 1;
      D.stalled = 0;
      if (!config.orchestrator.roles.includes('mediator')) {
        this.declareDeadlock(detection, 'Deadlock reached; the mediator role is not enabled');
        return;
      }
      let mediation: MediationRecord | null;
      try {
        mediation = await this.mediate();
      } catch (error) {
        const detail = error instanceof Error ? error.message : 'Unknown mediation service error';
        this.declareDeadlock(detection, `Mediation failed: ${detail}`);
        return;
      }
      if (!mediation) {
        this.declareDeadlock(
          detection,
          'Deadlock reached; the mediator could not form a feasible proposal',
        );
      } else {
        detection.resolution = 'mediated';
        detection.mediationId = mediation.id;
      }
      return;
    }

    // Ladder 2: Event injection
    if (config.mode !== 'practice' &&
        auto >= 2 &&
        D.ladder <= 1 &&
        config.orchestrator.roles.includes('injector')) {
      D.ladder = 2;
      D.stalled = 0;
      detection.resolution = 'event';
      await this.drawEvent();
      return;
    }

    // Higher ladders: ask or auto-decide
    const L = Math.max(3, D.ladder);
    D.ladder = L + 1;

    const choice = auto === 3
      ? (!D.extended ? 'extend' : (L >= 4 ? 'end' : 'mediate'))
      : await this.ask('deadlock', {
          reason: 'stall',
          canExtend: !D.extended,
          stalled: D.stalled,
          risk: D.risk,
          round: S.round,
          maxRounds: this.effectiveLimit(),
          deadlockN: config.deadlockN,
        });

    D.stalled = 0;

    if (choice === 'mediate') {
      let mediation: MediationRecord | null;
      try {
        mediation = await this.mediate();
      } catch (error) {
        const detail = error instanceof Error ? error.message : 'Unknown mediation service error';
        this.declareDeadlock(detection, `Mediation failed: ${detail}`);
        return;
      }
      if (!mediation) {
        this.declareDeadlock(
          detection,
          'Deadlock reached; the mediator could not form a feasible proposal',
        );
      } else {
        detection.resolution = 'mediated';
        detection.mediationId = mediation.id;
      }
    } else if (choice === 'extend') {
      detection.resolution = 'extended';
      S.maxRounds += 2;
      D.extended = true;
      this.sys('Orchestrator: talks extended by 2 rounds (one time).');
    } else {
      this.declareDeadlock(detection, 'Breakdown declared after a stalled negotiation');
    }
  }

  private declareDeadlock(detection: DeadlockDetection, reason: string): void {
    detection.resolution = 'breakdown';
    this.state!.backendOutcome = 'breakdown';
    this.end('breakdown', `Breakdown after deadlock detection: ${reason}`);
  }

  private async mediate(): Promise<MediationRecord | null> {
    const S = this.state!;
    if (!S.offers.some((offer) => S.agents.some((party) => party.id === offer.by))) {
      this.sys('Mediator intervention: no participant offers are available to analyze.', 'mediator');
      this.hooks.onUpdate?.();
      return null;
    }

    if (this.hooks.mediatorTurn) {
      const mediation = await this.hooks.mediatorTurn(S);
      const x = clone(mediation.terms);

      for (const previous of S.mediations ?? []) {
        if (previous.status === 'proposed') {
          previous.status = 'unresolved';
          this.updateMediationTranscript(previous);
        }
      }

      const record: MediationRecord = {
        id: (S.mediations?.length ?? 0) + 1,
        round: S.round,
        terms: clone(x),
        analysis: mediation.analysis,
        reasoning: mediation.reasoning,
        status: 'proposed',
        acceptedBy: [],
        rejectedBy: [],
      };
      (S.mediations ??= []).push(record);
      this.sys(mediation.analysis, 'mediator_analysis', {
        mediationId: record.id,
        deadlockStatus: {
          stalledRounds: S.deadlock.stalled,
          risk: S.deadlock.risk,
          threshold: this.config!.deadlockN,
        },
      });

      S.table = { x, by: 'orchestrator', round: S.round, turn: S.turnCount };
      S.accepts = [];
      S.offers.push({ by: 'orchestrator', x: clone(x), round: S.round, turn: S.turnCount });
      S.deadlock.lastOfferKey = JSON.stringify(x);
      S.deadlock.lastProgressScore = this.offerQuality(S.table);
      S.deadlock.lastAccepts = [];
      this.sys(
        `Mediator recommendation: ${this.formatTerms(x)}.`,
        'mediator_recommendation',
        {
          x: clone(x),
          mediationId: record.id,
          mediationStatus: record.status,
          rationale: mediation.reasoning,
          deadlockStatus: {
            stalledRounds: S.deadlock.stalled,
            risk: S.deadlock.risk,
            threshold: this.config!.deadlockN,
          },
        },
      );
      this.recordUtility();
      this.hooks.onUpdate?.();
      return record;
    }

    return this.mediateLocally();
  }

  private mediateLocally(): MediationRecord | null {
    const S = this.state!;
    const partyIds = new Set(S.agents.map(agent => agent.id));
    const history = S.offers.filter(offer => partyIds.has(offer.by));

    if (!history.length) {
      this.sys('Mediator intervention: no offers are available to form a compromise.', 'mediator');
      this.hooks.onUpdate?.();
      return null;
    }

    const scenario = this.scenario!;
    const latestByParty = new Map(
      S.agents.map(agent => [
        agent.id,
        history.filter(offer => offer.by === agent.id).slice(-1)[0],
      ]),
    );
    const conversationalBounds = new Map<string, {
      direction: 'floor' | 'ceiling';
      value: number;
      count: number;
    }>();
    for (const entry of S.transcript.filter(item => item.human && item.kind === 'message')) {
      const text = entry.text.toLowerCase();
      const human = S.agents.find(agent => agent.id === entry.by);
      if (!human) continue;

      const issueMentions = scenario.issues.flatMap(issue => {
        const terms = [issue.id, issue.label, ...(issue.aliases ?? [])]
          .filter(term => term.length >= 4 || term.includes('₹'));
        if (issue.id === 'price' && scenario.id === 'vendor' &&
            /\b(?:budget|afford|expensive|cost)\b/.test(text)) {
          terms.push('budget', 'afford', 'expensive', 'cost');
        }
        return terms.flatMap(term => {
          const index = text.indexOf(term.toLowerCase());
          return index < 0 ? [] : [{ issue, index }];
        });
      });
      const numberMatches = [...text.matchAll(/(\d[\d,]*(?:\.\d+)?)(?:\s*(lakhs?|lacs?|l))?/gi)];
      const hasLakhUnit = /\b(?:lakhs?|lacs?)\b/i.test(text);

      for (const match of numberMatches) {
        const valueIndex = match.index ?? 0;
        const nearestMention = issueMentions
          .map(mention => ({ ...mention, distance: Math.abs(mention.index - valueIndex) }))
          .filter(mention => mention.distance <= 48)
          .sort((a, b) => a.distance - b.distance)[0];
        if (!nearestMention) continue;

        const issue = nearestMention.issue;
        const preference = human.prefs[issue.id];
        if (!preference || preference.ideal === preference.reserve) continue;
        const direction = preference.ideal > preference.reserve ? 'floor' : 'ceiling';
        let value = Number(match[1].replace(/,/g, ''));
        if (issue.kind === 'inr' && (match[2] || hasLakhUnit)) value *= 100000;
        if (value < issue.min || value > issue.max) continue;

        const previous = conversationalBounds.get(issue.id);
        const strictest = previous
          ? direction === 'floor'
            ? Math.max(previous.value, value)
            : Math.min(previous.value, value)
          : value;
        conversationalBounds.set(issue.id, {
          direction,
          value: strictest,
          count: (previous?.count ?? 0) + 1,
        });
      }
    }

    const candidateValues = new Map<string, number[]>();
    for (const issue of scenario.issues) {
      const values = new Set<number>();
      const addCandidate = (value: number | undefined) => {
        if (value == null || !Number.isFinite(value)) return;
        values.add(snap(issue, value));
      };

      addCandidate(issue.min);
      addCandidate(issue.max);
      if (S.table) addCandidate(S.table.x[issue.id]);
      addCandidate(conversationalBounds.get(issue.id)?.value);
      for (const offer of history) addCandidate(offer.x[issue.id]);
      for (const agent of S.agents) {
        const preference = agent.prefs[issue.id];
        if (!preference) continue;
        addCandidate(preference.ideal);
        addCandidate(preference.reserve);
        addCandidate(
          preference.reserve + (preference.ideal - preference.reserve) * target(agent, S),
        );
      }
      candidateValues.set(issue.id, [...values]);
    }

    const x: Record<string, number> = {};
    for (const issue of scenario.issues) {
      if (issue.derived) continue;
      const partyValues = S.agents.map(agent => {
        const offer = latestByParty.get(agent.id);
        const preference = agent.prefs[issue.id];
        return offer?.x[issue.id] ??
          (preference ? (preference.ideal + preference.reserve) / 2 : (issue.min + issue.max) / 2);
      });
      x[issue.id] = partyValues.reduce((sum, value) => sum + value, 0) / partyValues.length;
    }

    if (!applyConstraint(x, scenario)) {
      this.sys('Mediator intervention: the available offers do not produce a feasible compromise.', 'mediator');
      this.hooks.onUpdate?.();
      return null;
    }

    const score = (terms: Record<string, number>): number => {
      const candidate = clone(terms);
      if (!applyConstraint(candidate, scenario)) return Number.NEGATIVE_INFINITY;

      const surpluses = S.agents.map(agent =>
        utility(agent, candidate, scenario) - agent.batnaU,
      );
      const leastSurplus = Math.min(...surpluses);
      const averageSurplus = surpluses.reduce((sum, value) => sum + value, 0) / surpluses.length;
      const reserveViolations = S.agents.reduce((total, agent) =>
        total + scenario.issues.reduce((issueTotal, issue) => {
          const preference = agent.prefs[issue.id];
          if (!preference || issue.derived) return issueTotal;
          const lower = Math.min(preference.ideal, preference.reserve);
          const upper = Math.max(preference.ideal, preference.reserve);
          const outside = Math.max(lower - candidate[issue.id], 0) +
            Math.max(candidate[issue.id] - upper, 0);
          return issueTotal + (outside / rangeOf(issue)) * (agent.w[issue.id] || 0);
        }, 0),
      0);
      const historyDistance = S.agents.reduce((total, agent) => {
        const offer = latestByParty.get(agent.id);
        if (!offer) return total;
        return total + scenario.issues.reduce((distance, issue) =>
          distance + Math.abs(candidate[issue.id] - offer.x[issue.id]) / rangeOf(issue),
        0);
      }, 0) / Math.max(1, S.agents.length * scenario.issues.length);
      const conversationalViolation = scenario.issues.reduce((total, issue) => {
        const bound = conversationalBounds.get(issue.id);
        if (!bound) return total;
        const violation = bound.direction === 'floor'
          ? Math.max(bound.value - candidate[issue.id], 0)
          : Math.max(candidate[issue.id] - bound.value, 0);
        return total +
          (violation / rangeOf(issue)) * Math.min(2, bound.count);
      }, 0);

      return leastSurplus * 3 + averageSurplus -
        reserveViolations * 0.25 - historyDistance * 0.05 -
        conversationalViolation * 1.5;
    };

    for (let pass = 0; pass < 3; pass++) {
      for (const issue of scenario.issues) {
        if (issue.derived) continue;
        let bestTerms = clone(x);
        let bestScore = score(bestTerms);
        for (const value of candidateValues.get(issue.id) ?? []) {
          const candidate = { ...x, [issue.id]: value };
          const candidateScore = score(candidate);
          if (candidateScore > bestScore) {
            bestTerms = candidate;
            bestScore = candidateScore;
          }
        }
        Object.assign(x, bestTerms);
        if (!applyConstraint(x, scenario)) {
          this.sys('Mediator intervention: the available offers do not produce a feasible compromise.', 'mediator');
          this.hooks.onUpdate?.();
          return null;
        }
      }
    }

    S.table = { x, by: 'orchestrator', round: S.round, turn: S.turnCount };
    S.accepts = [];
    S.offers.push({ by: 'orchestrator', x: clone(x), round: S.round, turn: S.turnCount });
    const record: MediationRecord = {
      id: (S.mediations?.length ?? 0) + 1,
      round: S.round,
      terms: clone(x),
      analysis: 'A locally generated compromise based on participant preferences and offers.',
      reasoning: 'The available offers and reservation constraints informed these terms.',
      status: 'proposed',
      acceptedBy: [],
      rejectedBy: [],
    };
    for (const previous of S.mediations ?? []) {
      if (previous.status === 'proposed') {
        previous.status = 'unresolved';
        this.updateMediationTranscript(previous);
      }
    }
    (S.mediations ??= []).push(record);
    this.sys(
      `Mediator: balancing each party's priorities and reservation constraints against the current terms and offer history, I propose ${this.formatTerms(x)}.`,
      'mediator',
      {
        x: clone(x),
        mediationId: record.id,
        mediationStatus: record.status,
        deadlockStatus: {
          stalledRounds: S.deadlock.stalled,
          risk: S.deadlock.risk,
          threshold: this.config!.deadlockN,
        },
      },
    );
    this.recordUtility();
    this.hooks.onUpdate?.();
    return record;
  }

  private currentMediation(): MediationRecord | null {
    const S = this.state!;
    const record = S.mediations?.[S.mediations.length - 1];
    if (
      !record ||
      !['proposed', 'rejected'].includes(record.status) ||
      S.table?.by !== 'orchestrator' ||
      !Object.keys(record.terms).every((issue) => record.terms[issue] === S.table!.x[issue])
    ) {
      return null;
    }
    return record;
  }

  private mediatorOfferIsCurrent(): boolean {
    const S = this.state!;
    const record = S.mediations?.[S.mediations.length - 1];
    return Boolean(
      record &&
      S.table?.by === 'orchestrator' &&
      Object.keys(record.terms).every((issue) => record.terms[issue] === S.table!.x[issue]),
    );
  }

  private updateMediationTranscript(record: MediationRecord): void {
    const proposal = this.state!.transcript.find(
      (entry) =>
        (entry.kind === 'mediator' || entry.kind === 'mediator_recommendation') &&
        entry.mediationId === record.id,
    );
    if (proposal) proposal.mediationStatus = record.status;
  }

  private recordMediationResponse(
    agentId: string,
    decision: 'accept' | 'counter' | 'reject' | 'walk' | 'message' | 'open',
  ): void {
    const S = this.state!;
    const record = this.currentMediation();
    if (!record) return;

    if (decision === 'accept') {
      record.rejectedBy = record.rejectedBy.filter((id) => id !== agentId);
      if (!record.acceptedBy.includes(agentId)) record.acceptedBy.push(agentId);
      record.status = record.acceptedBy.length === S.agents.length
        ? 'accepted'
        : record.rejectedBy.length
          ? 'rejected'
          : 'proposed';
    } else if (decision === 'counter') {
      S.accepts = [];
      record.acceptedBy = [];
      record.status = record.rejectedBy.length ? 'rejected' : 'unresolved';
    } else if (decision === 'reject' || decision === 'walk') {
      S.accepts = [];
      record.acceptedBy = [];
      if (!record.rejectedBy.includes(agentId)) record.rejectedBy.push(agentId);
      record.status = 'rejected';
    }
    this.updateMediationTranscript(record);
  }

  // ---------------------------------------------------------------------------
  // AI Agent Action
  // ---------------------------------------------------------------------------

  private async aiAct(agent: Agent): Promise<void> {
    const S = this.state!;
    const P = PERSONALITIES[agent.personality];
    const table = S.table;
    const T = target(agent, S);
    const u = table ? utility(agent, table.x, this.scenario!) : 0;
    const backendTurn = this.hooks.agentTurn
      ? await this.hooks.agentTurn(agent, S)
      : null;

    if (this.state !== S || S.status !== 'running') return;

    let decision: 'accept' | 'reject' | 'counter' | 'open' | 'message';
    let x: Record<string, number> | null = null;

    if (backendTurn) {
      if (backendTurn.decision === 'walk') {
        this.recordMediationResponse(agent.id, 'walk');
        const feel = emotionLabel(S.emo[agent.id] || { v: 0, a: 0 });
        const lastSpk = table && table.by !== agent.id ? table.by : null;
        const trustIn = lastSpk && S.trust[agent.id]?.[lastSpk] != null
          ? r2(S.trust[agent.id][lastSpk])
          : null;
        const entry: TranscriptEntry = {
          turn: S.turnCount + 1,
          round: S.round,
          by: agent.id,
          name: agent.name,
          kind: 'walk',
          decision: 'walk',
          text: backendTurn.message || `${agent.name} walked away from this negotiation.`,
          tone: 'firm',
          rationale: backendTurn.reasoning,
          thought: {
            u: r2(u),
            T: r2(T),
            batna: r2(agent.batnaU),
            hidden: (this.scenario!.issues.find(i => i.id === agent.hidden) || {}).label || agent.hidden,
            feel,
            trustIn,
            lastSpk: lastSpk ? this.nameOf(lastSpk) : null,
            plan: backendTurn.reasoning,
          },
          uSelf: r2(u),
        };
        S.transcript.push(entry);
        S.turnCount++;
        this.snapshot();
        this.end('breakdown', `${agent.name} walked away`);
        return;
      }
      decision = backendTurn.decision;
      x = backendTurn.offer ? clone(backendTurn.offer) : null;
    } else {
      const lateDealThreshold = S.round >= S.maxRounds - 1 && S.agents.length >= 3
        ? Math.max(agent.batnaU, T - 0.04)
        : T;
      if (table && table.by !== agent.id && (u >= lateDealThreshold || u >= P.acceptBar)) {
        decision = 'accept';
      } else if (!table) {
        decision = 'open';
        x = generateOffer(agent, Math.max(T, P.open - 0.02), S, this.scenario!);
      } else {
        decision = 'counter';
        x = generateOffer(agent, T, S, this.scenario!);
      }
    }

    const prevOwn = S.offers.filter(f => f.by === agent.id).slice(-1)[0];
    const lastSpk = table && table.by !== agent.id ? table.by : null;

    const tone = (decision === 'accept' ? 'warm'
      : ({ aggressive: 'firm', collaborative: 'warm', risk_averse: 'wary' }[agent.personality] || 'firm')) as import('./types').ToneLabel;

    const ph = backendTurn
      ? {
        text: backendTurn.message,
        rationale: backendTurn.reasoning,
        plan: backendTurn.reasoning,
      }
      : phrase(agent, decision, x, table?.x || null, prevOwn?.x || null, this.scenario!);

    const feel = emotionLabel(S.emo[agent.id] || { v: 0, a: 0 });
    const trustIn = lastSpk && S.trust[agent.id]?.[lastSpk] != null
      ? r2(S.trust[agent.id][lastSpk])
      : null;

    const thought: AgentThought = {
      u: r2(u),
      T: r2(T),
      batna: r2(agent.batnaU),
      hidden: (this.scenario!.issues.find(i => i.id === agent.hidden) || {}).label || agent.hidden,
      feel,
      trustIn,
      lastSpk: lastSpk ? this.nameOf(lastSpk) : null,
      plan: ph.plan
    };

    let text = ph.text;

    if (this.hooks.rephrase && !backendTurn) {
      try {
        const rephrased = await this.hooks.rephrase(agent, {
          decision,
          terms: x ? this.formatTerms(x) : this.formatTerms(table!.x),
          draft: text,
          tone
        });
        if (rephrased) text = rephrased;
      } catch {
        // Ignore rephrase errors
      }
    }

    if (this.state !== S || S.status !== 'running') return;

    const entry: TranscriptEntry = {
      turn: S.turnCount + 1,
      round: S.round,
      by: agent.id,
      name: agent.name,
      kind: decision === 'accept'
        ? 'accept'
        : decision === 'reject'
          ? this.mediatorOfferIsCurrent() ? 'message' : 'breakdown'
          : decision === 'message'
            ? 'message'
            : 'offer',
      decision,
      text,
      tone,
      x: x ? clone(x) : undefined,
      rationale: ph.rationale,
      thought,
      uSelf: r2(x ? utility(agent, x, this.scenario!) : u)
    };

    this.commit(agent, decision, x, entry, tone);
  }

  private commit(
    agent: Agent,
    decision: 'accept' | 'reject' | 'counter' | 'open' | 'message' | 'walk',
    x: Record<string, number> | null,
    entry: TranscriptEntry,
    tone: 'warm' | 'firm' | 'wary' | 'pushy' | 'neutral'
  ): void {
    const S = this.state!;
    const mediatorOfferIsCurrent = this.mediatorOfferIsCurrent();
    this.recordMediationResponse(agent.id, decision);
    const prevByA = S.offers.filter(f => f.by === agent.id).slice(-1)[0];

    if (decision === 'accept') {
      if (!S.accepts.includes(agent.id)) S.accepts.push(agent.id);
      const by = S.table!.by;
      if (S.trust[by]?.[agent.id] != null) {
        S.trust[by][agent.id] = clamp(S.trust[by][agent.id] + 0.06, 0.02, 0.98);
      }
      if (S.trust[agent.id]?.[by] != null) {
        S.trust[agent.id][by] = clamp(S.trust[agent.id][by] + 0.03, 0.02, 0.98);
      }
    } else if (x) {
      const isOpeningOffer = !S.table;
      S.agents.forEach(o => {
        if (o.id === agent.id) return;
        const ref = prevByA ? prevByA.x : (S.table && S.table.x);
        const d = ref ? (utility(o, x, this.scenario!) - utility(o, ref, this.scenario!)) * 1.2 : 0;
        if (S.trust[o.id]?.[agent.id] != null) {
          S.trust[o.id][agent.id] = clamp(S.trust[o.id][agent.id] + clamp(d, -0.12, 0.12), 0.02, 0.98);
        }
      });
      S.table = { x: clone(x), by: agent.id, round: S.round, turn: S.turnCount + 1 };
      S.accepts = [];
      S.offers.push({ by: agent.id, x: clone(x), round: S.round, turn: S.turnCount + 1 });
      if (isOpeningOffer) {
        S.deadlock.lastOfferKey = JSON.stringify(S.table.x);
        S.deadlock.lastProgressScore = this.offerQuality(S.table);
      }
    }

    // Tone-based trust update
    const toneDelta: Record<string, number> = { warm: 0.04, firm: 0, wary: -0.01, pushy: -0.07, neutral: 0 };
    const TD = toneDelta[tone] || 0;

    S.agents.forEach(o => {
      if (o.id !== agent.id && S.trust[o.id]?.[agent.id] != null) {
        S.trust[o.id][agent.id] = clamp(S.trust[o.id][agent.id] + TD, 0.02, 0.98);
      }
    });

    // Calculate trust delta for entry
    let delta = 0;
    S.agents.forEach(o => {
      if (o.id !== agent.id) delta += S.trust[o.id][agent.id] - S.trust[o.id][agent.id]; // This is 0, need before state
    });
    // Actually we need to track before state - let's do it properly
    // For now, entry.trustDelta will be set by caller if needed

    S.lastTone[agent.id] = tone;
    S.turnCount++;
    S.transcript.push(entry);

    updateEmotions(S, agent, tone, this.scenario!);
    this.recordUtility();

    // Check for deal
    if (S.table) {
      if (S.agents.every(party => S.accepts.includes(party.id))) {
        this.snapshot();
        this.end('deal', 'All parties accepted');
        return;
      }
    }

    this.snapshot();
    this.hooks.onTurn?.(entry);
    if (decision === 'reject' && !mediatorOfferIsCurrent) {
      this.end('breakdown', `${agent.name} rejected the offer`);
    }
  }

  // ---------------------------------------------------------------------------
  // Human Participant (Practice Mode)
  // ---------------------------------------------------------------------------

  humanAct(act: { type: 'offer' | 'accept' | 'message' | 'walk'; text?: string; x?: Record<string, number> }): { err?: string; ok?: boolean; adjusted?: boolean; tone?: { label: string; p: Record<string, number> } } {
    const S = this.state!;
    const human = this.human();
    if (!human || !S.waitingHuman || S.status !== 'running') {
      return { err: 'Not your turn yet.' };
    }

    // Import tone classifier dynamically to avoid circular dependency
    // For now, we'll use a simple classifier or accept the tone from the act
    // In practice, this would call the ToneModel

    if (act.type === 'walk') {
      S.waitingHuman = false;
      this.recordMediationResponse(human.id, 'walk');
      S.transcript.push({
        turn: S.turnCount + 1,
        round: S.round,
        by: human.id,
        name: 'You',
        kind: 'walk',
        text: act.text || 'I am walking away from this negotiation.',
        tone: 'firm'
      });
      S.turnCount++;
      this.snapshot();
      this.end('breakdown', 'You walked away');
      return {};
    }

    let decision: 'open' | 'counter' | 'accept' | 'reject' | 'message' | 'walk' = act.type as any;
    let x: Record<string, number> | null = null;

    if (act.type === 'accept') {
      if (!S.table) {
        return { err: 'There is no offer to accept.' };
      }
      if (
        act.text &&
        /[\d₹]|\b(?:rs\.?|inr|lakhs?|lacs?|price|cost|delivery|deliver|warranty|guarantee|payment|net|days?|months?|weeks?)\b/i.test(act.text)
      ) {
        return {
          err: 'This text specifies offer terms, so it cannot confirm the current offer. Clear the text to accept the current terms, or send it as chat or a structured counteroffer. No acceptance was recorded.',
        };
      }
    }

    if (act.type === 'offer' && act.x) {
      x = clone(act.x);
      const ok = applyConstraint(x, this.scenario!);

      if (this.config!.orchestrator.roles.includes('enforcer')) {
        if (!ok) return { err: 'Rule-enforcer: the split must add up to the total budget and stay within limits.' };
      }

      decision = S.table ? 'counter' : 'open';
    }

    const u = S.table ? utility(human, S.table.x, this.scenario!) : 0;
    const entry: TranscriptEntry = {
      turn: S.turnCount + 1,
      round: S.round,
      by: human.id,
      name: 'You',
      human: true,
      kind: decision === 'accept' ? 'accept' : (x ? 'offer' : 'message'),
      decision: x ? decision : (decision === 'accept' ? 'accept' : 'message'),
      text: x
        ? formatStructuredOfferMessage(this.scenario!, x, act.text)
        : act.text || (decision === 'accept' ? 'I accept these terms.' : '…'),
      tone: 'neutral', // Will be filled by caller
      toneP: {},
      x: x ? x : undefined,
      uSelf: r2(x ? utility(human, x, this.scenario!) : u)
    };

    S.waitingHuman = false;
    this.commit(human, x ? decision : (decision === 'accept' ? 'accept' : 'message'), x, entry, 'neutral');

    if (S.status === 'running') {
      this.advance();
      this.snapshot();
    }

    return { ok: true };
  }

  recordOffTopicExchange(message: string, response: string): { err?: string; ok?: boolean } {
    const S = this.state!;
    const human = this.human();
    if (!human || !S.waitingHuman || S.status !== 'running') {
      return { err: 'Not your turn yet.' };
    }

    const humanPosition = S.order.indexOf(S.agents.indexOf(human));
    const responder = Array.from({ length: S.order.length - 1 }, (_, offset) => {
      const position = (humanPosition + offset + 1) % S.order.length;
      return S.agents[S.order[position]];
    }).find((agent) => agent && !agent.human);
    if (!responder) {
      return { err: 'No AI participant is available to respond.' };
    }

    const humanEntry: TranscriptEntry = {
      turn: S.turnCount + 1,
      round: S.round,
      by: human.id,
      name: 'You',
      human: true,
      kind: 'message',
      decision: 'message',
      text: message,
      tone: 'neutral',
      x: undefined,
    };
    const responseEntry: TranscriptEntry = {
      turn: S.turnCount + 1,
      round: S.round,
      by: responder.id,
      name: responder.name,
      kind: 'message',
      decision: 'message',
      text: response,
      tone: 'neutral',
    };

    S.transcript.push(humanEntry, responseEntry);
    this.snapshot();
    this.hooks.onTurn?.(humanEntry);
    this.hooks.onTurn?.(responseEntry);
    this.hooks.onHumanTurn?.(human);
    this.hooks.onUpdate?.();
    return { ok: true };
  }

  suggestConcession(): Record<string, number> | null {
    const human = this.human();
    const S = this.state!;
    if (!human) return null;

    const own = S.offers.filter(f => f.by === human.id).slice(-1)[0];
    const cur = own ? utility(human, own.x, this.scenario!) : PERSONALITIES[human.personality].open;
    const T = Math.max(human.batnaU + 0.04, cur - 0.07);

    const saveSkill = human.skill;
    human.skill = 'expert';
    const x = generateOffer(human, T, S, this.scenario!);
    human.skill = saveSkill;
    return x;
  }

  coach(): string[] {
    const S = this.state!;
    const human = this.human();
    if (!human) return [];

    const hints: string[] = [];
    const issues = this.scenario!.issues;

    const u = S.table ? utility(human, S.table.x, this.scenario!) : null;
    if (u != null && S.table!.by !== human.id) {
      hints.push(
        u >= human.batnaU
          ? `The offer on the table is worth ${Math.round(u * 100)} to you vs your walk-away ${Math.round(human.batnaU * 100)}. You are inside your zone.`
          : `The offer on the table (${Math.round(u * 100)}) is below your walk-away (${Math.round(human.batnaU * 100)}). Counter before you consider accepting.`
      );
    }

    S.agents.filter(a => !a.human).forEach(a => {
      const m = this.buildOpponentModel(a.id, S, this.scenario!);
      if (!m || m.n < 2) return;
      const top = issues.reduce((p, q) => m.w[q.id] > m.w[p.id] ? q : p);
      const low = issues.filter(i => !i.derived).reduce((p, q) => (human.w[q.id] || 0) < (human.w[p.id] || 0) ? q : p);
      hints.push(`${a.name} barely moved on ${top.label} across ${m.n} offers, it matters to them. Trade on ${low.label} (low priority for you) instead.`);
    });

    if (S.deadlock.risk >= 0.5) {
      hints.push(`Talks are stalling (risk ${Math.round(S.deadlock.risk * 100)}%). Try a package trade across two issues, not a single-issue push.`);
    }

    const lt = S.lastTone[human.id];
    if (lt === 'pushy') {
      hints.push('Your last line read pushy, trust towards you dropped. Ask a question about their needs.');
    }

    if (!S.offers.some(f => f.by === human.id)) {
      hints.push('Anchor first: open with a package that favours your top priority, but leave room to trade.');
    }

    return hints;
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  private buildOpponentModel(opponentId: string, state: SimulationState, scenario: Scenario) {
    const offs = state.offers.filter(f => f.by === opponentId);
    if (!offs.length) return null;

    const ideal: Record<string, number> = {};
    const w: Record<string, number> = {};

    scenario.issues.forEach(issue => {
      ideal[issue.id] = offs[0].x[issue.id];
      let mov = 0;
      for (let i = 1; i < offs.length; i++) {
        mov += Math.abs(offs[i].x[issue.id] - offs[i - 1].x[issue.id]) / rangeOf(issue);
      }
      mov = offs.length > 1 ? mov / (offs.length - 1) : 0.1;
      w[issue.id] = 1 / (0.04 + mov);
    });

    const totalW = Object.values(w).reduce((a, b) => a + b, 0);
    for (const k in w) w[k] /= totalW;

    const estU = (x: Record<string, number>): number => {
      return scenario.issues.reduce((s, issue) => {
        return s + w[issue.id] * (1 - Math.abs(x[issue.id] - ideal[issue.id]) / rangeOf(issue));
      }, 0);
    };

    return { ideal, w, n: offs.length, estU };
  }

  private sys(text: string, kind: TranscriptEntry['kind'] = 'system', extra: Record<string, any> = {}): void {
    const S = this.state!;
    S.transcript.push({ turn: S.turnCount, round: S.round, by: 'orchestrator', name: 'Moderator', kind, text, ...extra });
  }

  private recordUtility(): void {
    const S = this.state!;
    if (!S.table) return;
    const u: Record<string, number> = {};
    S.agents.forEach(a => {
      const ownLast = S.offers.filter(o => o.by === a.id).slice(-1)[0]?.x ?? idealOffer(a, this.scenario!);
      const ref = S.status === 'deal' ? S.table!.x : ownLast;
      u[a.id] = r2(utility(a, ref, this.scenario!));
    });
    S.uHist.push({ turn: S.turnCount, round: S.round, u, risk: S.deadlock.risk, x: clone(S.table.x), by: S.table.by });
  }

  private snapshot(): void {
    this.snapshots[this.state!.turnCount] = clone(this.state!);
  }

  forkAt(turn: number): NegotiationEngine | null {
    const snapshot = this.snapshots[turn];
    if (!this.config || !this.scenario || !snapshot || snapshot.status !== 'running') {
      return null;
    }

    const fork = new NegotiationEngine();
    fork.config = clone(this.config);
    fork.scenario = clone(this.scenario);
    fork.state = clone(snapshot);
    fork.snapshots = this.snapshots.slice(0, turn + 1).map(clone);
    fork.hooks = this.hooks;
    fork.state.forkedFrom = turn;
    fork.sys(`Forked from turn ${turn}.`);
    fork.snapshot();
    return fork;
  }

  agent(id: string): Agent | undefined {
    return this.state?.agents.find(a => a.id === id);
  }

  human(): Agent | undefined {
    return this.state?.agents.find(a => a.human);
  }

  private nameOf(id: string): string {
    if (id === 'orchestrator') return 'Moderator';
    const a = this.agent(id);
    return a ? (a.human ? 'You' : a.name) : id;
  }

  private formatTerms(x: Record<string, number>): string {
    return this.scenario!.issues.map(is => `${is.label} ${formatValue(is, x[is.id])}`).join(', ');
  }

  private async ask(type: 'event' | 'deadlock', data: any): Promise<string> {
    const S = this.state!;
    S.blocked = true;
    const result = this.hooks.onModal ? await this.hooks.onModal(type, data) : 'extend';
    S.blocked = false;
    return result;
  }

  private end(status: SessionStatus, reason: string): void {
    const S = this.state!;
    if (S.status !== 'running') return;
    const unacceptedMediation = [...(S.mediations ?? [])]
      .reverse()
      .find((mediation) => mediation.status !== 'accepted');
    const mediationFailure = /mediat(or|ion) (failed|could not)|mediator role is not enabled/i.test(reason);
    if (status === 'breakdown' && (unacceptedMediation || mediationFailure)) {
      const detail = reason
        .replace(/^Breakdown after deadlock detection:\s*/i, '')
        .replace(/^Mediation failed:\s*/i, '')
        .replace(/[. ]+$/, '');
      const failure = `Mediation failed: ${detail}`;
      this.sys(`${failure}.`, 'system', {
        ...(unacceptedMediation ? { mediationId: unacceptedMediation.id } : {}),
      });
    }
    for (const mediation of S.mediations ?? []) {
      if (mediation.status === 'proposed' || mediation.status === 'unresolved') {
        mediation.status = status === 'breakdown' ? 'failed' : 'unresolved';
        this.updateMediationTranscript(mediation);
      }
    }
    S.status = status;
    S.endReason = reason;
    S.backendOutcome = status === 'deal' ? 'deal' : 'breakdown';
    this.sys(status === 'deal' ? `Deal reached. ${this.formatTerms(S.table!.x)}.` : `Session ended: ${reason}.`, status === 'deal' ? 'deal' : 'breakdown');
    this.snapshot();
    this.hooks.onEnd?.(status);
  }

  // ---------------------------------------------------------------------------
  // Reporting
  // ---------------------------------------------------------------------------

  report(): {
    deal: boolean;
    reason: string;
    rounds: number;
    turns: number;
    terms: Record<string, number> | null;
    per: Array<{
      id: string;
      name: string;
      human: boolean;
      color: string;
      personality: string;
      finalU: number;
      sat: number;
      batna: number;
      firstU: number | null;
      lastU: number | null;
      moved: number;
      offers: number;
      firstGiveTurn: number | null;
      aboveBatna: boolean;
      trustIn: number;
    }>;
    firstGiver: any;
    most: any;
    turning: Array<{
      turn: number;
      round: number;
      d: number;
      who: string;
      text: string;
      event?: boolean;
    }>;
    habits: Array<{ good: boolean; t: string }>;
    joint: number;
    nash: number;
    events: number;
    risk: number[];
  } {
    const S = this.state!;
    const issues = this.scenario!.issues;
    const deal = S.status === 'deal';

    const per = S.agents.map(a => {
      const offs = S.offers.filter(f => f.by === a.id);
      const firstU = offs.length ? utility(a, offs[0].x, this.scenario!) : null;
      const lastU = offs.length ? utility(a, offs[offs.length - 1].x, this.scenario!) : null;
      const finalU = S.table ? utility(a, S.table.x, this.scenario!) : 0;
      const firstGive = offs.findIndex((f, i) => i > 0 && utility(a, f.x, this.scenario!) < utility(a, offs[i - 1].x, this.scenario!) - 0.005);

      return {
        id: a.id,
        name: a.human ? 'You' : a.name,
        human: !!a.human,
        color: a.color,
        personality: a.personality,
        finalU,
        sat: Math.round((deal ? finalU : Math.min(finalU, a.batnaU)) * 100),
        batna: a.batnaU,
        firstU,
        lastU,
        moved: firstU != null ? Math.max(0, firstU - lastU!) : 0,
        offers: offs.length,
        firstGiveTurn: firstGive > 0 ? offs[firstGive].turn : null,
        aboveBatna: finalU >= a.batnaU,
        trustIn: Object.values(S.trust[a.id]).reduce((s, v) => s + v, 0) / Math.max(1, Object.keys(S.trust[a.id]).length)
      };
    });

    const givers = per.filter(p => p.firstGiveTurn != null).sort((a, b) => a.firstGiveTurn! - b.firstGiveTurn!);
    const most = per.slice().sort((a, b) => b.moved - a.moved)[0];

    const turning: Array<{ turn: number; round: number; d: number; who: string; text: string; event?: boolean }> = [];
    for (let i = 1; i < S.uHist.length; i++) {
      const a = S.uHist[i - 1], b = S.uHist[i];
      const d = Object.keys(b.u).reduce((s, k) => s + (b.u[k] - a.u[k]), 0) / Object.keys(b.u).length;
      turning.push({ turn: b.turn, round: b.round, d, who: '', text: '' });
    }
    turning.sort((a, b) => Math.abs(b.d) - Math.abs(a.d));

    const topTurning = turning.slice(0, 3).map(t => {
      const e = S.transcript.find(x => x.turn === t.turn && x.by && x.by !== 'orchestrator') || S.transcript.find(x => x.turn === t.turn);
      return { ...t, who: e ? e.name : 'Moderator', text: e ? e.text : '' };
    });

    S.events.forEach(ev => {
      const e = this.scenario!.events.find(ev2 => ev2.id === ev.id);
      topTurning.push({ turn: 0, round: ev.round, who: 'Event', text: e ? e.title : ev.id, d: 0, event: true });
    });

    const habits: Array<{ good: boolean; t: string }> = [];
    const h = this.human();
    if (h) {
      const mine = S.transcript.filter(e => e.human);
      const tones: Record<string, number> = {};
      mine.forEach(e => tones[e.tone!] = (tones[e.tone!] || 0) + 1);
      const qs = mine.filter(e => /\?/.test(e.text)).length;
      const offs = S.offers.filter(f => f.by === h.id);
      const steps = offs.slice(1).map((f, i) => utility(h, offs[i].x, this.scenario!) - utility(h, f.x, this.scenario!));
      const avg = steps.length ? steps.reduce((a, b) => a + b, 0) / steps.length : 0;

      if ((tones.pushy || 0) >= 2) habits.push({ good: false, t: `You sounded pushy in ${tones.pushy} lines, each one cost trust.` });
      if ((tones.warm || 0) >= 2) habits.push({ good: true, t: `Warm framing in ${tones.warm} lines kept trust up.` });
      if (qs >= 2) habits.push({ good: true, t: `You asked ${qs} questions, good discovery of their needs.` }); else habits.push({ good: false, t: 'You asked few questions. Probing their priorities reveals trades.' });
      if (avg > 0.08) habits.push({ good: false, t: `Big concession steps (avg ${Math.round(avg * 100)} pts), you gave ground fast.` });
      else if (offs.length >= 2) habits.push({ good: true, t: `Small, steady concessions (avg ${Math.round(avg * 100)} pts) protected your value.` });
      if (offs.length && S.offers[0] && S.offers[0].by === h.id) habits.push({ good: true, t: 'You anchored first.' });
    }

    const joint = deal ? Math.round(per.reduce((s, p) => s + p.finalU, 0) / per.length * 100) : 0;
    const nash = deal ? per.reduce((s, p) => s * Math.max(0.001, p.finalU - p.batna), 1) : 0;

    return { deal, reason: S.endReason, rounds: Math.min(S.round, S.maxRounds), turns: S.turnCount, terms: S.table ? S.table.x : null, per, firstGiver: givers[0] || null, most, turning: topTurning, habits: habits.slice(0, 2), joint, nash, events: S.events.length, risk: S.deadlock.riskHist };
  }
}

// ============================================================================
// Metrics Computation (ported from prototype's renderMetrics)
// ============================================================================

export function computeConcessionLines(
  state: SimulationState,
  scenario: Scenario
): Array<{ agentId: string; values: (number | null)[] }> {
  const H = state.uHist;
  const lines: Array<{ agentId: string; values: (number | null)[] }> = [];

  for (const agent of state.agents) {
    const vals = H.map(p => {
      if (p.x) {
        return utility(agent, p.x, scenario);
      }
      return null;
    });
    lines.push({ agentId: agent.id, values: vals });
  }

  return lines;
}

export function computeStanceBars(
  state: SimulationState,
  scenario: Scenario
): Array<{ agentId: string; target: number }> {
  return state.agents.map(agent => ({
    agentId: agent.id,
    target: target(agent, state)
  }));
}

export function computeZopaOverlap(
  state: SimulationState,
  scenario: Scenario
): number {
  if (!state.table) return 0;

  const parts = state.agents.map(agent => {
    const T = target(agent, state);
    const u = utility(agent, state.table!.x, scenario);
    const denom = Math.max(0.05, T - agent.batnaU);
    return clamp((u - agent.batnaU) / denom, 0, 1);
  });

  return parts.reduce((s, v) => s + v, 0) / parts.length;
}

export function computeAgreementLikelihood(
  state: SimulationState,
  scenario: Scenario
): number {
  if (state.status === 'deal') return 1;
  if (state.status === 'breakdown') return 0;

  const m = computeMargin(state, scenario);
  const prog = progress(state);
  const al = 1 / (1 + Math.exp(-(m * 6 + 1.6 + prog * 1.6 - state.deadlock.stalled * 0.4)));
  return clamp(al, 0, 1);
}

export function computeMargin(
  state: SimulationState,
  scenario: Scenario
): number {
  if (!state.table) return -0.6;
  return Math.min(...state.agents
    .filter(a => a.id !== state.table!.by)
    .map(a => utility(a, state.table!.x, scenario) - target(a, state))
  );
}

// Helper function
function formatValue(issue: any, v: number): string {
  const kind = issue.kind;
  let formatted: string;
  switch (kind) {
    case 'inr': formatted = '₹' + Math.round(v).toLocaleString('en-IN'); break;
    case 'days': formatted = Math.round(v) + ' days'; break;
    case 'net': formatted = 'Net-' + Math.round(v); break;
    case 'months': formatted = Math.round(v) + ' mo'; break;
    case 'lpa': formatted = '₹' + (+v).toFixed(1) + ' LPA'; break;
    case 'lakh': formatted = '₹' + (+v).toFixed(2).replace(/\.00$/, '') + ' L'; break;
    case 'weeks': formatted = Math.round(v) + ' wks'; break;
    case 'dpw': formatted = Math.round(v) + ' d/wk'; break;
    case 'share': formatted = '₹' + Math.round(v) + ' L'; break;
    default: formatted = (Math.round(v * 100) / 100) + '';
  }
  return formatted + (kind === 'num' && issue.unit ? ' ' + issue.unit : '');
}