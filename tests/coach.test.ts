import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { sampleRecipe } from "../src/core/sample.ts";
import { createSession } from "../src/core/session.ts";
import { newConversation, runTurn, type TurnEvent } from "../src/server/coach.ts";
import { SessionStore } from "../src/server/sessions.ts";

type Block = { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: unknown };
type Reply = { content: Block[]; stop_reason: string } | Error;

const text = (t: string): Block => ({ type: "text", text: t });
let n = 0;
const use = (name: string, input: unknown): Block => ({ type: "tool_use", id: `tu_${++n}`, name, input });
const tools = (...content: Block[]): Reply => ({ content, stop_reason: "tool_use" });
const ends = (t: string): Reply => ({ content: [text(t)], stop_reason: "end_turn" });

/** Plays back scripted replies in the shape of the SDK's stream, and records each request. */
function fakeClient(...replies: Reply[]) {
  const requests: Anthropic.MessageCreateParams[] = [];
  const stream = (params: Anthropic.MessageCreateParams) => {
    requests.push(structuredClone(params));
    const reply = replies.shift();
    if (!reply) throw new Error("no scripted reply left");
    return {
      async *[Symbol.asyncIterator]() {
        if (reply instanceof Error) throw reply;
        for (const b of reply.content) {
          if (b.type === "text") for (const piece of b.text.match(/.{1,7}/gs) ?? []) yield { type: "content_block_delta", delta: { type: "text_delta", text: piece } };
          yield { type: "content_block_stop" };
        }
      },
      finalMessage: async () => reply,
    };
  };
  return { client: { messages: { stream } } as unknown as Anthropic, requests };
}

async function turn(client: Anthropic, words: string, conversation = newConversation(createSession(sampleRecipe))) {
  const events: TurnEvent[] = [];
  for await (const e of runTurn({ client, conversation, text: words, now: () => 1_000_000 })) events.push(e);
  return {
    conversation,
    events,
    said: events.flatMap((e) => (e.type === "say" ? [e.text] : [])),
    done: events.at(-1) as Extract<TurnEvent, { type: "done" }>,
  };
}

describe("fast path", () => {
  it("answers without calling the model", async () => {
    const { client, requests } = fakeClient();
    const r = await turn(client, "Next.");
    expect(requests).toHaveLength(0);
    expect(r.done).toMatchObject({ path: "fast", modelCalls: 0 });
    expect(r.said[0]).toMatch(/Warm 1 tablespoon/);
    expect(r.conversation.session.stepIndex).toBe(1);
  });
});

describe("model path", () => {
  it("speaks a tool's own sentence and skips the second call", async () => {
    const { client, requests } = fakeClient(tools(use("set_timer", { label: "pasta", duration_seconds: 540 })));
    const r = await turn(client, "set a timer for the pasta");
    expect(requests).toHaveLength(1);
    expect(r.said).toEqual(["Of course. 9 minutes for the pasta. I'll call you when it's time."]);
    expect(r.conversation.session.timers).toHaveLength(1);
  });

  it("goes back to the model when the tool returns facts", async () => {
    const { client, requests } = fakeClient(tools(use("find_substitution", { ingredient: "parmesan", constraint: null })), ends("My best guess is pecorino. It is saltier."));
    const r = await turn(client, "no parmesan");
    expect(requests).toHaveLength(2);
    expect(r.said).toEqual(["My best guess is pecorino.", "It is saltier."]);
  });

  it("returns a rejected call as an error the model can fix", async () => {
    const { client, requests } = fakeClient(tools(use("navigate", { action: "goto", step: 40 })), ends("There are only six steps."));
    const r = await turn(client, "step forty");
    const last = requests[1]!.messages.at(-1)!.content as Anthropic.ToolResultBlockParam[];
    expect(last[0]).toMatchObject({ is_error: true, content: expect.stringContaining("steps 1 to 6") });
    expect(r.conversation.session.stepIndex).toBe(0);
  });

  it("runs several calls in order and returns all results in one message", async () => {
    const { client } = fakeClient(tools(text("Resting keeps it juicy."), use("navigate", { action: "next", step: null }), use("get_ingredient_amount", { ingredient: "butter" })));
    const r = await turn(client, "why rest it, then next, and how much butter");
    expect(r.said[0]).toBe("Resting keeps it juicy.");
    expect(r.said).toHaveLength(3);
    expect(r.conversation.history.at(-1)!.content).toHaveLength(2);
  });

  it("stays silent for talk that isn't meant for it", async () => {
    const { client } = fakeClient(tools(use("ignore_speech", {})));
    const r = await turn(client, "did you feed the cat");
    expect(r.said).toEqual([]);
    expect(r.done.silent).toBe(true);
  });

  it("never runs a call that was cut off", async () => {
    const { client } = fakeClient({ content: [use("set_timer", { label: "p", duration_seconds: 5 })], stop_reason: "max_tokens" });
    const r = await turn(client, "timer");
    expect(r.conversation.session.timers).toEqual([]);
    expect(r.said).toHaveLength(1);
    expect(JSON.stringify(r.conversation.history)).not.toContain("tool_use");
  });

  it("gives up after a fixed number of calls", async () => {
    const bad = () => tools(use("navigate", { action: "goto", step: 99 }));
    const { client, requests } = fakeClient(bad(), bad(), bad(), bad(), bad());
    const r = await turn(client, "go");
    expect(requests).toHaveLength(4);
    expect(r.said).toHaveLength(1);
  });

  it("only ever adds to the history, and keeps the system prompt fixed", async () => {
    const { client, requests } = fakeClient(tools(use("scale_recipe", { factor: 2, servings: null })), ends("Sure."));
    const first = await turn(client, "double it");
    await turn(client, "is that a lot", first.conversation);
    const [a, b] = requests as [Anthropic.MessageCreateParams, Anthropic.MessageCreateParams];
    expect(b.system).toEqual(a.system);
    expect(b.messages.slice(0, a.messages.length)).toEqual(a.messages);
    expect(JSON.stringify(b.messages.at(-1))).toContain('\\"scale\\":2');
  });

  it("still works on the fast path after the API fails", async () => {
    const { client } = fakeClient(new Error("network down"));
    const c = newConversation(createSession(sampleRecipe));
    await expect(turn(client, "why is it so", c)).rejects.toThrow("network down");
    expect((await turn(client, "next", c)).said[0]).toMatch(/Warm 1 tablespoon/);
  });
});

describe("SessionStore", () => {
  it("cancels the running turn, and never overlaps two", async () => {
    const store = new SessionStore();
    const id = store.create(newConversation(createSession(sampleRecipe)));
    const log: string[] = [];
    const first = store.exclusive(id, async (_c, signal) => {
      log.push("first starts");
      await new Promise<void>((resolve) => signal.addEventListener("abort", () => setTimeout(resolve, 5)));
      log.push("first ends");
    });
    await Promise.resolve();
    await Promise.resolve();
    const second = store.exclusive(id, async () => void log.push("second"));
    await Promise.all([first, second]);
    expect(log).toEqual(["first starts", "first ends", "second"]);
  });
});
