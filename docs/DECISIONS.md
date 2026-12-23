# Decisions

One entry per significant choice. "What would change it" matters most: it says which facts the choice rests on.

## D1. Voice: browser speech + Claude, not a speech-to-speech API

**Context.** The project has an Anthropic key. Claude takes text and images and returns text; Anthropic's API has no speech input or output. So speech must come from somewhere else.

**Options**

| | Latency | Cost | Accuracy | Browser support |
|---|---|---|---|---|
| A. Browser recognition and synthesis, Claude between | Medium: three stages in a row | Speech is free; only Claude tokens | Good in quiet; little control over noise or cooking words | Recognition is not in every browser. Chrome is the target |
| B. Realtime speech-to-speech API (another vendor) | Lowest: one model, handles interruption | Highest: billed for audio both ways | Strong, hears tone; harder to log and test | Any browser with WebRTC |
| C. Hosted streaming recognition and voices, Claude between | Low to medium | Per minute and per character | Best for noise and custom words | Any browser with a microphone |

**Choice.** A for recognition. Speaking began the same way and later moved to a local model (D15).

**Why.** It needs one key and no second vendor, so anyone can clone and run it. It also gives text at the boundary, and text is what makes the rest testable: the same utterance strings drive the evals, the unit tests and the typed fallback.

**Tradeoffs.** Recognition quality is out of our hands, and end-of-speech timing partly so (D16). Chrome sends audio to Google unless on-device mode is on.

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

**Choice.** Sonnet 5.6 for the coach, Opus 5.6 for parsing. Both are environment settings.

**Why.** The rule was: the cheapest model whose tool-choice accuracy is within a point or two of the best. The first guess was Haiku, and the eval proved it wrong. After prompt fixes Haiku scored 97.4% on the cases that prompted them, which looked close enough. On 14 new phrases it scored 76.2%, against 100% for Sonnet. Without the held-out set we would have shipped the wrong model. Sonnet was also no slower. It costs about $0.0013 per request, so roughly 7 cents for a 50-request meal. The parser runs once and its errors last the whole meal, so it gets the strongest model tested: 250 of 251 fields.

Turning Haiku's thinking off made it faster (0.61 s) but it sometimes spoke its reasoning aloud, which rules it out for voice.

**Tradeoffs.** Two models mean two sets of behaviour to test. Opus 5.6 requires 30-day data retention.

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

## D15. The coach's voice: a small open model on the server

**Context.** The first version used the browser's built-in voice. On first hearing, the feedback was that it should be soothing and natural. Built-in voices depend on what each machine has installed, and this one only had the robotic set.

**Options**

| | Sound | Delay | Cost | Privacy |
|---|---|---|---|---|
| 1. Browser voice, slowed down | Robotic | Lowest | Free | Local |
| 2. Hosted voice API | Best | Network round trip | Per character, second key | Text goes to another vendor |
| 3. Kokoro (82M parameters) on the server | Natural | 0.4 to 1.2 s per sentence, hidden by preparing ahead | Free, 93 MB download | Local |

**Choice.** 3, with 1 as the fallback. The voice is "Heart" at 0.85 speed, with the frequencies above about 2.5 kHz turned down so it sounds softer. The wording changed too: a calm voice reading "Timer set." still sounds like a machine.

**Why.** It keeps the one-key setup from D1. The delay is the real cost, and cooking is predictable: after step 2 comes step 3. Preparing likely replies made the voice start in about 4 ms on the fast path.

**What we learned.** The convenient wrapper (`kokoro-js`) pins an old inference engine that took longer to make a sentence than to say it, and brought in packages with known vulnerabilities. Calling the model directly on a current ONNX Runtime was about three times faster and cleared the audit, for about 140 lines of code.

**Tradeoffs.** A separate install step, CPU use on the server, and an uncached sentence still waits. Pronunciation comes from the `phonemizer` package, which bundles espeak-ng. espeak-ng is GPL-3.0, so check the licence before shipping this in a closed-source product.

**What would change it.** Many cooks per server (synthesis would need a GPU or a hosted API), or a licence review that rules out espeak-ng.

## D16. We decide when the cook has finished, not the browser

**Context.** The first version waited for the recogniser's "final" result. The voice eval showed the first phrase being missed in every run. The log showed Chrome had heard "next step" correctly and never sent the final result. Final results that did come were up to 1.5 s late.

**Options.** (1) Wait for final. (2) Act when any text is quiet for a short time. (3) Short wait for exact commands, long wait for everything else.

**Choice.** 3: 300 ms for a known command, 1,500 ms otherwise, or the final result if it comes first.

**Why.** A known command is complete by definition, so waiting adds nothing. An open question may only be a pause: "I don't have... buttermilk." Phrases that are commands but often begin questions, such as "how long", get the long wait.

**Tradeoffs.** "Next... actually, wait" will advance. That is cheap to undo by saying "go back". A late final result must not run the command twice, which needs careful code and has its own tests.

**What would change it.** A recogniser with proper end-of-turn detection.

## D17. Recipes in other languages are translated once, while parsing

**Context.** Many good recipes are not in English.

**Options.** (1) Keep the recipe in its language and let the coach translate each reply. (2) Translate as a separate step, then parse. (3) Translate inside the parsing call.

**Choice.** 3.

**Why.** Everything after parsing (scaling, timers, search, the voice) then works unchanged, and there is one call to check instead of two.

**The hard part is trust.** Our check for invented ingredients looks each name up in the source, and a translated name is never there. So the model must also return the original name, and code checks that it appears word for word. The screen shows it too, which helps when reading a packet.

**Measures are a trap.** A Japanese cup is 200 ml, not 237. A French "noix de beurre" has no exact size, so it stays "a knob" and not an invented number. Both are eval cases.

**Tradeoffs.** Only Spanish, French and Japanese are tested. A fluent mistranslation would pass the checks.

**What would change it.** Coaching in other languages (D18), which would need the recipe in the cook's language.

## D18. Speaking other languages: explored, not built

**What we tested.** Eight Spanish and French commands, typed. Claude understood all eight and chose the right tool each time. So understanding is not the obstacle.

**What stands in the way**

1. **Our own sentences.** Most replies are written by code, in English (D5). Each language needs its own set, reviewed by a speaker, food-safety text above all.
2. **The voice.** Kokoro has voices for several languages, but the pronunciation package we use contains only English.
3. **Exact commands.** "Siguiente" is not on the fast path, so it takes the slower route through Claude.

**Options for the voice**

| | Sound | Cost | Work |
|---|---|---|---|
| Voices built into the computer or browser | Clear, less warm | Free | Small |
| Kokoro with a full pronunciation engine | Close to the English voice; quality varies by language | Free | Medium: a larger dependency under GPL-3.0 |
| Hosted voice service | Best | Per character, second key | Medium, and text goes to another vendor |

**Recommendation.** One language first, with built-in voices, to find out whether people use it. Upgrade the voice after that.

## D19. Warmth goes around the facts, never inside them

**Context.** The coach should feel like cooking with your mum. The first replies were correct and cold: "Step 2 of 6. Warm 1 tablespoon of olive oil."

**Options.** (1) Let Claude phrase every reply. (2) Wrap each fact in warm sentences from code. (3) As 2, plus one comforting line per step, written by Claude while it reads the recipe.

**Choice.** 3.

**Why.** Option 1 sounds most natural but adds a model call to "next" and lets the model restate amounts. Writing the comforting line in advance keeps "next" instant, and the line still fits the dish: "Keep an eye on it, because garlic turns quickly."

**Guardrail.** Those lines are the model's own words, so code drops any that contain a number, a time, or words about doneness and safety. While testing, one said the beef would "lose its pinkness", which a cook could take as a sign that it is done. That is now blocked, and is a unit test. We also removed our own line, "I'll keep an eye on it, so you don't have to". The coach cannot see the pan.

**Rhythm matters as much as words.** We used to cut long sentences at commas so the voice could start sooner. It sounded like someone reading a list. Sentences are now voiced whole, and short warm openers cover the wait.

**Tradeoffs.** Replies are longer, so a cook in a hurry hears more words. "Repeat that" leaves the comforting line out, and the cook can interrupt at any time. The filter is a word list, so it will miss some things and drop some harmless lines.

**What would change it.** Cooks saying it talks too much.

## D20. A hosted voice is an option, with the local one as backup

**Context.** After D15 and D19 the words were warm, but the local voice still did not sound human enough. An 82-million-parameter model has a ceiling.

**Options.** (1) Stay local. (2) A larger open model, such as Chatterbox: free, but a much bigger download, and untested for live speed on a laptop. (3) A hosted voice: ElevenLabs, Cartesia or similar.

**Choice.** 3, using ElevenLabs, switched on only when a key is set. The model is `eleven_v4_turbo`, which they describe as their most expressive real-time one.

**Why.** Expressiveness was the complaint, and reviews put ElevenLabs near the top for it. Keeping it optional means anyone can still run the project with one key.

**What changed because it is paid.** The local voice prepares every step in advance because that is free. This one prepares only the next reply or two. Audio is cached, so repeating a step costs nothing.

**What changed because it is remote.** It can fail. One failure switches to the local voice for five minutes, because a voice that changes with every sentence is worse than a plain one.

**Tradeoffs.** A second vendor, a cost per meal, and the coach's replies leave the computer. This gives up part of what D1 and D15 were for, which is why it is not the default.

**What would change it.** An open model that sounds as good and keeps up on a laptop.
