import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Bed, Garden, Planting } from './garden.ts';
import {
  countOf,
  eventsBetween,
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
