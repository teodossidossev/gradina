import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, test } from 'node:test';
import type { Assistant } from '../shared/chat.ts';
import {
  gardenSchema,
  type Bed,
  type Chore,
  type Garden,
  type GardenNote,
  type Planting,
} from '../shared/garden.ts';
import { openStore, StoreError, type Actor, type Operation, type Store } from './store.ts';

const SAMPLE = JSON.parse(
  readFileSync(new URL('../samples/garden.json', import.meta.url), 'utf8'),
) as Garden;

const WHO = { login: null, name: 'този компютър' };
const OWNER: Actor = { who: { login: 'owner@example.com', name: 'Owner' }, via: 'mcp' };
const VISITOR: Actor = { who: { login: 'other@example.com', name: 'Other' }, via: 'site' };

const TO_ROUND_EAST: Operation = {
  do: 'change',
  list: 'plantings',
  id: 'thyme',
  fields: { bed: 'round-east' },
};

let parent: string;
let folder: string;
let store: Store;

beforeEach(() => {
  parent = mkdtempSync(join(tmpdir(), 'gradina-'));
  folder = join(parent, 'data');
  store = openStore(folder);
});

afterEach(() => {
  store.close();
  rmSync(parent, { recursive: true });
});

const importSample = () => store.importGarden(SAMPLE, { who: WHO, replace: false });

const change = (...ops: Operation[]) => store.change(ops, { ...OWNER, summary: 'Промяна.' });

function refusal(action: () => unknown): StoreError {
  try {
    action();
  } catch (error) {
    assert.ok(error instanceof StoreError, String(error));
    return error;
  }
  return assert.fail('nothing was refused');
}

// What a refused write must leave as it was.
const everything = () => ({ ...store.read(), changes: store.changes(100) });

function planting(id: string): Planting | undefined {
  return store.read().garden?.plantings.find((one) => one.id === id);
}

test('before the first import there is no garden to read or to change', () => {
  assert.deepEqual(store.read(), { garden: null, version: 0, ticks: [] });
  assert.deepEqual(store.changes(100), []);
  assert.equal(refusal(() => change(TO_ROUND_EAST)).code, 'no_garden');
});

test('an imported garden is read as it was, and the import is the first change', () => {
  const { change, remarks } = importSample();
  assert.deepEqual(store.read(), { garden: SAMPLE, version: 1, ticks: [] });
  assert.deepEqual(remarks, []);
  assert.deepEqual(store.changes(100), [change]);
  const { at, ...rest } = change;
  assert.equal(new Date(at).toISOString(), at);
  assert.deepEqual(rest, {
    number: 1,
    who: WHO,
    via: 'import',
    summary: 'Внесена е градина от файл.',
    undoes: null,
    undone: null,
  });
});

test('a second import has to say that it replaces the garden, and the same garden is no change', () => {
  importSample();
  const other = { ...SAMPLE, name: 'Друга градина', plantings: [] };
  const before = everything();
  assert.equal(
    refusal(() => store.importGarden(other, { who: WHO, replace: false })).code,
    'garden_exists',
  );
  for (const replace of [false, true]) {
    assert.equal(
      refusal(() => store.importGarden(SAMPLE, { who: WHO, replace })).code,
      'no_change',
    );
  }
  assert.deepEqual(everything(), before);
  assert.equal(store.importGarden(other, { who: WHO, replace: true }).change.number, 2);
  assert.deepEqual(store.read(), { garden: other, version: 2, ticks: [] });
});

test('a garden with errors is not imported', () => {
  const [bed] = SAMPLE.beds;
  const twice = { ...SAMPLE, beds: [...SAMPLE.beds, bed as Bed] };
  const { code, errors } = refusal(() => store.importGarden(twice, { who: WHO, replace: false }));
  assert.equal(code, 'breaks_rules');
  assert.deepEqual(
    errors.map(({ at }) => at),
    ['beds/greenhouse-west'],
  );
  assert.deepEqual(store.read(), { garden: null, version: 0, ticks: [] });
});

test('one change adds, changes and removes, and what is added comes last', () => {
  importSample();
  const crate = { ...(SAMPLE.beds.at(-1) as Bed), id: 'crate-3', name: 'Каса 3', x: 720 };
  const result = change(
    { do: 'add', list: 'beds', item: crate },
    { do: 'change', list: 'plantings', id: 'cut-lettuce', fields: { bed: 'crate-3', note: '' } },
    { do: 'remove', list: 'beds', id: 'crate-2' },
    { do: 'garden', fields: { name: 'Нова градина', frost: null } },
  );
  assert.deepEqual(result.change.who, OWNER.who);
  assert.equal(result.change.via, 'mcp');
  assert.equal(result.change.summary, 'Промяна.');
  assert.deepEqual(store.read(), {
    version: 2,
    ticks: [],
    garden: {
      ...SAMPLE,
      name: 'Нова градина',
      frost: null,
      beds: [...SAMPLE.beds.slice(0, -1), crate],
      plantings: SAMPLE.plantings.map((one) =>
        one.id === 'cut-lettuce' ? { ...one, bed: 'crate-3', note: '' } : one,
      ),
    },
  });
});

test('a change with one wrong operation writes nothing', () => {
  importSample();
  const before = everything();
  const wrong: Operation[] = [
    { do: 'remove', list: 'plantings', id: 'no-such' },
    { do: 'change', list: 'beds', id: 'no-such', fields: { note: '' } },
    { do: 'add', list: 'crops', item: SAMPLE.crops[0] as Garden['crops'][number] },
    { do: 'change', list: 'beds', id: 'crate-1', fields: { id: 'crate-9' } as object },
    { do: 'remove', list: 'fields', id: 'crate-1' } as unknown as Operation,
    { do: 'garden', fields: { beds: [] } as object },
    { do: 'move', list: 'beds', id: 'crate-1' } as unknown as Operation,
  ];
  for (const operation of wrong) {
    const { code } = refusal(() => change(TO_ROUND_EAST, operation));
    assert.equal(code, 'invalid_operation', JSON.stringify(operation));
  }
  assert.deepEqual(everything(), before);
});

test('a change and its trial count what is different at the end, also when only its place is', () => {
  importSample();
  const [first] = SAMPLE.plantings as [Planting];
  const again: Operation[] = [
    { do: 'remove', list: 'plantings', id: first.id },
    { do: 'add', list: 'plantings', item: first },
  ];
  const back = { ...TO_ROUND_EAST, fields: { bed: 'round-west' } } as Operation;
  const rename: Operation = { do: 'garden', fields: { name: 'Нова градина' } };
  const ops = [...again, TO_ROUND_EAST, back, rename];
  assert.equal(store.try(ops).touched, 2);
  assert.equal(change(...ops).touched, 2);
  assert.equal(store.read().garden?.plantings.at(-1)?.id, first.id);
});

test('a change that breaks a rule or the shape is refused with what is wrong', () => {
  importSample();
  const before = everything();
  const rule = refusal(() => change({ do: 'remove', list: 'beds', id: 'crate-1' }));
  assert.equal(rule.code, 'breaks_rules');
  assert.deepEqual(
    rule.errors.map(({ at }) => at),
    ['plantings/green-onions'],
  );
  const shape = refusal(() =>
    change(
      { do: 'change', list: 'plantings', id: 'thyme', fields: { from: '2027-02-30' } },
      { do: 'garden', fields: { name: '' } },
    ),
  );
  assert.equal(shape.code, 'breaks_rules');
  assert.deepEqual(shape.errors.map(({ at }) => at).sort(), ['garden/name', 'plantings/thyme']);
  assert.match(
    shape.errors.find(({ at }) => at === 'plantings/thyme')?.text ?? '',
    /^from: expected a day that exists/,
  );
  assert.deepEqual(everything(), before);
});

test('a number that JSON cannot hold is refused and does not clear the yield', () => {
  importSample();
  const before = everything();
  for (const yieldKg of [NaN, Infinity]) {
    const { code, errors } = refusal(() =>
      change({ do: 'change', list: 'plantings', id: 'thyme', fields: { yieldKg } }),
    );
    assert.equal(code, 'breaks_rules');
    assert.deepEqual(
      errors.map(({ at }) => at),
      ['plantings/thyme'],
    );
    assert.match(errors[0]?.text ?? '', /^yieldKg: /);
  }
  assert.deepEqual(everything(), before);
});

test('a garden that would be stored in a wrong shape is refused, though it was given in a right one', () => {
  // JSON leaves out what an object inherits, so this one is stored without its fields.
  const area = Object.create(SAMPLE.area) as Garden['area'];
  const imported = refusal(() =>
    store.importGarden({ ...SAMPLE, area }, { who: WHO, replace: false }),
  );
  assert.equal(imported.code, 'breaks_rules');
  assert.deepEqual(store.read(), { garden: null, version: 0, ticks: [] });

  importSample();
  const before = everything();
  const changed = refusal(() => change({ do: 'garden', fields: { area } }));
  assert.equal(changed.code, 'breaks_rules');
  assert.deepEqual(everything(), before);
});

test('operations that alter nothing are refused', () => {
  importSample();
  const back = { ...TO_ROUND_EAST, fields: { bed: 'round-west' } } as Operation;
  const last = SAMPLE.plantings.at(-1) as Planting;
  for (const ops of [
    [],
    [back],
    [TO_ROUND_EAST, back],
    [
      { do: 'remove', list: 'plantings', id: last.id },
      { do: 'add', list: 'plantings', item: last },
    ],
  ] satisfies Operation[][]) {
    assert.equal(refusal(() => change(...ops)).code, 'no_change', JSON.stringify(ops));
  }
  assert.equal(store.read().version, 1);
});

test('a change answers only with the remarks that were not there before', () => {
  importSample();
  const first = change({ do: 'change', list: 'beds', id: 'greenhouse-west', fields: { x: 10 } });
  assert.deepEqual(
    first.remarks.map(({ at }) => at),
    ['beds/greenhouse-west'],
  );
  const second = change({ do: 'change', list: 'beds', id: 'greenhouse-east', fields: { x: 270 } });
  assert.deepEqual(
    second.remarks.map(({ at }) => at),
    ['beds/greenhouse-east'],
  );
});

test('a trial gives the remarks and the refusals of a change and leaves nothing behind', () => {
  assert.equal(refusal(() => store.try([TO_ROUND_EAST])).code, 'no_garden');
  importSample();
  const before = everything();
  const told: number[] = [];
  const end = store.onChange((number) => told.push(number));
  const outside: Operation = {
    do: 'change',
    list: 'beds',
    id: 'greenhouse-west',
    fields: { x: 10 },
  };

  const { remarks, touched } = store.try([outside]);
  assert.equal(touched, 1);
  assert.deepEqual(
    remarks.map(({ at }) => at),
    ['beds/greenhouse-west'],
  );
  assert.equal(
    refusal(() => store.try([{ do: 'remove', list: 'beds', id: 'crate-1' }])).code,
    'breaks_rules',
  );
  assert.equal(refusal(() => store.try([])).code, 'no_change');
  assert.deepEqual(everything(), before);
  assert.deepEqual(told, []);

  const { change: made, remarks: same } = change(outside);
  assert.equal(made.number, 2);
  assert.deepEqual(same, remarks);
  end();
});

test('an undo puts back what was before, and can be undone', () => {
  importSample();
  change(TO_ROUND_EAST);
  const undo = store.undo(2, VISITOR).change;
  assert.deepEqual(store.read(), { garden: SAMPLE, version: 3, ticks: [] });
  assert.equal(undo.summary, 'Върната е промяна 2.');
  assert.equal(undo.via, 'site');
  assert.deepEqual(undo.who, VISITOR.who);
  assert.deepEqual(
    store.changes(100).map(({ number, undoes, undone }) => ({ number, undoes, undone })),
    [
      { number: 3, undoes: 2, undone: null },
      { number: 2, undoes: null, undone: 3 },
      { number: 1, undoes: null, undone: null },
    ],
  );

  assert.equal(store.undo(3, VISITOR).change.number, 4);
  assert.equal(planting('thyme')?.bed, 'round-east');
  assert.deepEqual(
    store.changes(3).map(({ number, undoes, undone }) => ({ number, undoes, undone })),
    [
      { number: 4, undoes: 3, undone: null },
      { number: 3, undoes: 2, undone: 4 },
      { number: 2, undoes: null, undone: null },
    ],
  );
});

test('a chain of undos says of each change what reverses it now', () => {
  importSample();
  change(TO_ROUND_EAST);
  store.undo(2, VISITOR);
  store.undo(3, VISITOR);
  store.undo(4, VISITOR);
  assert.deepEqual(store.read().garden, SAMPLE);
  // The undo 3 is in force again, because 5 took back what had taken it back.
  assert.deepEqual(
    store.changes(4).map(({ number, undone }) => [number, undone]),
    [
      [5, null],
      [4, 5],
      [3, null],
      [2, 3],
    ],
  );
  assert.equal(refusal(() => store.undo(2, VISITOR)).code, 'already_undone');
});

test('an undone removal comes back to its old place', () => {
  importSample();
  const last = SAMPLE.plantings.at(-1) as Planting;
  change({ do: 'remove', list: 'plantings', id: last.id });
  change({ do: 'add', list: 'plantings', item: { ...last, id: 'more-lettuce' } });
  store.undo(2, VISITOR);
  assert.deepEqual(
    store
      .read()
      .garden?.plantings.slice(-2)
      .map(({ id }) => id),
    [last.id, 'more-lettuce'],
  );
});

test('an undo is refused when the same thing has changed since, and names those changes', () => {
  importSample();
  change(TO_ROUND_EAST);
  change({ do: 'garden', fields: { name: 'Друго име' } });
  change({ do: 'change', list: 'plantings', id: 'thyme', fields: { note: 'Полива се рядко.' } });
  change({ do: 'change', list: 'plantings', id: 'thyme', fields: { note: '' } });
  const before = everything();
  const { code, later } = refusal(() => store.undo(2, VISITOR));
  assert.equal(code, 'changed_since');
  assert.deepEqual(later, [5, 4]);
  assert.deepEqual(everything(), before);
  // Nobody touched the name since.
  store.undo(3, VISITOR);
  assert.equal(store.read().garden?.name, SAMPLE.name);
});

test('a later change that is undone does not count, but its undo does', () => {
  importSample();
  change(TO_ROUND_EAST);
  change({ do: 'change', list: 'plantings', id: 'thyme', fields: { note: '' } });
  store.undo(3, VISITOR);
  assert.deepEqual(refusal(() => store.undo(2, VISITOR)).later, [4]);
});

test('an undo is refused for an unknown change, a second time and against a rule', () => {
  importSample();
  assert.equal(refusal(() => store.undo(7, VISITOR)).code, 'not_found');

  const crate = { ...(SAMPLE.beds.at(-1) as Bed), id: 'crate-3', x: 720 };
  change({ do: 'add', list: 'beds', item: crate });
  change({ do: 'change', list: 'plantings', id: 'cut-lettuce', fields: { bed: 'crate-3' } });
  const { code, errors, later } = refusal(() => store.undo(2, VISITOR));
  assert.equal(code, 'breaks_rules');
  assert.deepEqual(
    errors.map(({ at }) => at),
    ['plantings/cut-lettuce'],
  );
  assert.deepEqual(later, []);

  store.undo(3, VISITOR);
  assert.equal(refusal(() => store.undo(3, VISITOR)).code, 'already_undone');
});

test('the undo of the first import leaves no garden, and its undo brings the garden back', () => {
  importSample();
  assert.deepEqual(store.undo(1, VISITOR).remarks, []);
  assert.deepEqual(store.read(), { garden: null, version: 2, ticks: [] });
  assert.equal(refusal(() => change(TO_ROUND_EAST)).code, 'no_garden');
  store.undo(2, VISITOR);
  assert.deepEqual(store.read(), { garden: SAMPLE, version: 3, ticks: [] });
});

test('an import touches the whole garden, also what it leaves out or as it was', () => {
  importSample();
  change({ do: 'garden', fields: { name: 'Друго име' } });
  const other = { ...SAMPLE, plantings: SAMPLE.plantings.slice(1) };
  store.importGarden(other, { who: WHO, replace: true });
  assert.deepEqual(refusal(() => store.undo(2, VISITOR)).later, [3]);

  change({ do: 'add', list: 'plantings', item: SAMPLE.plantings[0] as Planting });
  assert.deepEqual(refusal(() => store.undo(3, VISITOR)).later, [4]);
  assert.deepEqual(refusal(() => store.undo(1, VISITOR)).later, [4, 3, 2]);
});

test('two open stores see the changes of each other', () => {
  importSample();
  const other = openStore(folder);
  try {
    const seen = other.dataVersion();
    assert.equal(other.dataVersion(), seen);
    change(TO_ROUND_EAST);
    assert.notEqual(other.dataVersion(), seen);
    assert.deepEqual(other.read(), store.read());
    assert.equal(other.undo(2, VISITOR).change.number, 3);
    assert.deepEqual(store.read(), { garden: SAMPLE, version: 3, ticks: [] });
  } finally {
    other.close();
  }
});

test('a new file that another process is writing just now is waited for', async () => {
  const busy = join(parent, 'busy');
  mkdirSync(busy);
  const other = spawn(process.execPath, [
    '--eval',
    `const { DatabaseSync } = require('node:sqlite');
     const database = new DatabaseSync(process.argv[1]);
     database.exec('BEGIN IMMEDIATE; CREATE TABLE other (id INTEGER)');
     console.log('writing');
     setTimeout(() => database.exec('COMMIT'), 300);`,
    join(busy, 'garden.sqlite'),
  ]);
  await once(other.stdout, 'data');
  const waiting = openStore(busy);
  assert.deepEqual(waiting.read(), { garden: null, version: 0, ticks: [] });
  waiting.close();
});

test('the garden is still there after the file is closed and opened again', () => {
  importSample();
  change(TO_ROUND_EAST);
  const before = everything();
  store.close();
  store = openStore(folder);
  assert.deepEqual(everything(), before);
});

const WINTER: GardenNote = {
  id: 'winter',
  title: 'Зима',
  year: 2027,
  text: '## Торене\n\nОборски тор.',
};

test('a note is added, changed, removed and taken back as everything else', () => {
  importSample();
  change({ do: 'add', list: 'notes', item: WINTER });
  assert.deepEqual(store.read().garden?.notes, [...SAMPLE.notes, WINTER]);
  change({ do: 'change', list: 'notes', id: 'winter', fields: { text: 'Почивка.' } });
  assert.deepEqual(store.read().garden?.notes.at(-1), { ...WINTER, text: 'Почивка.' });
  store.undo(3, VISITOR);
  assert.deepEqual(store.read().garden?.notes.at(-1), WINTER);
  change({ do: 'remove', list: 'notes', id: 'plan-2027' });
  assert.deepEqual(store.read().garden?.notes, [WINTER]);
  store.undo(5, VISITOR);
  assert.deepEqual(store.read().garden, { ...SAMPLE, notes: [...SAMPLE.notes, WINTER] });
});

test('a garden file from before the notes is imported as a garden without them', () => {
  const file = { ...SAMPLE } as Partial<Garden>;
  delete file.notes;
  store.importGarden(gardenSchema.parse(file), { who: WHO, replace: false });
  assert.deepEqual(store.read(), { garden: { ...SAMPLE, notes: [] }, version: 1, ticks: [] });
});

test('a note outside its limits is refused by its name', () => {
  importSample();
  const before = everything();
  for (const [fields, text] of [
    [{ text: '' }, /^text: /],
    [{ text: 'я'.repeat(200_001) }, /^text: /],
    [{ year: 2200.5 }, /^year: /],
    [{ year: Infinity }, /^year: /],
  ] as const) {
    const { code, errors } = refusal(() =>
      change({ do: 'change', list: 'notes', id: 'plan-2027', fields }),
    );
    assert.equal(code, 'breaks_rules');
    assert.equal(errors[0]?.at, 'notes/plan-2027');
    assert.match(errors[0]?.text ?? '', text);
  }
  assert.deepEqual(everything(), before);
});

test('a database from before the notes opens as a garden without them and takes one', () => {
  importSample();
  store.close();
  const database = new DatabaseSync(join(folder, 'garden.sqlite'));
  for (const table of ['things', 'touched']) {
    const { changes } = database.prepare(`DELETE FROM ${table} WHERE list = 'notes'`).run();
    assert.equal(changes, 1);
  }
  database.close();
  store = openStore(folder);
  assert.deepEqual(store.read(), { garden: { ...SAMPLE, notes: [] }, version: 1, ticks: [] });

  change({ do: 'add', list: 'notes', item: WINTER });
  assert.deepEqual(store.read().garden?.notes, [WINTER]);
  store.undo(2, VISITOR);
  assert.deepEqual(store.read(), { garden: { ...SAMPLE, notes: [] }, version: 3, ticks: [] });
});

test('a chore is added, changed, removed and taken back as everything else', () => {
  importSample();
  const net: Chore = { ...(SAMPLE.chores.at(-1) as Chore), id: 'net-off', title: 'Махни мрежата' };
  change({ do: 'add', list: 'chores', item: net });
  assert.deepEqual(store.read().garden?.chores, [...SAMPLE.chores, net]);
  change({ do: 'change', list: 'chores', id: 'net-off', fields: { everyWeeks: 1 } });
  assert.deepEqual(store.read().garden?.chores.at(-1), { ...net, everyWeeks: 1 });
  change({ do: 'remove', list: 'chores', id: 'net-off' });
  assert.deepEqual(store.read().garden?.chores, SAMPLE.chores);
  store.undo(4, VISITOR);
  assert.deepEqual(store.read().garden?.chores.at(-1), { ...net, everyWeeks: 1 });
});

test('a number of weeks that JSON cannot hold does not make a chore one that is done once', () => {
  importSample();
  const before = everything();
  for (const everyWeeks of [NaN, Infinity]) {
    const { code, errors } = refusal(() =>
      change({ do: 'change', list: 'chores', id: 'feeding', fields: { everyWeeks } }),
    );
    assert.equal(code, 'breaks_rules');
    assert.equal(errors[0]?.at, 'chores/feeding');
    assert.match(errors[0]?.text ?? '', /^everyWeeks: /);
  }
  assert.deepEqual(everything(), before);
});

test('a bed in which there is a chore cannot be removed', () => {
  importSample();
  change({ do: 'change', list: 'chores', id: 'hail-net', fields: { beds: ['round-east'] } });
  const { errors } = refusal(() =>
    change(
      { do: 'remove', list: 'plantings', id: 'climbing-beans' },
      { do: 'remove', list: 'beds', id: 'round-east' },
    ),
  );
  assert.deepEqual(
    errors.map(({ at }) => at),
    ['chores/hail-net'],
  );
});

test('a tick tells the work, the day and the name, and a later one takes its place', () => {
  importSample();
  const first = { work: 'thyme:plant', day: '2027-04-15', who: 'Owner' };
  assert.deepEqual(store.tick('thyme:plant', '2027-04-15', OWNER.who), first);
  assert.deepEqual(store.read().ticks, [first]);
  const second = { work: 'thyme:plant', day: '2027-04-12', who: 'Other' };
  assert.deepEqual(store.tick('thyme:plant', '2027-04-12', VISITOR.who), second);
  assert.deepEqual(store.read().ticks, [second]);
});

test('a tick of somebody whose only name is the login does not tell it, but the file keeps it', () => {
  importSample();
  const login = 'guest@example.com';
  for (const name of [login, 'Guest@Example.com']) {
    const tick = { work: 'thyme:plant', day: '2027-04-15', who: 'без име' };
    assert.deepEqual(store.tick('thyme:plant', '2027-04-15', { login, name }), tick);
    assert.deepEqual(store.read().ticks, [tick]);
    const row = inFile(join(folder, 'garden.sqlite'), (database) =>
      database.prepare('SELECT login, name FROM ticks').get(),
    );
    assert.deepEqual({ ...row }, { login, name: 'без име' });
    store.untick('thyme:plant');
  }
});

test('ticks come in the order of the ids of their works', () => {
  importSample();
  const works = ['thyme:plant', 'side-shoots:2027-06-07', 'hail-net', 'feeding:2027-05-17'];
  works.forEach((work) => store.tick(work, '2027-06-07', WHO));
  assert.deepEqual(
    store.read().ticks.map(({ work }) => work),
    ['feeding:2027-05-17', 'hail-net', 'side-shoots:2027-06-07', 'thyme:plant'],
  );
});

test('a tick is taken away, also when there was none', () => {
  importSample();
  store.tick('hail-net', '2027-04-20', WHO);
  store.tick('thyme:plant', '2027-04-15', WHO);
  store.untick('hail-net');
  assert.deepEqual(
    store.read().ticks.map(({ work }) => work),
    ['thyme:plant'],
  );
  store.untick('hail-net');
  assert.equal(store.read().ticks.length, 1);
});

test('a work that the garden does not have is neither ticked nor unticked', () => {
  const mark = store.tickMark();
  const unknown = (work: string) => {
    assert.equal(refusal(() => store.tick(work, '2027-04-15', WHO)).code, 'not_found', work);
    assert.equal(refusal(() => store.untick(work)).code, 'not_found', work);
  };
  // There is no garden yet.
  unknown('thyme:plant');
  importSample();
  unknown('thyme');
  unknown('thyme:clear');
  unknown('feeding:2027-05-24');
  change({ do: 'remove', list: 'plantings', id: 'thyme' });
  unknown('thyme:plant');
  assert.equal(store.tickMark(), mark);
});

test('a planting that moves by a week keeps its tick', () => {
  importSample();
  const tick = store.tick('thyme:plant', '2027-04-15', WHO);
  change({ do: 'change', list: 'plantings', id: 'thyme', fields: { from: '2027-04-22' } });
  assert.deepEqual(store.read().ticks, [tick]);
});

test('the tick of a removed planting or chore is not told, and is there again after an undo', () => {
  importSample();
  const ticks = [
    store.tick('hail-net', '2027-04-20', WHO),
    store.tick('thyme:plant', '2027-04-15', WHO),
  ];
  change({ do: 'remove', list: 'plantings', id: 'thyme' });
  assert.deepEqual(store.read().ticks, [ticks[0]]);
  change({ do: 'remove', list: 'chores', id: 'hail-net' });
  assert.deepEqual(store.read().ticks, []);
  store.undo(3, VISITOR);
  store.undo(2, VISITOR);
  assert.deepEqual(store.read().ticks, ticks);
});

test('without its garden a tick is not told, and with the garden it is there again', () => {
  importSample();
  const tick = store.tick('thyme:plant', '2027-04-15', WHO);
  store.undo(1, VISITOR);
  assert.deepEqual(store.read(), { garden: null, version: 2, ticks: [] });
  assert.equal(refusal(() => store.untick('thyme:plant')).code, 'not_found');
  store.undo(2, VISITOR);
  assert.deepEqual(store.read().ticks, [tick]);
});

test('a tick is no change of the garden', () => {
  importSample();
  const { garden, version } = store.read();
  const changes = store.changes(100);
  store.tick('thyme:plant', '2027-04-15', OWNER.who);
  store.untick('thyme:plant');
  store.tick('thyme:plant', '2027-04-15', OWNER.who);
  assert.deepEqual(store.changes(100), changes);
  assert.deepEqual({ ...store.read(), ticks: [] }, { garden, version, ticks: [] });
});

test('a tick, one that takes its place and its removal are each told with the last number', () => {
  importSample();
  change(TO_ROUND_EAST);
  const told: number[] = [];
  const end = store.onChange((number) => {
    // Written already, so that whoever hears of it can read it.
    assert.equal(store.read().ticks.length, told.length === 2 ? 0 : 1);
    told.push(number);
  });
  store.tick('thyme:plant', '2027-04-15', WHO);
  store.tick('thyme:plant', '2027-04-16', WHO);
  store.untick('thyme:plant');
  assert.deepEqual(told, [2, 2, 2]);

  store.untick('thyme:plant');
  refusal(() => store.tick('thyme', '2027-04-15', WHO));
  assert.deepEqual(told, [2, 2, 2]);
  end();
});

test('the mark of the ticks is another one after every tick, whatever the clock says', (t) => {
  importSample();
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-04-15T12:00:00Z') });
  const marks = [store.tickMark()];
  const after = (action: () => unknown) => {
    action();
    marks.push(store.tickMark());
  };
  after(() => store.tick('hail-net', '2027-04-15', WHO));
  after(() => store.tick('thyme:plant', '2027-04-15', WHO));
  // In the same millisecond.
  after(() => store.tick('thyme:plant', '2027-04-14', WHO));
  // The clock is set back by an hour.
  t.mock.timers.setTime(Date.parse('2027-04-15T11:00:00Z'));
  after(() => store.tick('hail-net', '2027-04-14', WHO));
  after(() => store.untick('hail-net'));
  assert.equal(new Set(marks).size, marks.length, marks.join('\n'));
  assert.equal(store.tickMark(), marks.at(-1));
});

test('two open stores tick the same work, and the later tick is the one of both', () => {
  importSample();
  const other = openStore(folder);
  try {
    const seen = other.dataVersion();
    store.tick('thyme:plant', '2027-04-15', OWNER.who);
    assert.notEqual(other.dataVersion(), seen);
    assert.equal(other.tickMark(), store.tickMark());
    const tick = other.tick('thyme:plant', '2027-04-16', VISITOR.who);
    assert.deepEqual(store.read().ticks, [tick]);
    assert.deepEqual(other.read(), store.read());
  } finally {
    other.close();
  }
});

// The tables as every release before the ticks made them.
const TABLES_BEFORE_TICKS = [
  `CREATE TABLE things (
    list TEXT NOT NULL,
    id TEXT NOT NULL,
    place INTEGER NOT NULL,
    json TEXT NOT NULL,
    PRIMARY KEY (list, id)
  ) STRICT`,
  `CREATE TABLE changes (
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
  ) STRICT`,
  `CREATE TABLE touched (
    change INTEGER NOT NULL,
    list TEXT NOT NULL,
    id TEXT NOT NULL,
    before_place INTEGER,
    before_json TEXT,
    after_place INTEGER,
    after_json TEXT,
    PRIMARY KEY (change, list, id)
  ) STRICT`,
];

function inFile<T>(file: string, work: (database: DatabaseSync) => T): T {
  const database = new DatabaseSync(file);
  try {
    return work(database);
  } finally {
    database.close();
  }
}

const tablesOf = (file: string) =>
  inFile(file, (database) => ({
    format: database.prepare('PRAGMA user_version').get()?.['user_version'],
    tables: Object.fromEntries(
      database
        .prepare("SELECT name, sql FROM sqlite_schema WHERE type = 'table' ORDER BY name")
        .all()
        .map(({ name, sql }) => [name, sql]),
    ),
  }));

test('a database from before the ticks keeps what it has and stays one that its release opens', () => {
  importSample();
  change(TO_ROUND_EAST);
  const before = everything();
  store.close();
  const old = join(parent, 'old');
  mkdirSync(old);
  const file = join(old, 'garden.sqlite');
  inFile(file, (database) => {
    database.exec(TABLES_BEFORE_TICKS.join(';'));
    database.exec('PRAGMA user_version = 1');
    database.prepare('ATTACH ? AS made').run(join(folder, 'garden.sqlite'));
    for (const table of ['things', 'changes', 'touched']) {
      database.exec(`INSERT INTO ${table} SELECT * FROM made.${table}`);
    }
  });
  const { format, tables } = tablesOf(file);
  assert.deepEqual(Object.keys(tables), ['changes', 'things', 'touched']);

  store = openStore(old);
  assert.deepEqual(everything(), before);
  const tick = store.tick('thyme:plant', '2027-04-15', OWNER.who);
  assert.deepEqual(everything(), { ...before, ticks: [tick] });
  store.undo(2, VISITOR);
  store.close();

  const after = tablesOf(file);
  assert.equal(format, 1);
  assert.equal(after.format, 1);
  const { ticks, questions, ...others } = after.tables;
  assert.match(String(ticks), /^CREATE TABLE ticks/);
  assert.match(String(questions), /^CREATE TABLE questions/);
  assert.deepEqual(others, tables);
  store = openStore(old);
  assert.deepEqual(store.read(), { garden: SAMPLE, version: 3, ticks: [tick] });
});

test('the file keeps when a tick was made and by which login', (t) => {
  importSample();
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-04-16T09:30:00Z') });
  store.tick('thyme:plant', '2027-04-15', OWNER.who);
  const rows = inFile(join(folder, 'garden.sqlite'), (database) =>
    database.prepare('SELECT * FROM ticks').all(),
  );
  assert.deepEqual(
    rows.map((row) => ({ ...row })),
    [
      {
        work: 'thyme:plant',
        day: '2027-04-15',
        at: '2027-04-16T09:30:00.000Z',
        login: 'owner@example.com',
        name: 'Owner',
      },
    ],
  );
});

const ask = (question: string) => store.addQuestion({ question, assistant: 'codex' });

test('a question is kept with its answer, also when the file is opened again', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-04-16T09:30:00Z') });
  const asked = ask('Кога садя?');
  assert.deepEqual(asked, {
    number: 1,
    at: '2027-04-16T09:30:00.000Z',
    question: 'Кога садя?',
    assistant: 'codex',
    conversation: null,
    isNew: false,
    answer: null,
    failed: false,
    reason: null,
    changes: [],
  });
  store.changeQuestion(1, { isNew: true });
  store.changeQuestion(1, { conversation: 'a' });
  store.changeQuestion(1, { answer: 'През **май**.' });
  store.close();
  store = openStore(folder);
  assert.deepEqual(store.questions(50), [
    { ...asked, isNew: true, conversation: 'a', answer: 'През **май**.' },
  ]);
  assert.equal(ask('А после?').number, 2);
});

test('a question about an entry keeps it, also when the file is opened again, and another has none', () => {
  const about = store.addQuestion({
    question: 'Какво е това?',
    assistant: 'codex',
    entry: 'tomato-blight',
  });
  assert.equal(about.entry, 'tomato-blight');
  ask('Кога садя?');
  store.changeQuestion(1, { answer: 'Мана.' });
  store.close();
  store = openStore(folder);
  const [first, second] = store.questions(50);
  assert.deepEqual(first, { ...about, answer: 'Мана.' });
  assert.ok(second !== undefined && !('entry' in second));
});

test('the last questions come, the oldest first', () => {
  ['едно', 'две', 'три'].forEach((question) => ask(question));
  assert.deepEqual(
    store.questions(2).map(({ number, question }) => [number, question]),
    [
      [2, 'две'],
      [3, 'три'],
    ],
  );
});

test('the newest conversation is the last id that was told, whatever came after it', () => {
  assert.equal(store.lastConversation(), null);
  for (const id of ['a', 'b', null]) {
    const { number } = ask('Кога садя?');
    if (id !== null) {
      store.changeQuestion(number, { conversation: id, failed: true });
    }
  }
  assert.deepEqual(store.lastConversation(), { id: 'b', assistant: 'codex' });
});

test('a question keeps the assistant that was asked, and the newest conversation tells its own', () => {
  const of = (assistant: Assistant, conversation: string | null): void => {
    const { number } = store.addQuestion({ question: 'Кога садя?', assistant });
    if (conversation !== null) {
      store.changeQuestion(number, { conversation });
    }
  };
  of('codex', 'a');
  of('claude', 'b');
  of('codex', null);
  store.close();
  store = openStore(folder);
  assert.deepEqual(
    store.questions(50).map(({ assistant }) => assistant),
    ['codex', 'claude', 'codex'],
  );
  assert.deepEqual(store.lastConversation(), { id: 'b', assistant: 'claude' });
});

test('a question that is kept without its assistant was asked of Codex', () => {
  const { number } = store.addQuestion({ question: 'Кога садя?', assistant: 'claude' });
  store.changeQuestion(number, { conversation: 'a' });
  inFile(join(folder, 'garden.sqlite'), (database) =>
    database.exec("UPDATE questions SET json = json_remove(json, '$.assistant')"),
  );
  assert.equal(store.questions(1)[0]?.assistant, 'codex');
  assert.deepEqual(store.lastConversation(), { id: 'a', assistant: 'codex' });
});

test('the first answered question is found among all of them', () => {
  assert.equal(store.firstAnswered(), null);
  ['едно', 'две', 'три'].forEach((question) => ask(question));
  store.changeQuestion(1, { failed: true });
  assert.equal(store.firstAnswered(), null);
  store.changeQuestion(3, { answer: 'Да.' });
  store.changeQuestion(2, { answer: 'Не.' });
  assert.equal(store.firstAnswered(), 2);
});

test('a change of a question leaves a field of a later release alone', () => {
  const { number } = ask('Кога садя?');
  const file = join(folder, 'garden.sqlite');
  inFile(file, (database) =>
    database.exec("UPDATE questions SET json = json_set(json, '$.photo', 'a.jpg')"),
  );
  store.changeQuestion(number, { failed: true });
  const { json } = inFile(file, (database) =>
    database.prepare('SELECT json FROM questions').get(),
  ) as { json: string };
  const { photo, failed } = JSON.parse(json) as { photo: string; failed: boolean };
  assert.deepEqual({ photo, failed }, { photo: 'a.jpg', failed: true });
});

const changesOf = (question: number): number[] | undefined =>
  store.questions(50).find(({ number }) => number === question)?.changes;

const AWAY: Operation = { do: 'remove', list: 'plantings', id: 'thyme' };

test('a change and an undo for a question leave their numbers with it, in their order', () => {
  importSample();
  const { number: question } = ask('Премести мащерката.');
  const { number: other } = ask('Нещо друго?');
  store.change([TO_ROUND_EAST], { ...OWNER, summary: 'Мащерката се мести.', question });
  change({ do: 'garden', fields: { name: 'Нова градина' } });
  store.undo(2, { ...OWNER, question });
  store.changeFrom(() => ({ ops: [AWAY], summary: 'Без мащерка.' }), { ...OWNER, question });
  assert.deepEqual(changesOf(question), [2, 4, 5]);
  assert.deepEqual(changesOf(other), []);
});

test('an answer that is kept after a change leaves its number with the question', () => {
  importSample();
  const { number: question } = ask('Премести мащерката.');
  store.change([TO_ROUND_EAST], { ...OWNER, summary: 'Мащерката се мести.', question });
  store.changeQuestion(question, { answer: 'Готово.' });
  assert.deepEqual(changesOf(question), [2]);
  store.close();
  store = openStore(folder);
  assert.deepEqual(changesOf(question), [2]);
});

test('a refused change and a refused undo leave no number with the question', () => {
  importSample();
  const { number: question } = ask('Премести мащерката.');
  const by = { ...OWNER, summary: 'Промяна.', question };
  const unknown: Operation = { ...TO_ROUND_EAST, id: 'no-such-planting' };
  assert.equal(refusal(() => store.change([unknown], by)).code, 'invalid_operation');
  assert.equal(refusal(() => store.undo(7, by)).code, 'not_found');
  assert.deepEqual(changesOf(question), []);
});

test('a change whose number cannot be kept with its question is not written', () => {
  importSample();
  const { number: question } = ask('Премести мащерката.');
  const before = everything();
  inFile(join(folder, 'garden.sqlite'), (database) =>
    database.exec(
      "CREATE TRIGGER refused BEFORE UPDATE ON questions BEGIN SELECT RAISE(ABORT, 'refused'); END",
    ),
  );
  assert.throws(
    () => store.change([TO_ROUND_EAST], { ...OWNER, summary: 'Промяна.', question }),
    /refused/,
  );
  assert.deepEqual(everything(), before);
  assert.deepEqual(changesOf(question), []);
});

test('a question of a release from before the changes has none and no reason, and takes a change', () => {
  importSample();
  const { number: question } = ask('Премести мащерката.');
  inFile(join(folder, 'garden.sqlite'), (database) =>
    database.exec("UPDATE questions SET json = json_remove(json, '$.changes', '$.reason')"),
  );
  const [old] = store.questions(1);
  assert.deepEqual([old?.changes, old?.reason], [[], null]);
  store.change([TO_ROUND_EAST], { ...OWNER, summary: 'Промяна.', question });
  assert.deepEqual(changesOf(question), [2]);
});

test('changes are read by their numbers in the given order, also behind a hundred newer ones', () => {
  importSample();
  change(TO_ROUND_EAST);
  store.undo(2, OWNER);
  for (let count = 1; count <= 100; count++) {
    change({ do: 'garden', fields: { name: `Градина ${count}` } });
  }
  assert.ok(store.changes(100).every(({ number }) => number > 3));
  assert.deepEqual(store.changesNumbered([3, 103, 2]), [
    { number: 3, summary: 'Върната е промяна 2.', undone: null },
    { number: 103, summary: 'Промяна.', undone: null },
    { number: 2, summary: 'Промяна.', undone: 3 },
  ]);
  assert.deepEqual(store.changesNumbered([]), []);
});

test('a missing folder is made for its owner alone, and one that exists stays as it is', () => {
  assert.equal(statSync(folder).mode & 0o777, 0o700);
  store.close();
  chmodSync(folder, 0o750);
  store = openStore(folder);
  assert.equal(statSync(folder).mode & 0o777, 0o750);
});

test('a file of a newer site is refused with its name and version', () => {
  const newer = join(parent, 'newer');
  openStore(newer).close();
  const file = join(newer, 'garden.sqlite');
  const database = new DatabaseSync(file);
  database.exec('PRAGMA user_version = 2');
  database.close();
  assert.throws(
    () => openStore(newer),
    (error: Error) =>
      !(error instanceof StoreError) && error.message.includes(file) && /\b2\b/.test(error.message),
  );
});
