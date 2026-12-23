import path from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import express from "express";
import { createApp } from "./app.ts";
import { loadVoice } from "./voice.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const port = Number(process.env.PORT) || 5173;
const voice = await loadVoice();
const app = createApp(new Anthropic(), voice);

if (process.argv.includes("--dev")) {
  const { createServer } = await import("vite");
  const vite = await createServer({ root, server: { middlewareMode: true }, appType: "spa" });
  app.use(vite.middlewares);
} else {
  app.use(express.static(path.join(root, "dist")));
}

// Local only by default: there is no login, and every request spends API credit.
app.listen(port, process.env.HOST || "127.0.0.1", () => {
  console.log(`Cooking Coach: http://localhost:${port}`);
  console.log(voice ? `Voice: ${voice.name}` : "Natural voice: not installed, so the browser's voice is used. Run: npm run voice:install");
  if (!process.env.ANTHROPIC_API_KEY) console.log("ANTHROPIC_API_KEY is not set. Add it to .env (see README).");
});
