# Chronofold — PLAN

## One-line description
A deterministic clock for JavaScript tests with named checkpoints, rewind, and replay verification — Date, timers, `performance.now()`, and seeded randomness in one controllable timeline.

## Why
`@sinonjs/fake-timers` v15.5.0 (verified via npm registry) fakes timers and system time but has no named checkpoints, rewind, or replay hash. Flaky tests that depend on "when" and "what random value" remain hard to reproduce, especially across Chromium vs WebKit.

## Goals / acceptance criteria
- `createClock({ now, seed })` → controller with `install()`, `uninstall()`, `now()`, `advance(ms)`, `tick(ms)`, `nextTimer()`, `runAll()`, `checkpoint(name)`, `rewind(name)`, `snapshot()`, `restore(snapshot)`, `seal()`, `verify(trace)`, `trace()`.
- Patches `Date`, `setTimeout`, `clearTimeout`, `setInterval`, `clearInterval`, `performance.now`, `Math.random`. Restores originals exactly.
- Nested installations are supported and unwind in order; uninstalling never leaves globals patched.
- Deterministic PRNG (sfc32) seeded from string or number; identical seed → identical stream.
- `checkpoint(name)` captures full state (now, timer queue, PRNG state); `rewind(name)` restores it and re-arm timers.
- `verify(trace)` re-executes a recorded operation list and compares a 16-char hex `seal()` digest.
- `node --test test/` passes; zero runtime deps; Node >= 20 ESM; browser-compatible core.

## Non-goals
- Not a full fake-timers replacement (no `Date` parsing reimplementation, no `hrtime` emulation).
- Does not patch microtasks or the event loop; it does not make asynchronous code synchronous.
- Not a drop-in Jest/Vitest plugin (an adapter is documented instead).

## Workflow
research → development → testing → security → performance → 8 review rounds → architecture change only after behavior is proven unchanged.
