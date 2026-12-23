import { describe, expect, it } from "vitest";
import { createSession, reduce, type Session } from "../src/core/session.ts";
import { runTool, toolDefinitions } from "../src/core/tools.ts";
import { pancakes } from "./fixtures.ts";

const NOW = 1_000_000;
const fresh = createSession(pancakes);
const call = (name: string, input: unknown, session: Session = fresh) => runTool(name, input, session, NOW);
const say = (name: string, input: unknown, session?: Session) => {
  const r = call(name, input, session);
  if (!r.ok) throw new Error(r.error);
  return r.outcome.say;
};
const error = (name: string, input: unknown, session?: Session) => {
  const r = call(name, input, session);
  return r.ok ? null : r.error;
};
const withTimers = (...labels: string[]) =>
  labels.reduce((s, label) => reduce(s, { type: "timer/set", label, seconds: 300, now: NOW }), fresh);
const doubled = reduce(fresh, { type: "scale", factor: 2 });

describe("validation gate", () => {
  it.each([
    ["unknown tool", "launch_rocket", {}],
    ["inherited property", "constructor", {}],
    ["wrong type", "set_timer", { label: "pasta", duration_seconds: "nine" }],
    ["missing field", "set_timer", { label: "pasta" }],
    ["bad enum", "navigate", { action: "sideways", step: null }],
    ["fractional step", "navigate", { action: "goto", step: 1.5 }],
    ["step out of range", "navigate", { action: "goto", step: 99 }],
    ["goto without a step", "navigate", { action: "goto", step: null }],
    ["both scale arguments", "scale_recipe", { factor: 2, servings: 8 }],
    ["neither scale argument", "scale_recipe", { factor: null, servings: null }],
    ["negative amount", "convert_quantity", { quantity: -1, from_unit: "g", to_unit: "oz", ingredient: null }],
  ])("rejects: %s", (_label, name, input) => expect(call(name, input).ok).toBe(false));
});

describe("what the cook hears", () => {
  it("reads steps with scaled amounts", () => {
    expect(say("navigate", { action: "repeat", step: null }, doubled)).toBe("Of course. Whisk 4 cups flour with a quarter of a cup sugar in a 9-inch bowl.");
    expect(say("navigate", { action: "back", step: null })).toMatch(/^This is the very first step/);
  });
  it("answers amounts at the current scale", () => {
    expect(say("get_ingredient_amount", { ingredient: "butter" }, doubled)).toBe("You'll want half a cup of unsalted butter, melted.");
    expect(say("get_ingredient_amount", { ingredient: "eggs" }, doubled)).toBe("You'll want 4 eggs.");
    expect(say("get_ingredient_amount", { ingredient: "salt" })).toContain("doesn't give an amount");
  });
  it("scales by servings", () => {
    const r = call("scale_recipe", { factor: null, servings: 6 });
    expect(r.ok && r.outcome.session.scale).toBe(1.5);
    expect(r.ok && r.outcome.say).toContain("6 servings");
  });
  it("admits which amounts it can't convert", () => {
    const kale = structuredClone(fresh);
    kale.recipe.ingredients[0]!.name = "chopped kale";
    expect(say("set_units", { system: "metric" }, kale)).toContain("weight for chopped kale");
    expect(say("set_units", { system: "metric" })).not.toContain("reliable weight");
  });
  it("converts a single amount", () => {
    expect(say("convert_quantity", { quantity: 2, from_unit: "cup", to_unit: "g", ingredient: "all-purpose flour" })).toBe("2 cups of all-purpose flour is about 240 grams.");
  });
});

describe("timers", () => {
  it("needs no name when only one is running", () => {
    expect(say("cancel_timer", { label: null }, withTimers("pasta"))).toBe("All right, the pasta timer is off.");
    expect(error("cancel_timer", { label: null }, withTimers("pasta", "sauce"))).toContain("Ask which one");
  });
  it("lists the running timers when the name is wrong", () => {
    expect(error("get_timers", { label: "rice" }, withTimers("pasta", "sauce"))).toContain("pasta and sauce");
  });
  it("reports time left", () => {
    expect(say("get_timers", { label: null }, withTimers("pasta"))).toBe("Let me see. 5 minutes left for the pasta.");
    expect(say("get_timers", { label: null })).toBe("There's nothing on the timer just now.");
  });
});

describe("guardrails", () => {
  it("speaks a standard swap at this recipe's amount and labels it", () => {
    const text = say("find_substitution", { ingredient: "buttermilk", constraint: null })!;
    expect(text).toContain("1 and a half tablespoons of lemon juice");
    expect(text).toContain("not from this recipe");
  });
  it("tells the model to call it a guess when there is no standard swap", () => {
    const r = call("find_substitution", { ingredient: "eggs", constraint: null });
    expect(r.ok && r.outcome.forModel).toContain("best guess");
  });
  it("hands constraints to the model", () => {
    const r = call("find_substitution", { ingredient: "buttermilk", constraint: "no dairy" });
    expect(r.ok && r.outcome.forModel).toContain("no dairy");
  });
  it("says when an ingredient isn't in the recipe", () => {
    expect(error("get_ingredient_amount", { ingredient: "vanilla" })).toContain("not in this recipe");
  });
  it("speaks vetted food safety text, and is cautious off the list", () => {
    expect(say("food_safety", { topic: "poultry" })).toContain("165 degrees");
    const r = call("food_safety", { topic: "other" });
    expect(r.ok && r.outcome.forModel).toContain("when in doubt, throw it out");
  });
});

describe("tool definitions", () => {
  it("meet the rules for strict tools", () => {
    const defs = toolDefinitions();
    const json = JSON.stringify(defs);
    expect(json).not.toMatch(/"(minimum|maximum|exclusiveMinimum|oneOf|\$schema)"/);
    for (const d of defs) {
      const schema = d.input_schema as { additionalProperties?: unknown; required?: string[]; properties?: object };
      expect(schema.additionalProperties, d.name).toBe(false);
      expect(schema.required ?? []).toEqual(Object.keys(schema.properties ?? {}));
    }
  });
});
