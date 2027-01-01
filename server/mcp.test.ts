import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { request, type OutgoingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, mock, test, type TestContext } from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { Chore, Garden, JournalEntry } from '../shared/garden.ts';
import { siteServer, type SiteOptions } from './http.ts';
import { openStore, type Store } from './store.ts';
import type { ForecastDay } from './weather.ts';

const SAMPLE = JSON.parse(
  readFileSync(new URL('../samples/garden.json', import.meta.url), 'utf8'),
) as Garden;

const TAILNET = 'garden.example.ts.net';
const THIS_COMPUTER = { login: null, name: 'този компютър' };
const PING = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' });
const MESSAGE = {
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
};

let folder: string;
let store: Store;
let server: Server;
let address: string;
let client: Client;

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'gradina-'));
  store = openStore(folder);
  store.importGarden(SAMPLE, { who: THIS_COMPUTER, replace: false });
  await openSite();
});

afterEach(async () => {
  mock.reset();
  await closeSite();
  store.close();
  rmSync(folder, { recursive: true });
});

async function openSite(options: Pick<SiteOptions, 'weather'> = {}): Promise<void> {
  const owners = ['owner@example.com'];
  server = siteServer({ web: folder, store, hosts: [TAILNET], owners, ...options });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  client = clientOf('legacy');
  await connect(client);
}

async function closeSite(): Promise<void> {
  await client.close();
  await new Promise((resolve) => server.close(resolve));
}

const clientOf = (mode: 'legacy' | 'auto') =>
  new Client({ name: 'test', version: '1.0.0' }, { versionNegotiation: { mode } });

const connect = (one: Client, query = '') =>
  one.connect(new StreamableHTTPClientTransport(new URL(`${address}/mcp${query}`)));

// What a tool answers, which has to be the same as text and as structured content.
async function answered(name: string, args: Record<string, unknown>) {
  const {
    content,
    structuredContent,
    isError = false,
  } = await client.callTool({
    name,
    arguments: args,
  });
  const [text] = content;
  assert.ok(text?.type === 'text', name);
  assert.deepEqual(JSON.parse(text.text), structuredContent);
  return { isError, body: structuredContent as Record<string, unknown> };
}

async function ask<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { isError, body } = await answered(name, args);
  assert.equal(isError, false, JSON.stringify(body));
  return body as T;
}

// Not `fetch`, because that one does not let a caller choose the `Host`.
function post(
  headers: OutgoingHttpHeaders,
  body = PING,
): Promise<{ status: number | undefined; body: string }> {
  return new Promise((resolve, reject) => {
    const sent = request(`${address}/mcp`, { method: 'POST', headers: { ...MESSAGE, ...headers } });
    sent.on('error', reject);
    sent.on('response', (response) => {
      void response.toArray().then((chunks: Buffer[]) => {
        resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString() });
      }, reject);
    });
    sent.end(body);
  });
}

test('a client of either protocol finds the ten tools and the instructions', async () => {
  for (const mode of ['legacy', 'auto'] as const) {
    const one = clientOf(mode);
    await connect(one);
    const { tools } = await one.listTools();
    assert.deepEqual(tools.map(({ name }) => name).sort(), [
      'change_garden',
      'list_changes',
      'read_days',
      'read_garden',
      'read_journal',
      'read_note',
      'read_plantings',
      'read_weather',
      'tick_work',
      'undo_change',
    ]);
    const ticking = tools.find(({ name }) => name === 'tick_work');
    assert.deepEqual(ticking?.annotations, {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
    const reading = tools.find(({ name }) => name === 'read_garden')?.description ?? '';
    assert.match(reading, /chore/);
    assert.match(reading, /wishKg/);
    assert.match(reading, /coverBelowC/);
    assert.match(reading, /read_journal/);
    const instructions = one.getInstructions() ?? '';
    assert.match(
      instructions.replace(/\s+/g, ' '),
      /What was seen, done or picked is an entry of the journal, which read_journal reads\./,
    );
    assert.match(instructions, /Chores\s+are\s+scheduled\s+tasks\./);
    assert.match(instructions, /Ticks\s+record\s+who\s+finished\s+when\./);
    assert.match(instructions, /try_only/);
    assert.match(instructions, /plan of a year, are\s+notes: read_garden names them/);
    assert.ok(instructions.split(/\s+/).length <= 200, instructions);
    await one.close();
  }
});

test('only an owner reaches the server, and no foreign page or host', async () => {
  const forbidden = { status: 403, body: '{"error":"forbidden"}' };
  const owner = { host: TAILNET, 'tailscale-user-login': 'owner@example.com' };
  assert.equal((await post({})).status, 200);
  assert.equal((await post(owner)).status, 200);
  assert.equal((await post({ ...owner, origin: `https://${TAILNET}` })).status, 200);
  assert.equal((await post({ origin: address })).status, 200);
  for (const headers of [
    // The own name under the other scheme is another origin.
    { ...owner, origin: `http://${TAILNET}` },
    { origin: address.replace('http:', 'https:') },
    { ...owner, 'tailscale-user-login': 'guest@example.com' },
    { host: TAILNET },
    { host: 'evil.example' },
    { ...owner, host: 'evil.example' },
    { origin: 'https://evil.example' },
    { ...owner, origin: 'https://evil.example' },
  ]) {
    assert.deepEqual(await post(headers), forbidden, JSON.stringify(headers));
  }
});

test('a body above 1 MB is refused, whether its length is told before or not', async () => {
  const large = 'x'.repeat(1024 * 1024 + 1);
  assert.equal((await post({}, large)).status, 413);
  assert.equal((await post({ 'transfer-encoding': 'chunked' }, large)).status, 413);
  assert.equal((await post({}, PING.padEnd(1024 * 1024))).status, 200);
});

interface Ground {
  crops: {
    id: string;
    name: string;
    wishKg: number | null;
    coverBelowC: number | null;
    varieties: { id: string; name: string }[];
  }[];
  years: Record<string, number>;
  notes: { id: string; title: string; year: number; length: number }[];
  version: number;
  today: string;
}

test('the ground is read with its beds, its crops and the number of plantings, but without these', async () => {
  const { crops, years, notes, version, today, ...ground } = await ask<Ground>('read_garden');
  const { name, area, frost, structures, beds, chores } = SAMPLE;
  assert.deepEqual(ground, { name, area, frost, structures, beds, chores });
  assert.equal(crops.length, 8);
  assert.deepEqual(crops[0], {
    id: 'tomato',
    name: 'Домат',
    wishKg: 60,
    coverBelowC: 5,
    varieties: [
      { id: 'tomato-dawn', name: 'Ранна зора' },
      { id: 'tomato-ember', name: 'Есенна жарава' },
    ],
  });
  assert.deepEqual(crops[1], {
    id: 'pepper',
    name: 'Пипер',
    wishKg: null,
    coverBelowC: 5,
    varieties: [{ id: 'pepper-horn', name: 'Сладък рог' }],
  });
  assert.equal(crops.find(({ id }) => id === 'lettuce')?.coverBelowC, null);
  assert.deepEqual(years, { '2027': 16 });
  const length = SAMPLE.notes[0]?.text.length;
  assert.deepEqual(notes, [{ id: 'plan-2027', title: 'План 2027', year: 2027, length }]);
  assert.equal(version, 1);
  assert.match(today, /^\d{4}-\d{2}-\d{2}$/);
});

test('the wish of a crop is written, read and taken away', async () => {
  const wish = (wishKg: number | null) => ({
    summary: 'Колко пипер искаме.',
    operations: [{ do: 'change', list: 'crops', id: 'pepper', fields: { wishKg } }],
  });
  const read = async () =>
    (await ask<Ground>('read_garden')).crops.find(({ id }) => id === 'pepper')?.wishKg;
  await ask('change_garden', wish(12.5));
  assert.equal(await read(), 12.5);
  await ask('change_garden', wish(null));
  assert.equal(await read(), null);
});

test('a wish outside its limits is refused at its field and changes nothing', async () => {
  for (const wishKg of [0, -1, 0.0099999, 10_000.0000001]) {
    const fields = { wishKg };
    const refusal = await refusedChange({ do: 'change', list: 'crops', id: 'pepper', fields });
    assert.equal(refusal.error, 'breaks_rules');
    assert.deepEqual(
      refusal.errors.map(({ at }) => at),
      ['crops/pepper'],
    );
    assert.match(refusal.errors[0]?.text ?? '', /^wishKg: /);
  }
  assert.deepEqual(store.read(), { garden: SAMPLE, version: 1, ticks: [] });
});

test('the degrees below which a crop is covered are written, read and taken away by an undo', async () => {
  const read = async () =>
    (await ask<Ground>('read_garden')).crops.find(({ id }) => id === 'lettuce')?.coverBelowC;
  const { number } = await ask<{ number: number }>('change_garden', {
    summary: 'Марулите се покриват под 1,5 градуса.',
    operations: [{ do: 'change', list: 'crops', id: 'lettuce', fields: { coverBelowC: 1.5 } }],
  });
  assert.equal(await read(), 1.5);
  await ask('undo_change', { number });
  assert.equal(await read(), null);
  // The field itself is gone too, not only its number.
  assert.deepEqual(store.read().garden, SAMPLE);
});

test('a note is written, named with the length of its Markdown and read whole', async () => {
  // The leaf counts as two characters, as in the limit of the text.
  const winter = { id: 'winter', title: 'Зима', year: 2028, text: '## 🍂\n' };
  await ask('change_garden', {
    summary: 'Нова записка за зимата.',
    operations: [{ do: 'add', list: 'notes', item: winter }],
  });
  const { notes } = await ask<Ground>('read_garden');
  assert.deepEqual(notes.at(-1), { id: 'winter', title: 'Зима', year: 2028, length: 6 });
  assert.deepEqual(await ask('read_note', { id: 'winter' }), { note: winter, version: 2 });
  assert.deepEqual(await ask('read_note', { id: 'plan-2027' }), {
    note: SAMPLE.notes[0],
    version: 2,
  });
});

test('an unknown note is answered with the ids of the notes', async () => {
  assert.deepEqual(await refused('read_note', { id: 'plan-2026' }), {
    error: 'not_found',
    message: 'No note with id plan-2026.',
    errors: [{ at: 'notes/plan-2026', text: 'It does not exist.' }],
    known: [{ list: 'notes', ids: ['plan-2027'] }],
  });
});

const ENTRY: JournalEntry = {
  id: 'ladybirds',
  day: '2027-06-20',
  text: 'Видях калинки.',
  bed: null,
  crop: null,
  variety: null,
  kg: null,
  treatment: '',
};

const entriesWith = async (args: Record<string, unknown> = {}) =>
  (await ask<{ journal: JournalEntry[] }>('read_journal', args)).journal;

const entryIds = async (args: Record<string, unknown> = {}) =>
  (await entriesWith(args)).map(({ id }) => id);

test('an entry of the journal is written, read whole and gone after an undo', async () => {
  const [blight, picking] = SAMPLE.journal;
  assert.deepEqual(await ask('read_journal'), { journal: [picking, blight] });
  const { number } = await ask<{ number: number }>('change_garden', {
    summary: 'Записвам калинките.',
    operations: [{ do: 'add', list: 'journal', item: ENTRY }],
  });
  assert.deepEqual(await entriesWith(), [picking, ENTRY, blight]);
  await ask('undo_change', { number });
  assert.deepEqual(await entriesWith(), [picking, blight]);
});

test('entries are found by year, bed and crop, the newest day and the last added first', async () => {
  importWith({
    journal: [
      { ...ENTRY, id: 'first', day: '2027-12-31', bed: 'crate-1', crop: 'onion' },
      { ...ENTRY, id: 'new-year', day: '2028-01-01', bed: 'crate-1', crop: 'lettuce' },
      { ...ENTRY, id: 'oldest', day: '2000-01-01', bed: 'crate-2', crop: 'lettuce' },
      { ...ENTRY, id: 'latest', day: '2200-12-31' },
      { ...ENTRY, id: 'second', day: '2027-12-31', bed: 'crate-2', crop: 'onion' },
    ],
  });
  assert.deepEqual(await entryIds(), ['latest', 'new-year', 'second', 'first', 'oldest']);
  assert.deepEqual(await entryIds({ year: 2027 }), ['second', 'first']);
  assert.deepEqual(await entryIds({ year: 2000 }), ['oldest']);
  assert.deepEqual(await entryIds({ year: 2200 }), ['latest']);
  assert.deepEqual(await entryIds({ year: 2026 }), []);
  assert.deepEqual(await entryIds({ bed: 'crate-1' }), ['new-year', 'first']);
  assert.deepEqual(await entryIds({ crop: 'lettuce' }), ['new-year', 'oldest']);
  assert.deepEqual(await entryIds({ year: 2027, bed: 'crate-1', crop: 'onion' }), ['first']);

  await ask('change_garden', {
    summary: 'Още една бележка.',
    operations: [{ do: 'add', list: 'journal', item: { ...ENTRY, day: '2027-12-31' } }],
  });
  assert.deepEqual(await entryIds({ year: 2027 }), ['ladybirds', 'second', 'first']);
});

test('an entry stays when its planting goes, and a bed, crop or variety that it names cannot go', async () => {
  const { journal } = SAMPLE;
  await ask('change_garden', {
    summary: 'Без ранни домати.',
    operations: [{ do: 'remove', list: 'plantings', id: 'early-tomatoes' }],
  });
  assert.deepEqual(await entriesWith({ crop: 'tomato' }), [journal[0]]);

  const bed = { ...SAMPLE.beds.at(-1), id: 'crate-3' };
  const crop = { ...SAMPLE.crops[0], id: 'mint' };
  const variety = { ...SAMPLE.varieties[0], id: 'tomato-new' };
  // Nothing but its own entry names each of these.
  for (const [list, item, fields, text] of [
    ['beds', bed, { bed: bed.id }, 'The bed "crate-3" does not exist.'],
    ['crops', crop, { crop: crop.id }, 'The crop "mint" does not exist.'],
    [
      'varieties',
      variety,
      { crop: 'tomato', variety: variety.id },
      'The variety "tomato-new" does not exist.',
    ],
  ] as const) {
    const id = `of-${list}`;
    await ask('change_garden', {
      summary: 'Нова бележка.',
      operations: [
        { do: 'add', list, item },
        { do: 'add', list: 'journal', item: { ...ENTRY, id, ...fields } },
      ],
    });
    const { error, errors } = await refusedChange({ do: 'remove', list, id: item.id });
    assert.equal(error, 'breaks_rules');
    assert.deepEqual(errors, [{ at: `journal/${id}`, text }]);
  }
});

test('an entry outside its limits is refused at its field and changes nothing', async () => {
  for (const [field, value] of [
    ['kg', 0],
    ['kind', 'disease'],
  ] as const) {
    const item = { ...ENTRY, [field]: value };
    const { error, errors } = await refusedChange({ do: 'add', list: 'journal', item });
    assert.equal(error, 'breaks_rules');
    assert.deepEqual(
      errors.map(({ at }) => at),
      ['journal/ladybirds'],
    );
    assert.match(errors[0]?.text ?? '', new RegExp(field));
  }
  assert.deepEqual(store.read(), { garden: SAMPLE, version: 1, ticks: [] });
});

// The end of the test gives the clock back.
const fixToday = () =>
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-04-14T12:00:00Z') });

// The test may set another one.
function keepTimeZone(context: TestContext): void {
  const { TZ } = process.env;
  context.after(() => {
    if (TZ === undefined) {
      delete process.env['TZ'];
    } else {
      process.env['TZ'] = TZ;
    }
  });
}

test('today is the day where the server stands', async (context) => {
  keepTimeZone(context);
  fixToday();
  process.env['TZ'] = 'Pacific/Kiritimati';
  assert.equal((await ask<Ground>('read_garden')).today, '2027-04-15');
  process.env['TZ'] = 'Pacific/Niue';
  assert.equal((await ask<Ground>('read_garden')).today, '2027-04-14');
});

const FORECAST: ForecastDay[] = [
  { day: '2027-04-14', minC: 3.1, maxC: 14.2, rainMm: 0.4, code: 61, gustKmh: 24.1 },
  { day: '2027-04-15', minC: -0.4, maxC: 11, rainMm: 0, code: 0, gustKmh: 18 },
  { day: '2027-04-16', minC: 2, maxC: 13.7, rainMm: 0, code: 1, gustKmh: 15.5 },
  { day: '2027-04-17', minC: 5.5, maxC: 17.9, rainMm: 0, code: 2, gustKmh: 30.2 },
  { day: '2027-04-18', minC: 6.1, maxC: 19.3, rainMm: 1.2, code: 51, gustKmh: 28.8 },
  { day: '2027-04-19', minC: 7, maxC: 21, rainMm: 8.6, code: 95, gustKmh: 61.9 },
  { day: '2027-04-20', minC: 4.9, maxC: 16.4, rainMm: 3, code: 63, gustKmh: 40 },
];

async function reopenWithWeather(weather: SiteOptions['weather']): Promise<void> {
  await closeSite();
  await openSite({ weather });
}

test('the seven days of the forecast are read with the day of today, also without a garden', async () => {
  await reopenWithWeather(() => Promise.resolve(FORECAST));
  fixToday();
  const whole = { today: '2027-04-14', days: FORECAST };
  assert.deepEqual(await ask('read_weather'), whole);
  store.undo(1, { who: THIS_COMPUTER, via: 'site' });
  assert.deepEqual(await ask('read_weather'), whole);
});

test('a call that leaves the arguments out reads the forecast too', async () => {
  await reopenWithWeather(() => Promise.resolve(FORECAST));
  const { structuredContent, isError } = await client.callTool({ name: 'read_weather' });
  assert.notEqual(isError, true);
  assert.deepEqual((structuredContent as { days: unknown }).days, FORECAST);
});

test('today is the day on which the forecast has come, also when midnight passed meanwhile', async () => {
  await reopenWithWeather(() => {
    mock.timers.setTime(Date.parse('2027-04-15T12:00:00Z'));
    return Promise.resolve(FORECAST.slice(1));
  });
  fixToday();
  assert.equal((await ask<{ today: string }>('read_weather')).today, '2027-04-15');
});

test('a forecast that did not come is an empty list and no error', async () => {
  await reopenWithWeather(() => Promise.resolve([]));
  fixToday();
  assert.deepEqual(await ask('read_weather'), { today: '2027-04-14', days: [] });
});

test('a site that was given no forecast answers an empty list and no error', async () => {
  fixToday();
  assert.deepEqual(await ask('read_weather'), { today: '2027-04-14', days: [] });
});

test('the description of the forecast tells its units, the night after a day and what an empty list means', async () => {
  const { tools } = await client.listTools();
  const { description = '', annotations } =
    tools.find(({ name }) => name === 'read_weather') ?? assert.fail('there is no such tool');
  for (const text of [
    /\(day, as 2027-04-15\)/,
    /minC and maxC.*°C/,
    /rainMm.*millimetres/,
    /WMO weather code \(code,/,
    /gustKmh.*km\/h/,
    /dawn.*the night after a day is minC of the next day/,
    /open air of the nearest town/,
    /empty list means that there is no forecast now/,
  ]) {
    assert.match(description, text);
  }
  assert.equal(annotations?.readOnlyHint, true);
});

test('plantings are found by bed, crop, variety and days, whole and by their first day', async () => {
  const idsOf = async (args: Record<string, unknown>) =>
    (await ask<{ plantings: Garden['plantings'] }>('read_plantings', args)).plantings.map(
      ({ id }) => id,
    );
  const { plantings } = await ask<{ plantings: unknown[] }>('read_plantings', { bed: 'crate-1' });
  assert.deepEqual(
    plantings,
    SAMPLE.plantings.filter(({ id }) => id === 'green-onions'),
  );
  assert.equal((await idsOf({})).length, 16);
  assert.deepEqual(await idsOf({ crop: 'tomato' }), [
    'early-tomatoes',
    'late-tomatoes',
    'middle-tomato',
  ]);
  assert.deepEqual(await idsOf({ crop: 'tomato', bed: 'round-west' }), ['middle-tomato']);
  assert.deepEqual(await idsOf({ variety: 'lettuce-snow' }), ['autumn-lettuce', 'winter-lettuce']);
  // Seedlings of the lettuce from the 15th of January on, of the tomatoes from the 10th of February.
  assert.deepEqual(await idsOf({ to: '2027-01-14' }), []);
  assert.deepEqual(await idsOf({ from: '2027-01-15', to: '2027-02-10' }), [
    'spring-lettuce',
    'early-tomatoes',
  ]);
  assert.deepEqual(await idsOf({ from: '2027-12-20' }), ['thyme', 'winter-lettuce']);
  assert.deepEqual(await idsOf({ from: '2030-01-01' }), ['thyme']);
});

test('the days of a week tell what to sow and what is picked, with the names', async () => {
  const { events, picked } = await ask<{ events: unknown[]; picked: unknown[] }>('read_days', {
    from: '2027-03-15',
    to: '2027-03-21',
  });
  const tomato = { crop: 'Домат', variety: 'Есенна жарава' };
  assert.deepEqual(events, [
    {
      work: 'late-tomatoes:sow_seedlings',
      tick: null,
      day: '2027-03-15',
      kind: 'sow_seedlings',
      planting: 'late-tomatoes',
      count: 8,
      ...tomato,
      bed: 'Оранжерия запад',
    },
    {
      work: 'middle-tomato:sow_seedlings',
      tick: null,
      day: '2027-03-15',
      kind: 'sow_seedlings',
      planting: 'middle-tomato',
      count: 2,
      ...tomato,
      bed: 'Кръгла леха запад',
    },
    {
      work: 'onions:plant',
      tick: null,
      day: '2027-03-15',
      kind: 'plant',
      planting: 'onions',
      count: 80,
      crop: 'Лук',
      variety: 'Златна глава',
      bed: 'Голямата леха',
    },
    {
      work: 'cucumbers:sow_seedlings',
      tick: null,
      day: '2027-03-20',
      kind: 'sow_seedlings',
      planting: 'cucumbers',
      count: 6,
      crop: 'Краставица',
      variety: 'Зелена лоза',
      bed: 'Оранжерия изток',
    },
    {
      work: 'spring-carrots:sow',
      tick: null,
      day: '2027-03-20',
      kind: 'sow',
      planting: 'spring-carrots',
      count: 200,
      crop: 'Морков',
      variety: 'Оранжев молив',
      bed: 'Голямата леха',
    },
    {
      work: 'spring-lettuce:harvest',
      tick: null,
      day: '2027-03-20',
      kind: 'harvest',
      planting: 'spring-lettuce',
      count: 32,
      crop: 'Маруля',
      variety: 'Пролетна роза',
      bed: 'Оранжерия запад',
    },
  ]);
  assert.deepEqual(picked, [
    {
      from: '2027-03-20',
      to: '2027-04-05',
      planting: 'spring-lettuce',
      crop: 'Маруля',
      variety: 'Пролетна роза',
      bed: 'Оранжерия запад',
    },
  ]);
});

interface Days {
  events: Record<string, unknown>[];
  chores: Record<string, unknown>[];
  late: Record<string, unknown>[];
}

const worksOf = (list: Record<string, unknown>[]) => list.map(({ work }) => work);

test('the days of a week tell its chores with the names of their beds, and who has done what', async () => {
  store.tick('side-shoots:2027-05-17', '2027-05-20', { login: 'a@example.com', name: 'Гост' });
  store.tick('middle-tomato:plant', '2027-05-16', THIS_COMPUTER);
  const { chores } = await ask<Days>('read_days', { from: '2027-05-17', to: '2027-05-23' });
  assert.deepEqual(chores, [
    {
      work: 'feeding:2027-05-17',
      title: 'Подхрани зеленчуците',
      beds: ['Оранжерия запад', 'Оранжерия изток'],
      day: '2027-05-17',
      until: '2027-05-23',
      note: '',
      tick: null,
    },
    {
      work: 'side-shoots:2027-05-17',
      title: 'Махни колтуците',
      beds: ['Оранжерия запад', 'Кръгла леха запад'],
      day: '2027-05-19',
      until: '2027-05-23',
      note: 'Сутрин, докато са малки.',
      tick: { day: '2027-05-20', who: 'Гост' },
    },
  ]);
  const { events } = await ask<Days>('read_days', { from: '2027-05-15', to: '2027-05-15' });
  assert.deepEqual(events, [
    {
      work: 'middle-tomato:plant',
      day: '2027-05-15',
      kind: 'plant',
      planting: 'middle-tomato',
      crop: 'Домат',
      variety: 'Есенна жарава',
      bed: 'Кръгла леха запад',
      count: 1,
      tick: { day: '2027-05-16', who: 'този компютър' },
    },
  ]);
});

test('late are the works that ended in the sixty days before and have no tick', async () => {
  const lateOn = async (day: string) => (await ask<Days>('read_days', { from: day, to: day })).late;
  // The net may still be put up on the last day of April, so it is not late then.
  assert.equal(worksOf(await lateOn('2027-04-30')).includes('hail-net'), false);
  const late = await lateOn('2027-05-01');
  assert.deepEqual(
    late.find(({ work }) => work === 'cucumbers:plant'),
    {
      work: 'cucumbers:plant',
      day: '2027-04-20',
      until: '2027-04-20',
      kind: 'plant',
      planting: 'cucumbers',
      crop: 'Краставица',
      variety: 'Зелена лоза',
      bed: 'Оранжерия изток',
      count: 5,
    },
  );
  assert.deepEqual(
    late.find(({ work }) => work === 'hail-net'),
    {
      work: 'hail-net',
      title: 'Опъни мрежата против градушка',
      beds: [],
      day: '2027-04-19',
      until: '2027-04-30',
      note: 'Остава до октомври.',
    },
  );

  // It ended on the 30th of April, which is the sixtieth day before the 29th of June.
  assert.equal(worksOf(await lateOn('2027-06-29')).includes('hail-net'), true);
  assert.equal(worksOf(await lateOn('2027-06-30')).includes('hail-net'), false);

  store.tick('hail-net', '2027-04-22', THIS_COMPUTER);
  assert.deepEqual(
    worksOf(await lateOn('2027-05-01')),
    worksOf(late).filter((work) => work !== 'hail-net'),
  );
});

test('late are also the works of the first days of the calendar', async () => {
  const chore = SAMPLE.chores.find(({ id }) => id === 'side-shoots') as Chore;
  importWith({ plantings: [], chores: [{ ...chore, from: '0000-01-01', to: '0000-01-09' }] });
  // The sixty days before this one begin before the year 0.
  const days = { from: '0000-01-20', to: '0000-01-20' };
  const late = worksOf((await ask<Days>('read_days', days)).late);
  assert.deepEqual(late, ['side-shoots:0000-01-01', 'side-shoots:0000-01-03']);
  await ask('tick_work', { work: late[0], done: true, day: '0000-01-02' });
  assert.deepEqual(worksOf((await ask<Days>('read_days', days)).late), ['side-shoots:0000-01-03']);
});

test('a tick of an owner without a display name tells nobody the login', async () => {
  const login = 'owner@example.com';
  const call = async (name: string, args: Record<string, unknown>) => {
    const params = { name, arguments: args };
    const { status, body } = await post(
      {
        host: TAILNET,
        'tailscale-user-login': login,
        'mcp-protocol-version': '2025-06-18',
      },
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params }),
    );
    assert.equal(status, 200);
    return body;
  };
  const answers = [
    await call('tick_work', { work: 'thyme:plant', done: true }),
    await call('read_days', { from: '2027-04-15', to: '2027-04-15' }),
  ];
  for (const answer of answers) {
    assert.match(answer, /без име/);
    assert.equal(answer.includes(login), false);
  }
});

test('a work is ticked and unticked, and answered as in the days that have it', async () => {
  // Later than the days of the ticks, because one of a day to come is refused.
  fixToday();
  const days = { from: '2027-04-15', to: '2027-04-20' };
  const entry = async (list: 'events' | 'chores', work: string) =>
    (await ask<Days>('read_days', days))[list].find((one) => one['work'] === work);
  for (const [list, work] of [
    ['events', 'thyme:plant'],
    ['chores', 'hail-net'],
  ] as const) {
    const before = await entry(list, work);
    assert.equal(before?.['tick'], null);
    const done = await ask('tick_work', { work, done: true, day: '2026-04-16' });
    assert.deepEqual(done, { ...before, tick: { day: '2026-04-16', who: 'този компютър' } });
    assert.deepEqual(await entry(list, work), done);
    // Again and on another day, which takes the place of the first one.
    const again = await ask('tick_work', { work, done: true, day: '2026-04-17' });
    assert.deepEqual(again, { ...before, tick: { day: '2026-04-17', who: 'този компютър' } });
    assert.deepEqual(await ask('tick_work', { work, done: false }), before);
    assert.deepEqual(await ask('tick_work', { work, done: false }), before);
    assert.deepEqual(await entry(list, work), before);
  }
  assert.equal(store.read().version, 1);
});

test('a work without a day is done today where the server stands, and none on a later day', async (context) => {
  keepTimeZone(context);
  fixToday();
  process.env['TZ'] = 'Pacific/Kiritimati';
  const work = 'thyme:plant';
  const { tick } = await ask<{ tick: unknown }>('tick_work', { work, done: true });
  assert.deepEqual(tick, { day: '2027-04-15', who: 'този компютър' });

  assert.deepEqual(await refused('tick_work', { work, done: true, day: '2027-04-16' }), {
    error: 'invalid_arguments',
    message: 'The arguments are wrong.',
    errors: [{ at: 'day', text: 'this day is still to come' }],
  });
  assert.equal(store.read().ticks[0]?.day, '2027-04-15');
});

test('a tick is taken away whatever the day says, because it has no meaning then', async () => {
  const work = 'thyme:plant';
  // One to come, one that does not exist, and three that are no days at all.
  for (const day of ['9999-12-31', '2027-02-29', 'yesterday', 20270415, null]) {
    store.tick(work, '2027-04-15', THIS_COMPUTER);
    const { tick } = await ask<{ tick: unknown }>('tick_work', { work, done: false, day });
    assert.equal(tick, null, String(day));
    assert.deepEqual(store.read().ticks, [], String(day));
  }
  // Only the day is without a meaning.
  const { errors } = await refused('tick_work', { work, done: false, on: '2027-04-15' });
  assert.deepEqual(
    errors.map(({ at }) => at),
    ['arguments'],
  );
});

test('the schema of tick_work names its fields and what a day is', async () => {
  const { tools } = await client.listTools();
  const schema = tools.find(({ name }) => name === 'tick_work')?.inputSchema;
  assert.equal(schema?.type, 'object');
  assert.deepEqual(Object.keys(schema.properties ?? {}), ['work', 'done', 'day']);
  assert.deepEqual(schema.required, ['work', 'done']);
  assert.match(JSON.stringify(schema.properties?.['day']), /2027-04-15/);
});

test('a work that the garden does not have is refused with a code', async () => {
  for (const done of [true, false]) {
    const { error, message } = await refused('tick_work', { work: 'thyme:clear', done });
    assert.equal(error, 'not_found');
    assert.match(message, /thyme:clear/);
  }
});

const THYME_TO_ROUND_EAST = {
  do: 'change',
  list: 'plantings',
  id: 'thyme',
  fields: { bed: 'round-east' },
};

const bedOfThyme = async (): Promise<string | undefined> => {
  const answer = await fetch(`${address}/api/garden`);
  const { garden } = (await answer.json()) as { garden: Garden };
  return garden.plantings.find(({ id }) => id === 'thyme')?.bed;
};

test('a planting moves to another bed under the name of the owner, and an undo brings it back', async () => {
  const summary = 'Мащерката отива в източната леха.';
  const operations = [
    { do: 'remove', list: 'plantings', id: 'climbing-beans' },
    THYME_TO_ROUND_EAST,
    // Its note is empty already, so this touches nothing.
    { do: 'change', list: 'beds', id: 'crate-1', fields: { note: '' } },
  ];
  assert.deepEqual(await ask('change_garden', { summary, operations }), {
    number: 2,
    touched: 2,
    remarks: [],
  });
  assert.equal(await bedOfThyme(), 'round-east');

  interface Changes {
    changes: { number: number; who: unknown; via: string; summary: string }[];
  }
  const [last] = (await ask<Changes>('list_changes')).changes;
  assert.deepEqual([last?.number, last?.via, last?.summary], [2, 'mcp', summary]);
  assert.deepEqual(last?.who, THIS_COMPUTER);

  const { change } = await ask<{ change: Record<string, unknown> }>('undo_change', { number: 2 });
  assert.deepEqual([change['number'], change['undoes'], change['via']], [3, 2, 'mcp']);
  assert.equal(await bedOfThyme(), 'round-west');
  const { changes } = await ask<Changes>('list_changes', { limit: 2 });
  assert.deepEqual(
    changes.map(({ number }) => number),
    [3, 2],
  );
});

for (const [words, query, fields] of [
  ['without a number', '', {}],
  ['with the number of an answered question', '?chat=1', { answer: 'Готово.' }],
  // The file has no more of it than of one that waits.
  ['with the number of an interrupted question', '?chat=1', {}],
] as const) {
  test(`a change and an undo over an address ${words} are made and stand under no question`, async () => {
    const { number } = store.addQuestion({ question: 'Премести мащерката.', assistant: 'codex' });
    store.changeQuestion(number, fields);
    await client.close();
    client = clientOf('legacy');
    await connect(client, query);
    await ask('change_garden', { summary: 'Мести се.', operations: [THYME_TO_ROUND_EAST] });
    assert.equal(await bedOfThyme(), 'round-east');
    await ask('undo_change', { number: 2 });
    assert.equal(await bedOfThyme(), 'round-west');
    assert.deepEqual(
      store.questions(50).map(({ changes }) => changes),
      [[]],
    );
  });
}

test('a change through Tailscale carries the login of the owner', async () => {
  const params = {
    name: 'change_garden',
    arguments: {
      summary: 'Ново име.',
      operations: [{ do: 'garden', fields: { name: 'Нова градина' } }],
    },
  };
  const { status } = await post(
    {
      host: TAILNET,
      'tailscale-user-login': 'owner@example.com',
      'tailscale-user-name': 'Owner',
      'mcp-protocol-version': '2025-06-18',
    },
    JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params }),
  );
  assert.equal(status, 200);
  assert.deepEqual(store.changes(1)[0]?.who, { login: 'owner@example.com', name: 'Owner' });
});

interface Refusal {
  error: string;
  message: string;
  errors: { at: string; text: string }[];
  later?: number[];
  known?: { list: string; ids: string[]; left_out?: number }[];
}

async function refused(name: string, args: Record<string, unknown>): Promise<Refusal> {
  const { isError, body } = await answered(name, args);
  assert.equal(isError, true, JSON.stringify(body));
  return body as unknown as Refusal;
}

const refusedChange = (...operations: unknown[]) =>
  refused('change_garden', { summary: 'Промяна.', operations });

test('one mistake among three operations writes nothing and is named by its thing', async () => {
  const rename = { do: 'garden', fields: { name: 'Нова градина' } };
  const note = { do: 'change', list: 'beds', id: 'crate-1', fields: { note: 'На сянка.' } };
  const mistakes: [fields: object, text: RegExp][] = [
    [{ count: 9, layout: { kind: 'ring', radius: 70 } }, /outside the round bed/],
    [{ from: '2027-02-30' }, /^from: expected a day that exists/],
    [{ spread: -1 }, /^spread: /],
    [{ colour: '#ffffff' }, /colour/],
  ];
  for (const [fields, text] of mistakes) {
    const wrong = { do: 'change', list: 'plantings', id: 'thyme', fields };
    const { error, errors, known } = await refusedChange(rename, wrong, note);
    assert.equal(error, 'breaks_rules');
    assert.deepEqual(
      errors.map(({ at }) => at),
      ['plantings/thyme'],
    );
    assert.match(errors[0]?.text ?? '', text);
    assert.equal(known, undefined);
  }
  assert.deepEqual(store.read(), { garden: SAMPLE, version: 1, ticks: [] });
});

test('an unknown id is answered with the ids of its list', async () => {
  const beds = [{ list: 'beds', ids: SAMPLE.beds.map(({ id }) => id) }];
  const move = { ...THYME_TO_ROUND_EAST, fields: { bed: 'crate-5' } };
  const moved = await refusedChange(move);
  assert.deepEqual(moved.errors, [
    { at: 'plantings/thyme', text: 'The bed "crate-5" does not exist.' },
  ]);
  assert.deepEqual(moved.known, beds);

  // The bed that the same change adds is known, and the mistake is another one.
  const crate = { ...SAMPLE.beds.at(-1), id: 'crate-5', x: 9000 };
  const added = await refusedChange({ do: 'add', list: 'beds', item: crate }, move);
  assert.equal(added.known, undefined);
  // Neither does it help to know the beds when a later operation has put the unknown one right.
  const outside = { do: 'change', list: 'beds', id: 'crate-1', fields: { x: 9000 } };
  const corrected = await refusedChange(move, THYME_TO_ROUND_EAST, outside);
  assert.deepEqual(
    corrected.errors.map(({ at }) => at),
    ['beds/crate-1'],
  );
  assert.equal(corrected.known, undefined);
  // Nor when the bed is the one that the change removes, though a planting still stands there.
  const needed = await refusedChange({ do: 'remove', list: 'beds', id: 'crate-1' });
  assert.deepEqual(needed.errors, [
    { at: 'plantings/green-onions', text: 'The bed "crate-1" does not exist.' },
  ]);
  assert.equal(needed.known, undefined);
});

test('an operation that cannot be done is named by its thing, and the others are not done', async () => {
  const rename = { do: 'garden', fields: { name: 'Нова градина' } };
  const note = { do: 'change', list: 'beds', id: 'crate-1', fields: { note: 'На сянка.' } };
  const beds = [{ list: 'beds', ids: SAMPLE.beds.map(({ id }) => id) }];
  const mistakes: [operation: unknown, at: string, text: RegExp, known?: unknown][] = [
    [{ do: 'remove', list: 'beds', id: 'crate-5' }, 'beds/crate-5', /does not exist/, beds],
    [{ ...note, id: 'crate-5' }, 'beds/crate-5', /does not exist/, beds],
    [{ do: 'add', list: 'beds', item: SAMPLE.beds[0] }, 'beds/greenhouse-west', /exists already/],
    [{ ...note, fields: { id: 'crate-9' } }, 'beds/crate-1', /^fields\.id: /],
    [{ do: 'garden', fields: { beds: [] } }, 'garden', /^fields: .*beds/],
    [{ ...note, list: 'fields' }, 'operations.1.list', /./],
    [{ do: 'remove', list: 'beds' }, 'operations.1.id', /./],
    [null, 'operations.1', /./],
  ];
  for (const [operation, at, text, known] of mistakes) {
    const refusal = await refusedChange(rename, operation, note);
    assert.equal(refusal.error, 'invalid_operation');
    assert.deepEqual(
      refusal.errors.map((one) => one.at),
      [at],
    );
    assert.match(refusal.errors[0]?.text ?? '', text);
    assert.deepEqual(refusal.known, known);
  }
  assert.deepEqual(store.read(), { garden: SAMPLE, version: 1, ticks: [] });
});

test('every operation that names an unknown id is told at once', async () => {
  const { errors, known } = await refusedChange(
    { do: 'remove', list: 'beds', id: 'crate-5' },
    { do: 'remove', list: 'crops', id: 'mint' },
  );
  assert.deepEqual(
    errors.map(({ at }) => at),
    ['beds/crate-5', 'crops/mint'],
  );
  assert.deepEqual(
    known?.map(({ list }) => list),
    ['beds', 'crops'],
  );
});

test('of many ids only the 40 newest are told, with the number of the others', async () => {
  const crops = Array.from({ length: 50 }, (_, index) => ({
    do: 'add',
    list: 'crops',
    item: { ...SAMPLE.crops[0], id: `crop-${index}` },
  }));
  await ask('change_garden', { summary: 'Нови култури.', operations: crops });
  const { known } = await refusedChange({ do: 'remove', list: 'crops', id: 'no-such' });
  assert.equal(known?.[0]?.ids.length, 40);
  assert.equal(known?.[0]?.ids.at(-1), 'crop-49');
  assert.equal(known?.[0]?.left_out, 18);
});

test('an operation that is none is refused', async () => {
  for (const operation of ['remove', {}, { do: 'move', list: 'beds', id: 'crate-1' }]) {
    assert.equal((await refusedChange(operation)).error, 'invalid_operation');
  }
  assert.equal(store.read().version, 1);
});

test('an undo that later changes prevent names them', async () => {
  const change = (fields: object) =>
    ask('change_garden', {
      summary: 'Промяна.',
      operations: [{ ...THYME_TO_ROUND_EAST, fields }],
    });
  await change({ note: '' });
  await change({ yieldKg: 1 });
  const { error, later } = await refused('undo_change', { number: 2 });
  assert.equal(error, 'changed_since');
  assert.deepEqual(later, [3]);
});

test('a trial tells the remark about plantings that stand too near and writes nothing', async () => {
  const args = {
    summary: 'Мащерката отива в източната леха.',
    operations: [THYME_TO_ROUND_EAST],
  };
  const tried = await ask<{ touched: number; remarks: { text: string }[] }>('change_garden', {
    ...args,
    try_only: true,
  });
  assert.equal('number' in tried, false);
  assert.equal(tried.touched, 1);
  assert.equal(tried.remarks.length, 1);
  assert.match(tried.remarks[0]?.text ?? '', /as near as .* less than 13\.75 cm/);
  assert.equal(store.read().version, 1);
  assert.deepEqual(await ask('change_garden', args), { number: 2, ...tried });
});

test('a thing that is removed and added again counts as touched, because it stands last now', async () => {
  const args = {
    summary: 'Доматът е последен.',
    operations: [
      { do: 'remove', list: 'crops', id: 'tomato' },
      { do: 'add', list: 'crops', item: SAMPLE.crops[0] },
    ],
  };
  const tried = await ask('change_garden', { ...args, try_only: true });
  assert.deepEqual(tried, { touched: 1, remarks: [] });
  assert.deepEqual(await ask('change_garden', args), { number: 2, touched: 1, remarks: [] });
  assert.equal((await ask<Ground>('read_garden')).crops.at(-1)?.id, 'tomato');
});

// Every page of an answer, asked for as its description says.
async function pagesOf<T>(name: string, args: Record<string, unknown> = {}): Promise<T[]> {
  const pages: T[] = [];
  let next: string | undefined;
  do {
    const page = await ask<T & { next?: string }>(name, { ...args, ...(next && { next }) });
    pages.push(page);
    next = page.next;
  } while (next !== undefined);
  return pages;
}

const copiesOf = <T extends { id: string }>(count: number, item: T | undefined): T[] =>
  Array.from({ length: count }, (_, index) => ({ ...(item as T), id: `more-${index}` }));

const importWith = (more: Partial<Garden>) =>
  store.importGarden({ ...SAMPLE, ...more }, { who: THIS_COMPUTER, replace: true });

test('a large ground is read page by page, with everything on one of them', async () => {
  const [tomato] = SAMPLE.crops;
  const structures = [...SAMPLE.structures, ...copiesOf(230, SAMPLE.structures[0])];
  const beds = [...SAMPLE.beds, ...copiesOf(120, SAMPLE.beds[0])];
  // Many crops without a variety, and one with many.
  const crops = [...SAMPLE.crops, ...copiesOf(110, tomato)];
  const varieties = [...SAMPLE.varieties, ...copiesOf(150, SAMPLE.varieties[0])];
  const notes = [...SAMPLE.notes, ...copiesOf(240, SAMPLE.notes[0])];
  const chores = [...SAMPLE.chores, ...copiesOf(260, SAMPLE.chores[0])];
  importWith({ structures, beds, crops, varieties, notes, chores });

  const pages = await pagesOf<Pick<Garden, 'structures' | 'beds' | 'chores'> & Ground>(
    'read_garden',
  );
  assert.ok(pages.length > 1);
  for (const page of pages) {
    assert.ok(page.structures.length <= 100);
    assert.ok(page.beds.length <= 100);
    assert.ok(page.crops.length <= 100);
    assert.ok(page.crops.flatMap((crop) => crop.varieties).length <= 100);
    assert.ok(page.notes.length <= 100);
    assert.ok(page.chores.length <= 100);
  }
  assert.deepEqual(
    pages.flatMap((page) => page.chores),
    chores,
  );
  assert.deepEqual(
    pages.flatMap((page) => page.notes.map(({ id }) => id)),
    notes.map(({ id }) => id),
  );
  assert.deepEqual(
    pages.flatMap((page) => page.structures),
    structures,
  );
  assert.deepEqual(
    pages.flatMap((page) => page.beds),
    beds,
  );
  const read = pages.flatMap((page) => page.crops);
  assert.deepEqual(
    [...new Set(read.map(({ id }) => id))],
    crops.map(({ id }) => id),
  );
  assert.deepEqual(
    read.flatMap((crop) => crop.varieties.map(({ id }) => `${crop.id}/${id}`)).sort(),
    varieties.map(({ id, crop }) => `${crop}/${id}`).sort(),
  );
  assert.deepEqual(Object.assign({}, ...pages.map(({ years }) => years)), { '2027': 16 });
});

test('plantings and days beyond the first hundred are read page by page', async () => {
  const thyme = SAMPLE.plantings.find(({ id }) => id === 'thyme');
  // All alike, so that no filter can tell them apart.
  const plantings = copiesOf(230, thyme).map((planting) => ({
    ...planting,
    from: '2028-04-15',
    harvest: { from: '2028-06-01', to: '2028-06-30' },
  }));
  importWith({ plantings });
  const all = plantings.map(({ id }) => id);

  const read = await pagesOf<{ plantings: Garden['plantings'] }>('read_plantings', {
    bed: thyme?.bed,
    from: '2028-04-15',
    to: '2028-04-15',
  });
  assert.deepEqual(
    read.map((page) => page.plantings.length),
    [100, 100, 30],
  );
  assert.deepEqual(
    read.flatMap((page) => page.plantings.map(({ id }) => id)),
    all,
  );

  interface Plantings {
    events: { planting: string }[];
    picked: { planting: string }[];
  }
  const planted = await pagesOf<Plantings>('read_days', { from: '2028-04-15', to: '2028-04-15' });
  assert.deepEqual(
    planted.flatMap(({ events }) => events.map(({ planting }) => planting)),
    all,
  );
  // More than sixty days after the planting, so that no list is longer than that of what is picked.
  const picked = await pagesOf<Plantings>('read_days', { from: '2028-06-20', to: '2028-06-20' });
  assert.deepEqual(
    picked.map((page) => page.picked.length),
    [100, 100, 30],
  );
  assert.deepEqual(
    picked.flatMap((page) => page.picked.map(({ planting }) => planting)),
    all,
  );
});

test('entries of the journal beyond the first hundred are read page by page', async () => {
  const journal = copiesOf(230, ENTRY);
  importWith({ journal });
  const pages = await pagesOf<{ journal: JournalEntry[] }>('read_journal', { year: 2027 });
  assert.deepEqual(
    pages.map((page) => page.journal.length),
    [100, 100, 30],
  );
  assert.deepEqual(
    pages.flatMap((page) => page.journal),
    [...journal].reverse(),
  );
});

test('chores and late works beyond the first hundred are read page by page', async () => {
  const chore = { ...(SAMPLE.chores[0] as Chore), from: '2027-05-03', to: '2027-05-16' };
  const chores = copiesOf(130, chore);
  importWith({ plantings: [], chores });
  const days = { from: '2027-05-10', to: '2027-05-10' };
  const pages = await pagesOf<Days>('read_days', days);
  assert.deepEqual(
    pages.map((page) => [page.chores.length, page.late.length]),
    [
      [100, 100],
      [30, 30],
    ],
  );
  assert.deepEqual(
    pages.flatMap((page) => worksOf(page.chores)),
    chores.map(({ id }) => `${id}:2027-05-10`),
  );
  assert.deepEqual(
    pages.flatMap((page) => worksOf(page.late)),
    chores.map(({ id }) => `${id}:2027-05-03`),
  );
});

test('a page of late works is refused after a tick of one of them, so that none is missed', async () => {
  const chore = { ...(SAMPLE.chores[0] as Chore), from: '2027-05-03', to: '2027-05-16' };
  importWith({ plantings: [], chores: copiesOf(130, chore) });
  const days = { from: '2027-05-10', to: '2027-05-10' };
  const { next } = await ask<{ next: string }>('read_days', days);
  // This one is not late yet, so the places of the late ones stay.
  store.tick('more-0:2027-05-10', '2027-05-10', THIS_COMPUTER);
  assert.equal((await ask<Days>('read_days', { ...days, next })).late.length, 30);
  store.tick('more-0:2027-05-03', '2027-05-10', THIS_COMPUTER);
  assert.equal((await refused('read_days', { ...days, next })).error, 'page_expired');
});

test('a page of a garden that has changed since is refused, so that nothing is missed', async () => {
  const structures = copiesOf(101, SAMPLE.structures[0]);
  importWith({ structures, beds: [], plantings: [], chores: [], journal: [] });
  const { next } = await ask<{ next: string }>('read_garden');
  store.change([{ do: 'garden', fields: { name: 'Нова градина' } }], {
    who: THIS_COMPUTER,
    via: 'site',
    summary: 'Ново име.',
  });
  assert.deepEqual(await refused('read_garden', { next }), {
    error: 'page_expired',
    message: 'This "next" is too old.',
    errors: [
      {
        at: 'next',
        text: 'The garden or its ticks have changed since that answer. Start the reading again without "next".',
      },
    ],
  });
  assert.equal((await refused('read_garden', { next: 'two' })).error, 'invalid_arguments');
});

test('a hundred remarks are told, with the number of the others', async () => {
  const thyme = SAMPLE.plantings.find(({ id }) => id === 'thyme');
  const operations = copiesOf(120, thyme).map((planting) => ({
    do: 'add',
    list: 'plantings',
    item: { ...planting, from: '2028-04-15', harvest: null },
  }));
  const { remarks, remarks_left_out } = await ask<{
    remarks: unknown[];
    remarks_left_out: number;
  }>('change_garden', { summary: 'Много мащерка.', operations });
  assert.equal(remarks.length, 100);
  // Each one is too near to the first thyme and to all of those before it.
  assert.equal(remarks_left_out, (120 * 121) / 2 - 100);
});

test('without a garden the tools say so', async () => {
  store.undo(1, { who: THIS_COMPUTER, via: 'site' });
  for (const [name, args] of [
    ['read_garden', {}],
    ['read_plantings', {}],
    ['read_days', { from: '2027-04-01', to: '2027-04-07' }],
    ['read_note', { id: 'plan-2027' }],
    ['read_journal', {}],
    ['tick_work', { work: 'thyme:plant', done: true }],
    ['tick_work', { work: 'thyme:plant', done: false }],
  ] as const) {
    assert.equal((await refused(name, args)).error, 'no_garden');
  }
  assert.equal((await refusedChange(THYME_TO_ROUND_EAST)).error, 'no_garden');
});

test('a failure of the server does not tell its text to the client', async () => {
  mock.method(store, 'read', () => {
    throw new Error('disk secret');
  });
  const printed = mock.method(console, 'error', () => undefined);
  const { error, message } = await refused('read_garden', {});
  assert.equal(error, 'internal');
  assert.doesNotMatch(message, /secret/);
  assert.match(String(printed.mock.calls[0]?.arguments[0]), /disk secret/);
});

test('a failure that comes later, while the forecast is awaited, does not tell its text either', async () => {
  await reopenWithWeather(() => Promise.reject(new Error('disk secret')));
  const printed = mock.method(console, 'error', () => undefined);
  const { error, message } = await refused('read_weather', {});
  assert.equal(error, 'internal');
  assert.doesNotMatch(message, /secret/);
  assert.match(String(printed.mock.calls[0]?.arguments[0]), /disk secret/);
});

test('the schema of an operation explains the fields of a garden', async () => {
  const { tools } = await client.listTools();
  const schema = JSON.stringify(tools.find(({ name }) => name === 'change_garden')?.inputSchema);
  for (const text of [
    /Centimetres/,
    /growing to the east/,
    /2027-04-15/,
    /clockwise/,
    /Bulgarian/,
    /Markdown in Bulgarian, from 1 to 200,000 characters\./,
    /What was seen, done or picked in the garden\./,
  ]) {
    assert.match(schema, text);
  }
});

test('the site closes while a client still listens', async () => {
  const listening = clientOf('auto');
  await connect(listening);
  await listening.listen({ toolsListChanged: true });
  const closed = new Promise((resolve) => server.close(resolve)).then(() => 'closed');
  const late = new Promise((resolve) => setTimeout(resolve, 3000, 'still open').unref());
  assert.equal(await Promise.race([closed, late]), 'closed');
  await listening.close();
});

test('days are read for at most 92 of them and not backwards', async () => {
  await ask('read_days', { from: '2027-04-01', to: '2027-07-01' });
  const refusalOf = async (tool: string, from: string, to: string) => {
    const { error, errors } = await refused(tool, { from, to });
    assert.equal(error, 'invalid_arguments');
    return errors.map(({ at, text }) => `${at}: ${text}`).join();
  };
  assert.match(await refusalOf('read_days', '2027-04-01', '2027-07-02'), /^to: .*92/);
  for (const tool of ['read_days', 'read_plantings']) {
    assert.match(await refusalOf(tool, '2027-04-02', '2027-04-01'), /^to: .*before/);
    assert.match(await refusalOf(tool, '2027-02-29', '2027-03-01'), /^from: .*exists/);
  }
});

test('arguments outside their limits are refused with their names', async () => {
  // The day of the tick below is wrong because it does not exist, and not because it is to come.
  fixToday();
  for (const [name, args, at] of [
    ['list_changes', { limit: 101 }, 'limit'],
    ['undo_change', {}, 'number'],
    ['read_garden', { bed: 'crate-1' }, 'arguments'],
    ['read_note', {}, 'id'],
    ['read_note', { id: 'plan-2027', next: '1-0' }, 'arguments'],
    ['read_journal', { year: 1999 }, 'year'],
    ['read_journal', { year: 1999.9999999 }, 'year'],
    ['read_journal', { year: 2027.5 }, 'year'],
    ['read_journal', { year: 2200.0000001 }, 'year'],
    ['read_journal', { year: 2201 }, 'year'],
    ['read_journal', { year: '2027' }, 'year'],
    ['read_journal', { variety: 'tomato-dawn' }, 'arguments'],
    ['read_weather', { day: '2027-04-15' }, 'arguments'],
    ['tick_work', { done: true }, 'work'],
    ['tick_work', { work: 'thyme:plant' }, 'done'],
    ['tick_work', { work: 'thyme:plant', done: true, day: '2026-02-29' }, 'day'],
    ['change_garden', { summary: 'Промяна.', operations: [] }, 'operations'],
    [
      'change_garden',
      { summary: 'Промяна.', operations: Array(201).fill(THYME_TO_ROUND_EAST) },
      'operations',
    ],
  ] as const) {
    const { errors } = await refused(name, args);
    assert.deepEqual(
      errors.map((one) => one.at),
      [at],
    );
  }
});
