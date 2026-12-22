# Voice Cooking Coach

[![CI](https://github.com/verenagirgis/cooking-coach/actions/workflows/ci.yml/badge.svg)](https://github.com/verenagirgis/cooking-coach/actions/workflows/ci.yml)

A hands-free cooking coach. Paste a recipe or a link, then cook by voice: "next", "set a timer for the pasta", "I don't have buttermilk", "double the recipe". It answers in a calm, natural voice that runs on your own machine.

![The cooking screen: the current step in large type, an ingredient checklist and voice controls](docs/screenshot.png)

> **Demo video:** to be added.

## What makes it interesting

- **The model proposes, code decides.** Claude turns speech into one of 13 validated tool calls. The step, timers and amounts live in a pure reducer, so the coach cannot lose its place or get the arithmetic wrong.
- **Fast where it counts.** Exact commands skip the model, and the next step's audio is made before you ask for it. Median time from the end of speech to the start of the reply: 0.87 s.
- **Careful where it matters.** Food-safety answers are fixed text based on USDA guidance. Swaps that aren't in the recipe are labelled as such.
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

Recipe parsing uses Claude Opus 5.6, which requires 30-day data retention on your Anthropic account. Set `PARSER_MODEL` or `COACH_MODEL` in `.env` to use other models.

## Tests and evals

```bash
npm test                  # unit tests, no key needed
npm run eval:commands     # 38 spoken commands against the live model
npm run eval:parsing      # 7 recipes against the live model
npm run eval:voice        # real Chrome with recorded speech (macOS)
npm run eval:voice -- --set model
```

The command and parsing evals and the `model` voice set call the API and cost money. Results are saved to `evals/results/`.

## Results

| Check | Result |
|---|---|
| Unit tests | 181 of 181 pass |
| Voice, exact commands: understood and carried out | 6 of 6 |
| Voice, exact commands: end of speech to start of reply | p50 0.87 s, p95 1.23 s |
| Tool-choice accuracy (38 commands) | **Not run yet: needs an API key** |
| Argument accuracy (38 commands) | **Not run yet: needs an API key** |
| Recipe field accuracy (7 recipes) | **Not run yet: needs an API key** |
| Voice latency when Claude answers | **Not run yet: needs an API key** |

Voice figures are from an Apple M4 Pro, with six synthetic phrases in a quiet recording. That is a small sample, and a kitchen will be harder.

## Limitations

- Built for Chrome and for English. In browsers without speech recognition you can type instead.
- Chrome sends microphone audio to Google unless you turn on on-device recognition. The app itself never stores audio.
- Not tested with kitchen noise, accents or a real cook.
- Sessions live in memory and end when the server restarts. Timers only sound while the tab is open.
- No sign-in or rate limits. Do not put it on the public internet as it is; your API credit pays for every request.
- Food-safety answers follow US guidance and are general.

## How it's documented

- [Technical design](docs/TECHNICAL_DESIGN.md): architecture, data model, tools, latency budget, failure modes
- [Decisions](docs/DECISIONS.md): 16 choices, the alternatives, and what would change each one
- [Study guide](docs/STUDY_GUIDE.md): interview questions and answers

## Credits

Built with [Claude Code](https://claude.com/claude-code) and reviewed by [@verenagirgis](https://github.com/verenagirgis).

The voice is [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) (Apache 2.0), with pronunciation rules adapted from [kokoro-js](https://github.com/hexgrad/kokoro) (Apache 2.0). Pronunciation uses the `phonemizer` package, which includes eSpeak NG (GPL-3.0). This project's own code is under the [MIT license](LICENSE).
