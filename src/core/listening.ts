/**
 * Decides when the cook has finished speaking.
 *
 * Browsers mark a result "final", but the mark can take over a second, and Chrome
 * sometimes never sends it for the first phrase. So a known command is acted on
 * once its words stop changing, and anything else after a longer quiet spell.
 * If the final result does arrive later, it must not run the command twice.
 */
import { normalise, route } from "./router.ts";

export const COMMAND_QUIET_MS = 300;
export const OTHER_QUIET_MS = 1500;
/** How long a late final result is still treated as a repeat of what was already acted on. */
const REPEAT_WINDOW_MS = 2500;

/** These are commands on their own, but often begin a longer question, such as "how long should I soak it". */
const OPENS_A_QUESTION = /^(how long|how much time|what)$/;

export interface Utterance { text: string; /** When the words last changed. */ endedAt: number }

export class TurnTaker {
  private pending: Utterance | null = null;
  private acted: { text: string; at: number } | null = null;

  /** `text` is everything not yet final, joined. Returns what to show as live text. */
  interim(text: string, now: number): string {
    const fresh = this.withoutActed(text, now);
    if (!fresh) this.pending = null;
    else if (fresh !== this.pending?.text) this.pending = { text: fresh, endedAt: now };
    return fresh;
  }

  final(text: string, now: number): Utterance | null {
    const fresh = this.withoutActed(text, now);
    const endedAt = this.pending?.endedAt ?? now;
    this.pending = null;
    this.acted = null;
    return fresh ? { text: fresh, endedAt } : null;
  }

  /** When to call `poll`, or null if nothing is waiting. */
  deadline(): number | null {
    if (!this.pending) return null;
    const { text } = this.pending;
    return this.pending.endedAt + (route(text, true) && !OPENS_A_QUESTION.test(normalise(text)) ? COMMAND_QUIET_MS : OTHER_QUIET_MS);
  }

  poll(now: number): Utterance | null {
    const due = this.deadline();
    if (due === null || now < due) return null;
    const utterance = this.pending!;
    this.pending = null;
    this.acted = { text: normalise(utterance.text), at: now };
    return utterance;
  }

  reset() {
    this.pending = null;
    this.acted = null;
  }

  /** Drops the part already acted on: all of "next step" after "next", but only "next" from "next how much salt". */
  private withoutActed(text: string, now: number): string {
    const said = text.trim().replace(/\s+/g, " ");
    if (!this.acted || now - this.acted.at > REPEAT_WINDOW_MS) return said;
    const words = normalise(said);
    const before = route(this.acted.text, true);
    if (words === this.acted.text || (before && JSON.stringify(route(words, true)) === JSON.stringify(before))) return "";
    // The recogniser is still revising the same words, such as "next" on the way back to "next step".
    if (this.acted.text.startsWith(`${words} `) || this.acted.text.endsWith(` ${words}`)) return "";
    return words.startsWith(`${this.acted.text} `) ? words.slice(this.acted.text.length + 1) : said;
  }
}
