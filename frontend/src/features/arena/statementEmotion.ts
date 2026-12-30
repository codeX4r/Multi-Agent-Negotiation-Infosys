import { toneModel } from '@/engine/tone-classifier';
import type { EmotionState, ToneResult, TranscriptEntry } from '@/engine/types';

export type Statement = TranscriptEntry & { emotion?: EmotionState };

// Streamed turns can arrive without scores. Reuse analysis when the transcript grows.
const scores = new WeakMap<TranscriptEntry, { text: string; result: ToneResult }>();

function analyze(entry: TranscriptEntry): ToneResult {
  const cached = scores.get(entry);
  if (cached?.text === entry.text) return cached.result;
  const result = toneModel.classify(entry.text);
  if (toneModel.model) scores.set(entry, { text: entry.text, result });
  return result;
}

export function trackStatements(entries: TranscriptEntry[], participants: Set<string>) {
  const latest = new Map<string, Statement>();
  const messages = entries.map((entry): Statement => {
    if (!participants.has(entry.by) || !entry.text.trim() ||
        !['offer', 'accept', 'message', 'walk', 'breakdown'].includes(entry.kind)) return entry;

    const { label, p } = analyze(entry);
    const previous = latest.get(entry.by)?.emotion;
    // Project the full tone distribution onto the engine's valence and arousal axes.
    // Unknown words have no sentiment evidence. Punctuation can boost the total above 1.
    const total = p.warm + p.wary + p.firm + p.pushy;
    const known = label !== 'neutral' && total > 0;
    const valence = known ? (p.warm - p.pushy - p.wary / 2 - p.firm / 6) / total : 0;
    const emphasis = (entry.text.match(/[!?]/g)?.length ?? 0) / Math.max(1, entry.text.split(/\s+/).length);
    const strength = known ? Math.min(1, (p.pushy + p.firm + p.warm / 2 + p.wary / 3) / total + emphasis) : 0;
    const v = previous ? (3 * valence + previous.v) / 4 : valence;
    const a = previous ? (3 * strength + previous.a) / 4 : strength;
    const emotion = {
      v, a,
      hist: [...(previous?.hist.slice(-19) ?? []), v],
      ahist: [...(previous?.ahist.slice(-19) ?? []), a],
    };
    const statement = { ...entry, tone: label, toneP: p, emotion };
    latest.set(entry.by, statement);
    return statement;
  });
  return { messages, latest };
}
