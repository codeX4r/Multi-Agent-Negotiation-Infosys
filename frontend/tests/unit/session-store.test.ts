import { beforeEach, describe, expect, it } from 'vitest';
import { useSessionStore } from '@/stores/session-store';
import type { TranscriptEntry } from '@/engine/types';

const participantEntry = (turn: number, text: string): TranscriptEntry => ({
  turn,
  round: 1,
  by: 'eng',
  name: 'Eng Head',
  kind: 'message',
  decision: 'message',
  text,
});

describe('session transcript ingestion', () => {
  beforeEach(() => {
    useSessionStore.getState().reset();
  });

  it('records a repeated delivery of the same participant turn only once', () => {
    const entry = participantEntry(1, 'I propose the same terms.');

    useSessionStore.getState().appendTranscript(entry);
    useSessionStore.getState().appendTranscript(entry);

    expect(useSessionStore.getState().transcript).toEqual([entry]);
  });

  it('preserves identical messages from distinct participant turns', () => {
    const first = participantEntry(1, 'Please consider the proposal.');
    const second = participantEntry(2, 'Please consider the proposal.');

    useSessionStore.getState().appendTranscript(first);
    useSessionStore.getState().appendTranscript(second);

    expect(useSessionStore.getState().transcript).toEqual([first, second]);
  });

  it('retains internal events in state for orchestration and debugging', () => {
    const event: TranscriptEntry = {
      turn: 1,
      round: 1,
      by: 'orchestrator',
      name: 'Moderator',
      kind: 'round',
      text: 'Round 1 / 9',
    };

    useSessionStore.getState().appendTranscript(event);
    useSessionStore.getState().appendTranscript(event);

    expect(useSessionStore.getState().transcript).toEqual([event, event]);
  });
});
