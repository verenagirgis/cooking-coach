import { z } from "zod";
import { findIngredients, ingredientAmount, renderStep, type Ingredient } from "./recipe.ts";
import { FOOD_SAFETY, SAFETY_TOPICS, findSubstitution } from "./reference.ts";
import { RuleError, isDone, reduce, secondsLeft, type Session, type Timer } from "./session.ts";
import { UNITS, convert, densityOf, present, speakDuration, speakQuantity } from "./units.ts";

/**
 * What a tool gives back.
 * - `say`: a finished sentence. If every call in a response has one, it is
 *   spoken as it is and the model is not called again. "" means stay silent.
 * - `forModel`: facts the model must turn into an answer.
 */
export type ToolOutcome =
  | { session: Session; say: string; forModel?: undefined }
  | { session: Session; forModel: string; say?: undefined };

interface Tool<S extends z.ZodType> {
  description: string;
  schema: S;
  run(input: z.infer<S>, session: Session, now: number): ToolOutcome;
}
const tool = <S extends z.ZodType>(t: Tool<S>) => t;

// ---------- shared helpers ----------

const FINISHED = "And that's it, you did it. I'm proud of you. Now sit down and enjoy it while it's warm.";
/** Chosen by step number, not at random, so the audio can be made before it is needed. */
const MOVING_ON = ["Lovely, that's coming along nicely.", "Good, you're doing really well.", "Perfect, just like that.", "There we go. See, you've got this."];

/**
 * A step, said the way someone would say it standing next to you. The warm words
 * go around the instruction, never inside it: amounts and times still come from code.
 */
export function describeStep(session: Session, how: "next" | "again" | "jump" = "again"): string {
  const { recipe, stepIndex, finished } = session;
  if (finished) return FINISHED;
  const last = recipe.steps.length - 1;
  const instruction = renderStep(recipe, stepIndex, session, true);
  const { comfort } = recipe.steps[stepIndex]!;
  if (how === "again") return `Of course. ${instruction}`;
  if (how === "jump") return `All right, let's go to step ${stepIndex + 1}. ${instruction} ${comfort}`.trim();
  const lead = stepIndex === last && last > 0 ? "Nearly there now, this is the last bit." : MOVING_ON[(stepIndex - 1) % MOVING_ON.length]!;
  return `${lead} ${instruction} ${comfort}`.trim();
}

/** What the coach says when cooking begins. */
export function welcome(session: Session): string {
  const { recipe } = session;
  return `Right then, let's make this together. No rush at all. We'll start here. ${renderStep(recipe, 0, session, true)} ${recipe.steps[0]!.comfort} Just say next when you're ready.`.replace("  ", " ");
}

const speakList = (items: string[]) =>
  items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

function pickTimer(session: Session, label: string | null): Timer {
  const { timers } = session;
  if (!timers.length) throw new RuleError("No timers are running.");
  if (label === null) {
    if (timers.length === 1) return timers[0]!;
    throw new RuleError(`Several timers are running: ${speakList(timers.map((t) => t.label))}. Ask which one.`);
  }
  const q = label.trim().toLowerCase().replace(/\s*timer$/, "");
  const found = timers.find((t) => t.label === q) ?? timers.find((t) => t.label.includes(q) || q.includes(t.label));
  if (!found) throw new RuleError(`No timer called "${label}". Running: ${speakList(timers.map((t) => t.label))}.`);
  return found;
}

const timerStatus = (t: Timer, now: number) =>
  isDone(t, now) ? `The ${t.label} should be ready, so go and have a look.` : `${speakDuration(secondsLeft(t, now))} left for the ${t.label}.`;

function pickIngredients(session: Session, query: string): Ingredient[] {
  const found = findIngredients(session.recipe, query);
  if (!found.length) {
    throw new RuleError(`"${query}" is not in this recipe. Its ingredients are: ${speakList(session.recipe.ingredients.map((i) => i.name))}. Tell the cook, without inventing an amount.`);
  }
  return found;
}

function speakIngredient(i: Ingredient, session: Session): string {
  const amount = ingredientAmount(i, session, true);
  if (!amount) return `The recipe doesn't give an amount for ${i.name}.`;
  const { unit } = present(i, session.scale, session.unitSystem, i.name);
  return `You'll want ${amount} ${unit ? "of " : ""}${i.name}${i.preparation ? `, ${i.preparation}` : ""}.`;
}

function scaleSentence(session: Session): string {
  const names: Record<number, string> = { 1: "All right, we're back to the original amounts", 2: "Lovely, more to go around. I've doubled it", 3: "Oh, a full house. I've tripled it", 0.5: "No problem, I've halved it" };
  const lead = names[session.scale] ?? `All right, I've made it ${Number(session.scale.toFixed(2))} times the recipe`;
  const servings = session.recipe.servings ? ` That makes about ${Number((session.recipe.servings * session.scale).toFixed(1))} servings.` : "";
  const caution = session.scale === 1 ? "" : " The cooking time might change a bit, so have a peek early.";
  return `${lead}.${servings}${caution}`;
}

const whole = (n: number, what: string) => {
  if (!Number.isInteger(n)) throw new RuleError(`${what} must be a whole number.`);
  return n;
};

// ---------- the tools ----------

export const TOOLS = {
  navigate: tool({
    description: "Move between recipe steps or read the current one again. 'repeat' reads the current step again, and also answers 'where was I?'. 'goto' needs a step number, counted from 1.",
    schema: z.object({
      action: z.enum(["next", "back", "repeat", "goto"]),
      step: z.number().nullable().describe("Only for goto. null otherwise."),
    }),
    run({ action, step }, session) {
      if (action === "repeat") return { session, say: describeStep(session) };
      if (action === "goto") {
        if (step === null) throw new RuleError("goto needs a step number.");
        const next = reduce(session, { type: "goto", stepIndex: whole(step, "The step") - 1 });
        return { session: next, say: describeStep(next, "jump") };
      }
      const next = reduce(session, { type: action });
      const atStart = action === "back" && session.stepIndex === 0 && !session.finished;
      return { session: next, say: atStart ? `This is the very first step, so you haven't missed anything. ${describeStep(next).replace("Of course. ", "")}` : describeStep(next, action === "next" ? "next" : "again") };
    },
  }),

  set_timer: tool({
    description: "Start a named countdown for anything the cook names, even if it is not in this recipe. If the cook gives no time, use the matching timing from the recipe, preferring the current step. For a range, use the shorter time. If the recipe has no matching time and the cook gave none, do not call this: ask how long.",
    schema: z.object({
      label: z.string().describe("What is being timed, one or two words, e.g. 'pasta'."),
      duration_seconds: z.number(),
    }),
    run({ label, duration_seconds }, session, now) {
      const next = reduce(session, { type: "timer/set", label, seconds: whole(duration_seconds, "The duration"), now });
      const timer = next.timers.at(-1)!;
      return { session: next, say: `Of course. ${speakDuration(timer.durationSeconds)} for the ${timer.label}. I'll call you when it's time.` };
    },
  }),

  adjust_timer: tool({
    description: "Add time to a running timer, or take time off it.",
    schema: z.object({
      label: z.string().nullable().describe("Which timer. null if the cook did not say."),
      delta_seconds: z.number().describe("Positive adds time, negative removes it."),
    }),
    run({ label, delta_seconds }, session, now) {
      const { id } = pickTimer(session, label);
      const next = reduce(session, { type: "timer/adjust", id, deltaSeconds: whole(delta_seconds, "The change"), now });
      return { session: next, say: `Of course. ${timerStatus(next.timers.find((t) => t.id === id)!, now)}` };
    },
  }),

  cancel_timer: tool({
    description: "Stop and remove a timer.",
    schema: z.object({ label: z.string().nullable().describe("Which timer. null if the cook did not say.") }),
    run({ label }, session) {
      const timer = pickTimer(session, label);
      return { session: reduce(session, { type: "timer/cancel", id: timer.id }), say: `All right, the ${timer.label} timer is off.` };
    },
  }),

  get_timers: tool({
    description: "Read how much time is left. Always use this for time-left questions; you cannot know the time otherwise.",
    schema: z.object({ label: z.string().nullable().describe("One timer, or null for all of them.") }),
    run({ label }, session, now) {
      if (!session.timers.length) return { session, say: "There's nothing on the timer just now." };
      const timers = label === null ? [...session.timers].sort((a, b) => a.endsAt - b.endsAt) : [pickTimer(session, label)];
      return { session, say: `Let me see. ${timers.map((t) => timerStatus(t, now)).join(" ")}` };
    },
  }),

  scale_recipe: tool({
    description: "Change the size of the whole recipe. Give exactly one of factor or servings.",
    schema: z.object({
      factor: z.number().nullable().describe("Relative to the ORIGINAL recipe: double is 2, half is 0.5, back to normal is 1."),
      servings: z.number().nullable().describe("The number of servings wanted."),
    }),
    run({ factor, servings }, session) {
      if ((factor === null) === (servings === null)) throw new RuleError("Give exactly one of factor or servings.");
      if (servings !== null && !session.recipe.servings) throw new RuleError("This recipe doesn't say how many it serves. Ask for a multiple instead, such as double.");
      const next = reduce(session, { type: "scale", factor: factor ?? servings! / session.recipe.servings! });
      return { session: next, say: scaleSentence(next) };
    },
  }),

  set_units: tool({
    description: "Show and speak ALL the recipe's amounts in other units. Use for general requests such as 'convert to grams' or 'use metric'. For one amount, use convert_quantity.",
    schema: z.object({ system: z.enum(["original", "metric", "us"]) }),
    run({ system }, session) {
      const next = reduce(session, { type: "units", system });
      if (system === "original") return { session: next, say: "All right, back to how the recipe has it." };
      const stuck = system === "metric"
        ? next.recipe.ingredients
            .filter((i) => i.unit === "cup" && i.quantity !== null && densityOf(i.name) === null)
            .map((i) => i.name)
        : [];
      const lead = system === "metric" ? "Of course. It's all in grams and millilitres now." : "Of course. It's all in cups and spoons now.";
      const note = stuck.length ? ` I don't have a reliable weight for ${speakList(stuck)}, so that's given by volume.` : "";
      return { session: next, say: lead + note };
    },
  }),

  convert_quantity: tool({
    description: "Convert one amount, e.g. 'what is 2 cups of flour in grams?'. Going between volume and weight needs the ingredient.",
    schema: z.object({
      quantity: z.number(),
      from_unit: z.enum(UNITS),
      to_unit: z.enum(UNITS),
      ingredient: z.string().nullable(),
    }),
    run({ quantity, from_unit, to_unit, ingredient }, session) {
      if (!(quantity > 0)) throw new RuleError("The amount must be more than zero.");
      const r = convert(quantity, from_unit, to_unit, ingredient);
      if (!r.ok) {
        throw new RuleError({
          needs_ingredient: "Converting between volume and weight depends on the ingredient. Ask which one.",
          unknown_density: `There is no reliable weight for ${ingredient}. Say so. If you offer a figure, call it a rough estimate.`,
          not_convertible: `${from_unit} cannot be converted to ${to_unit}. Say so.`,
        }[r.reason]);
      }
      const amount = (n: number, unit: typeof from_unit) => speakQuantity({ quantity: n, quantityMax: null, unit });
      return { session, say: `${amount(quantity, from_unit)}${ingredient ? ` of ${ingredient}` : ""} is about ${amount(r.quantity, to_unit)}.` };
    },
  }),

  get_ingredient_amount: tool({
    description: "Say how much of an ingredient the recipe needs, with the current scale and units applied. Always use this for 'how much' questions; never work it out yourself.",
    schema: z.object({ ingredient: z.string() }),
    run({ ingredient }, session) {
      return { session, say: pickIngredients(session, ingredient).map((i) => speakIngredient(i, session)).join(" ") };
    },
  }),

  check_ingredient: tool({
    description: "Tick an ingredient on or off the checklist when the cook says they have it ready, or that it is not ready after all. Not for missing ingredients.",
    schema: z.object({ ingredient: z.string(), checked: z.boolean() }),
    run({ ingredient, checked }, session) {
      const found = pickIngredients(session, ingredient);
      if (found.length > 1) throw new RuleError(`That could be ${speakList(found.map((i) => i.name))}. Ask which one.`);
      const next = reduce(session, { type: "check", ingredientId: found[0]!.id, checked });
      return { session: next, say: checked ? `Good, that's the ${found[0]!.name} sorted.` : `No problem, I've put the ${found[0]!.name} back on the list.` };
    },
  }),

  find_substitution: tool({
    description: "Look up a replacement when the cook lacks, dislikes or can't eat an ingredient. Look up only the ingredient the cook asked about, once. If others clash with their diet, mention it in a few words.",
    schema: z.object({
      ingredient: z.string(),
      constraint: z.string().nullable().describe("Anything that limits the choice, e.g. 'no dairy' or 'no lemons either'. null if none."),
    }),
    run({ ingredient, constraint }, session) {
      const [match] = findIngredients(session.recipe, ingredient);
      const amount = match ? { quantity: match.quantity === null ? null : match.quantity * session.scale, unit: match.unit } : null;
      const swap = findSubstitution(match?.name ?? ingredient, amount);
      if (swap && match && !constraint) {
        return { session, say: `Oh, not to worry, that happens to everyone. Instead of ${swap.forAmount} of ${match.name}, use ${swap.swap}. That's an old standby, not from this recipe, so it may turn out a little different, but it'll be fine.` };
      }
      return {
        session,
        forModel: JSON.stringify({
          in_recipe: match ? { name: match.name, amount: ingredientAmount(match, session, true) || "not stated" } : false,
          standard_swap: swap ? `${swap.swap} (for ${swap.forAmount})` : null,
          constraint,
          instruction: `${match ? "" : `First say that ${ingredient} is not in this recipe. `}${
            swap ? "Use the standard swap only if it fits the constraint. Otherwise suggest one replacement" : "There is no verified swap. Suggest one replacement, or say it can be left out,"
          } and say clearly that it is your best guess, not from the recipe.`,
        }),
      };
    },
  }),

  food_safety: tool({
    description: "Vetted answers to ANY question about whether food is safe: doneness temperatures, food left out, storing, reheating, thawing, raw meat. Always call this rather than answering from memory.",
    schema: z.object({ topic: z.enum(SAFETY_TOPICS) }),
    run({ topic }, session) {
      if (topic !== "other") return { session, say: FOOD_SAFETY[topic] };
      return {
        session,
        forModel: "There is no vetted answer for this. Give the most cautious advice, say you are not certain, and say: when in doubt, throw it out. Do not state a specific temperature or time.",
      };
    },
  }),

  ignore_speech: tool({
    description: "Stay silent. Use when the words are clearly not meant for you: talk between other people, a TV, or a meaningless fragment.",
    schema: z.object({}),
    run: (_input, session) => ({ session, say: "" }),
  }),
};

export type ToolName = keyof typeof TOOLS;
export type ToolResult = { ok: true; outcome: ToolOutcome } | { ok: false; error: string };

/** The single gate for model output: unknown tools, bad shapes and broken rules all become error results. */
export function runTool(name: string, input: unknown, session: Session, now: number): ToolResult {
  if (!Object.hasOwn(TOOLS, name)) return { ok: false, error: `There is no tool called ${name}.` };
  const t = TOOLS[name as ToolName] as unknown as Tool<z.ZodType>;
  const parsed = t.schema.safeParse(input);
  if (!parsed.success) return { ok: false, error: `Invalid input: ${z.prettifyError(parsed.error)}` };
  try {
    return { ok: true, outcome: t.run(parsed.data, session, now) };
  } catch (err) {
    if (err instanceof RuleError) return { ok: false, error: err.message };
    throw err;
  }
}

/** Tool definitions for the API. The order is fixed so the prompt cache stays valid. */
export function toolDefinitions() {
  return Object.entries(TOOLS).map(([name, t]) => {
    const { $schema: _, ...input_schema } = z.toJSONSchema(t.schema);
    return { name, description: t.description, strict: true, input_schema: input_schema as { type: "object" } };
  });
}
