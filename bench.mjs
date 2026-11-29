#!/usr/bin/env node
// Chronofold hot-path benchmark. Run with: node bench.mjs
import { performance } from 'node:perf_hooks';
import { createPrng, createClock } from './src/index.js';

// Clock installation patches globalThis.performance.now; keep the native timer.
const now = performance.now.bind(performance);

const DRAW_ITERATIONS = 100_000;
const TIMER_ITERATIONS = 10_000;
const TIMER_COUNT = 16;

let sink;

function measure(label, iterations, fn) {
  const warmup = Math.min(1000, Math.max(1, Math.floor(iterations / 20)));
  for (let i = 0; i < warmup; i++) sink = fn(i);
  const start = now();
  for (let i = 0; i < iterations; i++) sink = fn(i);
  const elapsed = now() - start;
  const meanMs = elapsed / iterations;
  console.log(
    `${label.padEnd(22)} iterations=${String(iterations).padStart(6)} ` +
      `total=${elapsed.toFixed(2)}ms mean/ms=${meanMs.toFixed(6)} ops/sec=${(1000 / meanMs).toFixed(0)}`,
  );
  return { label, iterations, elapsed, meanMs };
}

const prng = createPrng('chronofold-bench-seed');
measure('prng.next()', DRAW_ITERATIONS, () => prng.next());

// Real timer queue: intervals are registered through the patched globals, then
// installed globals are restored before any measurement takes place.
const clock = createClock({ now: 1_000, seed: 'chronofold-bench-seed' });
clock.install();
for (let i = 1; i <= TIMER_COUNT; i++) setInterval(() => {}, i * 7);
clock.uninstall();

measure('clock.advance(1)', TIMER_ITERATIONS, () => clock.advance(1));
measure('clock.seal()', TIMER_ITERATIONS, () => clock.seal());

if (typeof sink !== 'number' && typeof sink !== 'string') {
  throw new Error('unexpected benchmark sink');
}
