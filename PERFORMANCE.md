# Chronofold — Performance

## Command run

```
cd projects/chronofold && node bench.mjs
```

Node `v26.12.0`, ESM, zero runtime dependencies. The benchmark takes 100,000 PRNG draws, then registers 16 real repeating intervals through a clock installation (restored before timing) and performs 10,000 one-millisecond advances plus 10,000 seals. The native `performance.now()` is captured before `install()` because the clock patches `performance.now` on the global object. No source files were modified for this task.

## Measured output (observed)

```
prng.next()            iterations=100000 total=2.56ms mean/ms=0.000026 ops/sec=39073306
clock.advance(1)       iterations= 10000 total=2.36ms mean/ms=0.000236 ops/sec=4241557
clock.seal()           iterations= 10000 total=363.59ms mean/ms=0.036359 ops/sec=27503
```

Total wall time for the benchmark was well under 0.5 s. A previous run measured 4.13 ms for the PRNG path and 343.95 ms for seals; the relative costs are unchanged.

## Hot path

`clock.seal()` dominates: 36.4 µs/op, roughly 154× the cost of a timer advance and 1,400× the cost of a PRNG draw. The path is `src/clock.js:166-178`:

1. `orderedTimers()` at `src/clock.js:102-106` allocates an array and sorts all pending timers for every seal.
2. `JSON.stringify(canonical)` at `src/clock.js:177` serializes the timer list (about 1 KB with 16 intervals).
3. `fnv1a64Hex()` at `src/fnv.js:34-39` calls `utf8Bytes()` (`src/fnv.js:5-32`), which pushes every UTF-8 byte into a plain array, then executes one `BigInt(byte)` xor and one BigInt multiply per byte. That is ~10,000 BigInt operations per seal and explains nearly all of the 364 ms.

`prng.next()` (`src/prng.js:31-44`) and `clock.advance()` (`src/clock.js:74-80`, firing through `earliestTimer()` at lines 42-54) are already fast: 0.026 µs and 0.236 µs per operation respectively.

## Optimization (recommended, not applied)

- Rewrite `fnv1a64Hex()` in `src/fnv.js:34-39` as two 32-bit lanes with `Math.imul`, streaming encoded bytes directly from the string instead of allocating the `bytes` array in `utf8Bytes()` (`src/fnv.js:5-32`). Keep the UTF-16 surrogate handling at lines 8-15 identical so the digest is unchanged.
- Cache the ordered timer view: maintain a dirty flag bumped by `schedule()`, `clearTimeout`/`clearInterval`, `applySnapshot()` and `fireDue()`, and let `orderedTimers()`/`seal()` reuse the last sorted array while clean (`src/clock.js:26-40,102-106,129-152,166-178`).
- For large queues, `earliestTimer()` (`src/clock.js:42-54`) is an O(n) scan on every firing; a binary heap would make `advance()` scale, though it is not the hotspot at 16 timers.

## Tradeoff

The seal digest is the contract behind `verifyTrace()` (`src/trace.js:8-38`) and the CLI `chronofold seal/verify` (`src/cli.js:22-31`). A rewrite must be bit-identical or previously recorded traces stop verifying — there is no version field in the digest format, so changing it is a breaking change requiring a new seal version. Streaming bytes without an array removes an allocation but makes the encoding loop less readable and easy to get wrong around surrogate pairs. The timer-order cache adds state that must be invalidated on every mutation path; a single missed invalidation would produce a silently wrong seal, which is worse than being slow. The heap would change timer iteration order unless the `seq` tie-break at `src/clock.js:103-105` is preserved exactly.
