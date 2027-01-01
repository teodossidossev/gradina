import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { cropsOfYear, surplusOf, weeksOf, yearsCounted, type CropOfYear } from './crops.ts';
import type { Garden, JournalEntry, Planting } from './garden.ts';

const SAMPLE = JSON.parse(
  readFileSync(new URL('../samples/garden.json', import.meta.url), 'utf8'),
) as Garden;

const [LETTUCE] = SAMPLE.plantings;

const cropIn = (garden: Garden, id: string, year: string): CropOfYear => {
  const found = cropsOfYear(garden, year).find(({ crop }) => crop.id === id);
  assert.ok(found, id);
  return found;
};

// The sample with these as its only plantings, all of the lettuce, and each with only what counts. Its
// journal is empty, because what is picked counts too.
type Counted = Pick<Planting, 'from' | 'harvest'> & Partial<Planting>;
const gardenOf = (...plantings: Counted[]): Garden => ({
  ...SAMPLE,
  journal: [],
  plantings: plantings.map((planting, index) => ({
    ...LETTUCE!,
    id: `planting-${index}`,
    seedlings: null,
    to: null,
    ...planting,
  })),
});
const lettuceOf = (year: string, ...plantings: Counted[]): CropOfYear =>
  cropIn(gardenOf(...plantings), 'lettuce', year);

const picked = (from: string, to: string): Counted => ({
  from: '2027-01-01',
  harvest: { from, to },
});

// The sample with these as its only entries, of the tomato when they name no other crop.
type Entered = Pick<JournalEntry, 'day' | 'kg'> & Partial<JournalEntry>;
const withJournal = (...entries: Entered[]): Garden => ({
  ...SAMPLE,
  journal: entries.map((entry, index) => ({
    id: `entry-${index}`,
    text: 'Набрах домати.',
    bed: null,
    crop: 'tomato',
    variety: null,
    treatment: '',
    ...entry,
  })),
});
const assertPicked = (garden: Garden, id: string, year: string, kg: number): void => {
  const { pickedKg } = cropIn(garden, id, year);
  // Decimals are not added exactly.
  assert.ok(Math.abs(pickedKg - kg) < 0.000001, `${pickedKg} kg of ${id} in ${year}, not ${kg}`);
};

const sums = ({ roots, harvest, pickingDays }: CropOfYear): unknown[] => [
  roots,
  harvest?.kg,
  pickingDays,
];

test('the sample gives each crop its roots, its harvest and its days of picking', () => {
  const tomato = cropIn(SAMPLE, 'tomato', '2027');
  assert.deepEqual(sums(tomato), [17, 56, 123]);
  assert.equal(tomato.harvest?.isWhole, true);
  assert.deepEqual(
    tomato.plantings.map(({ id }) => id),
    ['early-tomatoes', 'late-tomatoes', 'middle-tomato'],
  );
  assert.deepEqual(sums(cropIn(SAMPLE, 'lettuce', '2027')).slice(0, 2), [111, 22.5]);
  assert.deepEqual(sums(cropIn(SAMPLE, 'cucumber', '2027')).slice(0, 2), [5, 25]);
  // The weeks between its two harvests do not count.
  assert.deepEqual(sums(cropIn(SAMPLE, 'carrot', '2027')), [400, 23, 53]);
});

test('every crop is there in every year, also without a planting', () => {
  for (const year of ['2027', '2028']) {
    assert.deepEqual(
      cropsOfYear(SAMPLE, year).map(({ crop }) => crop),
      SAMPLE.crops,
    );
  }
  const tomato = cropIn(SAMPLE, 'tomato', '2028');
  assert.deepEqual(tomato.plantings, []);
  assert.deepEqual(tomato.harvest, null);
  assert.deepEqual(sums(tomato), [0, undefined, 0]);
});

test('a planting that stays counts only in the year in which its picking begins first', () => {
  assert.equal(cropIn(SAMPLE, 'thyme', '2027').roots, 6);
  assert.equal(cropIn(SAMPLE, 'thyme', '2028').roots, 0);

  const autumn: Counted = {
    from: '2027-10-05',
    harvest: { from: '2028-06-01', to: '2028-06-30' },
  };
  assert.equal(lettuceOf('2027', autumn).roots, 0);
  assert.deepEqual(sums(lettuceOf('2028', autumn)), [32, 8, 30]);
  assert.equal(lettuceOf('2029', autumn).roots, 0);
  assert.deepEqual(yearsCounted(gardenOf(autumn)), ['2028']);
});

test('a harvest over the end of a year counts whole in the year in which it begins', () => {
  const winter = picked('2027-12-31', '2028-01-02');
  assert.deepEqual(sums(lettuceOf('2027', winter)), [32, 8, 3]);
  assert.equal(lettuceOf('2028', winter).roots, 0);
  assert.deepEqual(yearsCounted(gardenOf(winter)), ['2027']);
});

test('without a harvest the first day in the bed decides the year, not the seedlings', () => {
  const spring: Counted = {
    seedlings: { sow: '2027-12-15', count: 40 },
    from: '2028-01-10',
    harvest: null,
  };
  assert.equal(lettuceOf('2027', spring).roots, 0);
  assert.equal(lettuceOf('2028', spring).roots, 32);
});

test('a planting of which nothing is picked has its roots, and its harvest as far as it is known', () => {
  const thyme: Counted = { from: '2027-04-15', harvest: null, count: 6, yieldKg: null };
  const unknown = lettuceOf('2027', thyme);
  assert.deepEqual(sums(unknown), [6, undefined, 0]);
  assert.equal(unknown.harvest, null);

  const known = lettuceOf('2027', { ...thyme, yieldKg: 3 });
  assert.deepEqual(sums(known), [6, 3, 0]);
  assert.equal(known.harvest?.isWhole, true);
});

test('a harvest that is not known for some of the plantings is not whole, and not zero for all', () => {
  const one = picked('2027-05-01', '2027-05-10');
  const some = lettuceOf('2027', one, { ...one, yieldKg: null });
  assert.deepEqual(some.harvest, { kg: 8, isWhole: false });
  assert.equal(some.roots, 64);
  const none = lettuceOf('2027', { ...one, yieldKg: null }, { ...one, yieldKg: null });
  assert.equal(none.harvest, null);
  assert.equal(none.pickingDays, 10);
});

test('a day of picking counts once, however many plantings are picked on it', () => {
  const daysOf = (...harvests: [from: string, to: string][]): number =>
    lettuceOf('2027', ...harvests.map(([from, to]) => picked(from, to))).pickingDays;
  assert.equal(daysOf(['2027-05-01', '2027-05-01']), 1);
  assert.equal(daysOf(['2027-05-01', '2027-05-10'], ['2027-05-01', '2027-05-10']), 10);
  // One inside another, also when it begins on the same day or ends on it.
  assert.equal(daysOf(['2027-05-01', '2027-05-10'], ['2027-05-03', '2027-05-04']), 10);
  assert.equal(daysOf(['2027-05-01', '2027-05-04'], ['2027-05-01', '2027-05-10']), 10);
  // They share one day, follow each other, and have a day between them.
  assert.equal(daysOf(['2027-05-05', '2027-05-10'], ['2027-05-01', '2027-05-05']), 10);
  assert.equal(daysOf(['2027-05-01', '2027-05-05'], ['2027-05-06', '2027-05-10']), 10);
  assert.equal(daysOf(['2027-05-01', '2027-05-04'], ['2027-05-06', '2027-05-10']), 9);
  // The last one is shorter than the first, which reaches over both.
  assert.equal(
    daysOf(
      ['2027-05-01', '2027-05-20'],
      ['2027-05-03', '2027-05-05'],
      ['2027-05-18', '2027-05-25'],
    ),
    25,
  );
});

test('the plantings of a crop stand by their first day in the bed', () => {
  const later: Counted = { from: '2027-05-01', harvest: null };
  const earlier: Counted = {
    from: '2027-04-01',
    harvest: { from: '2027-08-01', to: '2027-08-02' },
  };
  assert.deepEqual(
    lettuceOf('2027', later, earlier).plantings.map(({ from }) => from),
    ['2027-04-01', '2027-05-01'],
  );
});

test('the wish of a crop is null when its field says so and when it is not there', () => {
  const [tomato, pepper] = SAMPLE.crops;
  const garden = { ...SAMPLE, crops: [tomato!, pepper!, { ...tomato!, id: 'said', wishKg: null }] };
  assert.deepEqual(
    cropsOfYear(garden, '2027').map(({ wishKg }) => wishKg),
    [60, null, null],
  );
});

test('what is picked of a crop counts in the year of its day, with a variety or without', () => {
  const garden = withJournal(
    { day: '2027-07-01', kg: 2.3, variety: 'tomato-dawn' },
    { day: '2027-08-01', kg: 1.05 },
    { day: '2028-01-10', kg: 4 },
  );
  assertPicked(garden, 'tomato', '2027', 3.35);
  assertPicked(garden, 'tomato', '2028', 4);
  assertPicked(garden, 'tomato', '2026', 0);
  assertPicked(garden, 'pepper', '2027', 0);
  assertPicked(SAMPLE, 'pepper', '2027', 1.2);
});

test('the last day of a year and the first of the next one each count in their own', () => {
  const garden = withJournal({ day: '2027-12-31', kg: 1 }, { day: '2028-01-01', kg: 2 });
  assertPicked(garden, 'tomato', '2027', 1);
  assertPicked(garden, 'tomato', '2028', 2);
});

test('an entry without kilograms adds nothing, and no year', () => {
  const garden = withJournal({ day: '2029-07-01', kg: null });
  assertPicked(garden, 'tomato', '2029', 0);
  assert.deepEqual(yearsCounted(garden), ['2027']);
});

test('an entry without a crop adds nothing, and no year', () => {
  const garden = withJournal({ day: '2029-07-01', kg: 5, crop: null });
  assert.deepEqual(
    cropsOfYear(garden, '2029').map(({ pickedKg }) => pickedKg),
    SAMPLE.crops.map(() => 0),
  );
  assert.deepEqual(yearsCounted(garden), ['2027']);
});

test('a year in which something is only picked is one of the years, once and in its place', () => {
  assert.deepEqual(yearsCounted(withJournal({ day: '2028-01-10', kg: 4 })), ['2027', '2028']);
  assert.deepEqual(
    yearsCounted(
      withJournal(
        { day: '2028-01-10', kg: 4 },
        { day: '2026-09-01', kg: 1 },
        { day: '2028-02-10', kg: 1, crop: 'onion' },
        { day: '2027-07-01', kg: 1 },
      ),
    ),
    ['2026', '2027', '2028'],
  );
});

test('the years are those in which something counts, each one once', () => {
  assert.deepEqual(yearsCounted(SAMPLE), ['2027']);
  assert.deepEqual(yearsCounted(gardenOf()), []);
  assert.deepEqual(
    yearsCounted(
      gardenOf(
        { from: '2030-04-01', harvest: null },
        picked('2028-05-01', '2028-06-01'),
        picked('2028-07-01', '2028-08-01'),
      ),
    ),
    ['2028', '2030'],
  );
});

test('a harvest is enough when it differs from the wish by at most a tenth of it', () => {
  const enough: [harvest: number, wish: number][] = [
    [56, 60],
    // Exactly a tenth, below and above, also of the least and the most that may be wanted.
    [54, 60],
    [66, 60],
    [0.27, 0.3],
    [0.33, 0.3],
    [0.009, 0.01],
    [0.011, 0.01],
    [9_000, 10_000],
    [11_000, 10_000],
  ];
  for (const [harvest, wish] of enough) {
    assert.equal(surplusOf(harvest, wish), 0, `${harvest} of ${wish}`);
  }
});

test('a harvest that differs by a gram more than a tenth is too little or too much by all of it', () => {
  const others: [harvest: number, wish: number, surplus: number][] = [
    [22.5, 30, -7.5],
    [25, 12, 13],
    [53.999, 60, -6.001],
    [66.001, 60, 6.001],
    [0.269, 0.3, -0.031],
    [0.331, 0.3, 0.031],
    [0.008, 0.01, -0.002],
    [0.012, 0.01, 0.002],
    [8_999.999, 10_000, -1_000.001],
    [11_000.001, 10_000, 1_000.001],
  ];
  for (const [harvest, wish, surplus] of others) {
    // Decimals are not subtracted exactly.
    const error = Math.abs(surplusOf(harvest, wish) - surplus);
    assert.ok(error < 0.000001, `${harvest} of ${wish}`);
  }
});

test('a crop that is picked for a few days only is picked for a whole week', () => {
  assert.equal(weeksOf(1), 1);
  assert.equal(weeksOf(7), 1);
  assert.ok(weeksOf(8) > 1);
  assert.equal(weeksOf(14), 2);
});
