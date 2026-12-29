'use client';

import { useEffect, useRef, useState } from 'react';
import { m, useReducedMotion, useScroll, useTransform } from 'framer-motion';
import { ArrowRight, Bot, Users, Clock, Pause, Play, History } from 'lucide-react';
import { gsap } from 'gsap';
import Image from 'next/image';
import negotiators from './negotiators.png';
import './home.css';
import { useUIStore } from '@/stores/ui-store';
import { useConfigStore } from '@/stores/config-store';
import { useSessionStore } from '@/stores/session-store';
import { getScenario } from '@/engine/scenarios';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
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


const demoSeats = ['Buyer', 'Vendor', 'Finance'];

const demoLines = [
  'Our price is ₹12,00,000 for 30-day delivery.',
  'We could do ₹11.2L if delivery is 22 days?',
  'That fits the budget if payment is Net-45.',
  '₹10.8L, 25 days, 12-month warranty. Deal?',
];

const demoPrices    = [1200000, 1120000, 1120000, 1080000];
const demoDeliveries = [30, 22, 22, 25];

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
      <div className="hero">
        <div className="home-intro depth-4" data-depth="4">
          <div className="eyebrow">
            Negotiation training environment
          </div>
          <h1 className="heading">Enter the <span>arena</span></h1>
          <p className="sub">
            Set up a table of AI negotiators, each with their own goals, a private walk-away
            point and a personality. Watch them bargain, or take one of the seats yourself.
          </p>
          <div className="actions">
            <Button variant="primary" onClick={() => setScreen('mode')}>
              Start new negotiation <ArrowRight size={18} aria-hidden="true" />
            </Button>
            <Button onClick={quickDemo}><Play size={15} aria-hidden="true" /> Quick demo</Button>
          </div>
          <Button variant="ghost" className="saved-link" onClick={openSaved}>
            <History size={17} aria-hidden="true" /> Saved sessions <span className="pill" id="savedcount">{savedCount ?? '—'}</span>
          </Button>
        </div>
        <OfferPreview />
      </div>
      <div className="grid g3 features">
        <Card className="feat">
          <Bot aria-hidden="true" />
          <div>
            <h2>AI vs AI</h2>
            <p className="mini">Watch agents trade, bluff and concede.</p>
          </div>
        </Card>
        <Card className="feat">
          <Users aria-hidden="true" />
          <div>
            <h2>Human vs AI</h2>
            <p className="mini">Take a seat; your tone matters.</p>
          </div>
        </Card>
        <Card className="feat">
          <Clock aria-hidden="true" />
          <div>
            <h2>Replay Lab</h2>
            <p className="mini">Scrub, fork and see their mind.</p>
          </div>
        </Card>
      </div>
    </section>
  );
}

function OfferPreview() {
  const reducedMotion = useUIStore(state => state.reducedMotion);
  const systemReducedMotion = useReducedMotion();
  const [paused, setPaused] = useState(false);
  const [visible, setVisible] = useState(false);
  const [turn, setTurn] = useState(0);
  const reduced = reducedMotion || systemReducedMotion;
  const line = turn % demoLines.length;
  const speaker = turn % demoSeats.length;
  const stage = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: stage, offset: ['start end', 'center center'] });
  const tilt = useTransform(scrollYProgress, [0, 1], [24, 12]);
  const price = demoPrices[line];
  const delivery = demoDeliveries[line];

  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const element = stage.current;
    if (reduced || paused || !visible || !element) return;
    const context = gsap.context(() => {
      gsap.fromTo('.offer-value',
        { y: 4, opacity: 0.55 },
        { y: 0, opacity: 1, duration: 0.24, stagger: 0.045, ease: 'power2.out' },
      );
    }, element);
    return () => context.revert();
  }, [price, delivery, reduced, paused, visible]);

  useEffect(() => {
    if (reduced || paused || !visible) return;
    const timer = setInterval(() => setTurn(current => current + 1), 2700);
    return () => clearInterval(timer);
  }, [paused, reduced, visible]);

  return (
    <Card className="herotable">
      <div className="demo-heading">
        <span>Offer on table</span>
        <span className="demo-status" data-live={!reduced && !paused}>{reduced ? 'Preview' : paused ? 'Paused' : 'Live preview'}</span>
      </div>
      <div id="herotable" className="demo-stage scene" ref={stage} data-speaker={speaker}>
        <div className="demo-floor depth-0" data-depth="0" aria-hidden="true" />
        <div className="demo-light depth-1" data-depth="1" aria-hidden="true" />
        <m.div className="demo-table-plane depth-2" data-depth="2" aria-hidden="true" style={{ rotateX: reduced || paused || !visible ? 12 : tilt }}>
          <div className="bigtable" />
        </m.div>
        <dl className="demo-offer depth-4" data-depth="4" id="herooffer">
          <div>
            <dt>Price</dt>
            <dd className="offer-value" id="hp">₹{price.toLocaleString('en-IN')}</dd>
          </div>
          <div>
            <dt>Delivery</dt>
            <dd className="offer-value" id="hd">{delivery} days</dd>
          </div>
        </dl>
        {demoSeats.map((name, i) => (
          <div key={name} id={`hs${i}`} className="demo-seat depth-3" data-depth="3" data-speaking={i === speaker}>
            <span className="demo-portrait" aria-hidden="true">
              <Image src={negotiators} alt="" sizes="264px" loading="eager" />
            </span>
            {name}
          </div>
        ))}
        <div className="demo-vignette depth-5" data-depth="5" aria-hidden="true" />
      </div>
      <div className="demo-dialogue depth-4" data-depth="4">
        <m.p
          key={turn}
          initial={reduced || !turn ? false : { opacity: 0, y: 3 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: reduced ? 0 : 0.16, ease: 'easeOut' }}
        >
          <strong>{demoSeats[speaker]}</strong> {demoLines[line]}
        </m.p>
        {!reduced && (
          <Button
            variant="ghost"
            onClick={() => setPaused(value => !value)}
            aria-label={paused ? 'Resume offer preview' : 'Pause offer preview'}
          >
            {paused ? <Play size={16} /> : <Pause size={16} />}
          </Button>
        )}
      </div>
    </Card>
  );
}

/* ── Saved Sessions Modal ── */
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
