/**
 * The coach's natural voice: Kokoro, an open model that runs on this machine.
 * Text is turned into phonemes, then token ids, then sound. The pronunciation
 * fixes follow kokoro-js (Apache 2.0), which is not used directly because it
 * pins an inference engine that runs this model three times slower.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cachedVoice, type Voice } from "./voice.ts";

export const VOICE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../.cache/kokoro");
const FILES = { model: "model_quantized.onnx", tokenizer: "tokenizer.json", voice: "af_heart.bin" };
const SAMPLE_RATE = 24_000;
/** A little slower than normal, which sounds calmer and is easier to follow over a noisy hob. */
const SPEED = 0.85;
/** How much of the sharp upper range to keep. Less sounds softer; too little sounds muffled. */
const BRIGHTNESS = 0.55;
const STYLE_SIZE = 256;
const MAX_TOKENS = 509;
const OPENERS = ["Of course.", "Oh, not to worry, that happens to everyone.", "Let me see.", "There's nothing on the timer just now."];

export async function loadKokoro(dir = VOICE_DIR): Promise<Voice | null> {
  if (!Object.values(FILES).every((f) => existsSync(path.join(dir, f)))) return null;
  const [{ InferenceSession, Tensor }, { phonemize }] = await Promise.all([import("onnxruntime-node"), import("phonemizer")]);
  const model = await InferenceSession.create(path.join(dir, FILES.model), { intraOpNumThreads: 4 });
  const vocab: Record<string, number> = JSON.parse(readFileSync(path.join(dir, FILES.tokenizer), "utf8")).model.vocab;
  const raw = readFileSync(path.join(dir, FILES.voice));
  const styles = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));

  async function toPhonemes(text: string): Promise<string> {
    // espeak drops punctuation, but the model needs it for rhythm.
    const parts = text.split(/(\s*[;:,.!?—…"“”()]+\s*)/);
    const spoken = await Promise.all(parts.map(async (part, i) => (i % 2 || !part ? part : (await phonemize(part, "en-us")).join(" "))));
    return spoken.join("").replace(/ʲ/g, "j").replace(/r/g, "ɹ").replace(/x/g, "k").replace(/ɬ/g, "l")
      .replace(/(?<=nˈaɪn)ti(?!ː)/g, "di").trim();
  }

  async function synthesise(text: string): Promise<Buffer> {
    const tokens = [...(await toPhonemes(text))].flatMap((c) => vocab[c] ?? []).slice(0, MAX_TOKENS);
    const ids = BigInt64Array.from([0, ...tokens, 0].map(BigInt));
    const at = tokens.length * STYLE_SIZE;
    const output = await model.run({
      input_ids: new Tensor("int64", ids, [1, ids.length]),
      style: new Tensor("float32", styles.slice(at, at + STYLE_SIZE), [1, STYLE_SIZE]),
      speed: new Tensor("float32", [SPEED], [1]),
    });
    return toWav(soften(trimSilence(output[model.outputNames[0]!]!.data as Float32Array)));
  }

  const voice = cachedVoice(synthesise, { name: "Kokoro", split: "sentences", prepareAtMost: Infinity, oneAtATime: true });
  // Replies often open with one of these, so the voice can start at once while the rest is made.
  // This also gets the slow first run out of the way before anyone is waiting.
  for (const opener of OPENERS) await voice.speak(opener);
  return voice;
}

/** Turns down everything above about 2.5 kHz, where a voice sounds sharp or hissy. */
export function soften(samples: Float32Array): Float32Array {
  const a = 1 - Math.exp((-2 * Math.PI * 2500) / SAMPLE_RATE);
  let low = 0;
  return samples.map((x) => {
    low += a * (x - low);
    return low + BRIGHTNESS * (x - low);
  });
}

/** The model pads its output. Cutting the quiet start makes every reply begin sooner. */
export function trimSilence(samples: Float32Array): Float32Array {
  const loud = (x: number) => Math.abs(x) > 0.01;
  const first = samples.findIndex(loud);
  if (first < 0) return samples.subarray(0, 0);
  const last = samples.findLastIndex(loud);
  return samples.subarray(Math.max(0, first - SAMPLE_RATE * 0.02), Math.min(samples.length, last + SAMPLE_RATE * 0.35));
}

export function toWav(samples: Float32Array): Buffer {
  const wav = Buffer.alloc(44 + samples.length * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + samples.length * 2, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); // PCM
  wav.writeUInt16LE(1, 22); // mono
  wav.writeUInt32LE(SAMPLE_RATE, 24);
  wav.writeUInt32LE(SAMPLE_RATE * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((x, i) => wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x)) * 32767), 44 + i * 2));
  return wav;
}
