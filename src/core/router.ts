import type { ToolName } from "./tools.ts";

export interface RoutedCall { name: ToolName; input: Record<string, unknown> }

/** Lower-cases, strips punctuation, and removes polite filler from both ends. */
export function normalise(text: string): string {
  let s = text.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  const filler = /^(?:okay|ok|hey|um|uh|so|alright|all right|great|please|coach|can you|could you|now)\s+|\s+(?:please|now|coach|thanks|thank you)$/;
  while (filler.test(s)) s = s.replace(filler, "").trim();
  return s;
}

const NEXT = /^(next( step| one)?|(go|move|skip) to the next( step| one)?|(go )?next step|move on|continue|whats next|whats the next step|keep going)$/;
const BACK = /^((go )?back( a step| one step| one)?|previous( step| one)?|(go )?to the previous step|go to the previous( step| one)?)$/;
const REPEAT_STEP = /^(repeat|read|say) (the|this|that|the current) step( again)?$|^read (it|that) again$/;
const REPEAT_LAST = /^(repeat( that| it)?|say (that|it) again|again|(what|pardon)|what was that|what did you say|one more time)$/;
const TIME_LEFT = /^(how long( is)?( left)?( on the timers?)?|how much (time|longer)( is)?( left)?( on the timers?)?|time left|how long (have i|do i have) (got )?left|check (the |my )?timers?)$/;
const GOTO = /^(?:go to |jump to |skip to )?step (?:number )?(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)$/;
const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const STOP = /^(stop|stop talking|be quiet|quiet|shush|shut up|hush|silence|enough|thats enough)$/;

/**
 * Handles an utterance without the model, but only when the whole of it is a
 * known command. "What's next to the stove?" must not move the recipe on.
 *
 * `lastWasStep`: whether the app's last reply was a step. "Repeat that" after
 * a different kind of answer means that answer, so the model handles it.
 */
export function route(text: string, lastWasStep: boolean): RoutedCall | null {
  const s = normalise(text);
  const goto = GOTO.exec(s);
  if (goto) return { name: "navigate", input: { action: "goto", step: NUMBER_WORDS.includes(goto[1]!) ? NUMBER_WORDS.indexOf(goto[1]!) : Number(goto[1]) } };
  if (NEXT.test(s)) return { name: "navigate", input: { action: "next", step: null } };
  if (BACK.test(s)) return { name: "navigate", input: { action: "back", step: null } };
  if (REPEAT_STEP.test(s) || (lastWasStep && REPEAT_LAST.test(s))) return { name: "navigate", input: { action: "repeat", step: null } };
  if (TIME_LEFT.test(s)) return { name: "get_timers", input: { label: null } };
  return null;
}

/** "Stop" only silences the app, so the browser handles it without a request. */
export const isStopCommand = (text: string) => STOP.test(normalise(text));
