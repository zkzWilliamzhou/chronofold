import { createPrng } from './prng.js';
import { fnv1a64Hex } from './fnv.js';
import { verifyTrace } from './trace.js';

const MAX_FIRINGS = 100000;
const noop = () => {};

function assertWritable(target, key, label) {
  const descriptor = Object.getOwnPropertyDescriptor(target, key);
  if (
    descriptor &&
    (('value' in descriptor && !descriptor.writable) ||
      ('get' in descriptor && !descriptor.set))
  ) {
    throw new TypeError(`Chronofold: ${label} is not writable; cannot install`);
  }
}

export function createClock(options = {}) {
  const { now = 0, seed = 1 } = options;
  const numericNow = Number(now);
  const origin = Number.isFinite(numericNow) ? numericNow : 0;
  let nowMs = origin;
  const prng = createPrng(seed);
  const timers = new Map();
  const callbacks = new Map();
  const callbackRefs = new Map();
  const checkpoints = new Map();
  const traceLog = [];
  const installStack = [];
  let nextId = 0;
  let callbackSeq = 0;
  let epoch = 0;

  function toDelay(value) {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : 0;
  }

  function retainCallback(key) {
    callbackRefs.set(key, (callbackRefs.get(key) || 0) + 1);
  }

  function releaseCallback(key) {
    const count = callbackRefs.get(key) || 0;
    if (count <= 1) {
      callbackRefs.delete(key);
      callbacks.delete(key);
    } else {
      callbackRefs.set(key, count - 1);
    }
  }

  function schedule(callback, delay, interval, args) {
    const id = ++nextId;
    const key = 'cb' + ++callbackSeq;
    callbacks.set(key, typeof callback === 'function' ? callback : noop);
    retainCallback(key);
    timers.set(id, {
      id,
      seq: id,
      // Keep virtual time finite; a finite but enormous delay can overflow
      // to Infinity when added to a large origin.
      due: Math.min(nowMs + delay, Number.MAX_VALUE),
      delay,
      interval,
      callbackId: key,
      args: [...args]
    });
    return id;
  }

  function earliestTimer() {
    let best = null;
    for (const timer of timers.values()) {
      if (
        !best ||
        timer.due < best.due ||
        (timer.due === best.due && timer.seq < best.seq)
      ) {
        best = timer;
      }
    }
    return best;
  }

  function fireDue(target, budget) {
    let fired = 0;
    for (;;) {
      const timer = earliestTimer();
      if (!timer || timer.due > target) break;
      if (fired >= budget) {
        throw new RangeError('Chronofold: timer firing limit exceeded');
      }
      fired++;
      if (timer.due > nowMs) nowMs = timer.due;
      const callback = callbacks.get(timer.callbackId) || noop;
      if (timer.interval === null) timers.delete(timer.id);
      else timer.due = nowMs + timer.interval;
      try {
        Reflect.apply(callback, undefined, timer.args);
      } finally {
        // Release only after the callback has run so a rewind to a checkpoint
        // taken before this firing can still reach the original function.
        if (timer.interval === null) releaseCallback(timer.callbackId);
      }
    }
    if (target > nowMs) nowMs = target;
    return fired;
  }

  function advance(ms) {
    const delta = Number(ms);
    if (!Number.isFinite(delta)) {
      throw new TypeError('Chronofold.advance requires a finite number');
    }
    return fireDue(nowMs + delta, MAX_FIRINGS);
  }

  function tick(ms = 0) {
    return advance(ms);
  }

  function nextTimer() {
    const next = earliestTimer();
    if (!next) return 0;
    return fireDue(next.due > nowMs ? next.due : nowMs, MAX_FIRINGS);
  }

  function runAll() {
    let fired = 0;
    while (timers.size > 0) {
      const next = earliestTimer();
      const target = next.due > nowMs ? next.due : nowMs;
      fired += fireDue(target, MAX_FIRINGS - fired);
    }
    return fired;
  }

  function orderedTimers() {
    return [...timers.values()].sort(
      (left, right) => left.due - right.due || left.seq - right.seq
    );
  }

  function snapshot() {
    return {
      seed,
      origin,
      now: nowMs,
      nextId,
      epoch,
      prng: prng.state(),
      timers: orderedTimers().map((timer) => ({
        id: timer.id,
        seq: timer.seq,
        remaining: timer.due - nowMs,
        delay: timer.delay,
        interval: timer.interval,
        callbackId: timer.callbackId,
        args: [...timer.args]
      })),
      trace: traceLog.map((entry) => ({ ...entry }))
    };
  }

  function applySnapshot(state) {
    const restoredNow = Number(state.now);
    nowMs = Number.isFinite(restoredNow) ? restoredNow : 0;
    nextId = Math.max(nextId, Number(state.nextId) || 0);
    epoch = (Number(state.epoch) || 0) + 1;
    prng.restore(state.prng);
    for (const timer of timers.values()) releaseCallback(timer.callbackId);
    timers.clear();
    for (const timer of state.timers) {
      const key = timer.callbackId;
      if (!callbacks.has(key)) callbacks.set(key, noop);
      retainCallback(key);
      timers.set(timer.id, {
        id: timer.id,
        seq: timer.seq ?? timer.id,
        due: nowMs + timer.remaining,
        delay: timer.delay,
        interval: timer.interval ?? null,
        callbackId: key,
        args: Array.isArray(timer.args) ? [...timer.args] : []
      });
    }
    traceLog.length = 0;
    if (Array.isArray(state.trace)) {
      for (const entry of state.trace) traceLog.push({ ...entry });
    }
  }

  function checkpoint(name) {
    const key = String(name);
    const previous = checkpoints.get(key);
    if (previous) {
      for (const callbackId of previous.callbackIds) releaseCallback(callbackId);
    }
    const state = snapshot();
    const callbackIds = state.timers.map((timer) => timer.callbackId);
    for (const callbackId of callbackIds) retainCallback(callbackId);
    checkpoints.set(key, { ...state, callbackIds });
  }

  function rewind(name) {
    const key = String(name);
    if (!checkpoints.has(key)) {
      throw new RangeError(`Chronofold: unknown checkpoint ${key}`);
    }
    applySnapshot(checkpoints.get(key));
  }

  function seal() {
    const canonical = {
      now: nowMs,
      timers: orderedTimers().map((timer) => ({
        id: timer.id,
        remaining: timer.due - nowMs,
        delay: timer.delay,
        interval: timer.interval
      })),
      prng: prng.state()
    };
    return fnv1a64Hex(JSON.stringify(canonical));
  }

  function trace() {
    return traceLog.map((entry) => ({ ...entry }));
  }

  // Replay a recorded operation list through verifyTrace(). Accepts either a
  // bare array of operations or an object with `operations` and an optional
  // `seal`. With no explicit expected seal, the caller's current seal is used.
  function verify(traceInput, expectedSeal) {
    const operations = Array.isArray(traceInput)
      ? traceInput
      : traceInput && Array.isArray(traceInput.operations)
        ? traceInput.operations
        : [];
    let expected = expectedSeal;
    if (expected === undefined && traceInput && !Array.isArray(traceInput)) {
      expected = traceInput.seal ?? traceInput.expected;
    }
    if (expected === undefined) expected = controller.seal();
    return verifyTrace(controller, operations, expected);
  }

  function record(operation, arg) {
    traceLog.push({ op: operation, arg, now: nowMs });
  }

  function stats() {
    return { pending: timers.size, epoch };
  }

  function install() {
    // Pre-flight every global write so a read-only global cannot leave the
    // realm partially patched with no stack entry to unwind.
    for (const key of [
      'Date',
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval'
    ]) {
      assertWritable(globalThis, key, `globalThis.${key}`);
    }
    assertWritable(Math, 'random', 'Math.random');

    const saved = {
      Date: globalThis.Date,
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
      setInterval: globalThis.setInterval,
      clearInterval: globalThis.clearInterval,
      random: Math.random,
      perf: null
    };
    const NativeDate = saved.Date;

    function PatchedDate(...args) {
      if (!new.target) {
        // The native Date() function form ignores its arguments and returns the
        // current wall-clock time; always return virtual time so the patched
        // function form is deterministic even when arguments are supplied.
        return String(new NativeDate(nowMs));
      }
      return args.length === 0 ? new NativeDate(nowMs) : new NativeDate(...args);
    }
    PatchedDate.prototype = NativeDate.prototype;
    Object.defineProperty(PatchedDate, 'name', { value: 'Date', configurable: true });
    PatchedDate.now = () => nowMs;
    PatchedDate.parse = NativeDate.parse;
    PatchedDate.UTC = NativeDate.UTC;

    const perf = globalThis.performance;
    if (perf) {
      let owner = perf;
      let descriptor = null;
      while (owner) {
        descriptor = Object.getOwnPropertyDescriptor(owner, 'now');
        if (descriptor) break;
        owner = Object.getPrototypeOf(owner);
      }
      if (!descriptor || (descriptor.configurable && descriptor.writable)) {
        const hadOwn = Object.prototype.hasOwnProperty.call(perf, 'now');
        const ownDescriptor = Object.getOwnPropertyDescriptor(perf, 'now');
        Object.defineProperty(perf, 'now', {
          value: () => nowMs,
          writable: true,
          configurable: true,
          enumerable: false
        });
        saved.perf = { target: perf, hadOwn, ownDescriptor };
      }
    }

    globalThis.Date = PatchedDate;
    globalThis.setTimeout = (callback, delay, ...args) =>
      schedule(callback, toDelay(delay), null, args);
    globalThis.clearTimeout = (handle) => {
      const timer = timers.get(Number(handle));
      if (timer) {
        timers.delete(Number(handle));
        releaseCallback(timer.callbackId);
      }
    };
    globalThis.setInterval = (callback, delay, ...args) => {
      const interval = toDelay(delay);
      return schedule(callback, interval, interval, args);
    };
    globalThis.clearInterval = (handle) => {
      const timer = timers.get(Number(handle));
      if (timer) {
        timers.delete(Number(handle));
        releaseCallback(timer.callbackId);
      }
    };
    Math.random = () => prng.next();

    installStack.push(saved);
    return controller;
  }

  function uninstall() {
    const saved = installStack.pop();
    if (!saved) return controller;
    globalThis.Date = saved.Date;
    globalThis.setTimeout = saved.setTimeout;
    globalThis.clearTimeout = saved.clearTimeout;
    globalThis.setInterval = saved.setInterval;
    globalThis.clearInterval = saved.clearInterval;
    Math.random = saved.random;
    if (saved.perf) {
      const { target, hadOwn, ownDescriptor } = saved.perf;
      if (hadOwn) Object.defineProperty(target, 'now', ownDescriptor);
      else delete target.now;
    }
    return controller;
  }

  const controller = {
    install,
    uninstall,
    now: () => nowMs,
    advance,
    tick,
    nextTimer,
    runAll,
    checkpoint,
    rewind,
    snapshot,
    restore: applySnapshot,
    seal,
    trace,
    verify,
    record,
    stats
  };

  return controller;
}
