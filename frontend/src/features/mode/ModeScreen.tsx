'use client';

import Image from 'next/image';
import { ArrowLeft, ArrowRight, Brain, ChartNoAxesCombined, MessageCircle, Play, SlidersHorizontal, MessagesSquare, AudioLines } from 'lucide-react';
import negotiators from '../home/negotiators.png';
import { useUIStore } from '@/stores/ui-store';
import { useConfigStore } from '@/stores/config-store';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';

export function ModeScreen() {
  const { setScreen, go } = useUIStore();
  const { draft, setMode } = useConfigStore();

  const handlePickMode = (mode: 'simulation' | 'practice') => {
    setMode(mode);
    setScreen('scenario');
  };

  const handleNext = () => {
    if (!draft.mode) return;
    setScreen('scenario');
  };

  const handleBack = () => {
    go('home');
  };

  return (
    <section id="mode" className="screen active">
      <div className="eyebrow">Step 1 of 4</div>
      <h1 className="heading">Choose your mode</h1>
      <p className="sub">Same engine, same rules. The only difference is who supplies one party's moves.</p>

      <div className="grid g2">
        <Card
          variant="mode"
          selectable
          aria-pressed={draft.mode === 'simulation'}
          selected={draft.mode === 'simulation'}
          onClick={() => handlePickMode('simulation')}
        >
          <span className="mode-art" aria-hidden="true">
            <span className="mode-face vendor"><Image src={negotiators} alt="" sizes="264px" /></span>
            <span className="mode-face finance"><Image src={negotiators} alt="" sizes="264px" /></span>
            <Play size={24} fill="currentColor" />
          </span>
          <h2>Simulation <span>Watch</span></h2>
          <p>AI agents negotiate with each other while you observe.</p>
          <ul>
            <li><Play aria-hidden="true" />Play / pause / step / speed controls</li>
            <li><Brain aria-hidden="true" />Mind Reveal: peek at each agent's private thoughts</li>
            <li><ChartNoAxesCombined aria-hidden="true" />Great for studying concession patterns</li>
          </ul>
        </Card>

        <Card
          variant="mode"
          selectable
          aria-pressed={draft.mode === 'practice'}
          selected={draft.mode === 'practice'}
          onClick={() => handlePickMode('practice')}
        >
          <span className="mode-art" aria-hidden="true">
            <span className="mode-face buyer"><Image src={negotiators} alt="" sizes="264px" /></span>
            <MessageCircle size={24} fill="currentColor" />
          </span>
          <h2>Practice <span>You play</span></h2>
          <p>Take one seat and negotiate against AI agents in real time.</p>
          <ul>
            <li><MessagesSquare aria-hidden="true" />Type freely, tone is analysed live</li>
            <li><SlidersHorizontal aria-hidden="true" />Structured offer builder, concede helper, walk-away</li>
            <li><AudioLines aria-hidden="true" />Inner Voice coach fades with your skill level</li>
          </ul>
        </Card>
      </div>

      <div className="actions">
        <Button className="ghost" onClick={handleBack}>
          <ArrowLeft size={15} /> Back
        </Button>
        <Button className="primary" disabled={!draft.mode} onClick={handleNext}>
          Next: Scenario <ArrowRight size={15} />
        </Button>
      </div>
    </section>
  );
}
