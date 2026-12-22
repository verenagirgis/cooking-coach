import { useEffect, useRef, useState, type FormEvent } from "react";
import { ingredientAmount, renderStep } from "../core/recipe.ts";
import { isDone, secondsLeft, type Session } from "../core/session.ts";
import { percentile } from "../core/stats.ts";
import type { Loaded } from "./api.ts";
import { useCoach, type LatencySample } from "./useCoach.ts";
import { canListen, canListenOnDevice } from "./voice.ts";

const clock = (s: number) => {
  const [h, m, sec] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60];
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return `${h ? `${h}:` : ""}${mm}:${String(sec).padStart(2, "0")}`;
};

interface Props { id: string; initial: Loaded; warnings: string[]; onLeave(message?: string): void }

export function Cooking({ id, initial, warnings, onLeave }: Props) {
  const coach = useCoach(id, initial);
  const { session, now, tap } = coach;
  const [shownWarnings, setShownWarnings] = useState(warnings);

  useEffect(() => {
    if (coach.ended) onLeave("That cooking session has ended. Add the recipe again to restart it.");
  }, [coach.ended]);

  return (
    <div className="cooking">
      <header>
        <h1>{session.recipe.title}</h1>
        <p className="setup">
          {session.scale !== 1 && <span>{Number(session.scale.toFixed(2))}× the recipe</span>}
          {session.unitSystem !== "original" && <span>{session.unitSystem === "metric" ? "Metric" : "US units"}</span>}
        </p>
        <button className="quiet" onClick={() => onLeave()}>Change recipe</button>
      </header>

      {shownWarnings.length > 0 && (
        <aside className="notice" role="alert">
          <p>Check these against the original recipe:</p>
          <ul>{shownWarnings.map((text) => <li key={text}>{text}</li>)}</ul>
          <button className="quiet" onClick={() => setShownWarnings([])}>Got it</button>
        </aside>
      )}

      <StepPanel session={session} onNext={() => tap({ type: "next" })} onBack={() => tap({ type: "back" })} />

      <div className="side">
        <Timers session={session} now={now} onRemove={(timer) => tap({ type: "timer/cancel", id: timer })} />
        <Ingredients session={session} onCheck={(ingredientId, checked) => tap({ type: "check", ingredientId, checked })} />
      </div>

      <div className="talk">
        <Transcript lines={coach.lines} />
        <Latency samples={coach.samples} />
      </div>

      <VoiceBar coach={coach} />
    </div>
  );
}

function StepPanel({ session, onNext, onBack }: { session: Session; onNext(): void; onBack(): void }) {
  const { recipe, stepIndex, finished } = session;
  const step = recipe.steps[stepIndex]!;
  const needed = finished ? [] : recipe.ingredients.filter((i) => step.ingredientIds.includes(i.id));
  return (
    <section className="step" aria-label="Current step">
      <ol className="progress" aria-hidden="true">
        {recipe.steps.map((_, i) => <li key={i} className={finished || i < stepIndex ? "past" : i === stepIndex ? "current" : ""} />)}
      </ol>
      <p className="count">{finished ? "All steps done" : `Step ${stepIndex + 1} of ${recipe.steps.length}`}</p>
      <p className="instruction" aria-live="polite">{finished ? "Enjoy your meal." : renderStep(recipe, stepIndex, session)}</p>
      {needed.length > 0 && <p className="needed">Uses {needed.map((i) => i.name).join(", ")}</p>}
      <div className="row">
        <button onClick={onBack} disabled={stepIndex === 0 && !finished}>Back</button>
        <button className="primary" onClick={onNext} disabled={finished}>Next step</button>
      </div>
    </section>
  );
}

function Timers({ session, now, onRemove }: { session: Session; now: number; onRemove(id: string): void }) {
  if (!session.timers.length) return null;
  const timers = [...session.timers].sort((a, b) => a.endsAt - b.endsAt);
  return (
    <section aria-label="Timers" className="timers">
      <ul>
        {timers.map((t) => {
          const done = isDone(t, now);
          const left = secondsLeft(t, now);
          return (
            <li key={t.id} className={done ? "done" : ""}>
              <span className="label">{t.label}</span>
              <span className="time">{done ? "Done" : clock(left)}</span>
              <button className="quiet" onClick={() => onRemove(t.id)} aria-label={`${done ? "Dismiss" : "Cancel"} the ${t.label} timer`}>{done ? "Dismiss" : "Cancel"}</button>
              <span className="track" aria-hidden="true"><span style={{ width: `${Math.min(100, (left / t.durationSeconds) * 100)}%` }} /></span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Ingredients({ session, onCheck }: { session: Session; onCheck(id: string, checked: boolean): void }) {
  const { recipe, checked } = session;
  return (
    <section aria-labelledby="ingredients">
      <h2 id="ingredients">Ingredients</h2>
      <ul className="ingredients">
        {recipe.ingredients.map((i) => {
          const amount = ingredientAmount(i, session);
          return (
            <li key={i.id}>
              <label>
                <input type="checkbox" checked={checked.includes(i.id)} onChange={(e) => onCheck(i.id, e.target.checked)} />
                <span className="amount">{amount}</span>
                <span>{i.name}{i.preparation && <small>, {i.preparation}</small>}{i.optional && <small> (optional)</small>}{i.originalName && <small className="original">{i.originalName}</small>}</span>
              </label>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Transcript({ lines }: { lines: ReturnType<typeof useCoach>["lines"] }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { if (end.current) end.current.scrollTop = end.current.scrollHeight; }, [lines]);
  return (
    <section aria-labelledby="transcript">
      <h2 id="transcript">Conversation</h2>
      <div className="transcript" ref={end} role="log">
        {lines.length === 0 && <p className="hint">Try “next”, “set a timer for the pasta”, “I don’t have buttermilk” or “double the recipe”.</p>}
        {lines.map((l) => (
          <p key={l.id} className={l.who}><span className="who">{l.who === "cook" ? "You" : "Coach"}</span> {l.text}{l.note && <small> ({l.note})</small>}</p>
        ))}
      </div>
    </section>
  );
}

function Latency({ samples }: { samples: LatencySample[] }) {
  if (!samples.length) return null;
  const ms = (n: number | null) => (n === null ? "–" : `${(n / 1000).toFixed(2)} s`);
  const row = (name: string, set: LatencySample[]) => set.length > 0 && (
    <tr key={name}><th scope="row">{name}</th><td>{set.length}</td><td>{ms(percentile(set.map((s) => s.total), 50))}</td><td>{ms(percentile(set.map((s) => s.total), 95))}</td></tr>
  );
  return (
    <details className="latency" data-samples={JSON.stringify(samples)}>
      <summary>Reply speed</summary>
      <table>
        <thead><tr><th scope="col">Route</th><th scope="col">Turns</th><th scope="col">p50</th><th scope="col">p95</th></tr></thead>
        <tbody>
          {row("Exact commands", samples.filter((s) => s.path === "fast"))}
          {row("Claude", samples.filter((s) => s.path === "model"))}
        </tbody>
      </table>
      <p className="hint">From the end of your speech to the first word of the reply.</p>
    </details>
  );
}

function VoiceBar({ coach }: { coach: ReturnType<typeof useCoach> }) {
  const { listenState, speaking, thinking, interim, problem, listener, speaker, say } = coach;
  const [typed, setTyped] = useState("");
  const [local, setLocal] = useState({ possible: false, on: false });
  useEffect(() => { void canListenOnDevice().then((possible) => setLocal((l) => ({ ...l, possible }))); }, []);

  const on = listenState !== "off";
  const toggle = () => {
    if (on) return listener.stop();
    coach.setProblem(null);
    speaker.unlock();
    void listener.start(local.on);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!typed.trim()) return;
    speaker.unlock();
    void say(typed.trim());
    setTyped("");
  };
  const status = interim || (thinking ? "Thinking…" : speaking ? "Speaking. Say “stop” to interrupt." : listenState === "starting" ? "Starting the microphone…" : on ? "Listening" : canListen ? "The microphone is off" : "This browser can't listen. Use Chrome, or type below.");

  return (
    <footer className="voice">
      {problem && <p className="problem" role="alert">{problem}</p>}
      <button className={`mic ${on ? "on" : ""}`} onClick={toggle} disabled={!canListen} aria-pressed={on}>{on ? "Stop listening" : "Start listening"}</button>
      <p className={`status ${interim ? "live" : ""}`} aria-live="off">{status}</p>
      <form onSubmit={submit}>
        <label htmlFor="typed" className="hidden">Type a request</label>
        <input id="typed" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Or type a request" maxLength={500} autoComplete="off" />
        <button disabled={!typed.trim()}>Send</button>
      </form>
      {canListen && !on && (
        <p className="privacy">
          {local.possible ? (
            <label><input type="checkbox" checked={local.on} disabled={on} onChange={(e) => setLocal({ ...local, on: e.target.checked })} /> Recognise speech on this device</label>
          ) : null}
          <span>{local.on ? "Audio stays on this device." : "Your browser may send audio to its maker. This app never stores it."}</span>
        </p>
      )}
    </footer>
  );
}
