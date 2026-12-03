# Chronofold

> **Install note (2026-12-03):** this project is not yet published to npm/PyPI. Source version is 0.1.0. Install directly from GitHub until the first registry release.

A deterministic clock for JavaScript tests: one controllable timeline for `Date`, timers,
`performance.now()`, and seeded randomness, with named checkpoints, rewind, and replay
verification. Zero runtime dependencies, ESM, Node >= 20, browser-compatible core.

> [!WARNING]
> `install()` patches **process-wide globals** (`Date`, `setTimeout`, `clearTimeout`,
> `setInterval`, `clearInterval`, `performance.now`, `Math.random`). Every install **must**
> be paired with `uninstall()` — use a `finally` block — or the whole process keeps running
> on faked time and predictable randomness. Never install the clock in production code or
> alongside code that relies on real time or cryptographic randomness.

## Install

```sh
npm installNone github:zkzWilliamzhou/chronofold
```

## Quick start

```js
import { createClock } from 'chronofold';

const clock = createClock({ now: 1000, seed: 'demo' });
clock.install();
try {
  setTimeout(() => console.log('fired at', Date.now()), 10);
  clock.advance(10);
  console.log('now', clock.now());
} finally {
  clock.uninstall();
}
```

`advance(ms)` moves virtual time to the target and fires every timer due on the way,
returning the number of firings. `tick(ms)` is an alias. `nextTimer()` jumps to the next
due timer, and `runAll()` drains the queue. Delays are clamped to zero when they are
negative, non-finite, or not numbers.

## Checkpoints and rewind

A checkpoint captures virtual time, the pending timer queue, and the PRNG state. Rewinding
restores all three, re-arms timers, and advances an `epoch` counter.

```js
import { createClock } from 'chronofold';

const clock = createClock({ now: 0, seed: 'rewind-demo' });
clock.install();
let value = null;
setTimeout(() => { value = Math.random(); }, 5);
clock.checkpoint('start');
clock.advance(5);
const first = value;
clock.rewind('start');
clock.advance(5);
console.log(first === value, clock.now(), clock.stats().epoch);
```

## Seals and replay verification

`seal()` is a 16-hex-digit FNV-1a digest of the canonical clock state (time, pending timers,
PRNG state). `record(op, arg)` appends to a trace; `trace()` returns a copy. `verify(trace)`
replays the operations from the clock's original `now` and `seed` and compares the resulting
seal to the current one. It never mutates the clock being verified.

```js
import { createClock } from 'chronofold';

const clock = createClock({ now: 0, seed: 'trace-demo' });
clock.install();
try {
  setTimeout(() => {}, 5);
  clock.record('advance', 5);
  clock.advance(5);
} finally {
  clock.uninstall();
}
const trace = clock.trace();
const result = clock.verify(trace);
console.log(result.ok, result.actual === clock.seal());
```

Supported trace operations in both `verify()` and the CLI are `advance`, `tick`,
`nextTimer`, `runAll`, `checkpoint`, and `rewind`. Two forms are accepted: tuple arrays
`[op, arg]` and objects `{ op, arg }` such as those returned by `trace()`. FNV-1a is **not**
a cryptographic hash: seals detect accidental drift, not forgery.

## API

`import { ... } from 'chronofold'` exports `createClock`, `createPrng`, `seedFrom`,
`sealStream`, `sealTrace`, and `verifyTrace`.

`createClock({ now = 0, seed = 1 })` returns a controller with:

| Method | Behavior |
| --- | --- |
| `install()` | Patch the globals listed in the warning above; nested installs unwind LIFO. |
| `uninstall()` | Restore all saved globals exactly; repeated calls are harmless. |
| `now()` | Current virtual time in milliseconds. |
| `advance(ms)`, `tick(ms)` | Move time and fire due timers; return the firing count. Non-finite input throws `TypeError`. |
| `nextTimer()` | Fire all timers due at the earliest pending time. |
| `runAll()` | Drain the timer queue; throws `RangeError` past 100,000 firings. |
| `checkpoint(name)`, `rewind(name)` | Save/restore time, timers, trace, and PRNG state. Unknown names throw `RangeError`. |
| `snapshot()`, `restore(state)` | Plain-data state export/import; JSON round-trips safely. |
| `seal()` | Canonical 16-hex-digit state digest. |
| `record(op, arg)`, `trace()` | Append/read trace entries. |
| `verify(trace, expectedSeal?)` | Replay and compare seals; accepts an array or `{ operations, seal }`. |
| `stats()` | `{ pending, epoch }`. |

`createPrng(seed)` returns `{ next, state, restore, clone }` for the sfc32 stream;
`seedFrom(value)` hashes a string or number to a 32-bit seed; `sealStream(seed, n)` digests
the first `n` draws; `sealTrace(operations)` digests an operation list;
`verifyTrace(clock, operations, expectedSeal)` replays without touching `clock`.

## CLI

```json
{
  "now": 100,
  "seed": 7,
  "operations": [["advance", 10], ["tick", 5]]
}
```

Save the JSON above as `trace.json`, then:

```sh
chronofold seal trace.json
# {"seed":7,"seal":"b6ecd18ac8ca02f0"}

chronofold verify trace.json b6ecd18ac8ca02f0
# {"ok":true,"actual":"b6ecd18ac8ca02f0","expected":"b6ecd18ac8ca02f0"}
```

`verify` exits `1` on a mismatch or invalid trace; `seal` exits `1` on unreadable or
malformed input. Run `chronofold --help` for the full operation list.

## Using with test runners

There is no Jest/Vitest plugin. In a test file, install in `beforeEach` (or a `try` block)
and always uninstall in `afterEach` (or `finally`). Keep the clock instance per test so
nested suites do not share patched globals, and let the runner's teardown call
`uninstall()` even when an assertion fails.

## Browser notes

The core modules (`index.js`, `clock.js`, `prng.js`, `fnv.js`, `trace.js`) use only standard
JavaScript; only `cli.js` imports Node built-ins. Bundle the core with your test runner of
choice. Global patching in a browser affects the whole page, so the `install()`/`uninstall()`
warning applies just as strongly.

## Development

```sh
npm test          # node --test test/
npm run bench     # hot-path benchmark
```

See `PLAN.md`, `SECURITY.md`, `PERFORMANCE.md`, and `REVIEWS.md` for design, threat model,
benchmarks, and review history.
