import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import type Anthropic from "@anthropic-ai/sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";

let server: Server;
let base: string;
beforeAll(async () => {
  server = createApp({} as Anthropic).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/sessions`;
});
afterAll(() => void server.close());

const post = (path: string, body: unknown) =>
  fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("HTTP API", () => {
  it("runs a session: create, speak, tap, reload", async () => {
    const { id, session } = await (await post("", { sample: true })).json();
    expect(session.stepIndex).toBe(0);

    const turn = await post(`/${id}/turns`, { text: "next" });
    const events = (await turn.text()).trim().split("\n").map((l) => JSON.parse(l));
    expect(events.map((e) => e.type)).toEqual(["tool", "session", "say", "done"]);

    await post(`/${id}/actions`, { type: "check", ingredientId: "garlic", checked: true });
    const reloaded = await (await fetch(`${base}/${id}`)).json();
    expect(reloaded.session).toMatchObject({ stepIndex: 1, checked: ["garlic"] });
  });

  it("refuses bad requests with a message", async () => {
    const { id } = await (await post("", { sample: true })).json();
    expect((await post("", {})).status).toBe(422);
    expect((await post("", { url: "http://169.254.169.254/" })).status).toBe(422);
    expect((await post("", { text: "short" })).status).toBe(422);
    expect((await post("/nope/turns", { text: "next" })).status).toBe(404);
    expect((await post(`/${id}/turns`, { text: " " })).status).toBe(400);
    expect((await post(`/${id}/actions`, { type: "scale", factor: 9 })).status).toBe(400);
    const broken = await fetch(base, { method: "POST", headers: { "content-type": "application/json" }, body: "{" });
    expect(broken.status).toBe(400);
  });

  it("reports a model failure inside the stream, not as a crash", async () => {
    const { id } = await (await post("", { sample: true })).json();
    const events = (await (await post(`/${id}/turns`, { text: "why do I soak it" })).text()).trim().split("\n").map((l) => JSON.parse(l));
    expect(events.at(-1)).toMatchObject({ type: "error", text: expect.stringContaining("still say next") });
  });
});
