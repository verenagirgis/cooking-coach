import Anthropic from "@anthropic-ai/sdk";
import express, { type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { sampleRecipe } from "../core/sample.ts";
import { createSession, reduce, RuleError, timerDoneText, type Action, type Session } from "../core/session.ts";
import { cleanForSpeech } from "../core/speech.ts";
import { describeStep, welcome } from "../core/tools.ts";
import { newConversation, runTurn, type TurnEvent } from "./coach.ts";
import { MAX_RECIPE_CHARS, UserError, fetchRecipeText } from "./fetchRecipe.ts";
import type { Voice } from "./voice.ts";
import { parseRecipe } from "./parseRecipe.ts";
import { SessionStore } from "./sessions.ts";

const NewSession = z.union([
  z.object({ sample: z.literal(true) }),
  z.object({ text: z.string().max(MAX_RECIPE_CHARS) }),
  z.object({ url: z.string().max(2000) }),
]);
const Speech = z.object({ text: z.string().trim().min(1).max(2000) });
const Turn = z.object({ text: z.string().trim().min(1).max(500) });
/** What the buttons on screen may do. They use the same reducer as the voice tools. */
const UiAction = z.discriminatedUnion("type", [
  z.object({ type: z.literal("next") }),
  z.object({ type: z.literal("back") }),
  z.object({ type: z.literal("check"), ingredientId: z.string(), checked: z.boolean() }),
  z.object({ type: z.literal("timer/cancel"), id: z.string() }),
]);

function failureMessage(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return "The Anthropic API key was rejected. Check ANTHROPIC_API_KEY in your .env file.";
  if (err instanceof Anthropic.RateLimitError) return "The assistant is busy. Try again in a moment.";
  if (err instanceof Anthropic.APIError) return "The assistant can't be reached right now.";
  if (err instanceof Error && /api key|authentication/i.test(err.message)) return "No Anthropic API key is set. Add ANTHROPIC_API_KEY to your .env file and restart.";
  return "Something went wrong.";
}

/** What the cook is most likely to hear next, most likely first. */
function likelyReplies(session: Session): string[] {
  const at = (action: Action, how: "next" | "again" | "jump") => describeStep(reduce(session, action), how);
  const others = session.recipe.steps.map((_, stepIndex) => at({ type: "goto", stepIndex }, "jump"));
  return [at({ type: "next" }, "next"), describeStep(session), ...session.timers.map((t) => timerDoneText(t.label)), at({ type: "back" }, "again"), ...others].map(cleanForSpeech);
}

export function createApp(client: Anthropic, voice: Voice | null = null) {
  const app = express();
  const store = new SessionStore();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "100kb" }));

  app.use("/api", (req, res, next) => {
    const start = performance.now();
    // Never the body: it holds what the cook said.
    res.on("close", () => console.log(`${req.method} ${req.route?.path ?? "-"} ${res.statusCode} ${Math.round(performance.now() - start)}ms`));
    next();
  });

  app.get("/api/voice", (_req, res) => void res.json({ split: voice?.split ?? null }));

  app.post("/api/speech", async (req, res) => {
    const input = Speech.safeParse(req.body);
    if (!voice) return void res.status(404).json({ error: "The natural voice isn't installed." });
    if (!input.success) return void res.status(400).json({ error: "Nothing to say." });
    const gone = new AbortController();
    res.on("close", () => gone.abort());
    const audio = await voice.speak(input.data.text, gone.signal).catch((err: unknown) => {
      if (gone.signal.aborted) return null;
      throw err;
    });
    if (audio) res.type(audio.subarray(0, 4).toString("latin1") === "RIFF" ? "audio/wav" : "audio/mpeg").set("cache-control", "no-store").send(audio);
  });

  app.post("/api/sessions", async (req, res) => {
    const input = NewSession.safeParse(req.body);
    if (!input.success) throw new UserError("Paste a recipe or a link to one. Very long pages need to be cut down to the recipe.");
    if ("sample" in input.data) {
      const session = createSession(sampleRecipe);
      voice?.prepare([cleanForSpeech(welcome(session)), ...likelyReplies(session)]);
      return void res.json({ id: store.create(newConversation(session)), session, warnings: [], now: Date.now() });
    }
    const text = "url" in input.data ? await fetchRecipeText(input.data.url) : input.data.text;
    const { recipe, warnings } = await parseRecipe(client, text);
    const session = createSession(recipe);
    voice?.prepare([cleanForSpeech(welcome(session)), ...likelyReplies(session)]);
    res.json({ id: store.create(newConversation(session)), session, warnings, now: Date.now() });
  });

  app.get("/api/sessions/:id", (req, res) => {
    const c = store.get(req.params.id);
    if (!c) return void res.status(404).json({ error: "That cooking session has ended." });
    res.json({ session: c.session, now: Date.now() });
  });

  app.post("/api/sessions/:id/actions", (req, res) => {
    const c = store.get(req.params.id);
    const action = UiAction.safeParse(req.body);
    if (!c) return void res.status(404).json({ error: "That cooking session has ended." });
    if (!action.success) return void res.status(400).json({ error: "Unknown action." });
    if (action.data.type === "check") {
      const { ingredientId } = action.data;
      if (!c.session.recipe.ingredients.some((i) => i.id === ingredientId)) return void res.status(400).json({ error: "Unknown ingredient." });
    }
    c.session = reduce(c.session, action.data as Action);
    voice?.prepare(likelyReplies(c.session));
    res.json({ session: c.session, now: Date.now() });
  });

  app.post("/api/sessions/:id/turns", async (req, res) => {
    const { id } = req.params;
    const input = Turn.safeParse(req.body);
    if (!store.get(id)) return void res.status(404).json({ error: "That cooking session has ended." });
    if (!input.success) return void res.status(400).json({ error: "Say or type something first." });

    res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store", "x-accel-buffering": "no" });
    res.flushHeaders();
    const send = (event: TurnEvent | { type: "error"; text: string }) => {
      if (!res.writableEnded) res.write(`${JSON.stringify(event)}\n`);
    };
    await store.exclusive(id, async (conversation, signal) => {
      const gone = new AbortController();
      res.on("close", () => { if (!res.writableFinished) gone.abort(); });
      const either = AbortSignal.any([signal, gone.signal]);
      try {
        for await (const event of runTurn({ client, conversation, text: input.data.text, signal: either })) send(event);
        voice?.prepare(likelyReplies(conversation.session));
      } catch (err) {
        if (either.aborted) return;
        console.error("turn failed:", err instanceof Error ? err.name : "unknown error");
        send({ type: "error", text: `${failureMessage(err)} You can still say next, back, or repeat.` });
      }
    });
    res.end();
  });

  app.use("/api", (_req, res) => void res.status(404).json({ error: "Not found." }));

  app.use("/api", (err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    if (err instanceof UserError || err instanceof RuleError) return void res.status(422).json({ error: err.message });
    const status = (err as { status?: number }).status;
    if (!(err instanceof Anthropic.APIError) && status && status < 500) return void res.status(status).json({ error: "That request couldn't be read." });
    console.error("request failed:", err instanceof Error ? err.name : "unknown error");
    res.status(502).json({ error: failureMessage(err) });
  });
  return app;
}
