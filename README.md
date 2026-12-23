# Voice Cooking Coach

[![CI](https://github.com/verenagirgis/cooking-coach/actions/workflows/ci.yml/badge.svg)](https://github.com/verenagirgis/cooking-coach/actions/workflows/ci.yml)

A hands-free cooking coach. Paste a recipe or a link, then cook by voice: "next", "set a timer for the pasta", "I don't have buttermilk", "double the recipe". It talks you through the recipe like a mum in the kitchen: patient, reassuring, and honest when something is a guess.

![The cooking screen: the current step in large type, an ingredient checklist and voice controls](docs/screenshot.png)

> **Demo video:** to be added.

## What makes it interesting

- **The model proposes, code decides.** Claude turns speech into one of 13 validated tool calls. The step, timers and amounts live in a pure reducer, so the coach cannot lose its place or get the arithmetic wrong.
- **Fast where it counts.** Exact commands skip the model, and the next step's audio is made before you ask for it. Median time from the end of speech to the start of the reply: 0.91 s for those, 2.4 s when Claude answers.
- **Careful where it matters.** Food-safety answers are fixed text based on USDA guidance. Swaps that aren't in the recipe are labelled as such.
- **Reads recipes in other languages.** A Spanish, French or Japanese recipe becomes an English one, with each ingredient's original name kept so you can match it to the packet.
- **Measured honestly.** The voice test plays recordings through real Chrome and reports the delay a cook would feel, not only the kinder number the app can see.

## Setup

You need Node 22.18 or later, Chrome, and an [Anthropic API key](https://platform.claude.com/).

```bash
git clone https://github.com/verenagirgis/cooking-coach.git
cd cooking-coach
npm install
npm run voice:install     # optional: the natural voice, a 93 MB download
cp .env.example .env      # then put your key in ANTHROPIC_API_KEY
npm run dev
```

Open http://localhost:5173. Without a key, the sample recipe and exact commands such as "next" and "go back" still work.

### A more human voice (optional)

The free voice runs on your computer. For a more expressive one, create an [ElevenLabs](https://elevenlabs.io) account, put its key in `.env` as `ELEVENLABS_API_KEY`, and run `npm run voice:audition` to record a few voices. Put the id of the one you like in `ELEVENLABS_VOICE_ID` and restart.

It is charged by the character ($0.04 per 1,000 with the default model, in December 2026), and the coach's replies are sent to ElevenLabs. Your microphone audio is not. If it fails, the free voice takes over.

Recipe parsing uses Claude Opus 5.6, which requires 30-day data retention on your Anthropic account. Set `PARSER_MODEL` or `COACH_MODEL` in `.env` to use other models.

## Tests and evals

```bash
npm test                  # unit tests, no key needed
npm run eval:commands     # 38 spoken commands against the live model
npm run eval:commands -- --set held-out   # 14 more, not used for tuning
npm run eval:parsing      # 10 recipes against the live model
npm run eval:voice        # real Chrome with recorded speech (macOS)
npm run eval:voice -- --set model
```

The command and parsing evals and the `model` voice set call the API and cost money. Results are saved to `evals/results/`.

## Results

| Check | Result |
|---|---|
| Unit tests | 199 of 199 pass |
| Voice, exact commands: understood and carried out | 6 of 6 |
| Voice, exact commands: end of speech to start of reply | p50 0.91 s, p95 1.22 s |
| Voice, requests Claude answers: understood and carried out | 6 of 6 |
| Voice, requests Claude answers: end of speech to start of reply | p50 2.44 s, p95 2.59 s |
| Tool-choice accuracy: 38 commands, 3 runs each | 100% |
| Tool-choice accuracy: 14 held-out commands, 3 runs each | 100% |
| Argument accuracy, when the tool was right | 100% on both sets |
| Recipe field accuracy: 10 recipes, 4 languages | 250 of 251 fields (99.6%) |

The accuracy figures are for the default models: Claude Sonnet 5.6 for coaching and Claude Opus 5.6 for parsing. **Read the first 100% with care.** The prompt was improved after seeing failures on those 38 commands. The held-out set was written afterwards and never used for tuning, so it is the fairer test, though small.

### Choosing the coach model

| Model | 38 commands, first prompt | 38 commands, final prompt | Held-out | Time to first sentence (p50) | Cost per request |
|---|---|---|---|---|---|
| Claude Haiku 5.5 | 93.0% | 97.4% | 76.2% | 0.91 s | $0.00013 |
| **Claude Sonnet 5.6** | **99.1%** | **100%** | **100%** | **0.89 s** | **$0.0013** |
| Claude Opus 5.6 | 97.4% | not run | not run | 1.07 s | $0.0030 |

Time and cost come from the final-prompt runs, except Opus, which is from the first. Haiku costs a tenth as much but skipped parts of requests and answered background chatter.

**The voice timings are approximate.** Repeat runs differed by about half a second (a median of 0.45 s to 0.91 s for exact commands), because the test's clock does not always line up with the start of the recording. Treat every voice timing as rough until that is fixed.

Voice figures are from an Apple M4 Pro, with six synthetic phrases in a quiet recording. That is a small sample, and a kitchen will be harder.

## Limitations

- Built for Chrome. Recipes can be in other languages, but the coach listens and speaks in English. In browsers without speech recognition you can type instead.
- Chrome sends microphone audio to Google unless you turn on on-device recognition. The app itself never stores audio.
- Not tested with kitchen noise, accents or a real cook.
- Sessions live in memory and end when the server restarts. Timers only sound while the tab is open.
- No sign-in or rate limits. Do not put it on the public internet as it is; your API credit pays for every request.
- Food-safety answers follow US guidance and are general.

## How it's documented

- [Technical design](docs/TECHNICAL_DESIGN.md): architecture, data model, tools, latency budget, failure modes
- [Decisions](docs/DECISIONS.md): 20 choices, the alternatives, and what would change each one
- [Study guide](docs/STUDY_GUIDE.md): interview questions and answers

## Credits

Built with [Claude Code](https://claude.com/claude-code) and reviewed by [@verenagirgis](https://github.com/verenagirgis).

The voice is [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) (Apache 2.0), with pronunciation rules adapted from [kokoro-js](https://github.com/hexgrad/kokoro) (Apache 2.0). Pronunciation uses the `phonemizer` package, which includes eSpeak NG (GPL-3.0). This project's own code is under the [MIT license](LICENSE).
