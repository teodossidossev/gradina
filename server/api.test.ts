import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import {
  request,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type Server,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test, type TestContext } from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { Garden } from '../shared/garden.ts';
import type { Tick } from '../shared/works.ts';
import { nightlyCopies, type Copies } from './copies.ts';
import { siteServer } from './http.ts';
import { openStore, type Store } from './store.ts';

const SAMPLE = JSON.parse(
  readFileSync(new URL('../samples/garden.json', import.meta.url), 'utf8'),
) as Garden;

const TAILNET = 'garden.example.ts.net';
const WHO = { login: null, name: 'този компютър' };
const JSON_BODY = { 'content-type': 'application/json' };
const OWNER = {
  host: TAILNET,
  'tailscale-user-login': 'owner@example.com',
  'tailscale-user-name': '=?utf-8?q?=D0=98=D0=BC=D0=B5?=',
};
const GUEST = { ...OWNER, 'tailscale-user-login': 'guest@example.com' };

let folder: string;
let store: Store;
// Another process with the same file, as the command is.
let other: Store;
let copies: Copies;
let server: Server;

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'gradina-'));
  store = openStore(folder);
  other = openStore(folder);
  copies = nightlyCopies({
    data: folder,
    folder: join(folder, 'copies'),
    now: () => new Date(2027, 3, 15, 12),
  });
  server = siteServer({
    web: folder,
    store,
    hosts: [TAILNET],
    owners: ['owner@example.com'],
    health: () => ({ commit: '0a1b2c3', copy: copies.newest() }),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
});

afterEach(async () => {
  if (server.listening) {
    await closed();
  }
  store.close();
  other.close();
  rmSync(folder, { recursive: true });
});

const closed = () => new Promise((resolve) => server.close(resolve));

const importSample = () => other.importGarden(SAMPLE, { who: WHO, replace: false });

const moveThyme = (bed: string, by = other) =>
  by.change([{ do: 'change', list: 'plantings', id: 'thyme', fields: { bed } }], {
    who: { login: 'owner@example.com', name: 'Owner' },
    via: 'mcp',
    summary: 'Мащерката е преместена.',
  });

// Not `fetch`, because that one does not let a caller choose the `Host`.
function open(
  method: string,
  path: string,
  headers: OutgoingHttpHeaders = {},
  body = '',
): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const { port } = server.address() as AddressInfo;
    request({ host: '127.0.0.1', port, method, path, headers: { host: 'localhost', ...headers } })
      .on('response', resolve)
      .on('error', reject)
      .end(body);
  });
}

interface Answer {
  status: number | undefined;
  headers: IncomingHttpHeaders;
  body: unknown;
}

async function ask(...args: Parameters<typeof open>): Promise<Answer> {
  const response = await open(...args);
  const chunks: Buffer[] = await response.toArray();
  const { statusCode: status, headers } = response;
  const text = Buffer.concat(chunks).toString();
  return { status, headers, body: status === 204 ? text : JSON.parse(text) };
}

const undo = (number: number | string, headers: OutgoingHttpHeaders = {}, body = '{}') =>
  ask('POST', `/api/changes/${number}/undo`, { ...JSON_BODY, ...headers }, body);

const pathOf = (work: string) => `/api/ticks/${encodeURIComponent(work)}`;

const tick = (work: string, body: unknown, headers: OutgoingHttpHeaders = {}) =>
  ask('PUT', pathOf(work), { ...JSON_BODY, ...headers }, JSON.stringify(body));

const untick = (work: string, headers: OutgoingHttpHeaders = {}) =>
  ask('DELETE', pathOf(work), headers);

const wish = (crop: string, body: unknown, headers: OutgoingHttpHeaders = {}) =>
  ask('PUT', `/api/crops/${crop}/wish`, { ...JSON_BODY, ...headers }, JSON.stringify(body));

const wishOf = (id: string) => store.read().garden?.crops.find((crop) => crop.id === id)?.wishKg;

const ticks = async () => ((await ask('GET', '/api/garden')).body as { ticks: Tick[] }).ticks;

// A tick of a later day than today is refused, so the days of a test need a today of their own. The
// end of the test gives the clock back.
const fixToday = (context: TestContext) =>
  context.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-04-14T12:00:00Z') });

const eventOf = (version: number) => `event: change\ndata: {"version":${version}}`;

async function statusAndError(answer: Promise<Answer>) {
  const { status, body } = await answer;
  return [status, (body as { error?: string }).error];
}

// What the line says until it has said this many events or comments.
async function said(line: IncomingMessage, parts: number): Promise<string[]> {
  let text = '';
  // Leaving the loop must not close the line.
  for await (const chunk of line.iterator({ destroyOnReturn: false })) {
    text += String(chunk);
    const complete = text.split('\n\n').slice(0, -1);
    if (complete.length >= parts) {
      return complete;
    }
  }
  return assert.fail(`the line ended after ${JSON.stringify(text)}`);
}

test('the garden is served as it was imported, with its version and the visitor', async () => {
  assert.deepEqual(await statusAndError(ask('GET', '/api/garden')), [404, 'no_garden']);
  importSample();
  const { status, headers, body } = await ask('GET', '/api/garden');
  assert.equal(status, 200);
  assert.equal(headers['cache-control'], 'no-store');
  assert.deepEqual(body, {
    garden: SAMPLE,
    version: 1,
    ticks: [],
    visitor: { name: 'този компютър', owner: true },
  });
  const guest = (await ask('GET', '/api/garden', GUEST)).body as { visitor: unknown };
  assert.deepEqual(guest.visitor, { name: 'Име', owner: false });
});

test('an undo answers with the new change, and the list shows both', async () => {
  importSample();
  const { change } = moveThyme('round-east');
  const { status, body } = await undo(2, OWNER);
  assert.equal(status, 200);
  assert.deepEqual(body, {
    number: 3,
    at: (body as { at: string }).at,
    who: { login: 'owner@example.com', name: 'Име' },
    via: 'site',
    summary: 'Върната е промяна 2.',
    undoes: 2,
    undone: null,
  });
  assert.deepEqual(store.read().garden, SAMPLE);
  const list = (await ask('GET', '/api/changes')).body as { changes: unknown[] };
  assert.deepEqual(list.changes.slice(0, 2), [body, { ...change, undone: 3 }]);
});

test('the list has the last hundred changes, the newest first', async () => {
  importSample();
  for (let number = 2; number <= 102; number++) {
    moveThyme(number % 2 === 0 ? 'round-east' : 'round-west');
  }
  const { changes } = (await ask('GET', '/api/changes')).body as { changes: { number: number }[] };
  assert.equal(changes.length, 100);
  assert.equal(changes[0]?.number, 102);
  assert.equal(changes[99]?.number, 3);
});

test('an undo that is refused says why, in Bulgarian, and names the later changes', async () => {
  importSample();
  moveThyme('round-east');
  moveThyme('round-west');
  const { status, body } = await undo(2);
  assert.equal(status, 409);
  const { error, text, later } = body as { error: string; text: string; later: number[] };
  assert.equal(error, 'changed_since');
  assert.match(text, /^[А-Я].*[а-я].*\.$/);
  assert.deepEqual(later, [3]);

  await undo(3);
  assert.deepEqual(await statusAndError(undo(3)), [409, 'already_undone']);

  const bed = { ...SAMPLE.beds[6], id: 'crate-3', x: 720 } as Garden['beds'][number];
  const by = { who: WHO, via: 'mcp', summary: 'Нова каса.' } as const;
  other.change([{ do: 'add', list: 'beds', item: bed }], by);
  other.change(
    [{ do: 'change', list: 'plantings', id: 'cut-lettuce', fields: { bed: 'crate-3' } }],
    by,
  );
  assert.deepEqual(await statusAndError(undo(5)), [409, 'breaks_rules']);
});

test('a number that no change has is not found', async () => {
  importSample();
  for (const number of ['2', '0', '-1', '1.5', 'one', '1e0', '99999999999999999999']) {
    assert.deepEqual(await statusAndError(undo(number)), [404, 'not_found'], number);
  }
});

test('only an owner on the own page may undo', async () => {
  importSample();
  moveThyme('round-east');
  const page = { origin: `https://${TAILNET}` };
  const refused: [string, OutgoingHttpHeaders][] = [
    ['another login', { ...GUEST, ...page }],
    ['a foreign origin', { ...OWNER, origin: 'https://evil.example' }],
    ['a foreign origin on this computer', { origin: 'http://localhost:4000' }],
    ['a form', { ...OWNER, ...page, 'content-type': 'text/plain' }],
    ['no login under a name of the settings', { host: TAILNET }],
    ['a proxy without a login', { 'x-forwarded-for': '192.0.2.1' }],
    ['a foreign host', { ...OWNER, host: 'evil.example' }],
  ];
  for (const [name, headers] of refused) {
    assert.deepEqual(await statusAndError(undo(2, headers)), [403, 'forbidden'], name);
  }
  assert.equal(store.read().version, 2);
  assert.equal((await undo(2, { ...OWNER, ...page })).status, 200);
});

test('nobody without a name reads the garden', async () => {
  importSample();
  for (const headers of [{ host: TAILNET }, { 'x-forwarded-for': '192.0.2.1' }]) {
    for (const path of ['/api/garden', '/api/changes', '/api/events', '/api/health']) {
      assert.deepEqual(await statusAndError(ask('GET', path, headers)), [403, 'forbidden'], path);
    }
  }
});

test('a body that is empty, broken or too large is refused', async () => {
  importSample();
  assert.deepEqual(await statusAndError(undo(1, {}, '')), [400, 'bad_request']);
  assert.deepEqual(await statusAndError(undo(1, {}, '{"a":')), [400, 'bad_request']);
  const large = JSON.stringify('x'.repeat(2_000_000));
  assert.deepEqual(await statusAndError(undo(1, {}, large)), [413, 'too_large']);
  assert.equal(store.read().version, 1);
});

test('an address or a method that the API does not have is not found', async () => {
  importSample();
  for (const [method, path] of [
    ['GET', '/api/none'],
    ['POST', '/api/garden'],
    ['DELETE', '/api/changes'],
    ['GET', '/api/changes/1/undo'],
    ['GET', '/api/ticks/thyme%3Aplant'],
    ['POST', '/api/ticks/thyme%3Aplant'],
    ['DELETE', '/api/ticks'],
  ] as const) {
    assert.deepEqual(await statusAndError(ask(method, path)), [404, 'not_found'], path);
  }
});

test('a visitor who is no owner ticks and takes a tick away, but does not change the garden', async (t) => {
  fixToday(t);
  importSample();
  const page = { ...GUEST, origin: `https://${TAILNET}` };
  const { status, headers, body } = await tick('thyme:plant', { day: '2026-04-12' }, page);
  assert.equal(status, 200);
  assert.equal(headers['cache-control'], 'no-store');
  assert.deepEqual(body, { work: 'thyme:plant', day: '2026-04-12', who: 'Име' });
  await tick('hail-net', { day: '2026-04-11' });
  assert.deepEqual(await ticks(), [
    { work: 'hail-net', day: '2026-04-11', who: 'този компютър' },
    { work: 'thyme:plant', day: '2026-04-12', who: 'Име' },
  ]);

  assert.deepEqual(await statusAndError(undo(1, page)), [403, 'forbidden']);
  assert.equal(store.read().version, 1);

  const removed = await untick('thyme:plant', page);
  assert.deepEqual([removed.status, removed.body], [204, '']);
  assert.equal((await ticks()).length, 1);
  assert.equal((await untick('thyme:plant', page)).status, 204);
});

test('a tick of a visitor without a display name tells nobody the login', async (t) => {
  fixToday(t);
  importSample();
  const login = 'guest@example.com';
  const unnamed = { host: TAILNET, 'tailscale-user-login': login };
  const done = { work: 'thyme:plant', day: '2026-04-12', who: 'без име' };
  assert.deepEqual((await tick('thyme:plant', { day: '2026-04-12' }, unnamed)).body, done);
  assert.deepEqual(await ticks(), [done]);
  const { body } = await ask('GET', '/api/garden', OWNER);
  assert.equal(JSON.stringify(body).includes(login), false);
});

test('a later tick of the same work takes the place of the earlier', async (t) => {
  fixToday(t);
  importSample();
  await tick('thyme:plant', { day: '2026-04-12' }, OWNER);
  await tick('thyme:plant', { day: '2026-04-10' });
  assert.deepEqual(await ticks(), [
    { work: 'thyme:plant', day: '2026-04-10', who: 'този компютър' },
  ]);
});

test('a tick needs the own page, a known host and a name, and its body has to be JSON', async () => {
  importSample();
  store.tick('hail-net', '2026-04-11', WHO);
  const foreign: [string, OutgoingHttpHeaders][] = [
    ['a foreign origin', { ...GUEST, origin: 'https://evil.example' }],
    ['a foreign origin for an owner', { ...OWNER, origin: 'https://evil.example' }],
    ['a foreign origin on this computer', { origin: 'http://localhost:4000' }],
    ['no login under a name of the settings', { host: TAILNET }],
    ['a proxy without a login', { 'x-forwarded-for': '192.0.2.1' }],
    ['a foreign host', { ...GUEST, host: 'evil.example' }],
  ];
  for (const [name, headers] of foreign) {
    const refusal = [403, 'forbidden'];
    assert.deepEqual(await statusAndError(tick('thyme:plant', {}, headers)), refusal, name);
    assert.deepEqual(await statusAndError(untick('hail-net', headers)), refusal, name);
  }
  const form = { ...GUEST, 'content-type': 'text/plain' };
  assert.deepEqual(await statusAndError(tick('thyme:plant', {}, form)), [403, 'forbidden']);
  assert.deepEqual(
    (await ticks()).map(({ work }) => work),
    ['hail-net'],
  );
});

test('a work that the garden does not have is not found, and neither is one without a garden', async () => {
  const notFound = async (path: string) => {
    for (const answer of [ask('PUT', path, JSON_BODY, '{}'), ask('DELETE', path)]) {
      assert.deepEqual(await statusAndError(answer), [404, 'not_found'], path);
    }
  };
  await notFound(pathOf('thyme:plant'));
  importSample();
  await notFound(pathOf('thyme'));
  await notFound(pathOf('thyme/plant'));
  await notFound('/api/ticks/thyme/plant');
  await notFound('/api/ticks/');
  // These cannot be decoded.
  await notFound('/api/ticks/%');
  await notFound('/api/ticks/thyme%3aplant%ff');
  assert.equal((await ask('PUT', '/api/ticks/thyme%3aplant', JSON_BODY, '{}')).status, 200);

  const by = { who: WHO, via: 'mcp', summary: 'Без мащерка.' } as const;
  other.change([{ do: 'remove', list: 'plantings', id: 'thyme' }], by);
  await notFound(pathOf('thyme:plant'));
  assert.deepEqual(await ticks(), []);
});

test('a tick with a body of another form is refused', async () => {
  importSample();
  for (const body of [
    '',
    '{"day":',
    'null',
    '[]',
    '"2026-04-12"',
    '{"day":null}',
    '{"day":20260412}',
    '{"day":""}',
    '{"day":"2026-02-29"}',
    '{"day":"2026-04-12T08:00"}',
    '{"day":"2026-04-12","who":"Друг"}',
  ]) {
    const answer = ask('PUT', pathOf('thyme:plant'), JSON_BODY, body);
    assert.deepEqual(await statusAndError(answer), [400, 'bad_request'], body);
  }
  const large = tick('thyme:plant', { day: 'x'.repeat(2_000_000) });
  assert.deepEqual(await statusAndError(large), [413, 'too_large']);
  assert.deepEqual(await ticks(), []);
});

test('a tick without a day is of today where the server stands, and none is of a later day', async (t) => {
  const { TZ } = process.env;
  t.after(() => {
    if (TZ === undefined) {
      delete process.env['TZ'];
    } else {
      process.env['TZ'] = TZ;
    }
  });
  importSample();
  fixToday(t);
  process.env['TZ'] = 'Pacific/Kiritimati';
  const today = { work: 'thyme:plant', day: '2027-04-15', who: 'този компютър' };
  assert.deepEqual((await tick('thyme:plant', {})).body, today);
  const refused = await statusAndError(tick('thyme:plant', { day: '2027-04-16' }));
  assert.deepEqual(refused, [400, 'bad_request']);
  assert.deepEqual(await ticks(), [today]);
  assert.equal((await tick('hail-net', { day: '2027-04-15' })).status, 200);
});

test('a wish of an owner is a change by the site, and an undo gives the old one back', async () => {
  importSample();
  const page = { ...OWNER, origin: `https://${TAILNET}` };
  const { status, headers, body } = await wish('tomato', { kg: 45 }, page);
  assert.equal(status, 200);
  assert.equal(headers['cache-control'], 'no-store');
  assert.deepEqual(body, {
    number: 2,
    at: (body as { at: string }).at,
    who: { login: 'owner@example.com', name: 'Име' },
    via: 'site',
    summary: 'Домат: искаме 45 кг.',
    undoes: null,
    undone: null,
  });
  assert.equal(wishOf('tomato'), 45);
  assert.equal((await undo(2, page)).status, 200);
  assert.deepEqual(store.read().garden, SAMPLE);
});

test('a wish is taken away with null, and an undo gives it back', async () => {
  importSample();
  const { status, body } = await wish('tomato', { kg: null });
  assert.equal(status, 200);
  assert.equal((body as { summary: string }).summary, 'Домат: без желание.');
  assert.equal(wishOf('tomato'), null);
  assert.equal((await undo(2)).status, 200);
  assert.equal(wishOf('tomato'), 60);
});

test('the summary of a wish has a decimal comma, at most two decimals and plain spaces', async () => {
  importSample();
  for (const [kg, words] of [
    [2.5, '2,5'],
    [2.555, '2,56'],
    [0.01, '0,01'],
    [10_000, '10 000'],
  ] as const) {
    const { body } = await wish('tomato', { kg });
    assert.equal((body as { summary: string }).summary, `Домат: искаме ${words} кг.`);
    assert.equal(wishOf('tomato'), kg);
  }
});

test('a wish that the garden has already makes no change', async () => {
  importSample();
  // The pepper has no such field, which is the same as null.
  for (const [crop, kg] of [
    ['tomato', 60],
    ['pepper', null],
  ] as const) {
    const { status, body } = await wish(crop, { kg });
    assert.deepEqual([status, body], [204, ''], crop);
  }
  assert.equal(store.read().version, 1);
});

test('a wish that another process writes in the last moment makes no second change', async (t) => {
  importSample();
  const { read } = store;
  t.mock.method(store, 'read', () => {
    const before = read.call(store);
    other.change([{ do: 'change', list: 'crops', id: 'tomato', fields: { wishKg: 45 } }], {
      who: WHO,
      via: 'mcp',
      summary: 'Домат: искаме 45 кг.',
    });
    return before;
  });
  assert.equal((await wish('tomato', { kg: 45 })).status, 204);
  assert.equal(other.read().version, 2);
});

test('a wish finds no garden when another process takes it away in the last moment', async (t) => {
  importSample();
  const { read } = store;
  t.mock.method(store, 'read', () => {
    const before = read.call(store);
    other.undo(1, { who: WHO, via: 'mcp' });
    return before;
  });
  assert.deepEqual(await statusAndError(wish('tomato', { kg: 45 })), [404, 'no_garden']);
  assert.deepEqual(other.read(), { garden: null, version: 2, ticks: [] });
});

test('an undo tells how much is wanted of a crop after it, when it is asked for one', async () => {
  importSample();
  // Another owner writes 50 just before the 45 of this page, which knows only the 60.
  await wish('tomato', { kg: 50 }, OWNER);
  await wish('tomato', { kg: 45 });
  const { status, body } = await undo(3, {}, '{"crop":"tomato"}');
  assert.equal(status, 200);
  assert.deepEqual(body, { ...store.changes(1)[0], wishKg: 50 });

  await wish('pepper', { kg: 5 });
  const none = (await undo(5, {}, '{"crop":"pepper"}')).body as { wishKg: unknown };
  assert.equal(none.wishKg, null);
});

test('a wish for a crop that is not there is not found, and neither is one without a garden', async (t) => {
  assert.deepEqual(await statusAndError(wish('tomato', { kg: 45 })), [404, 'no_garden']);
  importSample();
  for (const crop of ['none', '%', 'tomato%ff', 'tomato/more']) {
    assert.deepEqual(await statusAndError(wish(crop, { kg: 45 })), [404, 'not_found'], crop);
  }
  for (const method of ['GET', 'POST', 'DELETE']) {
    const answer = ask(method, '/api/crops/tomato/wish', JSON_BODY);
    assert.deepEqual(await statusAndError(answer), [404, 'not_found'], method);
  }
  assert.equal(store.read().version, 1);

  // Another process takes the crop away between the question for it and the change.
  const { read } = store;
  t.mock.method(store, 'read', () => {
    const before = read.call(store);
    const without = SAMPLE.crops.filter(({ id }) => id !== 'onion');
    const varieties = SAMPLE.varieties.filter(({ crop }) => crop !== 'onion');
    const sorts = new Set(varieties.map(({ id }) => id));
    const plantings = SAMPLE.plantings.filter(({ variety }) => sorts.has(variety));
    const garden = { ...SAMPLE, crops: without, varieties, plantings };
    other.importGarden(garden, { who: WHO, replace: true });
    return before;
  });
  assert.deepEqual(await statusAndError(wish('onion', { kg: 45 })), [404, 'not_found']);
  assert.equal(other.read().version, 2);
});

test('a wish with a body of another form or outside the limits is refused', async () => {
  importSample();
  for (const body of [
    '',
    '{"kg":',
    'null',
    '[]',
    '45',
    '{}',
    '{"kg":"45"}',
    '{"kg":45,"crop":"onion"}',
    '{"kg":0}',
    '{"kg":-1}',
    '{"kg":0.0099999}',
    '{"kg":10000.0000001}',
    '{"kg":10001}',
    '{"kg":1e999}',
  ]) {
    const answer = ask('PUT', '/api/crops/tomato/wish', JSON_BODY, body);
    assert.deepEqual(await statusAndError(answer), [400, 'bad_request'], body);
  }
  const large = wish('tomato', { kg: 'x'.repeat(2_000_000) });
  assert.deepEqual(await statusAndError(large), [413, 'too_large']);
  assert.equal(store.read().version, 1);
});

test('only an owner on the own page may write a wish', async () => {
  importSample();
  const page = { origin: `https://${TAILNET}` };
  const refused: [string, OutgoingHttpHeaders][] = [
    ['another login', { ...GUEST, ...page }],
    ['a foreign origin', { ...OWNER, origin: 'https://evil.example' }],
    ['a foreign origin on this computer', { origin: 'http://localhost:4000' }],
    ['a form', { ...OWNER, ...page, 'content-type': 'text/plain' }],
  ];
  for (const [name, headers] of refused) {
    const answer = await statusAndError(wish('tomato', { kg: 45 }, headers));
    assert.deepEqual(answer, [403, 'forbidden'], name);
  }
  assert.equal(store.read().version, 1);
});

test('an unexpected failure goes to the log and not to the visitor', async (t) => {
  const log = t.mock.method(console, 'error', () => undefined);
  t.mock.method(store, 'read', () => {
    throw new Error('the disk is full');
  });
  const { status, body } = await ask('GET', '/api/garden');
  assert.equal(status, 500);
  assert.deepEqual(body, { error: 'internal' });
  assert.match(String(log.mock.calls[0]?.arguments[0]), /the disk is full/);
});

test('a listening page hears of the change of another process within two seconds', async () => {
  importSample();
  const line = await open('GET', '/api/events');
  assert.equal(line.headers['content-type'], 'text/event-stream; charset=utf-8');
  assert.equal(line.headers['cache-control'], 'no-store');
  const start = performance.now();
  moveThyme('round-east');
  assert.deepEqual(await said(line, 1), [eventOf(2)]);
  assert.ok(performance.now() - start < 2000);
});

test('changes of another process that come at once are each told, in order', async () => {
  importSample();
  const line = await open('GET', '/api/events');
  moveThyme('round-east');
  moveThyme('round-west');
  moveThyme('round-east');
  assert.deepEqual(await said(line, 3), [eventOf(2), eventOf(3), eventOf(4)]);
});

test('an undo on the site does not hide a change of another process just before it', async () => {
  importSample();
  moveThyme('round-east');
  const line = await open('GET', '/api/events');
  const by = { who: WHO, via: 'mcp', summary: 'Друго име.' } as const;
  other.change([{ do: 'garden', fields: { name: 'Друга градина' } }], by);
  assert.equal((await undo(2)).status, 200);
  assert.deepEqual(await said(line, 2), [eventOf(3), eventOf(4)]);
});

test('a change that the server itself makes in its store is told, once', async () => {
  importSample();
  const line = await open('GET', '/api/events');
  moveThyme('round-east', store);
  assert.deepEqual(await said(line, 1), [eventOf(2)]);
  moveThyme('round-west');
  moveThyme('round-east', store);
  assert.deepEqual(await said(line, 2), [eventOf(3), eventOf(4)]);
  moveThyme('round-west');
  assert.deepEqual(await said(line, 1), [eventOf(5)]);
});

test('a page that begins to listen hears only of the changes after that', async () => {
  importSample();
  const first = await open('GET', '/api/events');
  moveThyme('round-east');
  const second = await open('GET', '/api/events');
  moveThyme('round-west');
  assert.deepEqual(await said(first, 2), [eventOf(2), eventOf(3)]);
  assert.deepEqual(await said(second, 1), [eventOf(3)]);
});

test('every listening page hears of an undo, once', async () => {
  importSample();
  moveThyme('round-east');
  const lines = [await open('GET', '/api/events'), await open('GET', '/api/events')];
  await undo(2);
  await undo(3);
  for (const line of lines) {
    assert.deepEqual(await said(line, 2), [eventOf(3), eventOf(4)]);
  }
});

test('a listening page hears of a tick, of one in its place and of its removal', async (t) => {
  fixToday(t);
  importSample();
  const line = await open('GET', '/api/events');
  await tick('thyme:plant', { day: '2026-04-12' });
  assert.deepEqual(await said(line, 1), [eventOf(1)]);
  await tick('thyme:plant', { day: '2026-04-11' });
  assert.deepEqual(await said(line, 1), [eventOf(1)]);
  await untick('thyme:plant');
  assert.deepEqual(await said(line, 1), [eventOf(1)]);
  // There was none, so nothing is told before the next change.
  await untick('thyme:plant');
  moveThyme('round-east', store);
  assert.deepEqual(await said(line, 1), [eventOf(2)]);
});

test('a listening page hears of a tick through MCP', async () => {
  importSample();
  const { port } = server.address() as AddressInfo;
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)));
  try {
    const line = await open('GET', '/api/events');
    await client.callTool({ name: 'tick_work', arguments: { work: 'hail-net', done: true } });
    assert.deepEqual(await said(line, 1), [eventOf(1)]);
    await client.callTool({ name: 'tick_work', arguments: { work: 'hail-net', done: false } });
    assert.deepEqual(await said(line, 1), [eventOf(1)]);
  } finally {
    await client.close();
  }
});

test('a listening page hears of the tick of another process within two seconds', async () => {
  importSample();
  const line = await open('GET', '/api/events');
  for (const action of [
    () => other.tick('thyme:plant', '2026-04-12', WHO),
    () => other.tick('thyme:plant', '2026-04-11', WHO),
    () => other.untick('thyme:plant'),
  ]) {
    const start = performance.now();
    action();
    assert.deepEqual(await said(line, 1), [eventOf(1)]);
    assert.ok(performance.now() - start < 2000);
  }
});

test('a change of the garden is told once, also after a tick and beside one', async () => {
  importSample();
  store.tick('hail-net', '2026-04-12', WHO);
  const line = await open('GET', '/api/events');
  // The ticks from before the line opened are not told.
  moveThyme('round-east', store);
  assert.deepEqual(await said(line, 1), [eventOf(2)]);
  other.tick('thyme:plant', '2026-04-12', WHO);
  moveThyme('round-west');
  // The change by its number, and then the tick with the same one.
  assert.deepEqual(await said(line, 2), [eventOf(3), eventOf(3)]);
  moveThyme('round-east');
  assert.deepEqual(await said(line, 1), [eventOf(4)]);
});

test('a tick on the site does not hide a change of another process just before it', async (t) => {
  fixToday(t);
  importSample();
  const line = await open('GET', '/api/events');
  moveThyme('round-east');
  await tick('thyme:plant', { day: '2026-04-12' });
  assert.deepEqual(await said(line, 2), [eventOf(2), eventOf(2)]);
  moveThyme('round-west');
  assert.deepEqual(await said(line, 1), [eventOf(3)]);
});

test('a tick is written and answered though the open lines cannot be told, and is told later', async (t) => {
  fixToday(t);
  importSample();
  const line = await open('GET', '/api/events');
  const log = t.mock.method(console, 'error', () => undefined);
  const mark = t.mock.method(store, 'tickMark', () => {
    throw new Error('the disk is busy');
  });
  assert.equal((await tick('thyme:plant', { day: '2026-04-12' })).status, 200);
  assert.match(String(log.mock.calls[0]?.arguments[0]), /the disk is busy/);
  mark.mock.restore();
  assert.deepEqual(await said(line, 1), [eventOf(1)]);
});

test('a comment every 25 seconds keeps a quiet line open', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const line = await open('GET', '/api/events');
  t.mock.timers.tick(25_000);
  t.mock.timers.tick(25_000);
  for (const comment of await said(line, 2)) {
    assert.match(comment, /^:/);
  }
});

test('the health check tells the commit and the newest try of a copy', async (t) => {
  t.after(() => copies.stop());
  const health = async () => (await ask('GET', '/api/health')).body;
  importSample();
  assert.deepEqual(await health(), { ok: true, commit: '0a1b2c3', copy: null });
  copies.start();
  assert.deepEqual(await health(), {
    ok: true,
    commit: '0a1b2c3',
    copy: { day: '2027-04-15', ok: true },
  });
});

test('copies that cannot be written are told, and the site still answers', async (t) => {
  t.after(() => copies.stop());
  t.mock.method(console, 'error', () => undefined);
  importSample();
  // In the place of the folder stands a file.
  writeFileSync(join(folder, 'copies'), '');
  copies.start();
  assert.deepEqual((await ask('GET', '/api/health')).body, {
    ok: true,
    commit: '0a1b2c3',
    copy: { day: '2027-04-15', ok: false },
  });
  assert.equal((await ask('GET', '/api/garden')).status, 200);
});

test('the file is asked only while somebody listens', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const asked = t.mock.method(store, 'dataVersion');
  t.mock.timers.tick(5_000);
  assert.equal(asked.mock.callCount(), 0);

  const line = await open('GET', '/api/events');
  const atStart = asked.mock.callCount();
  t.mock.timers.tick(3_000);
  assert.equal(asked.mock.callCount(), atStart + 3);

  line.destroy();
  // The server learns over the network that the line is gone, so the polls end a moment later.
  let more = Infinity;
  for (let tries = 0; more > 0 && tries < 40; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    const before = asked.mock.callCount();
    t.mock.timers.tick(1_000);
    more = asked.mock.callCount() - before;
  }
  assert.equal(more, 0);
});

test('closing the server ends the open lines', async () => {
  const line = await open('GET', '/api/events');
  const ended = line.toArray();
  await closed();
  assert.deepEqual(await ended, []);
});
