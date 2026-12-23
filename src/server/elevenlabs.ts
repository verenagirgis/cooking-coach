/**
 * The most human voice, from ElevenLabs. It costs money per character and sends
 * the coach's replies (never the microphone) to ElevenLabs, so it is off unless
 * a key is set. Docs: https://elevenlabs.io/docs/api-reference/text-to-speech/convert
 */
import { cachedVoice, type Voice } from "./voice.ts";

const API = "https://api.elevenlabs.io";
/** Their most expressive model that is fast enough for conversation. */
const MODEL = "eleven_v4_turbo";
/** Lower stability lets the voice rise and fall more, like someone talking rather than reading. */
export const VOICE_SETTINGS = { stability: 0.45, similarity_boost: 0.75, speed: 0.92 };
const TIMEOUT_MS = 8000;

interface Options { key: string; voiceId: string; model?: string; fetch?: typeof fetch }

export async function requestSpeech(text: string, { key, voiceId, model = MODEL, fetch: request = fetch }: Options): Promise<Buffer> {
  const res = await request(`${API}/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`, {
    method: "POST",
    headers: { "xi-api-key": key, "content-type": "application/json" },
    body: JSON.stringify({ text, model_id: model, voice_settings: VOICE_SETTINGS }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  // The status alone: an error body could repeat what was sent.
  if (!res.ok) throw new Error(`status ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

export function loadElevenLabs(env = process.env): Voice | null {
  const key = env.ELEVENLABS_API_KEY?.trim();
  const voiceId = env.ELEVENLABS_VOICE_ID?.trim();
  if (!key) return null;
  if (!voiceId) {
    console.log("ELEVENLABS_API_KEY is set, but ELEVENLABS_VOICE_ID is not. To choose a voice, run: npm run voice:audition");
    return null;
  }
  const model = env.ELEVENLABS_MODEL?.trim() || MODEL;
  return cachedVoice((text) => requestSpeech(text, { key, voiceId, model }), {
    name: "ElevenLabs",
    split: "opener", // longer pieces sound more natural, and this voice is quick enough for them
    prepareAtMost: 2,
    oneAtATime: false,
  });
}
