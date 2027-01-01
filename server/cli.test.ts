import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Garden } from '../shared/garden.ts';

const CLI = fileURLToPath(new URL('./cli.ts', import.meta.url));
const SAMPLE = fileURLToPath(new URL('../samples/garden.json', import.meta.url));
const USAGE = `Usage: npm run garden -- check <file>
       npm run garden -- import <file> [--replace]
       npm run garden -- export [<file>]
`;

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

// The commands that open the store, each test with a data folder of its own. Node 24 may warn that
// `node:sqlite` is new, which is not what the command says.
function commandsWith(data: string) {
  return (...args: string[]) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, ...args], {
      encoding: 'utf8',
      env: { ...process.env, GRADINA_DATA: data, NODE_NO_WARNINGS: '1' },
    });
    return { status, stdout, stderr };
  };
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

test('a wrong call prints the usage and does not open the data', () => {
  const data = join(folder, 'wrong-call');
  const run = commandsWith(data);
  for (const args of [
    [],
    ['chekc', SAMPLE],
    ['check'],
    ['import'],
    ['import', '--replace'],
    ['import', SAMPLE, '--force'],
    ['import', SAMPLE, '--replace', '--replace'],
    ['import', SAMPLE, SAMPLE],
    ['export', '--replace'],
    ['export', 'one.json', 'two.json'],
  ]) {
    assert.deepEqual(run(...args), { status: 2, stdout: '', stderr: USAGE }, args.join(' '));
  }
  assert.equal(existsSync(data), false);
});

// Imports the file into a data folder of this name and compares what comes out with what went in.
async function assertRoundTrip(name: string, file: string): Promise<void> {
  const run = commandsWith(join(folder, name));
  assert.deepEqual(run('import', file), {
    status: 0,
    stdout: 'No errors, no remarks\nImported as change 1\n',
    stderr: '',
  });

  const printed = run('export');
  assert.equal(printed.status, 0);
  assert.equal(printed.stderr, '');
  const given: unknown = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(printed.stdout, `${JSON.stringify(given, null, 2)}\n`);

  const exported = join(folder, `${name}-exported.json`);
  assert.deepEqual(run('export', exported), { status: 0, stdout: '', stderr: '' });
  assert.equal(await readFile(exported, 'utf8'), printed.stdout);
  assert.deepEqual(run('import', exported), {
    status: 1,
    stdout: 'No errors, no remarks\n',
    stderr: 'This garden is stored already.\n',
  });
}

test('an imported garden is exported as the same document', async () => {
  assert.match(sample, /"wishKg"/);
  await assertRoundTrip('round-trip', SAMPLE);
});

test('a garden file from before the wishes is exported as the same document', async () => {
  const text = changed(({ crops }) => {
    crops.forEach((crop) => delete crop.wishKg);
  });
  assert.doesNotMatch(text, /wishKg/);
  await assertRoundTrip('no-wishes', await fileOf('no-wishes.json', text));
});

test('another garden needs --replace to take the place of the stored one', async () => {
  const run = commandsWith(join(folder, 'replace'));
  run('import', SAMPLE);
  const file = await fileOf(
    'other.json',
    changed((copy) => {
      copy.name = 'Друга градина';
    }),
  );
  assert.deepEqual(run('import', file), {
    status: 1,
    stdout: 'No errors, no remarks\n',
    stderr:
      'There is a garden already. Add --replace to put this one in its place; the change can be undone.\n',
  });
  assert.equal((JSON.parse(run('export').stdout) as Garden).name, 'Примерна градина');
  assert.deepEqual(run('import', file, '--replace'), {
    status: 0,
    stdout: 'No errors, no remarks\nImported as change 2\n',
    stderr: '',
  });
  assert.equal((JSON.parse(run('export').stdout) as Garden).name, 'Друга градина');
});

test('a file with errors is not imported, and without a garden there is nothing to export', async () => {
  const run = commandsWith(join(folder, 'errors'));
  const file = await fileOf(
    'wrong.json',
    changed(({ frost }) => {
      Object.assign(frost ?? {}, { until: '11-01' });
    }),
  );
  const { status, stdout, stderr } = run('import', file);
  assert.equal(status, 1);
  assert.match(stdout, /^error garden\/frost: .+\n1 error, no remarks\n$/);
  assert.equal(stderr, '');
  assert.deepEqual(run('export'), {
    status: 1,
    stdout: '',
    stderr: 'There is no garden yet.\n',
  });
});

test('an export never writes over a file', async () => {
  const run = commandsWith(join(folder, 'over'));
  run('import', SAMPLE);
  const file = await fileOf('mine.json', 'mine');
  assert.deepEqual(run('export', file), {
    status: 1,
    stdout: '',
    stderr: `${file}: the file exists already\n`,
  });
  assert.equal(await readFile(file, 'utf8'), 'mine');
});

test('a data folder that cannot be used is told in one line', () => {
  const { status, stdout, stderr } = commandsWith('data')('export');
  assert.equal(status, 1);
  assert.equal(stdout, '');
  assert.match(stderr, /^GRADINA_DATA .+\n$/);
});
