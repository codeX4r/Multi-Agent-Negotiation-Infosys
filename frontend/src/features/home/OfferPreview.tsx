'use client';

import dynamic from 'next/dynamic';
import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'framer-motion';
import { useUIStore } from '@/stores/ui-store';

const Scene = dynamic(() => import('./TableScene'), { ssr: false });
const faces = { neutral: '😐', thinking: '🤔', pleased: '😊', annoyed: '😠' };
export type Mood = keyof typeof faces;

export type SeatCamera = { progress: number; invalidate?: () => void };
type StoryBeat = { price: number; days: number; speaker: 'Vendor' | 'Finance'; line: string };

export function OfferPreview({ beats, chapter, seat, children }: {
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
  const still = reduced || systemReduced || failed;
  const vendor: Mood = chapter < 0 ? 'neutral' : chapter === 1 ? 'thinking' : 'pleased';
  const finance: Mood = chapter < 0 ? 'neutral' : chapter === 0 ? 'annoyed' : chapter === 1 ? 'thinking' : 'pleased';

  useEffect(() => {
    if (still || !stage.current) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(stage.current);
    return () => observer.disconnect();
  }, [still]);

  return (
    <section className="buyer-table" aria-label="Vendor negotiation">
      <div className="buyer-scene" ref={stage}>
        {(!ready || still) && (
          <div className="still-table" aria-hidden="true">
            <span>{faces[vendor]}</span><span>{faces[finance]}</span>
          </div>
        )}
        {!still && (visible || ready) && (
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
        <div className="bid-slip">
          <small>{chapter === 1 ? 'Your offer' : 'Vendor offer'}</small>
          <strong>₹<span className="bid-price">{beats[0].price}</span>L · <span className="bid-days">{beats[0].days}</span> days</strong>
        </div>
      </div>
      {children}
    </section>
  );
}
