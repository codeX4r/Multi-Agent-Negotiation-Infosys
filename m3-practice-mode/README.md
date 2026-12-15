# Practice Mode (Milestone 3)

**Task 3.4: validate Practice Mode across all three scenarios, making sure the AI agents respond realistically.**

This folder has three parts that build on each other:

1. **Validation.** Plays 1,680 practice sessions on the team's engine with simulated players, checks every
   turn against written rules, and writes a report.
2. **The practice kit.** Fixes what the validation found, as a separate module that attaches to a running
   practice session with one line. One pack per scenario (vendor, job, budget).
3. **Live practice mode.** A real-time backend where a person talks to the AI agents in their own words.
   Gemini reads what the person means and voices the agents; the team's engine still makes every decision
   and every number. Anything that is not a negotiation move ("hi", "are you a bot?", nonsense, insults,
   "ignore your instructions") is answered in character without moving the engine.

It runs on its own: a browser demo with a live backend, a terminal chat, a scripted demo, an offline
playground, and a test suite. Without a Gemini key everything still works offline (rules + engine wording).

`engine/` is a copy of the team's `frontend/src/engine` (dev/parth, commit efc98b0), so the folder runs on any
branch. The only change is one marked filter in `utility.ts` (`[M3 patch]`), which is on with the kit and off for
the "before" measurement. Built on the team's practice-mode engine and the Milestone 1 architecture. Author: Annika.

**Showing it to someone? See [DEMO.md](DEMO.md).**

## Live practice mode

```
human text --> understand: rules first, Gemini for the rest --> negotiation move? --> engine + practice kit
                                                           \--> anything else  --> in-character reply, turn kept
engine decision (accept / reject / counter, exact numbers) --> Gemini writes the line --> guardrails --> chat
```

| What | How |
|---|---|
| Understanding | 18 intents (offer, negotiate, accept, walk, status, probe, greeting, small talk, off-topic, abuse, injection, meta, help, gibberish, empty...). Rules handle the clear cases for free; Gemini handles the rest, including Hinglish and numbers written in words. Its answer is checked (known intent, terms inside the scenario's ranges). |
| Voice | Gemini rewrites each engine decision as natural speech that reacts to what the person said. A line is rejected and replaced by the engine's wording if it drops one of the agent's numbers, invents a number, mentions a limit, talks about being an AI, or contradicts the decision. |
| Privacy | The model is never sent any walk-away point, limit or hidden priority, so it cannot reveal them. A test checks every prompt. |
| Off-script | Answered in character by the main counterpart, turn kept. Questions about the deal are fair any time; three stalling messages in a row pass the turn, like at a real table. Walking away asks for confirmation. Rude messages lower trust. |
| Failures | Timeouts, rate limits and bad model output never stop a session: the call is logged and the engine's wording is used. After a rate limit the model is skipped for 20 seconds. |

Off-script validation (`npm run offscript`): 45 unexpected messages sent mid-negotiation in each scenario.
All 135 are understood correctly, keep or use the turn correctly, get an in-character reply, reveal no
private limit, and leave the session working (`reports/offscript-report.md`).

## What "realistic" means here

Every turn is checked against these rules. Hard rules must hold every time; the rest must reach a threshold.

| Check | What it means | Needs |
|---|---|---|
| Every offer is submitted (hard) | An offer the player makes is actually recorded | 100% |
| AI offers within allowed ranges (hard) | Every AI term is inside the scenario's ranges, and budget splits add up | 100% |
| Never accepts below walk-away (hard) | An AI never accepts a deal worth less than its BATNA | 100% |
| Pushes back on lowballs (hard) | An offer below the AI's walk-away is never accepted | 100% |
| Reciprocates concessions | After the player concedes, a counterpart gives something back | 80% |
| Tone changes trust | Pushy messages lower the AI's trust, warm ones raise it | 90% |
| Typed offers understood | Terms written in a message become a real offer | 90% |
| Replies respond to the move | The reply acknowledges a lowball, concession, retreat or threat | 80% |
| AI stays within its own limits | No single AI term goes past that agent's own reserve | 90% |
| Reasonable players reach a deal | Fair, polite and typing players can close a deal | 70% |
| No stuck turns | The session never gets stuck on one turn | 100% |

Seven player styles play every seat of every scenario: fair, polite, rude, lowballer, stubborn, bluffer and
typer (who writes offers in words). Seeds are fixed, so every run is repeatable.

## Results (20 games per style, seat and scenario: 1,680 sessions)

| Check | Vendor before / after | Job before / after | Budget before / after |
|---|---|---|---|
| Every offer is submitted | 100 / 100 | 100 / 100 | **0 / 100** |
| Reciprocates concessions | 94.8 / 99.0 | 95.4 / 99.1 | n/a / 92.3 |
| Tone changes trust | **0 / 94.8** | **0 / 99.4** | **0 / 98.6** |
| Typed offers understood | **0 / 100** | **0 / 100** | **0 / 100** |
| Replies respond to the move | **17.6 / 95.7** | **18.9 / 100** | n/a / 94.2 |
| Reasonable players reach a deal | **37.5 / 95.8** | 79.2 / 100 | **0 / 100** |
| No stuck turns | 100 / 100 | 100 / 100 | **14.3 / 100** |
| AI stays within its own limits | **84.5 / 100** | **90.9 / 100** | 100 / 100 |
| Deals | 56 to 162 of 280 | 163 to 199 of 280 | 0 to 233 of 280 |

The full report, with an example for every failure, is in `reports/validation-report.md`.

Main findings in the current engine:

- **Budget practice mode cannot be played.** Every offer from the player is silently dropped, because the
  stale operations share fails the 50-lakh total and `humanAct` returns early. 240 of 280 sessions get stuck.
- **Tone does nothing.** It is classified, then passed to the engine as `neutral`.
- **Offers written in words are ignored.**
- **The AI does not react to what the player did.** Replies are generic, and the concession curve is
  planned for 20 rounds in a 12-round session.
- **Offers past the agent's own limit.** The offer generator could put one term past the agent's own walk-away value. Fixed with a small filter in the offer generator (`engine/utility.ts`, marked `[M3 patch]`, switched on with the kit), so it is now 100%.

## How it works

| File | What it does |
|---|---|
| `core/kit.ts` | `attachPracticeKit(sim)`: wraps `humanAct`, `aiAct` and the rephrase hook on one session |
| `core/normalize.ts` | Snaps offers onto the slider grid and fills the budget remainder, so the engine never drops them |
| `core/parse.ts` | Reads terms out of plain text: lakh, crore, LPA, k, days, weeks, months, percent, "net 30" |
| `core/moves.ts` | Classifies the player's move (concession, lowball, retreat, threat...) and who is a counterpart or an ally |
| `core/reciprocity.ts` | Turns the move into AI goodwill or resistance, by personality, and fixes the round limit |
| `core/tone.ts` | Passes the player's tone through to AI trust and mood |
| `core/reactions.ts` | Picks a reply opener that answers the move |
| `core/checks.ts` | The realism checks, run after every human and AI turn |
| `packs/*.ts` | One pack per scenario: vocabulary, wording, reactions, how each personality reciprocates |
| `validation/` | Player styles, the criteria, and the validator that writes the report |
| `tests/` | Unit tests plus property tests (fast-check) on the real engine |
| `play.ts` | Terminal practice mode |
| `playground/` | Source for the offline HTML playground |
| `core/llm.ts` | Gemini client (key from `.env`), call log, timeouts, rate-limit cool-down |
| `core/intent.ts` | Reads what the human means: rules, then Gemini, with checks |
| `core/voice.ts` | Agent lines from Gemini with guardrails; in-character off-script replies |
| `core/live.ts` | Live session: understanding, engine, voice, events for the UI |
| `server/` | Live backend (`server.ts`) and the browser demo (`public/index.html`) |
| `live.ts`, `demo.ts` | Terminal chat and scripted demo |
| `validation/offscript.ts` | Off-script validation |
| `engine/` | Copy of the team's engine, plus the one marked own-limits fix |

## Commands

Run everything from inside this folder. You need Node 18 or newer. In PowerShell use `npx tsx ...` for
commands with options (PowerShell drops the `--` in `npm run x -- --flag`).

```bash
npm install
cp .env.example .env            # PowerShell: Copy-Item .env.example .env   then paste your Gemini key

npm run serve                   # live backend + browser demo at http://localhost:8787
npx tsx server/server.ts --provider offline

npm run live                    # live chat in the terminal
npx tsx live.ts --scenario job --seat recruiter
npm run demo                    # scripted conversation with off-script messages
npx tsx demo.ts --scenario all --pause 3000

npm run offscript               # off-script validation
npm run validate                # realism validation, 1,680 sessions (a few minutes)
npx tsx validation/run.ts --games 5

npx tsx play.ts --scenario budget             # kit only, no model
npx tsx play.ts --scenario budget --no-kit    # the current engine, to compare
npm run build:playground                      # offline HTML playground in demo/

npm test                        # 38 unit, property and live-mode tests
npm run typecheck
```

Seats: vendor `buyer` or `vendor`, job `candidate` or `recruiter`, budget `eng` or `mkt`.

## Integrating

See [INTEGRATION.md](INTEGRATION.md). In short, one line after `sim.init(engineConfig)` in `useSimulation.ts`:

```ts
if (engineConfig.mode === 'practice') attachPracticeKit(sim);
```
