'use client';

import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'framer-motion';
import { ArrowDown, ArrowRight, Play, History, Users, Layers, SlidersHorizontal, Scale, MessagesSquare, ChartNoAxesCombined, GitFork, FolderOpen, Settings } from 'lucide-react';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
// @ts-ignore: CSS side-effect imports are handled by the frontend bundler.
import './home.css';
import { useUIStore } from '@/stores/ui-store';
import { useConfigStore } from '@/stores/config-store';
import { useSessionStore } from '@/stores/session-store';
import { getScenario } from '@/engine/scenarios';
import { Button } from '@/components/ui/Button';
import { OfferPreview, type SeatCamera } from './OfferPreview';
import { countSessions, getSessionSummaries, getSavedSession, type SessionSummary, deleteSession, type StoredNegotiationSession } from '@/features/sessions/session-api';
import {
  downloadSavedSessionExport,
  formatSavedTermLabel,
  formatSavedTermValue,
  formatSavedTermsInline,
  getSavedOutcomeLabel,
  getSavedScenarioTitle,
  type ExportFormat,
} from '@/lib/export';


export function HomeScreen() {
  const setScreen = useUIStore(state => state.setScreen);
  const [savedCount, setSavedCount] = useState<number | null>(null);

  useEffect(() => {
    const loadCount = async () => {
      try {
        setSavedCount(await countSessions());
      } catch { /* ignore */ }
    };
    void loadCount();
  }, []);

  /* ── Quick Demo ──
     Mirrors the prototype's quickDemo():
       sel = { mode:'simulation', scenario:'vendor' }
       draft = makeDraft('vendor')
       enterArena()
     We build the config from the vendor template, reset session, then
     navigate to 'arena'. The ArenaScreen auto-calls initialize() on mount
     when engineState is null, using the config we just set.
  */
  const quickDemo = () => {
    const ui = useUIStore.getState();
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
    <section id="home" className="screen active">
      <OfferStory>
        <div className="home-intro depth-4" data-depth="4">
          <div className="eyebrow">
            AI negotiation simulator
          </div>
          <h1 className="heading">What would you <span>offer?</span></h1>
          <p className="sub">
            Take a seat across from AI negotiators or watch them bargain.
            Each has a personality, a goal and a private walk-away point.
          </p>
          <div className="actions">
            <Button variant="primary" onClick={quickDemo}>
              Quick Demo <ArrowRight size={18} aria-hidden="true" />
            </Button>
            {/* <Button onClick={quickDemo}><Play size={15} aria-hidden="true" /> Quick demo</Button> */}
          </div>
          <Button variant="ghost" className="saved-link" onClick={openSaved}>
            <History size={17} aria-hidden="true" /> Saved sessions <span className="pill" id="savedcount">{savedCount ?? '—'}</span>
          </Button>
        </div>

      </OfferStory>
      <FeatureGuide />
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
  ['Outcome and deal analysis', 'Compare final terms, individual goals and joint scores. See where acceptable ranges overlap (ZOPA), whether both sides could do better (Pareto efficiency) and how your messages shaped the outcome.'],
  ['Replay Lab and alternate decisions', 'Scrub through rounds, switch perspectives and trace concessions. Fork a running local snapshot to try another move. Saved sessions and backend replays are read-only.'],
  ['Saved sessions and exports', 'Open previous negotiations, review transcripts and results, or delete old sessions. Download a PDF report, CSV files or structured JSON data.'],
  ['Appearance, motion and sound', 'Switch between light and dark themes, reduce motion or turn off expression sounds. Pause the live preview whenever you like.'],
];

const featureIcons = [Users, Layers, SlidersHorizontal, Scale, MessagesSquare, ChartNoAxesCombined, GitFork, FolderOpen, Settings];

function FeatureGuide() {
  const guide = useRef<HTMLElement>(null);
  const scroll = useRef<ScrollTrigger | null>(null);
  const reduced = useUIStore(state => state.reducedMotion);
  const systemReduced = useReducedMotion();
  const last = features.length - 1;

  useEffect(() => {
    if (!guide.current || reduced || systemReduced) return;
    gsap.registerPlugin(ScrollTrigger);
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
  }, [reduced, systemReduced, last]);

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
                  <div aria-hidden="true"><Icon size={36} strokeWidth={1.5} /> 0{i + 1}</div>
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

function OfferStory({ children }: { children: React.ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const [chapter, setChapter] = useState(-1);
  const [seat] = useState<SeatCamera>(() => ({ progress: 0 }));
  const reduced = useUIStore(state => state.reducedMotion);
  const systemReduced = useReducedMotion();
  const overlay = useUIStore(state => Boolean(state.modal || state.drawer));

  useEffect(() => {
    if (reduced || systemReduced || overlay) return;
    gsap.registerPlugin(ScrollTrigger);
    gsap.ticker.lagSmoothing(0);
    const lenis = new Lenis({ autoRaf: false, lerp: 0.13, allowNestedScroll: true });
    const tick = (seconds: number) => lenis.raf(seconds * 1000);
    lenis.on('scroll', ScrollTrigger.update);
    gsap.ticker.add(tick);
    return () => {
      gsap.ticker.remove(tick);
      lenis.destroy();
    };
  }, [reduced, systemReduced, overlay]);

  useEffect(() => {
    if (!root.current || reduced || systemReduced) return;
    gsap.registerPlugin(ScrollTrigger);
    const context = gsap.context(() => {
      const stage = root.current!.querySelector<HTMLElement>('.table-stage')!;
      const steps = gsap.utils.toArray<HTMLElement>('.story-step');
      const bubbles = gsap.utils.toArray<HTMLElement>('.table-speech');
      const lines = gsap.utils.toArray<SVGPathElement>('.price-line');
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
        .to('.bid-slip', { opacity: 0, duration: .14 }, .12)
        .to(seat, { progress: 1, duration: .78, onUpdate: () => seat.invalidate?.() }, 0)
        .to('.home-intro, .table-role', { autoAlpha: 0, y: -16, duration: .26 }, 0)
        .from('#story-title, .price-plot', { autoAlpha: 0, duration: .28 }, .24);
      chapters.forEach((beat, i) => {
        const start = i + .26;
        timeline.addLabel(beat.title, start)
          .from(steps[i], { autoAlpha: 0, y: 16, duration: .24 }, start)
          .from(bubbles[i], { autoAlpha: 0, y: 8, duration: .2 }, start + .12)
          .fromTo('.bid-slip', { yPercent: i === 1 ? 95 : -65, opacity: 0 },
            { yPercent: 0, opacity: 1, duration: .32, immediateRender: false }, start)
          .from(points[i], { opacity: 0, duration: .14 }, start + .31)
          .to(steps[i], { autoAlpha: 0, y: -12, duration: .2 }, i + 1.04)
          .to(bubbles[i], { autoAlpha: 0, duration: .18 }, i + 1.04);
        if (i) {
          timeline.from(lines[i - 1], { strokeDashoffset: 1, duration: .4 }, start)
            .to(terms, {
              price: beat.price, days: beat.days, duration: .36,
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
  }, [reduced, systemReduced, seat]);

  return (
    <div ref={root} className="story-track">
      <div className="table-stage">
        <div className="hero">
          {children}
          <OfferPreview beats={chapters} chapter={chapter} seat={seat}>
            <figure className="price-plot" aria-hidden="true">
              <figcaption>Offer history <span>INR · lakh</span></figcaption>
              <svg viewBox="0 0 480 126" fill="none">
                <path d="M52 36H428 M52 68H428 M52 84H428" stroke="currentColor" opacity=".18" strokeDasharray="2 5" />
                <path className="price-line" pathLength="1" d="M52 36 C144 36 148 68 240 68" />
                <path className="price-line" pathLength="1" d="M240 68 C332 68 336 84 428 84" />
                {chapters.map(({ price }, i) => (
                  <g className="price-point" key={price} transform={`translate(${52 + i * 188} ${36 + (12 - price) * 40})`}>
                    <circle r="10" fill="currentColor" opacity=".16" />
                    <circle r="4" fill="currentColor" />
                    <text y="-14">₹{price}</text>
                    <text y="27">{i === 1 ? 'Buyer' : 'Vendor'}</text>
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

function SavedSessionExportStrip({
  onPick,
  onCancel,
}: {
  onPick: (format: ExportFormat) => void;
  onCancel: () => void;
}) {
  return (
    <div
      className="row"
      style={{
        gap: 6,
        flexWrap: 'wrap',
        marginTop: 8,
        paddingTop: 8,
        borderTop: '1px solid rgba(148, 163, 184, 0.2)',
        width: '100%',
        alignItems: 'center',
      }}
    >
      <span className="mini" style={{ marginRight: 4 }}>Export format:</span>
      <Button className="btn sm primary" onClick={() => onPick('pdf')}>PDF</Button>
      <Button className="btn sm" onClick={() => onPick('csv')}>CSV (3 files)</Button>
      <Button className="btn sm" onClick={() => onPick('json')}>JSON</Button>
      <Button className="btn sm ghost" onClick={onCancel}>Cancel</Button>
    </div>
  );
}

function getVisibleSavedTranscript(
  entries: Array<Record<string, unknown>>,
  showSystemLogs: boolean,
): Array<Record<string, unknown>> {
  if (showSystemLogs) return entries;
  return entries.filter((entry) => {
    const kind = typeof entry.kind === 'string' ? entry.kind : '';
    if (kind === 'turn_assignment' || kind === 'system') return false;
    return true;
  });
}

function SavedSessionsModal({ onDelete }: { onDelete: () => void }) {
  const { closeModal, showToast } = useUIStore();
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const active = useRef(false);
  const [selected, setSelected] = useState<StoredNegotiationSession | null>(null);
  const [view, setView] = useState<'list' | 'review' | 'transcript'>('list');
  const [exportTargetId, setExportTargetId] = useState<string | null>(null);
  const [showSystemLogs, setShowSystemLogs] = useState(false);

  useEffect(() => {
    active.current = true;
    void loadSessions(0);
    return () => { active.current = false; };
  }, []);

  async function loadSessions(skip: number) {
    setOffset(skip);
    setLoadError(false);
    setLoading(true);
    try {
      const data = await getSessionSummaries(skip, 51);
      setHasMore(data.length > 50);
      setSessions(data.slice(0, 50));
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }

  const delSaved = async (sessionId: string) => {
    try {
      await deleteSession(sessionId);
      if (exportTargetId === sessionId) setExportTargetId(null);
      showToast('Session deleted');
      onDelete();
      await loadSessions(sessions.length === 1 ? Math.max(0, offset - 50) : offset);
    } catch {
      showToast('Could not delete');
    }
  };

  async function withSession(id: string, action: (session: StoredNegotiationSession) => void) {
    setLoading(true);
    try {
      const session = await getSavedSession(id);
      if (active.current) action(session);
    } catch {
      if (active.current) showToast('Could not open saved session. Try again.');
    } finally {
      if (active.current) setLoading(false);
    }
  }

  const openSessionView = (session: StoredNegotiationSession, nextView: 'review' | 'transcript') => {
    setSelected(session);
    setView(nextView);
    setExportTargetId(null);
  };

  const openReplay = (session: StoredNegotiationSession) => {
    const replay = useSessionStore.getState();
    replay.setReplaySession(session);
    replay.setReplayTurn(0);
    replay.setReplayPlaying(false);
    replay.setForkedFrom(null);
    closeModal();
    useUIStore.getState().setScreen('replay');
  };

  const backToList = () => {
    setSelected(null);
    setView('list');
    setExportTargetId(null);
  };

  const handleExport = (session: StoredNegotiationSession, format: ExportFormat) => {
    try {
      downloadSavedSessionExport(session, format);
      setExportTargetId(null);
      showToast(
        format === 'csv'
          ? 'Exported CSV files (transcript, offers, summary)'
          : `Exported ${format.toUpperCase()} report`,
      );
    } catch {
      showToast(`Could not export ${format.toUpperCase()}`);
    }
  };

  if (selected && view === 'transcript') {
    const visibleEntries = getVisibleSavedTranscript(selected.transcript ?? [], showSystemLogs);
    const totalEntries = selected.transcript?.length ?? 0;
    const isExportOpen = exportTargetId === selected.id;

    return (
      <div>
        <h2>{getSavedScenarioTitle(selected.scenario)} — Transcript</h2>
        <p className="mini">
          {new Date(selected.created_at).toLocaleString()} · {getSavedOutcomeLabel(selected.outcome)} ·{' '}
          {selected.rounds} round(s) · {visibleEntries.length} of {totalEntries} entries
        </p>

        <label
          className="mini"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            marginTop: 8,
            cursor: 'pointer',
          }}
        >
          <input
            type="checkbox"
            checked={showSystemLogs}
            onChange={(e) => setShowSystemLogs(e.target.checked)}
          />
          Show turn &amp; system logs
        </label>

        <div
          style={{
            marginTop: 10,
            maxHeight: '50vh',
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            paddingRight: 4,
          }}
        >
          {visibleEntries.length > 0 ? visibleEntries.map((entry, idx) => {
            const round = typeof entry.round === 'number' ? entry.round : null;
            const speaker = String(entry.speaker ?? entry.name ?? entry.speaker_id ?? 'Participant');
            const decision = String(entry.decision ?? entry.action ?? '').trim();
            const message = String(entry.message ?? entry.text ?? '').trim();
            const reasoning = String(entry.reasoning ?? entry.rationale ?? '').trim();
            const offerLine = formatSavedTermsInline(
              selected.scenario,
              entry.offer as Record<string, unknown> | null | undefined,
            );
            const utilityVal = typeof entry.utility === 'number' && Number.isFinite(entry.utility)
              ? Math.round(entry.utility * 100)
              : null;

            return (
              <div
                key={`${idx}-${speaker}-${round ?? 'na'}`}
                style={{
                  border: '1px solid rgba(148, 163, 184, 0.22)',
                  borderRadius: 10,
                  padding: '10px 12px',
                  background: 'var(--saved-entry, rgba(15, 23, 42, 0.55))',
                }}
              >
                <div
                  className="row"
                  style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap', marginBottom: 4 }}
                >
                  {round !== null && <span className="pill">R{round}</span>}
                  <b>{speaker}</b>
                  {decision && decision !== 'message' && (
                    <span className="pill info" style={{ textTransform: 'uppercase' }}>{decision}</span>
                  )}
                  {utilityVal !== null && entry.speaker_id !== 'orchestrator' && decision !== 'message' && (
                    <span className="mini" style={{ marginLeft: 'auto' }}>Utility {utilityVal}%</span>
                  )}
                </div>
                <div style={{ fontSize: 13, lineHeight: 1.45, whiteSpace: 'pre-wrap' }}>
                  {message || <span className="mini">No message text saved.</span>}
                </div>
                {offerLine && (
                  <p className="mini" style={{ marginTop: 6, marginBottom: 0 }}>
                    <b>Offer:</b> {offerLine}
                  </p>
                )}
                {reasoning && (
                  <p className="mini" style={{ marginTop: 4, marginBottom: 0, opacity: 0.85 }}>
                    <b>Reasoning:</b> {reasoning}
                  </p>
                )}
              </div>
            );
          }) : (
            <div className="note info">No transcript messages were saved for this session.</div>
          )}
        </div>

        {isExportOpen && (
          <SavedSessionExportStrip
            onPick={(fmt) => handleExport(selected, fmt)}
            onCancel={() => setExportTargetId(null)}
          />
        )}

        <div className="actions" style={{ marginTop: 14, flexWrap: 'wrap' }}>
          <Button onClick={backToList}>← Back to list</Button>
          <Button onClick={() => setView('review')}>Review summary</Button>
          <Button onClick={() => setExportTargetId(isExportOpen ? null : selected.id)}>Export</Button>
          <Button className="primary" onClick={closeModal}>Close</Button>
        </div>
      </div>
    );
  }

  if (selected && view === 'review') {
    const isExportOpen = exportTargetId === selected.id;
    return (
      <div>
        <h2>{getSavedScenarioTitle(selected.scenario)}</h2>
        <p className="mini">
          {new Date(selected.created_at).toLocaleString()} ·{' '}
          {getSavedOutcomeLabel(selected.outcome)} · {selected.rounds} round(s)
        </p>
        {selected.outcome_reason && <p className="mini" style={{ marginTop: 4 }}>{selected.outcome_reason}</p>}
        {selected.final_terms && Object.keys(selected.final_terms).length > 0 && (
          <div style={{ marginTop: 12 }}>
            <b>Final terms</b>
            <div className="savelist" style={{ marginTop: 6 }}>
              {Object.entries(selected.final_terms).map(([k, v]) => (
                <div key={k} className="sv">
                  <span>{formatSavedTermLabel(selected.scenario, k)}</span>
                  <b>{formatSavedTermValue(selected.scenario, k, v)}</b>
                </div>
              ))}
            </div>
          </div>
        )}
        {selected.satisfaction && Object.keys(selected.satisfaction).length > 0 && (
          <div style={{ marginTop: 12 }}>
            <b>Party satisfaction</b>
            <div className="savelist" style={{ marginTop: 6 }}>
              {Object.entries(selected.satisfaction).map(([k, v]) => (
                <div key={k} className="sv">
                  <span>{k}</span>
                  <b>{Math.round(Number(v) * 100)}%</b>
                </div>
              ))}
            </div>
          </div>
        )}

        {isExportOpen && (
          <SavedSessionExportStrip
            onPick={(fmt) => handleExport(selected, fmt)}
            onCancel={() => setExportTargetId(null)}
          />
        )}

        <div className="actions" style={{ marginTop: 14, flexWrap: 'wrap' }}>
          <Button onClick={backToList}>← Back to list</Button>
          <Button onClick={() => setView('transcript')}>Transcript</Button>
          <Button onClick={() => setExportTargetId(isExportOpen ? null : selected.id)}>Export</Button>
          <Button className="primary" onClick={closeModal}>Close</Button>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div>
        <h2>Saved sessions</h2>
        <p className="mini">Loading…</p>
        <div className="actions">
          <Button onClick={closeModal}>Close</Button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <h2>Saved sessions</h2>
      <p className="mini">Stored on the server.</p>
      <div className="savelist">
        {loadError ? (
          <div role="alert">Could not load saved sessions. <Button onClick={() => loadSessions(offset)}>Retry</Button></div>
        ) : sessions.length > 0 ? sessions.map((s) => {
          const isExportOpen = exportTargetId === s.id;
          const visibleCount = s.message_count;
          return (
            <div key={s.id} className="sv" style={{ flexWrap: 'wrap', gap: 8 }}>
              <div style={{ minWidth: 180, flex: 1 }}>
                <b>{getSavedScenarioTitle(s.scenario)}</b>
                <div className="mini">
                  {new Date(s.created_at).toLocaleString()} ·{' '}
                  {getSavedOutcomeLabel(s.outcome)} · {s.rounds} round(s) · {visibleCount} msg(s)
                </div>
              </div>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <Button className="btn sm primary" onClick={() => withSession(s.id, session => openSessionView(session, 'review'))}>
                  Review
                </Button>
                <Button className="btn sm" onClick={() => withSession(s.id, session => openSessionView(session, 'transcript'))}>
                  Transcript
                </Button>
                <Button className="btn sm" onClick={() => withSession(s.id, openReplay)}>
                  Replay
                </Button>
                <Button
                  className="btn sm"
                  onClick={() => setExportTargetId(isExportOpen ? null : s.id)}
                >
                  Export
                </Button>
                <Button className="btn sm ghost" onClick={() => delSaved(s.id)} aria-label="Delete session">
                  ✕
                </Button>
              </div>
              {isExportOpen && (
                <SavedSessionExportStrip
                  onPick={(fmt) => withSession(s.id, session => handleExport(session, fmt))}
                  onCancel={() => setExportTargetId(null)}
                />
              )}
            </div>
          );
        }) : (
          <div className="note info">No saved sessions yet. Negotiations are saved automatically after they complete.</div>
        )}
      </div>
      <div className="actions">
        {offset > 0 && <Button onClick={() => loadSessions(Math.max(0, offset - 50))}>Previous page</Button>}
        {!loadError && hasMore && <Button onClick={() => loadSessions(offset + 50)}>Next page</Button>}
        <Button onClick={closeModal}>Close</Button>
      </div>
    </div>
  );
}
