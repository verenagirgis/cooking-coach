import type { Session } from "../core/session.ts";
import type { TurnEvent } from "../server/coach.ts";

export type StreamEvent = TurnEvent | { type: "error"; text: string };
export interface Loaded { session: Session; now: number }
export interface Created extends Loaded { id: string; warnings: string[] }
export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function call(path: string, init?: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`/api/sessions${path}`, { ...init, headers: { "content-type": "application/json" } });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiError("Can't reach the Cooking Coach server. Check that it's running.", 0);
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(body.error ?? "Something went wrong.", res.status);
  }
  return res;
}
const post = (path: string, body: unknown, signal?: AbortSignal) => call(path, { method: "POST", body: JSON.stringify(body), signal });

export const createSession = async (input: { text: string } | { url: string } | { sample: true }): Promise<Created> => (await post("", input)).json();
export const loadSession = async (id: string): Promise<Loaded> => (await call(`/${id}`)).json();
export const act = async (id: string, action: object): Promise<Loaded> => (await post(`/${id}/actions`, action)).json();

export async function* sendTurn(id: string, text: string, signal: AbortSignal): AsyncGenerator<StreamEvent> {
  const res = await post(`/${id}/turns`, { text }, signal);
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += value;
    const lines = buffer.split("\n");
    buffer = lines.pop()!;
    for (const line of lines) if (line) yield JSON.parse(line) as StreamEvent;
  }
}
