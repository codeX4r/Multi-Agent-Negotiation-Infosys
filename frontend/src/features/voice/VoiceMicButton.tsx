'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Loader2, Mic, Square } from 'lucide-react';
import { buildVoiceStreamWsUrl, getVoiceStatus, type VoiceScenario } from './voice-api';

interface VoiceMicButtonProps {
  scenarioId: string;
  currentText?: string;
  /** Change this value to stop listening and discard anything not yet sent. */
  resetKey?: number;
  disabled?: boolean;
  onTranscriptChange?: (text: string) => void;
  onTranscript?: (text: string) => void;
  onFinish?: () => void;
  onSpeakingChange: (speaking: boolean) => void;
  onError: (message: string) => void;
}

function normalizeScenario(id: string): VoiceScenario {
  return id === 'job' || id === 'budget' ? id : 'vendor';
}

function floatTo16BitPCM(input: Float32Array): ArrayBuffer {
  const buffer = new ArrayBuffer(input.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < input.length; i += 1) {
    const sample = Math.max(-1, Math.min(1, input[i]));
    view.setInt16(i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  return buffer;
}

function joinParts(...parts: string[]): string {
  return parts
    .map((part) => part.trim())
    .filter(Boolean)
    .join(' ');
}

export function VoiceMicButton({
  scenarioId,
  currentText = '',
  resetKey = 0,
  disabled = false,
  onTranscriptChange,
  onTranscript,
  onFinish,
  onSpeakingChange,
  onError,
}: VoiceMicButtonProps) {
  const [enabled, setEnabled] = useState(false);
  const [state, setState] = useState<'idle' | 'connecting' | 'recording' | 'finishing'>('idle');

  // Keep latest callbacks in refs so ArenaScreen re-renders never tear down an active stream.
  const onTranscriptChangeRef = useRef(onTranscriptChange);
  const onTranscriptRef = useRef(onTranscript);
  const onFinishRef = useRef(onFinish);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    onTranscriptChangeRef.current = onTranscriptChange;
    onTranscriptRef.current = onTranscript;
    onFinishRef.current = onFinish;
    onErrorRef.current = onError;
  }, [onTranscriptChange, onTranscript, onFinish, onError]);

  const wsRef = useRef<WebSocket | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const gainRef = useRef<GainNode | null>(null);
  const finishTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const baseTextRef = useRef('');
  const finalizedRef = useRef('');
  const interimRef = useRef('');
  const sessionIdRef = useRef(0);
  const closingByUserRef = useRef(false);
  const mountedRef = useRef(true);

  const stopAudioCapture = useCallback(() => {
    if (processorRef.current) {
      onSpeakingChange(false);
      processorRef.current.onaudioprocess = null;
      try {
        processorRef.current.disconnect();
      } catch {
        // ignore
      }
      processorRef.current = null;
    }
    if (sourceRef.current) {
      try {
        sourceRef.current.disconnect();
      } catch {
        // ignore
      }
      sourceRef.current = null;
    }
    if (gainRef.current) {
      try {
        gainRef.current.disconnect();
      } catch {
        // ignore
      }
      gainRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
  }, [onSpeakingChange]);

  const clearFinishTimer = useCallback(() => {
    if (finishTimerRef.current !== null) {
      clearTimeout(finishTimerRef.current);
      finishTimerRef.current = null;
    }
  }, []);

  const emitDraft = useCallback((finalOnly = false) => {
    const spoken = joinParts(finalizedRef.current, interimRef.current);
    const combined = joinParts(baseTextRef.current, spoken);
    if (onTranscriptChangeRef.current) {
      onTranscriptChangeRef.current(combined);
    } else if (finalOnly && spoken && onTranscriptRef.current) {
      onTranscriptRef.current(spoken);
    }
  }, []);

  const finalizeSession = useCallback(
    (focusInput: boolean) => {
      clearFinishTimer();
      stopAudioCapture();
      if (wsRef.current) {
        const ws = wsRef.current;
        wsRef.current = null;
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close();
        }
      }
      if (mountedRef.current) {
        setState('idle');
        if (focusInput) onFinishRef.current?.();
      }
    },
    [clearFinishTimer, stopAudioCapture],
  );

  // Mount/unmount only — never tied to inline parent callback props.
  useEffect(() => {
    mountedRef.current = true;
    void getVoiceStatus().then((status) => {
      if (mountedRef.current) setEnabled(status.enabled);
    });
    return () => {
      mountedRef.current = false;
      sessionIdRef.current += 1;
      finalizeSession(false);
    };
  }, [finalizeSession]);

  // The message was sent: stop listening so late transcripts cannot refill the box.
  const lastResetKeyRef = useRef(resetKey);
  useLayoutEffect(() => {
    if (lastResetKeyRef.current === resetKey) return;
    lastResetKeyRef.current = resetKey;
    sessionIdRef.current += 1;
    finalizedRef.current = '';
    interimRef.current = '';
    finalizeSession(false);
  }, [resetKey, finalizeSession]);

  const handleClick = useCallback(async () => {
    if (state === 'finishing') return;

    if (state === 'connecting' || state === 'recording') {
      closingByUserRef.current = true;
      const ws = wsRef.current;
      stopAudioCapture();
      if (ws && ws.readyState === WebSocket.OPEN) {
        setState('finishing');
        try {
          ws.send(JSON.stringify({ type: 'CloseStream' }));
        } catch {
          // ignore
        }
        clearFinishTimer();
        finishTimerRef.current = setTimeout(() => {
          emitDraft(true);
          finalizeSession(true);
        }, 1200);
      } else {
        emitDraft(true);
        finalizeSession(true);
      }
      return;
    }

    if (
      typeof window === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof WebSocket === 'undefined'
    ) {
      onErrorRef.current('Live voice input is not supported in this browser.');
      return;
    }

    const mySessionId = sessionIdRef.current + 1;
    sessionIdRef.current = mySessionId;
    closingByUserRef.current = false;
    baseTextRef.current = currentText;
    finalizedRef.current = '';
    interimRef.current = '';
    setState('connecting');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (!mountedRef.current || sessionIdRef.current !== mySessionId) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const audioCtx = new AudioCtx();
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume();
      }
      audioCtxRef.current = audioCtx;

      const wsUrl = buildVoiceStreamWsUrl(normalizeScenario(scenarioId), audioCtx.sampleRate);
      const ws = new WebSocket(wsUrl);
      ws.binaryType = 'arraybuffer';
      wsRef.current = ws;

      const source = audioCtx.createMediaStreamSource(stream);
      const processor = audioCtx.createScriptProcessor(2048, 1, 1);
      const muteGain = audioCtx.createGain();
      muteGain.gain.value = 0;

      sourceRef.current = source;
      processorRef.current = processor;
      gainRef.current = muteGain;

      let speaking = false;
      let lastSound = -Infinity;
      processor.onaudioprocess = (event) => {
        if (ws.readyState !== WebSocket.OPEN || sessionIdRef.current !== mySessionId) return;
        const channelData = event.inputBuffer.getChannelData(0);
        if (channelData.length === 0) return;
        ws.send(floatTo16BitPCM(channelData));
        // Hold through short pauses between words without re-rendering for every buffer.
        let energy = 0;
        for (let i = 0; i < channelData.length; i += 8) energy += channelData[i] ** 2;
        if (energy * 8 / channelData.length > 0.012 ** 2) lastSound = audioCtx.currentTime;
        const active = audioCtx.currentTime - lastSound < 0.35;
        if (active !== speaking) {
          speaking = active;
          onSpeakingChange(active);
        }
      };

      ws.onopen = () => {
        if (!mountedRef.current || sessionIdRef.current !== mySessionId) return;
        source.connect(processor);
        processor.connect(muteGain);
        muteGain.connect(audioCtx.destination);
        setState('recording');
      };

      ws.onmessage = (event) => {
        if (!mountedRef.current || sessionIdRef.current !== mySessionId) return;
        if (typeof event.data !== 'string') return;
        try {
          const payload = JSON.parse(event.data) as {
            type?: string;
            text?: string;
            is_final?: boolean;
            message?: string;
          };
          if (payload.type === 'transcript') {
            const snippet = (payload.text ?? '').trim();
            if (payload.is_final) {
              if (snippet) {
                finalizedRef.current = joinParts(finalizedRef.current, snippet);
              }
              interimRef.current = '';
            } else {
              interimRef.current = snippet;
            }
            emitDraft(false);
          } else if (payload.type === 'error') {
            onErrorRef.current(payload.message || 'Live voice transcription error.');
          }
        } catch {
          // ignore malformed frames
        }
      };

      ws.onerror = () => {
        if (!mountedRef.current || sessionIdRef.current !== mySessionId) return;
        onErrorRef.current('Could not connect to live voice stream.');
        finalizeSession(false);
      };

      ws.onclose = (event) => {
        if (!mountedRef.current || sessionIdRef.current !== mySessionId) return;
        if (!closingByUserRef.current && event.code !== 1000) {
          onErrorRef.current('Live voice stream ended unexpectedly.');
        }
        emitDraft(true);
        finalizeSession(true);
      };
    } catch (err: unknown) {
      stopAudioCapture();
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        onErrorRef.current('Microphone permission denied. Allow mic access in browser settings.');
      } else {
        onErrorRef.current('Could not start live microphone streaming.');
      }
      finalizeSession(false);
    }
  }, [state, currentText, scenarioId, stopAudioCapture, clearFinishTimer, emitDraft, finalizeSession, onSpeakingChange]);

  if (!enabled) return null;

  const isRecording = state === 'recording';
  const isBusy = state === 'connecting' || state === 'finishing';

  return (
    <button
      type="button"
      className={`btn sm ${isRecording ? '' : 'ghost'}`}
      onClick={() => void handleClick()}
      disabled={disabled || isBusy}
      aria-label={
        isRecording
          ? 'Stop live voice input'
          : state === 'connecting'
            ? 'Connecting microphone'
            : state === 'finishing'
              ? 'Finalizing transcript'
              : 'Start live voice input'
      }
      aria-pressed={isRecording}
      title={
        isRecording
          ? 'Listening live — words appear in the box as you speak. Click to stop.'
          : 'Speak live into the message box (review before hitting Send)'
      }
      style={
        isRecording
          ? {
              borderColor: '#f08b91',
              color: '#f08b91',
              flexShrink: 0,
            }
          : { flexShrink: 0 }
      }
    >
      {isBusy ? (
        <Loader2 size={15} className="animate-spin" />
      ) : isRecording ? (
        <Square size={14} />
      ) : (
        <Mic size={15} />
      )}
    </button>
  );
}
