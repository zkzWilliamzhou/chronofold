# Chronofold — Competitive Research

Research date: 2026-11-29. Scope: determine, from primary sources, whether any
compared tool provides the same three primitives as Chronofold — **named
checkpoints**, **rewind**, and a **replay-seal digest** — over a single JS clock
that also owns timers and seeded randomness.

## Method

- Two web searches were run, exactly as requested:
  - `time travel testing javascript clock rewind checkpoint`
  - `deterministic replay fake timers seed`
- npm metadata was read from the registry JSON endpoint (npmjs.com HTML was not
  used). Package READMEs were read from `unpkg` pinned to the registry version.
- Official docs were read for Jest, Vitest, Playwright, Faker, LangGraph and kosa8.
- Three `raw.githubusercontent.com` README URLs timed out and produced **no
  content**; they are not used as sources and are not listed below.
- Chronofold's own behavior was read from local files (`package.json`, `PLAN.md`,
  `GLOSSARY.md`, `src/clock.js`, `src/prng.js`, `src/trace.js`, `src/fnv.js`), not
  from a URL.

Versions actually examined: `@sinonjs/fake-timers` 15.5.0, `lolex` 6.0.0,
`mockdate` 3.0.5, `seedrandom` 3.0.5, `@faker-js/faker` 10.6.0, Jest docs 30.5,
Vitest docs 5.1.2, Faker docs 10.6.0, plus the current Playwright, LangGraph and
kosa8 docs pages.

## Comparison table

Legend: **Yes** = documented public API in the fetched source; **No** = not
present in the documented API of the examined version; **Partial** = adjacent
capability that covers some of the concept but not all of it.

| Target (version examined) | What it controls | Named checkpoints | Rewind to prior state | Replay-seal digest | Source |
| --- | --- | --- | --- | --- | --- |
| **Chronofold 0.1.0** (local) | `Date`, `setTimeout`/`clearTimeout`, `setInterval`/`clearInterval`, `performance.now`, `Math.random` (seeded PRNG) | **Yes** — `checkpoint(name)` keyed by string name | **Yes** — `rewind(name)` restores `now`, timer queue (with re-armed delays), PRNG state and trace log; also `snapshot()`/`restore()` | **Yes** — `seal()` = 16-char hex FNV-1a digest of canonical `{now, timers, prng}`; `verifyTrace()` re-executes an operation list on a fresh clock and compares digests | local `PLAN.md`, `src/clock.js`, `src/trace.js`, `src/prng.js`, `src/fnv.js` |
| `@sinonjs/fake-timers` 15.5.0 | Timers, `Date`, `performance`, `hrtime`, `nextTick`, rAF/idle callbacks, `Intl`, `Temporal`, `scheduler` (config `toFake`); **no `Math.random` in the `toFake` list** | **No** | **No** — `clock.reset()` removes timers and sets `now` back to `config.now`; `clock.setSystemTime()` changes "now" without firing timers. Neither restores an arbitrary earlier timer queue or PRNG state | **No** | [registry 15.5.0](https://registry.npmjs.org/@sinonjs%2Ffake-timers/15.5.0), [README 15.5.0](https://unpkg.com/@sinonjs/fake-timers@15.5.0/README.md) |
| Jest `useFakeTimers` (docs 30.5) | `Date`, `performance.now`, timers, `queueMicrotask`, `hrtime`, `nextTick`, rAF/idle callbacks; explicitly "backed by `@sinonjs/fake-timers`" | **No** | **No** — `jest.setSystemTime()` sets current time; `jest.useFakeTimers()` re-called resets internal state. No named checkpoint, no timer-queue/PRNG restore | **No** | [Timer Mocks](https://jestjs.io/docs/timer-mocks), [The Jest Object](https://jestjs.io/docs/jest-object) |
| Vitest fake timers (docs 5.1.2) | "based internally on `@sinonjs/fake-timers`"; `vi.useFakeTimers`, `advanceTimersByTime(Async)`, `advanceTimersToNextTimer(Async)`, `runAllTimers(Async)`, `setSystemTime`, `setTimerTickMode`, etc. | **No** | **No** — `setSystemTime()` sets the date; `useRealTimers()` discards pending timers. No checkpoint/rewind/digest API | **No** | [Mocking guide](https://vitest.dev/guide/mocking.html), [Timers guide](https://vitest.dev/guide/mocking/timers), [`vi` API](https://vitest.dev/api/vi) |
| `lolex` 6.0.0 | Registry description "Fake JavaScript timers"; deprecated: "renamed to `@sinonjs/fake-timers`. No API changes made. Please use the new package instead" | **No** | **No** | **No** | [registry latest](https://registry.npmjs.org/lolex/latest) |
| `mockdate` 3.0.5 | Only `Date`: `MockDate.set(date)` and `MockDate.reset()` | **No** | **No** — `reset()` returns to native `Date` only; no timers, ordering or digest | **No** | [registry latest](https://registry.npmjs.org/mockdate/latest), [README 3.0.5](https://unpkg.com/mockdate@3.0.5/README.md) |
| `seedrandom` 3.0.5 | PRNG only; optional global replacement of `Math.random` via `seedrandom(seed, {global:true})` | **No** | **Partial** — `{state:true}` gives `saveable.state()`, restorable via `seedrandom("", {state: saved})`. This saves **PRNG state only**: no clock, no timer queue, no name, no digest | **No** | [registry latest](https://registry.npmjs.org/seedrandom/latest), [README 3.0.5](https://unpkg.com/seedrandom@3.0.5/README.md) |
| `@faker-js/faker` 10.6.0 | Fake data; `faker.seed(123)` resets a reproducible sequence; `faker.setDefaultRefDate()` pins relative-date helpers | **No** | **No** | **No** | [registry latest](https://registry.npmjs.org/@faker-js%2Ffaker/latest), [Usage guide 10.6.0](https://fakerjs.dev/guide/usage.html) |
| Playwright Clock (current docs, *extra*) | In-page `Date`, `Temporal.Now`, timers, rAF/idle callbacks, `performance`, `Event.timeStamp` | **No** | **No** — `pauseAt`, `fastForward`, `runFor`, `resume`, `setFixedTime`, `setSystemTime` move or freeze time; none restores a prior state | **No** | [Clock docs](https://playwright.dev/docs/clock) |
| LangGraph time travel (current docs, *extra*) | Graph execution state via checkpointers | **Yes (different domain)** — checkpoints have configs/ids, located with `getStateHistory` | **Yes (different domain)** — replay from a checkpoint's config, or fork with `updateState`; nodes after the checkpoint **re-execute** | **No** | [Use time-travel](https://docs.langchain.com/oss/javascript/langgraph/use-time-travel) |
| kosa8 checkpoints/rewind (current docs, *extra*) | Whole running VM sandbox: memory, processes, disks | **Yes (different domain)** — `checkpoint({ label: 'before migration' })` | **Yes (different domain)** — `rewind({to: label or id})`; drops later checkpoints and destroys current state | **No** | [Checkpoints and rewind](https://docs.kosa8.com/guides/js-checkpoints/) |

## Precise answer to the question

**None of the required comparison targets — `@sinonjs/fake-timers`, Jest fake
timers, Vitest fake timers, `lolex`, `mockdate`, `seedrandom`, or
`@faker-js/faker` — documents all three of (named checkpoints + rewind +
replay-seal digest).** None documents even *two* of the three over the same
state object:

- The timer fakers (`fake-timers`, Jest, Vitest, `lolex`, Playwright) fake time
  and timer queues well, but their only "go back" facilities are a reset to the
  configured epoch (`clock.reset()`), re-installing fake timers, or setting
  system time. They have no named snapshots, no queue+PRNG restore, and no
  state digest.
- The randomness libraries (`seedrandom`, Faker) provide reproducible seeds;
  `seedrandom` uniquely can save and restore *PRNG state*. They do not own a
  clock or timer queue and publish no digest.
- Two systems surfaced by the required searches do combine two of the three
  concepts, but outside the JS-clock domain: LangGraph has checkpoint-based
  replay/fork of graph state, and kosa8 has labeled checkpoints with rewind of
  VM snapshots. Neither exposes a replay-seal digest, and neither restores a JS
  timer queue plus PRNG stream.

## Exact differentiated claim (defensible wording)

> Among the packages and documentation examined, Chronofold is the only tool
> that unifies, in one controller, all three of: (1) **user-named checkpoints**,
> (2) **rewind** that restores virtual time, the pending timer queue with
> re-armed delays, and the seeded PRNG state together, and (3) a deterministic
> **replay-seal digest** — a 16-hex-character FNV-1a hash of canonical clock
> state — against which an ordered operation trace can be re-executed on a fresh
> clock and verified for equality. Timer fakers in this comparison provide (1)
> and (2) neither, randomness libraries provide at most PRNG-state save/restore,
> and the checkpoint/rewind systems found in search operate on graph state or VM
> snapshots rather than a JavaScript clock, with no state digest.

Scope of the claim: it is about **documented public APIs of the versions
listed**, not a proof of global novelty, and it does not claim that timer
faking, seeding, or state hashing are themselves novel.

## Honest overlap (what is *not* unique)

- **Timer faking is heavily overlapping.** `Date` patching, `advance`/`tick`,
  "next timer", `runAll`, and `install`/`uninstall` are the same category of
  feature offered more maturely by `@sinonjs/fake-timers`, Jest and Vitest.
  Chronofold also supports nested installs; that detail is from local source
  and was not compared. The differentiator is the checkpoint/rewind/seal trio,
  not timer control.
- **Partial "go back" already exists.** `clock.reset()` in `@sinonjs/fake-timers`
  returns to the configured `now`; `setSystemTime()` in `fake-timers`, Jest and
  Vitest can set an earlier date; restarting fake timers resets internal state.
  These are single-point resets, not named rewind of the timer queue + PRNG.
- **PRNG state save/restore already exists.** `seedrandom`'s `{state:true}` /
  `.state()` overlaps Chronofold's PRNG state inside `snapshot()`/`restore()`,
  though it is unnamed, clock-free and digest-free.
- **Deterministic seeding already exists.** Faker's `faker.seed()` and
  `faker.setDefaultRefDate()`, and Jest's `jest.getSeed()` (documented as a seed
  for pseudorandom use, set with `--seed`), cover reproducible values and test
  ordering. Chronofold integrates a seed into the same state that is checkpointed
  and sealed.
- **"Checkpoint + rewind" as words already exists.** LangGraph and kosa8 both
  use those terms in their docs; kosa8 even rewinds by label. Their state is a
  graph run or a VM, not a JS timer queue, and they provide no seal digest.
- **Artifact digests exist elsewhere.** Jest/Vitest snapshot testing and
  Playwright traces record run artifacts. Their internals were not examined in
  this research, so no claim is made about them; they are not substitutes for a
  canonical clock-state digest tied to a replayed operation trace.
- Chronofold's PRNG is a well-known sfc32-style mixer and its digest is FNV-1a
  64 (non-cryptographic); neither primitive is novel by itself.

## Unverified items / limits

- Conclusions are based on **documentation and registry metadata**, not on
  running the libraries' source or executing comparative tests. An undocumented
  API could exist.
- Only the listed versions were examined. Older/newer versions, forks, Jest
  legacy fake timers internals, and Vitest v1–v4 were not audited.
- `raw.githubusercontent.com` fetches for three READMEs timed out; the `unpkg`
  pinned READMEs were used instead where available.
- Additional projects surfaced by the searches (e.g. `chronokinesis`,
  BOTIROFF-D/unflake, LangECS langECS time-travel example, deterministic-network
  simulator blog posts) were **not fetched** and are therefore excluded from the
  table; no claims are made about them.
- No claim is made about cross-browser (Chromium vs WebKit) behavior: the
  PLAN.md motivation mentions it, but this research did not test it.
- No performance, bundle-size, or compatibility benchmark was run.
- Absence of a feature is asserted only relative to the fetched sources; it is
  not an exhaustive statement about the entire JavaScript ecosystem.

## URLs actually fetched

1. https://registry.npmjs.org/@sinonjs%2Ffake-timers/15.5.0
2. https://registry.npmjs.org/lolex/latest
3. https://registry.npmjs.org/mockdate/latest
4. https://registry.npmjs.org/seedrandom/latest
5. https://registry.npmjs.org/@faker-js%2Ffaker/latest
6. https://unpkg.com/@sinonjs/fake-timers@15.5.0/README.md
7. https://jestjs.io/docs/timer-mocks
8. https://jestjs.io/docs/jest-object
9. https://vitest.dev/guide/mocking.html
10. https://vitest.dev/guide/mocking/timers
11. https://vitest.dev/api/vi
12. https://unpkg.com/mockdate@3.0.5/README.md
13. https://unpkg.com/seedrandom@3.0.5/README.md
14. https://fakerjs.dev/guide/usage.html
15. https://playwright.dev/docs/clock
16. https://docs.langchain.com/oss/javascript/langgraph/use-time-travel
17. https://docs.kosa8.com/guides/js-checkpoints/
