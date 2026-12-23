import { describe, expect, it, vi } from "vitest";
import { splitOpener } from "../src/core/speech.ts";
import { loadElevenLabs, requestSpeech } from "../src/server/elevenlabs.ts";
import { cachedVoice, withBackup, type Voice } from "../src/server/voice.ts";

const options = { name: "test", split: "opener", prepareAtMost: 1, oneAtATime: false } as const;
const fake = (name: string, speak: Voice["speak"]): Voice => ({ name, split: "sentences", speak, prepare: () => {} });

describe("requestSpeech", () => {
  it("sends the key in a header and returns the audio", async () => {
    const request = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response("audio"));
    const audio = await requestSpeech("Hello.", { key: "k", voiceId: "a/b", fetch: request });
    expect(audio.toString()).toBe("audio");
    const [url, init] = request.mock.calls[0]!;
    expect(String(url)).toContain("/v1/text-to-speech/a%2Fb?");
    expect(String(url)).not.toContain("k=");
    expect(init?.headers).toMatchObject({ "xi-api-key": "k" });
  });
  it("reports only the status when it fails", async () => {
    const request = async () => new Response("secret details", { status: 401 });
    await expect(requestSpeech("Hello.", { key: "k", voiceId: "v", fetch: request })).rejects.toThrow(/^status 401$/);
  });
  it("is off without a key", () => expect(loadElevenLabs({})).toBeNull());
});

describe("cachedVoice", () => {
  it("pays for each sentence once", async () => {
    const make = vi.fn(async (t: string) => Buffer.from(t));
    const voice = cachedVoice(make, options);
    await Promise.all([voice.speak("Hello."), voice.speak("Hello.")]);
    expect(make).toHaveBeenCalledTimes(1);
  });
  it("prepares only as many replies as allowed", async () => {
    vi.useFakeTimers();
    const make = vi.fn(async (t: string) => Buffer.from(t));
    cachedVoice(make, options).prepare(["Lovely. Now stir it. Then taste.", "Another reply."]);
    await vi.advanceTimersByTimeAsync(500);
    vi.useRealTimers();
    expect(make.mock.calls.map(([t]) => t)).toEqual(["Lovely.", "Now stir it. Then taste."]);
  });
});

describe("withBackup", () => {
  it("switches to the backup, stays there a while, then tries again", async () => {
    let time = 0;
    let broken = true;
    const main = vi.fn(async () => { if (broken) throw new Error("status 429"); return Buffer.from("main"); });
    vi.spyOn(console, "log").mockImplementation(() => {});
    const voice = withBackup(fake("main", main), fake("backup", async () => Buffer.from("backup")), () => time);
    expect((await voice.speak("a")).toString()).toBe("backup");
    broken = false;
    expect((await voice.speak("b")).toString()).toBe("backup");
    expect(main).toHaveBeenCalledTimes(1);
    time = 6 * 60_000;
    expect((await voice.speak("c")).toString()).toBe("main");
  });
});

it("splitOpener keeps everything after the first sentence together", () => {
  expect(splitOpener("One. Two. Three.")).toEqual(["One.", "Two. Three."]);
  expect(splitOpener("One.")).toEqual(["One."]);
});
