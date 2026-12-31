'use client';

import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from '@/features/home/useReducedMotion';
import { useUIStore } from '@/stores/ui-store';

export type Mood = 'neutral' | 'thinking' | 'pleased' | 'annoyed';
type SceneComponent = typeof import('./TableScene').default;

function canUpgrade() {
  const { connection } = navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
  };
  if (new URLSearchParams(location.search).get('lite') === '1' || connection?.saveData ||
      ['slow-2g', '2g', '3g'].includes(connection?.effectiveType ?? '')) return false;
  const gl = document.createElement('canvas').getContext('webgl2');
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return Boolean(gl);
}

function Portrait({ mood, finance = false }: { mood: Mood; finance?: boolean }) {
  const skin = finance ? '#c98359' : '#f6c48b';
  return (
    <g transform={finance ? 'translate(523 146) rotate(8)' : 'translate(360 134)'}>
      <path d="M-62 91Q-62 28 0 30Q62 28 62 91" fill={finance ? '#bf563b' : '#39658b'} />
      <path d="M-20 38L0 81L20 38" fill="#fff0d9" />
      <g transform={mood === 'thinking' ? 'rotate(10)' : undefined}>
        <circle cy="-7" r="55" fill="#292330" />
        {finance && <circle cx="24" cy="-53" r="26" fill="#292330" />}
        <ellipse rx="51" ry="49" fill={skin} />
        <path d="M-53 0Q-60-64 0-62Q56-60 54-5Q27-18 14-33Q-5-14-53 0" fill="#292330" />
        {[-20, 20].map(x => <g key={x} transform={`translate(${x} 5)`}>
          <ellipse rx="4" ry="5" fill="#231f2b" />
          <path d="M-9 -11h18" stroke="#352430" strokeWidth="4" strokeLinecap="round"
            transform={`rotate(${mood === 'annoyed' ? -x : mood === 'thinking' ? 13 : 0})`} />
          {finance && <circle r="17" fill="none" stroke="#ffe0a4" strokeWidth="3" />}
        </g>)}
        <path d={`M-10 26 Q0 ${mood === 'pleased' ? 39 : mood === 'annoyed' ? 15 : 26} 10 26`}
          fill="none" stroke="#45292a" strokeWidth="4" strokeLinecap="round" />
      </g>
    </g>
  );
}

export type SeatCamera = { progress: number; invalidate?: () => void };
type StoryBeat = { price: number; days: number; speaker: 'Vendor' | 'Finance'; line: string };

export function OfferPreview({ beats, chapter, seat, children, interactive }: {
  interactive: boolean;
  beats: readonly StoryBeat[];
  chapter: number;
  seat: SeatCamera;
  children: React.ReactNode;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const reduced = useUIStore(state => state.reducedMotion);
  const systemReduced = useReducedMotion();
  const [visible, setVisible] = useState(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [Scene, setScene] = useState<SceneComponent>();
  const still = reduced || systemReduced || failed;
  const vendor: Mood = chapter < 0 ? 'neutral' : chapter === 1 ? 'thinking' : 'pleased';
  const finance: Mood = chapter < 0 ? 'neutral' : chapter === 0 ? 'annoyed' : chapter === 1 ? 'thinking' : 'pleased';

  useEffect(() => {
    if (!interactive || !visible || still || Scene) return;
    let cancelled = false;
    const upgrade = async () => {
      try {
        if (document.hidden || !canUpgrade()) return;
        const { default: TableScene } = await import('./TableScene');
        if (!cancelled) setScene(() => TableScene);
      } catch {
        if (!cancelled) setFailed(true);
      }
    };
    let idle: number | undefined;
    let timer: number | undefined;
    const schedule = () => {
      if (document.hidden || cancelled || document.readyState !== 'complete') return;
      document.removeEventListener('visibilitychange', schedule);
      if (window.requestIdleCallback) idle = window.requestIdleCallback(upgrade);
      else timer = window.setTimeout(upgrade, 200);
    };
    window.addEventListener('load', schedule, { once: true });
    document.addEventListener('visibilitychange', schedule);
    schedule();
    return () => {
      cancelled = true;
      window.removeEventListener('load', schedule);
      document.removeEventListener('visibilitychange', schedule);
      if (idle !== undefined) window.cancelIdleCallback(idle);
      window.clearTimeout(timer);
    };
  }, [interactive, visible, still, Scene]);

  useEffect(() => {
    if (still || !stage.current) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(stage.current);
    return () => observer.disconnect();
  }, [still]);

  return (
    <section className="buyer-table" aria-label="Vendor negotiation">
      <div className="buyer-scene" ref={stage} data-studio={ready && !still}>
        <svg className="still-table" aria-hidden="true" width="720" height="474" viewBox="0 0 720 474" data-hidden={ready && !still}>
          <defs>
            <radialGradient id="felt"><stop stopColor="#518e83" /><stop offset="1" stopColor="#103f43" /></radialGradient>
          </defs>
          <Portrait mood={vendor} /><Portrait mood={finance} finance />
          <ellipse cx="360" cy="304" rx="320" ry="103" fill="#142d36" />
          <ellipse cx="360" cy="287" rx="318" ry="100" fill="url(#felt)" stroke="#d4af7b" strokeWidth="6" />
          <ellipse cx="360" cy="287" rx="292" ry="87" stroke="#a7c6ae" fill="none" />
          <path d="M129 277l44-40 75 7-36 45z" fill="#fff1d9" stroke="#142d36" strokeWidth="6" />
          <path d="M167 258l40 4m-48 3 40 4m-29-17 40 4" stroke="#8e9d9e" strokeWidth="3" />
        </svg>
        {!still && Scene && (
          <Scene vendor={vendor} finance={finance} visible={visible} seat={seat}
            onReady={setReady} onFailure={setFailed} />
        )}
        <div className="table-role vendor">Vendor</div>
        <div className="table-role finance">Finance</div>
        {beats.map(({ speaker, line }) => (
          <div key={line} className="table-speech" data-speaker={speaker}>
            <strong>{speaker}</strong> {line}
          </div>
        ))}
        <div className="bid-anchor" hidden={chapter < 0 || reduced || systemReduced}>
          <div className="bid-slip">
            <small>{chapter === 1 ? 'Your offer' : 'Vendor offer'}</small>
            <strong>₹<span className="bid-price">{beats[0].price}</span>L · <span className="bid-days">{beats[0].days}</span> days</strong>
          </div>
        </div>
      </div>
      {children}
    </section>
  );
}
