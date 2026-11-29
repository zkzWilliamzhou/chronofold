#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { createClock } from './clock.js';
import { verifyTrace } from './trace.js';

const usage = `Usage:
  chronofold seal <trace.json>             Print {seed, seal} for a trace
  chronofold verify <trace.json> <seal>    Verify a trace seal
  chronofold --help                        Show this message

Trace JSON: { "now": 0, "seed": 1, "operations": [["advance", 10]] }
Operations: ["advance", ms] | ["tick", ms] | ["nextTimer"] | ["runAll"]
            ["checkpoint", name] | ["rewind", name]`;

function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === '--help' || command === '-h') {
    console.log(usage);
    return;
  }
  if (command !== 'seal' && command !== 'verify') {
    console.error(usage);
    process.exitCode = 1;
    return;
  }
  if (!rest[0] || (command === 'verify' && rest[1] === undefined)) {
    console.error(
      command === 'verify'
        ? 'chronofold verify requires a trace file and a seal\n'
        : 'chronofold seal requires a trace file\n'
    );
    console.error(usage);
    process.exitCode = 1;
    return;
  }
  const trace = JSON.parse(readFileSync(rest[0], 'utf8'));
  const clock = createClock({ now: trace.now ?? 0, seed: trace.seed ?? 1 });
  const operations = Array.isArray(trace.operations) ? trace.operations : [];
  if (command === 'seal') {
    const { actual } = verifyTrace(clock, operations, null);
    console.log(JSON.stringify({ seed: trace.seed, seal: actual }));
    return;
  }
  const result = verifyTrace(clock, operations, rest[1]);
  console.log(JSON.stringify(result));
  if (!result.ok) process.exitCode = 1;
}

try {
  main();
} catch (error) {
  console.error(error && error.message ? error.message : String(error));
  process.exitCode = 1;
}
