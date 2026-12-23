import { z } from "zod";
import { UNITS, formatQuantity, present, speakQuantity, type UnitSystem } from "./units.ts";

/**
 * This schema is sent to the model as the structured-output format, so the
 * descriptions are instructions. Every field is required and uses null for
 * "not stated": the API can skip an optional field without an error.
 */
const quantityFields = {
  quantity: z.number().nullable().describe("Amount as a decimal (1 1/2 is 1.5). The low end of a range. null if not stated, e.g. 'salt to taste'."),
  quantityMax: z.number().nullable().describe("High end of a range such as '2-3 cloves'. null if there is no range."),
  unit: z.enum(UNITS).nullable().describe("null for whole items such as '2 eggs' or '1 onion'."),
};

export const IngredientSchema = z.object({
  id: z.string().describe("Short unique slug, e.g. 'brown-sugar'."),
  name: z.string().describe("The food only, singular or plural as written: 'all-purpose flour'. No amount or preparation."),
  originalName: z.string().nullable().describe("If the recipe is not in English: the ingredient's name exactly as the recipe writes it. An exact substring. null for an English recipe."),
  ...quantityFields,
  preparation: z.string().nullable().describe("e.g. 'finely chopped', 'at room temperature', 'divided'. null if none."),
  optional: z.boolean(),
});

export const AmountSchema = z.object({
  text: z.string().describe("The amount exactly as it appears in this step's text, e.g. '2 cups'. An exact substring. Never include the ingredient name."),
  ingredientId: z.string().describe("id of the ingredient this amount refers to."),
  ...quantityFields,
});

export const TimingSchema = z.object({
  label: z.string().describe("What is being timed, one or two words: 'pasta', 'sauce', 'dough'."),
  minSeconds: z.number(),
  maxSeconds: z.number().describe("Same as minSeconds when the recipe gives one time."),
});

export const StepSchema = z.object({
  text: z.string().describe("The instruction, in the recipe's own words, translated if it is not in English."),
  ingredientIds: z.array(z.string()).describe("ids of every ingredient used in this step."),
  amounts: z.array(AmountSchema).describe("Ingredient amounts written in the step text. Exclude temperatures, times and pan sizes."),
  timings: z.array(TimingSchema).describe("Durations the cook must wait. Empty if none."),
  comfort: z.string().describe("One short, reassuring sentence a mum would add while cooking this step beside them, such as what it will look or smell like, or that it's fine if it isn't perfect. Under 20 words, everyday speech. No numbers, times, temperatures, new ingredients, instructions, safety advice, pet names or exclamation marks."),
});

export const RecipeSchema = z.object({
  title: z.string(),
  servings: z.number().nullable().describe("Number of servings or pieces made. null if not stated."),
  ingredients: z.array(IngredientSchema),
  steps: z.array(StepSchema),
});

export type Ingredient = z.infer<typeof IngredientSchema>;
export type Step = z.infer<typeof StepSchema>;
export type Recipe = z.infer<typeof RecipeSchema>;

const STOP = new Set(["and", "the", "with", "for", "fresh", "large", "small", "medium"]);
const stem = (w: string) => w.replace(/(ies)$/, "y").replace(/(oes)$/, "o").replace(/s$/, "");
export const words = (s: string) =>
  s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f'’]/g, "").split(/[^a-z0-9]+/).filter(Boolean).map(stem);

const plain = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

const NUMBERS = /\d|\b(one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty|half|quarter|degrees?|minutes?|seconds?|hours?|cups?|spoons?|(table|tea)spoons?)\b/i;
const SAFETY = /\b(safe|safety|raw|pink\w*|undercooked|done|no longer|cooked through|bacteria|poison\w*|thermometer|fridge|leave (it|them) out)\b/i;
export const isSafeComfort = (s: string) => s.length <= 160 && !NUMBERS.test(s) && !SAFETY.test(s);

/**
 * Finds what a schema cannot: invented ingredients, dangling references, and
 * amounts that are not really in the step. Repairs what is safe to repair and
 * reports the rest, so a bad parse is visible rather than spoken.
 */
export function checkRecipe(recipe: Recipe, source: string): { recipe: Recipe; warnings: string[] } {
  const warnings: string[] = [];
  const sourceWords = new Set(words(source));

  const ids = new Set<string>();
  const ingredients = recipe.ingredients.map((ing) => {
    let id = ing.id;
    for (let n = 2; ids.has(id); n++) id = `${ing.id}-${n}`;
    ids.add(id);
    if (ing.originalName) {
      // A translated name cannot be looked up, so the original must be there word for word.
      if (!plain(source).includes(plain(ing.originalName))) {
        warnings.push(`"${ing.name}" (${ing.originalName}) does not appear in the original recipe text. Check it before you cook.`);
      }
      return { ...ing, id };
    }
    const significant = words(ing.name).filter((w) => w.length > 2 && !STOP.has(w));
    if (significant.length && !significant.some((w) => sourceWords.has(w))) {
      warnings.push(`"${ing.name}" does not appear in the original recipe text. Check it before you cook.`);
    }
    return { ...ing, id };
  });

  const steps = recipe.steps.map((step, i) => {
    const amounts = step.amounts.filter((a) => {
      const ok = a.text.length > 0 && step.text.includes(a.text) && ids.has(a.ingredientId);
      if (!ok) warnings.push(`Step ${i + 1}: the amount "${a.text}" could not be matched, so it will not change if you scale the recipe.`);
      return ok;
    });
    const timings = step.timings
      .filter((t) => t.minSeconds > 0)
      .map((t) => ({ ...t, maxSeconds: Math.max(t.minSeconds, t.maxSeconds) }));
    // These words are the model's own, so nothing a cook could act on wrongly may slip in.
    const comfort = isSafeComfort(step.comfort) ? step.comfort.trim() : "";
    return { ...step, comfort, amounts, timings, ingredientIds: step.ingredientIds.filter((id) => ids.has(id)) };
  });

  return { recipe: { ...recipe, ingredients, steps }, warnings };
}

type View = { scale: number; unitSystem: UnitSystem };

/** Step text with its amounts scaled and converted. */
export function renderStep(recipe: Recipe, index: number, { scale, unitSystem }: View, spoken = false): string {
  const step = recipe.steps[index]!;
  if (scale === 1 && unitSystem === "original") return step.text;
  let out = "";
  let rest = step.text;
  // Amounts are replaced left to right, so "1 cup ... 1 cup" maps each to its own ingredient.
  const ordered = step.amounts
    .map((a, order) => ({ a, order, at: step.text.indexOf(a.text) }))
    .sort((x, y) => x.at - y.at || x.order - y.order);
  for (const { a } of ordered) {
    const at = rest.indexOf(a.text);
    if (at < 0) continue;
    const name = recipe.ingredients.find((i) => i.id === a.ingredientId)?.name ?? "";
    const q = present(a, scale, unitSystem, name);
    out += rest.slice(0, at) + (spoken ? speakQuantity(q) : formatQuantity(q));
    rest = rest.slice(at + a.text.length);
  }
  return out + rest;
}

export function ingredientAmount(ing: Ingredient, { scale, unitSystem }: View, spoken = false): string {
  const q = present(ing, scale, unitSystem, ing.name);
  return spoken ? speakQuantity(q) : formatQuantity(q);
}

/** Finds the ingredient a cook means: by id, by exact name, then by shared words. */
export function findIngredients(recipe: Recipe, query: string): Ingredient[] {
  const q = query.trim().toLowerCase();
  const exact = recipe.ingredients.filter((i) => i.id === q || i.name.toLowerCase() === q);
  if (exact.length) return exact;
  const wanted = words(query).filter((w) => !["the", "a", "an", "my", "some", "of", "more"].includes(w));
  if (!wanted.length) return [];
  const all = recipe.ingredients.filter((i) => {
    const have = new Set(words(i.name));
    return wanted.every((w) => have.has(w));
  });
  if (all.length) return all;
  return recipe.ingredients.filter((i) => {
    const have = words(i.name);
    return have.length > 0 && have.every((w) => wanted.includes(w));
  });
}
