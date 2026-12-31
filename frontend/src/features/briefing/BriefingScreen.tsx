'use client';

import { ArrowLeft, ArrowRight, LockKeyhole, Users, SlidersHorizontal } from 'lucide-react';
import { useUIStore } from '@/stores/ui-store';
import { useConfigStore } from '@/stores/config-store';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { fmtVal } from '@/engine/scenarios';
import { AUTONOMY, CLIMATES, BACKDROPS, ORCH_ROLES, ORCH_ROLE_LABELS, PERSONALITIES, SKILLS } from '@/engine/types';
import './briefing.css';

export function BriefingScreen() {
  const { go } = useUIStore();
  const { draft, buildEngineConfig, getResolvedScenario } = useConfigStore();

  const scenario = draft.scenarioId ? getResolvedScenario(draft.scenarioId) : null;
  const prac = draft.mode === 'practice';

  const ambient = useUIStore(state => state.ambientEnabled);
  const sound = useUIStore(state => state.soundEnabled);
  const duties = ORCH_ROLES.filter(role => draft.roles.includes(role));
  const opening = draft.openingOffer;

  const engineConfig = buildEngineConfig();
  const agents = engineConfig?.agents || [];
  const me = prac ? agents.find(a => a.human) : null;
  const cl = CLIMATES[draft.climate];
  const totalWeight = me ? Object.values(me.prefs).reduce((sum, pref) => sum + pref.w, 0) || 1 : 1;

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

      <div className={me ? "brief-layout practice" : "brief-layout"}>
        <Card className="session-details">
          <h2><SlidersHorizontal aria-hidden="true" size={19} />Session summary</h2>
          <div id="brief-summary">
            <h3>{scenario.name}</h3>
            <p>{scenario.blurb}</p>
            <dl className="settings-list">
              {[
                ['Mode', prac ? 'Practice (Human vs AI)' : 'Simulation (AI vs AI)'],
                ['Environment', BACKDROPS[draft.backdrop].name],
                ['Climate', cl.label],
                ['Event frequency', ['Off', 'Low', 'Medium', 'High'][draft.eventFreq]],
                ['Round limit', draft.rounds],
                ['Deadlock after', `${draft.deadlockN} stalled rounds`],
                ['Ambient animation', ambient ? 'On' : 'Off'],
                ['Sound effects', sound ? 'On' : 'Off'],
              ].map(([key, value]) => (
                <div key={key}><dt>{key}</dt><dd>{value}</dd></div>
              ))}
            </dl>
            <div className="brief-section">
              <h3>Orchestrator</h3>
              <strong>Level {draft.autonomy} &middot; {AUTONOMY[draft.autonomy].label}</strong>
              <p>{duties.map(role => ORCH_ROLE_LABELS[role]).join(', ') || 'No duties selected'}</p>
            </div>
            {!scenario.custom && scenario.opener && (
              <div className="brief-section">
                <h3>Opening offer</h3>
                <p>{agents.find(agent => agent.id === scenario.opener)?.name} &middot; {opening ? 'Custom terms' : 'Template defaults'}</p>
                {opening && (
                  <dl className="opening-summary">
                    {scenario.issues.map(issue => (
                      <div key={issue.id}><dt>{issue.label}</dt><dd>{fmtVal(issue, opening[issue.id])}</dd></div>
                    ))}
                  </dl>
                )}
              </div>
            )}
          </div>
        </Card>
        <Card className="roster">
          <h2><Users size={19} aria-hidden="true" />Participants</h2>
          <ol id="brief-participants">
            {agents.map((agent) => (
              <li key={agent.id}>
                <span className="dot" style={{ background: agent.color }}>{agent.seat}</span>
                <div>
                  <b>{agent.name}{prac && agent.human && <small>You</small>}</b>
                  <p>{agent.title}</p>
                </div>
                <div className="agent-profile">
                  {PERSONALITIES[agent.personality].label}
                  <p>{SKILLS[agent.skill]}</p>
                </div>
              </li>
            ))}
          </ol>
          <p className="privacy-note">Other participants&apos; objectives and targets stay private.</p>
        </Card>
        {me && (
          <Card className="private-position">
            <h2><LockKeyhole size={18} aria-hidden="true" />Private briefing</h2>
            <h3>{me.name} <span>&middot; {me.title}</span></h3>
            <p>{me.persona}</p>
            <div className="brief-goal">
              <h4>Primary goal</h4>
              <strong>{me.goal}</strong>
            </div>
            <div className="brief-row">
              <h4>BATNA (walk-away)</h4>
              <strong>{Math.round(me.batnaU * 100)} / 100</strong>
            </div>
            <p>{me.batnaText}</p>
            {me.constraints.length > 0 && (
              <div className="brief-section">
                <h4>Constraints</h4>
                <ul>{me.constraints.map((constraint, i) => <li key={i}>{constraint}</li>)}</ul>
              </div>
            )}
            <div className="brief-section">
              <h4>Your priorities</h4>
              {Object.entries(me.prefs)
                .filter(([, pref]) => pref.w > 0)
                .sort((a, b) => b[1].w - a[1].w)
                .map(([key, pref]) => {
                  const issue = scenario.issues.find(item => item.id === key);
                  if (!issue) return null;
                  const weight = pref.w / totalWeight * 100;
                  return (
                    <div className="priority" key={key}>
                      <div className="brief-row">
                        <b>{issue.label}{me.hidden === key && <small>Hidden priority</small>}</b>
                        <strong>{Math.round(weight)}%</strong>
                      </div>
                      <div className="weight-track" aria-hidden="true"><div style={{ width: `${weight}%` }} /></div>
                      <div className="brief-row">
                        <span>Best {fmtVal(issue, pref.ideal)}</span>
                        <span>Limit {fmtVal(issue, pref.reserve)}</span>
                      </div>
                    </div>
                  );
                })}
            </div>
            <p className="score-note">Offers score from 0 to 100. Accept only above your walk-away score of {Math.round(me.batnaU * 100)}.</p>
          </Card>
        )}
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