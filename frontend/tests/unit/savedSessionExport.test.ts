import { describe, expect, it } from 'vitest';
import type { StoredNegotiationSession } from '@/features/sessions/session-api';
import {
  buildSavedSessionExportData,
  formatSavedTermLabel,
  formatSavedTermValue,
  formatSavedTermsInline,
  generateCsvExports,
  generateJsonExport,
  generatePdfExport,
  getSavedOutcomeLabel,
  normalizeSavedTerms,
} from '@/lib/export';

const SAMPLE_DEAL_SESSION: StoredNegotiationSession = {
  id: '676a75f0abcdef1234567890',
  scenario: 'vendor',
  opener_personality: 'aggressive',
  responder_personality: 'collaborative',
  max_rounds: 6,
  config: null,
  outcome: 'deal',
  outcome_reason: 'All parties accepted the offer at round 1.',
  rounds: 1,
  final_terms: {
    price: 1050000,
    delivery_days: 30,
    warranty_months: 24,
    payment_days: 30,
  },
  satisfaction: { Vendor: 0.6, Buyer: 0.2 },
  transcript: [
    {
      round: 0,
      speaker: 'Vendor',
      speaker_id: 'vendor',
      decision: 'open',
      utility: 0.85,
      message: 'Opening at ₹12,50,000.',
      offer: { price: 1250000, delivery_days: 40, warranty_months: 6, payment_days: 0 },
      reasoning: 'Strong initial anchor.',
    },
    {
      round: 1,
      speaker: 'Buyer',
      speaker_id: 'buyer',
      decision: 'accept',
      utility: 0.2,
      message: 'Accepted.',
      offer: { price: 1050000, delivery_days: 30, warranty_months: 24, payment_days: 30 },
      reasoning: 'Fits requirements.',
    },
  ],
  analytics: {
    zopa: {
      deal_possible: true,
      average_overlap_ratio: 0.5,
      issues: {
        price: { has_zopa: true, low: 980000, high: 1180000, width: 200000, overlap_ratio: 0.5 },
      },
    },
    pareto: {
      is_pareto_optimal: true,
      efficiency_score: 0.92,
      agreement_joint_utility: 0.8,
      best_feasible_joint_utility: 0.87,
      value_left_on_table: 0.07,
      party_utilities: { Vendor: 0.6, Buyer: 0.2 },
    },
  },
  parties: [
    { id: 'vendor', role: 'Vendor', personality: 'aggressive', skill: 'skilled' },
    { id: 'buyer', role: 'Buyer', personality: 'collaborative', skill: 'skilled' },
  ],
  created_at: '2026-12-24T07:49:58.000Z',
  updated_at: '2026-12-24T07:49:58.000Z',
};

describe('savedSessionExport', () => {
  it('normalizes backend snake_case term keys and formats labels/values', () => {
    expect(
      normalizeSavedTerms({ price: 1050000, delivery_days: 30, warranty_months: 24, payment_days: 30 }),
    ).toEqual({ price: 1050000, delivery: 30, warranty: 24, payment: 30 });

    expect(formatSavedTermLabel('vendor', 'delivery_days')).toBe('Delivery');
    expect(formatSavedTermValue('vendor', 'price', 1050000)).toContain('10,50,000');
    expect(formatSavedTermsInline('vendor', { delivery_days: 30 })).toBe('Delivery: 30 days');
    expect(getSavedOutcomeLabel('deadlock')).toBe('Breakdown');
  });

  it('maps saved backend session with snake_case analytics into ExportData', () => {
    const data = buildSavedSessionExportData(SAMPLE_DEAL_SESSION);
    expect(data.metadata.sessionId).toBe(SAMPLE_DEAL_SESSION.id);
    expect(data.finalTerms).toEqual({ price: 1050000, delivery: 30, warranty: 24, payment: 30 });
    expect(data.offers).toHaveLength(2);
    expect(data.agents[0].offersMade).toBe(1);
    expect(data.analytics?.zopa?.dealPossible).toBe(true);
    expect(data.analytics?.pareto?.efficiencyScore).toBe(0.92);
  });

  it('generates JSON, CSV, and PDF exports with legacy deadlocks labeled as breakdowns', async () => {
    const dealData = buildSavedSessionExportData(SAMPLE_DEAL_SESSION);
    const jsonBlob = generateJsonExport(dealData, {
      format: 'json',
      includeTranscript: true,
      includeOffers: true,
      includeAnalytics: true,
      includeTokenUsage: true,
    });
    expect(jsonBlob.size).toBeGreaterThan(0);

    const csvs = generateCsvExports(dealData);
    expect(csvs['transcript.csv']).toContain('Opening at');
    expect(csvs['offers.csv']).toContain('1050000');
    expect(csvs['agent-summary.csv']).toContain('Vendor');

    const pdfBlob = generatePdfExport(dealData, {
      format: 'pdf',
      includeTranscript: true,
      includeOffers: true,
      includeAnalytics: true,
      includeTokenUsage: true,
    });
    expect(pdfBlob.size).toBeGreaterThan(0);

    const deadlockData = buildSavedSessionExportData({
      ...SAMPLE_DEAL_SESSION,
      id: 'deadlock12345678',
      outcome: 'deadlock',
      outcome_reason: 'No meaningful progress was made for 3 consecutive rounds.',
      final_terms: null,
      analytics: null,
      transcript: [{
        round: 3,
        speaker: 'Orchestrator',
        speaker_id: 'orchestrator',
        decision: 'message',
        utility: 0,
        message: 'Deadlock detected.',
        offer: null,
        reasoning: '',
        kind: 'deadlock',
      }],
    });
    expect(deadlockData.outcome.status).toBe('breakdown');
    expect(deadlockData.outcome.label).toBe('Breakdown');
    expect(deadlockData.outcome.reason).toContain('Breakdown after deadlock detection');

    const legacyJson = JSON.parse(await generateJsonExport(deadlockData, {
      format: 'json',
      includeTranscript: true,
      includeOffers: true,
      includeAnalytics: true,
      includeTokenUsage: true,
    }).text());
    expect(legacyJson.outcome).toMatchObject({
      status: 'breakdown',
      label: 'Breakdown',
    });
    expect(generateCsvExports(deadlockData)['transcript.csv'])
      .toContain('Breakdown after deadlock detection: No meaningful progress');
    expect(
      generatePdfExport(deadlockData, {
        format: 'pdf',
        includeTranscript: true,
        includeOffers: true,
        includeAnalytics: true,
        includeTokenUsage: true,
      }).size,
    ).toBeGreaterThan(0);
  });
});
