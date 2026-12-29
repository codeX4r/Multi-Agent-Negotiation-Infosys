'use client';

import { useEffect, useMemo, useRef } from 'react';
import { Play, Pause, RotateCcw, ChevronLeft, ChevronRight, GitFork, LockKeyhole, MessagesSquare, UserRound, ChartNoAxesCombined } from 'lucide-react';
import './replay.css';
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
  const savedReplay = useMemo(() => session.replaySession ? buildSavedReplay(session.replaySession) : null,
    [session.replaySession]);
  const configDraft = useConfigStore(state => state.draft);
  const scenarioId = session.engineState?.scenario;
  const scenario = useMemo(() => savedReplay?.scenario ?? (scenarioId
    ? useConfigStore.getState().getResolvedScenario(scenarioId) : null),
  [savedReplay, scenarioId, configDraft]);
  const entries = savedReplay?.entries ?? session.transcript;
  const turnCount = savedReplay ? 0 : session.engineState?.turnCount ?? 0;
  const maxTurn = useMemo(() => entries.reduce((max, entry) => Math.max(max, entry.turn), turnCount),
    [entries, turnCount]);
  const turn = clampReplayTurn(session.replayTurn, maxTurn);
  const visibleEntries = useMemo(() => getReplayEntriesAtTurn(entries, turn), [entries, turn]);
  const currentRound = getReplayRoundAtTurn(entries, turn);
  const roundMarkers = useMemo(() => getReplayRoundMarkers(entries).sort((a, b) => a.turn - b.turn || a.round - b.round),
    [entries]);
  const transcriptRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const panel = transcriptRef.current;
    if (panel) panel.scrollTop = panel.scrollHeight;
  }, [turn, visibleEntries.length]);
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
  const concessions = useMemo(() => scenario ? getConcessionChanges(entries, scenario, turn) : [], [entries, scenario, turn]);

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
  const perspectiveName = perspectives.find(option => option.value === currentPerspective)?.label;
  const PlayIcon = session.replayPlaying ? Pause : turn >= maxTurn ? RotateCcw : Play;

  return (
    <section id="replay" className="screen active">
      <div className="row between" style={{ alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
        <div>
          <div className="eyebrow">Review & learning</div>
          <h1 className="heading">Replay Lab</h1>
          <p className="sub" style={{ margin: 0 }}>
            {scenario?.name && <strong>{scenario.name} &middot; </strong>}
            Review each turn, compare reasoning and track changes to the offer.
          </p>
        </div>
        <Button onClick={handleBack}>{savedReplay ? 'Saved sessions' : 'Outcome'}</Button>
      </div>

      <div className="card replay-controls">
        <div className="row between" style={{ gap: 12, flexWrap: 'wrap' }}>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <Button
              size="sm"
              variant="primary"
              onClick={handlePlay}
              disabled={maxTurn === 0}
              aria-label={session.replayPlaying ? 'Pause replay' : turn >= maxTurn ? 'Restart replay' : 'Play replay'}
            >
              <PlayIcon size={16} aria-hidden="true" />
              {session.replayPlaying ? 'Pause' : turn >= maxTurn ? 'Restart' : 'Play'}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => session.setReplayTurn(clampReplayTurn(turn - 1, maxTurn))}
              disabled={turn <= 0}
              aria-label="Previous turn"
            >
              <ChevronLeft size={16} aria-hidden="true" /> Previous
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => session.setReplayTurn(clampReplayTurn(turn + 1, maxTurn))}
              disabled={turn >= maxTurn}
              aria-label="Next turn"
            >
              Next <ChevronRight size={16} aria-hidden="true" />
            </Button>
          </div>

          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <b className="turn-counter" aria-live={session.replayPlaying ? 'off' : 'polite'}>Turn {turn} / {maxTurn}</b>
            <span className="mini">{currentRound === 0 ? 'Opening' : `Round ${currentRound}`}</span>
            <Button
              variant="primary"
              onClick={handleFork}
              disabled={!canFork}
              title={savedReplay
                ? 'Archived sessions do not include engine snapshots.'
                : 'Forking is available at saved, running engine snapshots.'}
            >
              <GitFork size={16} aria-hidden="true" /> Fork here
            </Button>
          </div>
        </div>

        <input
          type="range"
          className="scrub"
          style={{ '--progress': `${100 * turn / Math.max(1, maxTurn)}%` } as React.CSSProperties}
          aria-valuetext={`Turn ${turn} of ${maxTurn}, round ${currentRound}`}
          disabled={!maxTurn}
          min={0}
          max={maxTurn}
          step={1}
          value={turn}
          aria-label="Replay timeline"
          onChange={(event) => session.setReplayTurn(Number(event.currentTarget.value))}
        />
        {roundMarkers.length > 0 && (
          <div className="round-jumps" role="group" aria-label="Jump to round">
            <span className="mini">Jump to</span>
            {roundMarkers.map((marker) => (
              <Button
                key={marker.round}
                size="sm"
                variant={currentRound === marker.round ? 'primary' : 'ghost'}
                aria-current={currentRound === marker.round ? 'step' : undefined}
                aria-label={marker.round === 0 ? 'Go to opening' : `Go to round ${marker.round}`}
                onClick={() => session.setReplayTurn(marker.turn)}
              >
                {marker.round === 0 ? 'Opening' : `R${marker.round}`}
              </Button>
            ))}
          </div>
        )}
        {!canFork && (
          <p className="mini fork-note" role="note">
            <LockKeyhole size={15} aria-hidden="true" />
            {savedReplay
              ? 'Saved replay only. This session has no snapshots to fork from.'
              : usesBackendSimulation
                ? 'Read-only replay. This simulation has no snapshots to fork from.'
              : forkSnapshot?.status && forkSnapshot.status !== 'running'
                ? 'Only a running historical turn can be forked.'
                : 'No engine snapshot is available at this turn; replay remains read-only.'}
          </p>
        )}
      </div>

      <div className="review-grid">
        <Card>
          <div className="row between" style={{ gap: 8, flexWrap: 'wrap' }}>
            <h3 style={{ margin: 0 }}><MessagesSquare size={18} aria-hidden="true" />Negotiation transcript</h3>
            <span className="mini">{visibleEntries.length} of {entries.length} {entries.length === 1 ? 'entry' : 'entries'}</span>
          </div>
          <div
            aria-label="Negotiation transcript"
            ref={transcriptRef}
            role="region"
            tabIndex={0}
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              marginTop: 12,
              maxHeight: 'min(60dvh, 520px)',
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
            <h3><UserRound size={18} aria-hidden="true" />Participant perspective</h3>
            {perspectives.length > 0 && (
              <div className="perspectives" role="group" aria-label="View as">
                <Segmented options={perspectives} value={currentPerspective} onChange={handlePerspectiveChange} />
              </div>
            )}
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
              <p className="mini">{perspectiveName ? `No messages from ${perspectiveName} yet.` : 'No participant messages yet.'}</p>
            )}
          </Card>

          <Card>
            <h3><ChartNoAxesCombined size={18} aria-hidden="true" />Concession timeline</h3>
            {concessions.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {concessions.slice().reverse().map((change, index) => (
                  <div key={`${change.turn}-${index}`} style={{ borderLeft: '2px solid var(--color-cyan)', paddingLeft: 10 }}>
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
              <p className="mini">The first offer will appear here, followed by changes to its terms.</p>
            )}
          </Card>

          {(humanLines.length > 0 || perspectives.some(option => option.value === 'you')) && <Card>
            <h3>Your lines and impact</h3>
            {humanLines.length > 0 ? (
              <p className="mini">
                {humanLines.length} {humanLines.length === 1 ? 'message' : 'messages'} through this turn.
                {humanLines.some((entry) => typeof entry.trustDelta === 'number') &&
                  ` Largest trust shift: ${Math.round(Math.min(...humanLines.map((entry) => entry.trustDelta ?? 0)) * 100)}%.`}
              </p>
            ) : (
              <p className="mini">Your messages will appear after your first turn.</p>
            )}
          </Card>}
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
        background: isMediator ? 'var(--mediator-entry, rgba(91, 61, 168, 0.18))' : 'var(--saved-entry, rgba(15, 23, 42, 0.42))',
      }}
    >
      <div className="row" style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap', marginBottom: 5 }}>
        <b>{entry.name}</b>
        <span className="mini">{entry.round ? `R${entry.round}` : 'Opening'} · T{entry.turn}</span>
        {(entry.decision || entry.kind !== 'message') && (
          <span className="pill info" style={{ textTransform: 'uppercase' }}>
            {entry.decision ?? entry.kind.replaceAll('_', ' ')}
          </span>
        )}
      </div>
      <div style={{ fontSize: 14, lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>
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
