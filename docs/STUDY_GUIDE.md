# Study guide

Practice for Forward Deployed Engineer interviews. Say the answers in your own words; each points to the code or decision behind it.

## The 60-second pitch

> I built a voice cooking coach. You paste a recipe, and then cook hands-free: you say "next", "set a timer for the pasta", or "I'm out of buttermilk", and it answers out loud.
>
> The main idea is that the model proposes and code decides. Claude is good at working out that "ugh, no buttermilk" means "find a substitute". It is bad at being a stopwatch. So the step, the timers and the amounts live in ordinary tested code, and Claude can only change them through 13 validated tools.
>
> The hard part was speed. Exact commands skip the model, and the audio for the next step is made before you ask. That gets the reply started in about 0.9 seconds, or 2.4 when Claude has to answer, measured by playing recordings through a real browser. That test also caught a real bug: Chrome heard the first command but never told the app it was finished.
>
> I also evaluated the model. The cheap one looked fine until I tried phrases I hadn't tuned for, where it dropped to 76%. The one I shipped got all of them right. If I took it to a customer, the first thing I'd do is test it in a noisy kitchen, because that is the assumption I trust least.

Know these: 100% tool choice on 38 commands and on 14 held-out ones, three runs each; 250 of 251 recipe fields. Say that the sets are small before someone else does.

## Architecture

**1. Walk me through what happens when I say "set a timer for the pasta".**
Chrome turns the audio into text, and the browser sends that text to my server once the words settle. It isn't an exact command, so it goes to Claude with the recipe and the current step. Claude calls `set_timer` with "pasta" and 540 seconds, taken from the recipe. Code checks those values, stores the time the timer will end, and writes the sentence to speak, so there is no second model call. The server makes the audio and the browser plays it. *(Design §3)*

**2. Why not use a speech-to-speech API?**
It would be faster and handle interruptions better. But it needs a second vendor, costs more because audio is billed both ways, and is harder to test. With text in the middle, the same phrases drive my evals, my unit tests and the typed fallback. If a customer cared most about natural conversation, I would revisit it, and the change would mostly be in the voice layer. *(D1)*

**3. Why does the server hold the state instead of the model?**
A model can lose count or do arithmetic that merely looks right, and those errors are hard to notice mid-recipe. Step position, time left and scaled amounts are facts, so one pure function owns them. It is easy to test, and the model can't corrupt it. The cost is that each new ability needs a new tool. *(D2)*

**4. How would you scale this to thousands of users?**
Three things break first. Sessions are in memory, so I would move them to Redis behind the existing `SessionStore` class. Voice synthesis uses the server's CPU, so it needs a GPU service or a hosted voice. And there is no sign-in or rate limiting, which must exist before anyone else can spend my API credit. The model calls themselves scale without much change. *(D3, D15)*

**5. Why did you write your own tool loop?**
I wanted to stop after the first call when a tool can already answer, which is most of the time. I also needed to cancel cleanly when the cook interrupts. It's a small loop, and I test it with a fake client covering bad arguments, cut-off responses and too many rounds. For a long, open-ended task I would use the SDK's runner or a hosted agent. *(D12)*

## Working with the model

**6. How do you stop it making things up?**
In layers. Spoken numbers for steps, timers, scaling and conversions come from code. If you ask about an ingredient that isn't in the recipe, the tool returns an error listing the real ones. Swaps come from a small table first, and a guess must be described as a guess. The last part relies on the prompt, so it is the one I need evals for. *(D2, D10)*

**7. How do you handle food safety?**
The model only picks the topic; the answer is fixed text based on USDA guidance. That means it can't soften "165 degrees" to sound friendly. If the topic isn't in the table, the prompt tells it to be cautious and to say "throw it out" when in doubt. For a real product I would have a food-safety professional review the text. *(D9)*

**8. What about prompt injection? You load arbitrary web pages.**
A page could contain "ignore your instructions". I mark recipe text as data, but I don't rely on that. The real protection is that the tools can only change one cooking session: they can't send messages, read files or browse. So the worst case is a bad recipe. One of the parsing eval cases contains an injection attempt. *(Design §10)*

**9. How did you choose the models?**
My rule was the cheapest model within a point or two of the best. I guessed Haiku, and after fixing my prompt it scored 97% on my test commands. Then I wrote 14 new ones, and it fell to 76% while Sonnet got 100%. So I had tuned the prompt to the test, and the new set caught it. Sonnet costs about a tenth of a cent per request and was no slower, so I switched. *(D6)*

**10. Structured outputs guarantee the format. Why do you still check the result?**
The format can be perfect and the content wrong. So code checks that each ingredient appears in the source text, each amount is an exact piece of its step, and each reference points at something real. The exact-match rule also makes scaling safe: when you double the recipe, code can replace "2 cups" in the sentence and leave "9-inch pan" alone. *(D8)*

**11. How do you keep model costs down?**
Exact commands never reach the model. Most other requests take one call instead of two. The rules and recipe come first in the prompt and don't change, so they are cached and later turns pay much less for them. The command eval reports dollars per run, so I can measure this instead of estimating. *(D4, D5)*

## Latency

**12. How did you measure latency, and do you trust the number?**
The app measures from when the transcript last changed, because that's all the browser exposes. That is later than when the person stopped talking, so it looks too good: 0.32 seconds against a true 0.91. I found this by playing recordings whose exact end I knew through a real Chrome. The recording's start isn't perfectly aligned either, so repeat runs vary by about half a second and I call it approximate. When asked, I quote the 0.91. It's from only six phrases, so I treat the p95 as roughly the worst case seen. *(Design §8)*

**13. Where does the time go, and what would you improve next?**
About 0.55 seconds passes before Chrome reports the last word, 0.3 is my wait to be sure you've finished, and the rest is a few milliseconds. The first is the browser's, so improving it means changing the recogniser. I could shorten my 0.3 second wait, but I would cut people off more often. When Claude answers, it adds about 0.9 seconds and the browser takes longer to settle, for 2.4 in total. The slowest replies used to take 4.6 seconds, because the voice was still working on sentences from interrupted replies. Dropping that work brought them to 2.6.

**14. How did you make the voice start so quickly?**
Making a sentence takes 0.4 to 1.2 seconds, which is too slow to do on request. But cooking is predictable, so the server prepares the next step, the previous step and the timer announcements in advance. Short openers such as "Of course" are always ready, and they cover the wait while the rest is made. The cost is some CPU spent on audio nobody hears. *(D15)*

## Quality and debugging

**15. How do you know it works?**
Unit tests cover everything with one right answer and run on each push. Evals cover the model: 52 phrases with the expected tool and arguments, 14 of them never used for tuning, and 10 recipes in four languages. A voice test covers the whole path through a real browser. I keep evals out of CI because they cost money and vary between runs, so a failure there wouldn't always mean broken code. *(Design §11)*

**16. Tool-choice accuracy and argument accuracy: why separate them?**
They fail for different reasons and have different fixes. The wrong tool usually means tool descriptions overlap. The right tool with wrong arguments, such as 5 minutes instead of 9, means the model misread the recipe or the words. I only score arguments when the tool was right, otherwise one mistake counts twice. I also test with the fast path turned off, so it can't hide a weak model.

**17. Tell me about a difficult bug.**
The first command of each session was ignored. I had assumed a recording problem, but logging the browser's events showed Chrome had heard "next step" correctly and never sent its "final" signal. So I stopped waiting for that signal: a known command runs once it has been stable for 300 milliseconds. Then I had to make sure a late signal couldn't run it twice. The fix also made every other command faster. *(D16)*

**18. Tell me about a time you changed direction after feedback.**
The first voice was the browser's built-in one, and the feedback was that it should sound soothing and natural. I tried a small open model, but its standard package was slower than real time and brought in vulnerable dependencies. Running the model directly was about three times faster and fixed both. The next feedback was that it should feel like cooking with your mum, and that was mostly about words, not sound. So I wrapped each instruction in warm sentences and kept the amounts in code. *(D15, D19)*

## Customer judgement

**19. What are the biggest gaps before a real customer could use this?**
It hasn't been tested with noise, accents or real cooks, and it only speaks English. It has no sign-in or rate limits. One dependency includes GPL code, which a company's lawyers would want to look at. I would start with five people cooking in real kitchens, because that is the most likely to change the design. *(README, Limitations)*

**20. A customer says "it feels slow". What do you do?**
First I'd find out which requests, because exact commands and questions take very different paths. The app already splits each turn into recognition, server and voice time, so I'd look at the slow turns instead of guessing. Then I'd fix the largest part. If people often ask something that takes the slow path, adding it to the exact commands might help more than any tuning. And I'd compare with the true delay, since the app's own number is optimistic.
