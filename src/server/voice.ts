/** What every voice has in common: caching, ordering, preparing ahead, and falling back. */
import { splitForSpeech, splitOpener } from "../core/speech.ts";
import { loadElevenLabs } from "./elevenlabs.ts";
import { loadKokoro } from "./kokoro.ts";

export type Split = "sentences" | "opener";
export const splitters: Record<Split, (text: string) => string[]> = { sentences: splitForSpeech, opener: splitOpener };

export interface Voice {
  name: string;
  /** How a reply is cut before it is voiced. The browser must cut it the same way to find prepared audio. */
  split: Split;
  /** Rejects without doing the work if `signal` is aborted before its turn comes. */
  speak(text: string, signal?: AbortSignal): Promise<Buffer>;
  /** Makes audio ahead of time, most likely reply first, so it can start at once when needed. */
  prepare(texts: string[]): void;
}

interface CacheOptions {
  name: string;
  split: Split;
  /** Replies to prepare each time. A voice that charges per character should prepare few. */
  prepareAtMost: number;
  /** One at a time suits a model on this machine, where two jobs would slow each other down. */
  oneAtATime: boolean;
}

/** A moment for the browser to ask for the reply itself before background work starts. */
const PREPARE_DELAY_MS = 400;
const CACHE_LIMIT = 200;

export function cachedVoice(synthesise: (text: string) => Promise<Buffer>, options: CacheOptions): Voice {
  const cache = new Map<string, Promise<Buffer>>();
  const make = (text: string): Promise<Buffer> => {
    const known = cache.get(text);
    if (known) {
      cache.delete(text); // re-adding keeps recently used audio longest
      cache.set(text, known);
      return known;
    }
    const audio = synthesise(text);
    cache.set(text, audio);
    audio.catch(() => cache.delete(text));
    if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
    return audio;
  };

  let lastLive: Promise<unknown> = Promise.resolve();
  const inOrder = (text: string, signal?: AbortSignal) => {
    if (!options.oneAtATime || cache.has(text)) return make(text);
    const audio = lastLive.then(() => {
      signal?.throwIfAborted(); // the cook interrupted, so nobody will hear this
      return make(text);
    });
    lastLive = audio.catch(() => {});
    return audio;
  };

  let live = 0;
  let queue: string[] = [];
  let preparing = false;
  let delay: ReturnType<typeof setTimeout> | undefined;
  const work = async () => {
    if (preparing) return;
    preparing = true;
    // Background work never starts while someone is waiting for a reply.
    while (queue.length && live === 0) await make(queue.shift()!).catch(() => { queue = []; });
    preparing = false;
  };

  return {
    name: options.name,
    split: options.split,
    async speak(text, signal) {
      live++;
      try {
        return await inOrder(text, signal);
      } finally {
        live--;
        void work();
      }
    },
    prepare(texts) {
      // The newest request replaces the old one: the cook has moved on.
      queue = texts.slice(0, options.prepareAtMost).flatMap(splitters[options.split]).filter((t) => !cache.has(t));
      clearTimeout(delay);
      delay = setTimeout(() => void work(), PREPARE_DELAY_MS);
      delay.unref();
    },
  };
}

/** After a failure, stay with the backup for a while: a voice that changes with every sentence is worse than a plain one. */
const REST_MS = 5 * 60_000;

export function withBackup(main: Voice, backup: Voice | null, now = Date.now): Voice {
  let restUntil = 0;
  return {
    name: main.name,
    split: main.split,
    async speak(text, signal) {
      if (now() < restUntil && backup) return backup.speak(text, signal);
      try {
        return await main.speak(text, signal);
      } catch (err) {
        if (signal?.aborted || !backup) throw err;
        restUntil = now() + REST_MS;
        console.log(`${main.name} failed (${err instanceof Error ? err.message : "unknown"}). Using ${backup.name} for 5 minutes.`);
        return backup.speak(text, signal);
      }
    },
    prepare(texts) {
      if (now() >= restUntil) main.prepare(texts);
    },
  };
}

/** ElevenLabs if a key is set, else the voice on this machine, else null: the browser's own. */
export async function loadVoice(): Promise<Voice | null> {
  if (process.env.VOICE === "off") return null;
  const local = await loadKokoro();
  const hosted = loadElevenLabs();
  return hosted ? withBackup(hosted, local) : local;
}
