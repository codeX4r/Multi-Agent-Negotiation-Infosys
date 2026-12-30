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
}

export async function getVoiceStatus(): Promise<VoiceStatus> {
  try {
    const res = await fetch(`${API_BASE_URL}/api/v1/voice/status`, {
      cache: 'no-store',
    });
    if (!res.ok) {
      return { enabled: false, stt_model: 'nova-3', tts_model: 'aura-2', language: 'en-IN' };
    }
    return (await res.json()) as VoiceStatus;
  } catch {
    return { enabled: false, stt_model: 'nova-3', tts_model: 'aura-2', language: 'en-IN' };
  }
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
