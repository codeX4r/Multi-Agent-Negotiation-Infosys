import { describe, expect, it } from 'vitest';
import { buildEngineConfig, createSimulation } from '@/engine/simulation';
import {
  applyStepResponseToState,
  createHumanBackendCursor,
  mapOfferToUIFields,
  mapStepEntriesToTranscript,
} from '@/lib/humanStepAdapter';

describe('humanStepAdapter', () => {
  it('creates valid backend cursors for all three built-in scenarios in practice mode', () => {
    const vendorCfg = buildEngineConfig({
      scenarioId: 'vendor',
      mode: 'practice',
      seats: ['buyer', 'vendor', 'finance'],
      human: 0,
      climate: 'volatile',
      eventFreq: 2,
      rounds: 8,
      deadlockN: 3,
      backdrop: 'tradefloor',
      roles: ['timekeeper', 'mediator'],
      autonomy: 2,
    });
    const vendorCursor = createHumanBackendCursor(vendorCfg);
    expect(vendorCursor?.scenario).toBe('vendor');
    expect(vendorCursor?.humanPartyId).toBe('buyer');

    const jobCfg = buildEngineConfig({
      scenarioId: 'job',
      mode: 'practice',
      seats: ['candidate', 'recruiter', 'manager'],
      human: 0,
      climate: 'stable',
      eventFreq: 2,
      rounds: 8,
      deadlockN: 3,
      backdrop: 'glassoffice',
      roles: ['timekeeper'],
      autonomy: 2,
    });
    const jobCursor = createHumanBackendCursor(jobCfg);
    expect(jobCursor?.scenario).toBe('job');
    expect(jobCursor?.humanPartyId).toBe('candidate');

    const budgetCfg = buildEngineConfig({
      scenarioId: 'budget',
      mode: 'practice',
      seats: ['eng', 'mkt', 'ops'],
      human: 0,
      climate: 'crisis',
      eventFreq: 2,
      rounds: 8,
      deadlockN: 3,
      backdrop: 'warroom',
      roles: ['timekeeper', 'enforcer'],
      autonomy: 2,
    });
    const budgetCursor = createHumanBackendCursor(budgetCfg);
    expect(budgetCursor?.scenario).toBe('budget');
    expect(budgetCursor?.humanPartyId).toBe('eng');
  });

  it('maps canonical backend offer fields back to UI issue keys', () => {
    const mapped = mapOfferToUIFields({
      price: 105000,
      delivery_days: 10,
      warranty_months: 18,
      payment_days: 30,
    });

    expect(mapped).toEqual({
      price: 105000,
      delivery: 10,
      warranty: 18,
      payment: 30,
    });
  });

  it('maps step entries and updates SimulationState cleanly', async () => {
    const cfg = buildEngineConfig({
      scenarioId: 'vendor',
      mode: 'practice',
      seats: ['buyer', 'vendor'],
      human: 0,
      climate: 'volatile',
      eventFreq: 2,
      rounds: 8,
      deadlockN: 3,
      backdrop: 'tradefloor',
      roles: ['timekeeper'],
      autonomy: 2,
    });
    const sim = createSimulation();
    await sim.init(cfg);
    const initial = sim.getState()!;

    const entries = mapStepEntriesToTranscript(
      [
        {
          round: 1,
          speaker: 'Vendor',
          speaker_id: 'vendor',
          decision: 'counter',
          utility: 0.72,
          message: 'We can offer 110k with 12-day delivery.',
          offer: { price: 110000, delivery_days: 12, warranty_months: 12, payment_days: 30 },
          reasoning: 'Initial concession.',
          deal_reached: false,
          human: false,
        },
      ],
      initial.agents,
      0,
    );

    const { nextState, tableOffer } = applyStepResponseToState(
      initial,
      {
        status: 'running',
        outcome: null,
        outcome_reason: null,
        waiting_human: true,
        round_number: 1,
        turn_index: 0,
        table_offer: { price: 110000, delivery_days: 12, warranty_months: 12, payment_days: 30 },
        last_proposer_id: 'vendor',
        approvals: ['vendor'],
        last_offers_by_party: {},
        new_entries: [],
        transcript: [],
        utilities: { buyer: 0.45, vendor: 0.72 },
        stalled_rounds: 0,
        climate_pressure: 0.35,
        analytics: null,
        parties: [],
      },
      entries,
    );

    expect(nextState.waitingHuman).toBe(true);
    expect(tableOffer?.x.price).toBe(110000);
    expect(tableOffer?.x.delivery).toBe(12);
    expect(nextState.transcript).toHaveLength(initial.transcript.length + 1);
    expect(nextState.uHist).toHaveLength(1);
  });
});
