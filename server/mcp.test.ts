import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { request, type OutgoingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { Garden } from '../shared/garden.ts';
import { siteServer } from './http.ts';
import { openStore, type Store } from './store.ts';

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
  server = siteServer({ web: folder, store, hosts: [TAILNET], owners: ['owner@example.com'] });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  client = clientOf('legacy');
  await connect(client);
});

afterEach(async () => {
  mock.reset();
  await client.close();
  await new Promise((resolve) => server.close(resolve));
  store.close();
  rmSync(folder, { recursive: true });
});

const clientOf = (mode: 'legacy' | 'auto') =>
  new Client({ name: 'test', version: '1.0.0' }, { versionNegotiation: { mode } });

const connect = (one: Client) =>
  one.connect(new StreamableHTTPClientTransport(new URL(`${address}/mcp`)));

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

test('a client of either protocol finds the seven tools and the instructions', async () => {
  for (const mode of ['legacy', 'auto'] as const) {
    const one = clientOf(mode);
    await connect(one);
    const { tools } = await one.listTools();
    assert.deepEqual(tools.map(({ name }) => name).sort(), [
      'change_garden',
      'list_changes',
      'read_days',
      'read_garden',
      'read_note',
      'read_plantings',
      'undo_change',
    ]);
    const instructions = one.getInstructions() ?? '';
    assert.match(instructions, /try_only/);
    assert.match(instructions, /plan of a year, are\s+notes: read_garden names them/);
    assert.ok(instructions.split(/\s+/).length <= 170, instructions);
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
  crops: { id: string; name: string; varieties: { id: string; name: string }[] }[];
  years: Record<string, number>;
  notes: { id: string; title: string; year: number; length: number }[];
  version: number;
  today: string;
}

test('the ground is read with its beds, its crops and the number of plantings, but without these', async () => {
  const { crops, years, notes, version, today, ...ground } = await ask<Ground>('read_garden');
  const { name, area, frost, structures, beds } = SAMPLE;
  assert.deepEqual(ground, { name, area, frost, structures, beds });
  assert.equal(crops.length, 8);
  assert.deepEqual(crops[0], {
    id: 'tomato',
    name: 'Домат',
    varieties: [
      { id: 'tomato-dawn', name: 'Ранна зора' },
      { id: 'tomato-ember', name: 'Есенна жарава' },
    ],
  });
  assert.deepEqual(years, { '2027': 16 });
  const length = SAMPLE.notes[0]?.text.length;
  assert.deepEqual(notes, [{ id: 'plan-2027', title: 'План 2027', year: 2027, length }]);
  assert.equal(version, 1);
  assert.match(today, /^\d{4}-\d{2}-\d{2}$/);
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

test('today is the day where the server stands', async (context) => {
  const { TZ } = process.env;
  context.after(() => {
    if (TZ === undefined) {
      delete process.env['TZ'];
    } else {
      process.env['TZ'] = TZ;
    }
  });
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-04-14T12:00:00Z') });
  process.env['TZ'] = 'Pacific/Kiritimati';
  assert.equal((await ask<Ground>('read_garden')).today, '2027-04-15');
  process.env['TZ'] = 'Pacific/Niue';
  assert.equal((await ask<Ground>('read_garden')).today, '2027-04-14');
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
      day: '2027-03-15',
      kind: 'sow_seedlings',
      planting: 'late-tomatoes',
      count: 8,
      ...tomato,
      bed: 'Оранжерия запад',
    },
    {
      day: '2027-03-15',
      kind: 'sow_seedlings',
      planting: 'middle-tomato',
      count: 2,
      ...tomato,
      bed: 'Кръгла леха запад',
    },
    {
      day: '2027-03-15',
      kind: 'plant',
      planting: 'onions',
      count: 80,
      crop: 'Лук',
      variety: 'Златна глава',
      bed: 'Голямата леха',
    },
    {
      day: '2027-03-20',
      kind: 'sow_seedlings',
      planting: 'cucumbers',
      count: 6,
      crop: 'Краставица',
      variety: 'Зелена лоза',
      bed: 'Оранжерия изток',
    },
    {
      day: '2027-03-20',
      kind: 'sow',
      planting: 'spring-carrots',
      count: 200,
      crop: 'Морков',
      variety: 'Оранжев молив',
      bed: 'Голямата леха',
    },
    {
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
  assert.deepEqual(store.read(), { garden: SAMPLE, version: 1 });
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
  assert.deepEqual(store.read(), { garden: SAMPLE, version: 1 });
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
  importWith({ structures, beds, crops, varieties, notes });

  const pages = await pagesOf<Pick<Garden, 'structures' | 'beds'> & Ground>('read_garden');
  assert.ok(pages.length > 1);
  for (const page of pages) {
    assert.ok(page.structures.length <= 100);
    assert.ok(page.beds.length <= 100);
    assert.ok(page.crops.length <= 100);
    assert.ok(page.crops.flatMap((crop) => crop.varieties).length <= 100);
    assert.ok(page.notes.length <= 100);
  }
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

  interface Days {
    events: { planting: string }[];
    picked: { planting: string }[];
  }
  const planted = await pagesOf<Days>('read_days', { from: '2028-04-15', to: '2028-04-15' });
  assert.deepEqual(
    planted.flatMap(({ events }) => events.map(({ planting }) => planting)),
    all,
  );
  const picked = await pagesOf<Days>('read_days', { from: '2028-06-10', to: '2028-06-10' });
  assert.deepEqual(
    picked.map((page) => page.picked.length),
    [100, 100, 30],
  );
  assert.deepEqual(
    picked.flatMap((page) => page.picked.map(({ planting }) => planting)),
    all,
  );
});

test('a page of a garden that has changed since is refused, so that nothing is missed', async () => {
  importWith({ structures: copiesOf(101, SAMPLE.structures[0]), beds: [], plantings: [] });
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
        text: 'The garden has changed since that answer. Start the reading again without "next".',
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
  for (const [name, args, at] of [
    ['list_changes', { limit: 101 }, 'limit'],
    ['undo_change', {}, 'number'],
    ['read_garden', { bed: 'crate-1' }, 'arguments'],
    ['read_note', {}, 'id'],
    ['read_note', { id: 'plan-2027', next: '1-0' }, 'arguments'],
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
