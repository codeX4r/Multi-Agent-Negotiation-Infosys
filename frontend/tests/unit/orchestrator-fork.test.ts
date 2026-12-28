import { describe, expect, it } from 'vitest';
import { NegotiationEngine } from '@/engine/orchestrator';
import { getScenario } from '@/engine/scenarios';
import type { Agent, EngineConfig } from '@/engine/types';

describe('NegotiationEngine replay forks', () => {
  it('branches from a cloned running snapshot without mutating the original history', () => {
    const scenario = getScenario('vendor');
    const agents: Agent[] = scenario.roles.map((role, seat) => ({
      ...role,
      seat: seat + 1,
      human: seat === 0,
      color: ['#7aa7ff', '#f08b91', '#f4c66a'][seat],
      w: Object.fromEntries(Object.entries(role.prefs).map(([key, pref]) => [key, pref.w])),
    }));
    const config: EngineConfig = {
      scenario: 'vendor',
      mode: 'practice',
      rounds: 10,
      climate: 'stable',
      eventFreq: 2,
      deadlockN: 3,
      backdrop: 'tradefloor',
      orchestrator: { roles: ['mediator'], autonomy: 2 },
      scenarioDef: scenario,
      agents,
    };
    const engine = new NegotiationEngine();
    engine.init(config);
    const originalState = JSON.stringify(engine.state);
    const originalTranscript = JSON.stringify(engine.state?.transcript);

    const fork = engine.forkAt(0);

    expect(fork).not.toBeNull();
    expect(fork?.state?.forkedFrom).toBe(0);
    expect(fork?.state?.transcript.at(-1)?.text).toBe('Forked from turn 0.');
    fork!.state!.transcript.push({
      turn: 0,
      round: 1,
      by: 'buyer',
      name: 'You',
      kind: 'message',
      text: 'Branch-only message',
    });
    expect(JSON.stringify(engine.state)).toBe(originalState);
    expect(JSON.stringify(engine.state?.transcript)).toBe(originalTranscript);
    expect(engine.forkAt(100)).toBeNull();
  });
});
