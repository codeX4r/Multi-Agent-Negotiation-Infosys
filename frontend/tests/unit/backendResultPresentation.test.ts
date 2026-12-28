import { describe, expect, it } from 'vitest';
import {
  formatOutcomeReason,
  formatTurnReason,
  getOutcomeTitle,
  getSatisfactionTitle,
  normalizeFinalOutcomeReason,
  shouldShowTurnReasoning,
} from '@/lib/backendResultPresentation';

describe('backend result presentation', () => {
  it('uses clear titles and satisfaction labels for each outcome', () => {
    expect(getOutcomeTitle('deal')).toBe('Agreement');
    expect(getOutcomeTitle('breakdown')).toBe('Breakdown');
    expect(getOutcomeTitle('deadlock')).toBe('Breakdown');
    expect(getSatisfactionTitle('deal')).toBe('Party satisfaction');
    expect(getSatisfactionTitle('breakdown')).toBe('Closest positions');
    expect(getSatisfactionTitle('deadlock')).toBe('Closest positions');
  });

  it('formats outcome reasons without exposing backend terminology', () => {
    expect(formatOutcomeReason('deal', 'All parties accepted the offer at round 3.'))
      .toBe('All required participants accepted the same terms in round 3.');
    expect(formatOutcomeReason('breakdown', 'Vendor rejected at round 12: payment terms were beyond its walk-away limit'))
      .toBe('Vendor rejected the offer over payment in round 12; the negotiation ended in breakdown.');
    expect(formatOutcomeReason('breakdown', 'Candidate rejected at round 2: offer was unacceptable.'))
      .toBe('Candidate rejected the offer in round 2: offer was unacceptable. The negotiation ended in breakdown.');
    expect(formatOutcomeReason(
      'breakdown',
      'Finance rejected at round 12: payment timing terms were beyond their walk-away limit.',
    )).toBe('Finance rejected the offer over payment timing in round 12; the negotiation ended in breakdown.');
    expect(formatOutcomeReason('deadlock', 'No agreement was reached within 12 rounds.'))
      .toBe('No agreement was reached within 12 rounds; the negotiation ended in breakdown.');
    expect(formatOutcomeReason('breakdown', 'Round limit reached without agreement'))
      .toBe('No agreement was reached before the round limit; the negotiation ended in breakdown.');
    expect(formatOutcomeReason('breakdown', 'Breakdown: Candidate walked away'))
      .toContain('Candidate walked away');
    expect(formatOutcomeReason(
      'deadlock',
      'No meaningful progress was made for 3 consecutive rounds; the configured deadlock threshold was reached.',
    )).toBe('Deadlock was detected after 3 stalled rounds; the negotiation ended in breakdown without agreement.');
    expect(formatOutcomeReason(
      'breakdown',
      'Mediation failed after deadlock detection: No feasible proposal.',
    )).toBe('The mediator could not resolve the deadlock; the negotiation ended in breakdown.');
    expect(normalizeFinalOutcomeReason('deadlock', 'No agreement was reached within 12 rounds.'))
      .toBe('Breakdown: No agreement was reached within 12 rounds.');
    expect(normalizeFinalOutcomeReason('deadlock', 'No meaningful progress for 3 rounds.'))
      .toBe('Breakdown after deadlock detection: No meaningful progress for 3 rounds.');
  });

  it('shows natural turn explanations only when enabled', () => {
    expect(formatTurnReason('counter', 'Offer is below my utility threshold.'))
      .toBe('I suggested a change to better match my needs.');
    expect(formatTurnReason('open', 'I want to begin with a fair proposal.'))
      .toBe('I want to begin with a fair proposal.');
    expect(shouldShowTurnReasoning(false, 'I suggested a change.')).toBe(false);
    expect(shouldShowTurnReasoning(true, '  ')).toBe(false);
    expect(shouldShowTurnReasoning(true, 'I suggested a change.')).toBe(true);
  });
});
