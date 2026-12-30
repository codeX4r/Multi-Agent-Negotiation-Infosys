'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Mic, Square } from 'lucide-react';
import { getVoiceStatus, transcribeAudioClip, type VoiceScenario } from './voice-api';

interface VoiceMicButtonProps {
  scenarioId: string;
  disabled?: boolean;
  onTranscript: (text: string) => void;
  onError: (message: string) => void;
}

const MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mp4',
  'audio/ogg;codecs=opus',
];

function normalizeScenario(id: string): VoiceScenario {
  return id === 'job' || id === 'budget' ? id : 'vendor';
}

export function VoiceMicButton({
  scenarioId,
  disabled = false,
  onTranscript,
  onError,
}: VoiceMicButtonProps) {
  const [enabled, setEnabled] = useState(false);
  const [state, setState] = useState<'idle' | 'recording' | 'transcribing'>('idle');
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const mountedRef = useRef(true);

  const stopTracks = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void getVoiceStatus().then((status) => {
      if (mountedRef.current) setEnabled(status.enabled);
    });
    return () => {
      mountedRef.current = false;
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop();
      }
      stopTracks();
    };
  }, [stopTracks]);

  const handleClick = useCallback(async () => {
    if (state === 'transcribing') return;

    if (state === 'recording') {
      recorderRef.current?.stop();
      return;
    }

    if (typeof window === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onError('Voice recording is not supported in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];

      const mimeType = MIME_CANDIDATES.find(
        (type) => typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(type),
      );
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };

      recorder.onstop = () => {
        stopTracks();
        const blobType = recorder.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: blobType });
        chunksRef.current = [];
        recorderRef.current = null;

        if (!mountedRef.current) return;
        if (blob.size < 256) {
          setState('idle');
          onError('Recording was too short. Try holding a bit longer.');
          return;
        }

        setState('transcribing');
        void transcribeAudioClip(blob, normalizeScenario(scenarioId))
          .then((text) => {
            if (!mountedRef.current) return;
            if (text) {
              onTranscript(text);
            } else {
              onError('No speech detected. Try again closer to the mic.');
            }
          })
          .catch((err: unknown) => {
            if (!mountedRef.current) return;
            onError(err instanceof Error ? err.message : 'Voice transcription failed.');
          })
          .finally(() => {
            if (mountedRef.current) setState('idle');
          });
      };

      recorder.start();
      setState('recording');
    } catch (err: unknown) {
      stopTracks();
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        onError('Microphone permission denied. Allow mic access in browser settings.');
      } else {
        onError('Could not start microphone recording.');
      }
      setState('idle');
    }
  }, [state, scenarioId, onTranscript, onError, stopTracks]);

  if (!enabled) return null;

  const isRecording = state === 'recording';
  const isBusy = state === 'transcribing';

  return (
    <button
      type="button"
      className={`btn sm ${isRecording ? '' : 'ghost'}`}
      onClick={() => void handleClick()}
      disabled={disabled || isBusy}
      aria-label={
        isRecording
          ? 'Stop recording and transcribe'
          : isBusy
            ? 'Transcribing audio'
            : 'Start voice input'
      }
      aria-pressed={isRecording}
      title={
        isRecording
          ? 'Click to stop and transcribe'
          : 'Push to talk (text goes into input box to review before sending)'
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
