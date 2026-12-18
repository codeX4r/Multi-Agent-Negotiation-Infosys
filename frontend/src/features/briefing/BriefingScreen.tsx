'use client';

import { ArrowLeft, ArrowRight } from 'lucide-react';
import { useUIStore } from '@/stores/ui-store';
import { useConfigStore } from '@/stores/config-store';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { fmtVal } from '@/engine/scenarios';
import { CLIMATES, BACKDROPS } from '@/engine/types';

export function BriefingScreen() {
  const { go } = useUIStore();
  const { draft, buildEngineConfig, getResolvedScenario } = useConfigStore();

  const scenario = draft.scenarioId ? getResolvedScenario(draft.scenarioId) : null;
  const prac = draft.mode === 'practice';

  // Build config for display
  const engineConfig = buildEngineConfig();
  const agents = engineConfig?.agents || [];
  const me = prac ? agents.find(a => a.human) : null;
  const cl = CLIMATES[draft.climate];

  const handleBack = () => {
    go('setup');
  };

  const handleEnterArena = () => {
    const config = useConfigStore.getState();
    const v = config.validate();
    if (v) {
      useUIStore.getState().showToast(v);
      return;
    }
    useUIStore.getState().setScreen('arena');
  };

  if (!scenario || !engineConfig) {
    return (
      <section id="briefing" className="screen active">
        <div className="eyebrow">Step 4 of 4</div>
        <h1 className="heading">Loading briefing...</h1>
      </section>
    );
  }

  return (
    <section id="briefing" className="screen active">
      <div className="eyebrow">Step 4 of 4</div>
      <h1 className="heading" id="brief-h">
        {prac ? 'Know your position' : 'Observer briefing'}
      </h1>
      <p className="sub" id="brief-sub">
        {prac
          ? 'Your private briefing is shown once here. In the arena it hides behind your seat, only you know it.'
          : 'You will watch. Each agent\'s private mind is sealed; peek with Mind Reveal inside the arena.'}
      </p>

      <div className="grid g2">
        <Card id="brief-private">
          {prac && me ? (
            <>
              <span className="pill live">PRIVATE, YOUR SIDE</span>
              <h3 style={{ marginTop: 12 }}>{me.name}, {me.title}</h3>
              <p className="mini">{me.persona}</p>

              <div className="metricline"><span>Primary goal</span></div>
              <div style={{ fontWeight: 700 }}>{me.goal}</div>

              <div className="metricline"><span>BATNA (walk-away)</span><strong>{Math.round(me.batnaU * 100)} / 100</strong></div>
              <div>{me.batnaText}</div>

              <div className="metricline"><span>Constraints</span></div>
              <div className="statline">
                {me.constraints.map((c, i) => <span key={i} className="pill">{c}</span>)}
              </div>

              <div className="metricline">
                <span>Your priorities</span>
                <span>hidden priority: <b>{scenario.issues.find(i => i.id === me.hidden)?.label || ''}</b></span>
              </div>

              {Object.entries(me.prefs)
                .filter(([, p]) => p.w > 0)
                .sort((a, b) => b[1].w - a[1].w)
                .map(([k, p]) => {
                  const is = scenario.issues.find(i => i.id === k);
                  const tot = Object.values(me.prefs).reduce((s, p) => s + p.w, 0) || 1;
                  return (
                    <div key={k} className="stance">
                      <span>{is?.label}</span>
                      <div>
                        <div className="bar" style={{ margin: 0 }}>
                          <span style={{ width: `${p.w / tot * 100}%` }}></span>
                        </div>
                        <div className="mini">best {fmtVal(is!, p.ideal)}, limit {fmtVal(is!, p.reserve)}</div>
                      </div>
                    </div>
                  );
                })}

              <div className="note info">
                Every offer gets a value score U from 0–100 for you. Accept only above your walk-away ({Math.round(me.batnaU * 100)}).
              </div>
            </>
          ) : (
            <>
              <span className="pill info">OBSERVER</span>
              <h3 style={{ marginTop: 12 }}>Parties at the table</h3>
              {agents.map((a) => (
                <div key={a.id} className="rolechip" style={{ margin: '8px 0' }}>
                  <div className="dot" style={{ background: a.color }}>{a.name[0]}</div>
                  <div style={{ flex: 1 }}>
                    <b>{a.name}</b> <span className="mini">· {a.title}</span>
                  </div>
                </div>
              ))}
            </>
          )}
        </Card>

        <Card>
          <h3>Session briefing</h3>
          <div id="brief-summary">
            {[
              ['Mode', prac ? 'Practice (Human vs AI)' : 'Simulation (AI vs AI)'],
              ['Scenario', scenario.name],
              ['Environment', BACKDROPS[draft.backdrop].name],
              ['Climate', cl.label],
              ['Rounds limit', draft.rounds],
            ].map(([k, v]) => (
              <div key={k} className="metricline">
                <span>{k}</span><strong>{v}</strong>
              </div>
            ))}
            <div className="metricline">
              <span>Objective</span><strong>{scenario.blurb}</strong>
            </div>
            <div className="metricline">
              <span>Participants</span>
            </div>
            <div className="statline" id="brief-participants">
              {agents.map((a) => (
                <span key={a.id} className="pill">
                  {a.human && prac ? 'You · ' : ''}{a.name} · {a.title}
                </span>
              ))}
            </div>
          </div>

          <div className="note">
            Other participants&apos; objectives and targets stay private. In Practice, only your own briefing is shown to you.
          </div>
        </Card>
      </div>

      <div className="actions">
        <Button className="ghost" onClick={handleBack}>
          <ArrowLeft size={15} /> Back
        </Button>
        <Button className="primary" onClick={handleEnterArena}>Enter Arena <ArrowRight size={15} /></Button>
      </div>
    </section>
  );
}