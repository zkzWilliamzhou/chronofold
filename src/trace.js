import { createClock } from './clock.js';
import { fnv1a64Hex } from './fnv.js';

export function sealTrace(operations) {
  return fnv1a64Hex(JSON.stringify(operations));
}

export function verifyTrace(clock, operations, expectedSeal) {
  const state = clock.snapshot();
  const replay = createClock({ now: state.origin, seed: state.seed });
  for (const entry of operations) {
    // Accept both the CLI's tuple form [op, arg] and the object form produced
    // by clock.record() / clock.trace() ({ op, arg, now }).
    let op;
    let arg;
    if (Array.isArray(entry)) {
      [op, arg] = entry;
    } else if (entry && typeof entry === 'object') {
      ({ op, arg } = entry);
    }
    switch (op) {
      case 'advance':
        replay.advance(arg);
        break;
      case 'tick':
        replay.tick(arg);
        break;
      case 'nextTimer':
        replay.nextTimer();
        break;
      case 'runAll':
        replay.runAll();
        break;
      case 'checkpoint':
        replay.checkpoint(arg);
        break;
      case 'rewind':
        replay.rewind(arg);
        break;
      default:
        throw new RangeError(`Chronofold: unknown operation ${String(op)}`);
    }
  }
  const actual = replay.seal();
  return { ok: actual === expectedSeal, actual, expected: expectedSeal };
}
