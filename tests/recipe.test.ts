import { describe, expect, it } from "vitest";
import { checkRecipe, isSafeComfort, findIngredients, renderStep } from "../src/core/recipe.ts";
import { pancakes } from "./fixtures.ts";

const source = "all-purpose flour granulated sugar buttermilk eggs unsalted butter salt";
const original = { scale: 1, unitSystem: "original" } as const;

describe("checkRecipe", () => {
  it("passes a faithful recipe unchanged", () => {
    expect(checkRecipe(pancakes, source)).toEqual({ recipe: pancakes, warnings: [] });
  });
  it("flags an ingredient the source never mentions", () => {
    const invented = { ...pancakes, ingredients: [...pancakes.ingredients, { ...pancakes.ingredients[0]!, id: "vanilla", name: "vanilla extract" }] };
    expect(checkRecipe(invented, source).warnings[0]).toContain("vanilla extract");
  });
  it("matches plurals and accents", () => {
    const r = { ...pancakes, ingredients: [{ ...pancakes.ingredients[0]!, name: "jalapeño" }, { ...pancakes.ingredients[0]!, id: "t", name: "tomato" }] };
    expect(checkRecipe({ ...r, steps: [] }, "2 jalapenos and 3 tomatoes").warnings).toEqual([]);
  });
  it("drops amounts that are not in the step text", () => {
    const bad = structuredClone(pancakes);
    bad.steps[0]!.amounts[0]!.text = "3 cups";
    const out = checkRecipe(bad, source);
    expect(out.recipe.steps[0]!.amounts).toHaveLength(1);
    expect(out.warnings).toHaveLength(1);
  });
  it("repairs duplicate ids and removes dangling references", () => {
    const bad = structuredClone(pancakes);
    bad.ingredients[1]!.id = "flour";
    bad.steps[1]!.ingredientIds.push("ghost");
    const out = checkRecipe(bad, source).recipe;
    expect(out.ingredients[1]!.id).toBe("flour-2");
    expect(out.steps[1]!.ingredientIds).not.toContain("ghost");
  });
});

describe("renderStep", () => {
  it("scales amounts but not the pan size", () => {
    expect(renderStep(pancakes, 0, { scale: 2, unitSystem: "original" })).toBe("Whisk 4 cups flour with ¼ cup sugar in a 9-inch bowl.");
  });
  it("does not scale times or temperatures", () => {
    expect(renderStep(pancakes, 2, { scale: 2, unitSystem: "metric" })).toBe(pancakes.steps[2]!.text);
  });
  it("converts, and has a spoken form", () => {
    expect(renderStep(pancakes, 0, { scale: 0.25, unitSystem: "original" }, true)).toContain("half a cup flour");
    expect(renderStep(pancakes, 0, { scale: 1, unitSystem: "metric" })).toContain("240 g flour");
    expect(renderStep(pancakes, 0, original)).toBe(pancakes.steps[0]!.text);
  });
  it("handles the same amount twice", () => {
    const r = structuredClone(pancakes);
    r.steps[0]!.text = "Mix 1 cup flour and 1 cup sugar.";
    r.steps[0]!.amounts = [
      { text: "1 cup", ingredientId: "flour", quantity: 1, quantityMax: null, unit: "cup" },
      { text: "1 cup", ingredientId: "sugar", quantity: 1, quantityMax: null, unit: "cup" },
    ];
    expect(renderStep(r, 0, { scale: 1, unitSystem: "metric" })).toBe("Mix 120 g flour and 200 g sugar.");
  });
});

describe("findIngredients", () => {
  it.each([["flour", "flour"], ["the butter", "butter"], ["egg", "eggs"], ["Buttermilk", "buttermilk"]])("%s", (query, id) => {
    expect(findIngredients(pancakes, query).map((i) => i.id)).toEqual([id]);
  });
  it("returns nothing for an ingredient that is not there", () => {
    expect(findIngredients(pancakes, "vanilla")).toEqual([]);
  });
});

describe("translated recipes", () => {
  const translated = (originalName: string) => checkRecipe({
    title: "Nikujaga", servings: 4, steps: [],
    ingredients: [{ id: "beef", name: "beef", originalName, quantity: 200, quantityMax: null, unit: "g", preparation: null, optional: false }],
  }, "材料\n牛肉 200g").warnings;
  it("accepts an ingredient whose original name is in the source, in any script", () => expect(translated("牛肉")).toEqual([]));
  it("flags an ingredient the source never named", () => expect(translated("豚肉")[0]).toContain("豚肉"));
});

describe("comforting lines", () => {
  it.each(["You'll smell it when it's ready.", "Don't worry if it looks a bit rough."])("keeps: %s", (s) => expect(isSafeComfort(s)).toBe(true));
  it.each(["Give it ten minutes.", "Add 2 more.", "A little pink is fine.", "It's ready when it loses its pinkness.", "It's safe to leave it out."])("drops: %s", (s) => expect(isSafeComfort(s)).toBe(false));
});
