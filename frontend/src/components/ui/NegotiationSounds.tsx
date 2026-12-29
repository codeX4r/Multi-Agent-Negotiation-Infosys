'use client';

import { useEffect } from 'react';
import { toneModel } from '@/engine/tone-classifier';
import { useSessionStore } from '@/stores/session-store';
import { useUIStore } from '@/stores/ui-store';
import type { TranscriptEntry } from '@/engine/types';

// Quiet single tones with gentle fades keep expression feedback unobtrusive.
const cues = {
  warm: [560, 590, 0.1, 0.018],
  firm: [440, 430, 0.075, 0.016],
  wary: [490, 460, 0.11, 0.016],
  pushy: [420, 390, 0.09, 0.016],
  neutral: [520, 520, 0.065, 0.012],
  offer: [580, 610, 0.09, 0.02],
  accept: [620, 660, 0.13, 0.022],
  event: [540, 510, 0.11, 0.018],
  deadlock: [410, 380, 0.14, 0.02],
  deal: [660, 710, 0.18, 0.024],
  breakdown: [440, 390, 0.16, 0.018],
} as const;

function cueFor(entry: TranscriptEntry): keyof typeof cues | null {
  switch (entry.kind) {
    case 'deal': return 'deal';
    case 'breakdown':
    case 'walk': return 'breakdown';
    case 'deadlock': return 'deadlock';
    case 'event': return 'event';
    case 'accept': return 'accept';
  }
  if (entry.decision === 'walk') return 'breakdown';
  if (entry.decision === 'accept') return 'accept';
  if (entry.by === 'orchestrator' || !['offer', 'message'].includes(entry.kind)) return null;
  const tone = entry.tone ?? (entry.text.trim() ? toneModel.classify(entry.text).label : 'neutral');
  return tone === 'neutral' && entry.x ? 'offer' : tone;
}

export function NegotiationSounds() {
  useEffect(() => {
    let context: AudioContext | null = null;
    let lastPlayed = -Infinity;

    const silence = () => {
      const previous = context;
      context = null;
      if (previous && previous.state !== 'closed') void previous.close().catch(() => {});
    };
    const unlock = () => {
      if (!useUIStore.getState().soundEnabled || document.hidden || !window.AudioContext) return;
      try {
        context ??= new AudioContext();
        if (context.state === 'suspended') void context.resume().catch(() => {});
      } catch {
        silence();
      }
    };
    const unsubscribeSession = useSessionStore.subscribe((state, previous) => {
      const ui = useUIStore.getState();
      if (!ui.soundEnabled || ui.currentScreen !== 'arena' || document.hidden ||
          !context || context.state !== 'running' || state.transcript.length <= previous.transcript.length) return;
      const entry = state.transcript.at(-1);
      if (!entry) return;
      const cue = cueFor(entry);
      if (!cue) return;
      const terminal = cue === 'deal' || cue === 'breakdown' || cue === 'deadlock';
      if (!terminal && performance.now() - lastPlayed < 200) return;
      try {
        const [from, to, duration, volume] = cues[cue];
        const source = context.createOscillator();
        const gain = context.createGain();
        const now = context.currentTime;
        source.type = 'sine';
        source.frequency.setValueAtTime(from, now);
        source.frequency.exponentialRampToValueAtTime(to, now + duration);
        gain.gain.setValueAtTime(0, now);
        gain.gain.linearRampToValueAtTime(volume, now + 0.018);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + duration - 0.01);
        gain.gain.linearRampToValueAtTime(0, now + duration);
        source.connect(gain).connect(context.destination);
        source.onended = () => { source.disconnect(); gain.disconnect(); };
        source.start(now);
        source.stop(now + duration);
        lastPlayed = performance.now();
      } catch {
        silence();
      }
    });
    const unsubscribeUI = useUIStore.subscribe((state, previous) => {
      if (!state.soundEnabled || (previous.currentScreen === 'arena' && state.currentScreen !== 'arena' && state.currentScreen !== 'outcome')) silence();
    });
    const onVisibility = () => { if (document.hidden) silence(); };
    document.addEventListener('pointerdown', unlock);
    document.addEventListener('keydown', unlock);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      unsubscribeSession();
      unsubscribeUI();
      document.removeEventListener('pointerdown', unlock);
      document.removeEventListener('keydown', unlock);
      document.removeEventListener('visibilitychange', onVisibility);
      silence();
    };
  }, []);
  return null;
}
