/** Speech in and out, using the browser's Web Speech API. The only file that knows about audio. */
import { isStopCommand } from "../core/router.ts";
import { isEcho } from "../core/speech.ts";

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
  onUtterance(text: string, speechEndedAt: number | null): void;
  onInterim(text: string): void;
  onState(state: ListenState): void;
  onProblem(message: string): void;
}

const PROBLEMS: Record<string, string> = {
  "not-allowed": "The microphone is blocked. Allow it in the browser's site settings, then turn listening on again.",
  "service-not-allowed": "Speech recognition isn't allowed here. Turn off on-device recognition, or type instead.",
  "audio-capture": "No microphone was found.",
  "language-not-supported": "On-device recognition isn't ready for English. Turn it off and try again.",
};

export class Listener {
  private recognition: Recognition | null = null;
  private stream: MediaStream | null = null;
  private wanted = false;
  private failures = 0;
  private lastInterim = { text: "", at: null as number | null };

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
    this.events.onState("starting");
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
    if (!this.wanted) return this.stop(); // turned off while the permission prompt was open
    this.listen(onDevice);
  }

  stop() {
    this.wanted = false;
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

  private listen(onDevice: boolean) {
    const r = new SpeechRecognition!();
    this.recognition = r;
    r.lang = LANG;
    r.continuous = true;
    r.interimResults = true;
    if (onDevice) r.processLocally = true;
    let fatal: string | null = null;

    r.onstart = () => this.events.onState("on");
    r.onresult = (e) => {
      this.failures = 0;
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const result = e.results[i]!;
        this.handle(result[0].transcript.trim(), result.isFinal);
      }
    };
    r.onerror = (e) => {
      if (e.error in PROBLEMS) fatal = e.error;
      // "no-speech" and "aborted" are normal in a quiet kitchen.
      else if (e.error !== "no-speech" && e.error !== "aborted") this.failures++;
    };
    r.onend = () => {
      if (this.recognition !== r || !this.wanted) return;
      if (fatal || this.failures > 5) return this.fail(fatal ?? "network");
      // Browsers end a session after a while, even a continuous one.
      setTimeout(() => { if (this.wanted && this.recognition === r) this.listen(onDevice); }, this.failures ? 500 * 2 ** this.failures : 50);
    };
    try {
      r.start(this.stream!.getAudioTracks()[0]);
    } catch {
      this.fail("");
    }
  }

  private handle(text: string, isFinal: boolean) {
    if (!text) return;
    if (!isFinal) {
      if (text !== this.lastInterim.text) this.lastInterim = { text, at: performance.now() };
      if (isStopCommand(text)) this.speaker.cancel(); // act on "stop" without waiting for the final result
      else if (!isEcho(text, this.speaker.recentText())) this.events.onInterim(text);
      return;
    }
    const endedAt = this.lastInterim.at;
    this.lastInterim = { text: "", at: null };
    this.events.onInterim("");
    if (!isEcho(text, this.speaker.recentText())) this.events.onUtterance(text, endedAt);
  }
}

/** Queues sentences for speech, and remembers them so the listener can recognise its own echo. */
export class Speaker {
  private recent: { text: string; until: number }[] = [];
  private pending = new Set<SpeechSynthesisUtterance>();
  private onSpeaking: (speaking: boolean) => void;

  constructor(onSpeaking: (speaking: boolean) => void) {
    this.onSpeaking = onSpeaking;
  }

  /** Browsers only allow speech after a tap, so this runs inside the first one. */
  unlock() {
    if (!("speechSynthesis" in window)) return;
    speechSynthesis.getVoices();
    speechSynthesis.speak(new SpeechSynthesisUtterance(""));
  }

  say(text: string, onStart?: () => void) {
    if (!("speechSynthesis" in window) || !text) return;
    // Short pieces, because Chrome can cut off a long utterance.
    const pieces = text.match(/.+?(?:[.!?](?=\s|$)|$)/gs)?.map((s) => s.trim()).filter(Boolean) ?? [text];
    pieces.forEach((piece, i) => {
      const u = new SpeechSynthesisUtterance(piece);
      const voice = pickVoice();
      if (voice) u.voice = voice;
      u.lang = LANG;
      const entry = { text: piece, until: Infinity };
      this.recent.push(entry);
      const finish = () => {
        entry.until = performance.now() + 1500; // recognition results arrive late
        this.pending.delete(u);
        if (!this.pending.size) this.onSpeaking(false);
      };
      u.onstart = () => {
        this.onSpeaking(true);
        if (i === 0) onStart?.();
      };
      u.onend = finish;
      u.onerror = finish;
      this.pending.add(u); // also stops the browser from collecting the utterance before it ends
      speechSynthesis.speak(u);
    });
  }

  cancel() {
    if ("speechSynthesis" in window) speechSynthesis.cancel();
    const now = performance.now();
    for (const r of this.recent) r.until = Math.min(r.until, now + 1500);
    this.pending.clear();
    this.onSpeaking(false);
  }

  recentText(): string {
    const now = performance.now();
    this.recent = this.recent.filter((r) => r.until > now);
    return this.recent.map((r) => r.text).join(" ");
  }
}

/** Prefers a voice on this machine: it starts sooner and sends no text elsewhere. */
function pickVoice(): SpeechSynthesisVoice | null {
  const english = speechSynthesis.getVoices().filter((v) => v.lang.replace("_", "-").startsWith("en"));
  const local = english.filter((v) => v.localService);
  return local.find((v) => v.default) ?? local.find((v) => /samantha|ava|aria|jenny/i.test(v.name)) ?? local.find((v) => v.lang === LANG) ?? english[0] ?? null;
}

let audio: AudioContext | null = null;
/** Three short beeps, easier to notice over a noisy hob than a voice. */
export function chime() {
  audio ??= new AudioContext();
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
