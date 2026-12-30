import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Garden } from '../shared/garden.ts';

const CLI = fileURLToPath(new URL('./cli.ts', import.meta.url));
const SAMPLE = fileURLToPath(new URL('../samples/garden.json', import.meta.url));
const USAGE = 'Usage: npm run garden -- check <file>\n';

let folder: string;
let sample: string;

before(async () => {
  folder = await mkdtemp(join(tmpdir(), 'gradina-'));
  sample = await readFile(SAMPLE, 'utf8');
});

after(async () => {
  await rm(folder, { recursive: true });
});

function garden(...args: string[]) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
  });
  return { status, stdout, stderr };
}

async function fileOf(name: string, text: string): Promise<string> {
  const file = join(folder, name);
  await writeFile(file, text);
  return file;
}

function changed(change: (garden: Garden) => void): string {
  const copy = JSON.parse(sample) as Garden;
  change(copy);
  return JSON.stringify(copy);
}

test('a good file has no errors and no remarks', () => {
  assert.deepEqual(garden('check', SAMPLE), {
    status: 0,
    stdout: 'No errors, no remarks\n',
    stderr: '',
  });
});

test('errors are told before remarks, then the number of both', async () => {
  const file = await fileOf(
    'error.json',
    changed(({ frost, beds }) => {
      Object.assign(frost ?? {}, { until: '11-01' });
      Object.assign(beds[0] ?? {}, { x: 10 });
    }),
  );
  const { status, stdout, stderr } = garden('check', file);
  assert.equal(status, 1);
  assert.equal(stderr, '');
  assert.match(
    stdout,
    /^error garden\/frost: .+\nremark beds\/greenhouse-west: .+\n1 error, 1 remark\n$/,
  );
});

test('remarks alone do not make the command fail', async () => {
  const file = await fileOf(
    'remarks.json',
    changed(({ beds }) => {
      Object.assign(beds[0] ?? {}, { x: 10 });
      Object.assign(beds[1] ?? {}, { x: 270 });
    }),
  );
  const { status, stdout } = garden('check', file);
  assert.equal(status, 0);
  assert.match(stdout, /\nNo errors, 2 remarks\n$/);
});

test('a missing file and broken JSON each give one plain line', async () => {
  const missing = join(folder, 'missing.json');
  assert.deepEqual(garden('check', missing), {
    status: 1,
    stdout: '',
    stderr: `${missing}: the file does not exist\n`,
  });

  const broken = await fileOf('broken.json', '{\n  "name": \n  oops\n}');
  const { status, stdout, stderr } = garden('check', broken);
  assert.equal(status, 1);
  assert.equal(stdout, '');
  assert.ok(stderr.startsWith(`${broken}: not JSON: `), stderr);
  assert.equal(stderr.indexOf('\n'), stderr.length - 1);
});

test('every problem of a wrong shape has one line with its path', async () => {
  const file = await fileOf(
    'shape.json',
    changed((copy) => {
      Object.assign(copy.plantings[3] ?? {}, { from: '2027-02-30' });
      Object.assign(copy.beds[0] ?? {}, { colour: 'red', height: 3 });
      Object.assign(copy, { owner: 'никой' });
    }),
  );
  const { status, stdout, stderr } = garden('check', file);
  assert.equal(status, 1);
  assert.equal(stdout, '');
  assert.deepEqual(stderr.trimEnd().split('\n').sort(), [
    'beds.0.colour: unknown field',
    'beds.0.height: unknown field',
    'owner: unknown field',
    'plantings.3.from: expected a day that exists, such as 2027-04-15',
  ]);
});

test('a document that is no garden at all is told in one line', async () => {
  const { status, stderr } = garden('check', await fileOf('list.json', '[]'));
  assert.equal(status, 1);
  assert.match(stderr, /^the document: .*expected object.*\n$/);
});

test('a missing or unknown command and a missing file name print the usage', () => {
  for (const args of [[], ['chekc', SAMPLE], ['check']]) {
    assert.deepEqual(garden(...args), { status: 2, stdout: '', stderr: USAGE }, args.join(' '));
  }
});
