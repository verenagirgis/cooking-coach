import type { CommandCase, ExpectedCall } from "./commands.ts";

export interface Call { name: string; input: unknown }

const matches = (expected: unknown, actual: unknown): boolean => {
  if (typeof expected === "function") return Boolean(expected(actual));
  if (expected instanceof RegExp) return typeof actual === "string" && expected.test(actual);
  return expected === actual;
};
const sameTools = (expected: ExpectedCall[], calls: Call[]) =>
  JSON.stringify(expected.map((e) => e.tool).sort()) === JSON.stringify(calls.map((c) => c.name).sort());

function argumentScore(expected: ExpectedCall[], calls: Call[]) {
  const unused = [...calls];
  let right = 0;
  let total = 0;
  for (const e of expected) {
    const args = Object.entries(e.args ?? {});
    const score = (c: Call) => args.filter(([k, v]) => matches(v, (c.input as Record<string, unknown>)[k])).length;
    // With two calls to one tool, pair each expectation with its best match.
    const best = unused.filter((c) => c.name === e.tool).sort((a, b) => score(b) - score(a))[0]!;
    unused.splice(unused.indexOf(best), 1);
    right += score(best);
    total += args.length;
  }
  return { right, total };
}

export interface Score { tool: boolean; args: { right: number; total: number } | null; reply: boolean | null }

/** `args` is null when the wrong tools were called: there is nothing fair to compare. */
export function scoreCase(c: CommandCase, calls: Call[], said: string): Score {
  const options = [c.expect, ...(c.alternatives ?? [])].filter((e) => sameTools(e, calls));
  const scored = options.map((e) => argumentScore(e, calls)).sort((a, b) => (b.right - b.total) - (a.right - a.total));
  const checks = [c.mustSay?.test(said), c.mustNotSay && !c.mustNotSay.test(said)].filter((x) => x !== undefined);
  return { tool: options.length > 0, args: scored[0] ?? null, reply: checks.length ? checks.every(Boolean) : null };
}
