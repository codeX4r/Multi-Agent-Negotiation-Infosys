'use client';

import { useEffect, useRef } from 'react';
import dynamic from 'next/dynamic';
import type { ReactNode } from 'react';
import { useUIStore } from '@/stores/ui-store';
import { HomeScreen } from '@/features/home/HomeScreen';

const SimulationScreens = dynamic(() => import('./SimulationScreens'), {
  loading: () => <p role="status" className="mini">Loading screen…</p>,
});

export function ScreenRouter({ children }: { children: ReactNode }) {
  const currentScreen = useUIStore(state => state.currentScreen);
  const renderStepper = useUIStore(state => state.renderStepper);
  const reducedMotion = useUIStore(state => state.reducedMotion);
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
    window.scrollTo({ top: 0, behavior: reducedMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }, [currentScreen, reducedMotion]);

  return (
    <div ref={container} tabIndex={-1} className={currentScreen === 'home' ? 'screen-content' : undefined}>
      {currentScreen === 'home' ? <HomeScreen>{children}</HomeScreen> : <SimulationScreens />}
    </div>
  );
}