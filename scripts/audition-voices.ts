/**
 * Lists the ElevenLabs voices your account can use and records a short sample of a few.
 *   npm run voice:audition                  women's voices, warm and mature first
 *   npm run voice:audition -- --id <id>     one voice
 * Uses about 200 characters of credit per sample. Samples go in .cache/auditions.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { requestSpeech } from "../src/server/elevenlabs.ts";
import { option } from "../evals/shared.ts";

const LINE = "Oh, not to worry, that happens to everyone. Just add a splash of milk and give it a gentle stir. There we go. See, you've got this. Take your time, there's no rush at all.";
const key = process.env.ELEVENLABS_API_KEY?.trim();
if (!key) throw new Error("Set ELEVENLABS_API_KEY in .env first.");

interface Listed { voice_id: string; name: string; description?: string | null; category?: string; labels?: Record<string, string> }
const res = await fetch("https://api.elevenlabs.io/v2/voices?page_size=100", { headers: { "xi-api-key": key } });
if (!res.ok) throw new Error(`ElevenLabs refused the voice list (status ${res.status}). Check that the key is right and may read voices.`);
const { voices } = (await res.json()) as { voices: Listed[] };

const about = (v: Listed) => `${v.name} ${v.description ?? ""} ${Object.values(v.labels ?? {}).join(" ")}`.toLowerCase();
const score = (v: Listed) => [/warm/, /sooth|gentle|soft|calm/, /matur|middle|old/, /matern|mother|mum|mom|nurtur|car(ing|e)/, /conversation|natural/].filter((r) => r.test(about(v))).length;
const id = option("id", "");
const women = voices.filter((v) => (id ? v.voice_id === id : v.labels?.gender === "female")).sort((a, b) => score(b) - score(a));
console.log(`${voices.length} voices on this account, ${women.length} considered\n`);

const dir = path.resolve(".cache/auditions");
mkdirSync(dir, { recursive: true });
for (const v of women.slice(0, Number(option("count", "4")))) {
  const start = performance.now();
  try {
    const audio = await requestSpeech(LINE, { key, voiceId: v.voice_id });
    const file = path.join(dir, `${v.name.replace(/[^a-z0-9]+/gi, "-")}.mp3`);
    writeFileSync(file, audio);
    console.log(`✓ ${v.name} (${v.voice_id}) ${Math.round(performance.now() - start)}ms\n   ${v.description ?? ""} ${JSON.stringify(v.labels ?? {})}\n   ${file}`);
  } catch (err) {
    console.log(`✗ ${v.name} (${v.voice_id}): ${err instanceof Error ? err.message : "failed"}`);
  }
}
