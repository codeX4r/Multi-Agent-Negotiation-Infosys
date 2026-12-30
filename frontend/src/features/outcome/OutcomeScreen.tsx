'use client';

import { useEffect, useRef, useState } from 'react';
import { AnalyticsSummaryCard } from '@/features/arena/AnalyticsSummaryCard';
import {
  ArrowLeft, ArrowRight, CheckCircle, XCircle,
  TrendingUp, Download, RotateCcw, BarChart2, Plus,
  FileText, FileJson, Table, ChevronDown, Loader2
} from 'lucide-react';
import { useUIStore } from '@/stores/ui-store';
import { useSessionStore } from '@/stores/session-store';
import { useConfigStore } from '@/stores/config-store';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { getScenario, PERSONALITIES, CLIMATES, BACKDROPS, AUTONOMY, SEAT_COLORS, fmtVal } from '@/engine/scenarios';
import { computeFrontendAnalytics } from '@/engine/analytics';
import type { Agent, Scenario, SimulationState } from '@/engine/types';
import {
  buildExportData,
  downloadJsonExport,
  downloadCsvExport,
  downloadPdfExport,
  type ExportOptions,
  type ExportFormat,
} from '@/lib/export';

export function OutcomeScreen() {
  const { setScreen, go } = useUIStore();
  const { engineState, transcript, backendAnalytics, tokenUsage } = useSessionStore();
  const { draft, buildEngineConfig, getResolvedScenario } = useConfigStore();

  const scenario = engineState ? getResolvedScenario(engineState.scenario) : null;
  const config = engineState ? {
    mode: engineState.agents.some(a => a.human) ? 'practice' : 'simulation',
    rounds: engineState.maxRounds,
    climate: engineState.climate,
    autonomy: 2,
    backdrop: engineState.agents[0]?.color || 'space',
  } : null;

  const prac = config?.mode === 'practice';
  const finalOutcome = engineState?.status === 'deal' ? 'Agreement' : 'Breakdown';
  const deadlockDetections = engineState?.deadlock.detections ?? [];
  const mediationRecords = engineState?.mediations ?? [];

  // Use backend analytics when available, or compute identical ZOPA & Pareto analytics locally (Practice / custom scenarios)
  const effectiveAnalytics = engineState && scenario
    ? (backendAnalytics ?? computeFrontendAnalytics(engineState, scenario))
    : null;

  // Generate report from session data
  const report = generateReport(effectiveAnalytics);

  const chartRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    if (chartRef.current) {
      drawChart(chartRef.current, 520, 220);
    }
  }, [engineState]);

  const handleNewSession = () => {
    go('mode');
  };

  const handleOpenReplay = () => {
    const session = useSessionStore.getState();
    session.setReplaySession(null);
    session.setReplayTurn(0);
    session.setReplayPlaying(false);
    session.setForkedFrom(null);
    useUIStore.getState().setScreen('replay');
  };

  // Export state
  const [exportOpen, setExportOpen] = useState(false);
  const [exportLoading, setExportLoading] = useState<ExportFormat | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const handleExport = (format: ExportFormat) => {
    setExportOpen(false);
    setExportLoading(format);
    setExportError(null);

    if (!engineState || !scenario || !config) {
      setExportError('No negotiation data available for export');
      setExportLoading(null);
      return;
    }

    try {
      // Build export data
      const exportData = buildExportData(
        engineState,
        scenario,
        config,
        effectiveAnalytics,
        tokenUsage
      );

      const options: ExportOptions = {
        format,
        includeTranscript: true,
        includeOffers: true,
        includeAnalytics: true,
        includeTokenUsage: true,
      };

      switch (format) {
        case 'pdf':
          downloadPdfExport(exportData, options);
          break;
        case 'json':
          downloadJsonExport(exportData, options);
          break;
        case 'csv':
          downloadCsvExport(exportData);
          break;
      }
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Export failed');
    } finally {
      setExportLoading(null);
    }
  };

  if (!engineState || !scenario || !report) {
    return (
      <section id="outcome" className="screen active">
        <div className="eyebrow">Loading outcome...</div>
      </section>
    );
  }

  return (
    <section id="outcome" className="screen active">
      <div id="outcomebody">
        <div className={`banner ${report.deal ? 'ok' : 'bad'} ${exportOpen ? 'dropdown-open' : ''}`}>
          <div>
            <div className="eyebrow" style={{ color: report.deal ? 'var(--color-green)' : 'var(--color-red)' }}>
              Session completed, {scenario.name}
            </div>
            <div className="big">
              {report.deal ? `Agreement reached in ${report.rounds} rounds` : finalOutcome}
            </div>
            <div className="mini" style={{ fontSize: 13 }}>
              {report.reason}{engineState.forkedFrom != null ? ', forked timeline from turn ' + engineState.forkedFrom : ''}
            </div>
          </div>
          <div className="row">
            <Button className="primary" onClick={handleOpenReplay}>
              <RotateCcw size={16} /> Open Replay Lab
            </Button>

            {/* Export Dropdown */}
            <div className="dropdown">
              <Button
                onClick={() => setExportOpen(!exportOpen)}
                disabled={exportLoading !== null}
              >
                <Download size={16} />
                {exportLoading ? (
                  <Loader2 size={16} className="spin" />
                ) : (
                  <>
                    Export
                    <ChevronDown size={12} style={{ marginLeft: 4 }} />
                  </>
                )}
              </Button>

              {exportOpen && (
                <div className="dropdown-menu" role="menu">
                  <div className="dropdown-header">
                    <FileText size={14} /> Export Report
                  </div>
                  <button
                    className="dropdown-item"
                    role="menuitem"
                    onClick={() => handleExport('pdf')}
                    disabled={exportLoading !== null}
                  >
                    <FileText size={14} />
                    <span>Download PDF Report</span>
                    <span className="dropdown-desc">Professional formatted report</span>
                  </button>
                  <button
                    className="dropdown-item"
                    role="menuitem"
                    onClick={() => handleExport('json')}
                    disabled={exportLoading !== null}
                  >
                    <FileJson size={14} />
                    <span>Download JSON Data</span>
                    <span className="dropdown-desc">Complete structured data</span>
                  </button>
                  <button
                    className="dropdown-item"
                    role="menuitem"
                    onClick={() => handleExport('csv')}
                    disabled={exportLoading !== null}
                  >
                    <Table size={14} />
                    <span>Download CSV Transcript</span>
                    <span className="dropdown-desc">Spreadsheet-compatible</span>
                  </button>
                  {exportError && (
                    <div className="dropdown-error" role="alert">
                      {exportError}
                    </div>
                  )}
                </div>
              )}
            </div>

            <Button className="ghost" onClick={handleNewSession}>
              <Plus size={16} /> New session
            </Button>
          </div>
        </div>

        <div className="grid g5" style={{ marginTop: 14 }}>
          <Card>
            <span className={`pill ${report.deal ? 'live' : 'bad'}`}>FINAL OUTCOME</span>
            <div className="kpi">{finalOutcome}</div>
            <p className="mini">{report.turns} turns, {report.events} events</p>
          </Card>
          <Card>
            <span className="pill">JOINT SCORE</span>
            <div className="kpi">{report.joint} / 100</div>
            <p className="mini">mean objective satisfaction</p>
          </Card>
          <Card>
            <span className="pill">ROUNDS</span>
            <div className="kpi">{report.rounds} / {engineState.maxRounds}</div>
            <p className="mini">{CLIMATES[engineState.climate].label} climate</p>
          </Card>
          <Card>
            <span className="pill">{draft.roles?.includes('auditor') ? 'AUDITOR, FAIRNESS' : 'SPREAD'}</span>
            <div className="kpi">{report.fairness}</div>
            <p className="mini">{report.fairnessGap} pt gap best to worst</p>
          </Card>
          {report.pareto && (
            <Card>
              <span className={`pill ${report.pareto.is_pareto_optimal ? 'live' : 'warn'}`}>
                {report.pareto.is_pareto_optimal ? 'PARETO OPTIMAL' : 'SUBOPTIMAL'}
              </span>
              <div className="kpi">{(report.pareto.efficiency_score * 100).toFixed(0)}%</div>
              <p className="mini">
                Joint: {report.pareto.agreement_joint_utility.toFixed(2)} / {report.pareto.best_feasible_joint_utility.toFixed(2)}
                {report.pareto.value_left_on_table > 0 && (
                  <span style={{ color: 'var(--color-amber)' }}> | {report.pareto.value_left_on_table.toFixed(2)} left</span>
                )}
              </p>
            </Card>
          )}
        </div>

        {(deadlockDetections.length > 0 || mediationRecords.length > 0) && (
          <section className="grid g2" style={{ marginTop: 14 }} aria-label="Deadlock and mediation history">
            {deadlockDetections.map((detection, index) => {
              const resolution = {
                pending: 'Awaiting resolution',
                mediated: 'Mediator intervened',
                event: 'Event injected',
                extended: 'Negotiation extended',
                breakdown: 'Breakdown after deadlock',
              }[detection.resolution];
              return (
                <Card key={`deadlock-${index}`}>
                  <span className="pill warn">DEADLOCK DETECTED</span>
                  <h3>Round {detection.round}</h3>
                  <p className="mini">
                    {detection.stalledRounds} stalled rounds of {detection.threshold}; risk {Math.round(detection.risk * 100)}%.
                  </p>
                  <p className="mini">Resolution: {resolution}</p>
                </Card>
              );
            })}
            {mediationRecords.map((mediation) => {
              const acceptedBy = mediation.acceptedBy
                .map((id) => engineState?.agents.find((agent) => agent.id === id)?.name ?? id)
                .join(', ');
              const rejectedBy = mediation.rejectedBy
                .map((id) => engineState?.agents.find((agent) => agent.id === id)?.name ?? id)
                .join(', ');
              const mediationResult = {
                proposed: 'Awaiting participant responses',
                accepted: 'Accepted by all participants',
                rejected: engineState?.status === 'breakdown'
                  ? 'Participant rejected; mediation failed'
                  : 'Participant rejected the recommendation',
                unresolved: 'Mediation unresolved',
                failed: 'Mediation failed',
              }[mediation.status];
              const terms = scenario.issues
                .map((issue) => `${issue.label}: ${fmtVal(issue, mediation.terms[issue.id] ?? 0)}`)
                .join(' · ');
              return (
                <Card key={`mediation-${mediation.id}`}>
                  <span className={`pill ${mediation.status === 'accepted' ? 'live' : 'warn'}`}>
                    MEDIATOR PROPOSAL
                  </span>
                  <h3>Round {mediation.round}: {mediationResult}</h3>
                  <p className="mini">{terms}</p>
                  {mediation.analysis && <p>{mediation.analysis}</p>}
                  {mediation.reasoning && (
                    <p className="mini"><strong>Reasoning:</strong> {mediation.reasoning}</p>
                  )}
                  <p className="mini">Accepted by: {acceptedBy || 'None'}</p>
                  <p className="mini">Explicitly rejected by: {rejectedBy || 'None'}</p>
                </Card>
              );
            })}
          </section>
        )}

        <div className="grid g2" style={{ marginTop: 14 }}>
          <Card>
            <h3>{report.deal ? 'Final terms' : 'Last offer on the table'}</h3>
            {report.terms ? (
              <table className="table">
                <thead>
                  <tr><th>Issue</th><th>{report.deal ? 'Agreed' : 'Last'}</th><th>Best for</th></tr>
                </thead>
                <tbody>
                  {scenario.issues.map((is: any) => {
                    const bestAgents = findBestAgentsForIssue(is, report);
                    return (
                      <tr key={is.id}>
                        <td>{is.label}</td>
                        <td style={{ color: report.deal ? 'var(--color-text)' : 'var(--color-red)', fontWeight: 700 }}>
                          {fmtVal(is, report.terms?.[is.id] ?? 0)}
                        </td>
                        <td>
                          {bestAgents.length > 0 ? (
                            bestAgents.map((bestAgent: any, i: number) => (
                              <span key={bestAgent.id} style={{ color: `color-mix(in srgb, ${bestAgent.color}, black var(--participant-ink, 0%))` }}>
                                {i > 0 ? ' / ' : ''}● {bestAgent.human ? 'You' : bestAgent.name}
                              </span>
                            ))
                          ) : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <p className="mini">No offer was ever made.</p>
            )}
          </Card>

          <Card>
            <h3>Objective satisfaction per agent</h3>
            <p className="mini">{report.deal ? 'Needle = final score, dashed red = walk-away (BATNA)' : 'No deal: scores capped at walk-away (BATNA) · dashed red = walk-away'}</p>
            <div className="gauges" style={{ marginTop: 8 }}>
              {report.per.map((p: any) => (
                <div key={p.id} className="gaugebox">
                  <svg viewBox="0 0 160 112" width="150" dangerouslySetInnerHTML={{ __html: createGauge(p.sat / 100, p.color, p.batna) }} />
                  <div style={{ fontWeight: 800, color: `color-mix(in srgb, ${p.color}, black var(--participant-ink, 0%))` }}>{p.human ? 'You' : p.name}</div>
                  <div className="mini">
                    {report.deal
                      ? (p.aboveBatna ? '✓ above walk-away' : 'below walk-away')
                      : `last offer ${Math.round((p.lastU ?? p.finalU) * 100)}% (${p.lastOfferAboveBatna ? 'above' : 'below'} BATNA)`}, {PERSONALITIES[p.personality as keyof typeof PERSONALITIES].label}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>

        <div className="grid g2" style={{ marginTop: 14 }}>
          <Card>
            <h3>Concession timeline</h3>
            <p className="mini">
              How much each party's own latest offer is worth to itself across offer turns. Lines fall as they concede towards their walk-away (dashed).{' '}
              {report.deal ? 'The dot at the end is the final deal value' : "The dot marks each party's last offer"}; purple markers are events.
            </p>
            <svg id="outchart" ref={chartRef} viewBox="0 0 520 220" style={{ width: '100%', marginTop: 8 }} />
            <div className="legend">
              {engineState.agents.map(a => (
                <span key={a.id}><i style={{ background: a.color }}></i>{a.human ? 'You' : a.name}</span>
              ))}
            </div>
          </Card>

          <Card>
            <h3>Concession pattern</h3>
            <div className="metricline"><span>Gave ground first</span><strong>{report.firstGiver ? `${report.firstGiver.name} (turn ${report.firstGiver.firstGiveTurn})` : '—'}</strong></div>
            <div className="metricline"><span>Conceded most</span><strong>{report.most ? `${report.most.name} (−${Math.round(report.most.moved * 100)} pts)` : '—'}</strong></div>

            {report.per.map((p: any) => (
              <div key={p.id}>
                <div className="metricline">
                  <span style={{ color: `color-mix(in srgb, ${p.color}, black var(--participant-ink, 0%))` }}>{p.name}, {p.offers} offer{p.offers === 1 ? '' : 's'}</span>
                  <strong>{Math.round(p.moved * 100)} pts moved</strong>
                </div>
                <div className="bar"><span style={{ width: `${Math.min(100, p.moved * 100)}%`, background: p.color }}></span></div>
              </div>
            ))}

            <h3 style={{ marginTop: 16 }}>Turning points</h3>
            {report.turning.slice(0, 5).map((t: any, idx: number) => (
              <div key={idx} className="habit">
                <span>{t.event ? '⚡' : t.d >= 0 ? '📈' : '📉'}</span>
                <span><b>R{t.round}, {t.who}</b> {truncateWords(t.text, 110)}</span>
              </div>
            ))}

            {prac && report.habits.length > 0 && (
              <>
                <h3 style={{ marginTop: 16 }}>Your top habits</h3>
                {report.habits.map((h: any, idx: number) => (
                  <div key={idx} className="habit">
                    <span>{h.good ? '✓' : '!'}</span>
                    <span>{h.t}</span>
                  </div>
                ))}
              </>
            )}
          </Card>
        </div>
      </div>
      {effectiveAnalytics && (
          <div style={{ marginTop: 14 }}>
            <AnalyticsSummaryCard
              analytics={effectiveAnalytics}
              tokenUsage={tokenUsage}
              issueLabels={Object.fromEntries(scenario.issues.map((is: any) => [is.id, is.label]))}
            />
          </div>
        )}
      {tokenUsage && !effectiveAnalytics && (
        <Card className="mt-14">
          <div className="metricline">
            <span>LLM Tokens</span>
            <strong>
              {tokenUsage.input.toLocaleString()} in / {tokenUsage.output.toLocaleString()} out
              {' '}({(tokenUsage.input + tokenUsage.output).toLocaleString()} total)
            </strong>
          </div>
        </Card>
      )}
    </section>
  );
}

// ============================================================================
// Report Generation
// ============================================================================

interface Report {
  deal: boolean;
  reason: string;
  rounds: number;
  turns: number;
  terms: Record<string, number> | null;
  per: any[];
  firstGiver: any;
  most: any;
  turning: any[];
  habits: any[];
  joint: number;
  nash: number;
  events: number;
  risk: number[];
  fairness: string;
  fairnessGap: number;
  // Pareto efficiency
  pareto?: {
    is_pareto_optimal: boolean;
    efficiency_score: number;
    agreement_joint_utility: number;
    best_feasible_joint_utility: number;
    value_left_on_table: number;
    party_utilities: Record<string, number>;
  };
}

function generateReport(analytics: import('@/features/arena/backend-simulation-api').BackendAnalytics | null): Report | null {
  const sessionStore = useSessionStore.getState();
  const engineState = sessionStore.engineState;
  if (!engineState) return null;

  const scenario = useConfigStore.getState().getResolvedScenario(engineState.scenario);
  if (!scenario) return null;

  const deal = engineState.status === 'deal';

  // Per-agent metrics
  const per = engineState.agents.map((a: any) => {
    const offs = engineState.offers.filter((f: any) => f.by === a.id);
    const firstU = offs.length ? calculateUtility(a, offs[0].x, scenario) : null;
    const lastU = offs.length ? calculateUtility(a, offs[offs.length - 1].x, scenario) : null;
    const finalU = engineState.table ? calculateUtility(a, engineState.table.x, scenario) : 0;
    const endU = lastU != null ? (deal ? Math.min(lastU, finalU) : lastU) : null;
    const firstGive = offs.findIndex((f: any, i: number) =>
      i > 0 && calculateUtility(a, f.x, scenario) < calculateUtility(a, offs[i - 1].x, scenario) - 0.005
    );

    return {
      id: a.id,
      name: a.human ? 'You' : a.name,
      human: !!a.human,
      color: a.color,
      personality: a.personality,
      w: a.w,
      prefs: a.prefs,
      finalU,
      sat: Math.round((deal ? finalU : Math.min(finalU, a.batnaU)) * 100),
      batna: a.batnaU,
      firstU,
      lastU,
      lastOfferAboveBatna: lastU != null ? lastU >= a.batnaU : finalU >= a.batnaU,
      moved: firstU != null && endU != null ? Math.max(0, firstU - endU) : 0,
      offers: offs.length,
      firstGiveTurn: firstGive > 0 ? offs[firstGive].turn : null,
      aboveBatna: finalU >= a.batnaU,
      trustIn: Object.values(engineState.trust[a.id] as Record<string, number>).reduce((s: number, v: number) => s + v, 0) / Math.max(1, Object.keys(engineState.trust[a.id] as Record<string, number>).length),
    };
  });

  const givers = per.filter((p: any) => p.firstGiveTurn != null).sort((a: any, b: any) => a.firstGiveTurn - b.firstGiveTurn);
  const most = per.slice().sort((a: any, b: any) => b.moved - a.moved)[0];

  // Turning points
  const turning: any[] = [];
  for (let i = 1; i < engineState.uHist.length; i++) {
    const a = engineState.uHist[i - 1], b = engineState.uHist[i];
    const d = Object.keys(b.u).reduce((s: number, k: string) => s + (b.u[k] - a.u[k]), 0) / Object.keys(b.u).length;
    turning.push({ turn: b.turn, round: b.round, d });
  }
  turning.sort((a: any, b: any) => Math.abs(b.d) - Math.abs(a.d));

  const topTurning = turning.slice(0, 3).map((t: any) => {
    const e = engineState.transcript.find((x: any) => x.turn === t.turn && x.by && x.by !== 'orchestrator') || engineState.transcript.find((x: any) => x.turn === t.turn);
    return { ...t, who: e ? e.name : 'Moderator', text: e ? e.text : '' };
  });

  engineState.events.forEach((ev: any) => {
    const e = scenario.events.find((ev2: any) => ev2.id === ev.id);
    topTurning.push({ round: ev.round, who: 'Event', text: e ? e.title : ev.id, d: 0, event: true });
  });

  // Habits
  const habits: any[] = [];
  const human = engineState.agents.find((a: any) => a.human);
  if (human) {
    const mine = engineState.transcript.filter((e: any) => e.human);
    const tones: Record<string, number> = {};
    mine.forEach((e: any) => tones[e.tone] = (tones[e.tone] || 0) + 1);
    const qs = mine.filter((e: any) => /\?/.test(e.text)).length;
    const offs = engineState.offers.filter((f: any) => f.by === human.id);
    const steps = offs.slice(1).map((f: any, i: number) =>
      calculateUtility(human, offs[i].x, scenario) - calculateUtility(human, f.x, scenario),
    );
    const avg = steps.length ? steps.reduce((a: number, b: number) => a + b, 0) / steps.length : 0;

    if ((tones.pushy || 0) >= 2) habits.push({ good: false, t: `You sounded pushy in ${tones.pushy} lines, each one cost trust.` });
    if ((tones.warm || 0) >= 2) habits.push({ good: true, t: `Warm framing in ${tones.warm} lines kept trust up.` });
    if (qs >= 2) habits.push({ good: true, t: `You asked ${qs} questions, good discovery of their needs.` });
    else habits.push({ good: false, t: 'You asked few questions. Probing their priorities reveals trades.' });
    if (avg > 0.08) habits.push({ good: false, t: `Big concession steps (avg ${Math.round(avg * 100)} pts), you gave ground fast.` });
    else if (offs.length >= 2) habits.push({ good: true, t: `Small, steady concessions (avg ${Math.round(avg * 100)} pts) protected your value.` });
    if (offs.length && engineState.offers[0] && engineState.offers[0].by === human.id) habits.push({ good: true, t: 'You anchored first.' });
  }

  const joint = deal ? Math.round(per.reduce((s: number, p: any) => s + p.finalU, 0) / per.length * 100) : 0;
  const nash = deal ? per.reduce((s: number, p: any) => s * Math.max(0.001, p.finalU - p.batna), 1) : 0;

  // Fairness
  const fairnessGap = per.length ? Math.max(...per.map((p: any) => p.sat)) - Math.min(...per.map((p: any) => p.sat)) : 0;
  const fairness = fairnessGap <= 15 ? 'Balanced' : fairnessGap <= 30 ? 'Uneven' : 'Lopsided';

  // Pareto Efficiency (synced with backend/local analytics)
  const pareto: Report['pareto'] = deal && analytics?.pareto ? analytics.pareto : undefined;

  return {
    deal,
    reason: engineState.endReason,
    rounds: Math.min(engineState.round, engineState.maxRounds),
    turns: engineState.turnCount,
    terms: engineState.table ? engineState.table.x : null,
    per,
    firstGiver: givers[0] || null,
    most,
    turning: topTurning,
    habits: habits.slice(0, 2),
    joint,
    nash,
    events: engineState.events.length,
    risk: engineState.deadlock.riskHist,
    fairness,
    fairnessGap,
    pareto,
  };
}

function findBestAgentsForIssue(issue: any, report: Report) {
  let best: any[] = [];
  let bestScore = 0.05;
  report.per.forEach((a: any) => {
    const w = a.w?.[issue.id] || 0;
    if (w <= 0) return;
    const vIssue = calculateVIssue(a, issue.id, report.terms?.[issue.id] ?? 0);
    if (vIssue > bestScore + 1e-6) {
      bestScore = vIssue;
      best = [a];
    } else if (Math.abs(vIssue - bestScore) <= 1e-6 && vIssue > 0.05) {
      best.push(a);
    }
  });
  return best;
}

function truncateWords(text: string | undefined, maxLen: number): string {
  if (!text) return '';
  if (text.length <= maxLen) return text;
  const sliced = text.slice(0, maxLen);
  const lastSpace = sliced.lastIndexOf(' ');
  return `${(lastSpace > maxLen * 0.6 ? sliced.slice(0, lastSpace) : sliced).trimEnd()}…`;
}

function calculateVIssue(agent: any, issueId: string, val: number) {
  const p = agent.prefs[issueId];
  if (!p) return 0;
  const d = p.ideal - p.reserve;
  return d === 0 ? 1 : Math.max(0, Math.min(1, (val - p.reserve) / d));
}

function calculateUtility(agent: Agent, x: Record<string, number>, scenario: Scenario) {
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

function createGauge(val: number, color: string, batna: number): string {
  const a = Math.PI * (1 - Math.max(0, Math.min(1, val)));
  const x = 80 + 62 * Math.cos(a);
  const y = 82 - 62 * Math.sin(a);
  const am = Math.PI * (1 - batna);
  const xm = 80 + 50 * Math.cos(am);
  const ym = 82 - 50 * Math.sin(am);
  const xm2 = 80 + 74 * Math.cos(am);
  const ym2 = 82 - 74 * Math.sin(am);

  return `
    <path d="M${80 + 62 * Math.cos(Math.PI)} ${82 - 62 * Math.sin(Math.PI)} A62 62 0 0 1 ${80 + 62 * Math.cos(0)} ${82 - 62 * Math.sin(0)}" stroke="#25324c" stroke-width="12" fill="none" stroke-linecap="round"/>
    <path d="M${80 + 62 * Math.cos(Math.PI)} ${82 - 62 * Math.sin(Math.PI)} A62 62 0 0 1 ${x} ${y}" stroke="${color}" stroke-width="12" fill="none" stroke-linecap="round"/>
    <line x1="${xm}" y1="${ym}" x2="${xm2}" y2="${ym2}" stroke="#f08b91" stroke-width="2.5" stroke-dasharray="3 2"/>
    <line x1="80" y1="82" x2="${x}" y2="${y}" stroke="#eef3ff" stroke-width="3" stroke-linecap="round"/>
    <circle cx="80" cy="82" r="6" fill="#eef3ff"/>
    <text x="80" y="105" text-anchor="middle" fill="#eef3ff" font-size="16" font-weight="800">${Math.round(val * 100)}%</text>
  `;
}

function drawChart(svg: SVGSVGElement, w: number, h: number) {
  const engineState = useSessionStore.getState().engineState;
  if (!engineState) return;

  const padL = 36;
  const padR = 16;
  const padT = 14;
  const padB = 24;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const scenario = useConfigStore.getState().getResolvedScenario(engineState.scenario);
  const offers = engineState.offers || [];
  const agents = engineState.agents || [];
  const isDeal = engineState.status === 'deal' && engineState.table != null;
  const parts: string[] = [];

  // Horizontal grid & Y labels
  [0, 0.5, 1].forEach((tick) => {
    const y = padT + plotH * (1 - tick);
    parts.push(
      `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" stroke="#24314a" stroke-width="1" />`,
      `<text x="${padL - 6}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#8ea0c2" font-size="10">${Math.round(tick * 100)}%</text>`
    );
  });

  if (offers.length === 0 || !scenario) {
    parts.push(
      `<text x="${w / 2}" y="${h / 2}" text-anchor="middle" fill="#8ea0c2" font-size="12">No offer history recorded</text>`
    );
    svg.innerHTML = parts.join('');
    return;
  }

  const lastTurn = Math.max(
    1,
    engineState.turnCount,
    ...offers.map((offer: any) => offer.turn ?? 1),
  );
  const xAtTurn = (turn: number) =>
    padL + (lastTurn === 1 ? plotW / 2 : ((turn - 1) / (lastTurn - 1)) * plotW);
  const yAt = (u: number) => padT + plotH * (1 - Math.max(0, Math.min(1, u)));

  // Event markers
  (engineState.events || []).forEach((ev: any) => {
    const marker = offers.find((offer: any) => offer.round >= ev.round);
    if (marker) {
      const ex = xAtTurn(marker.turn);
      parts.push(
        `<line x1="${ex.toFixed(1)}" y1="${padT}" x2="${ex.toFixed(1)}" y2="${padT + plotH}" stroke="#b69cff" stroke-width="1.5" stroke-dasharray="3 3" />`
      );
    }
  });

  // BATNA dashed lines + each party's own offer concession curve
  agents.forEach((agent: any) => {
    const by = yAt(agent.batnaU ?? 0.25);
    parts.push(
      `<line x1="${padL}" y1="${by.toFixed(1)}" x2="${w - padR}" y2="${by.toFixed(1)}" stroke="${agent.color}" stroke-opacity="0.3" stroke-width="1" stroke-dasharray="4 3" />`
    );

    const pts: { x: number; y: number }[] = [];
    offers.forEach((off: any) => {
      if (off.by === agent.id) {
        pts.push({
          x: xAtTurn(off.turn),
          y: yAt(calculateUtility(agent, off.x, scenario)),
        });
      }
    });

    if (isDeal && engineState.table) {
      pts.push({
        x: xAtTurn(lastTurn),
        y: yAt(calculateUtility(agent, engineState.table.x, scenario)),
      });
    }

    if (pts.length > 1) {
      const poly = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
      parts.push(
        `<polyline fill="none" stroke="${agent.color}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" points="${poly}" />`
      );
    }

    if (pts.length > 0) {
      const last = pts[pts.length - 1];
      parts.push(
        `<circle cx="${last.x.toFixed(1)}" cy="${last.y.toFixed(1)}" r="4" fill="${agent.color}" stroke="#0b1220" stroke-width="1.5" />`
      );
    }
  });

  // The chart and "Gave ground first" report both use transcript turn numbers.
  parts.push(
    `<text x="${padL}" y="${h - 6}" text-anchor="start" fill="#8ea0c2" font-size="10">Turn 1</text>`,
    `<text x="${w - padR}" y="${h - 6}" text-anchor="end" fill="#8ea0c2" font-size="10">Turn ${lastTurn}</text>`
  );

  svg.innerHTML = parts.join('');
}

