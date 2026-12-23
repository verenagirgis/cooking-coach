import type { Recipe } from "./recipe.ts";
import type { UnitSystem } from "./units.ts";

export interface Timer {
  id: string;
  label: string;
  durationSeconds: number;
  /** Absolute time in epoch milliseconds. Time left is always computed from this. */
  endsAt: number;
}

export interface Session {
  recipe: Recipe;
  stepIndex: number;
  finished: boolean;
  scale: number;
  unitSystem: UnitSystem;
  checked: string[];
  timers: Timer[];
}

export type Action =
  | { type: "next" }
  | { type: "back" }
  | { type: "goto"; stepIndex: number }
  | { type: "scale"; factor: number }
  | { type: "units"; system: UnitSystem }
  | { type: "check"; ingredientId: string; checked: boolean }
  | { type: "timer/set"; label: string; seconds: number; now: number }
  | { type: "timer/adjust"; id: string; deltaSeconds: number; now: number }
  | { type: "timer/cancel"; id: string };

export const LIMITS = {
  minScale: 0.1,
  maxScale: 20,
  maxTimers: 10,
  maxTimerSeconds: 24 * 3600,
} as const;

/** Thrown for a request that breaks a rule. The message is written for the model to act on. */
export class RuleError extends Error {}

export function createSession(recipe: Recipe): Session {
  return { recipe, stepIndex: 0, finished: false, scale: 1, unitSystem: "original", checked: [], timers: [] };
}

export const secondsLeft = (timer: Timer, now: number) => Math.max(0, Math.ceil((timer.endsAt - now) / 1000));
export const isDone = (timer: Timer, now: number) => timer.endsAt <= now;

/** Shared, so the server can prepare the audio before the timer ends. */
export const timerDoneText = (label: string) => `That's the time up on your ${label}. Go and have a look, there's no panic.`;

function uniqueLabel(timers: Timer[], label: string): string {
  const taken = new Set(timers.map((t) => t.label));
  let candidate = label;
  for (let n = 2; taken.has(candidate); n++) candidate = `${label} ${n}`;
  return candidate;
}

function checkSeconds(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 1 || seconds > LIMITS.maxTimerSeconds) {
    throw new RuleError("A timer must be between 1 second and 24 hours.");
  }
}

/** The only code that changes a session. Pure: the caller supplies the time. */
export function reduce(session: Session, action: Action): Session {
  const last = session.recipe.steps.length - 1;
  switch (action.type) {
    case "next":
      return session.stepIndex >= last ? { ...session, finished: true } : { ...session, stepIndex: session.stepIndex + 1 };
    case "back":
      // From the finished screen, "back" returns to the last step rather than skipping it.
      return session.finished ? { ...session, finished: false } : { ...session, stepIndex: Math.max(0, session.stepIndex - 1) };
    case "goto":
      if (!Number.isInteger(action.stepIndex) || action.stepIndex < 0 || action.stepIndex > last) {
        throw new RuleError(`This recipe has steps 1 to ${last + 1}.`);
      }
      return { ...session, stepIndex: action.stepIndex, finished: false };
    case "scale":
      if (!Number.isFinite(action.factor) || action.factor < LIMITS.minScale || action.factor > LIMITS.maxScale) {
        throw new RuleError(`The scale must be between ${LIMITS.minScale} and ${LIMITS.maxScale} times the original recipe.`);
      }
      return { ...session, scale: action.factor };
    case "units":
      return { ...session, unitSystem: action.system };
    case "check": {
      const others = session.checked.filter((id) => id !== action.ingredientId);
      return { ...session, checked: action.checked ? [...others, action.ingredientId] : others };
    }
    case "timer/set": {
      checkSeconds(action.seconds);
      const running = session.timers.filter((t) => !isDone(t, action.now));
      if (running.length >= LIMITS.maxTimers) throw new RuleError(`Only ${LIMITS.maxTimers} timers can run at once.`);
      const label = action.label.trim().toLowerCase().replace(/\s*timer$/, "").slice(0, 40) || "timer";
      // A finished timer gives up its name, so a second batch can reuse it.
      const kept = session.timers.filter((t) => t.label !== label || !isDone(t, action.now));
      const nextId = Math.max(0, ...session.timers.map((t) => Number(t.id.slice(1)))) + 1;
      return {
        ...session,
        timers: [...kept, {
          id: `t${nextId}`,
          label: uniqueLabel(kept, label),
          durationSeconds: action.seconds,
          endsAt: action.now + action.seconds * 1000,
        }],
      };
    }
    case "timer/adjust": {
      const timer = session.timers.find((t) => t.id === action.id);
      if (!timer) throw new RuleError("That timer does not exist.");
      const left = Math.max(0, timer.endsAt - action.now) / 1000 + action.deltaSeconds;
      checkSeconds(left);
      const updated = {
        ...timer,
        durationSeconds: Math.max(1, timer.durationSeconds + action.deltaSeconds),
        endsAt: action.now + left * 1000,
      };
      return { ...session, timers: session.timers.map((t) => (t.id === timer.id ? updated : t)) };
    }
    case "timer/cancel":
      return { ...session, timers: session.timers.filter((t) => t.id !== action.id) };
  }
}
