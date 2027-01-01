import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Bed, Garden, Planting } from './garden.ts';
import { withRoots } from './roots.ts';
import { checkGarden } from './rules.ts';
import { placesOf, type Place } from './season.ts';

const SAMPLE = JSON.parse(
  readFileSync(new URL('../samples/garden.json', import.meta.url), 'utf8'),
) as Garden;

const planting = (id: string, change: Partial<Planting> = {}): Planting => {
  const found = SAMPLE.plantings.find((one) => one.id === id);
  assert.ok(found, id);
  return { ...found, ...change };
};

// The planting takes the place of the one with its id.
const rootsOf = (one: Planting, roots: number, seedlingsSown = false, garden = SAMPLE) =>
  withRoots(
    { ...garden, plantings: garden.plantings.map((other) => (other.id === one.id ? one : other)) },
    one,
    roots,
    seedlingsSown,
  );

type Grid = Extract<Planting['layout'], { kind: 'grid' }>;

const grid = (change: Partial<Grid> = {}): Grid => ({
  kind: 'grid',
  x: 20,
  y: 20,
  columns: 1,
  rows: 1,
  columnGap: 30,
  rowGap: 30,
  ...change,
});

const BED: Bed = {
  id: 'bed',
  name: 'Леха',
  kind: 'raised',
  x: 0,
  y: 0,
  width: 100,
  length: 100,
  depth: 30,
  structure: null,
  note: '',
};

const inBed = (id: string, count: number, layout: Planting['layout'], spread = 30): Planting => ({
  ...planting('bush-beans'),
  id,
  bed: BED.id,
  count,
  layout,
  spread,
});

// A garden of one bed. The roots are asked for the first planting.
const gardenOf = (bed: Partial<Bed>, ...plantings: Planting[]): Garden => ({
  ...SAMPLE,
  beds: [{ ...BED, ...bed }],
  plantings,
  chores: [],
  journal: [],
});

const placesWith = (garden: Garden, roots: number): Place[] | null => {
  const [bed] = garden.beds;
  const [first] = garden.plantings;
  assert.ok(bed && first);
  assert.deepEqual(checkGarden(garden).errors, []);
  const fields = withRoots(garden, first, roots, false);
  return fields === null ? null : placesOf(bed, { ...first, ...fields });
};

const newPlace = (garden: Garden): Place | undefined => {
  const count = garden.plantings[0]?.count ?? 0;
  return placesWith(garden, count + 1)?.at(-1);
};

test('the harvest and the seedlings follow the roots', () => {
  const tomatoes = planting('early-tomatoes');
  assert.deepEqual(rootsOf(tomatoes, 9), {
    count: 9,
    layout: tomatoes.layout,
    yieldKg: 27,
    seedlings: { sow: '2027-02-10', count: 13 },
  });
  const fewer = planting('early-tomatoes', { count: 7 });
  assert.equal(rootsOf(fewer, 10)?.seedlings?.count, 17);
});

test('the seedlings stay as many as they are once they are sown', () => {
  const tomatoes = planting('early-tomatoes');
  const fewer = rootsOf(tomatoes, 9, true);
  assert.deepEqual([fewer?.yieldKg, fewer?.seedlings?.count], [27, 14]);
  const more = rootsOf({ ...tomatoes, count: 9 }, 10, true);
  assert.equal(more?.seedlings?.count, 14);
});

test('at least one seedling is left', () => {
  const seedlings = { sow: '2027-02-10', count: 3 };
  const few = planting('early-tomatoes', { seedlings });
  assert.equal(rootsOf(few, 8)?.seedlings?.count, 1);
  assert.equal(rootsOf(few, 7)?.seedlings?.count, 1);
  assert.equal(rootsOf(few, 1)?.seedlings?.count, 1);
});

test('a planting without seedlings gets none, and its harvest is not rounded', () => {
  const onions = planting('onions');
  assert.deepEqual(rootsOf(onions, 81), {
    count: 81,
    layout: onions.layout,
    yieldKg: 9.1125,
    seedlings: null,
  });
});

test('a harvest that is not known stays so', () => {
  const unknown = planting('early-tomatoes', { yieldKg: null });
  assert.equal(rootsOf(unknown, 9)?.yieldKg, null);
});

test('a full grid gets a new row in the south, and the new root stands at its west end', () => {
  const peppers = planting('peppers');
  const more = rootsOf(peppers, 13);
  assert.ok(more);
  assert.deepEqual(more.layout, { ...peppers.layout, rows: 5 });
  assert.deepEqual([more.count, more.seedlings?.count], [13, 17]);
  assert.equal(more.yieldKg?.toFixed(2), '15.17');

  const bed = SAMPLE.beds.find(({ id }) => id === 'greenhouse-east')!;
  const places = placesOf(bed, { ...peppers, ...more });
  assert.deepEqual(places.slice(0, 12), placesOf(bed, peppers));
  assert.deepEqual(places.slice(12), [{ x: 20, y: 460 }]);
});

test('fewer roots leave the rows, and the next root fills the free place', () => {
  const layout = { ...planting('peppers').layout, rows: 5 } as Grid;
  const peppers = planting('peppers', { count: 13, layout });
  assert.deepEqual(rootsOf(peppers, 12)?.layout, layout);
  assert.deepEqual(rootsOf({ ...peppers, count: 12 }, 13)?.layout, layout);
});

test('a grid fills its free places and then gets rows up to the edge of the bed', () => {
  const onions = planting('onions');
  assert.deepEqual(rootsOf(onions, 84)?.layout, onions.layout);
  const inNewRow = rootsOf({ ...onions, count: 84 }, 85);
  assert.ok(inNewRow);
  assert.deepEqual(inNewRow.layout, { ...onions.layout, rows: 8 });
  const most = rootsOf({ ...onions, ...inNewRow }, 96);
  assert.ok(most);
  assert.deepEqual(most.layout, inNewRow.layout);
  const bed = SAMPLE.beds.find(({ id }) => id === 'open-bed')!;
  assert.deepEqual(placesOf(bed, { ...onions, ...most }).at(-1), { x: 282, y: bed.length });
  assert.equal(rootsOf({ ...onions, ...most }, 97), null);
});

const without = (id: string): Garden => ({
  ...SAMPLE,
  plantings: SAMPLE.plantings.filter((one) => one.id !== id),
});
const longerBeds = { ...SAMPLE, beds: SAMPLE.beds.map((bed) => ({ ...bed, length: 475 })) };

for (const [id, why, withRoom] of [
  ['early-tomatoes', 'would stand too near to the late ones', without('late-tomatoes')],
  ['late-tomatoes', 'would stand outside the bed', longerBeds],
  ['cucumbers', 'would stand too near to the peppers', without('peppers')],
] as const) {
  test(`the ${id} have no room, only because one more row ${why}`, () => {
    const full = planting(id);
    const more = full.count + 1;
    assert.equal(rootsOf(full, more), null);
    assert.equal(rootsOf(full, more, false, withRoom)?.count, more);
  });
}

test('a grid of one row grows to the east, and to the south only where the east has no room', () => {
  const row = inBed('row', 2, grid({ columns: 2 }));
  assert.deepEqual(placesWith(gardenOf({}, row), 3), [
    { x: 20, y: 20 },
    { x: 50, y: 20 },
    { x: 80, y: 20 },
  ]);
  // On the edge, and just past it.
  assert.deepEqual(newPlace(gardenOf({ width: 80 }, row)), { x: 80, y: 20 });
  assert.deepEqual(newPlace(gardenOf({ width: 79.999999 }, row)), { x: 20, y: 50 });

  const inTheWay = inBed('other', 1, grid({ x: 85 }));
  assert.deepEqual(newPlace(gardenOf({}, row, inTheWay)), { x: 20, y: 50 });
});

test('a grid of several rows does not grow to the east, where its plants would move', () => {
  const block = inBed('block', 4, grid({ columns: 2, rows: 2 }));
  assert.equal(newPlace(gardenOf({ length: 79 }, block)), undefined);
});

test('a distance that no plant has used yet is at least the spread', () => {
  const near = inBed('near', 1, grid({ columnGap: 1, rowGap: 1 }));
  assert.deepEqual(newPlace(gardenOf({}, near)), { x: 50, y: 20 });
  assert.deepEqual(newPlace(gardenOf({ width: 40 }, near)), { x: 20, y: 50 });
  const far = inBed('far', 1, grid({ columnGap: 45, rowGap: 40 }));
  assert.deepEqual(newPlace(gardenOf({}, far)), { x: 65, y: 20 });
  assert.deepEqual(newPlace(gardenOf({ width: 40 }, far)), { x: 20, y: 60 });

  const row = inBed('row', 2, grid({ columns: 2, columnGap: 10, rowGap: 1 }));
  assert.deepEqual(newPlace(gardenOf({ width: 35 }, row)), { x: 20, y: 50 });
});

test('a distance that the grid uses stays, though it is less than the spread', () => {
  const row = inBed('row', 2, grid({ columns: 2, columnGap: 10 }));
  assert.deepEqual(newPlace(gardenOf({}, row)), { x: 40, y: 20 });
  const column = inBed('column', 2, grid({ rows: 2, rowGap: 10 }));
  assert.deepEqual(newPlace(gardenOf({}, column)), { x: 20, y: 40 });
});

test('a new row reaches the south edge of the bed and not past it', () => {
  // 0.1 + 2 * 0.1 is a little more than 0.3.
  const tenths = inBed('tenths', 2, grid({ x: 0.1, y: 0.1, rows: 2, rowGap: 0.1 }), 0.1);
  assert.ok(newPlace(gardenOf({ length: 0.3 }, tenths)));
  assert.equal(newPlace(gardenOf({ length: 0.299999 }, tenths)), undefined);
});

test('a grid in a round bed gets no place outside the circle', () => {
  const round = { kind: 'round', width: 120, length: 120 } as const;
  const column = inBed('column', 2, grid({ y: 30, rows: 2, rowGap: 40 }));
  // At (20, 110), which a bed with corners has.
  assert.deepEqual(newPlace(gardenOf({ ...round, kind: 'raised' }, column)), { x: 20, y: 110 });
  assert.equal(newPlace(gardenOf(round, column)), undefined);
});

test('where two plantings are too near already, a new root may be so too, but not nearer', () => {
  // The new root would stand at (20, 80). Less than 15 cm is too near.
  const column = inBed('column', 2, grid({ rows: 2 }));
  const asNear = gardenOf({}, column, inBed('other', 2, grid({ x: 30, y: 50, rows: 2 })));
  assert.equal(checkGarden(asNear).remarks.length, 1);
  assert.deepEqual(newPlace(asNear), { x: 20, y: 80 });

  // 10 cm from the second plant of the column, and about 8 cm from the new one.
  const nearer = inBed('other', 2, grid({ x: 28, y: 44, rows: 2, rowGap: 34 }));
  assert.equal(checkGarden(gardenOf({}, column, nearer)).remarks.length, 1);
  assert.equal(newPlace(gardenOf({}, column, nearer)), undefined);
});

test('a new root stands as near to another planting as the rules allow, and no nearer', () => {
  const column = inBed('column', 2, grid({ rows: 2 }));
  const at = (x: number) => gardenOf({}, column, inBed('other', 1, grid({ x, y: 80 })));
  assert.deepEqual(newPlace(at(35)), { x: 20, y: 80 });
  assert.equal(newPlace(at(34.999999)), undefined);
});

test('a ring takes roots while two neighbours stand at least the spread apart', () => {
  const thyme = planting('thyme');
  assert.equal(thyme.count, 6);
  for (const [before, roots] of [
    [6, 5],
    [6, 7],
    [7, 8],
    [8, 9],
  ] as const) {
    const { count, layout } = rootsOf({ ...thyme, count: before }, roots) ?? {};
    assert.deepEqual([count, layout], [roots, thyme.layout]);
  }
  assert.equal(rootsOf({ ...thyme, count: 9 }, 10), null);
});

test('neighbours on a ring exactly the spread apart have room, and any nearer have none', () => {
  // Six on a ring stand as far apart as its radius, and two as its diameter.
  for (const [count, radius] of [
    [5, 30],
    [1, 15],
  ] as const) {
    const ring = (spread: number) =>
      gardenOf({}, inBed('ring', count, { kind: 'ring', radius }, spread));
    assert.equal(placesWith(ring(30), count + 1)?.length, count + 1);
    assert.equal(placesWith(ring(30.000001), count + 1), null);
  }
});

test('a single plant in the middle of its bed gets no second one', () => {
  assert.equal(rootsOf(planting('middle-tomato'), 2), null);
  const alone = inBed('alone', 1, { kind: 'ring', radius: 0 }, 0.000001);
  assert.equal(newPlace(gardenOf({}, alone)), undefined);
});

test('a ring gets no root that would stand outside the bed', () => {
  // Two stand to the north and the south of the middle, but three reach 39 cm to its east and west.
  const ring = inBed('ring', 2, { kind: 'ring', radius: 45 });
  assert.equal(placesWith(gardenOf({}, ring), 3)?.length, 3);
  assert.equal(placesWith(gardenOf({ width: 60 }, ring), 3), null);
});

test('several roots more at once get only the places that the grid has free', () => {
  const block = (count: number) =>
    gardenOf({}, inBed('block', count, grid({ columns: 2, rows: 2 })));
  assert.equal(placesWith(block(2), 4)?.length, 4);
  // One more root than the free places, though the bed has room for a new row.
  assert.equal(placesWith(block(3), 5), null);
  assert.equal(placesWith(block(4), 6), null);
  assert.equal(placesWith(block(4), 5)?.length, 5);
});

test('several roots more at once have no room on a ring, where one more has', () => {
  const thyme = planting('thyme');
  assert.equal(rootsOf(thyme, 7)?.count, 7);
  assert.equal(rootsOf(thyme, 8), null);
  assert.equal(rootsOf(thyme, 9), null);
});
