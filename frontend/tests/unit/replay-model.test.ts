import { describe, expect, it } from 'vitest';
import { getScenario } from '@/engine/scenarios';
import type { TranscriptEntry } from '@/engine/types';
import type { StoredNegotiationSession } from '@/features/sessions/session-api';
import {
  buildSavedReplay,
  clampReplayTurn,
  getConcessionChanges,
  getPerspectiveEntry,
  getReplayEntriesAtTurn,
  getReplayRoundAtTurn,
  getReplayRoundMarkers,
} from '@/features/replay/replay-model';

const entries: TranscriptEntry[] = [
  { turn: 0, round: 1, by: 'orchestrator', name: 'Moderator', kind: 'round', text: 'Round begins.' },
  { turn: 1, round: 1, by: 'vendor', name: 'Vendor', kind: 'offer', text: 'Opening', x: { price: 120, delivery: 30 } },
  { turn: 1, round: 1, by: 'orchestrator', name: 'Moderator', kind: 'deadlock', text: 'Deadlock detected.' },
  { turn: 2, round: 1, by: 'buyer', name: 'You', kind: 'offer', text: 'Counter', x: { price: 110, delivery: 30 }, human: true },
  { turn: 3, round: 2, by: 'vendor', name: 'Vendor', kind: 'offer', text: 'Repeated terms', x: { price: 110, delivery: 30 } },
  { turn: 4, round: 2, by: 'finance', name: 'Finance', kind: 'accept', text: 'Accepted', rationale: 'Within budget.' },
];

describe('Replay Lab model', () => {
  it('clamps timeline navigation and includes all events through the selected turn', () => {
    expect(clampReplayTurn(-4, 4)).toBe(0);
    expect(clampReplayTurn(2.8, 4)).toBe(2);
    expect(clampReplayTurn(8, 4)).toBe(4);
    expect(getReplayEntriesAtTurn(entries, 1)).toHaveLength(3);
  });

  it('reports the latest visible round and perspective reasoning', () => {
    expect(getReplayRoundAtTurn(entries, 2)).toBe(1);
    expect(getReplayRoundAtTurn(entries, 4)).toBe(2);
    expect(getReplayRoundMarkers(entries)).toEqual([
      { round: 1, turn: 1 },
      { round: 2, turn: 3 },
    ]);
    expect(getPerspectiveEntry(entries, 'you', 4)?.text).toBe('Counter');
    expect(getPerspectiveEntry(entries, 'finance', 4)?.rationale).toBe('Within budget.');
    expect(getPerspectiveEntry(entries, 'vendor', 0)).toBeNull();
  });

  it('records only meaningful structured offer changes', () => {
    const changes = getConcessionChanges(entries, getScenario('vendor'), 4);
    expect(changes).toHaveLength(2);
    expect(changes[0]).toMatchObject({ kind: 'opening', speaker: 'Vendor' });
    expect(changes[1].changes).toEqual([
      { issueId: 'price', from: 120, to: 110 },
    ]);
  });

  it('normalizes saved transcripts, backend issue names, rounds, and empty history', () => {
    const saved = {
      id: 'saved-1',
      scenario: 'vendor',
      parties: [
        { id: 'buyer', role: 'Buyer', personality: 'collaborative', skill: 'skilled' },
        { id: 'vendor', role: 'Vendor', personality: 'aggressive', skill: 'skilled' },
      ],
      transcript: [
        { round: 1, speaker: 'Vendor', speaker_id: 'vendor', decision: 'open', message: 'Opening', offer: { price: 120, delivery_days: 25, warranty_months: 12, payment_days: 30 } },
        { round: 1, speaker: 'You', speaker_id: 'buyer', decision: 'counter', message: 'My counter', offer: { price: 110, delivery_days: 22, warranty_months: 18, payment_days: 45 } },
        { round: 2, speaker: 'Moderator', speaker_id: 'orchestrator', decision: 'message', message: 'Mediator recommendation: terms adjusted.', offer: { price: 108, delivery_days: 24, warranty_months: 18, payment_days: 45 } },
      ],
    } as StoredNegotiationSession;

    const replay = buildSavedReplay(saved);
    expect(replay.scenario.id).toBe('vendor');
    expect(replay.entries.map((entry) => entry.turn)).toEqual([1, 2, 2]);
    expect(replay.entries[0].x).toEqual({ price: 120, delivery: 25, warranty: 12, payment: 30 });
    expect(replay.entries[1].human).toBe(true);
    expect(replay.entries[2].kind).toBe('mediator_recommendation');
    expect(replay.perspectives).toContainEqual({ value: 'you', label: 'You' });
    expect(buildSavedReplay({ ...saved, transcript: [] }).entries).toEqual([]);
  });
});
