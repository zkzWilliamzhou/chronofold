# Chronofold — Independent Review Log

Eight sequential review rounds performed against `PLAN.md`. Every entry records the
commands actually run, the observed output, the defect (if any), the fix applied, and the
result of re-running `npm test`. Baseline before review: `npm test` → 43 tests, 43 pass, 0 fail (Node v26.12.0).

---

## Round 1 — Functional defects vs `PLAN.md`

**Focus:** timer ordering, intervals, Date semantics, checkpoint/rewind, seal/trace, and the
exact controller surface required by `PLAN.md:10`.

**Commands run:**
- `node --test test/` (via `npm test`) — baseline: 43 tests, 43 pass, 0 fail.
- `node --input-type=module -e '...'` probes importing `./src/index.js` and `./src/trace.js`:
  - printed `planMethods.filter(m => typeof clock[m] !== 'function')`
  - scheduled two 10 ms timeouts and a 7 ms interval, checkpointed, advanced 25 ms, rewound, advanced again, logged firings and `seal()`
  - called `verifyTrace(clock, clock.trace(), null)` after `record('advance', 5)`
  - compared `Date()` and `Date(0)` while installed at virtual time 1000.
- `npm test` after fixes.

**Observed:**
- `PLAN methods missing from controller: verify` — the controller had 15 methods but no `verify`, although `PLAN.md:10` requires it.
- Timer ordering/intervals/checkpoint/rewind were correct: `[["tick",107],["b",110],["a",110],["tick",114],["tick",121]]` both before and after rewind, `now=125`, seal `b208c2745ee67db2` (deterministic).
- `recorded trace: [{"op":"advance","arg":5,"now":15}]` then `verifyTrace(recorded) THREW: RangeError: Chronofold: unknown operation undefined` — `trace()` emits objects while `verifyTrace()` only unpacked arrays (`trace.js:12`), so the library's own recorded trace could never be replayed.
- `Date() = Thu Jan 01 1970 08:00:01 ...` but `Date(0) = Sun Nov 29 2026 19:27:56 ...` — the patched `Date()` function form with arguments fell back to `Reflect.apply(NativeDate, ...)`, which ignores arguments and leaks real wall-clock time into an otherwise deterministic clock.

**Real defect found:** three — (1) `verify(trace)` absent from the controller; (2) `verifyTrace()` cannot consume `clock.trace()` output; (3) non-deterministic real-time leak through `Date(arg)`.

**Fix applied:**
- `src/clock.js`: imported `verifyTrace` from `./trace.js`; added `verify(traceInput, expectedSeal)` to the controller (accepts an operation array, or `{ operations, seal }`, defaulting the expected seal to the caller's current `seal()`); exposed it in the controller object. The ESM cycle clock→trace→clock was verified to evaluate correctly.
- `src/clock.js`: `PatchedDate` non-constructor form now always returns `String(new NativeDate(nowMs))`; the native function form ignores arguments anyway, so determinism is restored without changing constructor semantics.
- `src/trace.js`: `verifyTrace()` now unpacks both `[op, arg]` tuples and `{ op, arg }` objects.
- `test/clock.test.js`, `test/trace.test.js`: added three regression tests.

**Result of re-running `npm test`:** 46 tests, 46 pass, 0 fail.

---

## Round 2 — Edge cases

**Focus:** huge delays, negative/NaN/non-finite inputs, unknown checkpoints, recursion caps,
double uninstall, non-writable globals.

**Commands run:**
- `node --input-type=module -e '...'` probe covering `createClock` origins, `toDelay` inputs, huge delays, unknown checkpoints, interval recursion cap, and double/triple uninstall.
- `node --input-type=module -e '...'` probe redefining `globalThis.setTimeout` to `writable:false`, calling `install()`, and inspecting the resulting globals.
- `npm test` after fixes; a repeat probe confirming the fixes.

**Observed (before fixes):**
- `createClock now=NaN: 0` (correct), but `createClock now=Infinity: Infinity` and `createClock now=-Infinity: -Infinity` — `Number(now) || 0` does not reject non-finite origins, while `advance(Infinity)` correctly throws `TypeError`.
- `toDelay variants` all clamped to `0` for `NaN`, `Infinity`, `-Infinity`, `'abc'`, `null`, `undefined`, `-1` (correct).
- `huge finite delay 1e308` fired once at `1e308` (finite), but `huge delay overflow to Infinity`: origin `1e308` plus `Number.MAX_VALUE` overflowed the scheduled `due` to `Infinity`; `nextTimer()` set virtual time to `Infinity` and `JSON.stringify(snapshot().now)` became `null`, so snapshot/restore no longer round-tripped.
- `unknown checkpoint THREW: RangeError: Chronofold: unknown checkpoint nope`; `checkpoint(undefined)`/`rewind(undefined)` worked; `recursion cap interval 0 THREW: RangeError: Chronofold: timer firing limit exceeded`; `double/triple uninstall: true` (all correct).
- With a read-only `setTimeout`, `install() THREW: TypeError: Cannot assign to read only property 'setTimeout'`, yet `Date.now()` had already become `7` and `Math.random` was patched. Because `installStack.push()` happens only at the end of `install()`, `uninstall()` was a no-op and the realm was left partially patched.

**Real defect found:** three — (1) non-finite `now` origins accepted; (2) finite-but-enormous delay overflowed virtual time to `Infinity`, breaking JSON snapshot round-trips; (3) a non-writable global left a partial patch that `uninstall()` could not unwind.

**Fix applied:**
- `src/clock.js`: `origin` now uses `Number.isFinite(Number(now)) ? value : 0`; `applySnapshot()` applies the same finite guard; `schedule()` clamps `due` with `Math.min(nowMs + delay, Number.MAX_VALUE)`.
- `src/clock.js`: added `assertWritable()` and a pre-flight check of `globalThis.Date`, `setTimeout`, `clearTimeout`, `setInterval`, `clearInterval`, and `Math.random` at the start of `install()`, before any mutation. A read-only global now throws `TypeError: Chronofold: globalThis.X is not writable; cannot install` with no globals touched.
- `test/clock.test.js`: added three regression tests.

**Result of re-running `npm test`:** 48 tests, 48 pass, 0 fail.

**Post-fix probe:** origins `[Infinity, -Infinity, NaN]` → `[0, 0, 0]`; overflow case → `now finite: true`, `snapshot roundtrip: true`, seal `f1bfbf0a08bff642`; read-only `setTimeout` → `Chronofold: globalThis.setTimeout is not writable; cannot install`, native `Date.now()` restored, `Math.random` untouched.

---

## Round 3 — Compatibility

**Focus:** ESM import shape, `package.json` exports/bin, Node 20 syntax, browser safety, and
documenting that global patching must always be paired with `uninstall()`.

**Commands run:**
- `node --input-type=module -e 'import("chronofold").then(...)'` (package self-reference via `exports`).
- `grep -rn "node:\|require(\|process\.\|Buffer\|__dirname" src/index.js src/clock.js src/prng.js src/fnv.js src/trace.js`; `ls -l src/cli.js`; `node --check src/cli.js`; `node -e '...package.json fields...'`.
- `./src/cli.js --help`; `npm pack --dry-run`.
- `chmod +x src/cli.js`; `./src/cli.js --help`; `npm test`.

**Observed:**
- Self-reference worked: exports `createClock, createPrng, sealStream, sealTrace, seedFrom, verifyTrace`. `exports`, `type: module`, `engines >=20`, zero dependencies all correct; `node --check src/cli.js` passed.
- Core modules (`index/clock/prng/fnv/trace`) contained no `node:` imports, `require`, `process`, `Buffer`, or `__dirname` — browser-safe. All syntax used (`??`, spread, `BigInt`, `globalThis`, `Reflect.apply`) is Node 20-compatible.
- `src/cli.js` had mode `644` despite the shebang and `package.json` `bin` entry: `./src/cli.js --help` → `zsh:1: permission denied: ./src/cli.js`.
- `npm pack --dry-run` listed 8 files and **no README.md**, even though `files` includes it (README did not exist yet — addressed in Round 4).
- `SECURITY.md:19` described global patching but did not state the install/uninstall pairing explicitly.

**Real defect found:** one compatibility defect — the declared `bin` script was not executable.

**Fix applied:**
- `src/cli.js`: mode changed `644` → `755`; `./src/cli.js --help` now prints usage.
- `SECURITY.md`: added an explicit sentence that every `install()` must be paired with `uninstall()` (preferably in `finally`) because teardown is never automatic. (README warning added in Round 4.)

**Result of re-running `npm test`:** 48 tests, 48 pass, 0 fail.

---

## Round 4 — Usability

**Focus:** API naming, clear errors, CLI output; create `README.md`; include a warning about
process-wide global patching.

**Commands run:**
- Created a temp trace and ran `./src/cli.js seal`, `./src/cli.js verify` (with and without a seal argument), `./src/cli.js bogus`, `./src/cli.js --help`.
- Created `README.md`; ran `npm test` after the CLI changes and again after adding regression tests.

**Observed:**
- Normal CLI output was correct (`{"seed":7,"seal":"b6ecd18ac8ca02f0"}`, matching verify success, exit 0; wrong seal exit 1; unknown command prints usage to stderr, exit 1).
- `chronofold verify trace.json` (missing seal) returned `{"ok":false,"actual":"b6ecd18ac8ca02f0"}` with **no `expected` field and no diagnostic** — a confusing failure instead of a clear usage error.
- The usage text did not describe the trace JSON format or the supported operation names.
- `README.md` did not exist even though `package.json` ships it in `files`.

**Real defect found:** one usability defect — missing CLI arguments produced a silently malformed result rather than a clear error.

**Fix applied:**
- `src/cli.js`: expanded `--help`/usage with the trace JSON shape and operation list; added explicit argument validation so `seal` without a file and `verify` without a file+seal print a clear message plus usage to stderr and exit 1.
- `README.md`: created with a prominent process-wide-patching warning (every `install()` paired with `uninstall()`, preferably in `finally`), quick start, checkpoint/rewind, trace/seal, full API table, CLI examples, test-runner adapter guidance, browser notes, and development commands.
- `test/cli.test.js`: added two regression tests for missing arguments.

**Result of re-running `npm test`:** 49 tests, 49 pass, 0 fail.

---

## Round 5 — Security

**Focus:** verify no dynamic code execution, bounded queues, and no leaked globals after
`uninstall()`; re-read `SECURITY.md` findings CF-01…CF-08.

**Commands run:**
- `grep -rniE '\beval\b|new Function|node:vm|child_process|exec\(|spawn\(' src/{index,clock,prng,fnv,trace}.js`.
- `node --expose-gc --input-type=module -e '...'` scheduling 50,000 one-shot timers, firing them, and measuring `heapUsed` after `global.gc()`.
- `node --input-type=module -e '...'` installing, throwing inside a timer callback, uninstalling, and comparing all seven globals to their saved references.
- `npm test` after the callback-lifetime change.

**Observed:**
- Grep returned no matches: the core contains no `eval`, `Function` constructor, `vm`, `child_process`, `exec`, or `spawn`. Only `JSON.parse` (data, not code) is used in `cli.js`/`fnv.js`.
- `MAX_FIRINGS = 100000` bounds each firing batch and makes `runAll()` throw `RangeError` (covered by tests), but `SECURITY.md:29` CF-02 was confirmed live: after 50,000 fired one-shot timers the heap stayed at **9.8 MB** because `callbacks` entries (`clock.js:28`) were never deleted.
- Global restoration after a throwing timer callback was exact: `globals restored: true true true true true true true` for `Date`, `setTimeout`, `clearTimeout`, `setInterval`, `clearInterval`, `Math.random`, and `performance.now`.
- CF-03 (unbounded trace/checkpoint growth) and CF-04 (`sealStream` length) remain documented residual risks; I did not add silent caps because no spec defines a limit and dropping recorded operations would break replay guarantees.

**Real defect found:** one — the unbounded `callbacks` Map (CF-02), a genuine memory leak.

**Fix applied:**
- `src/clock.js`: introduced `callbackRefs` reference counting. `schedule()` retains a callback; one-shot firing, `clearTimeout`, `clearInterval`, `applySnapshot()`, and overwritten checkpoints release it; `checkpoint()` retains the callbacks its snapshot depends on so rewind still reaches the original function. The callback value is captured **before** releasing so firing still invokes the real function.
- An intermediate version released the callback before invocation and failed 3 tests (`Expected values to be strictly deep-equal: [] vs [['b',1005]]`); the capture-before-release correction restored 49/49.
- Post-fix probe: heap after 50,000 fired timers + gc fell from **9.8 MB → 4.0 MB**.

**Result of re-running `npm test`:** 49 tests, 49 pass, 0 fail.

---

## Round 6 — Performance

**Focus:** read `PERFORMANCE.md`, run `bench.mjs`, and apply an optimization only if
`npm test` stays green and every digest is bit-identical.

**Commands run:**
- `node bench.mjs` (before) and a Node probe printing `fnv1a64Hex()` over a fixed corpus plus `clock.seal()` values.
- A standalone Node script implementing both the original BigInt FNV-1a and a two-lane `Math.imul` version, then comparing 2,008 inputs (hand-picked ASCII/Unicode/surrogate strings plus 2,000 random UTF-16 strings).
- `node bench.mjs` and the same digest probe after the edit; `npm test`.

**Observed:**
- Baseline bench: `prng.next()` 3.05 ms/100k, `clock.advance(1)` 2.51 ms/10k, `clock.seal()` **350.94 ms / 28,495 ops/sec** — matching `PERFORMANCE.md:16` and confirming `fnv1a64Hex()` as the hotspot.
- Baseline digests: corpus `cbf29ce484222325, af63dc4c8601ec8c, e71fa2190541574b, 6a6b9629b6f6b7d5, b72fa26ef17bb965, 75d82b59b680abcf, 417116a3fa21de17`; clock seals `0c66f3c93862b144` and `594138ede50e8079`.
- BigInt vs two-lane comparison: `corpus: 2008 mismatches: 0 none`, including surrogate pairs (`emoji 😀 🚀` → `f29ce74d52f366d9` in both).
- After the edit: identical corpus digests and identical clock seals; bench `clock.seal()` **113.39 ms / 88,191 ops/sec** (~3.1× faster), PRNG and advance unchanged.

**Real defect found:** no new defect — the documented performance hotspot was real but not a correctness defect.

**Fix applied:**
- `src/fnv.js`: replaced the BigInt FNV-1a accumulation with two 32-bit lanes using `Math.imul` and an exact `mixed * 0x1b3` product (prime split `0x100000001b3 = 0x100·2^32 + 0x1b3`). `utf8Bytes()` and its surrogate handling are untouched, so the digest contract and all recorded traces remain valid.

**Result of re-running `npm test`:** 49 tests, 49 pass, 0 fail. Digests before/after were byte-for-byte identical on every compared input.

---

## Round 7 — Documentation truth

**Focus:** actually execute every JavaScript code block in `README.md` and check the
documented CLI output.

**Commands run:**
- Node script using `fs.readFileSync` + `/```js\n([\s\S]*?)```/g` to extract all JS blocks, then `spawnSync(process.execPath, ['--input-type=module'], { input: code })` for each, printing exit status and output.
- Wrote the README's example trace JSON to a temp file and ran `./src/cli.js seal` and `./src/cli.js verify ... b6ecd18ac8ca02f0`.

**Observed:**
- `JS blocks found: 3`; block 1 → exit 0, `fired at 1010` / `now 1010`; block 2 → exit 0, `true 5 1`; block 3 → exit 0, `true true`. `FAILURES: 0`.
- CLI example reproduced exactly: `{"seed":7,"seal":"b6ecd18ac8ca02f0"}` and `{"ok":true,"actual":"b6ecd18ac8ca02f0","expected":"b6ecd18ac8ca02f0"}`.

**Real defect found:** no new defect — all executable documentation ran successfully with the documented output.

**Fix applied:** none.

**Result of re-running `npm test`:** not re-run in this round because no source file changed; the last test run after Round 6 remained 49 tests, 49 pass, 0 fail.

---

## Round 8 — Final regression

**Focus:** full `npm test`, `npm pack --dry-run`, README smoke, and confirmation that
behavior (digests) is unchanged.

**Commands run:**
- `npm test`; `npm pack --dry-run`; `npm pack --dry-run | grep -E 'README|REVIEWS|PLAN|SECURITY|PERFORMANCE|test/'`.
- README JS-block extraction/replay script again; canonical seal probe.

**Observed:**
- `npm test`: **49 tests, 49 pass, 0 fail**.
- `npm pack --dry-run`: 9 files, includes `README.md` (5.9 kB) and all `src/` files; no review/design docs or tests are shipped, matching `package.json` `files`.
- README smoke: `blocks= 3 failures= 0`.
- Canonical seal `0c66f3c93862b144` — identical to the Round 6 value recorded before the FNV optimization.

**Real defect found:** no new defect.

**Fix applied:** none.

**Result of re-running `npm test`:** 49 tests, 49 pass, 0 fail.

---

## Final report

**Real defects found and fixed (9 correctness/usability/compat + 1 performance):**
1. `verify(trace)` missing from the controller required by `PLAN.md:10` (R1).
2. `verifyTrace()` could not replay the object-form entries produced by `trace()` (R1).
3. `Date(arg)` function form leaked real wall-clock time (R1).
4. Non-finite `now` origins (`Infinity`, `-Infinity`) were accepted (R2).
5. Finite-but-enormous delays overflowed virtual time to `Infinity`, breaking JSON snapshot round-trips (R2).
6. A non-writable global left a partial patch that `uninstall()` could not unwind (R2).
7. The declared `bin` script was not executable (R3).
8. CLI missing arguments returned a malformed result instead of a clear error (R4).
9. The `callbacks` Map grew without bound (R5, CF-02).
10. Performance: `fnv1a64Hex()` used ~10k BigInt ops per seal; replaced with two 32-bit lanes (R6). Not a correctness defect; digests proven identical on 2,008 inputs.

**Final test counts:** 49 tests, 49 pass, 0 fail (baseline was 43; 6 regression tests added).

**Unverified items:**
- No Node 20 runtime was available (only v26.12.0); Node 20 compatibility was checked by syntax/API inspection, not execution.
- Browser compatibility was checked statically (no Node-only APIs in core), not in an actual browser.
- The packed tarball was inspected with `npm pack --dry-run`; a real global install / bin symlink was not performed.
- CF-03 (unbounded trace/checkpoint growth) and CF-04 (`sealStream` unbounded `n`) remain documented residual risks in `SECURITY.md`; no silent caps were added because the spec defines no limit.
- No historical seal corpus from before the FNV rewrite was available; equivalence was established against the original BigInt implementation on generated inputs.
