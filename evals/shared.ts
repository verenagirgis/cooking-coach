import { mkdirSync, writeFileSync } from "node:fs";

export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]!);
    }
  }));
  return results;
}

export function option(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? (process.argv[i + 1] ?? fallback) : fallback;
}

export function requireKey() {
  if (process.env.ANTHROPIC_API_KEY) return;
  console.error("ANTHROPIC_API_KEY is not set. Add it to .env, then run this again.");
  process.exit(1);
}

export function save(name: string, data: unknown) {
  mkdirSync("evals/results", { recursive: true });
  writeFileSync(`evals/results/${name}.json`, `${JSON.stringify(data, null, 2)}\n`);
  console.log(`\nSaved evals/results/${name}.json`);
}

export const pct = (part: number, whole: number) => (whole ? `${((100 * part) / whole).toFixed(1)}%` : "n/a");

/** Dollars per million tokens, from the pricing page in December 2026. Haiku: prompts under 100K tokens. */
const PRICES: Record<string, { in: number; out: number; read: number; write1h: number }> = {
  "claude-haiku-5-5": { in: 0.1, out: 0.5, read: 0.01, write1h: 0.2 },
  "claude-sonnet-5-6": { in: 2, out: 10, read: 0.1, write1h: 4 },
  "claude-opus-5-6": { in: 4, out: 20, read: 0.2, write1h: 8 },
};
interface Usage { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null }
export function cost(model: string, u: Usage): number | null {
  const p = PRICES[model];
  if (!p) return null;
  return (u.input_tokens * p.in + u.output_tokens * p.out + (u.cache_read_input_tokens ?? 0) * p.read + (u.cache_creation_input_tokens ?? 0) * p.write1h) / 1e6;
}
