import { fnv1a64Hex } from './fnv.js';

export function seedFrom(value) {
  const text = String(value);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function expand(seed) {
  let x = seed >>> 0;
  return function word() {
    x = (x + 0x9e3779b9) | 0;
    let z = x;
    z = Math.imul(z ^ (z >>> 16), 0x21f0aaad);
    z = Math.imul(z ^ (z >>> 15), 0x735a2d97);
    return (z ^ (z >>> 15)) >>> 0;
  };
}

export function createPrng(seed) {
  const word = expand(seedFrom(seed));
  let a = word();
  let b = word();
  let c = word();
  let d = word();

  function next() {
    a >>>= 0;
    b >>>= 0;
    c >>>= 0;
    d >>>= 0;
    let t = (a + b) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    d = (d + 1) | 0;
    t = (t + d) | 0;
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  }

  return {
    next,
    state() {
      return [a >>> 0, b >>> 0, c >>> 0, d >>> 0];
    },
    restore(state) {
      if (!Array.isArray(state) || state.length !== 4) {
        throw new RangeError('PRNG state must be an array of 4 uint32 words');
      }
      [a, b, c, d] = state.map((word) => word >>> 0);
    },
    clone() {
      const copy = createPrng(0);
      copy.restore([a >>> 0, b >>> 0, c >>> 0, d >>> 0]);
      return copy;
    }
  };
}

export function sealStream(seed, n) {
  const prng = createPrng(seed);
  const count = Math.max(0, Math.trunc(Number(n) || 0));
  const parts = [];
  for (let i = 0; i < count; i++) parts.push(String(prng.next()));
  return fnv1a64Hex(parts.join(','));
}
