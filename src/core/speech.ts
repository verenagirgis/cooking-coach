import { isStopCommand, normalise, route } from "./router.ts";

/**
 * True when a transcript is probably the app hearing its own voice. It
 * compares word pairs, because single words such as "the" match anything.
 */
export function isEcho(heard: string, spoken: string): boolean {
  if (isStopCommand(heard) || route(heard, true)) return false;
  const h = normalise(heard).split(" ").filter(Boolean);
  const s = ` ${normalise(spoken)} `;
  if (!h.length || s.trim() === "") return false;
  if (h.length < 3) return s.includes(` ${h.join(" ")} `);
  const pairs = h.slice(1).map((w, i) => ` ${h[i]} ${w} `);
  return pairs.filter((p) => s.includes(p)).length / pairs.length >= 0.6;
}

/**
 * Cuts streamed text into sentences, so speech can start before the reply is
 * complete. A full stop inside "1.5" or after "approx" does not end one.
 */
export class SentenceSplitter {
  private buffer = "";

  push(delta: string): string[] {
    this.buffer += delta;
    const out: string[] = [];
    const boundary = /[.!?]["')\]]?\s+(?=\S)|\n+/g;
    let start = 0;
    for (let m = boundary.exec(this.buffer); m; m = boundary.exec(this.buffer)) {
      const candidate = this.buffer.slice(start, m.index + m[0].length).trim();
      if (/\b(approx|tbsp|tsp|oz|lb|min|mins|e\.g|i\.e|dr|vs)\.$/i.test(candidate)) continue;
      if (candidate) out.push(candidate);
      start = m.index + m[0].length;
    }
    this.buffer = this.buffer.slice(start);
    return out;
  }

  flush(): string[] {
    const rest = this.buffer.trim();
    this.buffer = "";
    return rest ? [rest] : [];
  }
}

/** Removes marks a voice would read aloud. */
export const cleanForSpeech = (text: string) =>
  text.replace(/[*_`#]+/g, "").replace(/°\s?F\b/g, " degrees Fahrenheit").replace(/°\s?C\b/g, " degrees Celsius").replace(/\s+/g, " ").trim();
