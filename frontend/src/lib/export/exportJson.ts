/**
 * JSON Export - Complete negotiation data export
 */

import type { SimulationState, TranscriptEntry, Agent, Offer } from '@/engine/types';
import type { BackendAnalytics } from '@/features/arena/backend-simulation-api';
import type { ExportData, ExportOptions, ExportMetadata } from './exportTypes';
import { normalizeFinalOutcomeReason } from '@/lib/backendResultPresentation';

/**
 * Build complete export data from session state
 */
export function buildExportData(
  engineState: SimulationState,
  scenario: any,
  config: any,
  backendAnalytics: BackendAnalytics | null,
  tokenUsage: { input: number; output: number } | null
): ExportData {
  const now = new Date().toISOString();
  const mode = engineState.agents.some(a => a.human) ? 'practice' : 'simulation';
  const modeTyped: 'simulation' | 'practice' = mode;
  const isDeal = engineState.status === 'deal';

  // Build metadata
  const metadata: ExportMetadata = {
    sessionId: null, // Not available in frontend-only mode
    exportedAt: now,
    mode: modeTyped,
    durationSeconds: null, // Not tracked
    version: '1.0.0',
  };

  // Build scenario export
  const scenarioExport = {
    id: scenario.id,
    name: scenario.name,
    description: scenario.blurb,
    issues: scenario.issues.map((issue: any) => ({
      id: issue.id,
      label: issue.label,
      kind: issue.kind,
      min: issue.min,
      max: issue.max,
      step: issue.step,
      unit: issue.unit,
      derived: issue.derived,
    })),
    constraint: scenario.constraint ? {
      type: 'sum' as const,
      total: scenario.constraint.total,
      derived: scenario.constraint.derived,
      of: scenario.constraint.of,
    } : null,
    climate: engineState.climate,
    backdrop: engineState.agents[0]?.color || 'space',
  };

  // Build agents export
  const agentsExport = engineState.agents.map((agent: Agent) => {
    const agentOffers = engineState.offers.filter(o => o.by === agent.id);
    const finalOffer = engineState.table;
    const finalU = finalOffer ? calculateUtility(agent, finalOffer.x, scenario) : 0;

    // Calculate concession metrics
    const offers = agentOffers;
    let moved = 0;
    let firstGiveTurn: number | null = null;
    if (offers.length >= 2) {
      const firstU = calculateUtility(agent, offers[0].x, scenario);
      const lastU = calculateUtility(agent, offers[offers.length - 1].x, scenario);
      moved = Math.max(0, firstU - lastU);
      const firstGiveIdx = offers.findIndex((f: Offer, i: number) =>
        i > 0 && calculateUtility(agent, f.x, scenario) < calculateUtility(agent, offers[i - 1].x, scenario) - 0.005
      );
      firstGiveTurn = firstGiveIdx > 0 ? offers[firstGiveIdx].turn : null;
    }

    return {
      id: agent.id,
      name: agent.name,
      role: agent.title,
      personality: agent.personality,
      skill: agent.skill,
      color: agent.color,
      isHuman: agent.human,
      target: Object.fromEntries(
        Object.entries(agent.prefs).map(([key, pref]) => [key, pref.ideal])
      ),
      walkAway: Object.fromEntries(
        Object.entries(agent.prefs).map(([key, pref]) => [key, pref.reserve])
      ),
      weights: agent.w,
      satisfaction: isDeal ? Math.round(finalU * 100) : null,
      batna: agent.batnaU,
      offersMade: offers.length,
      concessionPoints: Math.round(moved * 100),
      firstGiverTurn: firstGiveTurn,
    };
  });

  // Build outcome export
  const outcomeExport = {
    status: isDeal ? 'deal' as const : 'breakdown' as const,
    label: isDeal ? 'Agreement' as const : 'Breakdown' as const,
    reason: normalizeFinalOutcomeReason(engineState.backendOutcome ?? engineState.status, engineState.endReason),
    roundsCompleted: Math.min(engineState.round, engineState.maxRounds),
    totalRounds: engineState.maxRounds,
    turnsCompleted: engineState.turnCount,
  };

  // Build final terms
  const finalTermsExport = engineState.table ? { ...engineState.table.x } : null;

  // Build transcript export
  const transcriptExport = engineState.transcript.map((entry: TranscriptEntry) => ({
    turn: entry.turn,
    round: entry.round,
    speaker: entry.name,
    speakerId: entry.by,
    role: entry.by === 'orchestrator' ? 'Orchestrator' : (engineState.agents.find(a => a.id === entry.by)?.title || ''),
    message: entry.text,
    kind: entry.kind,
    action: entry.decision || null,
    offer: entry.x ? { ...entry.x } : null,
    rationale: entry.rationale || null,
    utility: entry.uSelf ?? null,
    tone: entry.tone || null,
    isHuman: entry.human ?? false,
  }));

  // Build offers export
  const offersExport = engineState.offers.map((offer: Offer) => ({
    turn: offer.turn,
    round: offer.round,
    by: offer.by,
    terms: { ...offer.x },
  }));

  // Build analytics export
  let analyticsExport: ExportData['analytics'] = null;
  if (backendAnalytics) {
    analyticsExport = {
      zopa: backendAnalytics.zopa ? {
        dealPossible: backendAnalytics.zopa.deal_possible,
        averageOverlapRatio: backendAnalytics.zopa.average_overlap_ratio,
        issues: Object.fromEntries(
          Object.entries(backendAnalytics.zopa.issues).map(([key, value]) => [
            key,
            {
              hasZopa: value.has_zopa,
              low: value.low,
              high: value.high,
              width: value.width,
              overlapRatio: value.overlap_ratio,
            }
          ])
        ),
      } : null,
      pareto: backendAnalytics.pareto ? {
        isParetoOptimal: backendAnalytics.pareto.is_pareto_optimal,
        efficiencyScore: backendAnalytics.pareto.efficiency_score,
        agreementJointUtility: backendAnalytics.pareto.agreement_joint_utility,
        bestFeasibleJointUtility: backendAnalytics.pareto.best_feasible_joint_utility,
        valueLeftOnTable: backendAnalytics.pareto.value_left_on_table,
        partyUtilities: backendAnalytics.pareto.party_utilities,
      } : null,
    };
  }

  // Build token usage export
  let tokenUsageExport: ExportData['tokenUsage'] = null;
  if (tokenUsage) {
    tokenUsageExport = {
      inputTokens: tokenUsage.input,
      outputTokens: tokenUsage.output,
      totalTokens: tokenUsage.input + tokenUsage.output,
    };
  }

  return {
    metadata,
    scenario: scenarioExport,
    agents: agentsExport,
    outcome: outcomeExport,
    finalTerms: finalTermsExport,
    transcript: transcriptExport,
    deadlockEvents: (engineState.deadlock.detections ?? []).map((detection) => {
      const event = engineState.transcript.find(
        (entry) => entry.kind === 'deadlock' && entry.round === detection.round,
      );
      return {
        round: detection.round,
        message: event?.text ||
          `Talks stalled for ${detection.stalledRounds} rounds before deadlock was detected.`,
      };
    }),
    offers: offersExport,
    analytics: analyticsExport,
    tokenUsage: tokenUsageExport,
  };
}

/**
 * Generate JSON blob from export data
 */
export function generateJsonExport(data: ExportData, options: ExportOptions): Blob {
  // Create a filtered copy based on options
  const filteredData = { ...data };

  if (!options.includeTranscript) {
    filteredData.transcript = [];
  }
  if (!options.includeOffers) {
    filteredData.offers = [];
  }
  if (!options.includeAnalytics) {
    filteredData.analytics = null;
  }
  if (!options.includeTokenUsage) {
    filteredData.tokenUsage = null;
  }

  const jsonString = JSON.stringify(filteredData, null, 2);
  return new Blob([jsonString], { type: 'application/json' });
}

/**
 * Download JSON file
 */
export function downloadJsonExport(
  data: ExportData,
  options: ExportOptions,
  filename?: string
): void {
  const blob = generateJsonExport(data, options);
  const defaultFilename = `negotiation-report-${new Date().toISOString().split('T')[0]}.json`;
  downloadBlob(blob, filename || defaultFilename);
}

/**
 * Helper to trigger browser download
 */
function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Utility function for utility calculation (copied from OutcomeScreen)
 */
function calculateUtility(agent: Agent, x: Record<string, number>, scenario: any): number {
  if (!x) return 0;
  let u = 0;
  for (const issue of scenario.issues) {
    const preference = agent.prefs[issue.id];
    const weight = agent.w[issue.id] ?? preference?.w ?? 0;
    if (!preference || weight <= 0) continue;
    const range = preference.ideal - preference.reserve;
    const score = range === 0
      ? 1
      : Math.max(0, Math.min(1, (x[issue.id] - preference.reserve) / range));
    u += weight * score;
  }
  return Math.max(0, Math.min(1, u));
}