import { describe, expect, it } from "vitest";
import { commandCases } from "../evals/commands.ts";
import { scoreCase } from "../evals/score.ts";
import { route } from "../src/core/router.ts";
import { sampleRecipe } from "../src/core/sample.ts";
import { checkRecipe } from "../src/core/recipe.ts";
import { TOOLS } from "../src/core/tools.ts";

const byId = (id: string) => commandCases.find((c) => c.id === id)!;

describe("eval cases", () => {
  it("are plentiful, unique, and cover every tool", () => {
    expect(commandCases.length).toBeGreaterThanOrEqual(25);
    expect(new Set(commandCases.map((c) => c.id)).size).toBe(commandCases.length);
    const used = new Set<string>(commandCases.flatMap((c) => c.expect.map((e) => e.tool)));
    expect(Object.keys(TOOLS).filter((t) => !used.has(t))).toEqual([]);
  });
  // The eval report counts routed commands as correct, so that has to be proven here.
  it.each(commandCases.filter((c) => route(c.say, true)).map((c) => [c.id, c] as const))("router is right on: %s", (_id, c) => {
    const { tool, args } = scoreCase(c, [route(c.say, true)!], "");
    expect(tool && args!.right === args!.total).toBe(true);
  });
  it("uses a sample recipe that passes its own checks", () => {
    const source = JSON.stringify(sampleRecipe.ingredients.map((i) => i.name));
    expect(checkRecipe(sampleRecipe, source).warnings).toEqual([]);
  });
});

describe("scoreCase", () => {
  it("separates the wrong tool from the wrong argument", () => {
    const c = byId("timer-from-recipe");
    expect(scoreCase(c, [{ name: "get_timers", input: {} }], "")).toMatchObject({ tool: false, args: null });
    expect(scoreCase(c, [{ name: "set_timer", input: { label: "pasta", duration_seconds: 60 } }], "")).toMatchObject({ tool: true, args: { right: 1, total: 2 } });
  });
  it("counts an extra call as wrong", () => {
    const call = { name: "navigate", input: { action: "next", step: null } };
    expect(scoreCase(byId("next"), [call, call], "").tool).toBe(false);
  });
  it("pairs two calls to one tool in either order", () => {
    const calls = [{ name: "set_timer", input: { label: "chicken", duration_seconds: 360 } }, { name: "set_timer", input: { label: "pasta", duration_seconds: 600 } }];
    expect(scoreCase(byId("timer-two"), calls, "").args).toEqual({ right: 4, total: 4 });
  });
  it("accepts a listed alternative", () => {
    expect(scoreCase(byId("servings"), [{ name: "scale_recipe", input: { factor: 1.5, servings: null } }], "").tool).toBe(true);
  });
});
