/**
 * Export Types - Shared types for negotiation report export
 */

import type { SimulationState, TranscriptEntry, Agent, Offer } from '@/engine/types';
import type { BackendAnalytics } from '@/features/arena/backend-simulation-api';

/** Supported export formats */
export type ExportFormat = 'pdf' | 'json' | 'csv';

/** Core export data structure containing all available negotiation data */
export interface ExportData {
  /** Session metadata */
  metadata: ExportMetadata;
  /** Scenario configuration */
  scenario: ExportScenario;
  /** Participating agents with their configurations */
  agents: ExportAgent[];
  /** Negotiation outcome */
  outcome: ExportOutcome;
  /** Final agreed terms (null if no agreement) */
  finalTerms: ExportTerms | null;
  /** Complete transcript */
  transcript: ExportTranscriptEntry[];
  /** Deadlock detections shown in the report overview */
  deadlockEvents?: Array<{ round: number; message: string }>;
  /** All offers made during negotiation */
  offers: ExportOffer[];
  /** Analytics data */
  analytics: ExportAnalytics | null;
  /** Token usage (backend only) */
  tokenUsage: ExportTokenUsage | null;
}

/** Session metadata */
export interface ExportMetadata {
  /** Unique session identifier if available */
  sessionId: string | null;
  /** Export timestamp (ISO 8601) */
  exportedAt: string;
  /** Negotiation mode */
  mode: 'simulation' | 'practice';
  /** Total duration in seconds if available */
  durationSeconds: number | null;
  /** Application version */
  version: string;
}

/** Scenario configuration for export */
export interface ExportScenario {
  id: string;
  name: string;
  description: string;
  issues: ExportIssue[];
  constraint: ExportConstraint | null;
  climate: 'stable' | 'volatile' | 'crisis';
  backdrop: string;
}

/** Issue definition for export */
export interface ExportIssue {
  id: string;
  label: string;
  kind: string;
  min: number;
  max: number;
  step: number;
  unit?: string;
  derived?: boolean;
}

/** Sum constraint for budget scenario */
export interface ExportConstraint {
  type: 'sum';
  total: number;
  derived: string;
  of: string[];
}

/** Agent configuration for export */
export interface ExportAgent {
  id: string;
  name: string;
  role: string;
  personality: 'aggressive' | 'collaborative' | 'risk_averse';
  skill: 'novice' | 'skilled' | 'expert';
  color: string;
  isHuman: boolean;
  target: Record<string, number>;
  walkAway: Record<string, number>;
  weights: Record<string, number>;
  satisfaction: number | null;
  batna: number;
  offersMade: number;
  concessionPoints: number;
  firstGiverTurn: number | null;
}

/** Negotiation outcome */
export interface ExportOutcome {
  status: 'deal' | 'breakdown';
  label: 'Agreement' | 'Breakdown';
  reason: string;
  roundsCompleted: number;
  totalRounds: number;
  turnsCompleted: number;
}

/** Final terms for export */
export interface ExportTerms {
  [issueId: string]: number;
}

/** Transcript entry for export */
export interface ExportTranscriptEntry {
  turn: number;
  round: number;
  speaker: string;
  speakerId: string;
  role: string;
  message: string;
  kind: string;
  action: 'open' | 'counter' | 'accept' | 'reject' | 'message' | 'walk' | null;
  offer: ExportTerms | null;
  rationale: string | null;
  utility: number | null;
  tone: 'warm' | 'firm' | 'wary' | 'pushy' | 'neutral' | null;
  isHuman: boolean;
}

/** Offer made during negotiation */
export interface ExportOffer {
  turn: number;
  round: number;
  by: string;
  terms: ExportTerms;
}

/** Analytics data for export */
export interface ExportAnalytics {
  zopa: ExportZopaReport | null;
  pareto: ExportParetoReport | null;
}

/** ZOPA report for export */
export interface ExportZopaReport {
  dealPossible: boolean;
  averageOverlapRatio: number;
  issues: Record<string, {
    hasZopa: boolean;
    low: number | null;
    high: number | null;
    width: number;
    overlapRatio: number;
  }>;
}

/** Pareto efficiency report for export */
export interface ExportParetoReport {
  isParetoOptimal: boolean;
  efficiencyScore: number;
  agreementJointUtility: number;
  bestFeasibleJointUtility: number;
  valueLeftOnTable: number;
  partyUtilities: Record<string, number>;
}

/** Token usage for export */
export interface ExportTokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

/** Options for export generation */
export interface ExportOptions {
  format: ExportFormat;
  includeTranscript: boolean;
  includeOffers: boolean;
  includeAnalytics: boolean;
  includeTokenUsage: boolean;
  filename?: string;
}

/** Result of export operation */
export interface ExportResult {
  success: boolean;
  blob?: Blob;
  filename?: string;
  error?: string;
}

/** Default export options */
export const DEFAULT_EXPORT_OPTIONS: ExportOptions = {
  format: 'pdf',
  includeTranscript: true,
  includeOffers: true,
  includeAnalytics: true,
  includeTokenUsage: true,
};