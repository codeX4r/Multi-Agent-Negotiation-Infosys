export type BackendResultOutcome = 'deal' | 'breakdown' | 'deadlock';
export type BackendDecision = 'open' | 'counter' | 'accept' | 'reject' | 'message' | 'walk';

export function getOutcomeTitle(outcome: BackendResultOutcome): string {
  switch (outcome) {
    case 'deal':
      return 'Agreement';
    case 'breakdown':
      return 'Breakdown';
    case 'deadlock':
      return 'Breakdown';
  }
}

export function getSatisfactionTitle(outcome: BackendResultOutcome): string {
  return outcome === 'deal' ? 'Party satisfaction' : 'Closest positions';
}

export function formatOutcomeReason(
  outcome: BackendResultOutcome,
  reason: string,
): string {
  if (outcome === 'deal') {
    const round = reason.match(/at round (\d+)/i)?.[1];
    return round
      ? `All required participants accepted the same terms in round ${round}.`
      : 'All required participants accepted the same terms.';
  }

  if (outcome === 'deadlock' || /deadlock/i.test(reason)) {
    if (/mediation failed|mediator could not/i.test(reason)) {
      return 'The mediator could not resolve the deadlock; the negotiation ended in breakdown.';
    }
    const stalledRounds = reason.match(/for (\d+) consecutive rounds/i)?.[1];
    if (stalledRounds) {
      return `Deadlock was detected after ${stalledRounds} stalled rounds; the negotiation ended in breakdown without agreement.`;
    }
    if (/round limit|within \d+ rounds/i.test(reason)) {
      const rounds = reason.match(/within (\d+) rounds/i)?.[1];
      return rounds
        ? `No agreement was reached within ${rounds} rounds; the negotiation ended in breakdown.`
        : 'The round limit was reached without agreement.';
    }
    return 'Deadlock was detected and the negotiation ended in breakdown without agreement.';
  }

  if (/round limit reached without agreement/i.test(reason)) {
    return 'No agreement was reached before the round limit; the negotiation ended in breakdown.';
  }
  const roundLimit = reason.match(/(?:within|after) (\d+) rounds?/i)?.[1];
  if (roundLimit) {
    return `No agreement was reached within ${roundLimit} rounds; the negotiation ended in breakdown.`;
  }

  const rejection = reason.match(/^(.+?) rejected at round (\d+): (.+)$/i);
  if (rejection) {
    const walkAwayLimit = rejection[3].match(
      /^(.+?) terms were beyond (?:their|its) walk-away limit\.?$/i,
    );
    return walkAwayLimit
      ? `${rejection[1]} rejected the offer over ${walkAwayLimit[1]} in round ${rejection[2]}; the negotiation ended in breakdown.`
      : `${rejection[1]} rejected the offer in round ${rejection[2]}: ${rejection[3]} The negotiation ended in breakdown.`;
  }
  const walkAway = reason.match(/(?:breakdown:\s*)?(.+?) walked away\.?$/i)?.[1];
  if (walkAway) {
    return `${walkAway} walked away; the negotiation ended in breakdown.`;
  }
  return 'The parties could not agree on the terms.';
}

export function normalizeFinalOutcomeReason(outcome: string, reason: string): string {
  const normalizedReason = reason.trim();
  if (outcome === 'deal') {
    return normalizedReason ||
      'Agreement recorded after all required participants accepted the same final structured terms.';
  }
  if (outcome === 'deadlock' && /^breakdown\b/i.test(normalizedReason)) {
    return normalizedReason;
  }
  if (outcome === 'deadlock' && !/deadlock|stalled|round limit|within \d+ rounds/i.test(normalizedReason)) {
    return `Breakdown after deadlock detection: ${normalizedReason || 'no agreement was reached.'}`;
  }
  if (
    outcome === 'deadlock' &&
    /deadlock|stalled/i.test(normalizedReason) &&
    !/^breakdown after deadlock/i.test(normalizedReason)
  ) {
    return `Breakdown after deadlock detection: ${normalizedReason}`;
  }
  if (outcome === 'deadlock' && normalizedReason) {
    return `Breakdown: ${normalizedReason}`;
  }
  if (outcome === 'breakdown' && normalizedReason && !/^breakdown/i.test(normalizedReason)) {
    return `Breakdown: ${normalizedReason}`;
  }
  return normalizedReason || 'Negotiation ended in breakdown without agreement.';
}

export function formatTurnReason(
  decision: BackendDecision,
  reason: string,
): string {
  if (!reason.trim()) return '';
  if (/utility|threshold|walk-away|batna/i.test(reason)) {
    switch (decision) {
      case 'open':
        return 'I opened with the terms I wanted most.';
      case 'counter':
        return 'I suggested a change to better match my needs.';
      case 'accept':
        return 'I was comfortable with the offer.';
      case 'reject':
        return 'I could not accept the offer.';
    }
  }
  return reason;
}

export function shouldShowTurnReasoning(enabled: boolean, reason?: string): boolean {
  return enabled && Boolean(reason?.trim());
}
