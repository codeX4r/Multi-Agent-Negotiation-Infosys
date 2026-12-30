const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL ??
  process.env.NEXT_PUBLIC_API_BASE_URL ??
  'http://127.0.0.1:8000'
)
  .replace(/\/api\/v1\/?$/, '')
  .replace(/\/+$/, '');

export type VoiceScenario = 'vendor' | 'job' | 'budget';

export interface VoiceStatus {
  enabled: boolean;
  stt_model: string;
  tts_model: string;
  language: string;
  streaming?: boolean;
}

const DEFAULT_STATUS: VoiceStatus = {
  enabled: false,
  stt_model: 'nova-3',
  tts_model: 'aura-2',
  language: 'en-IN',
  streaming: false,
};

const STATUS_TTL_MS = 15_000;
const MAX_CLIENT_AUDIO_CACHE = 60;
const MAX_AUTO_PREFETCH_BATCH = 2;

let cachedStatus: VoiceStatus | null = null;
let statusExpiresAt = 0;
let inFlightStatus: Promise<VoiceStatus> | null = null;

const audioBlobUrlCache = new Map<string, string>();
const inFlightPrefetches = new Map<string, Promise<string | null>>();
let activePlayingUrl: string | null = null;

let autoPrefetchTimer: ReturnType<typeof setTimeout> | null = null;
let autoPrefetchQueue: Array<{ key: string; text: string; speakerId?: string }> = [];

function makeSpeechCacheKey(text: string, speakerId?: string): string {
  return `${(speakerId ?? '').trim().toLowerCase()}::${text.trim().slice(0, 2000)}`;
}

export function setActivePlayingUrl(url: string | null): void {
  activePlayingUrl = url;
}

export function getCachedSpeechUrl(text: string, speakerId?: string): string | null {
  const key = makeSpeechCacheKey(text, speakerId);
  const url = audioBlobUrlCache.get(key) ?? null;
  if (url) {
    audioBlobUrlCache.delete(key);
    audioBlobUrlCache.set(key, url);
  }
  return url;
}

export async function getVoiceStatus(): Promise<VoiceStatus> {
  if (cachedStatus && Date.now() < statusExpiresAt) {
    return cachedStatus;
  }
  if (inFlightStatus) {
    return inFlightStatus;
  }

  inFlightStatus = (async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/api/v1/voice/status`, {
        cache: 'no-store',
      });
      if (!res.ok) return DEFAULT_STATUS;
      const status = (await res.json()) as VoiceStatus;
      cachedStatus = status;
      statusExpiresAt = Date.now() + STATUS_TTL_MS;
      return status;
    } catch {
      return DEFAULT_STATUS;
    } finally {
      inFlightStatus = null;
    }
  })();

  return inFlightStatus;
}

export function buildVoiceStreamWsUrl(scenario: VoiceScenario, sampleRate: number): string {
  const wsBase = API_BASE_URL.replace(/^http/i, 'ws');
  return `${wsBase}/api/v1/voice/stream?scenario=${encodeURIComponent(scenario)}&sample_rate=${Math.round(sampleRate)}`;
}

export function buildSpeechStreamUrl(text: string, speakerId?: string): string {
  const params = new URLSearchParams({ text: text.trim().slice(0, 2000) });
  if (speakerId) params.set('speaker_id', speakerId);
  return `${API_BASE_URL}/api/v1/voice/speak/stream?${params.toString()}`;
}

export function prefetchSpeechAudio(text: string, speakerId?: string): Promise<string | null> {
  const trimmed = text.trim();
  if (!trimmed || typeof window === 'undefined') return Promise.resolve(null);

  const key = makeSpeechCacheKey(trimmed, speakerId);
  const existingUrl = getCachedSpeechUrl(trimmed, speakerId);
  if (existingUrl) return Promise.resolve(existingUrl);

  const existingFlight = inFlightPrefetches.get(key);
  if (existingFlight) return existingFlight;

  const promise = (async () => {
    try {
      const res = await fetch(buildSpeechStreamUrl(trimmed, speakerId), {
        cache: 'force-cache',
      });
      if (!res.ok) return null;
      const blob = await res.blob();
      if (!blob.size) return null;

      const objectUrl = URL.createObjectURL(blob);
      audioBlobUrlCache.set(key, objectUrl);

      if (audioBlobUrlCache.size > MAX_CLIENT_AUDIO_CACHE) {
        for (const [oldKey, oldUrl] of audioBlobUrlCache) {
          if (audioBlobUrlCache.size <= MAX_CLIENT_AUDIO_CACHE) break;
          if (oldUrl === activePlayingUrl) continue;
          audioBlobUrlCache.delete(oldKey);
          URL.revokeObjectURL(oldUrl);
        }
      }
      return objectUrl;
    } catch {
      return null;
    } finally {
      inFlightPrefetches.delete(key);
    }
  })();

  inFlightPrefetches.set(key, promise);
  return promise;
}

/**
 * Batch same-tick bubble mounts so saved transcripts only auto-prefetch the
 * newest 2 messages, while every newly arriving round message warms immediately.
 */
export function scheduleAutoPrefetch(text: string, speakerId?: string): void {
  const trimmed = text.trim();
  if (!trimmed || typeof window === 'undefined') return;
  const key = makeSpeechCacheKey(trimmed, speakerId);
  if (audioBlobUrlCache.has(key) || inFlightPrefetches.has(key)) return;

  autoPrefetchQueue = autoPrefetchQueue.filter((item) => item.key !== key);
  autoPrefetchQueue.push({ key, text: trimmed, speakerId });
  if (autoPrefetchQueue.length > MAX_AUTO_PREFETCH_BATCH) {
    autoPrefetchQueue = autoPrefetchQueue.slice(-MAX_AUTO_PREFETCH_BATCH);
  }

  if (autoPrefetchTimer !== null) clearTimeout(autoPrefetchTimer);
  autoPrefetchTimer = setTimeout(() => {
    autoPrefetchTimer = null;
    const batch = autoPrefetchQueue;
    autoPrefetchQueue = [];
    for (const item of batch) {
      void prefetchSpeechAudio(item.text, item.speakerId);
    }
  }, 120);
}

export async function transcribeAudioClip(
  audioBlob: Blob,
  scenario: VoiceScenario,
): Promise<string> {
  const rawType = (audioBlob.type || 'audio/webm').split(';')[0].trim() || 'audio/webm';
  const res = await fetch(
    `${API_BASE_URL}/api/v1/voice/transcribe?scenario=${encodeURIComponent(scenario)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': rawType },
      body: audioBlob,
      cache: 'no-store',
    },
  );
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.detail ?? `Transcription failed (${res.status})`);
  }
  const data = (await res.json()) as { transcript?: string };
  return (data.transcript ?? '').trim();
}

export async function fetchSpeechAudio(
  text: string,
  speakerId?: string,
): Promise<Blob> {
  const res = await fetch(`${API_BASE_URL}/api/v1/voice/speak`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, speaker_id: speakerId ?? null }),
    cache: 'no-store',
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.detail ?? `Speech playback failed (${res.status})`);
  }
  return res.blob();
}
