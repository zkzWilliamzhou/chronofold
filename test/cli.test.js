import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const cli = resolve(here, '../src/cli.js');
const dir = mkdtempSync(join(tmpdir(), 'chronofold-cli-'));

after(() => {
  rmSync(dir, { recursive: true, force: true });
});

function run(args) {
  return spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
}

function writeTrace(name, data) {
  const file = join(dir, name);
  writeFileSync(file, JSON.stringify(data));
  return file;
}

test('seal prints the seed and a 16-hex seal with exit code 0', () => {
  const file = writeTrace('seal.json', {
    now: 100,
    seed: 42,
    operations: [
      ['advance', 10],
      ['tick', 5]
    ]
  });

  const result = run(['seal', file]);
  assert.strictEqual(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout.trim());
  assert.strictEqual(output.seed, 42);
  assert.match(output.seal, /^[0-9a-f]{16}$/);
});

test('verify accepts a correct seal with exit code 0', () => {
  const file = writeTrace('verify-ok.json', {
    now: 0,
    seed: 'cli-seed',
    operations: [['advance', 10]]
  });
  const seal = JSON.parse(run(['seal', file]).stdout.trim()).seal;

  const result = run(['verify', file, seal]);
  assert.strictEqual(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout.trim()), {
    ok: true,
    actual: seal,
    expected: seal
  });
});

test('verify rejects a wrong seal with exit code 1', () => {
  const file = writeTrace('verify-bad.json', {
    now: 50,
    seed: 7,
    operations: [
      ['advance', 10],
      ['runAll']
    ]
  });
  const seal = JSON.parse(run(['seal', file]).stdout.trim()).seal;
  const wrong = seal === '0000000000000000' ? 'ffffffffffffffff' : '0000000000000000';

  const result = run(['verify', file, wrong]);
  assert.strictEqual(result.status, 1);
  assert.deepEqual(JSON.parse(result.stdout.trim()), {
    ok: false,
    actual: seal,
    expected: wrong
  });
});

test('help, -h and no command print usage with exit code 0', () => {
  for (const args of [[], ['--help'], ['-h']]) {
    const result = run(args);
    assert.strictEqual(result.status, 0, result.stderr);
    assert.match(result.stdout, /Usage:/);
    assert.match(result.stdout, /chronofold seal/);
    assert.match(result.stdout, /chronofold verify/);
  }
});

test('unknown commands print usage to stderr and exit 1', () => {
  const result = run(['bogus']);
  assert.strictEqual(result.status, 1);
  assert.match(result.stderr, /Usage:/);
});

test('seal and verify report missing arguments with exit code 1', () => {
  const seal = run(['seal']);
  assert.strictEqual(seal.status, 1);
  assert.match(seal.stderr, /seal requires a trace file/);

  const verify = run(['verify']);
  assert.strictEqual(verify.status, 1);
  assert.match(verify.stderr, /verify requires a trace file and a seal/);
});

test('malformed trace JSON exits 1 with an error message', () => {
  const file = join(dir, 'malformed.json');
  writeFileSync(file, '{not json');
  const result = run(['seal', file]);
  assert.strictEqual(result.status, 1);
  assert.ok(result.stderr.trim().length > 0);
});

test('missing trace file exits 1 with an error message', () => {
  const result = run(['seal', join(dir, 'does-not-exist.json')]);
  assert.strictEqual(result.status, 1);
  assert.ok(result.stderr.trim().length > 0);
});

test('unknown operations in a trace exit 1 with an error message', () => {
  const file = writeTrace('bad-op.json', { seed: 1, operations: [['nope', 1]] });
  const result = run(['seal', file]);
  assert.strictEqual(result.status, 1);
  assert.match(result.stderr, /unknown operation/);
});

test('an empty trace file still seals successfully', () => {
  const file = writeTrace('empty.json', {});
  const result = run(['seal', file]);
  assert.strictEqual(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout.trim());
  assert.match(output.seal, /^[0-9a-f]{16}$/);
  assert.ok(!('seed' in output), 'undefined seed is omitted from JSON output');
});
