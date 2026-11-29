import test from 'node:test';
import assert from 'node:assert/strict';
import { createClock } from '../src/clock.js';
import { sealTrace, verifyTrace } from '../src/trace.js';

test('sealTrace is a deterministic canonical digest of an operation list', () => {
  const operations = [
    ['advance', 10],
    ['tick', 5],
    ['nextTimer'],
    ['runAll']
  ];
  const seal = sealTrace(operations);

  assert.match(seal, /^[0-9a-f]{16}$/);
  assert.strictEqual(seal, sealTrace(operations));
  assert.strictEqual(seal, sealTrace([...operations]));
  assert.notStrictEqual(seal, sealTrace([...operations].reverse()));
  assert.notStrictEqual(seal, sealTrace([['advance', 11], ...operations.slice(1)]));
  assert.notStrictEqual(seal, sealTrace([...operations, ['tick', 1]]));
  assert.notStrictEqual(seal, sealTrace([]));
  assert.match(sealTrace([]), /^[0-9a-f]{16}$/);
});

test('verifyTrace accepts a matching seal', () => {
  const clock = createClock({ now: 100, seed: 42 });
  const operations = [
    ['advance', 10],
    ['tick', 5],
    ['advance', 20]
  ];
  const seal = verifyTrace(clock, operations, null).actual;

  assert.match(seal, /^[0-9a-f]{16}$/);
  assert.deepEqual(verifyTrace(clock, operations, seal), {
    ok: true,
    actual: seal,
    expected: seal
  });
});

test('verifyTrace replays from the caller origin and seed, not its current time', () => {
  const caller = createClock({ now: 0, seed: 1 });
  caller.advance(1000); // caller time is far ahead of the replay origin

  const operations = [
    ['advance', 10],
    ['checkpoint', 'cp'],
    ['advance', 5],
    ['rewind', 'cp'],
    ['tick', 2]
  ];
  const replaySeal = verifyTrace(caller, operations, null).actual;

  const real = createClock({ now: 0, seed: 1 });
  real.advance(10);
  real.checkpoint('cp');
  real.advance(5);
  real.rewind('cp');
  real.tick(2);

  assert.strictEqual(replaySeal, real.seal());
  assert.deepEqual(verifyTrace(caller, operations, replaySeal), {
    ok: true,
    actual: replaySeal,
    expected: replaySeal
  });
});

test('verifyTrace accepts object-form entries produced by clock.trace()', () => {
  const clock = createClock({ now: 20, seed: 'obj-trace' });
  const tuples = [
    ['advance', 5],
    ['tick', 3]
  ];
  const objects = [
    { op: 'advance', arg: 5, now: 20 },
    { op: 'tick', arg: 3, now: 25 }
  ];
  const seal = verifyTrace(clock, tuples, null).actual;
  assert.deepEqual(verifyTrace(clock, objects, seal), {
    ok: true,
    actual: seal,
    expected: seal
  });
});

test('verifyTrace reports a seal mismatch', () => {
  const clock = createClock({ now: 0, seed: 5 });
  const operations = [
    ['tick', 7],
    ['runAll']
  ];
  const seal = verifyTrace(clock, operations, null).actual;
  const wrong = seal === '0000000000000000' ? 'ffffffffffffffff' : '0000000000000000';

  const result = verifyTrace(clock, operations, wrong);
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.actual, seal);
  assert.strictEqual(result.expected, wrong);
  assert.notStrictEqual(result.actual, result.expected);
});

test('verifyTrace throws RangeError for unknown operations', () => {
  const clock = createClock();
  assert.throws(
    () => verifyTrace(clock, [['bogus', 1]], null),
    (error) => error instanceof RangeError && /unknown operation/.test(error.message)
  );
  assert.throws(() => verifyTrace(clock, [[]], null), RangeError);
  assert.throws(() => verifyTrace(clock, ['advance'], null), RangeError);
  assert.throws(() => verifyTrace(clock, [['rewind', 'never-checkpointed']], null), RangeError);
});

test('verifyTrace does not mutate the caller clock', () => {
  const clock = createClock({ now: 250, seed: 'keep' });
  clock.install();
  try {
    setTimeout(() => {}, 30);
    Math.random();
    clock.advance(5);
    clock.checkpoint('cp');
  } finally {
    clock.uninstall();
  }

  const before = clock.snapshot();
  const sealBefore = clock.seal();
  verifyTrace(
    clock,
    [
      ['advance', 10],
      ['tick', 5],
      ['runAll'],
      ['checkpoint', 'local'],
      ['rewind', 'local']
    ],
    null
  );

  assert.deepEqual(clock.snapshot(), before);
  assert.strictEqual(clock.seal(), sealBefore);
  assert.deepEqual(clock.trace(), []);
});
