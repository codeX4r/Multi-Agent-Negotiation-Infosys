'use client';

import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import type { Issue, Role, Scenario, Event } from '@/engine/types';
import { getScenario, createCustomScenario } from '@/engine/scenarios';

interface ConfigDraft {
  scenarioId: string | null;
  mode: 'simulation' | 'practice' | null;
  seats: string[];
  openerId: string | null;
  human: number;
  climate: 'stable' | 'volatile' | 'crisis';
  eventFreq: 0 | 1 | 2 | 3;
  rounds: number;
  deadlockN: number;
  backdrop: string;
  roles: string[];
  autonomy: 0 | 1 | 2 | 3;
  tab: 'builder' | 'seats' | 'env' | 'orch';
  customName: string;
  customBlurb: string;
  customIssues: Issue[];
  customRoles: Role[];
  customEvents: Event[];
  roleOverrides: Record<string, Partial<Role>>;
  openingOffer: Record<string, number> | null;
}

const defaultDraft: ConfigDraft = {
  scenarioId: null,
  mode: null,
  seats: [],
  openerId: null,
  human: -1,
  climate: 'volatile',
  eventFreq: 2,
  rounds: 12,
  deadlockN: 3,
  backdrop: 'space',
  roles: ['timekeeper', 'mediator', 'enforcer', 'injector', 'auditor'],
  autonomy: 2,
  tab: 'seats',
  customName: 'Custom',
  customBlurb: 'Define your own roles, issues and limits for 2–5 seats.',
  customIssues: [],
  customRoles: [],
  customEvents: [],
  roleOverrides: {},
  openingOffer: null,
};

interface ConfigState {
  draft: ConfigDraft;
  setScenario: (id: string) => void;
  setMode: (mode: 'simulation' | 'practice') => void;
  setSeats: (seats: string[]) => void;
  setOpener: (openerId: string) => void;
  setHuman: (seat: number) => void;
  swapSeats: (from: number, to: number) => void;
  updateRole: (roleId: string, patch: Partial<Role>) => void;
  setOpeningOffer: (offer: Record<string, number> | null) => void;
  setClimate: (climate: ConfigDraft['climate']) => void;
  setEventFreq: (freq: ConfigDraft['eventFreq']) => void;
  setRounds: (rounds: number) => void;
  setDeadlockN: (n: number) => void;
  setBackdrop: (backdrop: string) => void;
  setOrchestratorRoles: (roles: string[]) => void;
  setAutonomy: (level: 0 | 1 | 2 | 3) => void;
  setCustomName: (name: string) => void;
  setCustomBlurb: (blurb: string) => void;
  setCustomSeatCount: (count: number) => void;
  updateCustomRoleName: (roleId: string, name: string) => void;
  setCustomIssues: (issues: Issue[]) => void;
  addCustomIssue: (issue: Issue) => void;
  removeCustomIssue: (index: number) => void;
  setCustomRoles: (roles: Role[]) => void;
  setCustomEvents: (events: Event[]) => void;
  setTab: (tab: ConfigDraft['tab']) => void;
  resetToTemplate: (scenario: Scenario) => void;
  getResolvedScenario: (id?: string | null) => Scenario | null;
  validate: () => string | null;
  buildEngineConfig: (draft?: any) => import('@/engine/types').EngineConfig;
}

function regenerateCustomRoles(issues: Issue[], count: number, existingRoles: Role[]): Role[] {
  const safeIssues = issues.length > 0 ? issues : getScenario('custom').issues;
  const names = existingRoles.map((r) => r.name);
  const generated = createCustomScenario(safeIssues, count, names).roles;
  return generated.map((role, idx) => {
    const prev = existingRoles[idx];
    if (!prev) return role;
    return {
      ...role,
      name: prev.name || role.name,
      personality: prev.personality || role.personality,
      skill: prev.skill || role.skill,
    };
  });
}

export const useConfigStore = create<ConfigState>()(
  persist(
    (set, get) => ({
      draft: defaultDraft,

      setScenario: (id) => {
        const scenario = getScenario(id);
        const { draft } = get();
        if (id === 'custom') {
          if (draft.scenarioId === 'custom' && draft.customRoles.length >= 2 && draft.seats.length >= 2) {
            set({ draft: { ...draft, tab: 'builder' } });
            return;
          }
          get().resetToTemplate(scenario);
          return;
        }
        const validRoleIds = new Set(scenario.roles.map((role) => role.id));
        const seatsMatchScenario =
          draft.seats.length > 0 && draft.seats.every((seat) => validRoleIds.has(seat));

        if (draft.scenarioId === id && seatsMatchScenario) {
          set({ draft: { ...draft, tab: 'seats' } });
          return;
        }

        get().resetToTemplate(scenario);
      },

      setMode: (mode) => {
        set((state) => ({
          draft: {
            ...state.draft,
            mode,
            human: mode === 'practice' ? 0 : -1,
          },
        }));
      },

      setSeats: (seats) => {
        set((state) => {
          const scenario = state.draft.scenarioId
            ? getScenario(state.draft.scenarioId)
            : null;
          const openerId = seats.includes(state.draft.openerId ?? '')
            ? state.draft.openerId
            : scenario?.opener && seats.includes(scenario.opener)
              ? scenario.opener
              : seats[0] ?? null;
          return { draft: { ...state.draft, seats, openerId } };
        });
      },

      setOpener: (openerId) => {
        set((state) => ({ draft: { ...state.draft, openerId } }));
      },

      setHuman: (seat) => {
        set((state) => ({
          draft: { ...state.draft, human: seat },
        }));
      },

      swapSeats: (from, to) => {
        set((state) => {
          const seats = [...state.draft.seats];
          [seats[from], seats[to]] = [seats[to], seats[from]];
          let human = state.draft.human;
          if (human === from) human = to;
          else if (human === to) human = from;
          return { draft: { ...state.draft, seats, human } };
        });
      },

      updateRole: (roleId, patch) => {
        set((state) => {
          const roleOverrides = {
            ...state.draft.roleOverrides,
            [roleId]: {
              ...state.draft.roleOverrides?.[roleId],
              ...patch,
            },
          };
          const customRoles = state.draft.customRoles.map((r) =>
            r.id === roleId ? { ...r, ...patch } : r
          );
          return { draft: { ...state.draft, roleOverrides, customRoles } };
        });
      },

      setOpeningOffer: (openingOffer) => {
        set((state) => ({
          draft: {
            ...state.draft,
            openingOffer: openingOffer ? { ...openingOffer } : null,
          },
        }));
      },

      setClimate: (climate) => {
        const climateRounds = { stable: 14, volatile: 12, crisis: 9 }[climate];
        set((state) => ({
          draft: { ...state.draft, climate, rounds: climateRounds },
        }));
      },

      setEventFreq: (eventFreq) => {
        set((state) => ({ draft: { ...state.draft, eventFreq } }));
      },

      setRounds: (rounds) => {
        set((state) => ({ draft: { ...state.draft, rounds } }));
      },

      setDeadlockN: (deadlockN) => {
        set((state) => ({ draft: { ...state.draft, deadlockN } }));
      },

      setBackdrop: (backdrop) => {
        set((state) => ({ draft: { ...state.draft, backdrop } }));
      },

      setOrchestratorRoles: (roles) => {
        set((state) => ({ draft: { ...state.draft, roles } }));
      },

      setAutonomy: (autonomy) => {
        set((state) => ({ draft: { ...state.draft, autonomy } }));
      },

      setCustomName: (customName) => {
        set((state) => ({ draft: { ...state.draft, customName } }));
      },

      setCustomBlurb: (customBlurb) => {
        set((state) => ({ draft: { ...state.draft, customBlurb } }));
      },

      setCustomSeatCount: (count) => {
        set((state) => {
          const clamped = Math.max(2, Math.min(5, count));
          const customRoles = regenerateCustomRoles(
            state.draft.customIssues,
            clamped,
            state.draft.customRoles
          );
          const seats = customRoles.map((r) => r.id);
          const human = state.draft.mode === 'practice'
            ? Math.min(Math.max(0, state.draft.human), seats.length - 1)
            : -1;
          return { draft: { ...state.draft, customRoles, seats, human } };
        });
      },

      updateCustomRoleName: (roleId, name) => {
        set((state) => ({
          draft: {
            ...state.draft,
            customRoles: state.draft.customRoles.map((r) =>
              r.id === roleId ? { ...r, name } : r
            ),
          },
        }));
      },

      setCustomIssues: (customIssues) => {
        set((state) => {
          const seatCount = Math.max(2, state.draft.seats.length || state.draft.customRoles.length || 2);
          const customRoles = regenerateCustomRoles(customIssues, seatCount, state.draft.customRoles);
          return { draft: { ...state.draft, customIssues, customRoles } };
        });
      },

      addCustomIssue: (issue) => {
        set((state) => {
          const customIssues = [...state.draft.customIssues, issue];
          const seatCount = Math.max(2, state.draft.seats.length || state.draft.customRoles.length || 2);
          const customRoles = regenerateCustomRoles(customIssues, seatCount, state.draft.customRoles);
          return { draft: { ...state.draft, customIssues, customRoles } };
        });
      },

      removeCustomIssue: (index) => {
        set((state) => {
          if (state.draft.customIssues.length <= 1) return state;
          const customIssues = [...state.draft.customIssues];
          customIssues.splice(index, 1);
          const seatCount = Math.max(2, state.draft.seats.length || state.draft.customRoles.length || 2);
          const customRoles = regenerateCustomRoles(customIssues, seatCount, state.draft.customRoles);
          return { draft: { ...state.draft, customIssues, customRoles } };
        });
      },

      setCustomRoles: (customRoles) => {
        set((state) => ({ draft: { ...state.draft, customRoles } }));
      },

      setCustomEvents: (customEvents) => {
        set((state) => ({ draft: { ...state.draft, customEvents } }));
      },

      setTab: (tab) => {
        set((state) => ({ draft: { ...state.draft, tab } }));
      },

      resetToTemplate: (scenario) => {
        const isCustom = Boolean(scenario.custom || scenario.id === 'custom');
        const customBase = isCustom ? createCustomScenario(getScenario('custom').issues, 2) : null;
        const resolvedRoles = isCustom ? customBase!.roles : scenario.roles;
        const resolvedIssues = isCustom ? customBase!.issues : scenario.issues;

        set((state) => ({
          draft: {
            ...defaultDraft,
            scenarioId: scenario.id,
            mode: state.draft.mode,
            seats: resolvedRoles.map((r) => r.id),
            openerId: scenario.opener ?? resolvedRoles[0]?.id ?? null,
            human: state.draft.mode === 'practice' ? 0 : -1,
            climate: scenario.climate || 'volatile',
            eventFreq: 2,
            rounds: scenario.climate
              ? ({ stable: 14, volatile: 12, crisis: 9 } as const)[scenario.climate]
              : 12,
            deadlockN: 3,
            backdrop: scenario.backdrop,
            roles: ['timekeeper', 'mediator', 'enforcer', 'injector', 'auditor'],
            autonomy: 2,
            tab: isCustom ? 'builder' : 'seats',
            customName: isCustom ? 'Custom' : scenario.name,
            customBlurb: isCustom ? getScenario('custom').blurb : scenario.blurb,
            customIssues: isCustom ? resolvedIssues : [],
            customRoles: isCustom ? resolvedRoles : [],
            customEvents: isCustom ? (customBase?.events || scenario.events) : [],
            roleOverrides: {},
            openingOffer: null,
          },
        }));
      },

      getResolvedScenario: (id) => {
        const { draft } = get();
        const targetId = id ?? draft.scenarioId;
        if (!targetId) return null;
        const base = getScenario(targetId);
        if (targetId !== 'custom') {
          return {
            ...base,
            opener: draft.openerId && base.roles.some((role) => role.id === draft.openerId)
              ? draft.openerId
              : base.opener,
          };
        }

        const issues = draft.customIssues.length > 0 ? draft.customIssues : base.issues;
        const seatCount = Math.max(2, draft.seats.length || draft.customRoles.length || 2);
        const roles =
          draft.customRoles.length >= 2
            ? draft.customRoles
            : createCustomScenario(issues, seatCount).roles;

        return {
          ...base,
          opener: draft.openerId && roles.some((role) => role.id === draft.openerId)
            ? draft.openerId
            : roles[0]?.id ?? null,
          name: draft.customName || base.name,
          blurb: draft.customBlurb || base.blurb,
          backdrop: draft.backdrop || base.backdrop,
          issues,
          roles,
          events: draft.customEvents.length > 0 ? draft.customEvents : base.events,
        };
      },

      validate: () => {
        const { draft } = get();
        if (!draft.scenarioId) return 'Pick a scenario.';
        if (!draft.mode) return 'Pick a mode first.';
        if (draft.seats.length < 2) return 'Configure at least 2 seats.';
        const configuredOpener =
          draft.openerId ??
          get().getResolvedScenario(draft.scenarioId)?.opener ??
          draft.seats[0];
        if (!configuredOpener || !draft.seats.includes(configuredOpener)) {
          return 'Choose an opener who has a seat at the table.';
        }
        if (draft.mode === 'practice' && (draft.human < 0 || draft.human >= draft.seats.length)) {
          return 'Choose which seat you play.';
        }
        const openingOffer = draft.openingOffer;
        if (openingOffer) {
          const scenario = get().getResolvedScenario(draft.scenarioId);
          if (!scenario) return 'Choose a scenario before configuring an opening offer.';
          if (
            Object.keys(openingOffer).length !== scenario.issues.length ||
            scenario.issues.some((issue) => !(issue.id in openingOffer))
          ) {
            return 'Set an opening value for every scenario issue.';
          }
          for (const issue of scenario.issues) {
            const value = openingOffer[issue.id];
            if (!Number.isFinite(value) || value < issue.min || value > issue.max) {
              return `Set a valid opening value for ${issue.label}.`;
            }
            const stepCount = (value - issue.min) / issue.step;
            if (Math.abs(stepCount - Math.round(stepCount)) >= 1e-8) {
              return `Set the opening value for ${issue.label} to a valid step.`;
            }
          }
          if (scenario.constraint?.type === 'sum') {
            const { total, derived, of } = scenario.constraint;
            if (
              Math.abs(
                openingOffer[derived] +
                  of.reduce((sum, id) => sum + openingOffer[id], 0) -
                  total,
              ) >= 1e-8
            ) {
              return 'The Budget opening offer must equal the shared total.';
            }
          }
        }
        return null;
      },

      buildEngineConfig: () => {
        const { draft } = get();
        const resolvedScenario = get().getResolvedScenario(draft.scenarioId);
        const { buildEngineConfig } = require('@/engine/simulation');
        return buildEngineConfig({
          scenarioId: draft.scenarioId!,
          mode: draft.mode!,
          seats: draft.seats,
          human: draft.human,
          climate: draft.climate,
          eventFreq: draft.eventFreq,
          rounds: draft.rounds,
          deadlockN: draft.deadlockN,
          backdrop: draft.backdrop,
          roles: draft.roles,
          autonomy: draft.autonomy,
          tab: draft.tab,
          roleOverrides: draft.roleOverrides,
          openingOffer: draft.openingOffer,
          customScenario: resolvedScenario || undefined,
        });
      },
    }),
    {
      name: 'na.config',
      storage: createJSONStorage(() => {
        if (typeof window !== 'undefined') return localStorage;
        return { getItem: () => null, setItem: () => {}, removeItem: () => {} };
      }),
      partialize: (state) => ({
        draft: {
          scenarioId: state.draft.scenarioId,
          mode: state.draft.mode,
          seats: state.draft.seats,
          human: state.draft.human,
          climate: state.draft.climate,
          eventFreq: state.draft.eventFreq,
          rounds: state.draft.rounds,
          deadlockN: state.draft.deadlockN,
          backdrop: state.draft.backdrop,
          roles: state.draft.roles,
          autonomy: state.draft.autonomy,
          tab: state.draft.tab,
          customName: state.draft.customName,
          customBlurb: state.draft.customBlurb,
          customIssues: state.draft.customIssues,
          customRoles: state.draft.customRoles,
          customEvents: state.draft.customEvents,
          roleOverrides: state.draft.roleOverrides,
          openingOffer: state.draft.openingOffer,
        },
      }),
    }
  )
);
