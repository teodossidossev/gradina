import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Garden, Planting } from './garden.ts';
import { withRoots } from './roots.ts';

const SAMPLE = JSON.parse(
  readFileSync(new URL('../samples/garden.json', import.meta.url), 'utf8'),
) as Garden;

const planting = (id: string, change: Partial<Planting> = {}): Planting => {
  const found = SAMPLE.plantings.find((one) => one.id === id);
  assert.ok(found, id);
  return { ...found, ...change };
};

test('the harvest and the seedlings follow the roots', () => {
  const tomatoes = planting('early-tomatoes');
  assert.deepEqual(withRoots(tomatoes, 9, false), {
    count: 9,
    yieldKg: 27,
    seedlings: { sow: '2027-02-10', count: 13 },
  });
  const fewer = planting('early-tomatoes', { count: 7 });
  assert.equal(withRoots(fewer, 10, false)?.seedlings?.count, 17);
});

test('the seedlings stay as many as they are once they are sown', () => {
  const tomatoes = planting('early-tomatoes');
  const fewer = withRoots(tomatoes, 9, true);
  assert.deepEqual([fewer?.yieldKg, fewer?.seedlings?.count], [27, 14]);
  const more = withRoots({ ...tomatoes, count: 9 }, 10, true);
  assert.equal(more?.seedlings?.count, 14);
});

test('at least one seedling is left', () => {
  const seedlings = { sow: '2027-02-10', count: 3 };
  const few = planting('early-tomatoes', { seedlings });
  assert.equal(withRoots(few, 8, false)?.seedlings?.count, 1);
  assert.equal(withRoots(few, 7, false)?.seedlings?.count, 1);
  assert.equal(withRoots(few, 1, false)?.seedlings?.count, 1);
});

test('a planting without seedlings gets none, and its harvest is not rounded', () => {
  assert.deepEqual(withRoots(planting('onions'), 81, false), {
    count: 81,
    yieldKg: 9.1125,
    seedlings: null,
  });
});

test('a harvest that is not known stays so', () => {
  const unknown = planting('early-tomatoes', { yieldKg: null });
  assert.equal(withRoots(unknown, 9, false)?.yieldKg, null);
});

test('a grid takes roots up to its last place', () => {
  const onions = planting('onions');
  assert.equal(withRoots(onions, 84, false)?.count, 84);
  assert.equal(withRoots(onions, 85, false), null);
});

test('a ring has no place for one more root, but can have fewer', () => {
  const thyme = planting('thyme');
  assert.equal(withRoots(thyme, 7, false), null);
  assert.equal(withRoots(thyme, 5, false)?.count, 5);
});
