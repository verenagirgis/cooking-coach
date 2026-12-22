/**
 * Sends every case to the live model through the production turn handler.
 *   npm run eval:commands -- [--model claude-haiku-5-5] [--thinking adaptive|disabled] [--trials 3]
 */
import Anthropic from "@anthropic-ai/sdk";
import { route } from "../src/core/router.ts";
import { sampleRecipe } from "../src/core/sample.ts";
import { createSession, reduce } from "../src/core/session.ts";
import { percentile } from "../src/core/stats.ts";
import { newConversation, runTurn, type CoachConfig } from "../src/server/coach.ts";
import { EVAL_NOW, commandCases, type CommandCase } from "./commands.ts";
import { scoreCase, type Call } from "./score.ts";
import { cost, mapLimit, option, pct, requireKey, save } from "./shared.ts";

requireKey();
const config: CoachConfig = {
  model: option("model", process.env.COACH_MODEL || "claude-haiku-5-5"),
  effort: option("effort", "low") as CoachConfig["effort"],
  thinking: option("thinking", "adaptive") as CoachConfig["thinking"],
};
const trials = Number(option("trials", "3"));
const client = new Anthropic();

async function runCase(c: CommandCase) {
  const session = (c.setup ?? []).reduce(reduce, createSession(sampleRecipe));
  const calls: Call[] = [];
  const said: string[] = [];
  let dollars = 0;
  let firstReplyMs: number | null = null;
  let modelCalls = 0;
  let error: string | null = null;
  const start = performance.now();
  try {
    // The router is off, so a case it would have answered still tests the model.
    for await (const e of runTurn({ client, conversation: newConversation(session), text: c.say, config, useRouter: false, now: () => EVAL_NOW, onUsage: (u) => { dollars += cost(config.model, u) ?? 0; } })) {
      if (e.type === "tool") calls.push({ name: e.name, input: e.input });
      if (e.type === "say") {
        firstReplyMs ??= performance.now() - start;
        said.push(e.text);
      }
      if (e.type === "done") modelCalls = e.modelCalls;
    }
  } catch (err) {
    error = err instanceof Error ? `${err.name}: ${err.message}`.slice(0, 200) : "unknown";
  }
  const reply = said.join(" ");
  return { id: c.id, say: c.say, calls, reply, firstReplyMs, modelCalls, dollars, error, routed: route(c.say, true) !== null, score: scoreCase(c, calls, reply) };
}

const first = commandCases[0]!;
await runCase(first); // warms the prompt cache and the connection, and is not scored
const jobs = Array.from({ length: trials }, () => commandCases).flat();
const runs = await mapLimit(jobs, 4, runCase);

const count = (pred: (r: (typeof runs)[number]) => boolean, set = runs) => set.filter(pred).length;
const argsRight = (r: (typeof runs)[number]) => r.score.args !== null && r.score.args.right === r.score.args.total;
const withArgs = runs.filter((r) => r.score.args !== null && r.score.args.total > 0);
const withReply = runs.filter((r) => r.score.reply !== null);
const times = runs.flatMap((r) => (r.firstReplyMs === null ? [] : [r.firstReplyMs]));
const sum = (pick: (a: { right: number; total: number }) => number) => withArgs.reduce((n, r) => n + pick(r.score.args!), 0);

const summary = {
  ...config,
  cases: commandCases.length,
  trials,
  errors: count((r) => r.error !== null),
  toolChoiceAccuracy: pct(count((r) => r.score.tool), runs.length),
  argumentAccuracyByCase: pct(count(argsRight, withArgs), withArgs.length),
  argumentAccuracyByField: pct(sum((a) => a.right), sum((a) => a.total)),
  replyChecks: pct(count((r) => r.score.reply === true, withReply), withReply.length),
  // Routed commands never reach the model in the app, and unit tests cover them.
  systemToolChoiceAccuracy: pct(count((r) => r.routed || r.score.tool), runs.length),
  firstReplyMs: { p50: Math.round(percentile(times, 50) ?? 0), p95: Math.round(percentile(times, 95) ?? 0) },
  oneCallTurns: pct(count((r) => r.modelCalls === 1), runs.length),
  dollarsPerTurn: Number((runs.reduce((n, r) => n + r.dollars, 0) / runs.length).toFixed(6)),
};
console.log(summary);
const failures = runs.filter((r) => r.error || !r.score.tool || !argsRight(r) && r.score.args?.total || r.score.reply === false);
for (const f of failures) console.log(`\n✗ ${f.id}: "${f.say}"\n  calls: ${JSON.stringify(f.calls)}\n  reply: ${f.reply}${f.error ? `\n  error: ${f.error}` : ""}`);
save(`commands-${config.model}-${config.thinking}${config.effort === "low" ? "" : `-${config.effort}`}`, { summary, failures, runs });
