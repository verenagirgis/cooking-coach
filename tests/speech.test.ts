import { describe, expect, it } from "vitest";
import { cleanForSpeech, splitForSpeech } from "../src/core/speech.ts";
import { soften, toWav, trimSilence } from "../src/server/kokoro.ts";

describe("cleanForSpeech", () => {
  it.each([
    ["Add 1/2 tbsp oil", "Add half a tablespoon oil"],
    ["1 tbsp oil and 11 tbsp water", "1 tablespoon oil and 11 tablespoons water"],
    ["1 1/2 cups milk", "1 and a half cups milk"],
    ["Cook 10-12 min.", "Cook 10 to 12 minutes"],
    ["Heat to 165°F (74°C)", "Heat to 165 degrees Fahrenheit (74 degrees Celsius)"],
    ["200 g flour", "200 grams flour"],
    ["**Stir** well", "Stir well"],
  ])("%s", (written, spoken) => expect(cleanForSpeech(written)).toBe(spoken));
});

describe("splitForSpeech", () => {
  it("cuts at sentences but not inside decimals", () => {
    expect(splitForSpeech("Add 1.5 cups. Then stir!")).toEqual(["Add 1.5 cups.", "Then stir!"]);
  });
  it("keeps an ordinary sentence whole, so it sounds natural", () => {
    const s = "Mix the buttermilk with 1 teaspoon of the salt, add the chicken, and let it soak for 20 minutes.";
    expect(splitForSpeech(s)).toEqual([s]);
  });
  it("breaks very long sentences without losing words", () => {
    const long = "Step 3 of 6: heat the oil in a large pan over a medium heat, add the chicken skin side down, and cook until it is deep golden brown, then turn it over and do the same again.";
    const pieces = splitForSpeech(long);
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces.join(" ")).toBe(long);
  });
});

describe("audio", () => {
  it("trims the quiet start and keeps the sound", () => {
    const samples = new Float32Array(48_000);
    samples[24_000] = 0.5;
    const cut = trimSilence(samples);
    expect(cut.length).toBeLessThan(10_000);
    expect(cut).toContain(0.5);
  });
  it("softens high notes but keeps low ones", () => {
    const level = (hz: number) => {
      const out = soften(Float32Array.from({ length: 24_000 }, (_, i) => Math.sin((2 * Math.PI * hz * i) / 24_000)));
      return Math.max(...out.subarray(1000));
    };
    expect(level(200)).toBeGreaterThan(0.97);
    expect(level(8000)).toBeLessThan(0.75);
  });
  it("writes a 24 kHz mono WAV", () => {
    const wav = toWav(new Float32Array([0, 1, -2]));
    expect(wav.toString("latin1", 0, 4)).toBe("RIFF");
    expect(wav.readUInt32LE(24)).toBe(24_000);
    expect([wav.readInt16LE(44), wav.readInt16LE(46), wav.readInt16LE(48)]).toEqual([0, 32767, -32767]);
  });
});
