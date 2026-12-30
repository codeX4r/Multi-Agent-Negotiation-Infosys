'use client';

import dynamic from 'next/dynamic';
import { LazyMotion, MotionConfig, domAnimation, m, useReducedMotion } from 'framer-motion';
import { useUIStore } from '@/stores/ui-store';

const loading = () => <p role="status" className="mini">Loading screen…</p>;
const ModeScreen = dynamic(() => import('@/features/mode/ModeScreen').then(module => module.ModeScreen), { loading });
const ScenarioScreen = dynamic(() => import('@/features/scenario/ScenarioScreen').then(module => module.ScenarioScreen), { loading });
const SetupScreen = dynamic(() => import('@/features/setup/SetupScreen').then(module => module.SetupScreen), { loading });
const BriefingScreen = dynamic(() => import('@/features/briefing/BriefingScreen').then(module => module.BriefingScreen), { loading });
const ArenaScreen = dynamic(() => import('@/features/arena/ArenaScreen').then(module => module.ArenaScreen), { loading });
const OutcomeScreen = dynamic(() => import('@/features/outcome/OutcomeScreen').then(module => module.OutcomeScreen), { loading });
const ReplayScreen = dynamic(() => import('@/features/replay/ReplayScreen').then(module => module.ReplayScreen), { loading });
const BackendSimulationScreen = dynamic(() => import('@/features/arena/BackendSimulationScreen').then(module => module.BackendSimulationScreen), { loading });

export default function SimulationScreens() {
  const currentScreen = useUIStore(state => state.currentScreen);
  const reducedMotion = useUIStore(state => state.reducedMotion);
  const systemReduced = useReducedMotion();
  const reduce = reducedMotion || systemReduced;
  const renderScreen = () => {
    switch (currentScreen) {
      case 'mode': return <ModeScreen />;
      case 'scenario': return <ScenarioScreen />;
      case 'setup': return <SetupScreen />;
      case 'briefing': return <BriefingScreen />;
      case 'arena': return <ArenaScreen />;
      case 'backend-simulation': return <BackendSimulationScreen />;
      case 'outcome': return <OutcomeScreen />;
      case 'replay': return <ReplayScreen />;
      default: return null;
    }
  };

  return (
    <MotionConfig reducedMotion={reducedMotion ? 'always' : 'user'}>
      <LazyMotion features={domAnimation}>
        <m.div
          className="screen-content"
          key={currentScreen}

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
