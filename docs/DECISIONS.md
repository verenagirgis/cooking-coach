# Decisions

One entry per significant choice. "What would change it" matters most: it says which facts the choice rests on.

## D1. Voice: browser speech + Claude, not a speech-to-speech API

**Context.** The project has an Anthropic key. Claude takes text and images and returns text; Anthropic's API has no speech input or output. So speech must come from somewhere else.

**Options**

| | Latency | Cost | Accuracy | Browser support |
|---|---|---|---|---|
| A. Browser recognition and synthesis, Claude between | Medium: three stages in a row | Speech is free; only Claude tokens | Good in quiet; no tuning for kitchens beyond phrase hints | Recognition is not in every browser. Chrome is the target |
| B. Realtime speech-to-speech API (another vendor) | Lowest: one model, handles interruption | Highest: billed for audio both ways | Strong, hears tone; harder to log and test | Any browser with WebRTC |
| C. Hosted streaming recognition and voices, Claude between | Low to medium | Per minute and per character | Best for noise and custom words | Any browser with a microphone |

**Choice.** A.

**Why.** It needs one key and no second vendor, so anyone can clone and run it. It also gives text at the boundary, and text is what makes the rest testable: the same utterance strings drive the evals, the unit tests and the typed fallback.

**Tradeoffs.** Recognition quality and end-of-speech timing are out of our hands. Voices vary by machine. Chrome sends audio to Google unless on-device mode is on.

**What would change it.** Real kitchen use. If noise hurts recognition, move to C: only `src/web/voice.ts` changes. If natural interruption mattered more than testability, B.

## D2. The model proposes, code decides

**Context.** A language model can lose count of steps, and does arithmetic by plausibility.

**Options.** (1) Keep the session in the conversation. (2) Let the model write state as JSON. (3) Explicit state changed only by a reducer, reached through validated tools.

**Choice.** 3.

**Why.** Step position, time left and scaled amounts are facts. Code gets them right every time and can be unit tested. The model does what code cannot: map "ugh, I'm out of buttermilk" to an intent.

**Tradeoffs.** More code, and each new ability needs a tool.

**What would change it.** Nothing foreseeable for facts. For open conversation, the model already answers freely.

## D3. The server owns the session, in memory

**Context.** Both sides need state: the server for tools, the browser for display.

**Options.** (1) Browser owns it and sends it each turn. (2) Server owns it, in memory. (3) Server owns it, in Redis or a database.

**Choice.** 2.

**Why.** One writer means no merge conflicts. The conversation history also belongs on the server, where a client cannot rewrite it. Memory is enough for one cook and one process.

**Tradeoffs.** A restart loses the session, and two server processes would need sticky routing.

**What would change it.** Any real deployment. `SessionStore` is a small class, so Redis is a contained change.

## D4. A fast path for exact commands

**Context.** "Next" is the most common command and needs no intelligence, yet a model call adds most of the delay.

**Options.** (1) Everything through the model. (2) A keyword matcher for anything that contains "next". (3) A matcher that fires only when the whole utterance is a known command.

**Choice.** 3.

**Why.** "Next" should be instant and should work when the API is down. Keyword matching breaks on "what's next to the stove?" Whole-utterance matching gives up coverage for safety: anything unusual goes to the model.

**Tradeoffs.** Two routes to the same tools. The evals therefore report the model alone as well as the full system, so the router cannot hide a weak model.

**What would change it.** A model fast enough that the difference cannot be heard.

## D5. Tools that speak for themselves

**Context.** A normal tool loop makes two model calls: choose the tool, then describe the result. The second often only rephrases "Timer set for 9 minutes".

**Options.** (1) Always make the second call. (2) Never. (3) Let each tool say whether it can answer alone.

**Choice.** 3, called "direct" tools.

**Why.** It removes a full round trip from most turns, and the spoken number is the one code computed.

**Tradeoffs.** Replies are more uniform. In a mixed request ("next, and why do I rest the dough?") the model might plan to answer after the tool call and never get the chance. The prompt tells it to answer in the same response, and the evals include mixed requests.

**What would change it.** Evidence that cooks find the replies stiff.

## D6. Models: chosen by measurement

**Context.** The coach needs speed; the parser runs once and everything depends on it.

**Options.** Claude Haiku 5.5, Sonnet 5.6 and Opus 5.6, each at low effort for the coach.

**Choice.** See the results in the README. Both models are environment settings.

**Why.** Model choice is an empirical question once an eval exists.

**What would change it.** A new model, or a new eval result.

## D7. Timers are end times

**Context.** Timers must be right after a slow turn, a sleeping laptop or a refresh.

**Options.** (1) Count down in the browser. (2) Server push when time is up. (3) Store `endsAt`; everyone subtracts.

**Choice.** 3. The browser announces locally and corrects for the clock difference with the server.

**Why.** No drift, no push channel, and the reducer stays pure because `now` is passed in.

**Tradeoffs.** The tab must be open for the alarm to sound. Browsers slow timers in background tabs, so an alarm there can be about a second late, or more.

**What would change it.** A need for alarms with the tab closed: push notifications or a native app.

## D8. Recipe parsing: structured output, then checks in code

**Context.** Recipes arrive as messy text. Structured outputs guarantee shape, not truth.

**Options.** (1) Regular expressions or JSON-LD only. (2) Model with a schema. (3) Model with a schema, then code checks.

**Choice.** 3. When a page has schema.org JSON-LD, that text is the model's input, because it is cleaner than the page.

**Why.** JSON-LD holds plain strings such as "2 cups flour, sifted" and no link between steps and ingredients, so a model is needed either way. The checks cover what a schema cannot: each ingredient name must appear in the source, each marked amount must be an exact substring of its step, and each ingredient reference must exist.

**Tradeoffs.** Parsing takes several seconds. It happens once, before cooking.

**What would change it.** High volume: try a smaller model against the parsing eval.

## D9. Food safety answers are fixed text

**Context.** This is the one place where a fluent wrong answer can make someone ill.

**Options.** (1) Prompt the model to be careful. (2) Give it reference text to rephrase. (3) Speak vetted text word for word.

**Choice.** 3, with a prompt rule for topics the table lacks: give the cautious answer and advise discarding when in doubt.

**Why.** The model only classifies the question. It cannot soften "165 degrees".

**Tradeoffs.** Answers are general, and US (USDA) guidance.

**What would change it.** Use outside the US, or review by a food-safety professional.

## D10. Substitutions: a table first, a labelled guess second

**Context.** Substitutions are where a helpful model starts inventing.

**Choice.** A small table of standard swaps. On a miss the tool says so, and the model must tell the cook it is guessing.

**Why.** The cook can weigh "a standard swap" and "my best guess" differently, but only if told which one it is.

**Tradeoffs.** A table needs upkeep.

**What would change it.** Usage logs showing common misses.

## D11. Turns stream as NDJSON over POST

**Options.** (1) WebSocket. (2) Server-Sent Events. (3) Newline-delimited JSON in the POST response.

**Choice.** 3.

**Why.** Each turn is one request with one streamed answer. `EventSource` cannot POST. A WebSocket adds reconnects and message matching, and buys nothing until audio itself is streamed. Aborting the fetch cancels the turn.

**What would change it.** Option C in D1, which streams audio to the server.

## D12. A manual tool loop, not the SDK's tool runner or an agent framework

**Context.** The SDK's runner would execute tools and loop automatically.

**Choice.** A loop of our own, about 100 lines.

**Why.** Direct tools (D5) need to stop the loop after the first call. The loop also handles abort and per-turn timing. A hosted agent platform would add a network hop to every turn and gives nothing a cooking session needs.

**Tradeoffs.** We own stop reasons, round limits and errors, and test them with a fake client.

**What would change it.** Long, open-ended tasks.

## D13. TypeScript everywhere, one package

**Choice.** React and Vite in the browser, Express on the server, shared `src/core`. Node runs the TypeScript directly, so the server has no build step.

**Why.** The browser and the server use the same types and the same formatting code, so the screen and the voice cannot disagree about an amount.

**Tradeoffs.** Needs a recent Node (22.18 or later).

**What would change it.** A team split along the browser and server line.

## D14. Double-speak protection in two layers

**Context.** With an open microphone, the app hears itself.

**Options.** (1) Mute the microphone while speaking. (2) Rely on echo cancellation. (3) Echo cancellation plus a text filter.

**Choice.** 3.

**Why.** Muting is simple but makes interruption impossible, and "stop" while the app is talking is a core need. Echo cancellation may not cover system voices on every machine. The filter compares what was heard with what is being spoken and drops close matches.

**Tradeoffs.** A cook who repeats the app's exact words while it speaks may be ignored. A short exact command is let through.

**What would change it.** Field data on false triggers.
