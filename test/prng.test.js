import test from 'node:test';
import assert from 'node:assert/strict';
import { seedFrom, createPrng, sealStream } from '../src/prng.js';

function draw(prng, n) {
  const values = [];
  for (let i = 0; i < n; i++) values.push(prng.next());
  return values;
}

test('identical seeds produce identical streams', () => {
  const left = createPrng('chronofold');
  const right = createPrng('chronofold');
  assert.deepEqual(draw(left, 64), draw(right, 64));
  assert.deepEqual(createPrng(42).state(), createPrng(42).state());
  assert.deepEqual(draw(createPrng(''), 8), draw(createPrng(''), 8));
});

test('different seeds produce different streams', () => {
  assert.notDeepEqual(draw(createPrng('alpha'), 16), draw(createPrng('beta'), 16));
  assert.notDeepEqual(draw(createPrng(1), 8), draw(createPrng(2), 8));
  assert.notStrictEqual(seedFrom('alpha'), seedFrom('beta'));
  assert.notDeepEqual(createPrng(1).state(), createPrng(2).state());
});

test('seedFrom is a stable 32-bit unsigned hash', () => {
  const hash = seedFrom('chronofold');
  assert.strictEqual(hash, seedFrom('chronofold'));
  assert.ok(Number.isInteger(hash) && hash >= 0 && hash <= 0xffffffff);
  assert.strictEqual(typeof hash, 'number');
});

test('every generated value stays inside [0, 1)', () => {
  const prng = createPrng('range-check');
  for (let i = 0; i < 10000; i++) {
    const value = prng.next();
    assert.ok(value >= 0, `negative value at draw ${i}: ${value}`);
    assert.ok(value < 1, `value >= 1 at draw ${i}: ${value}`);
  }
});

test('restore replays the saved state exactly', () => {
  const prng = createPrng('stateful');
  draw(prng, 5);
  const state = prng.state();
  assert.ok(Array.isArray(state) && state.length === 4);
  const continuation = draw(prng, 7);

  prng.restore(state);
  assert.deepEqual(prng.state(), state);
  assert.deepEqual(draw(prng, 7), continuation);

  // A second restore keeps producing the same continuation.
  prng.restore(state);
  assert.deepEqual(draw(prng, 7), continuation);
});

test('restore rejects malformed state', () => {
  const prng = createPrng(1);
  assert.throws(() => prng.restore(null), RangeError);
  assert.throws(() => prng.restore([1, 2, 3]), RangeError);
  assert.throws(() => prng.restore({}), RangeError);
  assert.throws(() => prng.restore('abcd'), RangeError);
});

test('clone starts at the same state but advances independently', () => {
  const original = createPrng('clone-me');
  draw(original, 3);
  const clone = original.clone();

  assert.notStrictEqual(clone, original);
  assert.deepEqual(clone.state(), original.state());

  const expected = draw(original, 6);
  assert.deepEqual(draw(clone, 6), expected);
  assert.deepEqual(clone.state(), original.state());

  const stateAtSix = clone.state();
  const probe = original.clone(); // snapshot taken before either side advances again
  draw(clone, 10);
  assert.notDeepEqual(clone.state(), stateAtSix);
  assert.deepEqual(original.state(), stateAtSix, 'clone draws must not affect the original');
  assert.deepEqual(draw(original, 3), draw(probe, 3));
});

test('sealStream is deterministic and sensitive to seed and length', () => {
  const seal = sealStream('stream', 10);
  assert.match(seal, /^[0-9a-f]{16}$/);
  assert.strictEqual(seal, sealStream('stream', 10));
  assert.notStrictEqual(seal, sealStream('other', 10));
  assert.notStrictEqual(seal, sealStream('stream', 11));
  assert.notStrictEqual(seal, sealStream('stream', 9));

  // Zero/negative lengths hash the same canonical empty stream for any seed.
  assert.strictEqual(sealStream('a', 0), sealStream('b', 0));
  assert.strictEqual(sealStream('a', -3), sealStream('b', 0));
  assert.match(sealStream('a', 0), /^[0-9a-f]{16}$/);
});
