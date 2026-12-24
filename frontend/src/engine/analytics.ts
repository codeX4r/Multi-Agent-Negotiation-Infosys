import type { Scenario, SimulationState } from './types';
import { utility } from './utility';
import type { BackendAnalytics, IssueZopa, ParetoReport } from '@/features/arena/backend-simulation-api';

const API_URL =
  process.env.NEXT_PUBLIC_API_URL ||
  process.env.NEXT_PUBLIC_API_BASE_URL ||
  'http://127.0.0.1:8000';

/**
 * Compute ZOPA and Pareto efficiency analytics matching backend/app/engine/analytics.py.
 */
export function computeFrontendAnalytics(
  engineState: SimulationState,
  scenario: Scenario,
  gridPointsPerIssue = 5,
): BackendAnalytics {
  const issues: Record<string, IssueZopa> = {};
  let overlapSum = 0;
  let dealPossible = true;

  for (const issue of scenario.issues) {
    const ranges = engineState.agents.map((agent) => {
      const pref = agent.prefs[issue.id];
      if (!pref) return [issue.min, issue.max] as [number, number];
      if (pref.ideal > pref.reserve) return [pref.reserve, issue.max] as [number, number];
      if (pref.ideal < pref.reserve) return [issue.min, pref.reserve] as [number, number];
      return [pref.reserve, pref.reserve] as [number, number];
    });

    const low = Math.max(...ranges.map((r) => r[0]));
    const high = Math.min(...ranges.map((r) => r[1]));
    const span = Math.max(1e-9, issue.max - issue.min);

    if (low <= high) {
      const width = Math.round((high - low) * 10000) / 10000;
      const overlap_ratio = Math.round((width / span) * 1000) / 1000;
      issues[issue.id] = {
        issue_id: issue.id,
        has_zopa: true,
        low: Math.round(low * 10000) / 10000,
        high: Math.round(high * 10000) / 10000,
        width,
        overlap_ratio,
      };
      overlapSum += overlap_ratio;
    } else {
      dealPossible = false;
      issues[issue.id] = {
        issue_id: issue.id,
        has_zopa: false,
        low: null,
        high: null,
        width: 0,
        overlap_ratio: 0,
      };
    }
  }

  const average_overlap_ratio = scenario.issues.length
    ? Math.round((overlapSum / scenario.issues.length) * 1000) / 1000
    : 0;

  let pareto: ParetoReport | null = null;
  if (engineState.status === 'deal' && engineState.table) {
    const agreement = engineState.table.x;
    const agreementUtils = engineState.agents.map(
      (agent) => Math.round(utility(agent, agreement, scenario) * 1000) / 1000,
    );
    const agreementJoint =
      Math.round(agreementUtils.reduce((sum, u) => sum + u, 0) * 10000) / 10000;

    const grids = scenario.issues.map((issue) => {
      const totalSteps = Math.max(1, Math.round((issue.max - issue.min) / issue.step));
      if (totalSteps + 1 <= gridPointsPerIssue) {
        return Array.from(
          { length: totalSteps + 1 },
          (_, i) => Math.round((issue.min + i * issue.step) * 10000) / 10000,
        );
      }
      const stride = totalSteps / (gridPointsPerIssue - 1);
      const points = Array.from(
        new Set(
          Array.from(
            { length: gridPointsPerIssue },
            (_, i) => Math.round((issue.min + Math.round(i * stride) * issue.step) * 10000) / 10000,
          ),
        ),
      ).sort((a, b) => a - b);
      return points.map((p) => Math.min(issue.max, Math.max(issue.min, p)));
    });

    let bestJoint = agreementJoint;
    let dominatingJoint = agreementJoint;
    let isOptimal = true;
    const candidate: Record<string, number> = { ...agreement };

    const search = (idx: number) => {
      if (idx === scenario.issues.length) {
        if (scenario.constraint?.type === 'sum') {
          const ofSum = scenario.constraint.of.reduce(
            (sum, id) => sum + (candidate[id] ?? 0),
            0,
          );
          const derivedVal = candidate[scenario.constraint.derived] ?? 0;
          if (Math.abs(ofSum + derivedVal - scenario.constraint.total) > 1e-6) {
            return;
          }
        }
        const candUtils = engineState.agents.map(
          (agent) => Math.round(utility(agent, candidate, scenario) * 1000) / 1000,
        );
        const candJoint = candUtils.reduce((sum, u) => sum + u, 0);
        if (candJoint > bestJoint) {
          bestJoint = Math.round(candJoint * 10000) / 10000;
        }
        const strictlyBetterForSomeone = candUtils.some(
          (cu, i) => cu > agreementUtils[i] + 1e-6,
        );
        const worseForNoOne = candUtils.every(
          (cu, i) => cu >= agreementUtils[i] - 1e-6,
        );
        if (strictlyBetterForSomeone && worseForNoOne) {
          isOptimal = false;
          if (candJoint > dominatingJoint) {
            dominatingJoint = Math.round(candJoint * 10000) / 10000;
          }
        }
        return;
      }

      const issue = scenario.issues[idx];
      for (const val of grids[idx]) {
        candidate[issue.id] = val;
        search(idx + 1);
      }
    };

    search(0);

    const efficiencyScore =
      bestJoint > 0 ? Math.round(Math.min(1, agreementJoint / bestJoint) * 1000) / 1000 : 1;
    const valueLeft = Math.round(Math.max(0, dominatingJoint - agreementJoint) * 10000) / 10000;

    pareto = {
      is_pareto_optimal: isOptimal,
      efficiency_score: efficiencyScore,
      agreement_joint_utility: agreementJoint,
      best_feasible_joint_utility: bestJoint,
      value_left_on_table: valueLeft,
      party_utilities: Object.fromEntries(
        engineState.agents.map((agent, idx) => [agent.id, agreementUtils[idx]]),
      ),
    };
  }

  return {
    zopa: {
      deal_possible: dealPossible,
      average_overlap_ratio,
      issues,
    },
    pareto,
  };
}

/**
 * Best-effort save of a completed Practice session to FastAPI /api/v1/sessions.
 * Silently no-ops if MongoDB is unavailable or scenario is custom.
 */
export async function persistPracticeSession(
  engineState: SimulationState,
  scenario: Scenario,
  analytics: BackendAnalytics | null,
): Promise<void> {
  if (!['vendor', 'job', 'budget'].includes(scenario.id)) return;
  if (engineState.status !== 'deal' && engineState.status !== 'breakdown') return;

  const opener = engineState.agents[0];
  const responder = engineState.agents[1] ?? opener;
  const isDeal = engineState.status === 'deal';
  const outcome = isDeal
    ? 'deal'
    : engineState.backendOutcome ?? (/deadlock|stalled|round limit/i.test(engineState.endReason || '') ? 'deadlock' : 'breakdown');

  const satisfaction = Object.fromEntries(
    engineState.agents.map((agent) => {
      const u = engineState.table ? utility(agent, engineState.table.x, scenario) : 0;
      return [agent.name, Math.round(u * 1000) / 1000];
    }),
  );

  const payload = {
    scenario: scenario.id,
    opener_personality: opener?.personality ?? 'collaborative',
    responder_personality: responder?.personality ?? 'collaborative',
    max_rounds: engineState.maxRounds,
    outcome,
    outcome_reason: engineState.endReason || (isDeal ? 'Agreement reached' : 'No agreement reached'),
    rounds: Math.min(engineState.round, engineState.maxRounds),
    final_terms: isDeal && engineState.table ? engineState.table.x : null,
    satisfaction,
    transcript: engineState.transcript.map((entry) => ({
      round: entry.round,
      speaker: entry.name,
      speaker_id: entry.by,
      decision: entry.decision ?? 'message',
      utility: entry.uSelf ?? 0,
      message: entry.text,
      offer: entry.x ?? null,
      reasoning: entry.rationale ?? '',
    })),
    analytics: {
      ...(analytics ?? {}),
      practice_deadlock: {
        detected: (engineState.deadlock.detections?.length ?? 0) > 0,
        stalled_rounds_peak: Math.max(
          engineState.deadlock.stalled,
          ...(engineState.deadlock.detections ?? []).map((entry) => entry.stalledRounds),
        ),
        final_risk: engineState.deadlock.risk,
        risk_history: engineState.deadlock.riskHist,
        detections: engineState.deadlock.detections ?? [],
      },
      mediations: engineState.mediations ?? [],
    },
    parties: engineState.agents.map((agent) => ({
      id: agent.id,
      role: agent.name,
      personality: agent.personality,
      skill: agent.skill,
    })),
  };

  try {
    await fetch(`${API_URL}/api/v1/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    // Ignore persistence errors when MongoDB / backend is offline
  }
}
