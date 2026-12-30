'use client';

import { ReactNode, useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { ArrowLeft, CircleHelp, Moon, Save, Settings2, Sun } from 'lucide-react';
import { ToastContainer } from '@/components/ui/Toast';
import { Modal } from '@/components/ui/Modal';
import { Drawer } from '@/components/ui/Drawer';
import { AmbientCanvas } from '@/components/ui/AmbientCanvas';
import { NegotiationSounds } from '@/components/ui/NegotiationSounds';
import { afterPaint } from '@/features/home/afterPaint';
import { useUIStore } from '@/stores/ui-store';

export function Providers({ children }: { children: ReactNode }) {
  const [painted, setPainted] = useState(false);
  useEffect(() => afterPaint(() => setPainted(true)), []);
  const lightMode = useUIStore(state => state.lightMode);
  useEffect(() => {
    document.documentElement.dataset.theme = lightMode ? 'light' : 'dark';
  }, [lightMode]);
  const { ambientEnabled, soundEnabled, reducedMotion, tooltipsEnabled, setAmbientEnabled, setSoundEnabled, setReducedMotion, setTooltipsEnabled } = useUIStore(useShallow(state => ({
    ambientEnabled: state.ambientEnabled,
    soundEnabled: state.soundEnabled,
    reducedMotion: state.reducedMotion,
    tooltipsEnabled: state.tooltipsEnabled,
    setAmbientEnabled: state.setAmbientEnabled,
    setSoundEnabled: state.setSoundEnabled,
    setReducedMotion: state.setReducedMotion,
    setTooltipsEnabled: state.setTooltipsEnabled,
  })));
  useEffect(() => {
    document.body.classList.toggle('reduced', reducedMotion);
    document.body.classList.toggle('notips', !tooltipsEnabled);
  }, [reducedMotion, tooltipsEnabled]);

  return (
    <>
      <AmbientCanvas />
      <NegotiationSounds />
      <div className="app">
        <header className="top">
          <button type="button" className="brand" onClick={() => useUIStore.getState().setScreen('home')}>
            <span className="logo">N</span>
            <span>
              <strong>NEGOTIATION ARENA</strong>
              <small>Multi-agent negotiation simulator</small>
            </span>
          </button>
          <div className="stepper" id="stepper"></div>
          <div className="topright">
            <span className="pill live" id="enginepill" style={{ visibility: painted ? "visible" : "hidden" }} data-tip="Local negotiation engine and trained tone model">
              Engine ready
            </span>
            <button className="ibtn" aria-label="Back" data-tip="Back" onClick={() => useUIStore.getState().back()}><ArrowLeft size={18} aria-hidden="true" /></button>
            <button className="ibtn" aria-label="Help" data-tip="Help (?)" onClick={() => useUIStore.getState().openModal(<HelpModal />, true)}><CircleHelp size={18} aria-hidden="true" /></button>
            <button type="button" role="switch" className="theme-switch" aria-label="Light mode"
              aria-checked={lightMode} data-tip={lightMode ? 'Switch to dark mode' : 'Switch to light mode'}
              onKeyDown={event => { if (event.key === ' ') event.stopPropagation(); }}
              onClick={() => useUIStore.getState().setLightMode(!lightMode)}>
              <span aria-hidden="true"><Moon size={15} /><Sun size={16} /></span>
            </button>
            <button className="ibtn" aria-label="Settings" data-tip="Settings" onClick={() => useUIStore.getState().openDrawer('settings')}>
              <Settings2 size={18} aria-hidden="true" />
            </button>
            <button className="ibtn" aria-label="Save and exit" data-tip="Save and exit" onClick={async () => {
              const ui = useUIStore.getState();
              try {
                const [{ useSessionStore }, { useConfigStore }, { saveNegotiationSession }] = await Promise.all([
                  import('@/stores/session-store'), import('@/stores/config-store'), import('@/features/sessions/session-api'),
                ]);
                const { engineState, transcript, tableOffer, backendAnalytics } = useSessionStore.getState();
                const engineConfig = useConfigStore.getState().buildEngineConfig();
                if (!engineState || !engineConfig) {
                  ui.showToast('Start a negotiation first to save');
                  return;
                }
                const satisfaction: Record<string, number> = {};
                for (const a of engineState.agents) {
                  const lastEntry = [...engineState.uHist].reverse().find((entry) => entry.u?.[a.id] != null);
                  satisfaction[a.id] = lastEntry ? lastEntry.u[a.id] : 0;
                }
                await saveNegotiationSession({
                  scenario: engineConfig.scenario,
                  opener_personality: engineState.agents[0]?.personality ?? 'aggressive',
                  responder_personality: engineState.agents[1]?.personality ?? 'collaborative',
                  max_rounds: engineConfig.rounds,
                  config: null,
                  outcome: engineState.backendOutcome ?? (engineState.status === 'deal' ? 'deal' : 'breakdown'),
                  outcome_reason: engineState.endReason || 'Saved manually',
                  rounds: engineState.round,
                  final_terms: (tableOffer as Record<string, unknown> | null) ?? null,
                  satisfaction,
                  transcript: transcript as unknown as Array<Record<string, unknown>>,
                  analytics: (backendAnalytics as unknown as Record<string, unknown> | null) ?? null,
                  parties: engineState.agents.map((a) => ({
                    id: a.id,
                    role: a.name,
                    personality: a.personality,
                    skill: a.skill,
                  })),
                });
                ui.showToast('Session saved to MongoDB');
                ui.setScreen('home');
              } catch {
                ui.showToast('Could not save session');
              }
            }}>
              <Save size={18} aria-hidden="true" />
            </button>
          </div>
        </header>

        <main>{children}</main>

        <ToastContainer />
      </div>

      <Modal />
      <Drawer id="settings">
        <div className="grid">
          <label><input type="checkbox" checked={ambientEnabled} onChange={e => setAmbientEnabled(e.target.checked)} /> Ambient animation</label>
          <label><input type="checkbox" checked={soundEnabled} onChange={e => setSoundEnabled(e.target.checked)} /> Sound effects</label>
          <label><input type="checkbox" checked={reducedMotion} onChange={e => setReducedMotion(e.target.checked)} /> Reduce motion</label>
          <label><input type="checkbox" checked={tooltipsEnabled} onChange={e => setTooltipsEnabled(e.target.checked)} /> Show tooltips</label>
        </div>
      </Drawer>


    </>
  );
}

function HelpModal() {
  const { closeModal } = useUIStore.getState();

  return (
    <div>
      <h2>? Quick guide</h2>
      <div className="grid g2" style={{ marginTop: 10 }}>
        {[
          ['1', 'Mode', 'Simulation = watch AI vs AI. Practice = you take a seat.'],
          ['2', 'Scenario', '3 templates + Custom. Each has roles, goals, constraints and its own environment.'],
          ['3', 'Table', 'Drag roles onto chairs, click a chair for the full Role Card, tune climate and the Orchestrator.'],
          ['4', 'Briefing', 'Your private goals and walk-away, shown once.'],
          ['5', 'Arena', 'Offers land on the table; trust threads, emotion orbs and metrics update live.'],
          ['6', 'Outcome & Replay', 'Scores, concession timeline, turning points. Scrub, fork, see their mind.'],
        ].map(([n, t, d]) => (
          <div key={n} className="habit">
            <span className="dot" style={{ background: 'var(--blue)', width: 24, height: 24, fontSize: 11 }}>{n}</span>
            <span><b>{t}</b><br/>{d}</span>
          </div>
        ))}
      </div>
      <h3 style={{ marginTop: 14 }}>Reading the table</h3>
      <div className="grid g2">
        <div className="habit"><span></span><span>Face + orb: x = calm→agitated, y = negative→positive. Sparkline = valence over time.</span></div>
        <div className="habit"><span>〰</span><span>Trust threads: thick green = strong, thin dashed red = fraying.</span></div>
        <div className="habit"><span></span><span>Chips: tone (firm / warm / wary / pushy) and decision (countered / accepted / rejected).</span></div>
        <div className="habit"><span></span><span>Concession lines: value of the table offer per party; dashed = BATNA.</span></div>
      </div>
      <h3 style={{ marginTop: 14 }}>Shortcuts</h3>
      <p className="mini"><kbd>Space</kbd> play / pause, <kbd>N</kbd> next turn, <kbd>M</kbd> Mind Reveal, <kbd>Enter</kbd> send, <kbd>Esc</kbd> close, <kbd>?</kbd> help</p>
      <div className="actions"><button className="btn primary" onClick={closeModal}>Got it</button></div>
    </div>
  );
}
