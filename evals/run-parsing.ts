/** Parses every recipe with the live model. npm run eval:parsing -- [--model claude-opus-5-6] */
import Anthropic from "@anthropic-ai/sdk";
import { words, type Recipe } from "../src/core/recipe.ts";
import { percentile } from "../src/core/stats.ts";
import { UserError } from "../src/server/fetchRecipe.ts";
import { DEFAULT_PARSER_MODEL, parseRecipe } from "../src/server/parseRecipe.ts";
import { parsingCases, type ParsingCase } from "./recipes.ts";
import { mapLimit, option, pct, requireKey, save } from "./shared.ts";

requireKey();
const model = option("model", process.env.PARSER_MODEL || DEFAULT_PARSER_MODEL);
const client = new Anthropic();

interface Check { field: string; ok: boolean; detail?: string }

function compare(c: ParsingCase, recipe: Recipe | null): Check[] {
  const { expected } = c;
  if (!expected) return [{ field: "refused", ok: recipe === null }];
  if (!recipe) return [{ field: "parsed", ok: false }];
  const checks: Check[] = [];
  const check = (field: string, actual: unknown, want: unknown, ok = actual === want) => checks.push({ field, ok, ...(ok ? {} : { detail: `got ${JSON.stringify(actual)}, want ${String(want)}` }) });

  check("title", recipe.title, expected.title, expected.title.test(recipe.title));
  check("servings", recipe.servings, expected.servings);
  const left = [...recipe.ingredients];
  // Longest names first, so "brown sugar" is claimed before "sugar" looks for a match.
  for (const [name, quantity, unit, max] of [...expected.ingredients].sort((a, b) => b[0].length - a[0].length)) {
    const want = words(name);
    const i = left.findIndex((ing) => want.every((w) => words(ing.name).includes(w)));
    const found = i >= 0 ? left.splice(i, 1)[0]! : null;
    check(`${name}: found`, found !== null, true);
    check(`${name}: quantity`, found?.quantity ?? null, quantity, found !== null && found.quantity === quantity);
    check(`${name}: unit`, found?.unit ?? null, unit, found !== null && found.unit === unit);
    if (max !== undefined) check(`${name}: max`, found?.quantityMax ?? null, max);
  }
  // The prompt allows water that the steps use but the list leaves out.
  const extra = left.filter((i) => !/water/i.test(i.name)).map((i) => i.name);
  check("no extra ingredients", extra, "none", extra.length === 0);
  const [min, most] = expected.steps;
  check("step count", recipe.steps.length, `${min}-${most}`, recipe.steps.length >= min && recipe.steps.length <= most);
  const times = recipe.steps.flatMap((s) => s.timings.map((t) => `${t.minSeconds}-${t.maxSeconds}`));
  for (const [lo, hi] of expected.timings) {
    const i = times.indexOf(`${lo}-${hi}`);
    if (i >= 0) times.splice(i, 1);
    check(`timing ${lo}-${hi}`, i >= 0 ? `${lo}-${hi}` : times, `${lo}-${hi}`, i >= 0);
  }
  check("no extra timings", times, "none", times.length === 0);
  const amounts = recipe.steps.flatMap((s) => s.amounts.map((a) => a.text.toLowerCase()));
  for (const a of expected.amounts) check(`step amount "${a}"`, amounts, a, amounts.includes(a.toLowerCase()));
  if (expected.absent) check("ignores noise", "", expected.absent, !expected.absent.test(JSON.stringify(recipe)));
  return checks;
}

const results = await mapLimit(parsingCases, 4, async (c) => {
  const start = performance.now();
  let recipe: Recipe | null = null;
  let warnings: string[] = [];
  let error: string | null = null;
  try {
    ({ recipe, warnings } = await parseRecipe(client, c.text, model));
  } catch (err) {
    if (!(err instanceof UserError)) error = err instanceof Error ? `${err.name}: ${err.message}`.slice(0, 300) : "unknown";
  }
  // An API failure on the refusal case must not pass as a refusal.
  const checks = error ? [{ field: "request", ok: false, detail: error }] : compare(c, recipe);
  return { id: c.id, why: c.why, seconds: Number(((performance.now() - start) / 1000).toFixed(1)), checks, warnings, recipe };
});

let right = 0;
let total = 0;
for (const r of results) {
  const ok = r.checks.filter((x) => x.ok).length;
  right += ok;
  total += r.checks.length;
  console.log(`${ok === r.checks.length ? "✓" : "✗"} ${r.id}: ${ok}/${r.checks.length} fields, ${r.seconds}s`);
  for (const x of r.checks.filter((x) => !x.ok)) console.log(`    ${x.field}: ${x.detail ?? "failed"}`);
  for (const w of r.warnings) console.log(`    warning: ${w}`);
}
const summary = {
  model, recipes: results.length, fieldAccuracy: pct(right, total), fields: `${right}/${total}`,
  perfectRecipes: results.filter((r) => r.checks.every((x) => x.ok)).length,
  seconds: { p50: percentile(results.map((r) => r.seconds), 50), max: Math.max(...results.map((r) => r.seconds)) },
};
console.log(summary);
save(`parsing-${model}`, { summary, results });
