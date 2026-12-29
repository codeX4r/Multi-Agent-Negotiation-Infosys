'use client';

import { useEffect, useRef } from 'react';
import { LazyMotion, MotionConfig, domAnimation, m, useReducedMotion } from 'framer-motion';
import { useUIStore } from '@/stores/ui-store';
import { HomeScreen } from '@/features/home/HomeScreen';
import { ModeScreen } from '@/features/mode/ModeScreen';
import { ScenarioScreen } from '@/features/scenario/ScenarioScreen';
import { SetupScreen } from '@/features/setup/SetupScreen';
import { BriefingScreen } from '@/features/briefing/BriefingScreen';
import { ArenaScreen } from '@/features/arena/ArenaScreen';
import { OutcomeScreen } from '@/features/outcome/OutcomeScreen';
import { ReplayScreen } from '@/features/replay/ReplayScreen';
import { BackendSimulationScreen } from '@/features/arena/BackendSimulationScreen';

export default function Page() {
  const currentScreen = useUIStore(state => state.currentScreen);
  const renderStepper = useUIStore(state => state.renderStepper);
  const reducedMotion = useUIStore(state => state.reducedMotion);
  const systemReduced = useReducedMotion();
  const reduce = reducedMotion || systemReduced;
  const container = useRef<HTMLDivElement>(null);
  const previous = useRef(currentScreen);

  // Initialize stepper on mount
  useEffect(() => {
    renderStepper?.();
  }, [renderStepper]);

  useEffect(() => {
    if (previous.current === currentScreen) return;
    previous.current = currentScreen;
    container.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: reduce ? 'instant' : 'smooth' });
  }, [currentScreen, reduce]);

  const renderScreen = () => {
    switch (currentScreen) {
      case 'home': return <HomeScreen />;
      case 'mode': return <ModeScreen />;
      case 'scenario': return <ScenarioScreen />;
      case 'setup': return <SetupScreen />;
      case 'briefing': return <BriefingScreen />;
      case 'arena': return <ArenaScreen />;
      case 'backend-simulation': return <BackendSimulationScreen />;
      case 'outcome': return <OutcomeScreen />;
      case 'replay': return <ReplayScreen />;
      default: return <HomeScreen />;
    }
  };

  return (
    <MotionConfig reducedMotion={reducedMotion ? 'always' : 'user'}>
      <LazyMotion features={domAnimation}>
        <m.div
          className="screen-content"
          key={currentScreen}
          ref={container}
          tabIndex={-1}
          initial={reduce ? false : { opacity: 0.85, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: reduce ? 0 : 0.18, ease: [0.23, 1, 0.32, 1] }}
        >
          {renderScreen()}
        </m.div>
      </LazyMotion>
    </MotionConfig>
  );
}
