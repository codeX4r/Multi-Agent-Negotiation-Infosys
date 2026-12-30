import { useEffect, useId, useRef } from 'react';
import type { EmotionState } from '@/engine/types';

// The speech service exposes voice presets through role aliases.
const portraits = [
  { voicePreset: 'engineering', skin: '#ffdaad', shadow: '#c67e56', hair: '#282034', jacket: '#25496a',
    cut: 'M20 49Q10 14 32 14C44 2 66 15 77 7Q77 16 71 19Q85 22 79 50L71 29Q48 37 29 29Z' },
  { voicePreset: 'vendor', skin: '#c98155', shadow: '#80412f', hair: '#241824', jacket: '#21605c',
    cut: 'M19 51Q10 46 14 36Q6 26 18 20Q16 10 30 11Q36 1 48 7Q58 0 68 11Q81 8 82 22Q94 26 85 39Q88 45 80 50L73 29Q65 34 59 27Q49 34 41 27Q32 33 26 28Z' },
  { voicePreset: 'finance', skin: '#ffe1c6', shadow: '#d99471', hair: '#682e2a', jacket: '#634368',
    cut: 'M18 58C8 19 30 4 53 9Q88 9 81 58L73 34Q62 34 55 21Q48 31 28 35Z' },
  { voicePreset: 'operations', skin: '#eeb083', shadow: '#a25639', hair: '#44445a', jacket: '#41496d',
    cut: 'M20 49Q9 15 38 13Q76 1 80 30L79 48L71 28Q45 20 28 32Z' },
  { voicePreset: 'marketing', skin: '#ab6446', shadow: '#72382a', hair: '#251a23', jacket: '#813f4a',
    cut: 'M20 50Q9 9 50 12Q91 9 80 50L72 30Q49 32 34 21L27 34Z' },
];

export function portraitForSeat(seat: number) {
  return portraits[seat % portraits.length];
}

// Coordinates for one eyebrow (mirrored), the eye opening and the mouth.
const expressions: Record<string, { brow: string; eye: number; mouth: string }> = {
  excited:     { brow: 'M-7 36Q0 29 7 35', eye: 5, mouth: 'M39 59Q50 62 61 59Q50 79 39 59Z' },
  content:     { brow: 'M-7 39Q0 35 7 38', eye: 0, mouth: 'M41 60Q50 70 59 60' },
  eager:       { brow: 'M-7 36Q0 32 7 36', eye: 5, mouth: 'M41 60Q50 66 59 59' },
  calm:        { brow: 'M-7 39Q0 37 7 39', eye: 3, mouth: 'M43 61Q50 64 57 61' },
  neutral:     { brow: 'M-7 39Q0 36 7 39', eye: 4, mouth: 'M43 62H57' },
  tense:       { brow: 'M-7 37Q0 36 7 40', eye: 4, mouth: 'M41 61Q50 59 59 61Q50 62 41 61Z' },
  irritated:   { brow: 'M-7 38Q0 41 7 42', eye: 2, mouth: 'M42 63Q50 63 58 60' },
  anxious:     { brow: 'M-7 40Q1 39 7 34', eye: 5, mouth: 'M44 64Q50 55 56 64Q50 62 44 64Z' },
  angry:       { brow: 'M-7 35Q0 41 7 43', eye: 3, mouth: 'M40 65Q50 55 60 65' },
  discouraged: { brow: 'M-7 42Q0 41 7 36', eye: 0, mouth: 'M42 65Q50 58 58 65' },
};

export function NegotiatorPortrait({ seat, mood, emotion, speaking, thinking, audio, reduced, statement }: {
  emotion?: EmotionState;
  seat: number; mood: string; speaking: boolean; thinking: boolean; audio?: HTMLAudioElement;
  reduced: boolean; statement?: string;
}) {
  const id = useId();
  const face = useRef<SVGGElement>(null);
  const lips = useRef<SVGPathElement>(null);
  const { skin, shadow, hair, jacket, cut } = portraitForSeat(seat);
  const { brow, eye, mouth } = expressions[mood] ?? expressions.neutral;
  const energy = emotion?.a ?? 0;
  const valence = emotion?.v ?? 0;
  const eyeHeight = thinking ? 4.5 : (eye || (mood === 'content' ? 3 : 2.5)) + energy * 1.1;
  const skinFill = `url(#${id})`;
  useEffect(() => {
    if (reduced || !face.current) return;
    const eyes = face.current.querySelectorAll('.portrait-eye');
    let timer: ReturnType<typeof setTimeout>;
    function scheduleBlink() {
      timer = setTimeout(() => {
        if (!document.hidden) {
          eyes.forEach(node => node.animate([
            { transform: 'scaleY(1)' },
            { transform: 'scaleY(.06)', offset: .38 },
            { transform: 'scaleY(.06)', offset: .52 },
            { transform: 'scaleY(1)' },
          ], { duration: 175, easing: 'ease-in-out' }));
        }
        scheduleBlink();
      }, 2400 + Math.random() * 3200);
    }
    scheduleBlink();
    return () => clearTimeout(timer);
  }, [reduced]);
  useEffect(() => {
    if (reduced || !statement || !face.current) return;
    const wary = mood === 'anxious' || mood === 'discouraged';
    const emphatic = mood === 'angry' || mood === 'tense' || mood === 'irritated';
    const movement = 1 + 2 * energy;
    const reaction = face.current.animate([
      { transform: 'none' },
      { transform: wary ? `translateY(${movement}px) rotate(${-2 * movement}deg)`
        : emphatic ? `translateY(${movement}px) scale(${1 + .035 * energy})`
        : `translateY(${-movement}px) rotate(${movement}deg)` },
      { transform: 'none' },
    ], { duration: emphatic ? 410 : 640, easing: 'ease-in-out' });
    return () => reaction.cancel();
  }, [reduced, statement, mood, energy]);

  useEffect(() => {
    const path = lips.current;
    if (!path || !speaking || reduced) return;
    // Meter a copy of the stream so animation cannot interrupt audio output.
    const media = audio as (HTMLAudioElement & { captureStream?: () => MediaStream }) | undefined;
    let stream: MediaStream | undefined;
    let context: AudioContext | undefined;
    let analyser: AnalyserNode | undefined;
    const samples = new Float32Array(1024);
    try {
      stream = media?.captureStream?.();
      if (stream?.getAudioTracks().length) {
        context = new AudioContext();
        const meter = context.createAnalyser();
        meter.fftSize = samples.length;
        context.createMediaStreamSource(stream).connect(meter);
        analyser = meter;
      }
    } catch {
      // Some browsers and cross-origin streams only expose playback timing.
    }
    const smile = ['excited', 'eager', 'content', 'calm'].includes(mood);
    const frown = ['angry', 'discouraged', 'anxious'].includes(mood);
    const corner = (smile ? 59 : frown ? 64 : 61) - valence;
    const center = (smile ? 64 : frown ? 58 : 61) + valence;
    let frame = 0;
    let opening = 0;
    function speak(now: number) {
      const time = audio?.currentTime ?? now / 1000;
      let level = .45 + .32 * Math.sin(time * 27) + .2 * Math.sin(time * 13);
      if (analyser && context?.state === 'running' && stream?.active) {
        analyser.getFloatTimeDomainData(samples);
        let energy = 0;
        for (const sample of samples) energy += sample * sample;
        level = Math.min(1, Math.sqrt(energy / samples.length) * 8);
      }
      opening += (level * (.78 + .34 * energy) - opening) * .48;
      const width = 9 - opening * 2;
      path?.setAttribute('d', `M${50-width} ${corner}Q50 ${center-opening*4} ${50+width} ${corner}Q50 ${center+opening*13} ${50-width} ${corner}Z`);
      frame = requestAnimationFrame(speak);
    }
    frame = requestAnimationFrame(speak);
    return () => {
      cancelAnimationFrame(frame);
      stream?.getTracks().forEach(track => track.stop());
      void context?.close().catch(() => undefined);
    };
  }, [speaking, reduced, audio, mood, valence, energy]);
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true">
      <defs>
        <clipPath id={`${id}-eye`}>
          <ellipse cy="48" rx="6" ry={eyeHeight} />
        </clipPath>
        <radialGradient id={id} cx=".42" cy=".34" r=".7">
          <stop stopColor={skin} /><stop offset="1" stopColor={shadow} />
        </radialGradient>
      </defs>
      <path fill={jacket} d="M6 104Q10 75 50 75T94 104Z" />
      <path fill="#fff6e9" d="M32 78L50 105 68 78Z" />
      <path fill={shadow} d="M40 67V80L50 88 60 80V67Z" />
      <path fill="var(--seat-color)" d="M28 80L39 75 50 103ZM72 80L61 75 50 103Z" />
      <g ref={face} style={{ transformOrigin: '50px 70px' }}>
      {seat === 2 && <path fill={hair} d="M17 37H83L88 78Q50 71 12 78Z" />}
      {seat === 4 && <circle cx="53" cy="14" r="14" fill={hair} />}
      <path fill={shadow} d="M25 45C12 37 13 61 25 58M75 45C88 37 87 61 75 58" />
      <rect x="21" y="14" width="58" height="63" rx="28" fill={skinFill} />
      <path fill={hair} d={cut} />
      <path stroke={shadow} strokeWidth="2.2" strokeLinecap="round" fill="none" d="M50 50L48 55H52" />
      {seat === 3 && <path fill="#ddd9d2" d="M21 48L29 32 20 35ZM79 48L71 30 80 35Z" />}
      {[36, 64].map(x => (
        <g key={x} transform={`translate(${x} 0)`} strokeLinecap="round">
          <path d={thinking ? (x === 36 ? 'M-7 39Q0 37 7 40' : 'M-7 37Q0 32 7 36') : brow}
            transform={`translate(0 ${thinking ? 0 : -energy * 1.7}) scale(${x < 50 ? 1 : -1} 1)`}
            stroke={hair} strokeWidth="3.4" fill="none" style={{ transition: reduced ? 'none' : 'd 220ms ease-out' }} />
          <g className="portrait-eye" style={{ transformOrigin: '0px 48px' }}>
            <ellipse cy="48" rx="6" ry={eyeHeight} fill="#fffaf3" />
            <g clipPath={`url(#${id}-eye)`}>
              <g style={{
                transform: thinking ? 'translate(2px, -1.5px)' : 'translate(var(--gaze-x, 0px), var(--gaze-y, 0px))',
                transition: reduced ? 'none' : 'transform 185ms ease-out',
              }}>
                <circle cy="48" r="3.5" fill="#241a25" />
                <circle cx="-1" cy="47" r="1" fill="white" />
              </g>
            </g>
            <path d={`M-6 48Q0 ${48 - 2 * eyeHeight} 6 48`} fill="none" stroke="#39222b" strokeWidth="1.4" />
          </g>
        </g>
      ))}
      <path key={speaking && !reduced ? 'speech' : 'rest'} ref={lips} d={thinking ? 'M45 62Q51 63 56 60' : mouth} stroke="#491d26" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"
        style={{ transformOrigin: '50px 61px', transform: thinking || speaking ? 'none' : `scaleY(${1 + Math.abs(valence) * .23})`,
          transition: reduced || speaking ? 'none' : 'd 180ms ease-out, transform 180ms ease-out' }}
        fill={(speaking && !reduced) || mouth.endsWith('Z') ? '#491d26' : 'none'} />
      {!thinking && mood === 'excited' && (!speaking || reduced) && <path d="M42 61Q50 63 58 61Q50 68 42 61" fill="white" />}
      </g>
    </svg>
  );
}
