# Chronofold — Security Review

## Scope

Reviewed for version 0.1.0 (`package.json`): `src/index.js`, `src/clock.js`, `src/prng.js`, `src/fnv.js`, `src/trace.js`, `src/cli.js`, and `PLAN.md`. ESM only, Node >= 20, zero runtime dependencies. Not reviewed: tests, README.

The library creates a deterministic clock that patches `Date`, `setTimeout`, `clearTimeout`, `setInterval`, `clearInterval`, `performance.now`, and `Math.random` in `globalThis`, supports checkpoints/rewind/snapshots, seals traces with FNV-1a, verifies replayed operation lists, and exposes `chronofold seal|verify` CLI commands that read a trace JSON from a caller-supplied path.

## Threat model

**Trusted:** the test suite that creates a clock and supplies `now`, `seed`, trace operations, snapshots, and timer callbacks. Callbacks are application code and are assumed cooperative.

**Untrusted:** a trace file passed to the CLI, a snapshot/trace passed to public `restore()`, `checkpoint()`, `seal()`, `sealTrace()`, or `verifyTrace()` from outside the test harness, and any global state owned by other code in the same realm.

**Attacker goals considered:** leave globals patched after a failure; weaken randomness for other code in the process; grow memory without bound through timers/checkpoints/traces; stall the event loop with unbounded replay; make validation throw on a malformed snapshot.

**What this library does NOT protect against:**

- It is a **test utility**, not a sandbox or a production-safe clock. `install()` mutates process-wide globals (`clock.js:192-257`); any code in the realm observes the faked time and PRNG. Installing it in a production process can weaken anything relying on real time or unpredictable randomness (tokens, expiry checks, scheduling). **Every `install()` must be paired with `uninstall()` — preferably in a `finally` block — because teardown is never automatic.**
- It does not patch microtasks or the event loop and does not make async code synchronous (`PLAN.md:20`). Timer callbacks are ordinary functions: a callback that blocks (infinite loop, sync I/O) cannot be interrupted; there is no per-callback timeout.
- `seal()`/`sealTrace()`/`fnv1a64Hex()` use non-cryptographic FNV-1a (`fnv.js:1-3,34-39`; `trace.js:4-6`). Seals detect accidental drift, not forgery.
- `uninstall()` restores saved values blindly from a LIFO stack (`clock.js:259-274`); it does not check whether unrelated code re-patched a global after `install()`. There is no automatic teardown on throw.

## Findings

| ID | Severity | Location | Risk | Mitigation status |
|---|---|---|---|---|
| CF-01 | High | `src/clock.js:192-257` (global writes at 230-253) and 259-274 (restoration) | `install()` overwrites seven+ globals including `Math.random` (253) and `Date` (240). If a test throws, or a caller installs in production and never uninstalls, the entire process runs with deterministic time/randomness. `uninstall()` blindly overwrites whatever is currently installed, clobbering unrelated patches. | **Partial** — originals/descriptors are saved exactly (193-201,227-237) and nested installs unwind LIFO (16,255,260); no test-only guard or automatic teardown. |
| CF-02 | Medium | `src/clock.js:26-40,243-252` | Every `schedule()` stores the callback in the `callbacks` Map (28-29), but nothing ever deletes entries — not firing, not `clearTimeout`/`clearInterval` (243-252), not `applySnapshot` (134-147). A long-lived clock accumulates callbacks without bound. | **Unmitigated** |
| CF-03 | Medium | `src/clock.js:184-186,154-163,108-127` | `record()` appends to `traceLog` with no cap (184-186); each `checkpoint()` stores a full `snapshot()` including a copy of the entire trace (154-156,125). Unbounded trace/checkpoint growth exhausts memory. | **Unmitigated** |
| CF-04 | Medium | `src/prng.js:65-71` | `sealStream(seed, n)` loops `n` times with `n` derived from caller input via `Math.trunc(Number(n) || 0)` (67) and no upper bound. A large `n` causes CPU/memory exhaustion. | **Unmitigated** |
| CF-05 | Medium | `src/clock.js:56-72,92-100` | `MAX_FIRINGS = 100000` caps firings per `fireDue` call and makes `runAll()` throw when the budget is exhausted (61-63,97), but 100 000 synchronous callbacks can still stall the event loop, and a single blocking callback cannot be interrupted. | **Partial** — firing budget only; no timeout. |
| CF-06 | Low | `src/clock.js:129-152`, `src/prng.js:51-56` | `applySnapshot()`/`restore()` trusts caller-supplied state: `for (const timer of state.timers)` (135) has no `Array.isArray` guard, and `prng.restore()` coerces words with `>>> 0` (55), which throws on hostile objects. A malformed snapshot raises instead of being rejected cleanly. | **Partial** — `timer.args` is guarded (145) and numeric fields use `Number(x) || 0` (130-132). |
| CF-07 | Low | `src/cli.js:22,35-40` | Arbitrary file path from `argv`; `readFileSync`/`JSON.parse` errors are caught at top level but `error.message` (which may include a path) is printed (38). No size cap on the trace file. | **Partial** — top-level `try/catch` prevents an uncaught crash. |
| CF-08 | Informational | `src/trace.js:4-6`, `src/fnv.js:34-39` | Seals are FNV-1a digests; `verifyTrace()` compares strings (`trace.js:36-37`). Suitable for drift detection, not integrity or authentication. | **N/A** — by design. |

## Mitigations actually present in the code

- **Exact global restoration:** `install()` saves original references plus the own `performance.now` descriptor and `hadOwn` flag (`clock.js:193-201,227-237`); `uninstall()` restores them and deletes `now` when it was inherited (259-274).
- **Nested installs:** an `installStack` (16) allows LIFO unwinding (255,260), so balanced install/uninstall pairs restore the original globals in order.
- **Preserved Date semantics:** `PatchedDate` keeps `NativeDate.prototype`, `name`, `parse`, and `UTC` (`clock.js:212-216`).
- **Firing budget:** `MAX_FIRINGS = 100000` with a `RangeError` when exceeded (`clock.js:4,61-63`); `advance()` rejects non-finite deltas (74-79); `toDelay()` clamps negative/NaN delays to 0 (21-24).
- **Callback fallback:** non-function callbacks become `noop` (`clock.js:5,29`), so malformed timer input does not throw at fire time.
- **Snapshot hygiene:** snapshots contain plain data copies with `args` spread (`clock.js:108-127`); `applySnapshot` guards `timer.args` with `Array.isArray` (145); PRNG state requires exactly four words (`prng.js:52-54`).
- **CLI containment:** all errors are caught and reported via `error.message` with `process.exitCode = 1` (`cli.js:35-40`); `trace.operations` is type-checked before replay (24).

## Residual risks

CF-01 is the dominant concern: global patching is unconditional and persists until `uninstall()`, which is not automatic and can clobber other code. Never install this clock in a process where real time or cryptographic randomness matters. CF-02/CF-03 allow unbounded memory growth in long-running clocks, CF-04 permits caller-driven CPU exhaustion, and CF-05 means the firing budget does not protect against a blocking callback or a very long synchronous batch. Untrusted snapshots may raise (CF-06), and CLI diagnostics may disclose paths (CF-07). Seals are not integrity checks (CF-08).

## Reporting

Please report suspected vulnerabilities privately through this repository's private security-advisory / vulnerability-reporting facility, or via the maintainer contact published with the repository. Do not open a public issue for an exploitable bug. Include the affected version, a minimal reproduction (trace JSON or snapshot), Node version, and the impact you observed.
