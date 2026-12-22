import { describe, expect, it } from "vitest";
import { isStopCommand, route } from "../src/core/router.ts";
import { SentenceSplitter, cleanForSpeech, isEcho } from "../src/core/speech.ts";

const action = (text: string, lastWasStep = true) => route(text, lastWasStep)?.input.action;

describe("route", () => {
  it.each([
    ["Next.", "next"], ["okay, next step please", "next"], ["What's next?", "next"], ["go back", "back"],
    ["Previous step", "back"], ["repeat that", "repeat"], ["Hey coach, repeat the step", "repeat"],
  ])("%s", (text, expected) => expect(action(text)).toBe(expected));

  it("handles step numbers and time left", () => {
    expect(route("go to step 3", true)?.input).toEqual({ action: "goto", step: 3 });
    expect(route("How long left?", true)?.name).toBe("get_timers");
  });
  it.each([
    "what's next to the stove", "next add the garlic", "how long left on the pasta", "go back to the store",
    "how long do I cook it", "set a timer", "done", "", "is it done yet",
  ])("leaves to the model: %s", (text) => expect(route(text, true)).toBeNull());

  it("repeats a step only when the last reply was a step", () => {
    expect(route("repeat that", false)).toBeNull();
    expect(action("repeat the step", false)).toBe("repeat");
  });
  it("knows stop, but not 'stop the pasta timer'", () => {
    expect(isStopCommand("Stop!")).toBe(true);
    expect(isStopCommand("stop the pasta timer")).toBe(false);
  });
});

describe("isEcho", () => {
  const spoken = "Step 2 of 3. Stir in the buttermilk, eggs and butter. Rest the batter for 10 minutes.";
  it.each(["stir in the buttermilk eggs and butter", "rest the batter for ten minutes", "in the buttermilk eggs", "10 minutes"])("drops: %s", (h) => expect(isEcho(h, spoken)).toBe(true));
  it.each(["next", "stop", "I don't have buttermilk", "how much butter do I need", "set a timer for 10 minutes"])("keeps: %s", (h) => expect(isEcho(h, spoken)).toBe(false));
});

describe("SentenceSplitter", () => {
  const split = (...deltas: string[]) => {
    const s = new SentenceSplitter();
    return [...deltas.flatMap((d) => s.push(d)), ...s.flush()];
  };
  it("releases a sentence once the next one starts", () => {
    const s = new SentenceSplitter();
    expect(s.push("Use yogurt.")).toEqual([]);
    expect(s.push(" It is")).toEqual(["Use yogurt."]);
    expect(s.flush()).toEqual(["It is"]);
  });
  it("keeps decimals and abbreviations whole", () => {
    expect(split("Add 1.", "5 cups. Use 2 tbsp. of oil. Stir!")).toEqual(["Add 1.5 cups.", "Use 2 tbsp. of oil.", "Stir!"]);
  });
  it("cleans marks a voice would read out", () => expect(cleanForSpeech("**Bake** at 350°F")).toBe("Bake at 350 degrees Fahrenheit"));
});
