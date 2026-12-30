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

export function expressionFor(text: string, { label, p }: ToneResult, previous?: EmotionState) {
  // Normalize the classifier's scores, including its boost for emphatic punctuation.
  const total = p.warm + p.wary + p.firm + p.pushy;
  const known = label !== 'neutral' && total > 0;
  const valence = known ? (p.warm - p.pushy - p.wary / 2 - p.firm / 6) / total : 0;
  const emphasis = (text.match(/[!?]/g)?.length ?? 0) / Math.max(1, text.trim().split(/\s+/).length);
  const strength = known ? Math.min(1, (p.pushy + p.firm + p.warm / 2 + p.wary / 3) / total + emphasis) : 0;
  const v = known && previous ? (3 * valence + previous.v) / 4 : valence;
  const a = known && previous ? (3 * strength + previous.a) / 4 : strength;
  return {
    v, a,
    hist: [...(previous?.hist.slice(-19) ?? []), v],
    ahist: [...(previous?.ahist.slice(-19) ?? []), a],
  };
}

export function speechRate({ tone, emotion }: Statement) {
  if (!emotion || !tone || tone === 'neutral') return 1;
  // Keep pitch variation under one semitone so each voice stays recognizable.
  const { a, v } = emotion;
  const inflection = tone === 'wary' ? -.055 * Math.abs(v)
    : tone === 'firm' ? -.03 * a
    : tone === 'pushy' ? .05 * a
    : .04 * v * a;
  return 1 + inflection;
}

export function trackStatements(entries: TranscriptEntry[], participants: Set<string>) {
  const latest = new Map<string, Statement>();
  const messages = entries.map((entry): Statement => {
    if (!participants.has(entry.by) || !entry.text.trim() ||
        !['offer', 'accept', 'message', 'walk', 'breakdown'].includes(entry.kind)) return entry;

    const result = analyze(entry);
    const emotion = expressionFor(entry.text, result, latest.get(entry.by)?.emotion);
    const statement = { ...entry, tone: result.label, toneP: result.p, emotion };
    latest.set(entry.by, statement);
    return statement;
  });
  return { messages, latest };
}
