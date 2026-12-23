import { cleanForSpeech } from "../core/speech.ts";
import { welcome } from "../core/tools.ts";
import { useCallback, useEffect, useRef, useState } from "react";
import { isStopCommand } from "../core/router.ts";
import { isDone, reduce, timerDoneText, type Action, type Session } from "../core/session.ts";
import { ApiError, act, loadSession, sendTurn, type Loaded } from "./api.ts";
import { Listener, Speaker, chime, type ListenState } from "./voice.ts";

export interface Line { id: number; who: "cook" | "coach"; text: string; note?: string }
/** Milliseconds from end of speech to the first spoken word, with the server's share. */
export interface LatencySample { path: "fast" | "model"; total: number; recognition: number; server: number; synthesis: number; repliedAt: number }

export function useCoach(id: string, initial: Loaded) {
  const [session, setSession] = useState<Session>(initial.session);
  const [lines, setLines] = useState<Line[]>([]);
  const [interim, setInterim] = useState("");
  const [listenState, setListenState] = useState<ListenState>("off");
  const [speaking, setSpeaking] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [ended, setEnded] = useState(false);
  const [samples, setSamples] = useState<LatencySample[]>([]);
  // The server's clock minus ours. Timer end times are in server time.
  const [offset, setOffset] = useState(initial.now - Date.now());
  const [now, setNow] = useState(initial.now);

  const lineId = useRef(0);
  const request = useRef<AbortController | null>(null);
  const sayRef = useRef<(text: string, endedAt?: number | null) => void>(() => {});
  const voice = useRef<{ speaker: Speaker; listener: Listener } | null>(null);
  if (!voice.current) {
    const speaker = new Speaker(setSpeaking);
    const listener = new Listener({
      onUtterance: (text, endedAt) => sayRef.current(text, endedAt),
      onInterim: setInterim,
      onState: setListenState,
      onProblem: setProblem,
    }, speaker);
    voice.current = { speaker, listener };
  }
  const { speaker, listener } = voice.current;

  const addLine = useCallback((who: Line["who"], text: string) => {
    const line = { id: ++lineId.current, who, text };
    setLines((all) => [...all.slice(-99), line]);
    return line.id;
  }, []);
  const accept = useCallback((loaded: Loaded) => {
    setSession(loaded.session);
    setOffset(loaded.now - Date.now());
  }, []);
  const report = useCallback((err: unknown) => {
    if (err instanceof ApiError && err.status === 404) setEnded(true);
    else setProblem(err instanceof Error ? err.message : "Something went wrong.");
  }, []);

  /** One utterance, spoken or typed. `endedAt` is set only for speech, so typing never enters the latency figures. */
  const say = useCallback(async (text: string, endedAt: number | null = null) => {
    speaker.cancel();
    request.current?.abort();
    setProblem(null);
    if (isStopCommand(text)) {
      addLine("cook", text);
      setThinking(false);
      return;
    }
    const heardAt = performance.now();
    const controller = new AbortController();
    request.current = controller;
    const cookLine = addLine("cook", text);
    setThinking(true);

    let firstSayAt = 0;
    let startedAt = 0;
    let path: LatencySample["path"] | null = null;
    const record = () => {
      if (endedAt === null || !startedAt || !path) return;
      const sample = { path, total: startedAt - endedAt, recognition: heardAt - endedAt, server: firstSayAt - heardAt, synthesis: startedAt - firstSayAt, repliedAt: startedAt };
      setSamples((all) => [...all, sample]);
    };
    try {
      for await (const event of sendTurn(id, text, controller.signal)) {
        if (controller.signal.aborted) return;
        if (event.type === "session") accept(event);
        else if (event.type === "say" || event.type === "error") {
          setThinking(false);
          addLine("coach", event.text);
          const first = !firstSayAt;
          if (first) firstSayAt = performance.now();
          speaker.say(event.text, first ? () => { startedAt = performance.now(); record(); } : undefined);
        } else if (event.type === "done") {
          path = event.path;
          record0();
          if (event.silent) setLines((all) => all.map((l) => (l.id === cookLine ? { ...l, note: "not for me" } : l)));
        }
      }
    } catch (err) {
      if (!controller.signal.aborted) report(err);
    } finally {
      if (request.current === controller) setThinking(false);
    }
    // Speech can start before or after "done" arrives. Whichever comes second records the sample.
    function record0() { if (startedAt) record(); }
  }, [accept, addLine, id, report, speaker]);
  sayRef.current = say;

  const tap = useCallback(async (action: Action) => {
    // The browser runs the same reducer, so the screen responds at once. The server's answer then replaces it.
    setSession((s) => reduce(s, action));
    try {
      accept(await act(id, action));
    } catch (err) {
      report(err);
      void loadSession(id).then(accept, () => {});
    }
  }, [accept, id, report]);

  // Say hello once, the first time the cook turns on listening at the start of a recipe.
  const greeted = useRef(initial.session.stepIndex > 0);
  useEffect(() => {
    if (listenState !== "on" || greeted.current) return;
    greeted.current = true;
    if (session.stepIndex > 0 || session.finished) return;
    const text = cleanForSpeech(welcome(session));
    addLine("coach", text);
    speaker.say(text);
  }, [listenState, session, addLine, speaker]);

  // The clock, and the announcement when a timer ends.
  const announced = useRef(new Set(initial.session.timers.filter((t) => isDone(t, initial.now)).map((t) => `${t.id}:${t.endsAt}`)));
  useEffect(() => {
    const tick = () => {
      const serverNow = Date.now() + offset;
      setNow(serverNow);
      for (const t of session.timers) {
        const key = `${t.id}:${t.endsAt}`;
        if (!isDone(t, serverNow) || announced.current.has(key)) continue;
        announced.current.add(key);
        const text = timerDoneText(t.label);
        chime();
        addLine("coach", text);
        speaker.say(text);
      }
    };
    tick();
    const interval = setInterval(tick, 250);
    return () => clearInterval(interval);
  }, [session.timers, offset, addLine, speaker]);

  // Keep the screen on while listening; a dark phone is no use mid-recipe.
  useEffect(() => {
    if (listenState === "off" || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let over = false;
    const acquire = async () => {
      if (document.visibilityState !== "visible") return;
      lock = await navigator.wakeLock.request("screen").catch(() => null);
      if (over) void lock?.release();
    };
    void acquire();
    document.addEventListener("visibilitychange", acquire);
    return () => {
      over = true;
      document.removeEventListener("visibilitychange", acquire);
      void lock?.release();
    };
  }, [listenState === "off"]);

  // Leaving the recipe must close the microphone.
  useEffect(() => () => {
    listener.stop();
    speaker.cancel();
    request.current?.abort();
  }, [listener, speaker]);

  return { session, lines, interim, listenState, speaking, thinking, problem, ended, samples, now, say, tap, listener, speaker, setProblem };
}
