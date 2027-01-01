import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gardenSchema, type Chore, type Garden, type JournalEntry } from './garden.ts';
import { checkGarden, type Finding, type Findings } from './rules.ts';

const SAMPLE = readFileSync(new URL('../samples/garden.json', import.meta.url), 'utf8');

function findingsAfter(change: (garden: Garden) => void): Findings {
  const garden = gardenSchema.parse(JSON.parse(SAMPLE));
  change(garden);
  return checkGarden(garden);
}

function thing<T extends { id: string }>(list: T[], id: string): T {
  const found = list.find((one) => one.id === id);
  assert.ok(found, id);
  return found;
}

function assertOneError(change: (garden: Garden) => void, expected: Finding): void {
  assert.deepEqual(findingsAfter(change), { errors: [expected], remarks: [] });
}

function assertOneRemark(change: (garden: Garden) => void, expected: Finding): void {
  assert.deepEqual(findingsAfter(change), { errors: [], remarks: [expected] });
}

const photoNames = (count: number): string[] =>
  Array.from({ length: count }, (_, index) => `${String(index).repeat(64)}.jpg`);

test('the sample has no errors and no remarks', () => {
  assert.deepEqual(
    findingsAfter(() => undefined),
    { errors: [], remarks: [] },
  );
});

test('a garden with a value outside its limits is refused at that value', () => {
  const cases: [string, unknown][] = [
    ['name', ''],
    ['name', 'я'.repeat(81)],
    ['frost.until', '02-29'],
    ['structures.0.x', -10_001],
    ['beds.0.x', -1],
    ['beds.0.id', 'Bed'],
    ['beds.0.id', 'two--hyphens'],
    ['beds.0.id', 'a'.repeat(61)],
    ['beds.0.width', 0],
    ['beds.0.depth', 10_001],
    ['beds.0.note', 'я'.repeat(1001)],
    ['crops.0.colour', 'red'],
    ['crops.0.wishKg', 0],
    ['crops.0.wishKg', -1],
    ['crops.0.wishKg', 0.0099999],
    ['crops.0.wishKg', 10_000.0000001],
    ['crops.0.wishKg', 10_001],
    ['crops.0.wishKg', NaN],
    ['crops.0.wishKg', Infinity],
    ['crops.0.wishKg', '60'],
    ['crops.0.coverBelowC', -20.1],
    ['crops.0.coverBelowC', -20.0000001],
    ['crops.0.coverBelowC', 20.0000001],
    ['crops.0.coverBelowC', 20.1],
    ['crops.0.coverBelowC', NaN],
    ['crops.0.coverBelowC', Infinity],
    ['crops.0.coverBelowC', -Infinity],
    ['crops.0.coverBelowC', '5'],
    ['varieties.0.link', 'http://example.com'],
    ['plantings.0.count', 1.5],
    ['plantings.0.to', '2027-02-29'],
    ['plantings.0.layout.kind', 'line'],
    ['plantings.0.colour', '#d64532'],
    ['notes', null],
    ['notes.0.id', 'План'],
    ['notes.0.title', ''],
    ['notes.0.year', 1999],
    ['notes.0.year', 1999.9999999],
    ['notes.0.year', 2027.5],
    ['notes.0.year', 2200.0000001],
    ['notes.0.year', 2201],
    ['notes.0.year', NaN],
    ['notes.0.year', Infinity],
    ['notes.0.text', ''],
    ['notes.0.text', 'я'.repeat(200_001)],
    ['notes.0.link', null],
    ['chores', null],
    ['chores.0.id', 'side:shoots'],
    ['chores.0.title', ''],
    ['chores.0.title', 'я'.repeat(81)],
    ['chores.0.beds', null],
    ['chores.0.beds.0', 'Bed'],
    ['chores.0.from', '2027-02-29'],
    ['chores.0.to', null],
    ['chores.0.everyWeeks', 0],
    ['chores.0.everyWeeks', 0.9999999],
    ['chores.0.everyWeeks', 1.0000001],
    ['chores.0.everyWeeks', 26.0000001],
    ['chores.0.everyWeeks', 27],
    ['chores.0.everyWeeks', NaN],
    ['chores.0.everyWeeks', Infinity],
    ['chores.0.note', 'я'.repeat(1001)],
    ['chores.0.done', true],
    ['journal', null],
    ['journal.0.id', 'Мана'],
    ['journal.0.day', '2027-02-29'],
    ['journal.0.day', null],
    ['journal.0.text', ''],
    ['journal.0.text', 'я'.repeat(2001)],
    ['journal.0.bed', ''],
    ['journal.0.bed', undefined],
    ['journal.0.crop', undefined],
    ['journal.0.variety', undefined],
    ['journal.0.kg', 0],
    ['journal.0.kg', -0.0000001],
    ['journal.0.kg', 10_000.0000001],
    ['journal.0.kg', NaN],
    ['journal.0.kg', Infinity],
    ['journal.0.kg', undefined],
    ['journal.0.treatment', 'я'.repeat(2001)],
    ['journal.0.treatment', null],
    ['journal.0.photos', null],
    ['journal.0.photos', photoNames(7)],
    ['journal.0.kind', 'disease'],
  ];
  for (const [path, value] of cases) {
    const garden: unknown = JSON.parse(SAMPLE);
    const keys = path.split('.');
    const last = keys.pop() ?? '';
    const holder = keys.reduce<unknown>((part, key) => Reflect.get(Object(part), key), garden);
    Reflect.set(Object(holder), last, value);
    const issues = gardenSchema.safeParse(garden).error?.issues ?? [];
    const places = issues.map((issue) =>
      [...issue.path, ...(issue.code === 'unrecognized_keys' ? issue.keys : [])].join('.'),
    );
    assert.deepEqual(places, [path], `${path} = ${String(value).slice(0, 20)}`);
  }
});

test('a wish is as small and as large as its limits allow', () => {
  for (const wishKg of [0.01, 0.0100001, 9_999.9999999, 10_000]) {
    const { crops, ...rest } = JSON.parse(SAMPLE) as Garden;
    const garden = gardenSchema.parse({ ...rest, crops: crops.map((one) => ({ ...one, wishKg })) });
    assert.equal(garden.crops[0]?.wishKg, wishKg);
    assert.deepEqual(checkGarden(garden), { errors: [], remarks: [] });
  }
});

test('a crop without a wish may say so with null or leave the field out, and stays as it is', () => {
  const { crops, ...rest } = JSON.parse(SAMPLE) as Garden;
  const without = crops.map((crop) => {
    const copy = { ...crop };
    delete copy.wishKg;
    return copy;
  });
  for (const given of [without, without.map((crop) => ({ ...crop, wishKg: null }))]) {
    const garden = gardenSchema.parse({ ...rest, crops: given });
    assert.deepEqual(garden.crops, given);
    assert.deepEqual(checkGarden(garden), { errors: [], remarks: [] });
  }
});

test('a crop is covered below any number of degrees from -20 to 20', () => {
  for (const coverBelowC of [-20, -19.9999999, 0, 4.5, 19.9999999, 20]) {
    const { crops, ...rest } = JSON.parse(SAMPLE) as Garden;
    const given = crops.map((crop) => ({ ...crop, coverBelowC }));
    const garden = gardenSchema.parse({ ...rest, crops: given });
    assert.deepEqual(garden.crops, given);
    assert.deepEqual(checkGarden(garden), { errors: [], remarks: [] });
  }
});

test('a crop that the cold does not matter to says so with null or leaves the field out, and stays as it is', () => {
  const { crops, ...rest } = JSON.parse(SAMPLE) as Garden;
  const without = crops.map((crop) => {
    const copy = { ...crop };
    delete copy.coverBelowC;
    return copy;
  });
  for (const given of [without, without.map((crop) => ({ ...crop, coverBelowC: null }))]) {
    const garden = gardenSchema.parse({ ...rest, crops: given });
    assert.deepEqual(garden.crops, given);
    assert.deepEqual(checkGarden(garden), { errors: [], remarks: [] });
  }
});

test('a note is as long and as far away in time as its limits allow', () => {
  const note = { id: 'plan', title: 'План' };
  const notes = [
    { ...note, year: 2000, text: '#' },
    { ...note, id: 'last', year: 2200, text: 'я'.repeat(200_000) },
  ];
  const garden = gardenSchema.parse({ ...JSON.parse(SAMPLE), notes });
  assert.deepEqual(garden.notes, notes);
  assert.deepEqual(checkGarden(garden), { errors: [], remarks: [] });
});

test('a garden file from before the notes is a garden without notes', () => {
  const before = JSON.parse(SAMPLE) as Partial<Garden>;
  delete before.notes;
  const garden = gardenSchema.parse(before);
  assert.deepEqual(garden, { ...before, notes: [] });
  assert.deepEqual(checkGarden(garden), { errors: [], remarks: [] });
});

test('two notes with one id are an error', () => {
  assertOneError(
    ({ notes }) => {
      notes.push({ ...thing(notes, 'plan-2027'), title: 'Друг план', year: 2028 });
    },
    { at: 'notes/plan-2027', text: 'The list has 2 entries with this id.' },
  );
});

const chore: Chore = {
  id: 'net',
  title: 'Сложи мрежата',
  beds: [],
  from: '2027-04-01',
  to: '2027-04-01',
  everyWeeks: null,
  note: '',
};

test('a chore is done once, or every week up to every 26th one, and may last a single day', () => {
  const chores = [
    chore,
    { ...chore, id: 'often', beds: ['open-bed', 'crate-1'], everyWeeks: 1 },
    { ...chore, id: 'seldom', title: 'я'.repeat(80), everyWeeks: 26, note: 'я'.repeat(1000) },
  ];
  const garden = gardenSchema.parse({ ...JSON.parse(SAMPLE), chores });
  assert.deepEqual(garden.chores, chores);
  assert.deepEqual(checkGarden(garden), { errors: [], remarks: [] });
});

test('a garden file from before the chores is a garden without chores', () => {
  const before = JSON.parse(SAMPLE) as Partial<Garden>;
  delete before.chores;
  const garden = gardenSchema.parse(before);
  assert.deepEqual(garden, { ...before, chores: [] });
  assert.deepEqual(checkGarden(garden), { errors: [], remarks: [] });
});

test('two chores with one id are an error', () => {
  assertOneError(
    ({ chores }) => {
      chores.push(chore, { ...chore, title: 'Махни мрежата' });
    },
    { at: 'chores/net', text: 'The list has 2 entries with this id.' },
  );
});

test('a chore in a bed that does not exist is an error, once for each such bed', () => {
  const missing = (id: string): Finding => ({
    at: 'chores/net',
    text: `The bed "${id}" does not exist.`,
    missing: { list: 'beds', id },
  });
  assertOneError(({ chores }) => {
    chores.push({ ...chore, beds: ['crate-1', 'balcony'] });
  }, missing('balcony'));
  assert.deepEqual(
    findingsAfter(({ chores }) => {
      chores.push({ ...chore, beds: ['balcony', 'roof'] });
    }).errors,
    [missing('balcony'), missing('roof')],
  );
});

test('a bed that stands twice in one chore is an error', () => {
  assertOneError(
    ({ chores }) => {
      chores.push({ ...chore, beds: ['crate-1', 'crate-2', 'crate-1', 'crate-1'] });
    },
    { at: 'chores/net', text: 'The bed "crate-1" stands 3 times among its beds.' },
  );
});

test('a chore that ends before it begins is an error', () => {
  assertOneError(
    ({ chores }) => {
      chores.push({ ...chore, to: '2027-03-31' });
    },
    { at: 'chores/net', text: 'The last day, 2027-03-31, is before the first one, 2027-04-01.' },
  );
});

const entry: JournalEntry = {
  id: 'seen',
  day: '2027-06-20',
  text: 'Видях калинки.',
  bed: null,
  crop: null,
  variety: null,
  kg: null,
  treatment: '',
};

test('an entry of the journal needs only a day and words, and may say as much as its limits allow', () => {
  const journal = [
    entry,
    { ...entry, id: 'to-come', day: '9999-12-31', text: 'я' },
    { ...entry, id: 'least', kg: 0.0000001 },
    { ...entry, id: 'most', text: 'я'.repeat(2000), kg: 10_000, treatment: 'я'.repeat(2000) },
    { ...entry, id: 'in-bed', bed: 'crate-1' },
    { ...entry, id: 'of-crop', crop: 'tomato' },
    { ...entry, id: 'of-variety', crop: 'tomato', variety: 'tomato-ember' },
  ];
  const garden = gardenSchema.parse({ ...JSON.parse(SAMPLE), journal });
  assert.deepEqual(garden.journal, journal);
  assert.deepEqual(checkGarden(garden), { errors: [], remarks: [] });
});

test('an entry has up to six photos in their order, or stays without the field', () => {
  const six = photoNames(6).reverse();
  const journal = [
    entry,
    { ...entry, id: 'none', photos: [] },
    { ...entry, id: 'one', photos: [`${'0123456789abcdef'.repeat(4)}.jpg`] },
    { ...entry, id: 'most', photos: six },
  ];
  const garden = gardenSchema.parse({ ...JSON.parse(SAMPLE), journal });
  assert.deepEqual(garden.journal, journal);
  assert.deepEqual(checkGarden(garden), { errors: [], remarks: [] });
});

test('a photo of an entry has the name that the server gives, and no other', () => {
  const letters = 'a'.repeat(64);
  for (const photo of [
    '',
    `/${letters}.jpg`,
    `../${letters}.jpg`,
    `${'a'.repeat(32)}/${'a'.repeat(31)}.jpg`,
    `${'a'.repeat(63)}.jpg`,
    `${'a'.repeat(65)}.jpg`,
    `${'A'.repeat(64)}.jpg`,
    `${'g'.repeat(64)}.jpg`,
    letters,
    `${letters}.png`,
    `${letters}-jpg`,
    `${letters}.jpg\n`,
    null,
  ]) {
    const journal = [{ ...entry, photos: [photo] }];
    const { error } = gardenSchema.safeParse({ ...JSON.parse(SAMPLE), journal });
    const places = error?.issues.map(({ path }) => path.join('.'));
    assert.deepEqual(places, ['journal.0.photos.0'], String(photo));
  }
});

test('a garden file from before the journal is a garden with an empty journal', () => {
  const before = JSON.parse(SAMPLE) as Partial<Garden>;
  delete before.journal;
  const garden = gardenSchema.parse(before);
  assert.deepEqual(garden, { ...before, journal: [] });
  assert.deepEqual(checkGarden(garden), { errors: [], remarks: [] });
});

test('two entries of the journal with one id are an error', () => {
  assertOneError(
    ({ journal }) => {
      journal.push(entry, { ...entry, day: '2028-06-20' });
    },
    { at: 'journal/seen', text: 'The list has 2 entries with this id.' },
  );
});

test('an entry that names an unknown bed, crop or variety is one error', () => {
  const cases: [Partial<JournalEntry>, what: string, missing: Finding['missing']][] = [
    [{ bed: 'balcony' }, 'bed', { list: 'beds', id: 'balcony' }],
    [{ crop: 'mint' }, 'crop', { list: 'crops', id: 'mint' }],
    [{ variety: 'mint' }, 'variety', { list: 'varieties', id: 'mint' }],
    [{ crop: 'tomato', variety: 'mint' }, 'variety', { list: 'varieties', id: 'mint' }],
    // The variety is known, but which crop was meant is not.
    [{ crop: 'mint', variety: 'tomato-dawn' }, 'crop', { list: 'crops', id: 'mint' }],
  ];
  for (const [fields, what, missing] of cases) {
    assertOneError(
      ({ journal }) => {
        journal.push({ ...entry, ...fields });
      },
      { at: 'journal/seen', text: `The ${what} "${missing?.id}" does not exist.`, missing },
    );
  }
});

test('an entry that names a variety with another crop, or with none, is an error', () => {
  for (const crop of ['pepper', null]) {
    assertOneError(
      ({ journal }) => {
        journal.push({ ...entry, crop, variety: 'tomato-dawn' });
      },
      {
        at: 'journal/seen',
        text: 'The entry has to name the crop "tomato" of its variety.',
      },
    );
  }
});

test('a structure may begin west and north of the garden', () => {
  const garden = JSON.parse(SAMPLE) as Garden;
  Object.assign(thing(garden.structures, 'tree'), { x: -10_000, y: -120 });
  assert.deepEqual(checkGarden(gardenSchema.parse(garden)), { errors: [], remarks: [] });
});

test('an id that several things of one list share is one error', () => {
  assertOneError(
    ({ crops }) => {
      const tomato = thing(crops, 'tomato');
      crops.push({ ...tomato }, { ...tomato });
    },
    { at: 'crops/tomato', text: 'The list has 3 entries with this id.' },
  );
});

test('two things of different lists may have the same id', () => {
  assert.deepEqual(
    findingsAfter(({ structures }) => {
      thing(structures, 'path').id = 'thyme';
    }).errors,
    [],
  );
});

test('an id of something that does not exist is an error', () => {
  assertOneError(
    ({ beds }) => {
      thing(beds, 'open-bed').structure = 'tent';
    },
    {
      at: 'beds/open-bed',
      text: 'The structure "tent" does not exist.',
      missing: { list: 'structures', id: 'tent' },
    },
  );
  assertOneError(
    ({ varieties }) => {
      thing(varieties, 'thyme-stone').crop = 'mint';
    },
    {
      at: 'varieties/thyme-stone',
      text: 'The crop "mint" does not exist.',
      missing: { list: 'crops', id: 'mint' },
    },
  );
  assertOneError(
    ({ plantings }) => {
      thing(plantings, 'thyme').bed = 'balcony';
    },
    {
      at: 'plantings/thyme',
      text: 'The bed "balcony" does not exist.',
      missing: { list: 'beds', id: 'balcony' },
    },
  );
  assertOneError(
    ({ plantings }) => {
      thing(plantings, 'thyme').variety = 'mint';
    },
    {
      at: 'plantings/thyme',
      text: 'The variety "mint" does not exist.',
      missing: { list: 'varieties', id: 'mint' },
    },
  );
});

test('a bed may touch the edge of the area but not cross it', () => {
  assertOneError(
    ({ beds }) => {
      thing(beds, 'crate-2').x = 850;
    },
    {
      at: 'beds/crate-2',
      text: 'The bed reaches 910 cm to the east and 480 cm to the south, but the area ends at 900 and 700 cm.',
    },
  );
  assert.deepEqual(
    findingsAfter(({ beds }) => {
      thing(beds, 'crate-2').x = 840;
      thing(beds, 'crate-1').y = 660;
    }).errors,
    [],
  );
});

test('a round bed with two different sides is an error', () => {
  assertOneError(
    ({ beds }) => {
      thing(beds, 'round-east').length = 130;
    },
    {
      at: 'beds/round-east',
      text: 'A round bed has equal sides, but these are 120 and 130 cm.',
    },
  );
});

test('plants on the circle of a round bed with two very different sides add no error of their own', () => {
  assertOneError(
    (garden) => {
      garden.area = { width: 3000, length: 700 };
      Object.assign(thing(garden.beds, 'round-east'), { width: 1995, length: 57 });
      Object.assign(thing(garden.plantings, 'climbing-beans'), {
        count: 7,
        layout: { kind: 'ring', radius: 28.5 },
      });
    },
    {
      at: 'beds/round-east',
      text: 'A round bed has equal sides, but these are 1995 and 57 cm.',
    },
  );
});

test('a plant may stand on the edge of its bed but not outside', () => {
  assertOneError(
    ({ plantings }) => {
      thing(plantings, 'peppers').layout = {
        kind: 'grid',
        x: 45,
        y: 280,
        columns: 3,
        rows: 4,
        columnGap: 40,
        rowGap: 45,
      };
    },
    {
      at: 'plantings/peppers',
      text: '4 of 12 plants stand outside the bed of 120 x 460 cm, the first one at (125, 280).',
    },
  );
  assert.deepEqual(
    findingsAfter(({ plantings }) => {
      thing(plantings, 'peppers').layout = {
        kind: 'grid',
        x: 40,
        y: 325,
        columns: 3,
        rows: 4,
        columnGap: 40,
        rowGap: 45,
      };
    }).errors,
    [],
  );
});

test('a round bed ends at its circle, not at the square around it', () => {
  const corner = { kind: 'grid', x: 10, y: 10, columns: 1, rows: 1, columnGap: 1, rowGap: 1 };
  assertOneError(
    ({ plantings }) => {
      Object.assign(thing(plantings, 'middle-tomato'), { layout: corner });
    },
    {
      at: 'plantings/middle-tomato',
      text: '1 of 1 plants stand outside the round bed of 120 cm, the first one at (10, 10), 70.71 cm from the middle instead of at most 60 cm.',
    },
  );
  assert.deepEqual(
    findingsAfter(({ plantings }) => {
      thing(plantings, 'climbing-beans').layout = { kind: 'ring', radius: 60 };
    }).errors,
    [],
  );
});

test('more plants than the grid has places are an error', () => {
  assertOneError(
    ({ plantings }) => {
      thing(plantings, 'onions').count = 85;
    },
    {
      at: 'plantings/onions',
      text: 'The grid of 12 x 7 has 84 places, but the planting has 85 plants.',
    },
  );
});

test('a plant without a place in its grid is not near to anything', () => {
  assertOneError(
    ({ plantings }) => {
      // A sixth row would stand 15 cm from the late tomatoes.
      thing(plantings, 'early-tomatoes').count = 12;
    },
    {
      at: 'plantings/early-tomatoes',
      text: 'The grid of 2 x 5 has 10 places, but the planting has 12 plants.',
    },
  );
});

test('several plants in the middle of a ring without a radius are an error', () => {
  assertOneError(
    ({ plantings }) => {
      thing(plantings, 'middle-tomato').count = 3;
    },
    {
      at: 'plantings/middle-tomato',
      text: '3 plants share the middle of the bed, because the radius of their ring is 0.',
    },
  );
});

test('the frost of spring has to end before the frost of autumn begins', () => {
  assertOneError(
    (garden) => {
      garden.frost = { until: '10-25', from: '10-25' };
    },
    {
      at: 'garden/frost',
      text: 'The frost lasts until 10-25, which is not before its return on 10-25.',
    },
  );
});

test('days that are out of order are errors', () => {
  const at = 'plantings/early-tomatoes';
  const cases: [Partial<Garden['plantings'][number]>, string][] = [
    [
      { seedlings: { sow: '2027-04-08', count: 14 } },
      'The seedlings are sown on 2027-04-08, which is not before the first day in the bed, 2027-04-08.',
    ],
    [
      { harvest: { from: '2027-04-07', to: '2027-09-15' } },
      'The harvest begins on 2027-04-07, before the first day in the bed, 2027-04-08.',
    ],
    [
      { harvest: { from: '2027-06-20', to: '2027-06-19' } },
      'The harvest ends on 2027-06-19, before it begins on 2027-06-20.',
    ],
    [
      { harvest: { from: '2027-06-20', to: '2027-10-01' } },
      'The harvest ends on 2027-10-01, after the last day in the bed, 2027-09-30.',
    ],
    [
      { harvest: null, to: '2027-04-07' },
      'The last day in the bed, 2027-04-07, is before the first one, 2027-04-08.',
    ],
    [
      { start: 'sown' },
      'It is sown in the bed on 2027-04-08, but has seedlings from 2027-02-10 too.',
    ],
  ];
  for (const [change, text] of cases) {
    assertOneError(
      ({ plantings }) => {
        Object.assign(thing(plantings, 'early-tomatoes'), change);
      },
      { at, text },
    );
  }
});

test('a planting may be in the bed and be harvested on one single day', () => {
  const day = '2027-04-08';
  assert.deepEqual(
    findingsAfter(({ plantings }) => {
      Object.assign(thing(plantings, 'early-tomatoes'), {
        to: day,
        harvest: { from: day, to: day },
      });
    }).errors,
    [],
  );
});

test('plants of two plantings that nearly touch on shared days are a remark', () => {
  assertOneRemark(
    ({ plantings }) => {
      thing(plantings, 'late-tomatoes').layout = {
        kind: 'grid',
        x: 30,
        y: 250,
        columns: 2,
        rows: 3,
        columnGap: 60,
        rowGap: 60,
      };
    },
    {
      at: 'plantings/late-tomatoes',
      text: 'Its plants stand as near as 20 cm to those of early-tomatoes, less than 27.5 cm, from 2027-05-10 to 2027-09-30.',
    },
  );
});

test('the shared days have no end when both plantings stay', () => {
  assertOneRemark(
    ({ plantings }) => {
      plantings.push({ ...thing(plantings, 'thyme'), id: 'more-thyme', from: '2027-05-01' });
    },
    {
      at: 'plantings/more-thyme',
      text: 'Its plants stand as near as 0 cm to those of thyme, less than 15 cm, from 2027-05-01 on.',
    },
  );
});

test('the last day of one planting may be the only day it shares with the next', () => {
  assertOneRemark(
    ({ plantings }) => {
      thing(plantings, 'spring-lettuce').to = '2027-04-08';
    },
    {
      at: 'plantings/early-tomatoes',
      text: 'Its plants stand as near as 7.5 cm to those of spring-lettuce, less than 18.75 cm, from 2027-04-08 to 2027-04-08.',
    },
  );
});

test('plants exactly a quarter of both spreads apart are not a remark', () => {
  assert.deepEqual(
    findingsAfter(({ plantings }) => {
      // 45 cm from the ring to the middle.
      thing(plantings, 'middle-tomato').spread = 150;
    }).remarks,
    [],
  );
});

test('a miss by a tiny part of a centimetre is found and can be read in its text', () => {
  assertOneError(
    ({ beds }) => {
      thing(beds, 'crate-2').x = 840.0000005;
    },
    {
      at: 'beds/crate-2',
      text: 'The bed reaches 900.0000005 cm to the east and 480 cm to the south, but the area ends at 900 and 700 cm.',
    },
  );
  assertOneError(
    ({ plantings }) => {
      Object.assign(thing(plantings, 'peppers').layout, { x: 40.0000005 });
    },
    {
      at: 'plantings/peppers',
      text: '4 of 12 plants stand outside the bed of 120 x 460 cm, the first one at (120.0000005, 280).',
    },
  );
  assertOneError(
    ({ plantings }) => {
      thing(plantings, 'climbing-beans').layout = { kind: 'ring', radius: 60.0000005 };
    },
    {
      at: 'plantings/climbing-beans',
      text: '8 of 8 plants stand outside the round bed of 120 cm, the first one at (60, -0.0000005), 60.0000005 cm from the middle instead of at most 60 cm.',
    },
  );
  assertOneRemark(
    ({ plantings }) => {
      Object.assign(thing(plantings, 'late-tomatoes').layout, { y: 257.4999995 });
    },
    {
      at: 'plantings/late-tomatoes',
      text: 'Its plants stand as near as 27.4999995 cm to those of early-tomatoes, less than 27.5 cm, from 2027-05-10 to 2027-09-30.',
    },
  );
  assertOneRemark(
    ({ beds }) => {
      thing(beds, 'greenhouse-east').x = 260.0000005;
    },
    {
      at: 'beds/greenhouse-east',
      text: 'The bed (x 260.0000005 to 380.0000005, y 100 to 560) is not wholly inside its structure greenhouse (x 40 to 380, y 80 to 580).',
    },
  );
});

test('a distance that two decimals would round to its limit is written with more of them', () => {
  assertOneRemark(
    ({ plantings }) => {
      Object.assign(thing(plantings, 'late-tomatoes').layout, { y: 257.499 });
    },
    {
      at: 'plantings/late-tomatoes',
      text: 'Its plants stand as near as 27.499 cm to those of early-tomatoes, less than 27.5 cm, from 2027-05-10 to 2027-09-30.',
    },
  );
});

test('decimals that meet a limit exactly are no finding, though their sums miss it as numbers', () => {
  const cases: [string, (garden: Garden) => void][] = [
    [
      '840.1 + 60.2 = 900.3',
      ({ area, beds }) => {
        area.width = 900.3;
        Object.assign(thing(beds, 'crate-2'), { x: 840.1, width: 60.2 });
      },
    ],
    [
      '100.2 + 470.1 = 80.1 + 490.2',
      ({ structures, beds }) => {
        Object.assign(thing(structures, 'greenhouse'), { y: 80.1, length: 490.2 });
        Object.assign(thing(beds, 'greenhouse-east'), { y: 100.2, length: 470.1 });
      },
    ],
    [
      '31.7 + 2 x 41.7 = 115.1',
      ({ beds, plantings }) => {
        thing(beds, 'greenhouse-east').width = 115.1;
        Object.assign(thing(plantings, 'peppers').layout, { x: 31.7, columnGap: 41.7 });
      },
    ],
    [
      'a ring of 40 in a round bed of 80',
      ({ beds, plantings }) => {
        Object.assign(thing(beds, 'round-east'), { width: 80, length: 80 });
        thing(plantings, 'climbing-beans').layout = { kind: 'ring', radius: 40 };
      },
    ],
    [
      '255.1 - 230 = (50 + 50.4) / 4',
      ({ plantings }) => {
        const late = thing(plantings, 'late-tomatoes');
        late.spread = 50.4;
        Object.assign(late.layout, { y: 255.1 });
      },
    ],
  ];
  for (const [name, change] of cases) {
    assert.deepEqual(findingsAfter(change), { errors: [], remarks: [] }, name);
  }
});

test('the same family in the same bed within two years is a remark', () => {
  const inYear = (year: number) => (garden: Garden) => {
    garden.plantings.unshift({
      ...thing(garden.plantings, 'climbing-beans'),
      id: 'old-beans',
      from: `${year}-05-05`,
      to: `${year}-08-25`,
      harvest: null,
    });
  };
  for (const year of [2025, 2026]) {
    assertOneRemark(inYear(year), {
      at: 'plantings/climbing-beans',
      text: `The family "Бобови" of 2027 grew in this bed in the 2 years before too: old-beans in ${year}.`,
    });
  }
  assert.deepEqual(findingsAfter(inYear(2024)).remarks, []);
});

test('a planting that stays does not count for the change of families, neither before nor after', () => {
  const thymeOf2026 = (to: string | null) => (garden: Garden) => {
    const thyme = thing(garden.plantings, 'thyme');
    garden.plantings.push({
      ...thyme,
      id: 'old-thyme',
      count: 1,
      layout: { kind: 'ring', radius: 22.5 },
      spread: 1,
      from: '2026-04-15',
      to,
      harvest: null,
    });
  };
  assert.deepEqual(findingsAfter(thymeOf2026('2026-10-01')).remarks, []);
  assert.deepEqual(
    findingsAfter((garden) => {
      thymeOf2026(null)(garden);
      thing(garden.plantings, 'thyme').to = '2027-12-01';
    }).remarks,
    [],
  );
});

test('a bed that ends exactly with a structure from the west of the garden gives no remark', () => {
  const { errors, remarks } = findingsAfter(({ structures, beds }) => {
    // The sum of these is a little less than 0.3 in binary.
    Object.assign(thing(structures, 'tree'), { x: -16.1, width: 16.4 });
    const crate = thing(beds, 'crate-1');
    beds.push({ ...crate, id: 'narrow', x: 0, y: 520, width: 0.3, length: 100, structure: 'tree' });
  });
  assert.deepEqual({ errors, remarks }, { errors: [], remarks: [] });
});

test('a bed that is not wholly inside its structure is a remark', () => {
  assertOneRemark(
    ({ beds }) => {
      thing(beds, 'greenhouse-east').x = 270;
    },
    {
      at: 'beds/greenhouse-east',
      text: 'The bed (x 270 to 390, y 100 to 560) is not wholly inside its structure greenhouse (x 40 to 380, y 80 to 580).',
    },
  );
});
