'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Square, Volume2 } from 'lucide-react';
import {
  buildSpeechStreamUrl,
  getCachedSpeechUrl,
  getVoiceStatus,
  prefetchSpeechAudio,
  scheduleAutoPrefetch,
  setActivePlayingUrl,
} from './voice-api';

interface VoiceListenButtonProps {
  text: string;
  speakerId?: string;
  rate?: number;
  onSpeakerChange: (audio: HTMLAudioElement | null) => void;
}

let stopActivePlayback: (() => void) | null = null;

export function VoiceListenButton({ text, speakerId, rate = 1, onSpeakerChange }: VoiceListenButtonProps) {
  const [enabled, setEnabled] = useState(false);
  const [state, setState] = useState<'idle' | 'loading' | 'playing' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState('');
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const currentUrlRef = useRef<string | null>(null);
  const reqIdRef = useRef(0);
  const mountedRef = useRef(true);

  const cleanup = useCallback(() => {
    reqIdRef.current += 1;
    if (audioRef.current) {
      const audio = audioRef.current;
      audioRef.current = null;
      audio.onplaying = null;
      audio.onwaiting = null;
      audio.onpause = null;
      onSpeakerChange(null);
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    if (currentUrlRef.current) {
      setActivePlayingUrl(null);
      currentUrlRef.current = null;
    }
    if (mountedRef.current) {
      setState('idle');
    }
  }, [onSpeakerChange]);

  useEffect(() => {
    mountedRef.current = true;
    void getVoiceStatus().then((status) => {
      if (mountedRef.current) setEnabled(status.enabled);
    });
    return () => {
      mountedRef.current = false;
      if (stopActivePlayback === cleanup) {
        stopActivePlayback = null;
      }
      cleanup();
    };
  }, [cleanup]);

  useEffect(() => {
    if (!enabled) return;
    const trimmed = text.trim();
    if (!trimmed) return;
    scheduleAutoPrefetch(trimmed, speakerId);
  }, [enabled, text, speakerId]);

  const handleWarm = useCallback(() => {
    if (!enabled) return;
    const trimmed = text.trim();
    if (!trimmed || getCachedSpeechUrl(trimmed, speakerId)) return;
    void prefetchSpeechAudio(trimmed, speakerId);
  }, [enabled, text, speakerId]);

  const handleClick = useCallback(async () => {
    if (state === 'loading' || state === 'playing') {
      if (stopActivePlayback === cleanup) stopActivePlayback = null;
      cleanup();
      return;
    }

    const trimmed = text.trim();
    if (!trimmed) return;

    if (stopActivePlayback && stopActivePlayback !== cleanup) {
      stopActivePlayback();
    }
    stopActivePlayback = cleanup;

    const myReqId = reqIdRef.current + 1;
    reqIdRef.current = myReqId;
    setErrorMsg('');

    const cachedUrl = getCachedSpeechUrl(trimmed, speakerId);
    const targetUrl = cachedUrl ?? buildSpeechStreamUrl(trimmed, speakerId);
    currentUrlRef.current = targetUrl;
    setActivePlayingUrl(targetUrl);
    setState(cachedUrl ? 'playing' : 'loading');

    const audio = new Audio();
    audio.preload = 'auto';
    audio.src = targetUrl;
    audio.preservesPitch = rate === 1;
    audio.defaultPlaybackRate = audio.playbackRate = rate;
    audioRef.current = audio;

    audio.onplaying = () => {
      if (!mountedRef.current || reqIdRef.current !== myReqId) return;
      onSpeakerChange(audio);
      setState('playing');
    };
    audio.onwaiting = audio.onpause = () => {
      if (audioRef.current === audio) onSpeakerChange(null);
    };

    audio.onended = () => {
      if (stopActivePlayback === cleanup) stopActivePlayback = null;
      cleanup();
    };

    audio.onerror = () => {
      if (stopActivePlayback === cleanup) stopActivePlayback = null;
      if (!mountedRef.current || reqIdRef.current !== myReqId) return;
      cleanup();
      setErrorMsg('Audio stream failed — click to retry.');
      setState('error');
    };

    try {
      await audio.play();
    } catch (err: unknown) {
      if (stopActivePlayback === cleanup) stopActivePlayback = null;
      if (!mountedRef.current || reqIdRef.current !== myReqId) return;
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'AbortError') return;
      cleanup();
      setErrorMsg(err instanceof Error ? err.message : 'Could not start playback.');
      setState('error');
    }
  }, [state, text, speakerId, rate, cleanup, onSpeakerChange]);

  if (!enabled || !text.trim()) return null;

  const isPlaying = state === 'playing';
  const isLoading = state === 'loading';
  const isError = state === 'error';

  return (
    <button
      type="button"
      className="btn sm ghost"
      onMouseEnter={handleWarm}
      onFocus={handleWarm}
      onClick={() => void handleClick()}
      aria-label={
        isPlaying
          ? 'Stop audio playback'
          : isLoading
            ? 'Buffering audio'
            : 'Listen to message'
      }
      title={
        isError
          ? errorMsg || 'Audio playback failed — click to retry'
          : isPlaying
            ? 'Stop playback'
            : 'Read message aloud'
      }
      style={{
        marginLeft: 'auto',
        padding: '2px 7px',
        minHeight: 'unset',
        flexShrink: 0,
        color: isError ? '#f08b91' : undefined,
      }}
    >
      {isLoading ? (
        <Loader2 size={13} className="animate-spin" />
      ) : isPlaying ? (
        <Square size={12} />
      ) : (
        <Volume2 size={13} />
      )}
    </button>
  );
}
