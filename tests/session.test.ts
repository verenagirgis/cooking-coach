import { describe, expect, it } from "vitest";
import { LIMITS, createSession, isDone, reduce, secondsLeft, type Action } from "../src/core/session.ts";
import { pancakes } from "./fixtures.ts";

const NOW = 1_000_000;
const run = (...actions: Action[]) => actions.reduce(reduce, createSession(pancakes));
const set = (label: string, seconds: number, now = NOW): Action => ({ type: "timer/set", label, seconds, now });

describe("steps", () => {
  it("moves forward, finishes, and comes back to the last step", () => {
    expect(run({ type: "next" }).stepIndex).toBe(1);
    const done = run({ type: "next" }, { type: "next" }, { type: "next" });
    expect(done).toMatchObject({ stepIndex: 2, finished: true });
    expect(reduce(done, { type: "back" })).toMatchObject({ stepIndex: 2, finished: false });
  });
  it("stays on the first step when going back", () => expect(run({ type: "back" }).stepIndex).toBe(0));
  it.each([-1, 3, 1.5, NaN])("rejects step index %s", (stepIndex) => {
    expect(() => run({ type: "goto", stepIndex })).toThrow(/steps 1 to 3/);
  });
  it("never changes the session it was given", () => {
    const before = createSession(pancakes);
    const copy = structuredClone(before);
    reduce(before, { type: "next" });
    reduce(before, set("pasta", 60));
    expect(before).toEqual(copy);
  });
});

describe("scale", () => {
  it("is absolute, so doubling twice is still double", () => {
    expect(run({ type: "scale", factor: 2 }, { type: "scale", factor: 2 }).scale).toBe(2);
  });
  it.each([0, -1, 21, Infinity, NaN])("rejects %s", (factor) => expect(() => run({ type: "scale", factor })).toThrow());
});

describe("checklist", () => {
  it("does not duplicate and can be undone", () => {
    const on: Action = { type: "check", ingredientId: "eggs", checked: true };
    expect(run(on, on).checked).toEqual(["eggs"]);
    expect(run(on, { ...on, checked: false }).checked).toEqual([]);
  });
});

describe("timers", () => {
  it("computes time left from the clock", () => {
    const [t] = run(set("Pasta timer", 540)).timers;
    expect(t!.label).toBe("pasta");
    expect(secondsLeft(t!, NOW + 60_000)).toBe(480);
    expect(isDone(t!, NOW + 539_999)).toBe(false);
    expect(isDone(t!, NOW + 540_000)).toBe(true);
    expect(secondsLeft(t!, NOW + 999_999)).toBe(0);
  });
  it("runs several, and numbers duplicate names", () => {
    expect(run(set("pasta", 60), set("sauce", 90), set("pasta", 30)).timers.map((t) => t.label)).toEqual(["pasta", "sauce", "pasta 2"]);
  });
  it("lets a new timer take a finished timer's name", () => {
    const s = run(set("pancakes", 60), set("pancakes", 60, NOW + 61_000));
    expect(s.timers).toHaveLength(1);
    expect(s.timers[0]!.endsAt).toBe(NOW + 121_000);
  });
  it("gives every timer a different id, even after a cancel", () => {
    const s = run(set("a", 60), set("b", 60), { type: "timer/cancel", id: "t1" }, set("c", 60));
    expect(new Set(s.timers.map((t) => t.id)).size).toBe(2);
  });
  it("adds and removes time", () => {
    const s = run(set("pasta", 60), { type: "timer/adjust", id: "t1", deltaSeconds: 120, now: NOW + 30_000 });
    expect(secondsLeft(s.timers[0]!, NOW + 30_000)).toBe(150);
    expect(() => reduce(s, { type: "timer/adjust", id: "t1", deltaSeconds: -500, now: NOW })).toThrow();
  });
  it("restarts a finished timer from now, not from when it ended", () => {
    const s = run(set("pasta", 60), { type: "timer/adjust", id: "t1", deltaSeconds: 120, now: NOW + 600_000 });
    expect(secondsLeft(s.timers[0]!, NOW + 600_000)).toBe(120);
  });
  it.each([0, -5, 86_401, NaN])("rejects a duration of %s", (s) => expect(() => run(set("x", s))).toThrow());
  it("limits how many run at once", () => {
    const many = Array.from({ length: LIMITS.maxTimers }, (_, i) => set(`t${i}`, 60));
    expect(() => run(...many, set("extra", 60))).toThrow(/10 timers/);
  });
});
