import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Chore, Garden, Planting } from './garden.ts';
import { lateWorks, weekAround, workOf, worksBetween, worksListed } from './works.ts';

const tomatoes: Planting = {
  id: 'tomatoes',
  bed: 'round',
  variety: 'tomato',
  count: 5,
  layout: { kind: 'ring', radius: 20 },
  spread: 50,
  start: 'planted',
  seedlings: { sow: '2027-02-10', count: 8 },
  from: '2027-04-08',
  to: '2027-09-30',
  harvest: { from: '2027-06-20', to: '2027-09-15' },
  yieldKg: null,
  note: '',
};

// The 3rd of March 2027 is a Wednesday, and the 30th of April a Friday.
const feeding: Chore = {
  id: 'feeding',
  title: 'Подхрани доматите',
  beds: ['round'],
  from: '2027-03-03',
  to: '2027-04-30',
  everyWeeks: 2,
  note: '',
};
const net: Chore = { ...feeding, id: 'net', title: 'Сложи мрежата', beds: [], everyWeeks: null };

const gardenOf = (plantings: Planting[], chores: Chore[]): Garden => ({
  name: 'Градина',
  area: { width: 500, length: 500 },
  frost: null,
  structures: [],
  beds: [],
  crops: [],
  varieties: [],
  plantings,
  notes: [],
  chores,
  journal: [],
});

const works = (garden: Garden, from: string, to: string) =>
  worksBetween(garden, from, to).map(({ id, day, until }) => [id, day, until]);

const worksOf = (chore: Partial<Chore>, from = '0001-01-01', to = '9999-12-31') =>
  works(gardenOf([], [{ ...feeding, ...chore }]), from, to);

test('every event of a planting is a work of its one day', () => {
  const garden = gardenOf([tomatoes, { ...tomatoes, id: 'beans', start: 'sown' }], []);
  assert.deepEqual(works(garden, '2027-02-10', '2027-04-08'), [
    ['tomatoes:sow_seedlings', '2027-02-10', '2027-02-10'],
    ['beans:sow_seedlings', '2027-02-10', '2027-02-10'],
    ['beans:sow', '2027-04-08', '2027-04-08'],
    ['tomatoes:plant', '2027-04-08', '2027-04-08'],
  ]);
  assert.deepEqual(works(garden, '2027-06-20', '2027-06-20'), [
    ['tomatoes:harvest', '2027-06-20', '2027-06-20'],
    ['beans:harvest', '2027-06-20', '2027-06-20'],
  ]);
  const [work] = worksBetween(garden, '2027-09-30', '2027-09-30');
  assert.deepEqual(work, {
    id: 'tomatoes:clear',
    day: '2027-09-30',
    until: '2027-09-30',
    event: { day: '2027-09-30', kind: 'clear', planting: tomatoes },
    chore: null,
  });
});

test('a chore done once is one work from its first day to its last', () => {
  const garden = gardenOf([], [net]);
  assert.deepEqual(worksBetween(garden, '2027-03-20', '2027-03-20'), [
    { id: 'net', day: '2027-03-03', until: '2027-04-30', event: null, chore: net },
  ]);
});

test('a chore of every second week has a work in each, cut at its first and its last day', () => {
  assert.deepEqual(worksOf({}), [
    ['feeding:2027-03-01', '2027-03-03', '2027-03-07'],
    ['feeding:2027-03-15', '2027-03-15', '2027-03-21'],
    ['feeding:2027-03-29', '2027-03-29', '2027-04-04'],
    ['feeding:2027-04-12', '2027-04-12', '2027-04-18'],
    ['feeding:2027-04-26', '2027-04-26', '2027-04-30'],
  ]);
});

test('a chore that begins on a Sunday or on a Monday counts from the week of that day', () => {
  assert.deepEqual(worksOf({ from: '2027-03-07', to: '2027-03-21' }), [
    ['feeding:2027-03-01', '2027-03-07', '2027-03-07'],
    ['feeding:2027-03-15', '2027-03-15', '2027-03-21'],
  ]);
  assert.deepEqual(worksOf({ from: '2027-03-08', to: '2027-03-22' }), [
    ['feeding:2027-03-08', '2027-03-08', '2027-03-14'],
    ['feeding:2027-03-22', '2027-03-22', '2027-03-22'],
  ]);
});

test('a chore whose days are all in one week is one work', () => {
  assert.deepEqual(worksOf({ from: '2027-03-03', to: '2027-03-05', everyWeeks: 26 }), [
    ['feeding:2027-03-01', '2027-03-03', '2027-03-05'],
  ]);
});

test('the weeks go on over the end of a year', () => {
  assert.deepEqual(worksOf({ from: '2026-12-22', to: '2027-01-12', everyWeeks: 1 }), [
    ['feeding:2026-12-21', '2026-12-22', '2026-12-27'],
    ['feeding:2026-12-28', '2026-12-28', '2027-01-03'],
    ['feeding:2027-01-04', '2027-01-04', '2027-01-10'],
    ['feeding:2027-01-11', '2027-01-11', '2027-01-12'],
  ]);
  // Counted from the year before, so not from the first week of the new one.
  assert.deepEqual(worksOf({ from: '2026-12-22', to: '2027-01-12' }, '2027-01-01'), [
    ['feeding:2027-01-04', '2027-01-04', '2027-01-10'],
  ]);
  // The week of the 1st of January 2028 is the last one of the year before.
  assert.deepEqual(worksOf({ from: '2028-01-01', to: '2028-01-05', everyWeeks: 1 }), [
    ['feeding:2027-12-27', '2028-01-01', '2028-01-02'],
    ['feeding:2028-01-03', '2028-01-03', '2028-01-05'],
  ]);
});

test('the week that holds the last day of the calendar ends on it', () => {
  assert.deepEqual(worksOf({ from: '9999-12-20', to: '9999-12-31', everyWeeks: 1 }), [
    ['feeding:9999-12-20', '9999-12-20', '9999-12-26'],
    ['feeding:9999-12-27', '9999-12-27', '9999-12-31'],
  ]);
});

// The 1st of January of the year 0 is a Saturday, and its Monday is before every day that can be written.
test('the week that holds the first day of the calendar is named by that day, and found by it', () => {
  const start = '0000-01-01';
  const starting = (from: string, everyWeeks: number) => ({ from, to: '0000-01-12', everyWeeks });
  assert.deepEqual(worksOf(starting(start, 1), start), [
    ['feeding:0000-01-01', '0000-01-01', '0000-01-02'],
    ['feeding:0000-01-03', '0000-01-03', '0000-01-09'],
    ['feeding:0000-01-10', '0000-01-10', '0000-01-12'],
  ]);
  assert.deepEqual(worksOf(starting(start, 2), start), [
    ['feeding:0000-01-01', '0000-01-01', '0000-01-02'],
    ['feeding:0000-01-10', '0000-01-10', '0000-01-12'],
  ]);
  assert.deepEqual(worksOf(starting('0000-01-02', 2), start), [
    ['feeding:0000-01-01', '0000-01-02', '0000-01-02'],
    ['feeding:0000-01-10', '0000-01-10', '0000-01-12'],
  ]);
  assert.deepEqual(worksOf(starting('0000-01-03', 1), start), [
    ['feeding:0000-01-03', '0000-01-03', '0000-01-09'],
    ['feeding:0000-01-10', '0000-01-10', '0000-01-12'],
  ]);

  for (const from of [start, '0000-01-02', '0000-01-03']) {
    const garden = gardenOf([], [{ ...feeding, ...starting(from, 1) }]);
    for (const work of worksBetween(garden, start, '0000-12-31')) {
      assert.deepEqual(workOf(garden, work.id), work);
    }
    assert.equal(workOf(garden, 'feeding:0000-01-02'), null);
  }
  const fromMonday = gardenOf([], [{ ...feeding, ...starting('0000-01-03', 1) }]);
  assert.equal(workOf(fromMonday, 'feeding:0000-01-01'), null);
});

test('a work belongs to the days that its time touches, and not to those around it', () => {
  const idsIn = (chore: Chore, from: string, to: string) =>
    worksBetween(gardenOf([], [chore]), from, to).map(({ id }) => id);

  assert.deepEqual(idsIn(net, '2027-03-01', '2027-03-02'), []);
  assert.deepEqual(idsIn(net, '2027-03-01', '2027-03-03'), ['net']);
  assert.deepEqual(idsIn(net, '2027-04-30', '2027-05-01'), ['net']);
  assert.deepEqual(idsIn(net, '2027-05-01', '2027-05-02'), []);

  // Its first week begins on Monday, the 1st, but there is nothing to do before the 3rd.
  assert.deepEqual(idsIn(feeding, '2027-03-01', '2027-03-02'), []);
  assert.deepEqual(idsIn(feeding, '2027-03-01', '2027-03-03'), ['feeding:2027-03-01']);
  assert.deepEqual(idsIn(feeding, '2027-03-07', '2027-03-14'), ['feeding:2027-03-01']);
  assert.deepEqual(idsIn(feeding, '2027-03-08', '2027-03-14'), []);
  assert.deepEqual(idsIn(feeding, '2027-03-08', '2027-03-15'), ['feeding:2027-03-15']);
  assert.deepEqual(idsIn(feeding, '2027-03-21', '2027-03-29'), [
    'feeding:2027-03-15',
    'feeding:2027-03-29',
  ]);
  assert.deepEqual(idsIn(feeding, '2027-05-01', '2027-05-02'), []);
});

test('works come by day, on one day the events before the chores and each in their order', () => {
  const garden = gardenOf(
    [
      { ...tomatoes, id: 'cleared', from: '2027-03-20', to: '2027-04-12', harvest: null },
      { ...tomatoes, id: 'planted', from: '2027-04-12' },
      { ...tomatoes, id: 'later', from: '2027-04-13' },
    ],
    [feeding, { ...net, from: '2027-04-12' }, { ...feeding, id: 'weeding' }, net],
  );
  assert.deepEqual(works(garden, '2027-04-12', '2027-04-13'), [
    ['net', '2027-03-03', '2027-04-30'],
    ['planted:plant', '2027-04-12', '2027-04-12'],
    ['cleared:clear', '2027-04-12', '2027-04-12'],
    ['feeding:2027-04-12', '2027-04-12', '2027-04-18'],
    ['net', '2027-04-12', '2027-04-30'],
    ['weeding:2027-04-12', '2027-04-12', '2027-04-18'],
    ['later:plant', '2027-04-13', '2027-04-13'],
  ]);
});

test('every work is found by its id, and no two of them share one', () => {
  // A planting and a chore of the same name are two different things.
  const garden = gardenOf(
    [tomatoes, { ...tomatoes, id: 'feeding' }, { ...tomatoes, id: 'net', start: 'sown' }],
    [feeding, net, { ...feeding, id: 'tomatoes', everyWeeks: 1 }],
  );
  const all = worksBetween(garden, '2027-01-01', '2027-12-31');
  assert.equal(all.length, 12 + 5 + 1 + 9);
  assert.equal(new Set(all.map(({ id }) => id)).size, all.length);
  for (const work of all) {
    assert.deepEqual(workOf(garden, work.id), work);
  }
});

test('an id that no work of the garden has is none', () => {
  const garden = gardenOf([tomatoes, { ...tomatoes, id: 'stays', to: null }], [feeding, net]);
  for (const id of [
    '',
    ':',
    'tomatoes',
    'tomatoes:',
    'tomatoes:sow',
    'tomatoes:water',
    'tomatoes:plant:plant',
    'stays:clear',
    'peppers:plant',
    'net:',
    'net:2027-03-01',
    'net:plant',
    'feeding',
    'feeding:',
    'feeding:plant',
    // The week between two works, another day of a week, a week before and one after.
    'feeding:2027-03-08',
    'feeding:2027-03-03',
    'feeding:2027-02-15',
    'feeding:2027-05-10',
    'feeding:2027-3-1',
    'feeding:2027-02-30',
    'feeding:2027-03-01:2027-03-01',
    'Feeding:2027-03-01',
  ]) {
    assert.equal(workOf(garden, id), null, id);
  }
});

test('a chore that begins on another day of the same week keeps the id of its work', () => {
  const [work] = worksBetween(
    gardenOf([], [{ ...feeding, from: '2027-03-05' }]),
    '2027-03-01',
    '2027-03-07',
  );
  assert.equal(work?.id, 'feeding:2027-03-01');
  assert.equal(work.day, '2027-03-05');
});

const tickOf = (work: string) => ({ work, day: '2027-05-01', who: 'Гост' });
// Done once, on the day itself or up to it.
const once = (id: string, to: string, from = to): Chore => ({ ...net, id, from, to });

test('a work is late from the day after its last one and for 60 days', () => {
  const lateOn = (chore: Chore, day: string) =>
    lateWorks(gardenOf([], [chore]), [], day).map(({ id }) => id);

  // The 30th of June is the 60th day after the 1st of May.
  assert.deepEqual(lateOn(once('mulch', '2027-05-01'), '2027-06-30'), ['mulch']);
  assert.deepEqual(lateOn(once('mulch', '2027-05-01'), '2027-07-01'), []);
  assert.deepEqual(lateOn(once('mulch', '2027-05-01'), '2027-05-02'), ['mulch']);
  // It ends on the day itself, so there is still time for it.
  assert.deepEqual(lateOn(once('mulch', '2027-05-01'), '2027-05-01'), []);
  // It began in time, but it is not over.
  assert.deepEqual(lateOn(once('mulch', '2027-05-03', '2027-04-20'), '2027-05-01'), []);
  // Only its end counts, however long ago it began.
  assert.deepEqual(lateOn(once('mulch', '2027-05-01', '2027-01-01'), '2027-06-30'), ['mulch']);
});

test('a work with a tick is not late, and the others come by their first day', () => {
  const chores = [once('second', '2027-04-29'), once('done', '2027-04-28'), feeding];
  const late = lateWorks(gardenOf([tomatoes], chores), [tickOf('done')], '2027-05-01');
  assert.deepEqual(
    late.map(({ id }) => id),
    [
      'feeding:2027-03-01',
      'feeding:2027-03-15',
      'feeding:2027-03-29',
      'tomatoes:plant',
      'feeding:2027-04-12',
      'feeding:2027-04-26',
      'second',
    ],
  );
});

test('a list of days has what begins in them and what is still open from before', () => {
  const garden = gardenOf(
    [],
    [net, once('begins', '2027-05-20', '2027-04-14'), once('one', '2027-04-18')],
  );
  const listed = (from: string, to: string, ...done: string[]) =>
    worksListed(garden, done.map(tickOf), from, to).map(({ id }) => id);

  assert.deepEqual(listed('2027-04-12', '2027-04-18'), ['net', 'begins', 'one']);
  // A tick takes away only what began before the days.
  assert.deepEqual(listed('2027-04-12', '2027-04-18', 'net', 'begins', 'one'), ['begins', 'one']);
  // The last day of `net` is the first one of the list, and then it is over.
  assert.deepEqual(listed('2027-04-30', '2027-05-06'), ['net', 'begins']);
  assert.deepEqual(listed('2027-05-01', '2027-05-06'), ['begins']);
});

test('a week goes from Monday to Sunday, but not beyond the days that can be written', () => {
  const april = { from: '2027-04-12', to: '2027-04-18' };
  assert.deepEqual(weekAround('2027-04-12'), april);
  assert.deepEqual(weekAround('2027-04-18'), april);
  assert.deepEqual(weekAround('2028-01-01'), { from: '2027-12-27', to: '2028-01-02' });
  assert.deepEqual(weekAround('0000-01-02'), { from: '0000-01-01', to: '0000-01-02' });
  assert.deepEqual(weekAround('9999-12-31'), { from: '9999-12-27', to: '9999-12-31' });
});
