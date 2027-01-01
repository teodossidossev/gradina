import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { Assistant, FailureReason } from '../shared/chat.ts';
import type { Day } from '../shared/day.ts';
import { gardenSchema, type Garden } from '../shared/garden.ts';
import { checkGarden, LISTS, type Finding, type List } from '../shared/rules.ts';
import { workOf, type Tick } from '../shared/works.ts';

export interface Who {
  // The Tailscale login, or null for somebody at this computer.
  login: string | null;
  name: string;
}

export interface Actor {
  who: Who;
  via: 'mcp' | 'site';
  // The number of the question of the chat with which the change is kept.
  question?: number;
}

export interface Change {
  number: number;
  // ISO 8601 in UTC.
  at: string;
  who: Who;
  via: 'import' | 'mcp' | 'site';
  // What was done, in one Bulgarian sentence, because the pages show it.
  summary: string;
  // The change that this one reverses.
  undoes: number | null;
  // The change that reverses this one now.
  undone: number | null;
}

export type Operation =
  | {
      [L in List]:
        | { do: 'add'; list: L; item: Garden[L][number] }
        | { do: 'change'; list: L; id: string; fields: Partial<Omit<Garden[L][number], 'id'>> }
        | { do: 'remove'; list: L; id: string };
    }[List]
  | { do: 'garden'; fields: Partial<Pick<Garden, 'name' | 'area' | 'frost'>> };

// What to do with a garden, from what it is now.
export type Plan = (now: { garden: Garden; ticks: Tick[] }) => {
  ops: Operation[];
  summary: string;
};

export interface TrialResult {
  // How many things the change records: those that are different, or all of them for a change of the
  // whole garden. The name, the area and the frost days are one thing.
  touched: number;
  // Those that were not there before the change.
  remarks: Finding[];
}

export interface ChangeResult extends TrialResult {
  change: Change;
}

// A question of the chat as the file keeps it.
export interface KeptQuestion {
  number: number;
  // ISO 8601 in UTC.
  at: string;
  question: string;
  // The id of the entry of the journal that it is about. Left out when it is about none.
  entry?: string;
  // The program that was asked.
  assistant: Assistant;
  // The id of its conversation, or null until the program has told it.
  conversation: string | null;
  // Whether the program was started with it for a new conversation.
  isNew: boolean;
  answer: string | null;
  failed: boolean;
  // Why it has failed. Null also for a failure from before the reasons were kept.
  reason: FailureReason | null;
  // The numbers of the changes that were made for it, in their order.
  changes: number[];
}

export type NewQuestion = Pick<KeptQuestion, 'question' | 'entry' | 'assistant'>;
// What becomes known of a question after it was kept. Its changes are not among this: they are written
// with the change itself.
export type QuestionChange = Partial<
  Pick<KeptQuestion, 'conversation' | 'isNew' | 'answer' | 'failed' | 'reason'>
>;

export interface Store {
  // The garden, the number of the last change and the ticks of the works that the garden has now, by
  // the id of the work. All of them are of the same moment.
  read(): { garden: Garden | null; version: number; ticks: Tick[] };
  // All of the operations or none of them.
  change(ops: Operation[], by: Actor & { summary: string }): ChangeResult;
  // As `change`, for operations that follow from what the garden is. `plan` gets it as `read` tells it,
  // and no other process writes between the two. When `plan` throws, nothing is written.
  changeFrom(plan: Plan, by: Actor): ChangeResult;
  // What `change` would answer, or its refusal, without writing anything.
  try(ops: Operation[]): TrialResult;
  undo(number: number, by: Actor): ChangeResult;
  // The newest first.
  changes(limit: number): Change[];
  // The changes with these numbers, in the order of the numbers.
  changesNumbered(numbers: number[]): Pick<Change, 'number' | 'summary' | 'undone'>[];
  importGarden(garden: Garden, options: { who: Who; replace: boolean }): ChangeResult;
  // Says that a work of the garden is done, in the place of what was said of it before. The tick
  // never tells the login, also when `who` has no other name.
  tick(work: string, day: Day, who: Who): Tick;
  // Takes the tick of a work of the garden away, when there is one.
  untick(work: string): void;
  // Another text than before after every tick that is made, replaced or taken away.
  tickMark(): string;
  // Another number than before after a write by another connection, not after one by this store.
  dataVersion(): number;
  // Tells the number of every change that this store writes, once it is written, which
  // `dataVersion` cannot tell. A tick has no number, so after one the last number comes again. The
  // listener must not throw. The answer ends it.
  onChange(listener: (number: number) => void): () => void;
  // The last questions, the oldest first.
  questions(limit: number): KeptQuestion[];
  addQuestion(question: NewQuestion): KeptQuestion;
  // Writes these fields of a question and leaves its others as they are, also those that only a later
  // release knows.
  changeQuestion(number: number, fields: QuestionChange): void;
  // The number of the first question of all that has an answer, or null.
  firstAnswered(): number | null;
  // The newest id of a conversation that is kept, with the assistant that knows it, or null.
  lastConversation(): { id: string; assistant: Assistant } | null;
  close(): void;
}

type Code =
  | 'no_garden'
  | 'garden_exists'
  | 'invalid_operation'
  | 'no_change'
  | 'not_found'
  | 'already_undone'
  | 'changed_since'
  | 'page_expired'
  | 'breaks_rules';

// What was asked of the garden is refused, and nothing was written.
export class StoreError extends Error {
  readonly code: Code;
  // The changes that stand in the way of an undo, the newest first.
  readonly later: number[];
  readonly errors: Finding[];

  constructor(
    code: Code,
    message: string,
    { later = [], errors = [] }: { later?: number[]; errors?: Finding[] } = {},
  ) {
    super(message);
    this.name = 'StoreError';
    this.code = code;
    this.later = later;
    this.errors = errors;
  }
}

export const unknownWork = (id: string): StoreError =>
  new StoreError('not_found', `The garden has no work with the id ${id}.`);

// Who has ticked a work, when only the login could tell it.
const WITHOUT_NAME = 'без име';

const FORMAT = 1;
const WAIT_FOR_OTHERS_MS = 5000;
const SQLITE_BUSY = 5;

// The name, the area and the frost days are one row, in a list of their own.
const GARDEN = 'garden';
const GARDEN_KEY = keyOf(GARDEN, '');

const TABLES = `
  CREATE TABLE things (
    list TEXT NOT NULL,
    id TEXT NOT NULL,
    place INTEGER NOT NULL,
    json TEXT NOT NULL,
    PRIMARY KEY (list, id)
  ) STRICT;

  CREATE TABLE changes (
    number INTEGER PRIMARY KEY,
    at TEXT NOT NULL,
    login TEXT,
    name TEXT NOT NULL,
    via TEXT NOT NULL,
    summary TEXT NOT NULL,
    undoes INTEGER,
    undone INTEGER,
    -- 1 for a change of the whole garden, which overlaps every other one.
    whole INTEGER NOT NULL
  ) STRICT;

  -- How each thing was before and after a change. Null where it was not there.
  CREATE TABLE touched (
    change INTEGER NOT NULL,
    list TEXT NOT NULL,
    id TEXT NOT NULL,
    before_place INTEGER,
    before_json TEXT,
    after_place INTEGER,
    after_json TEXT,
    PRIMARY KEY (change, list, id)
  ) STRICT;
`;

// Beside the format and not a new one, because a release from before the ticks still has to open the
// file. It leaves this table alone.
const TICKS = `
  CREATE TABLE IF NOT EXISTS ticks (
    work TEXT PRIMARY KEY,
    day TEXT NOT NULL,
    at TEXT NOT NULL,
    login TEXT,
    name TEXT NOT NULL
  ) STRICT;
`;

// Beside the format for the same reason. The fields of a question are JSON, so that a later release can
// add one and this one still leaves it alone.
const QUESTIONS = `
  CREATE TABLE IF NOT EXISTS questions (number INTEGER PRIMARY KEY, json TEXT NOT NULL) STRICT;
`;

// The types say the same, but an operation comes from outside, where nobody checked them.
const list = z.enum(LISTS);
const operations = z.array(
  z.discriminatedUnion('do', [
    z.strictObject({ do: z.literal('add'), list, item: z.looseObject({ id: z.string() }) }),
    z.strictObject({
      do: z.literal('change'),
      list,
      id: z.string(),
      fields: z.looseObject({ id: z.never('an id does not change').optional() }),
    }),
    z.strictObject({ do: z.literal('remove'), list, id: z.string() }),
    z.strictObject({
      do: z.literal('garden'),
      fields: z.strictObject({
        name: z.unknown().optional(),
        area: z.unknown().optional(),
        frost: z.unknown().optional(),
      }),
    }),
  ]),
);

interface Thing {
  list: List | typeof GARDEN;
  id: string;
  // Grows with every new thing of the list and is never given twice.
  place: number;
  value: object;
}

type Things = Map<string, Thing>;

interface ThingRow {
  list: Thing['list'];
  id: string;
  place: number;
  json: string;
}

interface ChangeRow extends Omit<Change, 'who'> {
  login: string | null;
  name: string;
  whole: number;
}

interface QuestionRow {
  number: number;
  json: string;
}

export function openStore(folder: string): Store {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const file = join(folder, 'garden.sqlite');
  const database = new DatabaseSync(file, { timeout: WAIT_FOR_OTHERS_MS });
  try {
    prepare(database, file);
  } catch (error) {
    database.close();
    throw error;
  }
  return new SqliteStore(database);
}

function prepare(database: DatabaseSync, file: string): void {
  const format = (): number =>
    (database.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  if (format() > FORMAT) {
    throw new Error(
      `The file ${file} has the version ${format()} of a newer site, and this one knows only ${FORMAT}.`,
    );
  }
  switchToWal(database);
  transaction(database, 'IMMEDIATE', () => {
    // Asked only now, because another process may have made the tables while this one waited.
    if (format() === 0) {
      database.exec(TABLES);
      database.exec(`PRAGMA user_version = ${FORMAT}`);
    }
    database.exec(TICKS);
    database.exec(QUESTIONS);
  });
}

// SQLite does not wait here by itself: on a new file it refuses at once while another process, such
// as the command beside the server, does the same.
function switchToWal(database: DatabaseSync): void {
  const end = performance.now() + WAIT_FOR_OTHERS_MS;
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (;;) {
    try {
      database.exec('PRAGMA journal_mode = WAL');
      return;
    } catch (error) {
      const isBusy = (error as { errcode?: number }).errcode === SQLITE_BUSY;
      if (!isBusy || performance.now() > end) {
        throw error;
      }
      Atomics.wait(pause, 0, 0, 20);
    }
  }
}

function transaction<T>(
  database: DatabaseSync,
  kind: 'DEFERRED' | 'IMMEDIATE',
  work: () => T,
  end: 'COMMIT' | 'ROLLBACK' = 'COMMIT',
): T {
  database.exec(`BEGIN ${kind}`);
  try {
    const result = work();
    database.exec(end);
    return result;
  } catch (error) {
    // SQLite ends the transaction by itself after some failures, such as a full disk.
    if (database.isTransaction) {
      database.exec('ROLLBACK');
    }
    throw error;
  }
}

class SqliteStore implements Store {
  readonly #database: DatabaseSync;
  readonly #listeners = new Set<(number: number) => void>();

  constructor(database: DatabaseSync) {
    this.#database = database;
  }

  read(): { garden: Garden | null; version: number; ticks: Tick[] } {
    return transaction(this.#database, 'DEFERRED', () => {
      const garden = gardenOf(this.#things());
      return { garden, version: this.#lastNumber(), ticks: this.#ticksOf(garden) };
    });
  }

  change(ops: Operation[], by: Actor & { summary: string }): ChangeResult {
    return this.#write(() => this.#changed(ops, by), by.question);
  }

  changeFrom(plan: Plan, { who, via, question }: Actor): ChangeResult {
    return this.#write(() => {
      const garden = gardenOf(this.#things());
      if (garden === null) {
        throw noGarden();
      }
      const { ops, summary } = plan({ garden, ticks: this.#ticksOf(garden) });
      return this.#changed(ops, { who, via, summary });
    }, question);
  }

  try(ops: Operation[]): TrialResult {
    // Nobody ever reads who made it, because the rollback leaves nothing of it.
    const by = { who: { login: null, name: '' }, via: 'mcp', summary: '' } as const;
    const work = (): ChangeResult => this.#changed(ops, by);
    const { touched, remarks } = transaction(this.#database, 'IMMEDIATE', work, 'ROLLBACK');
    return { touched, remarks };
  }

  undo(number: number, { who, via, question }: Actor): ChangeResult {
    return this.#write(() => {
      const target = this.#database
        .prepare('SELECT * FROM changes WHERE number = ?')
        .get(number) as ChangeRow | undefined;
      if (target === undefined) {
        throw new StoreError('not_found', `There is no change ${number}.`);
      }
      if (target.undone !== null) {
        throw new StoreError(
          'already_undone',
          `The change ${number} is undone already by the change ${target.undone}.`,
        );
      }
      const later = this.#laterThan(target);
      if (later.length > 0) {
        throw new StoreError(
          'changed_since',
          `The same things have changed since the change ${number}: ${later.join(', ')}.`,
          { later },
        );
      }
      const before = this.#things();
      const after = this.#restored(before, number);
      const remarks = checkChange(gardenOf(before), gardenOf(after));
      const summary = `Върната е промяна ${number}.`;
      const whole = target.whole === 1;
      const saved = this.#save(before, after, { who, via, summary, whole, undoes: number });
      this.#markUndone(saved.change);
      return { ...saved, remarks };
    }, question);
  }

  changes(limit: number): Change[] {
    const rows = this.#database
      .prepare('SELECT * FROM changes ORDER BY number DESC LIMIT ?')
      .all(limit) as unknown as ChangeRow[];
    return rows.map(({ number, at, login, name, via, summary, undoes, undone }) => ({
      number,
      at,
      who: { login, name },
      via,
      summary,
      undoes,
      undone,
    }));
  }

  changesNumbered(numbers: number[]): Pick<Change, 'number' | 'summary' | 'undone'>[] {
    const rows = this.#database
      .prepare(
        `SELECT number, summary, undone FROM json_each(?) AS wanted
         JOIN changes ON number = wanted.value ORDER BY wanted.key`,
      )
      .all(JSON.stringify(numbers)) as unknown as ChangeRow[];
    return rows.map(({ number, summary, undone }) => ({ number, summary, undone }));
  }

  importGarden(garden: Garden, { who, replace }: { who: Who; replace: boolean }): ChangeResult {
    return this.#write(() => {
      const before = this.#things();
      const stored = gardenOf(before);
      // Two entries with one id would be one row, so the document is checked before it is taken apart.
      checkChange(stored, garden);
      const after = asStored(thingsOf(garden));
      const imported = gardenOf(after);
      const remarks = checkChange(stored, imported);
      if (isDeepStrictEqual(imported, stored)) {
        throw new StoreError('no_change', 'This garden is stored already.');
      }
      if (stored !== null && !replace) {
        throw new StoreError('garden_exists', 'There is a garden already.');
      }
      const summary = 'Внесена е градина от файл.';
      const saved = this.#save(before, after, { who, via: 'import', summary, whole: true });
      return { ...saved, remarks };
    });
  }

  tick(work: string, day: Day, { login, name }: Who): Tick {
    // Without a display name the login is the name of a visitor, and a tick tells it to nobody.
    const isLogin = name.toLowerCase() === login?.toLowerCase();
    const who = isLogin ? WITHOUT_NAME : name;
    this.#writeTick(work, () =>
      this.#database
        .prepare('INSERT OR REPLACE INTO ticks (work, day, at, login, name) VALUES (?, ?, ?, ?, ?)')
        .run(work, day, this.#timeOfTick(), login, who),
    );
    return { work, day, who };
  }

  untick(work: string): void {
    this.#writeTick(work, () =>
      this.#database.prepare('DELETE FROM ticks WHERE work = ?').run(work),
    );
  }

  tickMark(): string {
    const { count, newest } = this.#storedTicks();
    return `${count} ${newest ?? ''}`;
  }

  dataVersion(): number {
    const row = this.#database.prepare('PRAGMA data_version').get();
    return (row as { data_version: number }).data_version;
  }

  onChange(listener: (number: number) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  questions(limit: number): KeptQuestion[] {
    const rows = this.#database
      .prepare('SELECT number, json FROM questions ORDER BY number DESC LIMIT ?')
      .all(limit) as unknown as QuestionRow[];
    return rows.map(questionOf).reverse();
  }

  addQuestion({ question, entry, assistant }: NewQuestion): KeptQuestion {
    const at = new Date().toISOString();
    const fields = {
      at,
      question,
      ...(entry === undefined ? {} : { entry }),
      assistant,
      conversation: null,
      isNew: false,
      answer: null,
      failed: false,
      reason: null,
      changes: [],
    };
    // SQLite gives the number, which is one more than the highest.
    const { lastInsertRowid } = this.#database
      .prepare('INSERT INTO questions (json) VALUES (?)')
      .run(JSON.stringify(fields));
    return { number: Number(lastInsertRowid), ...fields };
  }

  changeQuestion(number: number, fields: QuestionChange): void {
    transaction(this.#database, 'IMMEDIATE', () => this.#putInQuestion(number, () => fields));
  }

  firstAnswered(): number | null {
    const row = this.#database
      .prepare("SELECT min(number) AS number FROM questions WHERE json ->> '$.answer' IS NOT NULL")
      .get();
    return (row as { number: number | null }).number;
  }

  lastConversation(): { id: string; assistant: Assistant } | null {
    const row = this.#database
      .prepare(
        `SELECT number, json FROM questions
         WHERE json ->> '$.conversation' IS NOT NULL ORDER BY number DESC LIMIT 1`,
      )
      .get() as QuestionRow | undefined;
    if (row === undefined) {
      return null;
    }
    const { conversation, assistant } = questionOf(row);
    return conversation === null ? null : { id: conversation, assistant };
  }

  close(): void {
    this.#database.close();
  }

  // Takes the lock before the first read, so that no other process writes between the two. The number
  // of the change goes to its question in the same transaction.
  #write(work: () => ChangeResult, question?: number): ChangeResult {
    const result = transaction(this.#database, 'IMMEDIATE', () => {
      const done = work();
      if (question !== undefined) {
        this.#putInQuestion(question, ({ changes }) => ({
          changes: [...changes, done.change.number],
        }));
      }
      return done;
    });
    this.#tell(result.change.number);
    return result;
  }

  // Only inside a transaction that has the lock. The fields that `fieldsFrom` does not give stay.
  #putInQuestion(
    number: number,
    fieldsFrom: (kept: KeptQuestion) => Partial<Omit<KeptQuestion, 'number'>>,
  ): void {
    const row = this.#database
      .prepare('SELECT number, json FROM questions WHERE number = ?')
      .get(number) as QuestionRow | undefined;
    if (row === undefined) {
      throw new Error(`There is no question ${number}.`);
    }
    const fields = { ...(JSON.parse(row.json) as object), ...fieldsFrom(questionOf(row)) };
    this.#database
      .prepare('UPDATE questions SET json = ? WHERE number = ?')
      .run(JSON.stringify(fields), number);
  }

  #tell(number: number): void {
    this.#listeners.forEach((listener) => listener(number));
  }

  // Under the lock too, so that the work is still there when its tick is written.
  #writeTick(work: string, write: () => { changes: number | bigint }): void {
    const { version, changes } = transaction(this.#database, 'IMMEDIATE', () => {
      const garden = gardenOf(this.#things());
      if (garden === null || workOf(garden, work) === null) {
        throw unknownWork(work);
      }
      return { version: this.#lastNumber(), changes: write().changes };
    });
    if (changes > 0) {
      this.#tell(version);
    }
  }

  // Now, or a millisecond after the newest tick when the clock does not say more than that one:
  // `tickMark` would hide a tick that takes the place of another otherwise.
  #timeOfTick(): string {
    const { newest } = this.#storedTicks();
    const after = newest === null ? 0 : Date.parse(newest) + 1;
    return new Date(Math.max(Date.now(), after)).toISOString();
  }

  #storedTicks(): { count: number; newest: string | null } {
    const row = this.#database.prepare('SELECT count(*) AS count, max(at) AS newest FROM ticks');
    return row.get() as { count: number; newest: string | null };
  }

  #ticksOf(garden: Garden | null): Tick[] {
    if (garden === null) {
      return [];
    }
    const rows = this.#database
      .prepare('SELECT work, day, name FROM ticks ORDER BY work')
      .all() as unknown as { work: string; day: Day; name: string }[];
    return rows
      .filter(({ work }) => workOf(garden, work) !== null)
      .map(({ work, day, name }) => ({ work, day, who: name }));
  }

  #changed(ops: Operation[], by: Actor & { summary: string }): ChangeResult {
    const before = this.#things();
    const garden = gardenOf(before);
    if (garden === null) {
      throw noGarden();
    }
    const wanted = this.#applied(before, ops);
    // Checked as given too, because JSON turns a NaN into a null that the schema allows.
    checkChange(garden, gardenOf(wanted));
    const after = asStored(wanted);
    const changed = gardenOf(after);
    const remarks = checkChange(garden, changed);
    if (isDeepStrictEqual(changed, garden)) {
      throw new StoreError('no_change', 'The garden is like this already.');
    }
    const { who, via, summary } = by;
    return { ...this.#save(before, after, { who, via, summary, whole: false }), remarks };
  }

  #lastNumber(): number {
    const row = this.#database.prepare('SELECT max(number) AS number FROM changes').get();
    return (row as { number: number | null }).number ?? 0;
  }

  #things(): Things {
    const rows = this.#database
      .prepare('SELECT list, id, place, json FROM things')
      .all() as unknown as ThingRow[];
    return new Map(rows.map((row) => [keyOf(row.list, row.id), thingOf(row)]));
  }

  #applied(before: Things, ops: Operation[]): Things {
    const parsed = operations.safeParse(ops);
    if (!parsed.success) {
      throw invalidOperation(parsed.error.issues.map((issue) => operationError(ops, issue)));
    }
    const things = new Map(before);
    const errors: Finding[] = [];
    for (const op of parsed.data) {
      if (op.do === 'garden') {
        // No operation removes it, and without a garden `#changed` does not come here.
        const garden = things.get(GARDEN_KEY) as Thing;
        things.set(GARDEN_KEY, withFields(garden, op.fields));
        continue;
      }
      const { list } = op;
      const id = op.do === 'add' ? op.item.id : op.id;
      const key = keyOf(list, id);
      const thing = things.get(key);
      if (op.do === 'add') {
        if (thing === undefined) {
          things.set(key, { list, id, place: this.#nextPlace(list, things), value: op.item });
        } else {
          errors.push({ at: key, text: 'It exists already, so it cannot be added.' });
        }
      } else if (thing === undefined) {
        errors.push({ at: key, text: 'It does not exist.', missing: { list, id } });
      } else if (op.do === 'change') {
        things.set(key, withFields(thing, op.fields));
      } else {
        things.delete(key);
      }
    }
    if (errors.length > 0) {
      throw invalidOperation(errors);
    }
    return things;
  }

  // After every place that the list ever gave, so that an undone removal finds its own place free.
  #nextPlace(list: List, things: Things): number {
    const row = this.#database
      .prepare('SELECT max(after_place) AS place FROM touched WHERE list = ?')
      .get(list) as { place: number | null };
    const now = [...things.values()].filter((thing) => thing.list === list);
    return 1 + Math.max(row.place ?? 0, ...now.map(({ place }) => place));
  }

  #restored(now: Things, number: number): Things {
    const rows = this.#database
      .prepare(
        'SELECT list, id, before_place AS place, before_json AS json FROM touched WHERE change = ?',
      )
      .all(number) as unknown as (ThingRow | { list: List; id: string; json: null })[];
    const things = new Map(now);
    for (const row of rows) {
      if (row.json === null) {
        things.delete(keyOf(row.list, row.id));
      } else {
        things.set(keyOf(row.list, row.id), thingOf(row));
      }
    }
    return things;
  }

  // The changes in force that touched one of the same things after this one.
  #laterThan({ number, whole }: ChangeRow): number[] {
    const rows = this.#database
      .prepare(
        `SELECT number FROM changes AS later
         WHERE number > :number AND undone IS NULL AND (
           whole = 1 OR :whole = 1 OR EXISTS (
             SELECT 1 FROM touched AS mine JOIN touched AS theirs USING (list, id)
             WHERE mine.change = :number AND theirs.change = later.number
           )
         )
         ORDER BY number DESC`,
      )
      .all({ number, whole }) as unknown as { number: number }[];
    return rows.map((row) => row.number);
  }

  #save(
    before: Things,
    after: Things,
    change: Pick<Change, 'who' | 'via' | 'summary'> & { whole: boolean; undoes?: number },
  ): Pick<ChangeResult, 'change' | 'touched'> {
    const { who, via, summary, whole, undoes = null } = change;
    const number = this.#lastNumber() + 1;
    const at = new Date().toISOString();
    this.#database
      .prepare(
        `INSERT INTO changes (number, at, login, name, via, summary, undoes, undone, whole)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
      )
      .run(number, at, who.login, who.name, via, summary, undoes, whole ? 1 : 0);

    const touch = this.#database.prepare('INSERT INTO touched VALUES (?, ?, ?, ?, ?, ?, ?)');
    const put = this.#database.prepare('INSERT OR REPLACE INTO things VALUES (?, ?, ?, ?)');
    const remove = this.#database.prepare('DELETE FROM things WHERE list = ? AND id = ?');
    let touched = 0;
    for (const [key, { list, id }] of new Map([...before, ...after])) {
      const [old, now] = [before.get(key), after.get(key)];
      if (!whole && isDeepStrictEqual(old, now)) {
        continue;
      }
      touched++;
      touch.run(number, list, id, ...columnsOf(old), ...columnsOf(now));
      if (now === undefined) {
        remove.run(list, id);
      } else {
        put.run(list, id, ...columnsOf(now));
      }
    }
    return {
      change: { number, at, who: { ...who }, via, summary, undoes, undone: null },
      touched,
    };
  }

  // An undo that is undone gives back what it had reversed, and so on along the chain.
  #markUndone(undo: Change): void {
    const mark = this.#database.prepare('UPDATE changes SET undone = ? WHERE number = ?');
    const select = this.#database.prepare('SELECT number, undoes FROM changes WHERE number = ?');
    let inForce = true;
    let link: Pick<Change, 'number' | 'undoes'> = undo;
    while (link.undoes !== null) {
      mark.run(inForce ? link.number : null, link.undoes);
      inForce = !inForce;
      link = select.get(link.undoes) as unknown as typeof link;
    }
  }
}

function keyOf(list: Thing['list'], id: string): string {
  return `${list}/${id}`;
}

function thingOf({ list, id, place, json }: ThingRow): Thing {
  return { list, id, place, value: JSON.parse(json) as object };
}

// What a question of an older release may not have. Such a one was asked of Codex.
const ADDED_LATER: Pick<KeptQuestion, 'assistant' | 'reason' | 'changes'> = {
  assistant: 'codex',
  reason: null,
  changes: [],
};

function questionOf({ number, json }: QuestionRow): KeptQuestion {
  return { ...ADDED_LATER, ...(JSON.parse(json) as Omit<KeptQuestion, 'number'>), number };
}

function columnsOf(thing: Thing | undefined): [number | null, string | null] {
  return thing === undefined ? [null, null] : [thing.place, JSON.stringify(thing.value)];
}

function withFields(thing: Thing, fields: object): Thing {
  return { ...thing, value: { ...thing.value, ...fields } };
}

// As they will be read again, so that a comparison with what is stored tells only real differences.
function asStored(things: Things): Things {
  return new Map(
    [...things].map(([key, thing]) => [
      key,
      thingOf({ ...thing, json: JSON.stringify(thing.value) }),
    ]),
  );
}

function thingsOf(garden: Garden): Things {
  const { name, area, frost } = garden;
  const things: Thing[] = [
    { list: GARDEN, id: '', place: 1, value: { name, area, frost } },
    ...LISTS.flatMap((list) =>
      garden[list].map((item, index) => ({ list, id: item.id, place: index + 1, value: item })),
    ),
  ];
  return new Map(things.map((thing) => [keyOf(thing.list, thing.id), thing]));
}

// What is stored was checked with the schema when it was written. What is about to be written is a
// `Garden` only after `checkChange`.
function gardenOf(things: Things): Garden | null {
  const garden = things.get(GARDEN_KEY);
  if (garden === undefined) {
    return null;
  }
  const inOrder = [...things.values()].sort((one, other) => one.place - other.place);
  const lists = LISTS.map((list) => [
    list,
    inOrder.filter((thing) => thing.list === list).map(({ value }) => value),
  ]);
  return { ...garden.value, ...Object.fromEntries(lists) } as Garden;
}

// Refuses a garden with errors, and gives the remarks that were not there before.
function checkChange(before: Garden | null, after: Garden | null): Finding[] {
  if (after === null) {
    return [];
  }
  const shape = gardenSchema.safeParse(after);
  // The rules cannot be asked about a document of a wrong shape.
  const { errors, remarks } = shape.success
    ? checkGarden(after)
    : { errors: shape.error.issues.map((issue) => shapeError(after, issue)), remarks: [] };
  if (errors.length > 0) {
    throw new StoreError('breaks_rules', 'The garden would have errors.', { errors });
  }
  const known = before === null ? [] : checkGarden(before).remarks;
  return remarks.filter((remark) => !known.some((one) => isDeepStrictEqual(one, remark)));
}

const noGarden = (): StoreError => new StoreError('no_garden', 'There is no garden yet.');

const invalidOperation = (errors: Finding[]): StoreError =>
  new StoreError('invalid_operation', 'An operation cannot be done.', { errors });

// As much of an operation as names its thing. It is of a wrong shape, so it may be anything.
const naming = z.union([
  z.object({ do: z.literal('garden') }).transform(() => GARDEN),
  z.object({ list, id: z.string() }).transform((op) => keyOf(op.list, op.id)),
  z
    .object({ list, item: z.object({ id: z.string() }) })
    .transform((op) => keyOf(op.list, op.item.id)),
]);

// Named by its thing where it has one, and else by its place among the operations.
function operationError(ops: unknown[], { path, message }: z.core.$ZodIssue): Finding {
  const [index, ...rest] = path;
  const thing = naming.safeParse(ops[Number(index)]).data;
  if (thing === undefined) {
    return { at: ['operations', ...path].join('.'), text: message };
  }
  return { at: thing, text: rest.length === 0 ? message : `${rest.join('.')}: ${message}` };
}

function shapeError(garden: Garden, { path, message }: z.core.$ZodIssue): Finding {
  const [first, second, ...rest] = path;
  const list = LISTS.find((one) => one === first);
  const isThing = list !== undefined && typeof second === 'number';
  const at = isThing
    ? keyOf(list, String(garden[list][second]?.id))
    : [GARDEN, first].filter((part) => part !== undefined).join('/');
  const field = (isThing ? rest : path.slice(1)).join('.');
  return { at, text: field === '' ? message : `${field}: ${message}` };
}
