'use client';

import { useEffect } from 'react';
import { useUIStore } from '@/stores/ui-store';
import { useSessionStore } from '@/stores/session-store';
import { useConfigStore } from '@/stores/config-store';
import { useSimulation } from '@/hooks/useSimulation';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Segmented } from '@/components/ui/Segmented';
import { fmtVal } from '@/engine/scenarios';
import type { Scenario, TranscriptEntry } from '@/engine/types';
import {
  getOutcomeTitle,
  normalizeFinalOutcomeReason,
} from '@/lib/backendResultPresentation';
import {
  buildSavedReplay,
  clampReplayTurn,
  getConcessionChanges,
  getPerspectiveEntry,
  getReplayEntriesAtTurn,
  getReplayRoundAtTurn,
  getReplayRoundMarkers,
  type ReplayPerspective,
} from './replay-model';

export function ReplayScreen() {
  const ui = useUIStore();
  const session = useSessionStore();
  const setReplayTurn = session.setReplayTurn;
  const setReplayPlaying = session.setReplayPlaying;
  const { getReplaySnapshots, forkAt } = useSimulation();
  const savedReplay = session.replaySession ? buildSavedReplay(session.replaySession) : null;
  const scenario = savedReplay?.scenario ?? (session.engineState
    ? useConfigStore.getState().getResolvedScenario(session.engineState.scenario)
    : null);
  const entries = savedReplay?.entries ?? session.transcript;
  const maxTurn = savedReplay
    ? Math.max(0, ...entries.map((entry) => entry.turn))
    : Math.max(session.engineState?.turnCount ?? 0, ...entries.map((entry) => entry.turn));
  const turn = clampReplayTurn(session.replayTurn, maxTurn);
  const visibleEntries = getReplayEntriesAtTurn(entries, turn);
  const currentRound = getReplayRoundAtTurn(entries, turn);
  const roundMarkers = getReplayRoundMarkers(entries);
  const snapshots = getReplaySnapshots();
  const forkSnapshot = snapshots[turn];
  const usesBackendSimulation = Boolean(
    session.engineState &&
    !session.engineState.agents.some((agent) => agent.human) &&
    ['vendor', 'job', 'budget', 'vendor_pricing', 'job_offer', 'project_budget']
      .includes(session.engineState.scenario),
  );
  const canFork = !savedReplay && !usesBackendSimulation && forkSnapshot?.status === 'running';

  const perspectives: ReplayPerspective[] = savedReplay
    ? savedReplay.perspectives
    : (session.engineState?.agents ?? []).map((agent) => ({
      value: agent.human ? 'you' : agent.id,
      label: agent.human ? 'You' : agent.name,
    }));
  const currentPerspective = perspectives.some((option) => option.value === ui.replayPerspective)
    ? ui.replayPerspective
    : perspectives[0]?.value ?? '';
  const perspectiveEntry = currentPerspective
    ? getPerspectiveEntry(entries, currentPerspective, turn)
    : null;
  const concessions = scenario ? getConcessionChanges(entries, scenario, turn) : [];

  useEffect(() => {
    if (turn !== session.replayTurn) setReplayTurn(turn);
  }, [turn, session.replayTurn, setReplayTurn]);

  useEffect(() => {
    if (!session.replayPlaying) return;
    if (turn >= maxTurn) {
      setReplayPlaying(false);
      return;
    }
    const timer = window.setInterval(() => {
      const state = useSessionStore.getState();
      if (state.replayTurn >= maxTurn) {
        state.setReplayPlaying(false);
      } else {
        state.setReplayTurn(state.replayTurn + 1);
      }
    }, 650);
    return () => window.clearInterval(timer);
  }, [session.replayPlaying, turn, maxTurn, setReplayPlaying]);

  const handleBack = () => {
    session.setReplayPlaying(false);
    if (savedReplay) {
      session.setReplaySession(null);
      ui.setScreen('home');
    } else {
      ui.go('outcome');
    }
  };

  const handlePlay = () => {
    if (session.replayPlaying) {
      session.setReplayPlaying(false);
      return;
    }
    if (maxTurn === 0) return;
    if (turn >= maxTurn) session.setReplayTurn(0);
    session.setReplayPlaying(true);
  };

  const handleFork = () => {
    const result = forkAt(turn);
    if (!result.ok) ui.showToast(result.error ?? 'Could not fork this turn.');
  };

  const handlePerspectiveChange = (value: string) => {
    ui.setReplayPerspective(value);
  };

  if (!savedReplay && (!session.engineState || !scenario)) {
    return (
      <section id="replay" className="screen active">
        <div className="row between">
          <div>
            <div className="eyebrow">Review & learning</div>
            <h1 className="heading">Replay Lab</h1>
          </div>
          <Button onClick={() => ui.setScreen('home')}>Home</Button>
        </div>
        <div className="card" style={{ marginTop: 14 }}>
          <h3>No replay data available</h3>
          <p className="mini">Complete a negotiation or open a saved session to replay its history.</p>
        </div>
      </section>
    );
  }

  const savedOutcome = session.replaySession?.outcome;
  const savedOutcomeKind = savedOutcome === 'deal'
    ? 'deal'
    : savedOutcome === 'deadlock' ? 'deadlock' : 'breakdown';
  const liveOutcome = session.engineState?.status;
  const isFinished = savedReplay
    ? true
    : liveOutcome === 'deal' || liveOutcome === 'breakdown';
  const outcomeLabel = isFinished
    ? getOutcomeTitle(savedReplay
      ? savedOutcomeKind
      : liveOutcome === 'deal' ? 'deal' : 'breakdown')
    : 'Negotiation in progress';
  const rawOutcomeReason = session.replaySession?.outcome_reason || session.engineState?.endReason || '';
  const outcomeReason = isFinished
    ? normalizeFinalOutcomeReason(
      savedReplay ? savedOutcomeKind : session.engineState?.backendOutcome ?? 'breakdown',
      rawOutcomeReason,
    )
    : rawOutcomeReason;
  const humanLines = visibleEntries.filter((entry) => entry.human || entry.name === 'You');
  const perspectiveOptions = perspectives.map(({ value, label }) => ({ value, label }));

  return (
    <section id="replay" className="screen active">
      <div className="row between" style={{ alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
        <div>
          <div className="eyebrow">Review & learning</div>
          <h1 className="heading">Replay Lab</h1>
          <p className="sub" style={{ margin: 0 }}>
            Navigate the negotiation history, compare participant reasoning, and branch from an available engine snapshot.
          </p>
        </div>
        <Button onClick={handleBack}>{savedReplay ? 'Saved sessions' : 'Outcome'}</Button>
      </div>

      <div className="card" style={{ marginTop: 14 }}>
        <div className="row between" style={{ gap: 12, flexWrap: 'wrap' }}>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <Button
              size="sm"
              variant="primary"
              onClick={handlePlay}
              disabled={maxTurn === 0}
              aria-label={session.replayPlaying ? 'Pause replay' : 'Play replay'}
            >
              {session.replayPlaying ? 'Pause' : turn >= maxTurn ? 'Restart' : 'Play'}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => session.setReplayTurn(clampReplayTurn(turn - 1, maxTurn))}
              disabled={turn <= 0}
              aria-label="Previous turn"
            >
              Previous
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => session.setReplayTurn(clampReplayTurn(turn + 1, maxTurn))}
              disabled={turn >= maxTurn}
              aria-label="Next turn"
            >
              Next
            </Button>
            <b aria-live="polite">Turn {turn} / {maxTurn}</b>
            <span className="mini">Round {currentRound}</span>
          </div>

          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            {perspectiveOptions.length > 0 && (
              <>
                <span className="mini">View as</span>
                <Segmented
                  options={perspectiveOptions}
                  value={currentPerspective}
                  onChange={handlePerspectiveChange}
                />
              </>
            )}
            <Button
              variant="primary"
              onClick={handleFork}
              disabled={!canFork}
              title={savedReplay
                ? 'Archived sessions do not include engine snapshots.'
                : 'Forking is available at saved, running engine snapshots.'}
            >
              Fork here
            </Button>
          </div>
        </div>

        <input
          type="range"
          className="scrub"
          min={0}
          max={maxTurn}
          step={1}
          value={turn}
          aria-label="Replay timeline"
          onChange={(event) => session.setReplayTurn(Number(event.currentTarget.value))}
        />
        {roundMarkers.length > 0 && (
          <div className="row" aria-label="Jump to round" style={{ gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
            <span className="mini">Rounds:</span>
            {roundMarkers.map((marker) => (
              <Button
                key={marker.round}
                size="sm"
                variant={currentRound === marker.round ? 'primary' : 'ghost'}
                aria-label={`Go to round ${marker.round}`}
                onClick={() => session.setReplayTurn(marker.turn)}
              >
                R{marker.round}
              </Button>
            ))}
          </div>
        )}
        <div className="row mini" style={{ justifyContent: 'space-between' }}>
          <span>Start · Round {entries[0]?.round ?? 1}</span>
          <span>{savedReplay ? 'Saved transcript' : 'Session transcript'} · {entries.length} entries</span>
          <span>End · Round {entries.at(-1)?.round ?? currentRound}</span>
        </div>
        {!canFork && (
          <p className="mini" style={{ marginBottom: 0 }} role="note">
            {savedReplay
              ? 'This archived session contains its transcript but no engine snapshots, so it can be replayed but not forked.'
              : usesBackendSimulation
                ? 'Backend-played simulation turns do not have exact engine snapshots, so this session is read-only.'
              : forkSnapshot?.status && forkSnapshot.status !== 'running'
                ? 'Only a running historical turn can be forked.'
                : 'No engine snapshot is available at this turn; replay remains read-only.'}
          </p>
        )}
      </div>

      <div className="grid g2" style={{ marginTop: 14, alignItems: 'start' }}>
        <Card>
          <div className="row between" style={{ gap: 8, flexWrap: 'wrap' }}>
            <h3 style={{ margin: 0 }}>Negotiation transcript</h3>
            <span className="mini">{visibleEntries.length} visible entries</span>
          </div>
          <div
            aria-label="Negotiation transcript"
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              marginTop: 12,
              maxHeight: 520,
              overflowY: 'auto',
            }}
          >
            {visibleEntries.length > 0 ? visibleEntries.map((entry, index) => (
              <TranscriptMessage
                key={`${entry.turn}-${entry.round}-${entry.by}-${index}`}
                entry={entry}
                scenario={scenario!}
                selected={currentPerspective === 'you'
                  ? entry.human === true || entry.name === 'You'
                  : entry.by === currentPerspective}
              />
            )) : entries.length === 0 ? (
              <p className="mini">No transcript messages were saved for this session.</p>
            ) : (
              <p className="mini">Move the timeline forward to reveal the first transcript entry.</p>
            )}
          </div>
          {isFinished && turn >= maxTurn && (
            <div className="note info" style={{ marginTop: 12 }}>
              <b>{outcomeLabel}</b>
              {outcomeReason && <div className="mini" style={{ marginTop: 4 }}>{outcomeReason}</div>}
            </div>
          )}
        </Card>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Card>
            <h3 style={{ marginTop: 0 }}>Participant perspective</h3>
            {perspectiveEntry ? (
              <>
                <p style={{ marginBottom: 6 }}>
                  <b>{perspectiveEntry.name}</b> · Round {perspectiveEntry.round}
                </p>
                <p style={{ whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{perspectiveEntry.text || 'No message text recorded.'}</p>
                {(perspectiveEntry.rationale || perspectiveEntry.thought?.plan) && (
                  <p className="mini" style={{ whiteSpace: 'pre-wrap' }}>
                    <b>Reasoning:</b> {perspectiveEntry.rationale || perspectiveEntry.thought?.plan}
                  </p>
                )}
              </>
            ) : (
              <p className="mini">No message from this participant is available at the selected turn.</p>
            )}
          </Card>

          <Card>
            <h3 style={{ marginTop: 0 }}>Concession timeline</h3>
            {concessions.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {concessions.map((change, index) => (
                  <div key={`${change.turn}-${index}`} style={{ borderLeft: '2px solid var(--cyan)', paddingLeft: 10 }}>
                    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      <b>{change.kind === 'opening' ? 'Opening terms' : 'Terms changed'}</b>
                      <span className="mini">R{change.round} · T{change.turn} · {change.speaker}</span>
                    </div>
                    <div className="mini" style={{ marginTop: 4 }}>
                      {change.changes.map((term) => {
                        const issue = scenario!.issues.find((candidate) => candidate.id === term.issueId);
                        if (!issue) return null;
                        return (
                          <div key={term.issueId}>
                            {issue.label}:{' '}
                            {term.from === undefined ? '' : `${fmtVal(issue, term.from)} → `}
                            {fmtVal(issue, term.to)}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mini">No structured offer changes have occurred by this turn.</p>
            )}
          </Card>

          <Card>
            <h3 style={{ marginTop: 0 }}>Your lines and impact</h3>
            {humanLines.length > 0 ? (
              <p className="mini">
                {humanLines.length} human message(s) are visible through this turn.
                {humanLines.some((entry) => typeof entry.trustDelta === 'number') &&
                  ` Largest trust shift: ${Math.round(Math.min(...humanLines.map((entry) => entry.trustDelta ?? 0)) * 100)}%.`}
              </p>
            ) : (
              <p className="mini">No human messages are available through this turn.</p>
            )}
          </Card>
        </div>
      </div>
    </section>
  );
}

function TranscriptMessage({
  entry,
  scenario,
  selected,
}: {
  entry: TranscriptEntry;
  scenario: Scenario;
  selected: boolean;
}) {
  const isMediator = entry.kind === 'mediator' ||
    entry.kind === 'mediator_analysis' ||
    entry.kind === 'mediator_recommendation';
  const isTerminal = entry.kind === 'deal' || entry.kind === 'breakdown';
  const structuredTerms = entry.x
    ? scenario.issues.flatMap((issue) => {
      const value = entry.x?.[issue.id];
      return typeof value === 'number' && Number.isFinite(value)
        ? [`${issue.label}: ${fmtVal(issue, value)}`]
        : [];
    })
    : [];

  return (
    <article
      style={{
        border: `1px solid ${isMediator ? 'rgba(130, 95, 238, 0.65)' : selected ? 'rgba(45, 212, 191, 0.65)' : 'rgba(148, 163, 184, 0.22)'}`,
        borderRadius: 10,
        padding: '10px 12px',
        background: isMediator ? 'rgba(91, 61, 168, 0.18)' : 'rgba(15, 23, 42, 0.42)',
      }}
    >
      <div className="row" style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap', marginBottom: 5 }}>
        <span className="pill">R{entry.round}</span>
        <span className="pill">T{entry.turn}</span>
        <b>{entry.name}</b>
        {(entry.decision || entry.kind !== 'message') && (
          <span className="pill info" style={{ textTransform: 'uppercase' }}>
            {entry.decision ?? entry.kind.replaceAll('_', ' ')}
          </span>
        )}
      </div>
      <div style={{ fontSize: 13, lineHeight: 1.45, whiteSpace: 'pre-wrap' }}>
        {entry.text || <span className="mini">No message text saved.</span>}
      </div>
      {structuredTerms.length > 0 && (
        <div className="mini" style={{ marginTop: 6 }}>
          <b>Structured terms:</b> {structuredTerms.join(' · ')}
        </div>
      )}
      {(entry.rationale || entry.thought?.plan) && (
        <div className="mini" style={{ marginTop: 5, whiteSpace: 'pre-wrap' }}>
          <b>Reasoning:</b> {entry.rationale || entry.thought?.plan}
        </div>
      )}
      {isTerminal && entry.kind !== 'deal' && (
        <div className="mini" style={{ marginTop: 5 }}>Negotiation status event</div>
      )}
    </article>
  );
}
