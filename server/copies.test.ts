import assert from 'node:assert/strict';
import fs, {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, test, type TestContext } from 'node:test';
import { addDays } from '../shared/day.ts';
import type { Garden } from '../shared/garden.ts';
import { nextCopy, nightlyCopies, type Copies } from './copies.ts';
import { openStore, type Store } from './store.ts';

// Its clocks change on 28 March and on 31 October 2027, both at the hour of the copies.
process.env['TZ'] = 'Europe/Sofia';

const SAMPLE = JSON.parse(
  readFileSync(new URL('../samples/garden.json', import.meta.url), 'utf8'),
) as Garden;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

let parent: string;
let data: string;
let folder: string;
let store: Store;
let copies: Copies;

beforeEach(() => {
  parent = mkdtempSync(join(tmpdir(), 'gradina-'));
  data = join(parent, 'data');
  folder = join(parent, "somebody's copies");
  store = openStore(data);
  copies = nightlyCopies({ data, folder, now: () => new Date() });
});

afterEach(() => {
  copies.stop();
  store.close();
  rmSync(parent, { recursive: true });
});

const importSample = () =>
  store.importGarden(SAMPLE, { who: { login: null, name: 'този компютър' }, replace: false });

const rename = (name: string) =>
  store.change([{ do: 'garden', fields: { name } }], {
    who: { login: 'owner@example.com', name: 'Owner' },
    via: 'mcp',
    summary: 'Друго име.',
  });

const nameOf = (day: string) => `garden-${day}.sqlite`;
const files = () => readdirSync(folder).sort();

// The clock of the test, which the copies and their timer follow.
function clockAt(t: TestContext, time: string) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date(time) });
  return t.mock.timers;
}

// What another process does at the moment when a copy comes to this statement.
function onceBefore(t: TestContext, statement: string, happens: () => void): void {
  const prepare = DatabaseSync.prototype.prepare;
  let done = false;
  t.mock.method(DatabaseSync.prototype, 'prepare', function (this: DatabaseSync, sql: string) {
    if (sql === statement && !done) {
      done = true;
      happens();
    }
    return prepare.call(this, sql);
  });
}

// Opened as the README says it: the copy in the place of the garden's own file.
function opened(copy: string): ReturnType<Store['read']> {
  const place = mkdtempSync(join(parent, 'opened-'));
  writeFileSync(join(place, 'garden.sqlite'), readFileSync(join(folder, copy)));
  const store = openStore(place);
  try {
    return store.read();
  } finally {
    store.close();
  }
}

const gardenOf = (copy: string) => opened(copy).garden;
const ticksOf = (copy: string) => opened(copy).ticks;

test('a copy opens, holds the same garden and is for its owner alone', (t) => {
  importSample();
  clockAt(t, '2027-04-15T12:00');
  copies.start();
  assert.deepEqual(files(), [nameOf('2027-04-15')]);
  assert.deepEqual(gardenOf(nameOf('2027-04-15')), SAMPLE);
  assert.equal(statSync(join(folder, nameOf('2027-04-15'))).mode & 0o777, 0o600);
  assert.deepEqual(copies.newest(), { day: '2027-04-15', ok: true });
});

test('each night with a change before it gets one copy, within a minute after 3 o’clock', (t) => {
  importSample();
  const clock = clockAt(t, '2027-04-15T12:00');
  copies.start();
  rename('Втора градина');
  clock.tick(15 * HOUR - MINUTE);
  assert.deepEqual(files(), [nameOf('2027-04-15')]);
  clock.tick(2 * MINUTE);
  assert.deepEqual(files(), [nameOf('2027-04-15'), nameOf('2027-04-16')]);

  rename('Трета градина');
  clock.tick(2 * HOUR);
  assert.equal(gardenOf(nameOf('2027-04-16'))?.name, 'Втора градина');
  clock.tick(24 * HOUR);
  assert.equal(gardenOf(nameOf('2027-04-17'))?.name, 'Трета градина');
  assert.deepEqual(copies.newest(), { day: '2027-04-17', ok: true });
});

test('a night without a change writes no copy', (t) => {
  importSample();
  const clock = clockAt(t, '2027-04-15T12:00');
  copies.start();
  clock.tick(48 * HOUR);
  assert.deepEqual(files(), [nameOf('2027-04-15')]);
  assert.deepEqual(copies.newest(), { day: '2027-04-15', ok: true });
});

const VISITOR = { login: 'guest@example.com', name: 'Guest' };

test('a day with only a tick, with only another in its place and with only its removal get a copy', (t) => {
  importSample();
  const clock = clockAt(t, '2027-04-15T12:00');
  copies.start();
  assert.deepEqual(ticksOf(nameOf('2027-04-15')), []);

  store.tick('thyme:plant', '2027-04-15', VISITOR);
  clock.tick(24 * HOUR);
  const tick = { work: 'thyme:plant', day: '2027-04-15', who: 'Guest' };
  assert.deepEqual(ticksOf(nameOf('2027-04-16')), [tick]);

  store.tick('thyme:plant', '2027-04-14', VISITOR);
  clock.tick(24 * HOUR);
  assert.deepEqual(ticksOf(nameOf('2027-04-17')), [{ ...tick, day: '2027-04-14' }]);

  store.untick('thyme:plant');
  clock.tick(24 * HOUR);
  assert.deepEqual(ticksOf(nameOf('2027-04-18')), []);
  assert.deepEqual(copies.newest(), { day: '2027-04-18', ok: true });
});

test('a night after a day without a new tick writes no copy', (t) => {
  importSample();
  store.tick('thyme:plant', '2027-04-15', VISITOR);
  store.tick('hail-net', '2027-04-20', VISITOR);
  const clock = clockAt(t, '2027-04-20T12:00');
  copies.start();
  clock.tick(48 * HOUR);
  assert.deepEqual(files(), [nameOf('2027-04-20')]);
  assert.deepEqual(copies.newest(), { day: '2027-04-20', ok: true });
});

test('a tick by another login under the same name gets a copy', (t) => {
  importSample();
  const clock = clockAt(t, '2027-04-15T12:00');
  store.tick('thyme:plant', '2027-04-15', VISITOR);
  copies.start();
  store.tick('thyme:plant', '2027-04-15', { ...VISITOR, login: 'other@example.com' });
  clock.tick(24 * HOUR);
  assert.deepEqual(files(), [nameOf('2027-04-15'), nameOf('2027-04-16')]);
});

test('a copy from before the ticks is still the copy of a garden that has none, and of no other', (t) => {
  importSample();
  const clock = clockAt(t, '2027-04-15T12:00');
  copies.start();
  const copy = new DatabaseSync(join(folder, nameOf('2027-04-15')));
  copy.exec('DROP TABLE ticks');
  copy.close();
  clock.tick(24 * HOUR);
  assert.deepEqual(files(), [nameOf('2027-04-15')]);
  assert.deepEqual(copies.newest(), { day: '2027-04-15', ok: true });

  store.tick('thyme:plant', '2027-04-16', VISITOR);
  clock.tick(24 * HOUR);
  assert.deepEqual(files(), [nameOf('2027-04-15'), nameOf('2027-04-17')]);
});

test('a garden that nobody has described yet is not copied', (t) => {
  clockAt(t, '2027-04-15T12:00');
  copies.start();
  assert.equal(copies.newest(), null);
  assert.deepEqual(files(), []);
});

test('a garden that nobody has described yet does not vouch for the copies of another', (t) => {
  mkdirSync(folder);
  writeFileSync(join(folder, nameOf('2027-04-10')), '');
  clockAt(t, '2027-04-15T12:00');
  copies.start();
  assert.equal(copies.newest(), null);
  assert.deepEqual(files(), [nameOf('2027-04-10')]);
});

test('a start makes the copy of the last night only when it is missing', (t) => {
  importSample();
  // Before 3 o'clock the last night is still that of the day before.
  const clock = clockAt(t, '2027-04-15T01:00');
  copies.start();
  assert.deepEqual(files(), [nameOf('2027-04-14')]);
  copies.stop();

  rename('Друга градина');
  copies = nightlyCopies({ data, folder, now: () => new Date() });
  copies.start();
  assert.equal(gardenOf(nameOf('2027-04-14'))?.name, SAMPLE.name);
  copies.stop();

  clock.tick(3 * HOUR);
  copies = nightlyCopies({ data, folder, now: () => new Date() });
  copies.start();
  assert.deepEqual(files(), [nameOf('2027-04-14'), nameOf('2027-04-15')]);
});

test('a garden that was put back and changed as often as before is a changed one', (t) => {
  importSample();
  const clock = clockAt(t, '2027-04-15T12:00');
  copies.start();
  store.close();
  const before = readFileSync(join(folder, nameOf('2027-04-15')));
  store = openStore(data);
  rename('Втора градина');
  clock.tick(16 * HOUR);

  store.close();
  writeFileSync(join(data, 'garden.sqlite'), before);
  store = openStore(data);
  rename('Друга втора градина');
  clock.tick(24 * HOUR);
  assert.equal(gardenOf(nameOf('2027-04-17'))?.name, 'Друга втора градина');
});

test('the last 30 copies stay and the first of each older month, and nothing else is removed', (t) => {
  importSample();
  mkdirSync(folder);
  const others = [
    'garden-2027-01-21.sqlite.old',
    'garden-2027-02-30.sqlite',
    'garden-2027-1-22.sqlite',
    'my-garden-2027-01-22.sqlite',
    'notes.txt',
  ];
  for (const name of others) {
    writeFileSync(join(folder, name), 'something else');
  }
  mkdirSync(join(folder, nameOf('2027-01-19')));
  const days = Array.from({ length: 45 }, (_, index) => addDays('2027-01-20', index));
  for (const day of days.slice(0, -1)) {
    writeFileSync(join(folder, nameOf(day)), 'an older copy');
  }

  clockAt(t, '2027-03-05T12:00');
  copies.start();
  const kept = ['2027-01-20', '2027-02-01', ...days.slice(days.indexOf('2027-02-04'))];
  assert.equal(kept.length, 32);
  assert.deepEqual(files(), [...others, ...['2027-01-19', ...kept].map(nameOf)].sort());
});

test('a copy that fails is told, leaves nothing behind and is tried again after an hour', (t) => {
  const log = t.mock.method(console, 'error', () => undefined);
  importSample();
  // In the place of the folder stands a file.
  writeFileSync(folder, '');
  const clock = clockAt(t, '2027-04-15T12:00');
  copies.start();
  assert.deepEqual(copies.newest(), { day: '2027-04-15', ok: false });
  assert.equal(log.mock.callCount(), 1);
  assert.match(String(log.mock.calls[0]?.arguments[0]), /2027-04-15/);

  rmSync(folder);
  clock.tick(59 * MINUTE);
  assert.equal(existsSync(folder), false);
  clock.tick(MINUTE);
  assert.deepEqual(files(), [nameOf('2027-04-15')]);
  assert.deepEqual(copies.newest(), { day: '2027-04-15', ok: true });
});

test('a clock that is set back does not end the copies', (t) => {
  importSample();
  const clock = clockAt(t, '2027-04-15T12:00');
  // Only the time of day jumps: the timers of a computer run on.
  let ahead = 61 * 24 * HOUR;
  copies = nightlyCopies({ data, folder, now: () => new Date(Date.now() + ahead) });
  copies.start();
  assert.deepEqual(files(), [nameOf('2027-06-15')]);
  rename('Втора градина');
  ahead = 0;
  clock.tick(MINUTE);
  assert.deepEqual(files(), [nameOf('2027-04-15'), nameOf('2027-06-15')]);
  rename('Трета градина');
  clock.tick(24 * HOUR);
  assert.equal(gardenOf(nameOf('2027-04-16'))?.name, 'Трета градина');
});

test('copies from a clock that was ahead do not push out those of the right nights', (t) => {
  importSample();
  const clock = clockAt(t, '2027-04-01T12:00');
  copies.start();
  copies.stop();
  const ahead = Array.from({ length: 30 }, (_, index) => nameOf(addDays('2027-06-01', index)));
  for (const name of ahead) {
    writeFileSync(join(folder, name), 'a copy of a later day');
  }

  rename('Втора градина');
  clock.tick(14 * 24 * HOUR);
  copies = nightlyCopies({ data, folder, now: () => new Date() });
  copies.start();
  const first = [nameOf('2027-04-01'), nameOf('2027-04-15')];
  assert.deepEqual(copies.newest(), { day: '2027-04-15', ok: true });
  assert.deepEqual(files(), [...first, ...ahead]);

  rename('Трета градина');
  clock.tick(24 * HOUR);
  assert.deepEqual(copies.newest(), { day: '2027-04-16', ok: true });
  assert.deepEqual(files(), [...first, nameOf('2027-04-16'), ...ahead]);
  assert.equal(gardenOf(nameOf('2027-04-16'))?.name, 'Трета градина');
});

test('something else under the name of the copy is not written over', (t) => {
  t.mock.method(console, 'error', () => undefined);
  importSample();
  mkdirSync(folder);
  const other = join(parent, 'other.txt');
  writeFileSync(other, 'something else');
  symlinkSync(other, join(folder, nameOf('2027-04-15')));
  clockAt(t, '2027-04-15T12:00');
  copies.start();
  assert.deepEqual(copies.newest(), { day: '2027-04-15', ok: false });
  assert.deepEqual(files(), [nameOf('2027-04-15')]);
  assert.equal(readFileSync(join(folder, nameOf('2027-04-15')), 'utf8'), 'something else');
});

test('a garden that cannot be read whole gives no copy', (t) => {
  t.mock.method(console, 'error', () => undefined);
  importSample();
  store.close();
  const file = join(data, 'garden.sqlite');
  const whole = readFileSync(file);
  writeFileSync(file, whole.subarray(0, whole.length / 2));
  clockAt(t, '2027-04-15T12:00');
  copies.start();
  assert.deepEqual(copies.newest(), { day: '2027-04-15', ok: false });
  assert.deepEqual(files(), []);

  // The end of every test closes a store, and the broken file would not open.
  renameSync(file, `${file}.broken`);
  store = openStore(data);
});

test('files that look like an unfinished copy are neither used nor removed', (t) => {
  importSample();
  clockAt(t, '2027-04-15T12:00');
  mkdirSync(folder);
  const others = ['', '-journal', '-shm', '-wal'].map((end) => `garden.sqlite.unfinished${end}`);
  for (const name of others) {
    writeFileSync(join(folder, name), 'something else');
  }
  copies.start();
  assert.deepEqual(files(), [nameOf('2027-04-15'), ...others]);
  assert.deepEqual(gardenOf(nameOf('2027-04-15')), SAMPLE);
  for (const name of others) {
    assert.equal(readFileSync(join(folder, name), 'utf8'), 'something else');
  }
});

for (const [what, moment] of [
  ['is written', 'VACUUM INTO ?'],
  ['is checked', 'PRAGMA integrity_check'],
] as const) {
  test(`a copy that another server finishes while this one ${what} stays as it is`, (t) => {
    importSample();
    clockAt(t, '2027-04-15T12:00');
    const file = join(folder, nameOf('2027-04-15'));
    const other = nightlyCopies({ data, folder, now: () => new Date() });
    let finished: number | undefined;
    onceBefore(t, moment, () => {
      other.start();
      other.stop();
      finished = statSync(file).ino;
    });
    copies.start();
    assert.equal(statSync(file).ino, finished);
    assert.deepEqual(files(), [nameOf('2027-04-15')]);
    assert.deepEqual(gardenOf(nameOf('2027-04-15')), SAMPLE);
    assert.deepEqual(other.newest(), { day: '2027-04-15', ok: true });
    assert.deepEqual(copies.newest(), { day: '2027-04-15', ok: true });
  });
}

test('a broken file that takes the name during the copy is not written over', (t) => {
  t.mock.method(console, 'error', () => undefined);
  importSample();
  clockAt(t, '2027-04-15T12:00');
  const file = join(folder, nameOf('2027-04-15'));
  onceBefore(t, 'PRAGMA integrity_check', () => writeFileSync(file, 'half'));
  copies.start();
  assert.deepEqual(copies.newest(), { day: '2027-04-15', ok: false });
  assert.deepEqual(files(), [nameOf('2027-04-15')]);
  assert.equal(readFileSync(file, 'utf8'), 'half');
});

for (const [what, part] of [
  ['an empty', 0],
  ['a half-written', 0.5],
] as const) {
  test(`${what} copy of tonight does not count, stays and is tried again after an hour`, (t) => {
    const log = t.mock.method(console, 'error', () => undefined);
    importSample();
    const clock = clockAt(t, '2027-04-15T12:00');
    copies.start();
    copies.stop();
    const file = join(folder, nameOf('2027-04-15'));
    const whole = readFileSync(file);
    const broken = whole.subarray(0, whole.length * part);
    writeFileSync(file, broken);

    copies = nightlyCopies({ data, folder, now: () => new Date() });
    copies.start();
    assert.deepEqual(copies.newest(), { day: '2027-04-15', ok: false });
    assert.deepEqual(readFileSync(file), broken);
    assert.equal(log.mock.callCount(), 1);

    rmSync(file);
    clock.tick(59 * MINUTE);
    assert.deepEqual(files(), []);
    clock.tick(MINUTE);
    assert.deepEqual(copies.newest(), { day: '2027-04-15', ok: true });
    assert.deepEqual(gardenOf(nameOf('2027-04-15')), SAMPLE);
  });
}

test('a broken newest copy gets a new one although nothing has changed', (t) => {
  importSample();
  const clock = clockAt(t, '2027-04-15T12:00');
  copies.start();
  const file = join(folder, nameOf('2027-04-15'));
  // The second page has a part of the garden, and the last change can still be read.
  writeFileSync(file, readFileSync(file).fill(0xff, 4096, 8192));
  clock.tick(16 * HOUR);
  assert.deepEqual(copies.newest(), { day: '2027-04-16', ok: true });
  assert.deepEqual(gardenOf(nameOf('2027-04-16')), SAMPLE);
});

const FIRST_PHOTO = `${'a'.repeat(64)}.jpg`;
const SECOND_PHOTO = `${'b'.repeat(64)}.jpg`;

function addPhoto(name: string): void {
  mkdirSync(join(data, 'photos'), { recursive: true });
  writeFileSync(join(data, 'photos', name), `the photo ${name}`);
}

const photos = () => readdirSync(join(folder, 'photos')).sort();
const photoOf = (name: string) => readFileSync(join(folder, 'photos', name), 'utf8');

// Gives what puts the real one back, which the end of the test does too.
function copyFilesWith(t: TestContext, copy: typeof fs.copyFileSync): () => void {
  const { mock } = t.mock.method(fs, 'copyFileSync', copy);
  const putBack = () => {
    mock.restore();
    syncBuiltinESMExports();
  };
  t.after(putBack);
  // Without this the code under test would keep the function that it has imported.
  syncBuiltinESMExports();
  return putBack;
}

test('a new photo is copied on a night on which the garden has a new change', (t) => {
  importSample();
  const clock = clockAt(t, '2027-04-15T12:00');
  copies.start();
  addPhoto(FIRST_PHOTO);
  rename('Втора градина');
  clock.tick(24 * HOUR);
  assert.deepEqual(files(), [nameOf('2027-04-15'), nameOf('2027-04-16'), 'photos']);
  assert.deepEqual(photos(), [FIRST_PHOTO]);
  assert.equal(photoOf(FIRST_PHOTO), `the photo ${FIRST_PHOTO}`);
  assert.equal(statSync(join(folder, 'photos')).mode & 0o777, 0o700);
  assert.deepEqual(copies.newest(), { day: '2027-04-16', ok: true });
});

test('a new photo is copied on a night on which the garden has no new change', (t) => {
  importSample();
  const clock = clockAt(t, '2027-04-15T12:00');
  copies.start();
  addPhoto(FIRST_PHOTO);
  clock.tick(24 * HOUR);
  assert.deepEqual(files(), [nameOf('2027-04-15'), 'photos']);
  assert.deepEqual(photos(), [FIRST_PHOTO]);
  assert.equal(photoOf(FIRST_PHOTO), `the photo ${FIRST_PHOTO}`);
  assert.deepEqual(copies.newest(), { day: '2027-04-15', ok: true });
});

test('a new photo is copied at a start after the copy of the last night was made', (t) => {
  importSample();
  clockAt(t, '2027-04-15T12:00');
  copies.start();
  copies.stop();
  addPhoto(FIRST_PHOTO);
  copies = nightlyCopies({ data, folder, now: () => new Date() });
  copies.start();
  assert.deepEqual(photos(), [FIRST_PHOTO]);
  assert.deepEqual(copies.newest(), { day: '2027-04-15', ok: true });
});

test('a photo is copied although nobody has described the garden yet', (t) => {
  addPhoto(FIRST_PHOTO);
  clockAt(t, '2027-04-15T12:00');
  copies.start();
  assert.deepEqual(files(), ['photos']);
  assert.deepEqual(photos(), [FIRST_PHOTO]);
  assert.equal(copies.newest(), null);
});

test('a photo that is copied already is not written again and stays when the site has it no more', (t) => {
  importSample();
  addPhoto(FIRST_PHOTO);
  const clock = clockAt(t, '2027-04-15T12:00');
  copies.start();
  const { ino, mtimeMs } = statSync(join(folder, 'photos', FIRST_PHOTO));
  addPhoto(SECOND_PHOTO);
  clock.tick(24 * HOUR);
  assert.deepEqual(photos(), [FIRST_PHOTO, SECOND_PHOTO]);
  const after = statSync(join(folder, 'photos', FIRST_PHOTO));
  assert.deepEqual([after.ino, after.mtimeMs], [ino, mtimeMs]);

  rmSync(join(data, 'photos'), { recursive: true });
  clock.tick(24 * HOUR);
  assert.deepEqual(photos(), [FIRST_PHOTO, SECOND_PHOTO]);
  assert.deepEqual(copies.newest(), { day: '2027-04-15', ok: true });
});

test('a folder for photos that has none yet makes none in the copies', (t) => {
  importSample();
  mkdirSync(join(data, 'photos'));
  clockAt(t, '2027-04-15T12:00');
  copies.start();
  assert.deepEqual(files(), [nameOf('2027-04-15')]);
  assert.deepEqual(copies.newest(), { day: '2027-04-15', ok: true });
});

test('a photo that is still on its way to the site is not copied', (t) => {
  importSample();
  addPhoto(FIRST_PHOTO);
  addPhoto(`${SECOND_PHOTO}.unfinished-1`);
  clockAt(t, '2027-04-15T12:00');
  copies.start();
  assert.deepEqual(photos(), [FIRST_PHOTO]);
});

test('a photo that cannot be copied is told, keeps no other back and is tried again after an hour', (t) => {
  const log = t.mock.method(console, 'error', () => undefined);
  importSample();
  addPhoto(FIRST_PHOTO);
  addPhoto(SECOND_PHOTO);
  mkdirSync(join(folder, 'photos', FIRST_PHOTO), { recursive: true });
  const clock = clockAt(t, '2027-04-15T12:00');
  copies.start();
  assert.deepEqual(copies.newest(), { day: '2027-04-15', ok: false });
  assert.deepEqual(gardenOf(nameOf('2027-04-15')), SAMPLE);
  assert.deepEqual(photos(), [FIRST_PHOTO, SECOND_PHOTO]);
  assert.equal(photoOf(SECOND_PHOTO), `the photo ${SECOND_PHOTO}`);
  assert.equal(log.mock.callCount(), 1);
  assert.match(String(log.mock.calls[0]?.arguments[0]), new RegExp(FIRST_PHOTO));

  rmSync(join(folder, 'photos', FIRST_PHOTO), { recursive: true });
  clock.tick(59 * MINUTE);
  assert.deepEqual(photos(), [SECOND_PHOTO]);
  assert.deepEqual(copies.newest(), { day: '2027-04-15', ok: false });
  clock.tick(MINUTE);
  assert.deepEqual(photos(), [FIRST_PHOTO, SECOND_PHOTO]);
  assert.equal(photoOf(FIRST_PHOTO), `the photo ${FIRST_PHOTO}`);
  assert.deepEqual(copies.newest(), { day: '2027-04-15', ok: true });
});

test('a photo has its name in the copies only when it is whole', (t) => {
  t.mock.method(console, 'error', () => undefined);
  importSample();
  addPhoto(FIRST_PHOTO);
  const clock = clockAt(t, '2027-04-15T12:00');
  // The disk is full after the first half.
  let namesAtHalf: string[] = [];
  const freeTheDisk = copyFilesWith(t, (_photo, file) => {
    writeFileSync(file, 'the ph');
    namesAtHalf = photos();
    throw new Error('no space left');
  });
  copies.start();
  assert.equal(namesAtHalf.length, 1);
  assert.notEqual(namesAtHalf[0], FIRST_PHOTO);
  assert.deepEqual(photos(), []);
  assert.deepEqual(copies.newest(), { day: '2027-04-15', ok: false });

  freeTheDisk();
  clock.tick(HOUR);
  assert.equal(photoOf(FIRST_PHOTO), `the photo ${FIRST_PHOTO}`);
  assert.deepEqual(copies.newest(), { day: '2027-04-15', ok: true });
});

test('two servers that copy the same photo at the same time do not disturb each other', (t) => {
  importSample();
  addPhoto(FIRST_PHOTO);
  clockAt(t, '2027-04-15T12:00');
  const other = nightlyCopies({ data, folder, now: () => new Date() });
  const copyFile = fs.copyFileSync;
  let otherStarted = false;
  copyFilesWith(t, (photo, file, mode) => {
    copyFile(photo, file, mode);
    if (!otherStarted) {
      otherStarted = true;
      other.start();
      other.stop();
    }
  });
  copies.start();
  assert.deepEqual(other.newest(), { day: '2027-04-15', ok: true });
  assert.deepEqual(copies.newest(), { day: '2027-04-15', ok: true });
  assert.deepEqual(photos(), [FIRST_PHOTO]);
  assert.equal(photoOf(FIRST_PHOTO), `the photo ${FIRST_PHOTO}`);
});

test('the next copy comes at 3 o’clock of the own time', () => {
  const next = (time: string) => nextCopy(new Date(time)).toISOString();
  assert.equal(next('2027-04-15T21:00:00+03:00'), '2027-04-16T00:00:00.000Z');
  assert.equal(next('2027-04-16T02:59:59+03:00'), '2027-04-16T00:00:00.000Z');
  assert.equal(next('2027-04-16T03:00:00+03:00'), '2027-04-17T00:00:00.000Z');
  assert.equal(next('2027-04-16T03:00:01+03:00'), '2027-04-17T00:00:00.000Z');
  assert.equal(next('2027-12-31T21:00:00+02:00'), '2028-01-01T01:00:00.000Z');
});

test('the night that has 3 o’clock twice gets one copy', (t) => {
  importSample();
  const clock = clockAt(t, '2027-10-30T21:00');
  copies.start();
  rename('Втора градина');
  clock.tick(6 * HOUR + MINUTE);
  rename('Трета градина');
  clock.tick(6 * HOUR);
  assert.deepEqual(files(), [nameOf('2027-10-30'), nameOf('2027-10-31')]);
  assert.equal(gardenOf(nameOf('2027-10-31'))?.name, 'Втора градина');
});

test('the time of the next copy is right in the night when the clocks change', () => {
  const next = (time: string) => nextCopy(new Date(time)).toISOString();
  // In March the clocks go from 3 to 4 o'clock, so 4 is the first minute after 3.
  assert.equal(next('2027-03-27T21:00:00+02:00'), '2027-03-28T01:00:00.000Z');
  assert.equal(next('2027-03-28T04:00:00+03:00'), '2027-03-29T00:00:00.000Z');
  // In October they go from 4 back to 3, and the first of the two counts.
  assert.equal(next('2027-10-30T21:00:00+03:00'), '2027-10-31T00:00:00.000Z');
  assert.equal(next('2027-10-31T03:30:00+03:00'), '2027-11-01T01:00:00.000Z');
  assert.equal(next('2027-10-31T03:00:00+02:00'), '2027-11-01T01:00:00.000Z');
});
