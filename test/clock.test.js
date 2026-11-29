import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createClock } from '../src/clock.js';
import { createPrng } from '../src/prng.js';

const saved = {
  Date: globalThis.Date,
  setTimeout: globalThis.setTimeout,
  clearTimeout: globalThis.clearTimeout,
  setInterval: globalThis.setInterval,
  clearInterval: globalThis.clearInterval,
  random: Math.random,
  perf: globalThis.performance,
  perfNow: globalThis.performance && globalThis.performance.now,
  perfHadOwn: globalThis.performance
    ? Object.prototype.hasOwnProperty.call(globalThis.performance, 'now')
    : false,
  perfOwn: globalThis.performance
    ? Object.getOwnPropertyDescriptor(globalThis.performance, 'now')
    : undefined
};

const installed = [];

function track(clock) {
  installed.push(clock);
  return clock;
}

function withClock(options, fn) {
  const clock = track(createClock(options));
  clock.install();
  try {
    return fn(clock);
  } finally {
    clock.uninstall();
  }
}

// Safety net: no clock is ever left installed when a test finishes, even on failure.
afterEach(() => {
  for (const clock of installed.splice(0).reverse()) {
    for (let i = 0; i < 5; i++) clock.uninstall();
  }
  globalThis.Date = saved.Date;
  globalThis.setTimeout = saved.setTimeout;
  globalThis.clearTimeout = saved.clearTimeout;
  globalThis.setInterval = saved.setInterval;
  globalThis.clearInterval = saved.clearInterval;
  Math.random = saved.random;
  globalThis.performance = saved.perf;
  if (saved.perf) {
    if (saved.perfHadOwn) {
      Object.defineProperty(saved.perf, 'now', saved.perfOwn);
    } else if (Object.prototype.hasOwnProperty.call(saved.perf, 'now')) {
      delete saved.perf.now;
    }
  }
});

test('install patches Date and Date.now to virtual time and restores them', () => {
  withClock({ now: 1000 }, (clock) => {
    assert.strictEqual(Date.now(), 1000);
    assert.strictEqual(new Date().getTime(), 1000);
    assert.strictEqual(Date(), String(new Date(1000)));
    assert.strictEqual(Date.name, 'Date');
    assert.strictEqual(Date.prototype, saved.Date.prototype);
    assert.strictEqual(Date.parse, saved.Date.parse);
    assert.strictEqual(Date.UTC, saved.Date.UTC);

    clock.advance(250);
    assert.strictEqual(Date.now(), 1250);
    assert.strictEqual(new Date().getTime(), 1250);
    assert.strictEqual(Date(), String(new Date(1250)));
  });

  assert.strictEqual(globalThis.Date, saved.Date);
  assert.strictEqual(Date.now, saved.Date.now);
  assert.strictEqual(Date.prototype, saved.Date.prototype);
});

test('explicit Date constructor arguments keep native semantics', () => {
  const iso = '2020-01-02T03:04:05.000Z';
  withClock({ now: 5000 }, (clock) => {
    assert.strictEqual(new Date(iso).getTime(), saved.Date.parse(iso));
    assert.strictEqual(new Date(0).getTime(), 0);
    const constructed = new Date(2020, 0, 2);
    assert.strictEqual(constructed.getFullYear(), 2020);
    assert.strictEqual(constructed.getMonth(), 0);
    assert.strictEqual(constructed.getDate(), 2);
    // Explicit arguments do not disturb the virtual clock.
    assert.strictEqual(Date.now(), 5000);
    assert.strictEqual(new Date().getTime(), 5000);
  });
});

test('Date() function form with arguments returns virtual time', () => {
  withClock({ now: 1234 }, () => {
    const expected = String(new saved.Date(1234));
    assert.strictEqual(Date(), expected);
    assert.strictEqual(Date(0), expected);
    assert.strictEqual(Date('2020-01-01'), expected);
  });
});

test('timers fire at their virtual due times in scheduling order', () => {
  withClock({ now: 1000 }, (clock) => {
    const log = [];
    setTimeout(() => log.push(['a', Date.now()]), 10);
    setTimeout(() => log.push(['b', Date.now()]), 5);
    setTimeout(() => log.push(['c', Date.now()]), 10);

    assert.strictEqual(clock.advance(5), 1);
    assert.deepEqual(log, [['b', 1005]]);
    assert.strictEqual(clock.now(), 1005);

    assert.strictEqual(clock.advance(5), 2);
    assert.deepEqual(log, [
      ['b', 1005],
      ['a', 1010],
      ['c', 1010]
    ]);
    assert.strictEqual(clock.now(), 1010);
    assert.strictEqual(clock.stats().pending, 0);
  });
});

test('zero, missing, negative and invalid delays schedule immediately', () => {
  withClock({ now: 10 }, (clock) => {
    let hits = 0;
    setTimeout(() => hits++, 0);
    setTimeout(() => hits++);
    setTimeout(() => hits++, -7);
    setTimeout(() => hits++, 'not-a-number');

    assert.strictEqual(clock.stats().pending, 4);
    assert.strictEqual(clock.tick(0), 4);
    assert.strictEqual(hits, 4);
    assert.strictEqual(clock.now(), 10);

    setTimeout(() => hits++, 0);
    assert.strictEqual(clock.advance(0), 1);
    assert.strictEqual(hits, 5);
    assert.strictEqual(clock.now(), 10);
  });
});

test('clearTimeout and clearInterval cancel pending timers', () => {
  withClock({ now: 0 }, (clock) => {
    let hits = 0;
    const timeout = setTimeout(() => hits++, 5);
    const interval = setInterval(() => hits++, 5);
    assert.strictEqual(clock.stats().pending, 2);

    clearTimeout(timeout);
    clearInterval(interval);
    assert.strictEqual(clock.stats().pending, 0);
    clock.advance(100);
    assert.strictEqual(hits, 0);

    // Either clearer can cancel either kind of handle.
    const otherTimeout = setTimeout(() => hits++, 5);
    clearInterval(otherTimeout);
    const otherInterval = setInterval(() => hits++, 5);
    clearTimeout(otherInterval);
    assert.strictEqual(clock.stats().pending, 0);
    clock.advance(100);
    assert.strictEqual(hits, 0);
  });
});

test('intervals reschedule relative to the actual fire time', () => {
  withClock({ now: 100 }, (clock) => {
    const seen = [];
    setInterval(() => seen.push(Date.now()), 10);

    assert.strictEqual(clock.advance(25), 2);
    assert.deepEqual(seen, [110, 120]);
    assert.strictEqual(clock.now(), 125);
    assert.strictEqual(clock.snapshot().timers[0].remaining, 5);

    assert.strictEqual(clock.nextTimer(), 1);
    assert.deepEqual(seen, [110, 120, 130]);
    assert.strictEqual(clock.now(), 130);
  });
});

test('timer handles are unique numbers', () => {
  withClock({}, (clock) => {
    const a = setTimeout(() => {}, 1);
    const b = setTimeout(() => {}, 1);
    const c = setInterval(() => {}, 1);

    for (const handle of [a, b, c]) {
      assert.strictEqual(typeof handle, 'number');
      assert.ok(Number.isInteger(handle) && handle > 0);
    }
    assert.strictEqual(new Set([a, b, c]).size, 3);

    clearTimeout(a);
    const d = setTimeout(() => {}, 1);
    assert.notStrictEqual(d, b);
    assert.notStrictEqual(d, c);
    assert.notStrictEqual(d, a);
    assert.strictEqual(clock.snapshot().timers.length, 3);
  });
});

test('timer callbacks run with undefined this and receive their arguments', () => {
  withClock({}, (clock) => {
    let callbackThis = 'not-called';
    setTimeout(function () {
      callbackThis = this;
    }, 0);

    const forwarded = [];
    setTimeout((...args) => forwarded.push(args), 1, 'alpha', 42, null);

    assert.strictEqual(clock.advance(1), 2);
    assert.strictEqual(callbackThis, undefined);
    assert.deepEqual(forwarded, [['alpha', 42, null]]);
  });
});

test('advance, tick, nextTimer and runAll return firing counts', () => {
  withClock({ now: 0 }, (clock) => {
    setTimeout(() => {}, 5);
    assert.strictEqual(clock.advance(10), 1);
    assert.strictEqual(clock.now(), 10);
    assert.strictEqual(clock.advance(3), 0);
    assert.strictEqual(clock.now(), 13);
    assert.strictEqual(clock.tick(2), 0);
    assert.strictEqual(clock.now(), 15);
    assert.strictEqual(clock.tick(), 0);
    assert.strictEqual(clock.now(), 15);
  });

  withClock({ now: 0 }, (clock) => {
    setTimeout(() => {}, 10);
    setTimeout(() => {}, 20);
    assert.strictEqual(clock.nextTimer(), 1);
    assert.strictEqual(clock.now(), 10);
    assert.strictEqual(clock.nextTimer(), 1);
    assert.strictEqual(clock.now(), 20);
    assert.strictEqual(clock.nextTimer(), 0);
    assert.strictEqual(clock.now(), 20);
  });

  withClock({ now: 0 }, (clock) => {
    setTimeout(() => {}, 5);
    setTimeout(() => {}, 10);
    setTimeout(() => {}, 15);
    assert.strictEqual(clock.runAll(), 3);
    assert.strictEqual(clock.now(), 15);
    assert.strictEqual(clock.stats().pending, 0);
    assert.strictEqual(clock.runAll(), 0);
  });
});

test('non-finite origin and overflowing delays keep virtual time finite', () => {
  assert.strictEqual(createClock({ now: Infinity }).now(), 0);
  assert.strictEqual(createClock({ now: -Infinity }).now(), 0);
  assert.strictEqual(createClock({ now: NaN }).now(), 0);

  const clock = track(createClock({ now: 1e308 }));
  clock.install();
  try {
    setTimeout(() => {}, Number.MAX_VALUE);
    assert.strictEqual(clock.nextTimer(), 1);
    assert.ok(Number.isFinite(clock.now()));
    assert.strictEqual(JSON.parse(JSON.stringify(clock.snapshot())).now, clock.now());
    assert.match(clock.seal(), /^[0-9a-f]{16}$/);
  } finally {
    clock.uninstall();
  }
});

test('install rejects a non-writable global without a partial patch', () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'setTimeout');
  const original = globalThis.setTimeout;
  Object.defineProperty(globalThis, 'setTimeout', {
    value: original,
    writable: false,
    configurable: true
  });
  try {
    const clock = track(createClock({ now: 5 }));
    assert.throws(
      () => clock.install(),
      (error) => error instanceof TypeError && /not writable/.test(error.message)
    );
    assert.strictEqual(Date.now, saved.Date.now);
    assert.strictEqual(Math.random, saved.random);
    assert.strictEqual(globalThis.setTimeout, original);
    assert.doesNotThrow(() => clock.uninstall());
  } finally {
    Object.defineProperty(globalThis, 'setTimeout', descriptor);
  }
});

test('advance rejects non-finite values and ignores negative time', () => {
  withClock({ now: 100 }, (clock) => {
    assert.throws(() => clock.advance(Infinity), TypeError);
    assert.throws(() => clock.advance(-Infinity), TypeError);
    assert.throws(() => clock.advance(NaN), TypeError);
    assert.throws(() => clock.tick(Infinity), TypeError);
    assert.strictEqual(clock.advance(-50), 0);
    assert.strictEqual(clock.now(), 100);
  });
});

test('the 100000 firing limit raises RangeError', () => {
  withClock({}, (clock) => {
    setInterval(() => {}, 0);
    assert.throws(
      () => clock.advance(10),
      (error) => error instanceof RangeError && /limit exceeded/.test(error.message)
    );
  });

  withClock({}, (clock) => {
    setInterval(() => {}, 1);
    assert.throws(() => clock.runAll(), RangeError);
  });
});

test('nested installs unwind in order and repeated uninstalls are safe', () => {
  const original = {
    Date: globalThis.Date,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
    random: Math.random
  };
  const perf = globalThis.performance;
  const originalNow = perf && perf.now;

  const first = track(createClock({ now: 111 }));
  const second = track(createClock({ now: 222 }));

  first.install();
  const firstGlobals = {
    Date: globalThis.Date,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
    random: Math.random
  };
  assert.strictEqual(Date.now(), 111);

  second.install();
  assert.strictEqual(Date.now(), 222);
  assert.notStrictEqual(globalThis.Date, firstGlobals.Date);
  assert.notStrictEqual(globalThis.setTimeout, firstGlobals.setTimeout);
  assert.notStrictEqual(Math.random, firstGlobals.random);

  second.uninstall();
  assert.strictEqual(Date.now(), 111);
  assert.strictEqual(globalThis.Date, firstGlobals.Date);
  assert.strictEqual(globalThis.setTimeout, firstGlobals.setTimeout);
  assert.strictEqual(globalThis.clearTimeout, firstGlobals.clearTimeout);
  assert.strictEqual(globalThis.setInterval, firstGlobals.setInterval);
  assert.strictEqual(globalThis.clearInterval, firstGlobals.clearInterval);
  assert.strictEqual(Math.random, firstGlobals.random);
  if (perf && originalNow) assert.notStrictEqual(perf.now, originalNow);

  first.uninstall();
  assert.strictEqual(globalThis.Date, original.Date);
  assert.strictEqual(globalThis.setTimeout, original.setTimeout);
  assert.strictEqual(globalThis.clearTimeout, original.clearTimeout);
  assert.strictEqual(globalThis.setInterval, original.setInterval);
  assert.strictEqual(globalThis.clearInterval, original.clearInterval);
  assert.strictEqual(Math.random, original.random);
  assert.strictEqual(perf && perf.now, originalNow);

  // Double (and triple) uninstall must be harmless no-ops.
  second.uninstall();
  first.uninstall();
  second.uninstall();
  assert.strictEqual(globalThis.Date, original.Date);
  assert.strictEqual(Math.random, original.random);
  assert.strictEqual(perf && perf.now, originalNow);
});

test('performance.now follows virtual time and is restored exactly', () => {
  const perf = globalThis.performance;
  const originalNow = perf.now;
  const hadOwn = Object.prototype.hasOwnProperty.call(perf, 'now');

  withClock({ now: 300 }, (clock) => {
    assert.strictEqual(perf.now(), 300);
    assert.notStrictEqual(perf.now, originalNow);
    clock.advance(45);
    assert.strictEqual(perf.now(), 345);
    assert.strictEqual(perf.now(), clock.now());
  });

  assert.strictEqual(perf.now, originalNow);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(perf, 'now'), hadOwn);
});

test('install tolerates a non-writable performance.now', () => {
  const realPerf = globalThis.performance;
  const fakePerf = {};
  Object.defineProperty(fakePerf, 'now', {
    value: () => 99,
    writable: false,
    configurable: false,
    enumerable: true
  });
  globalThis.performance = fakePerf;
  try {
    const clock = track(createClock({ now: 1 }));
    assert.doesNotThrow(() => clock.install());
    assert.strictEqual(globalThis.performance.now(), 99);
    clock.advance(10);
    assert.strictEqual(globalThis.performance.now(), 99);
    assert.doesNotThrow(() => clock.uninstall());
    assert.strictEqual(globalThis.performance.now(), 99);
  } finally {
    globalThis.performance = realPerf;
  }
});

test('Math.random uses the seeded stream and is restored exactly', () => {
  const savedRandom = Math.random;

  function sample(seed) {
    const clock = track(createClock({ seed }));
    clock.install();
    try {
      return [Math.random(), Math.random(), Math.random()];
    } finally {
      clock.uninstall();
    }
  }

  const first = sample('random-seed');
  const second = sample('random-seed');
  const other = sample('different-seed');

  assert.deepEqual(first, second);
  assert.notDeepEqual(first, other);
  const reference = createPrng('random-seed');
  assert.deepEqual(first, [reference.next(), reference.next(), reference.next()]);
  assert.strictEqual(Math.random, savedRandom);
});

test('rewind restores time, pending timers and PRNG state', () => {
  withClock({ now: 100, seed: 'rewind' }, (clock) => {
    const events = [];
    setTimeout(() => events.push(['first', Date.now(), Math.random()]), 10);
    setTimeout(() => events.push(['second', Date.now(), Math.random()]), 20);

    Math.random(); // consume one value before the checkpoint
    clock.checkpoint('cp');
    assert.strictEqual(clock.stats().epoch, 0);

    clock.advance(15);
    assert.strictEqual(events.length, 1);
    assert.deepEqual(events[0][0], 'first');
    Math.random(); // consumed after the checkpoint

    clock.rewind('cp');
    assert.strictEqual(clock.now(), 100);
    assert.strictEqual(clock.stats().epoch, 1);
    assert.strictEqual(clock.stats().pending, 2);
    assert.deepEqual(
      clock.snapshot().timers.map((timer) => timer.remaining),
      [10, 20]
    );

    // Re-armed timers fire again and reproduce the same random draw.
    clock.advance(15);
    assert.strictEqual(events.length, 2);
    assert.deepEqual(events[1], events[0]);
    assert.strictEqual(clock.now(), 115);
  });
});

test('rewind rejects an unknown checkpoint', () => {
  const clock = track(createClock());
  assert.throws(
    () => clock.rewind('missing'),
    (error) => error instanceof RangeError && /unknown checkpoint/.test(error.message)
  );
});

test('snapshot and restore round-trip through JSON safely', () => {
  const clock = track(createClock({ now: 1000, seed: 7 }));
  clock.install();
  try {
    setTimeout(() => {}, 25);
    clock.advance(10);
    const snapshot = clock.snapshot();
    const json = JSON.parse(JSON.stringify(snapshot));
    assert.deepEqual(json, snapshot);

    const restored = track(createClock());
    restored.restore(json);
    assert.strictEqual(restored.now(), snapshot.now);
    assert.deepEqual(restored.snapshot().timers, snapshot.timers);
    assert.strictEqual(restored.seal(), clock.seal());

    clock.advance(5);
    assert.notStrictEqual(clock.now(), snapshot.now);
    clock.restore(JSON.parse(JSON.stringify(snapshot)));
    assert.strictEqual(clock.now(), snapshot.now);
    assert.strictEqual(clock.seal(), restored.seal());
  } finally {
    clock.uninstall();
  }
});

test('seal is a stable canonical digest of clock state', () => {
  function buildSeal() {
    const clock = track(createClock({ now: 0, seed: 3 }));
    clock.install();
    try {
      setTimeout(() => {}, 5);
      setTimeout(() => {}, 10);
      clock.advance(7);
      const first = clock.seal();
      assert.match(first, /^[0-9a-f]{16}$/);
      // Tracing and repeated reads do not perturb the canonical state.
      clock.record('advance', 1);
      assert.strictEqual(clock.seal(), first);
      assert.strictEqual(clock.seal(), first);
      assert.strictEqual(clock.stats().pending, 1);
      return first;
    } finally {
      clock.uninstall();
    }
  }

  assert.strictEqual(buildSeal(), buildSeal());

  const consumed = track(createClock({ now: 0, seed: 1 }));
  const beforeRandom = consumed.seal();
  consumed.install();
  try {
    Math.random();
  } finally {
    consumed.uninstall();
  }
  assert.notStrictEqual(consumed.seal(), beforeRandom);

  const advanced = track(createClock({ now: 0, seed: 1 }));
  const beforeAdvance = advanced.seal();
  advanced.advance(1);
  assert.notStrictEqual(advanced.seal(), beforeAdvance);
});

test('verify replays a recorded trace and compares seals', () => {
  const clock = track(createClock({ now: 10, seed: 'verify' }));
  clock.install();
  try {
    setTimeout(() => {}, 5);
    clock.record('advance', 5);
    clock.advance(5);
  } finally {
    clock.uninstall();
  }

  const recorded = clock.trace();
  const seal = clock.seal();
  assert.deepEqual(clock.verify(recorded), { ok: true, actual: seal, expected: seal });
  assert.strictEqual(clock.verify(recorded, '0000000000000000').ok, false);
  assert.strictEqual(
    clock.verify({ operations: [['advance', 5]], seal }).ok,
    true
  );
});

test('stats reports pending timers and the epoch', () => {
  const clock = track(createClock({ now: 0 }));
  assert.deepEqual(clock.stats(), { pending: 0, epoch: 0 });

  clock.install();
  try {
    setTimeout(() => {}, 10);
    setTimeout(() => {}, 20);
    assert.deepEqual(clock.stats(), { pending: 2, epoch: 0 });

    clock.checkpoint('cp');
    clock.advance(10);
    assert.deepEqual(clock.stats(), { pending: 1, epoch: 0 });

    clock.rewind('cp');
    assert.deepEqual(clock.stats(), { pending: 2, epoch: 1 });

    clock.restore(JSON.parse(JSON.stringify(clock.snapshot())));
    assert.deepEqual(clock.stats(), { pending: 2, epoch: 2 });
  } finally {
    clock.uninstall();
  }
});
