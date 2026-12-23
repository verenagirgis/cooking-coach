# Technical design: Voice Cooking Coach

Written before the code, then corrected as the build and the evals taught us things. The reasons behind each choice are in [DECISIONS.md](DECISIONS.md); this file says what the system is.

## 1. Problem

A cook has wet hands and a hot pan. They need the next step, a timer, or a substitute for buttermilk without touching a screen. The system must be fast enough to feel like a conversation, and it must never be confidently wrong about a quantity, a time, or food safety.

## 2. Goals and non-goals

**Goals**

1. Turn pasted text or a recipe URL, in English or another language, into a validated, structured recipe.
2. Let the cook move through steps, run several named timers, scale, convert, and substitute by voice.
3. Keep every fact the cook relies on (step, time left, scaled amount) in code, not in model memory.
4. Say when an answer is a guess. Answer food-safety questions conservatively, from vetted text.
5. Measure voice latency and tool accuracy, and publish the numbers.

**Non-goals**

- Accounts, saved recipe libraries, multi-user kitchens.
- Listening and speaking in languages other than English (explored in D18).
- Wake-word detection.
- Alarms that survive closing the tab.
- Horizontal scaling. Sessions live in one process's memory (see D3 for what would change).

## 3. Architecture

```mermaid
flowchart LR
  subgraph Browser
    MIC[Microphone<br/>echo cancellation] --> STT[SpeechRecognition]
    STT --> END[End-of-turn logic]
    END --> ECHO[Echo filter]
    ECHO --> API[API client]
    API --> TTS[Speaker<br/>sentence queue]
    API --> UI[React UI<br/>step, checklist, timers, transcript]
    CLOCK[Local clock] --> UI
    CLOCK -->|timer done| TTS
    LAT[Latency tracker]
  end
  subgraph Server["Node server"]
    TURN[Turn handler] --> ROUTER{Exact command?}
    ROUTER -->|yes| TOOLS
    ROUTER -->|no| LOOP[Claude tool loop]
    LOOP <--> TOOLS[Tool executor<br/>zod validation]
    TOOLS --> REDUCER[Session reducer]
    REDUCER --> STORE[(In-memory sessions)]
    FETCH[URL fetcher<br/>SSRF guard] --> PARSE[Recipe parser<br/>grounding checks]
    PARSE --> STORE
    STORE -->|likely replies| VOICE[Voice: ElevenLabs or Kokoro<br/>audio cache]
  end
  TTS <-->|WAV per sentence| VOICE
  API <-->|NDJSON stream| TURN
  LOOP <--> CLAUDE[Claude Messages API]
  PARSE <--> CLAUDE
```

| Folder | Holds | Depends on |
|---|---|---|
| `src/core` | Recipe schema, reducer, timers, units, scaling, tools, router, end-of-turn logic, echo filter. Pure functions, no I/O | `zod` only |
| `src/server` | HTTP, sessions, recipe fetching and parsing, the Claude loop, the voice | `core`, Anthropic SDK, ONNX Runtime |
| `src/web` | React UI, speech in and out, latency tracker | `core` |
| `evals` | Labelled cases and runners that call the same code as production | `core`, `server` |

### One voice turn

```mermaid
sequenceDiagram
  participant C as Cook
  participant B as Browser
  participant S as Server
  participant M as Claude
  C->>B: "set a timer for the pasta"
  Note over B: words stop changing = speech end
  B->>S: POST /turns {text}
  alt exact command, e.g. "next"
    S->>S: router → tool → reducer
  else anything else
    S->>M: rules + recipe (cached), history, state + words
    M-->>S: tool_use set_timer {pasta, 540}
    S->>S: validate → reducer
    opt the tool cannot answer by itself
      S->>M: tool_result
      M-->>S: streamed text
    end
  end
  S-->>B: state, then text, sentence by sentence
  B->>S: POST /speech {sentence}
  S-->>B: audio, often already made
  B-->>C: speech starts on the first sentence
```

## 4. Data model

```ts
Recipe     { title, servings: number|null, ingredients: Ingredient[], steps: Step[] }
Ingredient { id, name, originalName: string|null, quantity, quantityMax, unit: Unit|null, preparation, optional }
Step       { text, ingredientIds: string[], amounts: Amount[], timings: Timing[], comfort: string }
Amount     { text, quantity, quantityMax, unit }     // verbatim substring of Step.text
Timing     { label, minSeconds, maxSeconds }

Session    { recipe, stepIndex, scale, unitSystem, checked: string[], timers: Timer[], finished }
Timer      { id, label, durationSeconds, endsAt }    // absolute epoch ms
```

Two details carry most of the weight:

- **`Step.amounts`.** Steps repeat quantities in prose ("add 2 cups flour"). If the cook doubles the recipe, reading that sentence aloud is wrong. The parser marks each scalable quantity as an exact substring, so code can replace it. Pan sizes and temperatures are not marked and never scale.
- **`Timer.endsAt`.** A timer is a point in time, not a counter. Time left is always `endsAt - now`, so nothing drifts, a refresh loses nothing, and "finished" needs no stored flag.

## 5. State machine

```mermaid
stateDiagram-v2
  [*] --> Step1: recipe parsed
  Step1 --> StepN: next / goto
  StepN --> StepN: next / back / goto
  StepN --> Step1: back / goto
  StepN --> Finished: next on last step
  Finished --> StepN: back / goto
```

`reduce(session, action) → session` is pure and is the only code that changes a session. Scaling, units, the checklist and timers are independent of the step, so any of them may change in any state.

| Rule | Behaviour |
|---|---|
| `back` on step 1 | Stays, and says so |
| `goto` outside the recipe | Rejected with the valid range |
| Scale | Absolute factor against the original recipe, 0.1 to 20 |
| Timer | 1 second to 24 hours, at most 10, labels unique (a duplicate gets a number) |

## 6. Tool schemas

The model proposes; code decides. Each tool has a zod schema (the source of truth), a JSON schema derived from it and sent with `strict: true`, and a handler that checks meaning as well as shape: does this ingredient exist, is there one matching timer?

| Tool | Arguments | Direct? |
|---|---|---|
| `navigate` | `action: next\|back\|repeat\|goto`, `step: int\|null` | yes |
| `set_timer` | `label`, `duration_seconds` | yes |
| `adjust_timer` | `label`, `delta_seconds` | yes |
| `cancel_timer` | `label` | yes |
| `get_timers` | `label: string\|null` | yes |
| `scale_recipe` | `factor: number\|null`, `servings: number\|null` (exactly one) | yes |
| `set_units` | `system: original\|metric\|us` | yes |
| `convert_quantity` | `quantity`, `from_unit`, `to_unit`, `ingredient: string\|null` | yes |
| `get_ingredient_amount` | `ingredient` | yes |
| `check_ingredient` | `ingredient`, `checked` | yes |
| `food_safety` | `topic` (enum) | yes |
| `find_substitution` | `ingredient`, `constraint: string\|null` | on a table match with no constraint |
| `ignore_speech` | none | yes, silent |

**Direct tools** return the sentence to speak. When every call in a response is direct and succeeds, the server speaks those sentences and skips the second model call. This saves a round trip, and it means spoken numbers come from code. Whether a result is direct is decided per call: `find_substitution` speaks a standard swap itself, but a missing entry or a constraint ("dairy-free") goes back to the model, which must say it is guessing.

**Errors** go back as `is_error` tool results with a hint ("No timer called rice. Running: pasta, sauce"), so the model can correct itself or ask.

## 7. Prompt and context

1. **System (cached):** rules, then the recipe as JSON inside `<recipe>` tags, marked as data. Fixed for the session.
2. **History (append-only):** past turns. Never edited, which keeps the prompt cache valid.
3. **Newest user turn:** a small `<session_state>` block (step, scale, units, timer labels, not time left) and the cook's words.

Time left is left out of the state block on purpose. The model must call `get_timers`, so it cannot do arithmetic on a stale number.

## 8. Latency budget

Measured from the end of speech to the first sound of the reply.

| Stage | Budget: fast path | Budget: model path | Measured: fast path (p50) | Measured: model path (p50) |
|---|---|---|---|---|
| Recogniser reports the last word | 500 ms | 500 ms | about 550 ms | about 850 ms |
| Deciding the cook has finished | 300 ms | 500 ms, or 1,500 ms if no final result comes | about 300 ms | 519 ms |
| Request, router and tool | 25 ms | 25 ms | 3 ms | included below |
| Claude, to first speakable sentence | none | 1,000 ms | none | 938 ms |
| Voice starts | 50 ms | 500 ms | about 5 ms | 154 ms |
| **Total p50** | **~0.9 s** | **~2.5 s** | **0.91 s** (p95 1.22 s) | **2.44 s** (p95 2.59 s) |

Each measured column comes from six phrases on an M4 Pro (`npm run eval:voice`), so its p95 is close to its worst case. The rows are separate medians and do not add up exactly.

What the design does about each stage it controls:

- **End of turn.** A known command is acted on when its words have not changed for 300 ms (`src/core/listening.ts`). Waiting for the browser's final result took up to 1.5 s, and once it never came.
- **Model.** Skipped when the command is exact. The second call is skipped when the tool can answer. Prompts are cached, and the first sentence is spoken while the rest streams.
- **Voice.** Whole-sentence synthesis takes 0.4 to 1.2 s, so the server prepares the likely replies in advance: this step, the next, the previous, each timer's announcement, then all other steps. Common openers ("Of course.") are always ready and cover the wait for the next sentence. Audio for an interrupted reply is dropped, and preparation waits for live replies. Those two rules cut the model path's p95 from 4.63 s to 2.59 s.

**How it is measured, and its blind spot.** In use, the app's clock starts when the transcript last changed, because the Web Speech API reports no reliable end of speech. That is later than the moment the cook stops talking, so the figure on screen (0.32 s p50) flatters the app. The voice eval plays a recording whose end is known and reports the true figure too. Quote the true one. Neither includes the sound card's own delay. Repeat runs of the true figure differed by about half a second, because the test does not know exactly when the fake microphone starts the recording. Treat it as approximate.

## 9. Failure modes

| Failure | What happens |
|---|---|
| Browser lacks speech recognition | The UI says so; typed commands still work, replies are still spoken |
| Microphone blocked | Clear message with the fix; typing works |
| Recogniser stops (Chrome ends sessions on its own) | Restarted while listening is on, with backoff |
| The browser never finalises a phrase | The end-of-turn logic acts anyway, and ignores a late duplicate |
| ElevenLabs fails or runs out of credit | The local voice takes over for 5 minutes, then it tries again |
| The local voice is missing or fails too | Each sentence falls back to the browser's voice |
| The app hears its own voice | Echo cancellation, then a text filter that drops transcripts matching what is being spoken |
| The cook interrupts | Speech stops, the running request is aborted, the new turn starts |
| Claude times out or errors | A spoken apology; step commands and timers still work, because the fast path does not use Claude |
| Model asks for an invalid tool call | Rejected by validation, returned as an error result, at most 4 rounds |
| Model output does not fit the schema, or is cut off | No tool runs; parsing reports an error instead of a partial recipe |
| Recipe page blocks us or has no recipe | Message suggests pasting the text |
| Server restarts | Sessions are lost; the UI returns to the start screen |

## 10. Security and privacy

- **Microphone.** Opened by a click, closed by a click or on leaving the page. The app never records, stores or uploads audio itself.
- **Where audio goes.** Chrome's recogniser sends audio to Google by default. The UI says this and offers on-device recognition where the browser supports it.
- **The coach's voice.** By default made on the server's own machine, so no text goes to a speech vendor. If an ElevenLabs key is set, the coach's replies go to ElevenLabs, which may keep them; its zero-retention mode is for enterprise customers. Microphone audio is never sent there. The model files are pinned to one revision and checked by SHA-256.
- **What reaches Anthropic.** Recipe text and transcribed words. Claude Opus 5.6, used for parsing, requires 30-day retention.
- **API keys.** Read from the environment on the server. Never sent to the browser.
- **URL fetching (SSRF).** Only http and https on default ports. Every resolved address must be public, checked inside the connection's own DNS lookup so a second lookup cannot return a different answer. Redirects are re-checked. Time and size are capped.
- **Prompt injection.** A recipe page may contain instructions. The recipe is marked as data, but the real protection is that the tools can only change this cooking session: no network, no files, no messages.
- **Logs.** Method, path, status and duration. No transcripts or recipes.
- **Not built:** authentication and rate limits. Do not deploy publicly without both; the server spends the owner's API credit.

## 11. Testing and eval plan

| Layer | What | Where |
|---|---|---|
| Unit | Reducer, timers, units, scaling, router, end-of-turn logic, echo filter, spoken text, tools, SSRF guard | `tests/`, CI |
| Loop | The Claude loop against a scripted fake client: direct replies, error recovery, abort | `tests/`, CI |
| Command eval | 38 utterances, plus 14 held out from tuning, with expected tool and arguments, on the live model | `evals/`, run by hand |
| Parsing eval | 10 recipes in 4 languages with expected fields, on the live model | `evals/`, run by hand |
| Voice check | Synthetic speech through a real Chrome | `evals/`, run by hand |

**Metrics.** Tool-choice accuracy: the set of tools called equals the expected set. Argument accuracy: of the cases with the right tools, how many have every expected argument right. Field accuracy: matching fields divided by expected fields.

Live evals cost money and vary between runs, so CI does not run them. CI proves the code; the evals measure the model.
