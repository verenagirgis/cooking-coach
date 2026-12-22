/** Units, conversion between them, and how amounts are written and spoken. */

export const UNITS = [
  "g", "kg", "oz", "lb",
  "ml", "l", "tsp", "tbsp", "fl_oz", "cup", "pint", "quart", "gallon",
  "stick", "clove", "can", "package", "bunch", "sprig", "slice", "pinch", "dash", "piece",
] as const;
export type Unit = (typeof UNITS)[number];
export type UnitSystem = "original" | "metric" | "us";

export interface Quantity {
  quantity: number | null;
  quantityMax: number | null;
  unit: Unit | null;
}

const GRAMS: Partial<Record<Unit, number>> = { g: 1, kg: 1000, oz: 28.3495, lb: 453.592 };
const MILLILITRES: Partial<Record<Unit, number>> = {
  ml: 1, l: 1000, tsp: 4.92892, tbsp: 14.7868, fl_oz: 29.5735,
  cup: 236.588, pint: 473.176, quart: 946.353, gallon: 3785.41,
};

/**
 * Grams per US cup, from King Arthur Baking's ingredient weight chart.
 * Order matters: the first entry whose words all appear in the name wins, so
 * specific names come before general ones.
 */
const GRAMS_PER_CUP: { words: string[]; grams: number; liquid?: boolean }[] = [
  { words: ["whole", "wheat", "flour"], grams: 113 },
  { words: ["bread", "flour"], grams: 120 },
  { words: ["all-purpose", "flour"], grams: 120 },
  { words: ["plain", "flour"], grams: 120 },
  { words: ["brown", "sugar"], grams: 213 },
  { words: ["powdered", "sugar"], grams: 113 },
  { words: ["confectioners", "sugar"], grams: 113 },
  { words: ["icing", "sugar"], grams: 113 },
  { words: ["peanut", "butter"], grams: 270 },
  { words: ["buttermilk"], grams: 227, liquid: true },
  { words: ["maple", "syrup"], grams: 312, liquid: true },
  { words: ["sour", "cream"], grams: 227 },
  { words: ["cream", "cheese"], grams: 227 },
  { words: ["heavy", "cream"], grams: 227, liquid: true },
  { words: ["whipping", "cream"], grams: 227, liquid: true },
  { words: ["chocolate", "chips"], grams: 170 },
  { words: ["olive", "oil"], grams: 200, liquid: true },
  { words: ["vegetable", "oil"], grams: 198, liquid: true },
  { words: ["rolled", "oats"], grams: 113 },
  { words: ["cocoa"], grams: 84 },
  { words: ["cornstarch"], grams: 112 },
  { words: ["parmesan"], grams: 100 },
  { words: ["breadcrumbs"], grams: 112 },
  { words: ["honey"], grams: 336, liquid: true },
  { words: ["yogurt"], grams: 227 },
  { words: ["rice"], grams: 198 },
  { words: ["butter"], grams: 226 },
  { words: ["flour"], grams: 120 },
  { words: ["sugar"], grams: 198 },
  { words: ["milk"], grams: 227, liquid: true },
  { words: ["water"], grams: 227, liquid: true },
];
/** Names that contain a listed word but are a different food. */
const DIFFERENT_FOOD =
  /\b(almond|coconut|rice|corn|rye|oat|chickpea|semolina|gluten[- ]free|cake|self[- ]rising)\s+(flour|milk|butter|sugar|water)\b|\b(rice|rose|sparkling|orange blossom) (vinegar|noodles?|wine|water|paper|krispies)\b|\bcondensed\b|\bpowdered milk\b|\bmilk powder\b|\bmilk chocolate\b|\bsugar snap\b|\bcooked rice\b|\bwater chestnuts?\b|\bbutter(nut|cup| lettuce| beans?)\b/i;

function lookup(name: string) {
  if (DIFFERENT_FOOD.test(name)) return null;
  const words = new Set(name.toLowerCase().replace(/['’]/g, "").split(/[^a-z-]+/));
  return GRAMS_PER_CUP.find((e) => e.words.every((w) => words.has(w))) ?? null;
}

/** Grams per millilitre for a named ingredient, or null when we have no figure. */
export function densityOf(name: string): number | null {
  const entry = lookup(name);
  return entry ? entry.grams / MILLILITRES.cup! : null;
}

export type ConversionResult =
  | { ok: true; quantity: number; usedDensity: boolean }
  | { ok: false; reason: "needs_ingredient" | "unknown_density" | "not_convertible" };

export function convert(quantity: number, from: Unit, to: Unit, ingredient?: string | null): ConversionResult {
  if (from === to) return { ok: true, quantity, usedDensity: false };
  if (from === "stick") {
    // A US stick of butter is 1/4 lb. No other use of "stick" converts.
    if (!ingredient || !/\bbutter\b|\bmargarine\b/i.test(ingredient)) return { ok: false, reason: "not_convertible" };
    return convert(quantity * 113.4, "g", to, ingredient);
  }
  const [fg, tg, fm, tm] = [GRAMS[from], GRAMS[to], MILLILITRES[from], MILLILITRES[to]];
  if (fg && tg) return { ok: true, quantity: (quantity * fg) / tg, usedDensity: false };
  if (fm && tm) return { ok: true, quantity: (quantity * fm) / tm, usedDensity: false };
  if (!((fg && tm) || (fm && tg))) return { ok: false, reason: "not_convertible" };
  if (!ingredient) return { ok: false, reason: "needs_ingredient" };
  const density = densityOf(ingredient);
  if (density === null) return { ok: false, reason: "unknown_density" };
  const result = fm ? (quantity * fm * density) / tg! : (quantity * fg!) / density / tm!;
  return { ok: true, quantity: result, usedDensity: true };
}

const mapQ = (q: Quantity, unit: Unit | null, f: (n: number) => number): Quantity => ({
  quantity: q.quantity === null ? null : f(q.quantity),
  quantityMax: q.quantityMax === null ? null : f(q.quantityMax),
  unit,
});

const convertAll = (q: Quantity, to: Unit, name: string): Quantity | null => {
  if (!q.unit || !convert(1, q.unit, to, name).ok) return null;
  return mapQ(q, to, (n) => (convert(n, q.unit!, to, name) as { quantity: number }).quantity);
};

/** Moves an amount to a size of unit a cook would use: 6 tsp becomes 2 tbsp. */
function tidy(q: Quantity): Quantity {
  const n = q.quantity;
  if (n === null || q.quantityMax !== null) return q;
  const whole = (x: number) => Math.abs(x - Math.round(x)) < 1e-6;
  if (q.unit === "tsp" && n >= 3 && whole(n / 3)) return tidy({ ...q, quantity: n / 3, unit: "tbsp" });
  if (q.unit === "tbsp" && n >= 4 && whole(n / 4)) return { ...q, quantity: n / 16, unit: "cup" };
  if (q.unit === "cup" && n < 0.24) return { ...q, quantity: n * 16, unit: "tbsp" };
  if (q.unit === "tbsp" && n < 0.99) return { ...q, quantity: n * 3, unit: "tsp" };
  if (q.unit === "g" && n >= 1000) return { ...q, quantity: n / 1000, unit: "kg" };
  if (q.unit === "ml" && n >= 1000) return { ...q, quantity: n / 1000, unit: "l" };
  if (q.unit === "oz" && n >= 16) return { ...q, quantity: n / 16, unit: "lb" };
  return q;
}

/** Scales an amount and expresses it in the chosen system. Unconvertible amounts keep their unit. */
export function present(q: Quantity, scale: number, system: UnitSystem, ingredient: string): Quantity {
  const scaled = mapQ(q, q.unit, (n) => n * scale);
  if (!scaled.unit || system === "original") return scale === 1 ? scaled : tidy(scaled);
  if (system === "metric") {
    // Spoons are used in metric kitchens too, so small amounts stay in spoons. Tidying
    // first turns 4 tbsp into 1/4 cup, which is large enough to weigh.
    const sized = tidy(scaled);
    const unit = sized.unit!;
    if (["g", "kg", "ml", "l", "tsp", "tbsp"].includes(unit)) return sized;
    const entry = lookup(ingredient);
    const asGrams = GRAMS[unit] || unit === "stick" || (entry && !entry.liquid);
    return tidy((asGrams ? convertAll(sized, "g", ingredient) : convertAll(sized, "ml", ingredient)) ?? sized);
  }
  if (scaled.unit === "g" || scaled.unit === "kg") return tidy(convertAll(scaled, "oz", ingredient)!);
  if (scaled.unit === "ml" || scaled.unit === "l") {
    const ml = scaled.unit === "l" ? (scaled.quantity ?? 0) * 1000 : (scaled.quantity ?? 0);
    return convertAll(scaled, ml < 14 ? "tsp" : ml < 59 ? "tbsp" : "cup", ingredient)!;
  }
  return tidy(scaled);
}

const FRACTIONS: [number, string, string][] = [
  [1 / 8, "⅛", "an eighth"], [1 / 4, "¼", "a quarter"], [1 / 3, "⅓", "a third"],
  [3 / 8, "⅜", "three eighths"], [1 / 2, "½", "a half"], [5 / 8, "⅝", "five eighths"],
  [2 / 3, "⅔", "two thirds"], [3 / 4, "¾", "three quarters"], [7 / 8, "⅞", "seven eighths"],
];
const METRIC = new Set<Unit | null>(["g", "kg", "ml", "l"]);

function splitNumber(n: number): { whole: number; frac: [number, string, string] | null } {
  const whole = Math.floor(n + 0.04);
  const rest = n - whole;
  if (rest < 0.04) return { whole, frac: null };
  const frac = FRACTIONS.reduce((a, b) => (Math.abs(b[0] - rest) < Math.abs(a[0] - rest) ? b : a));
  return Math.abs(1 - rest) < Math.abs(frac[0] - rest) ? { whole: whole + 1, frac: null } : { whole, frac };
}

function metricNumber(n: number, unit: Unit | null): string {
  if (unit === "kg" || unit === "l") return String(Number(n.toFixed(2)));
  if (n >= 100) return String(Math.round(n / 5) * 5);
  return n >= 10 ? String(Math.round(n)) : String(Number(n.toFixed(1)));
}

export function formatNumber(n: number, unit: Unit | null): string {
  if (METRIC.has(unit)) return metricNumber(n, unit);
  if (n > 0 && n < 0.09) return String(Number(n.toPrecision(1)));
  const { whole, frac } = splitNumber(n);
  return frac ? `${whole || ""}${whole ? " " : ""}${frac[1]}` : String(whole);
}

const NAMES: Record<Unit, [display: string, singular: string, plural: string]> = {
  g: ["g", "gram", "grams"], kg: ["kg", "kilogram", "kilograms"],
  oz: ["oz", "ounce", "ounces"], lb: ["lb", "pound", "pounds"],
  ml: ["ml", "millilitre", "millilitres"], l: ["l", "litre", "litres"],
  tsp: ["tsp", "teaspoon", "teaspoons"], tbsp: ["tbsp", "tablespoon", "tablespoons"],
  fl_oz: ["fl oz", "fluid ounce", "fluid ounces"], cup: ["cup", "cup", "cups"],
  pint: ["pint", "pint", "pints"], quart: ["quart", "quart", "quarts"], gallon: ["gallon", "gallon", "gallons"],
  stick: ["stick", "stick", "sticks"], clove: ["clove", "clove", "cloves"], can: ["can", "can", "cans"],
  package: ["package", "package", "packages"], bunch: ["bunch", "bunch", "bunches"], sprig: ["sprig", "sprig", "sprigs"],
  slice: ["slice", "slice", "slices"], pinch: ["pinch", "pinch", "pinches"], dash: ["dash", "dash", "dashes"],
  piece: ["piece", "piece", "pieces"],
};
const ABBREVIATED = new Set<Unit>(["g", "kg", "oz", "lb", "ml", "l", "tsp", "tbsp", "fl_oz"]);

/** "1 ½ cups", "240 g", "2–3 tbsp". Empty for "to taste" amounts. */
export function formatQuantity(q: Quantity): string {
  if (q.quantity === null) return q.unit ? NAMES[q.unit][0] : "";
  const { plural } = spokenNumber(q.quantityMax ?? q.quantity, q.unit);
  const number = q.quantityMax === null
    ? formatNumber(q.quantity, q.unit)
    : `${formatNumber(q.quantity, q.unit)}–${formatNumber(q.quantityMax, q.unit)}`;
  if (!q.unit) return number;
  return `${number} ${ABBREVIATED.has(q.unit) ? NAMES[q.unit][0] : NAMES[q.unit][plural ? 2 : 1]}`;
}

function spokenNumber(n: number, unit: Unit | null): { text: string; plural: boolean; partial: boolean } {
  if (METRIC.has(unit)) {
    const text = metricNumber(n, unit);
    return { text, plural: text !== "1", partial: false };
  }
  const { whole, frac } = splitNumber(n);
  if (!frac) return { text: String(whole), plural: whole !== 1, partial: false };
  if (!whole) return { text: frac[2], plural: false, partial: true };
  return { text: `${whole} and ${frac[2]}`, plural: true, partial: false };
}

/** The same amount in words a voice reads well: "1 and a half cups", "a quarter of a teaspoon". */
export function speakQuantity(q: Quantity): string {
  if (q.quantity === null) return q.unit ? `a ${NAMES[q.unit][1]}` : "";
  const low = spokenNumber(q.quantity, q.unit);
  if (q.quantityMax !== null) {
    const high = spokenNumber(q.quantityMax, q.unit);
    return `${low.text} to ${high.text}${q.unit ? ` ${NAMES[q.unit][2]}` : ""}`;
  }
  if (!q.unit) return low.text;
  if (low.partial) {
    const noun = NAMES[q.unit][1];
    const article = /^[aeiou]/.test(noun) ? "an" : "a";
    return low.text === "a half" ? `half ${article} ${noun}` : `${low.text} of ${article} ${noun}`;
  }
  return `${low.text} ${NAMES[q.unit][low.plural ? 2 : 1]}`;
}

/** "9 minutes", "1 hour 30 minutes", "45 seconds". */
export function speakDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const parts: [number, string][] = [
    [Math.floor(total / 3600), "hour"], [Math.floor((total % 3600) / 60), "minute"], [total % 60, "second"],
  ];
  const used = parts.filter(([n]) => n > 0).map(([n, name]) => `${n} ${name}${n === 1 ? "" : "s"}`);
  return used.length ? used.join(" ") : "0 seconds";
}
