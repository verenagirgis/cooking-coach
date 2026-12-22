/**
 * End-to-end voice check: synthetic speech goes into a real Chrome's fake microphone,
 * through its speech recogniser and this app, and the app reports its own latency.
 * Needs macOS (for `say`) and Google Chrome. Chrome sends the synthetic audio to its
 * speech service, as it would for a real cook.
 *   npm run eval:voice -- [--set fast|model]
 *
 * It reports two latencies. "app" is what the app can see: from the last change in the
 * interim transcript. "true" is from the moment the voice in the audio file stops, which
 * only a test with a known recording can measure. A cook experiences the true one.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { chromium } from "playwright-core";
import express from "express";
import { build } from "vite";
import { percentile } from "../src/core/stats.ts";
import { createApp } from "../src/server/app.ts";
import { loadVoice } from "../src/server/kokoro.ts";
import type { LatencySample } from "../src/web/useCoach.ts";
import { option, save } from "./shared.ts";

const SETS: Record<string, string[]> = {
  fast: ["next step", "go back", "repeat that", "how long left", "next step", "go to step five"],
  model: ["set a timer for the pasta", "I don't have buttermilk", "double the recipe", "how much flour do I need", "why do I soak the chicken", "convert to grams"],
};
const which = option("set", "fast");
const phrases = SETS[which]!;
const RATE = 48_000;
const LEAD_SECONDS = Number(option("lead", "6"));
/** Long enough for recognition and the start of the reply. The next phrase then interrupts, as a cook would. */
const GAP_SECONDS = 5;

const dir = mkdtempSync(path.join(tmpdir(), "coach-voice-"));

/** Seconds into the file at which each phrase's voice stops, ignoring the quiet tail `say` adds. */
const voiceEnds: number[] = [];
function lastVoicedSample(pcm: Buffer): number {
  for (let i = pcm.length / 2 - 1; i > 0; i--) if (Math.abs(pcm.readInt16LE(i * 2)) > 500) return i;
  return 0;
}

function buildAudio(): string {
  const silence = (s: number) => Buffer.alloc(Math.round(RATE * s) * 2);
  const parts = [silence(LEAD_SECONDS)];
  phrases.forEach((phrase, i) => {
    const file = path.join(dir, `${i}.wav`);
    execFileSync("say", ["-v", "Samantha", "-r", "170", "-o", file, `--data-format=LEI16@${RATE}`, phrase]);
    const wav = readFileSync(file);
    const voice = wav.subarray(wav.indexOf("data") + 8);
    voiceEnds.push((parts.reduce((n, p) => n + p.length, 0) / 2 + lastVoicedSample(voice)) / RATE);
    parts.push(voice, silence(GAP_SECONDS));
  });
  const pcm = Buffer.concat(parts);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0); header.writeUInt32LE(36 + pcm.length, 4); header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(RATE, 24); header.writeUInt32LE(RATE * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write("data", 36); header.writeUInt32LE(pcm.length, 40);
  const out = path.join(dir, "mic.wav");
  writeFileSync(out, Buffer.concat([header, pcm]));
  console.log(`${phrases.length} phrases, ${(pcm.length / 2 / RATE).toFixed(0)}s of audio`);
  return out;
}

const audio = buildAudio();
if (process.argv.includes("--debug")) console.log("voice stops at", voiceEnds.map((s) => s.toFixed(2)).join(", "));
const seconds = readFileSync(audio).length / 2 / RATE;
const voice = await loadVoice();
if (!voice) console.log("Testing the browser's own voice. For the natural one, run: npm run voice:install");
const app = createApp(new Anthropic(), voice);
const site = path.join(dir, "site");
await build({ logLevel: "error", build: { outDir: site } });
app.use(express.static(site));
const server = app.listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));

const browser = await chromium.launch({
  channel: "chrome",
  headless: !process.argv.includes("--headed"),
  args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-audio-capture=${audio}%noloop`],
});
try {
  const page = await browser.newPage();
  page.on("pageerror", (e) => console.log("page error:", e.message));
  // The fake microphone starts playing the file when the page opens it.
  await page.addInitScript(() => {
    const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (c) => {
      const stream = await open(c);
      (window as unknown as { micAt: number }).micAt = performance.now();
      return stream;
    };
  });
  if (process.argv.includes("--debug")) {
    page.on("console", (m) => m.text().startsWith("[mic]") && console.log(m.text()));
    await page.addInitScript(() => {
      const proto = (window as unknown as { webkitSpeechRecognition: { prototype: EventTarget & { start(t?: MediaStreamTrack): void } } }).webkitSpeechRecognition.prototype;
      const start = proto.start;
      proto.start = function (track) {
        const log = (what: string) => console.log(`[mic] ${((performance.now() - (window as unknown as { micAt: number }).micAt) / 1000).toFixed(2)}s ${what}`);
        for (const type of ["start", "audiostart", "soundstart", "speechstart", "speechend", "end", "error", "result"]) {
          this.addEventListener(type, (e) => {
            const r = e as Event & { error?: string; results?: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> };
            const last = r.results?.[r.results.length - 1];
            log(`${type} ${r.error ?? ""}${last ? `${last.isFinal ? "FINAL" : "…"} ${last[0].transcript}` : ""}`);
          });
        }
        return start.call(this, track);
      };
    });
  }
  await page.goto(`http://localhost:${(server.address() as AddressInfo).port}`);
  await page.getByText("Use the sample recipe").click();
  await page.getByText("Start listening").click();
  await page.waitForTimeout(seconds * 1000 + 3000);
  const problem = await page.locator(".voice .problem").allInnerTexts();
  const lines = await page.locator(".transcript p").allInnerTexts();
  const raw = await page.locator(".latency").getAttribute("data-samples", { timeout: 1000 }).catch(() => null);
  const micAt = await page.evaluate(() => (window as unknown as { micAt: number }).micAt);
  const samples = (JSON.parse(raw ?? "[]") as LatencySample[]).map((s) => {
    const heardFrom = voiceEnds.map((end) => s.repliedAt - (micAt + end * 1000)).filter((ms) => ms > 0);
    return { ...s, trueTotal: Math.min(...heardFrom) };
  });
  console.log(lines.join("\n"));
  if (problem.length) console.log("problem shown:", problem.join(" "));
  const describe = (set: typeof samples) => {
    const stat = (key: "trueTotal" | "total" | "recognition" | "server" | "synthesis") => ({ p50: Math.round(percentile(set.map((s) => s[key]), 50)!), p95: Math.round(percentile(set.map((s) => s[key]), 95)!) });
    return set.length ? { turns: set.length, true: stat("trueTotal"), app: stat("total"), recognition: stat("recognition"), server: stat("server"), synthesis: stat("synthesis") } : null;
  };
  const summary = { phrases: phrases.length, fast: describe(samples.filter((s) => s.path === "fast")), model: describe(samples.filter((s) => s.path === "model")) };
  console.dir(summary, { depth: 4 });
  save(`voice-${which}`, { summary, spoken: phrases, transcript: lines, samples });
} finally {
  await browser.close();
  server.close();
}
