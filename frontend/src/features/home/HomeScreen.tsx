'use client';

import { useEffect, useRef, useState } from 'react';
import { Brain, Bot, Users, Clock } from 'lucide-react';
import { useUIStore } from '@/stores/ui-store';
import { useConfigStore } from '@/stores/config-store';
import { useSessionStore } from '@/stores/session-store';
import { getScenario } from '@/engine/scenarios';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { SEAT_COLORS } from '@/engine/types';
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


interface SeatDemo {
  n: string;
  c: string;
  x: number;
  y: number;
}

const demoSeats: SeatDemo[] = [
  { n: 'Buyer',   c: SEAT_COLORS[0], x: 50, y: 84 },
  { n: 'Vendor',  c: SEAT_COLORS[1], x: 18, y: 26 },
  { n: 'Finance', c: SEAT_COLORS[2], x: 82, y: 26 },
];

const demoLines = [
  ['Our price is ₹12,00,000 for 30-day delivery.', '😤'],
  ['We could do ₹11.2L if delivery is 22 days?',   '🙂'],
  ['That fits the budget if payment is Net-45.',    '😌'],
  ['₹10.8L, 25 days, 12-month warranty. Deal?',    '😊'],
];

const demoPrices    = [1200000, 1120000, 1120000, 1080000];
const demoDeliveries = [30, 22, 22, 25];

export function HomeScreen() {
  const { setScreen, reducedMotion } = useUIStore();
  const heroTableRef = useRef<HTMLDivElement>(null);
  const [savedCount, setSavedCount] = useState<number | null>(null);

  // Hero table animation (matches HTML prototype: 2300ms bubble, 2700ms turn interval)
  useEffect(() => {
    const container = heroTableRef.current;
    if (!container || reducedMotion) return;

    let k = 0;
    let hideTimer: ReturnType<typeof setTimeout> | null = null;
    let nextTimer: ReturnType<typeof setTimeout> | null = null;

    const tick = () => {
      const i = k % 3;
      const seatEl = container.querySelector(`#hs${i}`);
      if (!seatEl) return;

      // Remove speaking from all seats
      container.querySelectorAll('.seat').forEach((s) => s.classList.remove('speaking'));
      seatEl.classList.add('speaking');

      // Update speech bubble and emoji face
      const bubble = seatEl.querySelector('.bubble');
      const face = seatEl.querySelector('.face');
      if (bubble && face) {
        bubble.textContent = demoLines[k % 4][0];
        bubble.classList.add('show');
        face.textContent = demoLines[k % 4][1];
      }

      // Update central offer card with bump animation
      const priceEl = container.querySelector('#hp');
      const deliveryEl = container.querySelector('#hd');
      const offerCard = container.querySelector('#herooffer') as HTMLElement | null;
      if (priceEl && deliveryEl && offerCard) {
        priceEl.textContent    = '₹' + demoPrices[k % 4].toLocaleString('en-IN');
        deliveryEl.textContent = demoDeliveries[k % 4] + ' days';
        offerCard.classList.remove('bump');
        void offerCard.offsetWidth;
        offerCard.classList.add('bump');
      }

      // Hide bubble after 2300ms
      hideTimer = setTimeout(() => {
        if (bubble) bubble.classList.remove('show');
      }, 2300);

      // Schedule next turn after 2700ms
      k++;
      nextTimer = setTimeout(tick, 2700);
    };

    // Initial delay of 800ms before first turn
    nextTimer = setTimeout(tick, 800);

    return () => {
      if (hideTimer) clearTimeout(hideTimer);
      if (nextTimer) clearTimeout(nextTimer);
    };
  }, [reducedMotion]);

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
        <div>
          <div className="eyebrow">
            <Brain size={14} style={{ marginRight: 8 }} />
            Negotiation training environment
          </div>
          <h1 className="heading" style={{ fontSize: 40 }}>Enter the arena</h1>
          <p className="sub">
            Set up a table of AI negotiators, each with their own goals, a private walk-away
            point and a personality. Watch them bargain, or take one of the seats yourself.
          </p>
          <div className="actions" style={{ marginTop: 6 }}>
            <Button className="primary" onClick={() => setScreen('mode')}>
              Start new negotiation
            </Button>
            <Button onClick={quickDemo}>Quick demo</Button>
            <Button className="ghost" onClick={openSaved}>
              Saved sessions <span className="pill" id="savedcount">{savedCount ?? '—'}</span>
            </Button>
          </div>
          <div className="spacer"></div>
          <div className="grid g3">
            <Card className="feat">
              <div>
                <Bot size={26} color="var(--cyan)" />
                <h3>AI vs AI</h3>
                <p className="mini">Watch agents trade, bluff and concede.</p>
              </div>
            </Card>
            <Card className="feat">
              <div>
                <Users size={26} color="var(--cyan)" />
                <h3>Human vs AI</h3>
                <p className="mini">Take a seat; your tone matters.</p>
              </div>
            </Card>
            <Card className="feat">
              <div>
                <Clock size={26} color="var(--cyan)" />
                <h3>Replay Lab</h3>
                <p className="mini">Scrub, fork and see their mind.</p>
              </div>
            </Card>
          </div>
        </div>

        {/* ── Hero table (animated preview — no dummy engine data) ── */}
        <Card className="card herotable" ref={heroTableRef} id="herotable">
          <div className="bigtable"></div>
          <div className="offercard" id="herooffer">
            <div className="hd"><span>OFFER ON TABLE</span><span>LIVE</span></div>
            <div className="tr"><span>Price</span><b id="hp">₹12,00,000</b></div>
            <div className="tr"><span>Delivery</span><b id="hd">30 days</b></div>
          </div>
          {demoSeats.map((d, i) => (
            <div
              key={i}
              className={`seat ${d.y < 40 ? 'top' : ''}`}
              id={`hs${i}`}
              style={{ left: `${d.x}%`, top: `${d.y}%` }}
            >
              <div className="bubble"></div>
              <div className="fig">
                <div className="ring"></div>
                <svg viewBox="0 0 92 96" style={{ width: '100%', height: '100%' }}>
                  <defs>
                    <linearGradient id={`fg${i}`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0" stopColor={d.c} />
                      <stop offset="1" stopColor={d.c + '88'} />
                    </linearGradient>
                  </defs>
                  <rect x="12" y="34" width="68" height="58" rx="16" fill="#0b1426" stroke="#ffffff18" />
                  <path d="M14 94 C14 66 28 54 46 54 C64 54 78 66 78 94 Z" fill={`url(#fg${i})`} />
                  <path d="M38 56 L46 70 L54 56" fill="#ffffff30" />
                  <circle cx="46" cy="24" r="21" fill={d.c} opacity="0.95" />
                  <circle cx="46" cy="24" r="21" fill={`url(#fg${i})`} opacity="0.4" />
                </svg>
                <div className="face">😐</div>
              </div>
              <div className="plate">
                <div className="nm">{d.n}</div>
              </div>
            </div>
          ))}
        </Card>
      </div>
    </section>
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
                  background: 'rgba(15, 23, 42, 0.55)',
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
