import { beforeEach, describe, expect, it } from "vitest";
import { TurnTaker } from "../src/core/listening.ts";

let t: TurnTaker;
beforeEach(() => { t = new TurnTaker(); });

describe("TurnTaker", () => {
  it("acts on a known command once it stops changing, even if no final result comes", () => {
    t.interim("next", 0);
    t.interim("Next Step", 200);
    expect(t.poll(450)).toBeNull();
    expect(t.poll(500)).toEqual({ text: "Next Step", endedAt: 200 });
    expect(t.poll(5000)).toBeNull();
  });
  it("does not run the command again when the final result arrives", () => {
    t.interim("next step", 0);
    t.poll(300);
    expect(t.interim("step", 350)).toBe("");
    expect(t.final("next step", 900)).toBeNull();
  });
  it("treats 'next' then 'next step' as one command", () => {
    t.interim("next", 0);
    expect(t.poll(300)?.text).toBe("next");
    expect(t.interim("next step", 400)).toBe("");
    expect(t.final("next step", 800)).toBeNull();
  });
  it("keeps what was said after the command", () => {
    t.interim("next", 0);
    t.poll(300);
    expect(t.final("next how much salt", 1200)?.text).toBe("how much salt");
  });
  it("lets the cook say the same command again", () => {
    t.interim("next", 0);
    t.poll(300);
    t.final("next", 700);
    t.interim("next", 1500);
    expect(t.poll(1800)?.text).toBe("next");
  });
  it("lets the cook repeat a command whose final result was lost", () => {
    t.interim("next", 0);
    t.poll(300);
    t.interim("next", 3000);
    expect(t.poll(3300)?.text).toBe("next");
  });
  it("waits longer for open questions, because the cook may only be pausing", () => {
    t.interim("I don't have", 0);
    expect(t.poll(1000)).toBeNull();
    expect(t.poll(1500)?.text).toBe("I don't have");
  });
  it("does not jump in on 'how long', which often starts a question", () => {
    t.interim("how long", 0);
    expect(t.poll(400)).toBeNull();
    t.interim("how long should I soak it", 500);
    expect(t.poll(2000)?.text).toBe("how long should I soak it");
  });
  it("uses the final wording when it comes first", () => {
    t.interim("go to step five", 100);
    expect(t.final("go to step 5", 200)).toEqual({ text: "go to step 5", endedAt: 100 });
    expect(t.poll(1000)).toBeNull();
  });
});
