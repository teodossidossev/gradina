import { randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  copyFileSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
  type Dirent,
} from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { isDay, type Day } from '../shared/day.ts';
import { photoName } from '../shared/garden.ts';

export interface CopyTry {
  // The day of the night to which the copy belongs.
  day: Day;
  ok: boolean;
}

export interface Copies {
  // Makes the copy of the last night when it is missing, and from then on one each night.
  start(): void;
  stop(): void;
  // The newest try, or the newest copy when tonight there was nothing new to copy. Null before both.
  newest(): CopyTry | null;
}

export interface CopyOptions {
  // The folder with `garden.sqlite`, and with `photos` when there are any.
  data: string;
  // The folder of the copies.
  folder: string;
  now: () => Date;
}

const HOUR_OF_COPY = 3;
const CHECK_MS = 60_000;
const RETRY_MS = 3_600_000;
const DAYS_KEPT = 30;
const WAIT_FOR_OTHERS_MS = 5000;

export function nightlyCopies({ data, folder, now }: CopyOptions): Copies {
  let newest: CopyTry | null = null;
  let timer: NodeJS.Timeout | undefined;
  let due = new Date(0);

  const copyWhenDue = (): void => {
    const time = now();
    // When the clock was set back, the next copy comes earlier than was thought.
    if (time < due && nextCopy(time) >= due) {
      return;
    }
    const night = lastNight(time);
    due = nextCopy(time);
    try {
      const day = writeCopy(data, folder, night);
      // Also when the garden needed no copy. After it, so that every photo that the copy names is there.
      copyPhotos(join(data, 'photos'), join(folder, 'photos'));
      newest = day === null ? null : { day, ok: true };
    } catch (error) {
      // The site is worth more than its copy, so it goes on.
      console.error(`The copy of ${night} failed: ${(error as Error).message}`);
      newest = { day: night, ok: false };
      due = new Date(Math.min(due.getTime(), time.getTime() + RETRY_MS));
    }
  };

  return {
    start(): void {
      copyWhenDue();
      // Not one long timer: that one would not notice a computer that slept or a clock that was set.
      timer = setInterval(copyWhenDue, CHECK_MS);
    },
    stop: () => clearInterval(timer),
    newest: () => newest,
  };
}

// The first 3 o'clock after this time. On the night when that hour is left out it is the moment of
// the change, and when the hour comes twice, the first of the two.
export function nextCopy(now: Date): Date {
  const today = copyTime(now, 0);
  return now < today ? today : copyTime(now, 1);
}

function lastNight(now: Date): Day {
  const night = now < copyTime(now, 0) ? copyTime(now, -1) : now;
  const [month, day] = [night.getMonth() + 1, night.getDate()].map((part) =>
    String(part).padStart(2, '0'),
  );
  return `${night.getFullYear()}-${month}-${day}`;
}

function copyTime(now: Date, daysLater: number): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysLater, HOUR_OF_COPY);
}

// Gives the day of the newest copy of this garden, which is an older one when nothing has changed
// since, and null while there is no garden to copy.
function writeCopy(data: string, folder: string, night: Day): Day | null {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const days = daysOfCopies(folder);
  if (days.includes(night)) {
    checkStanding(join(folder, nameOf(night)));
    return night;
  }
  // A copy of a later day comes from a clock that was wrong.
  const before = days.findLast((day) => day < night) ?? null;
  const garden = openToRead(join(data, 'garden.sqlite'));
  try {
    const state = stateOf(garden);
    if (state === null) {
      return null;
    }
    if (before !== null && isCopyOf(state, join(folder, nameOf(before)))) {
      return before;
    }
    writeWhole(garden, folder, nameOf(night));
  } finally {
    garden.close();
  }
  removeOldCopies(folder, night);
  return night;
}

function writeWhole(garden: DatabaseSync, folder: string, name: string): void {
  // A folder of its own for each try: another server may be making its copy in the same place, and
  // SQLite may put a journal beside the file.
  const own = mkdtempSync(join(folder, 'garden.sqlite.unfinished-'));
  try {
    const unfinished = join(own, name);
    // SQLite takes an empty file as it is, so nobody else can read the copy at any moment.
    writeFileSync(unfinished, '', { flag: 'wx', mode: 0o600 });
    garden.prepare('VACUUM INTO ?').run(unfinished);
    checkCopy(unfinished);
    // SQLite does not wait for the disk here, and after a power cut the name could stand for nothing.
    flush(unfinished);
    publish(unfinished, join(folder, name));
  } finally {
    rmSync(own, { recursive: true, force: true });
  }
}

// A second name and not a rename, because that would replace what took the name in the meantime.
function publish(unfinished: string, file: string): void {
  try {
    linkSync(unfinished, file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
      throw error;
    }
    checkStanding(file);
  }
}

// What stands under the name of a copy already is never written over, but it has to be one.
function checkStanding(file: string): void {
  if (!lstatSync(file).isFile()) {
    throw new Error(`something else stands at ${file}`);
  }
  try {
    checkCopy(file);
  } catch (error) {
    throw new Error(`${file} stands there already: ${(error as Error).message}`, { cause: error });
  }
}

function checkCopy(file: string): State {
  const copy = openToRead(file);
  try {
    const rows = copy.prepare('PRAGMA integrity_check').all() as { integrity_check: string }[];
    const problem = rows.map((row) => row.integrity_check).find((text) => text !== 'ok');
    if (problem !== undefined) {
      throw new Error(`the copy is not sound: ${problem}`);
    }
    const state = stateOf(copy);
    if (state === null) {
      throw new Error('the copy has no garden');
    }
    return state;
  } finally {
    copy.close();
  }
}

// The name of a photo comes from its content, so what has the name already is not read again.
function copyPhotos(from: string, to: string): void {
  const copied = new Set(
    entriesOf(to)
      .filter((entry) => entry.isFile())
      .map(({ name }) => name),
  );
  const missing = entriesOf(from)
    .map(({ name }) => name)
    .filter((name) => photoName.safeParse(name).success && !copied.has(name));
  if (missing.length === 0) {
    return;
  }
  mkdirSync(to, { recursive: true, mode: 0o700 });
  const failures: string[] = [];
  for (const name of missing) {
    try {
      copyPhoto(join(from, name), join(to, name));
    } catch (error) {
      // One that fails each night must not keep the others from their copy.
      failures.push((error as Error).message);
    }
  }
  if (failures.length > 0) {
    throw new Error(`photos not copied: ${failures.length}, the first one: ${failures[0]}`);
  }
}

function copyPhoto(photo: string, file: string): void {
  // A name of its own for each try, because another server may be copying the same photo.
  const unfinished = `${file}.unfinished-${randomUUID()}`;
  try {
    copyFileSync(photo, unfinished, constants.COPYFILE_EXCL);
    // After a power cut the name could stand for nothing, and nobody would copy the photo again.
    flush(unfinished);
    renameSync(unfinished, file);
  } catch (error) {
    rmSync(unfinished, { force: true });
    throw error;
  }
}

// None while there is no such folder.
function entriesOf(folder: string): Dirent[] {
  try {
    return readdirSync(folder, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }
}

function flush(file: string): void {
  const open = openSync(file, 'r');
  try {
    fsyncSync(open);
  } finally {
    closeSync(open);
  }
}

// The copy of tonight is safe already, so a failure here does not count against it.
function removeOldCopies(folder: string, night: Day): void {
  try {
    // Copies of later days, from a clock that was wrong, would push out those of the right nights.
    const upToNow = daysOfCopies(folder).filter((day) => day <= night);
    const older = upToNow.slice(0, -DAYS_KEPT);
    const monthOf = (day: Day | undefined) => day?.slice(0, 7);
    // They are in order, so one that follows another of its month is not the first there.
    const spare = older.filter((day, index) => monthOf(day) === monthOf(older[index - 1]));
    for (const day of spare) {
      // Another server may have removed it by now.
      rmSync(join(folder, nameOf(day)), { force: true });
    }
  } catch (error) {
    console.error(`The old copies were not removed: ${(error as Error).message}`);
  }
}

// The oldest first.
function daysOfCopies(folder: string): Day[] {
  return readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map(({ name }) => /^garden-(\d{4}-\d{2}-\d{2})\.sqlite$/.exec(name)?.[1] ?? '')
    .filter(isDay)
    .sort();
}

function nameOf(day: Day): string {
  return `garden-${day}.sqlite`;
}

// What tells one state of the file from another.
interface State {
  // The number alone is not enough: a garden that was put back gives the same numbers once more.
  change: unknown;
  // Whole, because a tick is no change and has no number.
  ticks: unknown[];
}

// Null while there is no garden.
function stateOf(database: DatabaseSync): State | null {
  const change = database
    .prepare('SELECT number, at FROM changes ORDER BY number DESC LIMIT 1')
    .get();
  return change === undefined ? null : { change, ticks: ticksOf(database) };
}

// A copy from before the ticks has no such table.
function ticksOf(database: DatabaseSync): unknown[] {
  const table = database
    .prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'ticks'")
    .get();
  return table === undefined ? [] : database.prepare('SELECT * FROM ticks ORDER BY work').all();
}

function isCopyOf(state: State, file: string): boolean {
  try {
    return isDeepStrictEqual(checkCopy(file), state);
  } catch {
    // What is not sound protects nothing, so there has to be a new one.
    return false;
  }
}

function openToRead(file: string): DatabaseSync {
  return new DatabaseSync(file, { readOnly: true, timeout: WAIT_FOR_OTHERS_MS });
}
