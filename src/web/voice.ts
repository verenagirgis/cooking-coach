/** Speech in and out, using the browser's Web Speech API. The only file that knows about audio. */
import { isStopCommand } from "../core/router.ts";
import { TurnTaker, type Utterance } from "../core/listening.ts";
import { isEcho, splitForSpeech, splitOpener } from "../core/speech.ts";

// TypeScript's DOM types do not cover recognition, so this declares the parts used here.
interface RecognitionResult { readonly isFinal: boolean; readonly 0: { readonly transcript: string } }
interface RecognitionEvent extends Event { readonly resultIndex: number; readonly results: ArrayLike<RecognitionResult> }
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally?: boolean;
  onresult: ((e: RecognitionEvent) => void) | null;
  onerror: ((e: Event & { error: string }) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
  start(track?: MediaStreamTrack): void;
  abort(): void;
}
type LocalOptions = { langs: string[]; processLocally: boolean };
interface RecognitionClass {
  new (): Recognition;
  available?(o: LocalOptions): Promise<"available" | "downloadable" | "downloading" | "unavailable">;
  install?(o: LocalOptions): Promise<boolean>;
}
const w = window as unknown as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass };
const SpeechRecognition = w.SpeechRecognition ?? w.webkitSpeechRecognition;

export const canListen = Boolean(SpeechRecognition);
const LANG = "en-US";
const LOCAL: LocalOptions = { langs: [LANG], processLocally: true };

export async function canListenOnDevice(): Promise<boolean> {
  try {
    return (await SpeechRecognition?.available?.(LOCAL) ?? "unavailable") !== "unavailable";
  } catch {
    return false;
  }
}

export type ListenState = "off" | "starting" | "on";

interface ListenerEvents {
  /** speechEndedAt: when the words last changed, the nearest thing to end of speech the API gives. */
  onUtterance(text: string, speechEndedAt: number): void;
  onInterim(text: string): void;
  onState(state: ListenState): void;
  /** null clears an earlier message. */
  onProblem(message: string | null): void;
}

const PROBLEMS: Record<string, string> = {
  "not-allowed": "The microphone is blocked. Allow it in the browser's site settings, then turn listening on again.",
  "service-not-allowed": "Speech recognition isn't allowed here. Turn off on-device recognition, or type instead.",
  "audio-capture": "No microphone was found.",
  "no-start": "The microphone opened, but speech recognition didn't start. Use Google Chrome (Brave turns this feature off), check your internet connection, then turn listening on again.",
  "language-not-supported": "On-device recognition isn't ready for English. Turn it off and try again.",
};

const WAITING_FOR_MIC = "Still waiting for the microphone. Look for a question near the address bar, or from your computer, and choose Allow. If there isn't one, allow this browser in System Settings, Privacy & Security, Microphone. Wireless earbuds can also cause this, so try another microphone.";
/** Long enough for a healthy start, short enough that nobody thinks the app is broken. */
const SLOW_START_MS = 5000;

export class Listener {
  private recognition: Recognition | null = null;
  private stream: MediaStream | null = null;
  private wanted = false;
  private failures = 0;
  private turns = new TurnTaker();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private startTimer: ReturnType<typeof setTimeout> | undefined;
  private started = false;

  private events: ListenerEvents;
  private speaker: Speaker;

  constructor(events: ListenerEvents, speaker: Speaker) {
    this.events = events;
    this.speaker = speaker;
  }

  async start(onDevice: boolean) {
    if (!SpeechRecognition || this.wanted) return;
    this.wanted = true;
    this.failures = 0;
    this.started = false;
    this.events.onState("starting");
    this.events.onProblem(null);
    this.startTimer = setTimeout(() => this.events.onProblem(WAITING_FOR_MIC), SLOW_START_MS);
    try {
      // Opening the microphone here, rather than letting the recogniser do it, is what gives us echo cancellation.
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      if (onDevice && (await SpeechRecognition.available?.(LOCAL)) !== "available" && !(await SpeechRecognition.install?.(LOCAL))) {
        throw new DOMException("", "language-not-supported");
      }
    } catch (err) {
      const name = err instanceof DOMException ? err.name : "";
      return this.fail({ NotAllowedError: "not-allowed", NotFoundError: "audio-capture" }[name] ?? "language-not-supported");
    }
    clearTimeout(this.startTimer);
    this.events.onProblem(null);
    if (!this.wanted) return this.stop(); // turned off while the permission prompt was open
    this.listen(onDevice);
  }

  stop() {
    this.wanted = false;
    clearTimeout(this.timer);
    clearTimeout(this.startTimer);
    this.turns.reset();
    this.recognition?.abort();
    this.recognition = null;
    // Stopping the tracks is what turns off the browser's recording light.
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.events.onInterim("");
    this.events.onState("off");
  }

  private fail(code: string) {
    this.stop();
    this.events.onProblem(PROBLEMS[code] ?? "Listening stopped because of a problem. Turn it on again, or type instead.");
  }

  /** `ownMic` lets the recogniser open the microphone itself, for when it won't start on ours. */
  private listen(onDevice: boolean, ownMic = false) {
    const r = new SpeechRecognition!();
    this.recognition = r;
    r.lang = LANG;
    r.continuous = true;
    r.interimResults = true;
    if (onDevice) r.processLocally = true;
    let fatal: string | null = null;

    if (!this.started) {
      this.startTimer = setTimeout(() => {
        if (this.recognition !== r) return;
        if (ownMic) return this.fail("no-start");
        this.recognition = null;
        r.abort();
        this.listen(onDevice, true);
      }, SLOW_START_MS);
    }
    r.onstart = () => {
      clearTimeout(this.startTimer);
      this.started = true;
      this.events.onState("on");
    };
    r.onresult = (e) => {
      this.failures = 0;
      const now = performance.now();
      const unfinished: string[] = [];
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const { isFinal, 0: { transcript } } = e.results[i]!;
        if (isFinal) this.deliver(this.turns.final(transcript, now));
        else unfinished.push(transcript); // Chrome splits one phrase into settled and unsettled parts
      }
      this.showInterim(this.turns.interim(unfinished.join(" "), now));
      this.waitForQuiet();
    };
    r.onerror = (e) => {
      if (e.error in PROBLEMS) fatal = e.error;
      // "no-speech" and "aborted" are normal in a quiet kitchen.
      else if (e.error !== "no-speech" && e.error !== "aborted") this.failures++;
    };
    r.onend = () => {
      if (this.recognition !== r || !this.wanted) return;
      if (fatal || this.failures > 5) return this.fail(fatal ?? "no-start");
      // Browsers end a session after a while, even a continuous one.
      setTimeout(() => { if (this.wanted && this.recognition === r) this.listen(onDevice, ownMic); }, this.failures ? 500 * 2 ** this.failures : 50);
    };
    try {
      if (ownMic) r.start();
      else r.start(this.stream!.getAudioTracks()[0]);
    } catch {
      this.fail("");
    }
  }

  private deliver(utterance: Utterance | null) {
    if (!utterance) return;
    this.events.onInterim("");
    if (!isEcho(utterance.text, this.speaker.recentText())) this.events.onUtterance(utterance.text, utterance.endedAt);
  }

  private showInterim(text: string) {
    if (isStopCommand(text)) this.speaker.cancel(); // act on "stop" at once
    this.events.onInterim(text && !isEcho(text, this.speaker.recentText()) ? text : "");
  }

  private waitForQuiet() {
    clearTimeout(this.timer);
    const due = this.turns.deadline();
    if (due === null) return;
    this.timer = setTimeout(() => {
      this.deliver(this.turns.poll(performance.now()));
      this.waitForQuiet();
    }, Math.max(0, due - performance.now()) + 1);
  }
}

interface Piece {
  text: string;
  /** The natural voice's audio. Null means use the browser's voice. */
  audio: Promise<AudioBuffer> | null;
  onStart?: () => void;
  spokenUntil: number;
}

/**
 * Speaks a queue of short pieces, in the natural voice when the server has it
 * and the browser's voice otherwise. Remembers what it said, so the listener
 * can recognise its own echo.
 */
export class Speaker {
  private queue: Piece[] = [];
  private recent: Piece[] = [];
  private playing = false;
  private stopCurrent: (() => void) | null = null;
  private fetches = new AbortController();
  /** How the server cuts replies, or null if it has no voice of its own. */
  private split: ((text: string) => string[]) | null = null;
  private onSpeaking: (speaking: boolean) => void;

  constructor(onSpeaking: (speaking: boolean) => void) {
    this.onSpeaking = onSpeaking;
    void fetch("/api/voice").then((r) => r.json()).then((v) => { this.split = v.split === "opener" ? splitOpener : v.split ? splitForSpeech : null; }, () => {});
  }

  /** Browsers only allow sound after a tap, so this runs inside the first one. */
  unlock() {
    void audioContext().resume();
    if (!this.split && "speechSynthesis" in window) speechSynthesis.speak(new SpeechSynthesisUtterance(""));
  }

  say(text: string, onStart?: () => void) {
    (this.split ?? splitForSpeech)(text).forEach((piece, i) => {
      // Fetching every piece now means the next one is ready when this one ends.
      const audio = this.split ? fetchSpeech(piece, this.fetches.signal) : null;
      audio?.catch(() => {}); // handled when its turn comes
      const entry: Piece = { text: piece, audio, spokenUntil: Infinity, ...(i === 0 && onStart ? { onStart } : {}) };
      this.queue.push(entry);
      this.recent.push(entry);
    });
    void this.run();
  }

  cancel() {
    this.fetches.abort();
    this.fetches = new AbortController();
    this.queue = [];
    this.stopCurrent?.();
    const until = performance.now() + ECHO_TAIL_MS;
    for (const p of this.recent) p.spokenUntil = Math.min(p.spokenUntil, until);
    this.onSpeaking(false);
  }

  recentText(): string {
    const now = performance.now();
    this.recent = this.recent.filter((p) => p.spokenUntil > now);
    return this.recent.map((p) => p.text).join(" ");
  }

  private async run() {
    if (this.playing) return;
    this.playing = true;
    for (let piece = this.queue.shift(); piece; piece = this.queue.shift()) {
      const { audio, text, onStart } = piece;
      const started = () => { this.onSpeaking(true); onStart?.(); };
      const signal = this.fetches.signal;
      const buffer = await audio?.catch(() => null);
      if (signal.aborted) continue; // cancelled while the audio was loading
      await (buffer ? this.play(buffer, started) : this.speakWithBrowser(text, started));
      piece.spokenUntil = Math.min(piece.spokenUntil, performance.now() + ECHO_TAIL_MS);
    }
    this.playing = false;
    this.onSpeaking(false);
  }

  private play(buffer: AudioBuffer, started: () => void): Promise<void> {
    return new Promise((resolve) => {
      const source = audioContext().createBufferSource();
      source.buffer = buffer;
      source.connect(audioContext().destination);
      source.onended = () => resolve();
      this.stopCurrent = () => source.stop();
      source.start();
      started();
    });
  }

  private speakWithBrowser(text: string, started: () => void): Promise<void> {
    if (!("speechSynthesis" in window)) return Promise.resolve();
    return new Promise((resolve) => {
      const u = new SpeechSynthesisUtterance(text);
      const voice = pickVoice();
      if (voice) u.voice = voice;
      u.lang = LANG;
      u.rate = 0.95;
      u.onstart = started;
      u.onend = u.onerror = () => resolve();
      this.stopCurrent = () => speechSynthesis.cancel();
      speechSynthesis.speak(u);
    });
  }
}

/** Recognition results arrive late, so words count as an echo for this long after they were spoken. */
const ECHO_TAIL_MS = 1500;

async function fetchSpeech(text: string, signal: AbortSignal): Promise<AudioBuffer> {
  const res = await fetch("/api/speech", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }), signal });
  if (!res.ok) throw new Error("speech failed");
  return audioContext().decodeAudioData(await res.arrayBuffer());
}

/** Prefers a voice on this machine: it starts sooner and sends no text elsewhere. */
function pickVoice(): SpeechSynthesisVoice | null {
  const english = speechSynthesis.getVoices().filter((v) => v.lang.replace("_", "-").startsWith("en"));
  const local = english.filter((v) => v.localService);
  return local.find((v) => v.default) ?? local.find((v) => /samantha|ava|aria|jenny/i.test(v.name)) ?? local.find((v) => v.lang === LANG) ?? english[0] ?? null;
}

let context: AudioContext | null = null;
const audioContext = () => (context ??= new AudioContext());

/** Three short beeps, easier to notice over a noisy hob than a voice. */
export function chime() {
  const audio = audioContext();
  void audio.resume();
  for (let i = 0; i < 3; i++) {
    const at = audio.currentTime + i * 0.28;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.3, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.2);
    osc.connect(gain).connect(audio.destination);
    osc.start(at);
    osc.stop(at + 0.22);
  }
}
