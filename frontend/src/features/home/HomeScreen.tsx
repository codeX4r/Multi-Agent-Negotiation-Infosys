'use client';

import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from './useReducedMotion';
import { ArrowDown, ArrowRight, History, Users, Layers, SlidersHorizontal, Scale, MessagesSquare, Mic, ChartNoAxesCombined, GitFork, FolderOpen, Settings } from 'lucide-react';
import type { ScrollTrigger } from 'gsap/ScrollTrigger';
type Runtime = typeof import('./scrollRuntime');
import './home.css';
import { useUIStore } from '@/stores/ui-store';
import dynamic from 'next/dynamic';
import { Button } from '@/components/ui/Button';
import { OfferPreview, type SeatCamera } from './OfferPreview';
import { afterPaint } from './afterPaint';

const SavedSessionsModal = dynamic(() => import('./SavedSessionsModal'), {
  loading: () => <p role="status">Loading saved sessions…</p>,
});

export function HomeScreen({ children }: { children: React.ReactNode }) {
  const setScreen = useUIStore(state => state.setScreen);
  const [runtime, setRuntime] = useState<Runtime>();
  const reduced = useUIStore(state => state.reducedMotion);
  const systemReduced = useReducedMotion();
  useEffect(() => {
    if (reduced || systemReduced || runtime) return;
    let active = true;
    const load = () => {
      detach();
      void import('./scrollRuntime').then(module => {
        if (active) setRuntime(module);
      }).catch(() => {
        if (active) document.getElementById('home')?.classList.add('static-story');
      });
    };
    const events = ['wheel', 'touchstart', 'keydown', 'scroll'];
    const detach = () => events.forEach(event => window.removeEventListener(event, load));
    if (window.scrollY > 0) load();
    else events.forEach(event => window.addEventListener(event, load, { passive: true }));
    return () => {
      active = false;
      detach();
    };
  }, [reduced, systemReduced, runtime]);

  const [savedCount, setSavedCount] = useState<number | null>(null);

  useEffect(() => afterPaint(async () => {
    try {
      const { countSessions } = await import('@/features/sessions/session-api');
      setSavedCount(await countSessions());
    } catch { /* A missing count should not prevent opening saved sessions. */ }
  }), []);

  const quickDemo = async () => {
    const ui = useUIStore.getState();
    const modules = await Promise.all([
      import('@/stores/config-store'), import('@/engine/scenarios'),
    ]).catch(() => null);
    if (!modules) {
      ui.showToast('Could not load the demo. Check your connection and try again.');
      return;
    }
    const [{ useConfigStore }, { getScenario }] = modules;
    if (useUIStore.getState().currentScreen !== 'home') return;
    const config = useConfigStore.getState();

    // Load the complete Vendor Pricing template.
    config.resetToTemplate(getScenario('vendor'));
    config.setMode('simulation');

    ui.setScreen('arena');
  };

  const openSaved = () => {
    useUIStore.getState().openModal(<SavedSessionsModal onDelete={() => setSavedCount(count => count === null ? null : Math.max(0, count - 1))} />, true);
  };

  return (
    <section id="home" className="screen active" data-scroll-ready={Boolean(runtime)}>
      <OfferStory runtime={runtime}>
        <div className="home-intro depth-4" data-depth="4">
          {children}
          <div className="actions">
            <Button variant="primary" onClick={quickDemo}>
              Quick demo <ArrowRight size={18} aria-hidden="true" />
            </Button>
            <Button onClick={openSaved}>
              <History size={17} aria-hidden="true" /> Saved sessions <span className="pill" id="savedcount">{savedCount ?? '—'}</span>
            </Button>
          </div>
          <span className="story-cue">
            <ArrowDown size={16} strokeWidth={1.75} aria-hidden="true" />
            Scroll to follow the negotiation
          </span>
        </div>

      </OfferStory>
      <FeatureGuide runtime={runtime} />
      <footer className="story-end">
        <h2>Your turn at the table.</h2>
        <Button variant="primary" onClick={() => setScreen('mode')}>
          Start new negotiation <ArrowRight size={18} aria-hidden="true" />
        </Button>
      </footer>
    </section>
  );
}

const features = [
  ['Quick demo, AI vs AI and Human vs AI', 'Jump into a vendor negotiation, watch AI agents bargain or take a seat. Use Mind Reveal in observer mode or get guidance from the Inner Voice coach as you play.'],
  ['Scenarios and custom tables', 'Negotiate vendor pricing, a job offer or a project budget. Filter by difficulty or design a custom scenario with 2–5 seats, up to five issues, limits and a backdrop.'],
  ['Roles, priorities and opening offers', 'Assign seats, tune personalities and skill levels, then choose who opens and set the terms. Check the briefing for your goals, constraints and best alternative to a deal.'],
  ['Events, pressure and mediation', 'Set the climate, event frequency, round limit and deadlock rules. Choose how much autonomy the orchestrator has to manage turns, introduce events, audit moves and mediate.'],
  ['Live offers and coaching', 'Follow the transcript and changing expressions. Make an offer, counter, accept or walk away. Track concessions, agreement likelihood and deadlock risk as the terms change.'],
  ['Voice input and playback', 'Speak your reply, then review and edit the text before sending. Use the speaker button to hear the other negotiators’ messages aloud.'],
  ['Outcome and deal analysis', 'Compare final terms, individual goals and joint scores. See where acceptable ranges overlap (ZOPA), whether both sides could do better (Pareto efficiency) and how your messages shaped the outcome.'],
  ['Replay Lab and alternate decisions', 'Scrub through rounds, switch perspectives and trace concessions. Fork a running local snapshot to try another move. Saved sessions and backend replays are read-only.'],
  ['Saved sessions and exports', 'Open previous negotiations, review transcripts and results, or delete old sessions. Download a PDF report, CSV files or structured JSON data.'],
  ['Appearance, motion and sound', 'Switch between light and dark themes, reduce motion or turn off expression sounds. Pause the live preview whenever you like.'],
];

const featureIcons = [Users, Layers, SlidersHorizontal, Scale, MessagesSquare, Mic, ChartNoAxesCombined, GitFork, FolderOpen, Settings];

function FeatureGuide({ runtime }: { runtime?: Runtime }) {
  const guide = useRef<HTMLElement>(null);
  const scroll = useRef<ScrollTrigger | null>(null);
  const reduced = useUIStore(state => state.reducedMotion);
  const systemReduced = useReducedMotion();
  const last = features.length - 1;

  useEffect(() => {
    if (!guide.current || reduced || systemReduced || !runtime) return;
    const { gsap } = runtime;
    const context = gsap.context(() => {
      const stage = guide.current!.querySelector<HTMLElement>('.guide-stage')!;
      const cards = gsap.utils.toArray<HTMLElement>('.guide-card');
      const timeline = gsap.timeline({
        defaults: { ease: 'none' },
        scrollTrigger: {
          trigger: guide.current, pin: stage, pinSpacing: false, scrub: 1,
          start: 'top top', end: 'bottom bottom', invalidateOnRefresh: true,
        },
      });
      scroll.current = timeline.scrollTrigger ?? null;
      timeline.to('.guide-rail', { xPercent: -100 * last, duration: last }, 0);
      const tilt = () => window.innerWidth <= 700 ? 5 : 18;
      cards.forEach((card, i) => {
        if (i) timeline.fromTo(card, { rotationY: () => -tilt(), z: -56, opacity: .56 },
          { rotationY: 0, z: 0, opacity: 1, duration: 1 }, i - 1);
        if (i < last) timeline.to(card, { rotationY: tilt, z: -56, opacity: .56, duration: 1 }, i);
      });
    }, guide);
    return () => {
      scroll.current = null;
      context.revert();
    };
  }, [reduced, systemReduced, last, runtime]);

  return (
    <section ref={guide} className="feature-guide" aria-labelledby="guide-title"
      style={{ '--steps': last } as React.CSSProperties}>
      <div className="guide-stage">
        <h2 id="guide-title">Explore the arena</h2>
        <div className="guide-rail">
          {features.map(([title, description], i) => {
            const Icon = featureIcons[i];
            return (
              <article key={title} className="guide-slot" tabIndex={0} onFocus={event => {
                const trigger = scroll.current;
                if (!trigger || !event.currentTarget.matches(':focus-visible')) return;
                window.scrollTo({ top: trigger.start + (trigger.end - trigger.start) * i / last, behavior: 'instant' });
              }}>
                <div className="guide-card">
                  <div aria-hidden="true"><Icon size={36} strokeWidth={1.5} /></div>
                  <h3>{title}</h3>
                  <p>{description}</p>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}

const chapters = [
  {
    mode: 'AI vs AI', title: 'The opening bid', price: 12, days: 30,
    speaker: 'Vendor', line: '₹12 lakh. We can deliver in 30 days.',
    copy: 'The vendor asks for ₹12 lakh with delivery in 30 days. Watch the buyer weigh two priorities. Which matters more, a lower price or an earlier delivery?'
  },
  {
    mode: 'Human vs AI', title: 'Your counteroffer', price: 11.2, days: 22,
    speaker: 'Finance', line: 'We need 45 days to pay.',
    copy: 'You offer ₹11.2 lakh for delivery in 22 days. Finance agrees on one condition. The vendor must give you 45 days to pay.'
  },
  {
    mode: 'Replay Lab', title: 'The turning point', price: 10.8, days: 25,
    speaker: 'Vendor', line: '₹10.8 lakh in 25 days, with a one-year warranty.',
    copy: 'The vendor drops to ₹10.8 lakh and adds a year of warranty, but needs 25 days to deliver. Replay the exchange. Was the saving worth three extra days?'
  },
] as const;

function OfferStory({ children, runtime }: { children: React.ReactNode; runtime?: Runtime }) {
  const root = useRef<HTMLDivElement>(null);
  const [chapter, setChapter] = useState(-1);
  const [seat] = useState<SeatCamera>(() => ({ progress: 0 }));
  const reduced = useUIStore(state => state.reducedMotion);
  const systemReduced = useReducedMotion();
  const overlay = useUIStore(state => Boolean(state.modal || state.drawer));

  useEffect(() => {
    if (reduced || systemReduced || overlay || !runtime) return;
    const { gsap, ScrollTrigger, Lenis } = runtime;
    const lenis = new Lenis({ autoRaf: false, lerp: 0.13, allowNestedScroll: true });
    const tick = (seconds: number) => lenis.raf(seconds * 1000);
    lenis.on('scroll', ScrollTrigger.update);
    gsap.ticker.add(tick);
    return () => {
      gsap.ticker.remove(tick);
      lenis.destroy();
    };
  }, [reduced, systemReduced, overlay, runtime]);

  useEffect(() => {
    if (!root.current || reduced || systemReduced || !runtime) return;
    const { gsap } = runtime;
    const context = gsap.context(() => {
      const stage = root.current!.querySelector<HTMLElement>('.table-stage')!;
      const steps = gsap.utils.toArray<HTMLElement>('.story-step');
      const bubbles = gsap.utils.toArray<HTMLElement>('.table-speech');
      const lines = gsap.utils.toArray<SVGPathElement>('.price-line');
      const tips = gsap.utils.toArray<SVGPathElement>('.price-tip');
      const points = gsap.utils.toArray<SVGGElement>('.price-point');
      const price = stage.querySelector<HTMLElement>('.bid-price')!;
      const days = stage.querySelector<HTMLElement>('.bid-days')!;
      const terms = { price: chapters[0].price, days: chapters[0].days };
      gsap.set('.story-step, .table-speech, .limit-reveal, #story-title, .price-plot', { autoAlpha: 1 });
      let active = -1;
      const timeline = gsap.timeline({
        defaults: { ease: 'none' },
        scrollTrigger: {
          trigger: root.current, pin: stage, pinSpacing: false, scrub: 1,
          start: 'top top', end: 'bottom bottom', refreshPriority: 1,
        },
        onUpdate() {
          const next = Math.min(chapters.length - 1, Math.floor(this.time() - .26));
          if (active !== next) {
            active = next;
            setChapter(next);
          }
        },
      });
      timeline.addLabel('seat', 0)
        .fromTo('.still-table', { scale: .89 }, { scale: 1, duration: .78 }, 0)
        .to(seat, { progress: 4, duration: 4, onUpdate: () => seat.invalidate?.() }, 0)
        .to('.home-intro', { autoAlpha: 0, y: -16, duration: .26 }, 0)
        .to('.table-role', { autoAlpha: 0, duration: .22 }, 0)
        .from('#story-title, .price-plot', { autoAlpha: 0, duration: .28 }, .24);
      chapters.forEach((beat, i) => {
        const start = i + .26;
        timeline.addLabel(beat.title, start)
          .from(steps[i], { autoAlpha: 0, y: 16, duration: .24 }, start)
          .from(bubbles[i], { autoAlpha: 0, y: 8, duration: .16 }, beat.speaker === 'Finance' ? 1.8 : start + .12)
          .fromTo('.bid-slip', { xPercent: i === 1 ? 0 : 23, yPercent: i === 1 ? 55 : -46, opacity: 0 },
            { xPercent: 0, yPercent: 0, opacity: 1, duration: .3, ease: 'power2.out', immediateRender: false }, start + .18)
          .from(points[i], { opacity: 0, duration: .14 }, start + (i ? .49 : .31))
          .to(steps[i], { autoAlpha: 0, y: -12, duration: .2 }, i + 1.04)
          .to(bubbles[i], { autoAlpha: 0, duration: .16 }, beat.speaker === 'Finance' ? 2.1 : i + 1.04);
        if (i) {
          const draw = { duration: .56, ease: 'sine.inOut' };
          timeline.fromTo(lines[i - 1], { attr: { 'stroke-dashoffset': 1 } },
            { attr: { 'stroke-dashoffset': 0 }, ...draw }, start)
            .from(tips[i - 1], { opacity: 0, duration: .04 }, start)
            .fromTo(tips[i - 1], { attr: { 'stroke-dashoffset': 0 } },
              { attr: { 'stroke-dashoffset': -1 }, ...draw }, start)
            .to(terms, {
              price: beat.price, days: beat.days, ...draw,
              onUpdate: () => {
                price.textContent = String(Math.round(terms.price * 10) / 10);
                days.textContent = String(Math.round(terms.days));
              },
            }, start);
        }
        if (i < 2) timeline.to('.bid-slip', { opacity: 0, duration: .12 }, i + 1.14);
      });
      timeline.addLabel('walk-away', 3.24)
        .from('.limit-reveal', { autoAlpha: 0, y: 12, duration: .21 }, 3.23)
        .from('.limit-card', { rotationY: -180, duration: .42, stagger: .08 }, 3.46)
        .to('.hero', { yPercent: -70, autoAlpha: 0, duration: .82 }, 4.18);
      return () => {
        price.textContent = String(chapters[0].price);
        days.textContent = String(chapters[0].days);
      };
    }, root);
    return () => {
      context.revert();
      setChapter(-1);
    };
  }, [reduced, systemReduced, seat, runtime]);

  return (
    <div ref={root} className="story-track">
      <div className="table-stage">
        <div className="hero">
          {children}
          <OfferPreview interactive={Boolean(runtime)} beats={chapters} chapter={chapter} seat={seat}>
            <figure className="price-plot" aria-hidden="true">
              <figcaption>Offer history <span>INR · lakh</span></figcaption>
              <svg viewBox="0 0 480 126" fill="none">
                <path d="M52 36H428 M52 68H428 M52 84H428" stroke="currentColor" opacity=".18" strokeDasharray="2 5" />
                {['M52 36 C144 36 148 68 240 68', 'M240 68 C332 68 336 84 428 84'].map(d => (
                  <g key={d} stroke="currentColor" strokeLinecap="round">
                    <path className="price-line" pathLength="1" d={d} strokeWidth="3" strokeDasharray="1 2" />
                    <path className="price-tip" pathLength="1" d={d} strokeWidth="8" strokeDasharray="0 2" />
                  </g>
                ))}
                {chapters.map(({ price, days }, i) => (
                  <g className="price-point" key={price} transform={`translate(${52 + i * 188} ${36 + (12 - price) * 40})`}>
                    <circle r="10" fill="currentColor" opacity=".16" />
                    <circle r="4" fill="currentColor" />
                    <text y="-14">₹{price}</text>
                    <text x={(1 - i) * 10} y="25">
                      {i === 1 ? 'Buyer' : 'Vendor'} · {days} days
                    </text>
                  </g>
                ))}
              </svg>
            </figure>
          </OfferPreview>
          <section className="offer-story" aria-labelledby="story-title">
            <h2 id="story-title"><ArrowDown size={17} aria-hidden="true" /> Inside a negotiation <span>Vendor contract</span></h2>
            {chapters.map(({ mode, title, copy }, i) => (
              <article className="story-step" key={mode} aria-current={chapter === i ? 'step' : undefined}>
                <span>0{i + 1} &nbsp; / &nbsp; {mode}</span>
                <h3>{title}</h3>
                <p>{copy}</p>
              </article>
            ))}
            <article className="limit-reveal">
              <h3>Their walk-away points</h3>
              <p>Demo limits for this negotiation</p>
              <div className="limit-pair">
                {['Vendor minimum', 'Buyer maximum'].map((role, i) => (
                  <div className="limit-slot" key={role}>
                    <div className="limit-card">
                      <div className="limit-back" aria-hidden="true">N</div>
                      <div className="limit-face"><span>{role}</span><strong>{i ? '₹11.5L' : '₹10.5L'}</strong></div>
                    </div>
                  </div>
                ))}
              </div>
              <p>At ₹10.8 lakh, the price works for both sides. Would you accept the extra three days?</p>
            </article>
          </section>
        </div>
      </div>
    </div>
  );
}
