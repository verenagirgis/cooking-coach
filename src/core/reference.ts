/** Fixed reference text: food safety and standard substitutions. */
import { convert, speakQuantity, type Unit } from "./units.ts";
import { words } from "./recipe.ts";

/**
 * Spoken word for word, never rephrased by the model. Temperatures and times
 * follow USDA FSIS and FoodSafety.gov:
 * fsis.usda.gov/food-safety/safe-food-handling-and-preparation/food-safety-basics
 */
export const FOOD_SAFETY = {
  poultry: "Cook all poultry, including ground poultry, to 165 degrees Fahrenheit, 74 Celsius, measured with a thermometer in the thickest part. Colour and clear juices are not reliable signs.",
  ground_meat: "Cook ground beef, pork, veal or lamb to 160 degrees Fahrenheit, 71 Celsius. Check with a thermometer, because colour is not a reliable sign.",
  whole_cuts_of_meat: "Cook whole cuts of beef, pork, veal or lamb to at least 145 degrees Fahrenheit, 63 Celsius, then rest them for at least 3 minutes.",
  fish_and_shellfish: "Cook fish to 145 degrees Fahrenheit, 63 Celsius, or until it is opaque and flakes easily with a fork.",
  eggs: "Cook eggs until the yolk and white are both firm, and egg dishes to 160 degrees Fahrenheit, 71 Celsius. If a dish uses raw or runny eggs, use pasteurised ones.",
  left_out: "Throw out perishable food that has been at room temperature for more than 2 hours, or more than 1 hour if it is hotter than 90 degrees Fahrenheit, 32 Celsius. If you're not sure how long it has been, throw it out.",
  storing_leftovers: "Refrigerate leftovers within 2 hours in shallow containers, and eat them within 3 to 4 days.",
  reheating: "Reheat leftovers to 165 degrees Fahrenheit, 74 Celsius, all the way through.",
  thawing: "Thaw food in the fridge, in cold water, or in the microwave, never on the counter. If you use cold water or the microwave, cook it straight away.",
  washing_raw_meat: "Don't wash raw chicken or other raw meat. It doesn't remove bacteria, and the splashes spread them around the kitchen. Cooking it fully is what makes it safe.",
  cross_contamination: "Keep raw meat and its juices away from everything else. Wash hands, boards and knives with hot soapy water after touching it. Boil a marinade that touched raw meat before using it as a sauce.",
} as const;
export type SafetyTopic = keyof typeof FOOD_SAFETY;
export const SAFETY_TOPICS = [...(Object.keys(FOOD_SAFETY) as SafetyTopic[]), "other" as const];

interface Substitution {
  words: string[];
  /** The amount being replaced. Amounts in braces scale with it. */
  per: [number, Unit | null];
  swap: string;
}

const SUBSTITUTIONS: Substitution[] = [
  { words: ["buttermilk"], per: [1, "cup"], swap: "{1 tbsp} of lemon juice or white vinegar, topped up with milk to {1 cup}. Let it stand for 5 minutes" },
  { words: ["sour", "cream"], per: [1, "cup"], swap: "{1 cup} of plain full-fat yogurt" },
  { words: ["heavy", "cream"], per: [1, "cup"], swap: "{0.75 cup} of milk with {0.25 cup} of melted butter. It works for cooking and baking, but it won't whip" },
  { words: ["baking", "powder"], per: [1, "tsp"], swap: "{0.25 tsp} of baking soda with {0.5 tsp} of cream of tartar" },
  { words: ["brown", "sugar"], per: [1, "cup"], swap: "{1 cup} of white sugar mixed with {1 tbsp} of molasses" },
  { words: ["self", "rising", "flour"], per: [1, "cup"], swap: "{1 cup} of all-purpose flour with {1.5 tsp} of baking powder and {0.25 tsp} of salt" },
  { words: ["cornstarch"], per: [1, "tbsp"], swap: "{2 tbsp} of all-purpose flour, for thickening" },
  { words: ["unsalted", "butter"], per: [1, "cup"], swap: "{1 cup} of salted butter. Then leave out about {0.5 tsp} of the added salt" },
  { words: ["garlic"], per: [1, "clove"], swap: "{0.125 tsp} of garlic powder" },
];

export interface SwapAmount { quantity: number | null; unit: Unit | null }

/** The standard swap in words, scaled to the amount in this recipe. Null when the table has none. */
export function findSubstitution(ingredient: string, amount: SwapAmount | null): { forAmount: string; swap: string } | null {
  const have = new Set(words(ingredient));
  const entry = SUBSTITUTIONS.find((s) => s.words.every((w) => have.has(w)));
  if (!entry) return null;
  const [baseQty, baseUnit] = entry.per;
  let factor = 1;
  let shown: SwapAmount = { quantity: baseQty, unit: baseUnit };
  if (amount?.quantity) {
    const same = amount.unit === baseUnit;
    const converted = !same && amount.unit && baseUnit ? convert(amount.quantity, amount.unit, baseUnit, ingredient) : null;
    if (same || converted?.ok) {
      factor = (same ? amount.quantity : (converted as { quantity: number }).quantity) / baseQty;
      shown = amount;
    }
  }
  const swap = entry.swap.replace(/\{([\d.]+) (\w+)\}/g, (_, n: string, unit: Unit) => speakQuantity(sensible(Number(n) * factor, unit)));
  return { forAmount: speakQuantity({ ...shown, quantityMax: null }), swap };
}

/** 0.0625 cup is a tablespoon; nobody can measure "a sixteenth of a cup". */
function sensible(quantity: number, unit: Unit) {
  const steps: [Unit, Unit, number][] = [["cup", "tbsp", 0.24], ["tbsp", "tsp", 0.99]];
  let [n, u] = [quantity, unit];
  for (const [from, to, min] of steps) {
    const r = u === from && n < min ? convert(n, from, to) : null;
    if (r?.ok) [n, u] = [r.quantity, to];
  }
  return { quantity: n, quantityMax: null, unit: u };
}
