import { describe, expect, it } from 'vitest';
import { generatePdfExport } from '@/lib/export/exportPdf';
import { DEFAULT_EXPORT_OPTIONS, type ExportData } from '@/lib/export/exportTypes';

describe('generatePdfExport', () => {
  it('generates a valid PDF blob using jspdf-autotable', () => {
    const sampleData: ExportData = {
      metadata: {
        sessionId: null,
        exportedAt: '2026-12-15T08:30:00.000Z',
        mode: 'practice',
        durationSeconds: null,
        version: '1.0.0',
      },
      scenario: {
        id: 'vendor',
        name: 'Vendor Pricing',
        description: 'Bulk hardware order negotiation.',
        issues: [
          { id: 'price', label: 'Price', kind: 'inr', min: 900000, max: 1300000, step: 10000, unit: 'INR' },
        ],
        constraint: null,
        climate: 'volatile',
        backdrop: 'tradefloor',
      },
      agents: [
        {
          id: 'buyer',
          name: 'Buyer',
          role: 'Procurement lead',
          personality: 'collaborative',
          skill: 'skilled',
          color: '#6ee7e0',
          isHuman: true,
          target: { price: 950000 },
          walkAway: { price: 1180000 },
          weights: { price: 1 },
          satisfaction: 65,
          batna: 0.3,
          offersMade: 2,
          concessionPoints: 15,
          firstGiverTurn: 3,
        },
      ],
      outcome: {
        status: 'deal',
        label: 'Agreement',
        reason: 'All parties accepted',
        roundsCompleted: 5,
        totalRounds: 12,
        turnsCompleted: 13,
      },
      finalTerms: { price: 1030000 },
      transcript: [
        {
          turn: 1,
          round: 1,
          speaker: 'Buyer',
          speakerId: 'buyer',
          role: 'Procurement lead',
          message: 'Opening at ₹9,50,000.',
          kind: 'offer',
          action: 'open',
          offer: { price: 950000 },
          rationale: null,
          utility: 1,
          tone: 'firm',
          isHuman: true,
        },
      ],
      offers: [
        { turn: 1, round: 1, by: 'buyer', terms: { price: 950000 } },
      ],
      analytics: {
        zopa: {
          dealPossible: true,
          averageOverlapRatio: 0.5,
          issues: {
            price: { hasZopa: true, low: 980000, high: 1180000, width: 200000, overlapRatio: 0.5 },
          },
        },
        pareto: {
          isParetoOptimal: true,
          efficiencyScore: 1,
          agreementJointUtility: 1.45,
          bestFeasibleJointUtility: 1.45,
          valueLeftOnTable: 0,
          partyUtilities: { buyer: 0.65 },
        },
      },
      tokenUsage: {
        inputTokens: 1200,
        outputTokens: 340,
        totalTokens: 1540,
      },
    };

    const blob = generatePdfExport(sampleData, DEFAULT_EXPORT_OPTIONS);
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.size).toBeGreaterThan(1000);
  });
});
