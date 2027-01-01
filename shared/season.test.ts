import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays } from './day.ts';
import type { Bed, Garden, Planting } from './garden.ts';
import {
  bedsOn,
  countOf,
  eventsBetween,
  fullestDay,
  nextPlantingDay,
  pickedBetween,
  placesOf,
  plantingsOfYear,
  stageOn,
  standingOn,
  type Place,
} from './season.ts';

const bed: Bed = {
  id: 'round',
  name: 'Кръгла леха',
  kind: 'round',
  x: 100,
  y: 100,
  width: 80,
  length: 80,
  depth: 30,
  structure: null,
  note: '',
};

const tomatoes: Planting = {
  id: 'tomatoes',
  bed: 'round',
  variety: 'tomato',
  count: 5,
  layout: { kind: 'grid', x: 20, y: 30, columns: 2, rows: 3, columnGap: 60, rowGap: 45 },
  spread: 50,
  start: 'planted',
  seedlings: { sow: '2027-02-10', count: 8 },
  from: '2027-04-08',
  to: '2027-09-30',
  harvest: { from: '2027-06-20', to: '2027-09-15' },
  yieldKg: null,
  note: '',
};

function gardenOf(plantings: Planting[]): Garden {
  return {
    name: 'Градина',
    area: { width: 500, length: 500 },
    frost: null,
    structures: [],
    beds: [bed],
    crops: [],
    varieties: [],
    plantings,
    notes: [],
    chores: [],
    journal: [],
  };
}

function assertPlaces(actual: Place[], expected: [number, number][]): void {
  assert.equal(actual.length, expected.length);
  expected.forEach(([x, y], index) => {
    const place = actual[index];
    assert.ok(
      place && Math.abs(place.x - x) < 1e-9 && Math.abs(place.y - y) < 1e-9,
      `plant ${index} stands at ${JSON.stringify(place)}, not at (${x}, ${y})`,
    );
  });
}

test('a grid fills row by row from the north-west and may end early', () => {
  assertPlaces(placesOf(bed, tomatoes), [
    [20, 30],
    [80, 30],
    [20, 75],
    [80, 75],
    [20, 120],
  ]);
});

test('a ring begins in the north and goes clockwise around the middle of the bed', () => {
  assertPlaces(placesOf(bed, { ...tomatoes, count: 4, layout: { kind: 'ring', radius: 20 } }), [
    [40, 20],
    [60, 40],
    [40, 60],
    [20, 40],
  ]);
});

test('one plant on a ring without a radius stands in the middle', () => {
  assertPlaces(placesOf(bed, { ...tomatoes, count: 1, layout: { kind: 'ring', radius: 0 } }), [
    [40, 40],
  ]);
});

test('the first and the last day of every stage belong to it', () => {
  const stages = [
    ['2027-02-09', 'before'],
    ['2027-02-10', 'seedling'],
    ['2027-04-07', 'seedling'],
    ['2027-04-08', 'growing'],
    ['2027-06-19', 'growing'],
    ['2027-06-20', 'harvest'],
    ['2027-09-15', 'harvest'],
    ['2027-09-16', 'growing'],
    ['2027-09-30', 'growing'],
    ['2027-10-01', 'over'],
  ] as const;
  for (const [day, stage] of stages) {
    assert.equal(stageOn(tomatoes, day), stage, day);
  }
});

test('a planting without seedlings, harvest and last day grows from its first day on', () => {
  const thyme: Planting = { ...tomatoes, seedlings: null, harvest: null, to: null };
  assert.equal(stageOn(thyme, '2027-04-07'), 'before');
  assert.equal(stageOn(thyme, '2027-04-08'), 'growing');
  assert.equal(stageOn(thyme, '2037-04-08'), 'growing');
});

test('a bed holds what is in it on that day, not its seedlings and not other beds', () => {
  const garden = gardenOf([
    { ...tomatoes, id: 'stays', to: null },
    { ...tomatoes, id: 'elsewhere', bed: 'other' },
    tomatoes,
  ]);
  const idsOn = (day: string) => standingOn(garden, 'round', day).map(({ id }) => id);
  assert.deepEqual(idsOn('2027-04-07'), []);
  assert.deepEqual(idsOn('2027-04-08'), ['stays', 'tomatoes']);
  assert.deepEqual(idsOn('2027-09-30'), ['stays', 'tomatoes']);
  assert.deepEqual(idsOn('2027-10-01'), ['stays']);
});

// Beds `b0`, `b1` and so on, and `[bed, from, to]` for each harvest. A plant stands in its bed from a
// month before the harvest to its last day, and no garden here tells anything of the stages before.
function pickedIn(beds: number, harvests: [number, string, string][]): Garden {
  return {
    ...gardenOf(
      harvests.map(([index, from, to], number) => ({
        ...tomatoes,
        id: `picked-${number}`,
        bed: `b${index}`,
        seedlings: null,
        from: addDays(from, -30),
        to,
        harvest: { from, to },
      })),
    ),
    beds: Array.from({ length: beds }, (_, index) => ({ ...bed, id: `b${index}` })),
  };
}

const idsOf = (beds: Bed[]): string[] => beds.map(({ id }) => id);

test('beds count once with a plant on the day, and as picked while something in them is', () => {
  const garden: Garden = {
    ...gardenOf([
      tomatoes,
      { ...tomatoes, id: 'beside-them', harvest: null },
      { ...tomatoes, id: 'elsewhere', bed: 'other', harvest: null },
    ]),
    beds: [bed, { ...bed, id: 'other' }, { ...bed, id: 'empty' }],
  };
  const on = (day: string): string[][] => {
    const { standing, picked } = bedsOn(garden, day);
    return [idsOf(standing), idsOf(picked)];
  };
  assert.deepEqual(on('2027-04-07'), [[], []]);
  assert.deepEqual(on('2027-04-08'), [['round', 'other'], []]);
  assert.deepEqual(on('2027-06-19'), [['round', 'other'], []]);
  assert.deepEqual(on('2027-06-20'), [['round', 'other'], ['round']]);
  assert.deepEqual(on('2027-09-15'), [['round', 'other'], ['round']]);
  assert.deepEqual(on('2027-09-16'), [['round', 'other'], []]);
  assert.deepEqual(on('2027-10-01'), [[], []]);
});

test('the fullest day is the first day on which the most beds are picked', () => {
  const garden = pickedIn(3, [
    [0, '2027-06-01', '2027-08-31'],
    [1, '2027-07-05', '2027-07-20'],
    [2, '2027-08-25', '2027-08-31'],
    // The same bed twice is no fuller.
    [0, '2027-08-20', '2027-08-31'],
    [1, '2027-08-28', '2027-08-31'],
  ]);
  assert.equal(fullestDay(garden, '2027-01-05'), '2027-08-28');
});

test('of equally full days ahead the earliest is the fullest', () => {
  const garden = pickedIn(2, [
    [1, '2027-09-01', '2027-09-10'],
    [0, '2027-06-01', '2027-06-10'],
  ]);
  assert.equal(fullestDay(garden, '2027-01-05'), '2027-06-01');
  assert.equal(fullestDay(garden, '2027-06-11'), '2027-09-01');
});

test('a day after the last harvest leads back to the fullest day of the year before it', () => {
  const garden = pickedIn(2, [
    [0, '2027-06-01', '2027-08-10'],
    [1, '2027-07-05', '2027-08-10'],
  ]);
  assert.equal(fullestDay(garden, '2027-12-01'), '2027-07-05');
});

test('of equally full days behind the earliest in the calendar is the fullest', () => {
  const garden = pickedIn(2, [
    [1, '2027-09-01', '2027-09-10'],
    [0, '2027-06-01', '2027-06-10'],
  ]);
  assert.equal(fullestDay(garden, '2027-12-01'), '2027-06-01');
});

test('a fuller day ahead comes before one behind that is fuller still', () => {
  const garden = pickedIn(2, [
    [0, '2027-06-01', '2027-06-10'],
    [1, '2027-06-01', '2027-06-10'],
    [0, '2028-05-01', '2028-05-10'],
  ]);
  assert.equal(fullestDay(garden, '2027-12-01'), '2028-05-01');
});

test('without a harvest there is no fullest day', () => {
  assert.equal(fullestDay(gardenOf([]), '2027-06-20'), null);
  assert.equal(fullestDay(gardenOf([{ ...tomatoes, harvest: null }]), '2027-06-20'), null);
});

test('a harvest is offered up to 365 days ahead and not later', () => {
  const garden = pickedIn(1, [[0, '2028-06-01', '2028-06-10']]);
  // 29 February lies between them.
  assert.equal(fullestDay(garden, '2027-06-02'), '2028-06-01');
  assert.equal(fullestDay(garden, '2027-06-01'), null);
});

test('a harvest is offered down to 365 days behind and not earlier', () => {
  const garden = pickedIn(1, [[0, '2027-06-01', '2027-06-10']]);
  assert.equal(fullestDay(garden, '2028-05-31'), '2027-06-01');
  assert.equal(fullestDay(garden, '2028-06-01'), null);
});

test('the day itself is not its fullest day, but the one after it and the one before it are', () => {
  const garden = pickedIn(1, [[0, '2027-06-01', '2027-06-01']]);
  assert.equal(fullestDay(garden, '2027-05-31'), '2027-06-01');
  assert.equal(fullestDay(garden, '2027-06-01'), null);
  assert.equal(fullestDay(garden, '2027-06-02'), '2027-06-01');
});

test('a harvest is still ahead in the last year that a day can name', () => {
  const garden = pickedIn(1, [[0, '9999-07-01', '9999-07-10']]);
  assert.equal(fullestDay(garden, '9999-06-01'), '9999-07-01');
  assert.equal(fullestDay(garden, '9999-12-31'), '9999-07-01');
});

test('a garden that is never half full offers its fullest day and none that is no fuller', () => {
  const garden = pickedIn(6, [
    [0, '2027-05-01', '2027-05-10'],
    [0, '2027-06-01', '2027-07-31'],
    [1, '2027-07-05', '2027-07-31'],
    [2, '2027-09-01', '2027-09-10'],
    [3, '2027-09-05', '2027-09-10'],
  ]);
  assert.equal(fullestDay(garden, '2027-01-05'), '2027-07-05');
  assert.ok(2 * bedsOn(garden, '2027-07-05').standing.length < garden.beds.length);
  // Ahead of it are a poorer day and an equal one, behind it two poorer ones.
  assert.equal(fullestDay(garden, '2027-07-05'), null);
});

test('a bed waits for the first planting that is still to come into it', () => {
  const garden = gardenOf([
    { ...tomatoes, id: 'later', from: '2028-03-01' },
    { ...tomatoes, id: 'elsewhere', bed: 'other', from: '2027-11-01' },
    { ...tomatoes, id: 'next', from: '2028-02-20' },
    tomatoes,
  ]);
  assert.equal(nextPlantingDay(garden, 'round', '2027-10-01'), '2028-02-20');
  assert.equal(nextPlantingDay(garden, 'round', '2028-02-19'), '2028-02-20');
  assert.equal(nextPlantingDay(garden, 'round', '2028-02-20'), '2028-03-01');
  assert.equal(nextPlantingDay(garden, 'round', '2028-03-01'), null);
});

test('the plantings of a year in a bed come by their first day, not those of other beds', () => {
  const garden = gardenOf([
    { ...tomatoes, id: 'second', from: '2027-05-01' },
    { ...tomatoes, id: 'elsewhere', bed: 'other' },
    { ...tomatoes, id: 'also-second', from: '2027-05-01' },
    { ...tomatoes, id: 'first', seedlings: null, from: '2027-02-01' },
  ]);
  assert.deepEqual(
    plantingsOfYear(garden, 'round', '2027').map(({ id }) => id),
    ['first', 'second', 'also-second'],
  );
});

test('one day in the bed, or as seedlings, makes a planting one of the year', () => {
  const yearsOf = (planting: Partial<Planting>) =>
    ['2026', '2027', '2028', '2029'].filter(
      (year) => plantingsOfYear(gardenOf([{ ...tomatoes, ...planting }]), 'round', year).length > 0,
    );
  const sown = { seedlings: null, harvest: null };
  assert.deepEqual(yearsOf({ ...sown, from: '2027-01-01', to: '2027-12-31' }), ['2027']);
  assert.deepEqual(yearsOf({ ...sown, from: '2026-12-31', to: '2027-06-01' }), ['2026', '2027']);
  assert.deepEqual(yearsOf({ ...sown, from: '2027-06-01', to: '2028-01-01' }), ['2027', '2028']);
  assert.deepEqual(yearsOf({ ...sown, from: '2027-06-01', to: null }), ['2027', '2028', '2029']);
  // Only its seedlings grow in 2026.
  assert.deepEqual(yearsOf({ seedlings: { sow: '2026-12-31', count: 8 } }), ['2026', '2027']);
  assert.deepEqual(yearsOf({ seedlings: { sow: '2027-01-01', count: 8 } }), ['2027']);
});

test('events come by day, then by kind, then in the order of the garden', () => {
  const day = '2027-04-08';
  const garden = gardenOf([
    { ...tomatoes, id: 'cleared', seedlings: null, from: '2027-03-01', to: day, harvest: null },
    { ...tomatoes, id: 'picked', from: '2027-03-01', harvest: { from: day, to: day } },
    tomatoes,
    { ...tomatoes, id: 'also-planted', seedlings: null },
    { ...tomatoes, id: 'direct', start: 'sown', seedlings: null },
    { ...tomatoes, id: 'later', seedlings: { sow: day, count: 1 }, from: '2027-05-01' },
    { ...tomatoes, id: 'day-before', seedlings: null, from: '2027-04-07' },
  ]);
  const events = eventsBetween(garden, '2027-04-07', day);
  assert.deepEqual(
    events.map((event) => `${event.day} ${event.kind} ${event.planting.id}`),
    [
      '2027-04-07 plant day-before',
      '2027-04-08 sow_seedlings later',
      '2027-04-08 sow direct',
      '2027-04-08 plant tomatoes',
      '2027-04-08 plant also-planted',
      '2027-04-08 harvest picked',
      '2027-04-08 clear cleared',
    ],
  );
});

test('a planting is picked in every period that shares a day with its harvest', () => {
  const garden = gardenOf([tomatoes, { ...tomatoes, id: 'not-picked', harvest: null }]);
  const idsIn = (from: string, to: string) => pickedBetween(garden, from, to).map(({ id }) => id);
  assert.deepEqual(idsIn('2027-06-01', '2027-06-19'), []);
  assert.deepEqual(idsIn('2027-06-01', '2027-06-20'), ['tomatoes']);
  assert.deepEqual(idsIn('2027-07-01', '2027-07-07'), ['tomatoes']);
  assert.deepEqual(idsIn('2027-09-15', '2027-09-30'), ['tomatoes']);
  assert.deepEqual(idsIn('2027-09-16', '2027-09-30'), []);
});

test('as many seedlings are sown as are raised, and later only the plants of the bed count', () => {
  const events = eventsBetween(gardenOf([tomatoes]), '2027-02-10', '2027-09-30');
  assert.deepEqual(
    events.map((event) => [event.kind, countOf(event)]),
    [
      ['sow_seedlings', 8],
      ['plant', 5],
      ['harvest', 5],
      ['clear', 5],
    ],
  );
});

test('events on both end days are told, the days around them are not', () => {
  const garden = gardenOf([tomatoes]);
  const kinds = (from: string, to: string) => eventsBetween(garden, from, to).map((e) => e.kind);
  assert.deepEqual(kinds('2027-02-10', '2027-09-30'), [
    'sow_seedlings',
    'plant',
    'harvest',
    'clear',
  ]);
  assert.deepEqual(kinds('2027-02-11', '2027-09-29'), ['plant', 'harvest']);
});
