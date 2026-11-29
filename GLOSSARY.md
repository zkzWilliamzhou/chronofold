# Chronofold Glossary
- **Clock** — The controller that owns virtual time, the timer queue and the random stream.
- **Virtual Time** — The clock's monotonically-controlled millisecond value, independent of the host clock.
- **Checkpoint** — A named snapshot of virtual time, the pending timer queue and the PRNG state.
- **Rewind** — Restoring the Clock to a Checkpoint, including re-armed timers.
- **Seal** — A deterministic digest of the Clock's canonical state, used to verify a replay.
- **Trace** — An ordered list of Clock operations used for replay verification.
- **Stream** — The seeded pseudo-random sequence owned by the Clock.
