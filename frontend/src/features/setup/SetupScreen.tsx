'use client';

import { useState, useRef, useEffect } from 'react';
import {
  Grip, Plus, Trash2, ArrowLeft, ArrowRight,
  ChevronLeft, ChevronRight, Settings, LayoutDashboard,
  Users, Cloud, Zap, Scale, FileText, Sun, CloudSun, CloudLightning, Check, Timer, ShieldCheck
} from 'lucide-react';
import { useUIStore } from '@/stores/ui-store';
import { useConfigStore } from '@/stores/config-store';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input, Textarea, Select } from '@/components/ui/Input';
import { Toggle } from '@/components/ui/Toggle';
import { Segmented } from '@/components/ui/Segmented';
import { Slider } from '@/components/ui/Slider';
import { Stepper } from '@/components/ui/Slider';
import { fmtVal, getScenario } from '@/engine/scenarios';
import { BACKDROPS, PERSONALITIES, SKILLS, CLIMATES, ORCH_ROLES, ORCH_ROLE_LABELS, ORCH_ROLE_DESCS, AUTONOMY, SEAT_COLORS } from '@/engine/types';
import type { Issue, Role } from '@/engine/types';

import { ScenarioArt } from '../scenario/ScenarioArt';
import './setup.css';

export function SetupScreen() {
  const { go, setScreen } = useUIStore();
  const {
    draft,
    setScenario, setMode, setSeats, setHuman, swapSeats, setOpener,
    updateRole, setOpeningOffer, setClimate, setEventFreq, setRounds, setDeadlockN,
    setBackdrop, setOrchestratorRoles, setAutonomy, setTab,
    setCustomName, setCustomBlurb, setCustomSeatCount, updateCustomRoleName,
    setCustomIssues, addCustomIssue, removeCustomIssue,
    resetToTemplate, getResolvedScenario, validate, buildEngineConfig
  } = useConfigStore();

  const scenario = draft.scenarioId ? getResolvedScenario(draft.scenarioId) : null;
  const isCustom = scenario?.custom;

  const tabs = isCustom
    ? [['builder', 'Builder'], ['seats', 'Seats & roles'], ['env', 'Environment'], ['orch', 'Orchestrator']]
    : [['seats', 'Seats & roles'], ['env', 'Environment'], ['orch', 'Orchestrator']];

  const [dragRole, setDragRole] = useState<string | null>(null);
  const [tapRole, setTapRole] = useState<string | null>(null);
  const seatList = useRef<HTMLDivElement>(null);
  const [chairOver, setChairOver] = useState<number | null>(null);
  const [editingRole, setEditingRole] = useState<string | null>(null);
  const [roleForm, setRoleForm] = useState<Partial<Role>>({});
  const [newConstraint, setNewConstraint] = useState('');

  const handleBack = () => {
    go('scenario');
  };

  const handleNext = () => {
    const v = validate();
    if (v) {
      useUIStore.getState().showToast(v);
      return;
    }
    setScreen('briefing');
  };

  const handleTabChange = (tab: string) => {
    setTab(tab as any);
  };

  const handleReset = () => {
    if (scenario) resetToTemplate(scenario);
  };

  // Render different tabs
  const renderBuilderTab = () => {
    const issues = scenario?.issues || [];
    const updateIssueField = (idx: number, patch: Partial<Issue>) => {
      const next = issues.map((item, i) => {
        if (i !== idx) return item;
        const merged = { ...item, ...patch };
        if (merged.max <= merged.min) merged.max = merged.min + Math.max(1, merged.step || 1);
        if (merged.step <= 0) merged.step = 1;
        return merged;
      });
      setCustomIssues(next);
    };

    return (
      <div className="grid g2">
        <Card>
          <h3>Scenario</h3>
          <Input
            label="Scenario name"
            value={draft.customName || scenario?.name || ''}
            onChange={(e) => setCustomName(e.target.value)}
          />
          <Input
            label="Short description"
            value={draft.customBlurb || scenario?.blurb || ''}
            onChange={(e) => setCustomBlurb(e.target.value)}
          />
          <div className="field">
            <label className="lbl">Number of seats</label>
            <Segmented
              options={[
                { value: 2, label: '2 seats' },
                { value: 3, label: '3 seats' },
                { value: 4, label: '4 seats' },
                { value: 5, label: '5 seats' },
              ]}
              value={draft.seats.length || 2}
              onChange={(v) => setCustomSeatCount(Number(v))}
            />
          </div>
          <div className="lbl">Party names</div>
          {scenario?.roles.map((r: Role, i: number) => (
            <div key={r.id} className="row" style={{ margin: '6px 0' }}>
              <span className="dot" style={{ background: SEAT_COLORS[i], width: 24, height: 24, fontSize: 10 }}>
                {i + 1}
              </span>
              <Input
                style={{ flex: 1 }}
                value={r.name}
                onChange={(e) => updateCustomRoleName(r.id, e.target.value)}
              />
            </div>
          ))}
        </Card>
        <Card>
          <div className="row between">
            <h3>Issues (1–5)</h3>
            <Button
              className="btn sm"
              onClick={() => {
                if (issues.length < 5) {
                  addCustomIssue({
                    id: 'i' + Date.now(),
                    label: 'New issue',
                    kind: 'num',
                    unit: '',
                    min: 0,
                    max: 10,
                    step: 1,
                  });
                }
              }}
              disabled={issues.length >= 5}
            >
              <Plus size={14} /> Add issue
            </Button>
          </div>
          <div className="issueed mini" style={{ fontWeight: 700 }}>
            <span>Label</span><span>Unit</span><span>Min</span><span>Max</span><span>Step</span><span></span>
          </div>
          {issues.map((is: Issue, i: number) => (
            <div key={is.id} className="issueed">
              <Input value={is.label} onChange={(e) => updateIssueField(i, { label: e.target.value })} />
              <Input value={is.unit || ''} onChange={(e) => updateIssueField(i, { unit: e.target.value })} />
              <Input type="number" value={is.min} onChange={(e) => updateIssueField(i, { min: +e.target.value })} />
              <Input type="number" value={is.max} onChange={(e) => updateIssueField(i, { max: +e.target.value })} />
              <Input type="number" value={is.step} onChange={(e) => updateIssueField(i, { step: +e.target.value })} />
              <Button
                className="btn sm ghost"
                onClick={() => removeCustomIssue(i)}
                disabled={issues.length <= 1}
              >
                <Trash2 size={14} />
              </Button>
            </div>
          ))}
          <p className="mini" style={{ marginTop: 8 }}>
            Editing issues regenerates each party's preferences. Fine-tune them per seat in the Seats tab.
          </p>
        </Card>
      </div>
    );
  };

  const renderSeatsTab = () => {
    const n = draft.seats.length;
    const prac = draft.mode === 'practice';
    const configuredOpeningOffer = draft.openingOffer;
    const showOpeningPreview = prac || Boolean(configuredOpeningOffer);
    const defaultOpeningOffer = (() => {
      if (
        !scenario?.opener ||
        !draft.seats.includes(scenario.opener) ||
        !['vendor', 'job', 'budget'].includes(scenario.id)
      ) {
        return null;
      }
      const opener = buildEngineConfig().agents.find((agent) => agent.id === scenario.opener);
      if (!opener) throw new Error('The configured opener must have a seat at the table.');
      return Object.fromEntries(
        scenario.issues.map((issue) => [issue.id, opener.prefs[issue.id].ideal]),
      );
    })();

    // Calculate seat positions around a circle
    const seatPositions = Array.from({ length: n }, (_, i) => {
      const a = Math.PI / 2 + i * 2 * Math.PI / n;
      return { x: 50 + 35 * Math.cos(a), y: 50 + 31 * Math.sin(a) };
    });

    const handleDragStart = (e: React.DragEvent, roleId: string) => {
      e.dataTransfer.setData('text', roleId);
      setTapRole(null);
      setDragRole(roleId);
    };

    const handleDragEnd = () => {
      setChairOver(null);
      setDragRole(null);
    };

    const handleDragOver = (e: React.DragEvent, chair: number) => {
      e.preventDefault();
      setChairOver(chair);
    };

    const handleDragLeave = () => {
      setChairOver(null);
    };

    const handleDrop = (e: React.DragEvent, chair: number) => {
      e.preventDefault();
      const roleId = e.dataTransfer.getData('text');
      const from = draft.seats.indexOf(roleId);
      if (from !== -1) swapSeats(from, chair);
      setChairOver(null);
      setDragRole(null);
    };

    const handleChairClick = (chair: number) => {
      if (tapRole) {
        const from = draft.seats.indexOf(tapRole);
        if (from !== -1) swapSeats(from, chair);
        setTapRole(null);
        return;
      }
      setEditingRole(draft.seats[chair]);
    };

    return (
      <div className="setupgrid">
        <Card className="seating">
          <div className="row between">
            <h3>Round table</h3>
            <span className="mini">{n} seats</span>
          </div>
          <p className="mini" role="status">
            {tapRole ? `Choose a seat for ${scenario?.roles.find(r => r.id === tapRole)?.name}. Select the role again to cancel.` : 'Select a seat to edit its agent, or drop a role here to swap seats.'}
          </p>
          <div className="minitable" ref={seatList}>
            <div className="tbl" aria-hidden="true">{scenario?.name}</div>
            {draft.seats.map((rid, i) => {
              const rRaw = scenario?.roles.find((role: Role) => role.id === rid);
              if (!rRaw) return null;
              const r = { ...rRaw, ...(draft.roleOverrides?.[rid] || {}) };
              const P = PERSONALITIES[r.personality];
              const pos = seatPositions[i];
              return (
                <button
                  type="button"
                  key={rid}
                  className={`chair filled ${chairOver === i ? 'over' : ''}`}
                  style={{ left: `${pos.x}%`, top: `${pos.y}%` }}
                  onDragOver={(e) => handleDragOver(e, i)}
                  onDragLeave={handleDragLeave}
                  onDrop={(e) => handleDrop(e, i)}
                  onClick={() => handleChairClick(i)}
                >
                  {draft.human === i && <span className="you">YOU</span>}
                  <span className="seat-name">
                    <span className="dot" style={{ background: SEAT_COLORS[i] }}>{r.name[0]}</span>
                    {r.name}
                  </span>
                  <span className="sm">{r.title}</span>
                  <span className="seat-traits">{P.label} · {SKILLS[r.skill]}</span>
                  <span className="seat-action">Seat {i + 1} · {tapRole ? 'Place here' : 'Edit'} <Settings size={12} aria-hidden="true" /></span>
                </button>
              );
            })}
          </div>
        </Card>
        <Card className="role-settings">
          <h3>Role tray</h3>
          <p className="mini">Drag onto a chair (or tap a card, then tap a chair).</p>
          <div className="tray" style={{ marginTop: 10 }}>
            {scenario?.roles.map((r: Role, i: number) => (
              <button
                type="button"
                key={r.id}
                aria-pressed={tapRole === r.id}
                className={`roletok ${tapRole === r.id ? 'selected' : ''} ${dragRole === r.id ? 'dragging' : ''}`}
                draggable
                onDragStart={(e) => handleDragStart(e, r.id)}
                onDragEnd={handleDragEnd}
                onClick={(event) => {
                  setTapRole(tapRole === r.id ? null : r.id);
                  if (tapRole === r.id) return;
                  useUIStore.getState().showToast(`Choose a seat for ${r.name}`);
                  if (event.detail === 0) seatList.current?.querySelector('button')?.focus();
                  if (window.matchMedia('(max-width: 1000px)').matches) {
                    seatList.current?.scrollIntoView({ block: 'center' });
                  }
                }}
              >
                <span className="dot" style={{ background: SEAT_COLORS[draft.seats.indexOf(r.id)] ?? SEAT_COLORS[i] }}>{r.name[0]}</span>
                <span>
                  <b>{r.name}</b>
                  <span className="mini">{r.goal}</span>
                </span>
                <span className="grip"><Grip size={16} aria-hidden="true" /></span>
              </button>
            ))}
          </div>

          {prac ? (
            <div className="field">
              <label>You play as</label>
              <Segmented
                options={draft.seats.map((rid, i) => ({
                  value: i,
                  label: scenario?.roles.find((r: Role) => r.id === rid)?.name || `Seat ${i + 1}`
                }))}
                value={draft.human}
                onChange={(v) => setHuman(Number(v))}
                fullWidth
              />
            </div>
          ) : (
            <div className="note info">Simulation: every seat is AI-controlled. You watch.</div>
          )}

          <h3 className="traits-heading">Personality &amp; skill</h3>
          {draft.seats.map((rid, i) => {
            const rRaw = scenario?.roles.find((role: Role) => role.id === rid);
            if (!rRaw) return null;
            const r = { ...rRaw, ...(draft.roleOverrides?.[rid] || {}) };
            return (
              <div key={rid} className="traits-row">
                <b>{r.name} {draft.human === i && <span className="mini">(you)</span>}</b>
                <Select aria-label={`${r.name} personality`} value={r.personality}
                  onChange={e => updateRole(rid, { personality: e.target.value as Role['personality'] })}>
                  {Object.entries(PERSONALITIES).map(([key, p]) => <option key={key} value={key}>{p.label}</option>)}
                </Select>
                <Select aria-label={`${r.name} skill`} value={r.skill}
                  onChange={e => updateRole(rid, { skill: e.target.value as Role['skill'] })}>
                  {Object.entries(SKILLS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </Select>
              </div>
            );
          })}
        </Card>

          {scenario && !scenario.custom && scenario.opener && (
            <section className="card" id="opening-offer-settings">
              <div className="row between">
                <h3>Opening offer</h3>
                {defaultOpeningOffer && (
                  <label className="offer-toggle">
                    <input
                      type="checkbox"
                      aria-label="Customize terms for the opening offer"
                      checked={Boolean(draft.openingOffer)}
                      onChange={(event) => setOpeningOffer(
                        event.target.checked ? { ...defaultOpeningOffer } : null,
                      )}
                    />
                    <span>Customize terms</span>
                  </label>
                )}
              </div>
              <label className="field">
                <span>Who opens?</span>
                <Select
                  aria-label="Opening participant"
                  value={scenario.opener ?? ''}
                  onChange={(event) => setOpener(event.target.value)}
                >
                  {draft.seats.map((seatId) => (
                    <option key={seatId} value={seatId}>
                      {scenario.roles.find((role) => role.id === seatId)?.name ?? seatId}
                    </option>
                  ))}
                </Select>
              </label>
              {defaultOpeningOffer ? (
                <>
                  <p className="mini">
                    {scenario.roles.find(r => r.id === scenario.opener)?.name} opens with {configuredOpeningOffer
                      ? 'your exact terms.'
                      : prac
                        ? 'Auto template values. Turn on customization to enter exact terms.'
                        : 'an offer generated when negotiation starts.'}
                  </p>
                  {showOpeningPreview && (
                    <div className="terms-grid">
                    {scenario.issues.map((issue) => {
                      const values = configuredOpeningOffer ?? defaultOpeningOffer!;
                      const value = values[issue.id] ?? issue.min;
                      return (
                        <div className="opening-term" key={issue.id}>
                          <div className="term-label">
                            <span>{issue.label}</span>
                            <strong>{fmtVal(issue, value)}</strong>
                          </div>
                          {!issue.derived && (
                            <>
                            <input
                              type="range"
                              aria-valuetext={fmtVal(issue, value)}
                              style={{ '--fill': `${100 * (value - issue.min) / (issue.max - issue.min || 1)}%` } as React.CSSProperties}
                              min={issue.min}
                              max={issue.max}
                              step={issue.step}
                              value={value}
                              disabled={!configuredOpeningOffer}
                              aria-label={`Opening ${issue.label}`}
                              onChange={(event) => {
                                const next = {
                                  ...values,
                                  [issue.id]: Number(event.target.value),
                                };
                                const constraint = scenario.constraint;
                                if (constraint?.type === 'sum') {
                                  next[constraint.derived] = constraint.total -
                                    constraint.of.reduce((sum, id) => sum + next[id], 0);
                                }
                                setOpeningOffer(next);
                              }}
                            />
                            <div className="term-limits" aria-hidden="true">
                              <span>{fmtVal(issue, issue.min)}</span>
                              <span>{fmtVal(issue, issue.max)}</span>
                            </div>
                            </>
                          )}
                          {issue.derived && <p className="mini">Remaining budget · calculated automatically</p>}
                        </div>
                      );
                    })}
                    </div>
                  )}
                </>
              ) : (
                <p className="mini">Add the configured opener to the table to set an opening offer.</p>
              )}
            </section>
          )}
      </div>
    );
  };

  const renderEnvTab = () => {
    const backdrop = BACKDROPS[draft.backdrop];
    const climIcons = { stable: Sun, volatile: CloudSun, crisis: CloudLightning };
    const frequencies = ['Off', 'Low', 'Medium', 'High'];

    return (
      <div className="grid g2">
        <Card>
          <h3>Climate preset</h3>
          <p className="mini">Choose the starting pressure and base event rate. Each preset resets the round limit.</p>
          <div className="climates" role="group" aria-label="Climate preset">
            {(Object.keys(climIcons) as Array<keyof typeof climIcons>).map(key => {
              const Icon = climIcons[key];
              const climate = CLIMATES[key];
              const selected = draft.climate === key;
              return (
                <button key={key} type="button" data-climate={key} aria-pressed={selected}
                  onClick={() => setClimate(key)}>
                  <Icon size={24} aria-hidden="true" />
                  <b>{climate.label} · {climate.rounds} rounds</b>
                  <span>{climate.desc}</span>
                  {selected && <Check className="preset-check" size={18} aria-hidden="true" />}
                </button>
              );
            })}
          </div>
          <div className="frequency">
            <label htmlFor="ev-f">Event frequency</label>
            <Slider
              id="ev-f"
              min={0}
              max={3}
              value={draft.eventFreq}
              onChange={(v: number) => setEventFreq(v as 0 | 1 | 2 | 3)}
              labels={frequencies}
            />
          </div>
          <div className="round-settings">
            <div role="group" aria-label="Round limit">
              <b>Round limit</b>
              <Stepper value={draft.rounds} onChange={setRounds} suffix=" rounds" min={4} max={24} />
            </div>
            <div role="group" aria-label="Stalled rounds before deadlock">
              <b>Deadlock after</b>
              <Stepper value={draft.deadlockN} onChange={setDeadlockN} suffix=" stalled rounds" min={2} max={6} />
            </div>
          </div>
        </Card>
        <Card>
          <h3>Environment & ambience</h3>
          {isCustom ? (
            <>
              <p className="mini">Custom scenario: pick your backdrop. The ambience animates behind the whole app.</p>
              <div className="bgpick" style={{ marginTop: 10 }}>
                {['space', 'zen', 'neon'].map(k => (
                  <Card
                    key={k}
                    className={`scard selectable ${draft.backdrop === k ? 'selected' : ''}`}
                    aria-pressed={draft.backdrop === k}
                    onClick={() => { setBackdrop(k); useUIStore.getState().setAmbientEnabled(true); }}
                  >
                    <div className={`thumb fx-${BACKDROPS[k].fx}`}>
                      <div className="shine"></div>
                    </div>
                    <div className="body" style={{ padding: 10 }}>
                      <b style={{ fontSize: 13 }}>{BACKDROPS[k].name}</b>
                    </div>
                  </Card>
                ))}
              </div>
            </>
          ) : (
            <>
              <div className={`envpreview thumb fx-${backdrop?.fx}`} style={{ color: backdrop?.accent }}>
                {scenario && <ScenarioArt id={scenario.id} />}
                <div className="scene-caption">
                  <span>{scenario?.name}</span>
                  <strong>{backdrop?.name}</strong>
                </div>
              </div>
            </>
          )}
          <div className="ambience-controls">
            <Toggle id="env-amb" label="Ambient animation" checked={useUIStore.getState().ambientEnabled} onChange={useUIStore.getState().setAmbientEnabled} />
            <Toggle id="env-snd" label="Sound effects" checked={useUIStore.getState().soundEnabled} onChange={useUIStore.getState().setSoundEnabled} />
          </div>
          <p className="mini pressure-note">Pressure rises each round and jumps when an event occurs. Higher pressure makes agents concede faster.</p>
        </Card>
      </div>
    );
  };

  const renderOrchTab = () => {
    const A = AUTONOMY[draft.autonomy];
    const icons = { timekeeper: Timer, mediator: Scale, enforcer: ShieldCheck, injector: Zap, auditor: FileText };

    return (
      <div className="grid g2">
        <Card>
          <div className="duty-heading">
            <h3>Orchestrator duties</h3>
            <span>{draft.roles.length} of {ORCH_ROLES.length} on</span>
          </div>
          <p className="mini">Choose which duties the Orchestrator handles.</p>
          {ORCH_ROLES.map(r => {
            const Icon = icons[r];
            return (
            <label key={r} className="duty">
              <Icon size={21} aria-hidden="true" />
              <span>
                <b>{ORCH_ROLE_LABELS[r]}</b>
                <small>{ORCH_ROLE_DESCS[r]}</small>
              </span>
              <input
                type="checkbox"
                checked={draft.roles.includes(r)}
                onChange={(e) => {
                  const roles = [...draft.roles];
                  if (e.target.checked) roles.push(r);
                  else roles.splice(roles.indexOf(r), 1);
                  setOrchestratorRoles(roles);
                }}
              />
            </label>
            );
          })}
        </Card>
        <Card>
          <h3>Autonomy level</h3>
          <p className="mini">Select how much the Orchestrator intervenes.</p>
          <div className="levels" role="group" aria-label="Autonomy presets">
            {AUTONOMY.map(level => (
              <button key={level.n} type="button" aria-pressed={level.n === draft.autonomy}
                onClick={() => setAutonomy(level.n as 0 | 1 | 2 | 3)}>
                {level.label}
              </button>
            ))}
          </div>
          <div className="level-detail" aria-live="polite">
            <b>Level {A.n} · {A.label}</b>
            <p>{A.desc}</p>
          </div>
          <h4>What happens each turn</h4>
          <ol>
            <li>Pick next speaker (round-robin)</li>
            <li>Pass history + state to the agent</li>
            <li>Collect move (AI reasoning or your input)</li>
            <li>Update state store: offers, trust, emotions</li>
            <li>Check events + deadlock {draft.autonomy >= 2 ? '✓' : <span style={{ color: "var(--color-amber)" }}>(limited at this level)</span>}</li>
            <li>End check: deal, round limit, walk-away</li>
          </ol>
        </Card>
      </div>
    );
  };

  return (
    <section id="setup" className="screen active">
      <div className="row between">
        <div>
          <div className="eyebrow">Step 3 of 4</div>
          <h1 className="heading">Set the table</h1>
        </div>
        <div className="note info" style={{ margin: 0, maxWidth: 430 }}>
          {draft.tab === 'env'
            ? <>Adjust the pace and ambience, or keep the template settings and press <b>Next</b>.</>
            : draft.tab === 'orch'
            ? <>Duties control what the Orchestrator can do. Autonomy controls when it acts on its own.</>
            : <>Already playable with template defaults. Drag role cards onto chairs, click a chair to tune that agent, or just press <b>Next</b>.</>}
        </div>
      </div>

      <div className="tabs" id="setuptabs">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            aria-pressed={draft.tab === id}
            className={draft.tab === id ? 'on' : ''}
            onClick={() => handleTabChange(id)}
          >
            {label}
          </button>
        ))}
      </div>

      <div id="tab-builder" className="tabpane" style={{ display: draft.tab === 'builder' ? 'block' : 'none' }}>
        {renderBuilderTab()}
      </div>
      <div id="tab-seats" className="tabpane" style={{ display: draft.tab === 'seats' ? 'block' : 'none' }}>
        {renderSeatsTab()}
      </div>
      <div id="tab-env" className="tabpane" style={{ display: draft.tab === 'env' ? 'block' : 'none' }}>
        {renderEnvTab()}
      </div>
      <div id="tab-orch" className="tabpane" style={{ display: draft.tab === 'orch' ? 'block' : 'none' }}>
        {renderOrchTab()}
      </div>

      <div className="actions">
        <Button className="ghost" onClick={handleBack}>
          <ArrowLeft size={15} /> Back
        </Button>
        <Button className="ghost" onClick={handleReset}>Reset to template</Button>
        <span style={{ flex: 1 }}></span>
        <span className="mini" id="validmsg">{validate() || 'Ready'}</span>
        <Button className="primary" onClick={handleNext}>Next: Briefing <ArrowRight size={15} /></Button>
      </div>
    </section>
  );
}
