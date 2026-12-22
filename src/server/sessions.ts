import { randomUUID } from "node:crypto";
import type { Conversation } from "./coach.ts";

interface Entry { conversation: Conversation; touched: number; abort: AbortController | null; tail: Promise<void> }

const TTL_MS = 12 * 3600 * 1000;
const MAX_SESSIONS = 500;

/** Sessions in memory. To run more than one server process, replace this class with a shared store. */
export class SessionStore {
  private entries = new Map<string, Entry>();

  create(conversation: Conversation): string {
    this.prune();
    const id = randomUUID();
    this.entries.set(id, { conversation, touched: Date.now(), abort: null, tail: Promise.resolve() });
    return id;
  }

  get(id: string): Conversation | null {
    const entry = this.entries.get(id);
    if (!entry) return null;
    entry.touched = Date.now();
    return entry.conversation;
  }

  /**
   * One turn at a time. A new turn cancels the one in progress, because the
   * cook has moved on, then waits for it to unwind before touching the state.
   */
  async exclusive(id: string, run: (c: Conversation, signal: AbortSignal) => Promise<void>): Promise<void> {
    const entry = this.entries.get(id);
    if (!entry) throw new Error("unknown session");
    entry.touched = Date.now();
    entry.abort?.abort();
    const abort = new AbortController();
    entry.abort = abort;
    const turn = entry.tail.then(async () => {
      if (!abort.signal.aborted) await run(entry.conversation, abort.signal);
    });
    entry.tail = turn.catch(() => {});
    return turn;
  }

  cancel(id: string) {
    this.entries.get(id)?.abort?.abort();
  }

  private prune() {
    const cutoff = Date.now() - TTL_MS;
    for (const [id, e] of this.entries) if (e.touched < cutoff) this.entries.delete(id);
    const oldest = [...this.entries].sort((a, b) => a[1].touched - b[1].touched);
    for (const [id] of oldest.slice(0, Math.max(0, this.entries.size - MAX_SESSIONS + 1))) this.entries.delete(id);
  }
}
