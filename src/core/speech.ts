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

const SPOKEN_FRACTIONS: Record<string, string> = {
  "1/2": "a half", "½": "a half", "1/3": "a third", "⅓": "a third", "2/3": "two thirds", "⅔": "two thirds",
  "1/4": "a quarter", "¼": "a quarter", "3/4": "three quarters", "¾": "three quarters", "1/8": "an eighth", "⅛": "an eighth",
};
const SPOKEN_UNITS: [RegExp, string][] = [
  [/\btbsps?\b\.?/gi, "tablespoons"], [/\btsps?\b\.?/gi, "teaspoons"], [/\boz\b\.?/gi, "ounces"], [/\blbs?\b\.?/gi, "pounds"],
  [/(\d)\s?kg\b/g, "$1 kilograms"], [/(\d)\s?g\b/g, "$1 grams"], [/(\d)\s?ml\b/gi, "$1 millilitres"], [/(\d)\s?cm\b/g, "$1 centimetres"],
  [/\bmins?\b\.?/gi, "minutes"], [/(\d)\s?°\s?F\b/g, "$1 degrees Fahrenheit"], [/(\d)\s?°?\s?C\b/g, "$1 degrees Celsius"], [/(\d)\s?°/g, "$1 degrees"],
];

/** Rewrites recipe shorthand as words, because a voice reads "1/2 tbsp" badly. */
export function cleanForSpeech(text: string): string {
  let s = text.replace(/[*_`#]+/g, "").replace(/(\d)\s*[-–]\s*(?=\d)/g, "$1 to ");
  s = s.replace(/(?:(\d+)\s*)?(?<![\d/])([½⅓⅔¼¾⅛]|(?:1\/2|1\/3|2\/3|1\/4|3\/4|1\/8)(?![\d/]))/g, (_, whole: string | undefined, f: string) =>
    `${whole ? `${whole} and ` : ""}${SPOKEN_FRACTIONS[f]}`);
  for (const [pattern, words] of SPOKEN_UNITS) s = s.replace(pattern, words);
  // "a half tablespoons" -> "half a tablespoon", but "1 and a half tablespoons" stays plural.
  s = s.replace(/(?<!\band )\b(a half|a third|two thirds|a quarter|three quarters|an eighth|(?<![\d.] ?)1) (tablespoon|teaspoon|ounce|pound|cup|minute|gram|kilogram)s?\b/g,
    (_, amount: string, unit: string) => (amount === "a half" ? `half a ${unit}` : `${amount} ${unit}`));
  return s.replace(/\s+/g, " ").trim();
}

/**
 * Cuts text into the pieces that are voiced one by one. The first piece decides
 * how long the cook waits, so long sentences also break at a colon or comma.
 */
export function splitForSpeech(text: string): string[] {
  const sentences = text.match(/.+?(?:[.!?](?=\s|$)|$)/gs)?.map((x) => x.trim()).filter(Boolean) ?? [];
  return sentences.flatMap((sentence, i) => {
    // The very first piece may be shorter, because the cook is waiting for it.
    if (sentence.length <= (i === 0 ? 60 : 90)) return [sentence];
    const pieces: string[] = [];
    for (const clause of sentence.split(/(?<=[,:;])\s+/)) {
      const limit = i === 0 && pieces.length === 1 && pieces[0]!.length >= 20 ? 0 : 70;
      if (pieces.length && pieces.at(-1)!.length + clause.length < limit) pieces.push(`${pieces.pop()} ${clause}`);
      else pieces.push(clause);
    }
    return pieces;
  });
}
