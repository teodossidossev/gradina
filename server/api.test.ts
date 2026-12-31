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
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, test, type TestContext } from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { Garden, JournalEntry, Planting } from '../shared/garden.ts';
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
  await start();
});

async function start(topic?: string | null): Promise<void> {
  server = siteServer({
    web: folder,
    store,
    hosts: [TAILNET],
    owners: ['owner@example.com'],
    health: () => ({ commit: '0a1b2c3', copy: copies.newest() }),
    topic,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
}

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

const roots = (planting: string, body: unknown, headers: OutgoingHttpHeaders = {}) =>
  ask(
    'PUT',
    `/api/plantings/${planting}/count`,
    { ...JSON_BODY, ...headers },
    JSON.stringify(body),
  );

const removal = (planting: string, headers: OutgoingHttpHeaders = {}) =>
  ask('DELETE', `/api/plantings/${planting}`, { ...JSON_BODY, ...headers });

const plantingOf = (id: string) => store.read().garden?.plantings.find((one) => one.id === id);

const changeElsewhere = (id: string, fields: Partial<Omit<Planting, 'id'>>) =>
  other.change([{ do: 'change', list: 'plantings', id, fields }], {
    who: WHO,
    via: 'mcp',
    summary: 'Друго засаждане.',
  });

// An entry with all that the page sends for a new one.
const PICKED = {
  day: '2027-06-28',
  text: 'Набрах първите домати.',
  bed: 'greenhouse-west',
  crop: 'tomato',
  variety: 'tomato-dawn',
  kg: 2.5,
};

const PHOTO = `${'a'.repeat(64)}.jpg`;

const addEntry = (body: unknown, headers: OutgoingHttpHeaders = {}) =>
  ask('POST', '/api/journal', { ...JSON_BODY, ...headers }, JSON.stringify(body));

const correct = (entry: string, body: unknown, headers: OutgoingHttpHeaders = {}) =>
  ask('PATCH', `/api/journal/${entry}`, { ...JSON_BODY, ...headers }, JSON.stringify(body));

const removeEntry = (entry: string, headers: OutgoingHttpHeaders = {}) =>
  ask('DELETE', `/api/journal/${entry}`, { ...JSON_BODY, ...headers });

const entryOf = (id: string) => store.read().garden?.journal.find((one) => one.id === id);

const correctElsewhere = (id: string, fields: Partial<Omit<JournalEntry, 'id'>>) =>
  other.change([{ do: 'change', list: 'journal', id, fields }], {
    who: WHO,
    via: 'mcp',
    summary: 'Друг запис.',
  });

const summaryOf = ({ body }: Answer) => (body as { summary?: string }).summary;

type ChangeFrom = Parameters<Store['changeFrom']>;

// Another process writes once, as late as it can: after the site has read the garden, or else before
// the site takes the lock.
function atTheLastMoment(context: TestContext, write: () => void): void {
  let isWritten = false;
  const writeOnce = () => {
    if (!isWritten) {
      isWritten = true;
      write();
    }
  };
  const { read, changeFrom } = store;
  context.mock.method(store, 'read', () => {
    const before = read.call(store);
    writeOnce();
    return before;
  });
  context.mock.method(store, 'changeFrom', (...args: ChangeFrom) => {
    writeOnce();
    return changeFrom.apply(store, args);
  });
}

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

test('an owner gets the link to the reminders, and nobody else learns the topic', async () => {
  await closed();
  await start('made-up-topic');
  importSample();
  const visitorFor = async (headers?: OutgoingHttpHeaders) =>
    ((await ask('GET', '/api/garden', headers)).body as { visitor: unknown }).visitor;
  const reminders =
    'ntfy://ntfy.sh/made-up-topic?display=%D0%93%D1%80%D0%B0%D0%B4%D0%B8%D0%BD%D0%B0%D1%82%D0%B0';
  assert.deepEqual(await visitorFor(OWNER), { name: 'Име', owner: true, reminders });
  assert.deepEqual(await visitorFor(), { name: 'този компютър', owner: true, reminders });

  const guest = await ask('GET', '/api/garden', GUEST);
  assert.equal(guest.status, 200);
  assert.doesNotMatch(JSON.stringify(guest), /made-up-topic|ntfy|reminders/);
});

test('without a topic an owner gets no link to the reminders', async () => {
  importSample();
  const unset = await ask('GET', '/api/garden', OWNER);
  await closed();
  await start(null);
  const empty = await ask('GET', '/api/garden', OWNER);
  for (const { body } of [unset, empty]) {
    assert.deepEqual(body, {
      garden: SAMPLE,
      version: 1,
      ticks: [],
      visitor: { name: 'Име', owner: true },
    });
  }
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

test('other roots of a planting change its harvest and seedlings too, and an undo gives all back', async () => {
  importSample();
  const page = { ...OWNER, origin: `https://${TAILNET}` };
  const { status, headers, body } = await roots('early-tomatoes', { count: 9 }, page);
  assert.equal(status, 200);
  assert.equal(headers['cache-control'], 'no-store');
  assert.deepEqual(body, {
    number: 2,
    at: (body as { at: string }).at,
    who: { login: 'owner@example.com', name: 'Име' },
    via: 'site',
    summary: 'Домат Ранна зора, Оранжерия запад: 9 вместо 10 бр.',
    undoes: null,
    undone: null,
  });
  assert.deepEqual(plantingOf('early-tomatoes'), {
    ...SAMPLE.plantings.find(({ id }) => id === 'early-tomatoes'),
    count: 9,
    yieldKg: 27,
    seedlings: { sow: '2027-02-10', count: 13 },
  });

  const undone = await undo(2, page, '{"planting":"early-tomatoes"}');
  assert.equal(undone.status, 200);
  assert.deepEqual(undone.body, { ...store.changes(1)[0], count: 10 });
  assert.deepEqual(store.read().garden, SAMPLE);
});

test('seedlings stay as many as they are only when their own sowing is ticked', async () => {
  importSample();
  for (const work of ['early-tomatoes:plant', 'late-tomatoes:sow_seedlings']) {
    store.tick(work, '2027-02-11', WHO);
  }
  await roots('early-tomatoes', { count: 9 });
  assert.equal(plantingOf('early-tomatoes')?.seedlings?.count, 13);
  await undo(2);
  store.tick('early-tomatoes:sow_seedlings', '2027-02-11', WHO);
  await roots('early-tomatoes', { count: 9 });
  const { yieldKg, seedlings } = plantingOf('early-tomatoes')!;
  assert.deepEqual([yieldKg, seedlings?.count], [27, 14]);
});

test('other roots are counted from the planting as the last change left it', async () => {
  importSample();
  await roots('early-tomatoes', { count: 9 }, OWNER);
  await roots('early-tomatoes', { count: 8 });
  const { yieldKg, seedlings } = plantingOf('early-tomatoes')!;
  assert.deepEqual([yieldKg, seedlings?.count], [24, 12]);
  // The other owner has written the 9, which this page may not know.
  const { body } = await undo(3, {}, '{"planting":"early-tomatoes"}');
  assert.equal((body as { count: unknown }).count, 9);
});

test('a harvest is stored without rounding, and none is made up', async () => {
  importSample();
  assert.equal((await roots('onions', { count: 81 })).status, 200);
  const { yieldKg, seedlings } = plantingOf('onions')!;
  assert.deepEqual([yieldKg, seedlings], [9.1125, null]);

  changeElsewhere('peppers', { yieldKg: null });
  assert.equal((await roots('peppers', { count: 11 })).status, 200);
  assert.equal(plantingOf('peppers')?.yieldKg, null);
});

test('a root without a place is refused with its words, and nothing is written', async () => {
  importSample();
  const refusal = { error: 'no_place', text: 'Тук няма място за още един корен.', later: [] };
  for (const [planting, count] of [
    // Of the 80 onions, where four places are free. One more root than those is not made room for.
    ['onions', 85],
    ['onions', 10_000],
    ['early-tomatoes', 11],
    // On a ring of six, where nine have room one after the other.
    ['thyme', 9],
    ['middle-tomato', 2],
  ] as const) {
    const { status, body } = await roots(planting, { count });
    assert.deepEqual([status, body], [409, refusal], planting);
  }
  assert.deepEqual([store.read().version, store.read().garden], [1, SAMPLE]);
});

test('the onions fill their free places, get a new row for one more, and fill that at once', async () => {
  importSample();
  for (const count of [84, 85, 96]) {
    assert.equal((await roots('onions', { count })).status, 200, String(count));
  }
  assert.deepEqual([store.read().version, plantingOf('onions')?.count], [4, 96]);
  assert.deepEqual(await statusAndError(roots('onions', { count: 97 })), [409, 'no_place']);
  assert.equal(store.read().version, 4);
});

test('a root in a new row is saved with the row, and an undo takes both away', async () => {
  importSample();
  const { status, body } = await roots('peppers', { count: 13 });
  assert.equal(status, 200);
  assert.equal(
    (body as { summary: string }).summary,
    'Пипер Сладък рог, Оранжерия изток: 13 вместо 12 бр.',
  );
  const { count, layout, seedlings } = plantingOf('peppers')!;
  const before = SAMPLE.plantings.find(({ id }) => id === 'peppers')!;
  assert.deepEqual([count, seedlings?.count], [13, 17]);
  assert.deepEqual(layout, { ...before.layout, rows: 5 });

  const undone = await undo(2, {}, '{"planting":"peppers"}');
  assert.equal((undone.body as { count: unknown }).count, 12);
  assert.deepEqual(store.read().garden, SAMPLE);
});

test('one root less in a second change leaves the new row', async () => {
  importSample();
  await roots('peppers', { count: 13 });
  assert.equal((await roots('peppers', { count: 12 })).status, 200);
  const { count, layout } = plantingOf('peppers')!;
  assert.deepEqual([count, layout.kind === 'grid' && layout.rows], [12, 5]);
});

test('roots on a ring come one after the other, each as a change of its own', async () => {
  importSample();
  for (const [count, version] of [
    [7, 2],
    [8, 3],
    [9, 4],
  ] as const) {
    assert.equal((await roots('thyme', { count })).status, 200);
    assert.deepEqual([store.read().version, plantingOf('thyme')?.count], [version, count]);
  }
  assert.deepEqual(await statusAndError(roots('thyme', { count: 10 })), [409, 'no_place']);
  assert.deepEqual([store.read().version, plantingOf('thyme')?.count], [4, 9]);
});

test('a new row has no place in a bed that another process makes shorter in the last moment', async (t) => {
  importSample();
  atTheLastMoment(t, () =>
    other.change([{ do: 'change', list: 'beds', id: 'greenhouse-east', fields: { length: 459 } }], {
      who: WHO,
      via: 'mcp',
      summary: 'По-къса леха.',
    }),
  );
  assert.deepEqual(await statusAndError(roots('peppers', { count: 13 })), [409, 'no_place']);
  assert.deepEqual([other.read().version, plantingOf('peppers')?.count], [2, 12]);
});

test('a root that the rules of the garden refuse has no place either', async () => {
  importSample();
  // One more row, a little south of the bed, which has no plant yet.
  const { layout } = plantingOf('peppers')!;
  const fields = { layout: { ...layout, rows: 5, rowGap: 46 } } as Pick<Planting, 'layout'>;
  changeElsewhere('peppers', fields);
  const { status, body } = await roots('peppers', { count: 13 });
  assert.equal(status, 409);
  assert.equal((body as { text: string }).text, 'Тук няма място за още един корен.');
  assert.equal(store.read().version, 2);
});

test('the roots that a planting has already make no change', async () => {
  importSample();
  const { status, body } = await roots('thyme', { count: 6 });
  assert.deepEqual([status, body], [204, '']);
  assert.equal(store.read().version, 1);
});

test('a planting is taken away, and an undo brings it back in its place', async () => {
  importSample();
  const page = { ...OWNER, origin: `https://${TAILNET}` };
  const { status, headers, body } = await removal('middle-tomato', page);
  assert.equal(status, 200);
  assert.equal(headers['cache-control'], 'no-store');
  assert.deepEqual(body, {
    number: 2,
    at: (body as { at: string }).at,
    who: { login: 'owner@example.com', name: 'Име' },
    via: 'site',
    summary: 'Домат Есенна жарава, Кръгла леха запад: махнато от плана.',
    undoes: null,
    undone: null,
  });
  assert.equal(plantingOf('middle-tomato'), undefined);

  const undone = await undo(2, page, '{"crop":"tomato"}');
  assert.equal(undone.status, 200);
  assert.deepEqual(undone.body, { ...store.changes(1)[0], wishKg: 60 });
  assert.deepEqual(store.read().garden, SAMPLE);
});

test('an undo tells of a planting that is not there that it has no roots', async () => {
  importSample();
  await removal('thyme');
  await roots('peppers', { count: 11 });
  const { body } = await undo(3, {}, '{"planting":"thyme"}');
  assert.equal((body as { count: unknown }).count, null);
});

test('a planting that is not there is not found, and neither is one without a garden', async (t) => {
  const answers = async (planting: string) => [
    await statusAndError(roots(planting, { count: 5 })),
    await statusAndError(removal(planting)),
  ];
  const both = (error: string) => [
    [404, error],
    [404, error],
  ];
  assert.deepEqual(await answers('thyme'), both('no_garden'));
  importSample();
  // The last two cannot be decoded.
  for (const planting of ['none', 'tomato', '%', 'thyme%ff']) {
    assert.deepEqual(await answers(planting), both('not_found'), planting);
  }
  for (const [method, path] of [
    ['GET', '/api/plantings/thyme/count'],
    ['DELETE', '/api/plantings/thyme/count'],
    ['PUT', '/api/plantings/thyme'],
    ['DELETE', '/api/plantings'],
  ] as const) {
    const answer = ask(method, path, JSON_BODY);
    assert.deepEqual(await statusAndError(answer), [404, 'not_found'], `${method} ${path}`);
  }
  assert.equal(store.read().version, 1);

  const takeAway = () => {
    const by = { who: WHO, via: 'mcp', summary: 'Без мащерка.' } as const;
    other.change([{ do: 'remove', list: 'plantings', id: 'thyme' }], by);
  };
  atTheLastMoment(t, takeAway);
  assert.deepEqual(await statusAndError(roots('thyme', { count: 5 })), [404, 'not_found']);
  other.undo(2, { who: WHO, via: 'mcp' });
  atTheLastMoment(t, takeAway);
  assert.deepEqual(await statusAndError(removal('thyme')), [404, 'not_found']);
  assert.equal(other.read().version, 4);
});

test('other roots find no garden when another process takes it away in the last moment', async (t) => {
  importSample();
  atTheLastMoment(t, () => other.undo(1, { who: WHO, via: 'mcp' }));
  assert.deepEqual(await statusAndError(roots('thyme', { count: 5 })), [404, 'no_garden']);
});

test('other roots are counted from what another process writes in the last moment', async (t) => {
  importSample();
  const early = SAMPLE.plantings.find(({ id }) => id === 'early-tomatoes')!;
  const seedlings = { sow: '2027-02-12', count: 20 };
  atTheLastMoment(t, () => changeElsewhere('early-tomatoes', { count: 8, yieldKg: 32, seedlings }));
  const { status, body } = await roots('early-tomatoes', { count: 9 });
  assert.equal(status, 200);
  assert.equal(
    (body as { summary: string }).summary,
    'Домат Ранна зора, Оранжерия запад: 9 вместо 8 бр.',
  );
  assert.deepEqual(plantingOf('early-tomatoes'), {
    ...early,
    count: 9,
    yieldKg: 36,
    seedlings: { ...seedlings, count: 21 },
  });
  assert.equal((await undo(3)).status, 200);
  assert.equal(plantingOf('early-tomatoes')?.yieldKg, 32);
});

test('seedlings stay when another process ticks their sowing in the last moment', async (t) => {
  importSample();
  atTheLastMoment(t, () => other.tick('early-tomatoes:sow_seedlings', '2027-02-11', WHO));
  assert.equal((await roots('early-tomatoes', { count: 9 })).status, 200);
  const { yieldKg, seedlings } = plantingOf('early-tomatoes')!;
  assert.deepEqual([yieldKg, seedlings?.count], [27, 14]);
});

test('roots that another process writes in the last moment make no second change', async (t) => {
  importSample();
  atTheLastMoment(t, () => changeElsewhere('early-tomatoes', { count: 9, yieldKg: 25 }));
  assert.equal((await roots('early-tomatoes', { count: 9 })).status, 204);
  assert.deepEqual([other.read().version, plantingOf('early-tomatoes')?.yieldKg], [2, 25]);
});

for (const [what, fields, summary] of [
  ['bed', { bed: 'round-east' }, 'Домат Есенна жарава, Кръгла леха изток: махнато от плана.'],
  ['variety', { variety: 'tomato-dawn' }, 'Домат Ранна зора, Кръгла леха запад: махнато от плана.'],
] as const) {
  test(`a removal tells the ${what} that another process gives the planting in the last moment`, async (t) => {
    importSample();
    atTheLastMoment(t, () => changeElsewhere('middle-tomato', fields));
    const { status, body } = await removal('middle-tomato');
    assert.equal(status, 200);
    assert.equal((body as { summary: string }).summary, summary);
    // The first number is the import, and the second is what the other process wrote.
    const [saved] = store.changes(1);
    assert.deepEqual([saved?.number, saved?.summary], [3, summary]);
    assert.equal(plantingOf('middle-tomato'), undefined);
  });
}

test('a removal finds no garden when another process takes it away in the last moment', async (t) => {
  importSample();
  atTheLastMoment(t, () => other.undo(1, { who: WHO, via: 'mcp' }));
  assert.deepEqual(await statusAndError(removal('thyme')), [404, 'no_garden']);
});

test('no other process writes while other roots are counted or a removal is told', async (t) => {
  importSample();
  // The stores of these tests would wait for the lock.
  const impatient = new DatabaseSync(join(folder, 'garden.sqlite'), { timeout: 0 });
  t.after(() => impatient.close());
  const { changeFrom } = store;
  const planned = t.mock.method(store, 'changeFrom', (...args: ChangeFrom) => {
    const [plan, by] = args;
    const planAndTry: typeof plan = (now) => {
      const result = plan(now);
      assert.throws(() => impatient.exec('BEGIN IMMEDIATE'), /locked/);
      return result;
    };
    return changeFrom.call(store, planAndTry, by);
  });
  assert.equal((await roots('early-tomatoes', { count: 9 })).status, 200);
  assert.equal(planned.mock.callCount(), 1);
  assert.equal((await removal('early-tomatoes')).status, 200);
  assert.equal(planned.mock.callCount(), 2);
});

test('a root above the most that a planting may have is a bad request with the words of no place', async () => {
  importSample();
  const text = 'Тук няма място за още един корен.';
  const { status, body } = await roots('onions', { count: 10_001 });
  assert.deepEqual([status, body], [400, { error: 'bad_request', text }]);
  // These are no number of roots at all, so more place would not help.
  for (const count of ['0', '1.5', '10000.0000001', '10001.5', '"10001"']) {
    const answer = await ask('PUT', '/api/plantings/onions/count', JSON_BODY, `{"count":${count}}`);
    assert.deepEqual([answer.status, answer.body], [400, { error: 'bad_request' }], count);
  }
  assert.equal(store.read().version, 1);
});

test('roots with a body of another form or outside the limits are refused', async () => {
  importSample();
  for (const body of [
    '',
    '{"count":',
    'null',
    '[]',
    '9',
    '{}',
    '{"count":null}',
    '{"count":"9"}',
    '{"count":9,"yieldKg":27}',
    '{"count":0}',
    '{"count":-1}',
    '{"count":1.5}',
    '{"count":0.9999999}',
    '{"count":9.0000001}',
    '{"count":10000.0000001}',
    '{"count":10001}',
    '{"count":1e999}',
  ]) {
    const answer = ask('PUT', '/api/plantings/onions/count', JSON_BODY, body);
    assert.deepEqual(await statusAndError(answer), [400, 'bad_request'], body);
  }
  const large = roots('onions', { count: 'x'.repeat(2_000_000) });
  assert.deepEqual(await statusAndError(large), [413, 'too_large']);
  assert.equal(store.read().version, 1);
  assert.equal((await roots('onions', { count: 1 })).status, 200);
});

test('only an owner on the own page may change the roots or take a planting away', async () => {
  importSample();
  const page = { origin: `https://${TAILNET}` };
  const refused: [string, OutgoingHttpHeaders][] = [
    ['another login', { ...GUEST, ...page }],
    ['a foreign origin', { ...OWNER, origin: 'https://evil.example' }],
    ['a foreign origin on this computer', { origin: 'http://localhost:4000' }],
    ['a form', { ...OWNER, ...page, 'content-type': 'text/plain' }],
  ];
  for (const [name, headers] of refused) {
    const refusal = [403, 'forbidden'];
    const answer = await statusAndError(roots('early-tomatoes', { count: 9 }, headers));
    assert.deepEqual(answer, refusal, name);
    assert.deepEqual(await statusAndError(removal('early-tomatoes', headers)), refusal, name);
  }
  assert.equal(store.read().version, 1);
});

test('an owner adds an entry to the journal, and an undo takes it away', async () => {
  importSample();
  const page = { ...OWNER, origin: `https://${TAILNET}` };
  const { status, headers, body } = await addEntry(PICKED, page);
  assert.equal(status, 200);
  assert.equal(headers['cache-control'], 'no-store');
  const { at, id } = body as { at: string; id: string };
  assert.match(id, /^entry-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  assert.deepEqual(body, {
    number: 2,
    at,
    who: { login: 'owner@example.com', name: 'Име' },
    via: 'site',
    summary: 'Дневник: нов запис за 2027-06-28.',
    undoes: null,
    undone: null,
    id,
  });
  assert.deepEqual(entryOf(id), { ...PICKED, id, treatment: '' });
  assert.equal((await undo(2, page)).status, 200);
  assert.deepEqual(store.read().garden, SAMPLE);
});

test('an entry is added with photos, and a correction puts others in their place or takes them out', async () => {
  importSample();
  const photos = [PHOTO, `${'b'.repeat(64)}.jpg`];
  const added = await addEntry({ ...PICKED, photos }, OWNER);
  assert.equal(added.status, 200);
  const { id } = added.body as { id: string };
  assert.deepEqual(entryOf(id), { ...PICKED, id, treatment: '', photos });

  assert.equal((await correct(id, { text: 'Друго' }, OWNER)).status, 200);
  assert.deepEqual(entryOf(id)?.photos, photos);
  assert.equal((await correct(id, { photos: [PHOTO] }, OWNER)).status, 200);
  assert.deepEqual(entryOf(id)?.photos, [PHOTO]);
  assert.equal((await correct(id, { photos: [] }, OWNER)).status, 200);
  assert.deepEqual(entryOf(id)?.photos, []);
  assert.equal((await undo(5, OWNER)).status, 200);
  assert.deepEqual(entryOf(id)?.photos, [PHOTO]);
});

test('an entry from before the photos gets one with a correction, and an undo leaves it as it was', async () => {
  importSample();
  assert.equal((await correct('tomato-blight', { photos: [PHOTO] })).status, 200);
  assert.deepEqual(entryOf('tomato-blight'), { ...SAMPLE.journal[0], photos: [PHOTO] });
  assert.equal((await undo(2)).status, 200);
  assert.deepEqual(store.read().garden, SAMPLE);
});

test('two entries with the same words are two entries', async () => {
  importSample();
  const nothingMore = { ...PICKED, bed: null, crop: null, variety: null, kg: null };
  assert.equal((await addEntry(nothingMore)).status, 200);
  assert.equal((await addEntry(nothingMore)).status, 200);
  assert.equal(store.read().garden?.journal.length, SAMPLE.journal.length + 2);
});

test('a correction changes only its own fields, and the same once more makes no change', async () => {
  importSample();
  const [before] = SAMPLE.journal;
  const { status, body } = await correct('tomato-blight', { text: 'Видях мана.' });
  assert.equal(status, 200);
  const { at } = body as { at: string };
  assert.deepEqual(body, {
    number: 2,
    at,
    who: WHO,
    via: 'site',
    summary: 'Дневник: поправен запис за 2027-06-15.',
    undoes: null,
    undone: null,
  });
  assert.deepEqual(entryOf('tomato-blight'), { ...before, text: 'Видях мана.' });

  for (const same of [{ text: 'Видях мана.' }, {}]) {
    const again = await correct('tomato-blight', same);
    assert.deepEqual([again.status, again.body], [204, '']);
  }
  assert.equal(store.read().version, 2);
  assert.equal((await undo(2)).status, 200);
  assert.deepEqual(store.read().garden, SAMPLE);
});

test('a correction changes every field of an entry, and its summary has the new day', async () => {
  importSample();
  const fields = { ...PICKED, treatment: '' };
  const answer = await correct('tomato-blight', fields);
  assert.equal(answer.status, 200);
  assert.equal(summaryOf(answer), 'Дневник: поправен запис за 2027-06-28.');
  assert.deepEqual(entryOf('tomato-blight'), { id: 'tomato-blight', ...fields });
});

test('a correction leaves what another process writes in the last moment', async (t) => {
  importSample();
  atTheLastMoment(t, () =>
    correctElsewhere('pepper-picking', { day: '2027-07-16', treatment: 'Полий ги.' }),
  );
  const answer = await correct('pepper-picking', { kg: 1.5 });
  assert.equal(summaryOf(answer), 'Дневник: поправен запис за 2027-07-16.');
  assert.deepEqual(entryOf('pepper-picking'), {
    ...SAMPLE.journal[1],
    day: '2027-07-16',
    kg: 1.5,
    treatment: 'Полий ги.',
  });
});

test('an entry is removed, and an undo brings it back in its place', async () => {
  importSample();
  const { status, body } = await removeEntry('tomato-blight');
  assert.equal(status, 200);
  assert.deepEqual(body, store.changes(1)[0]);
  assert.equal((body as { summary: string }).summary, 'Дневник: махнат запис за 2027-06-15.');
  assert.equal(entryOf('tomato-blight'), undefined);
  assert.equal((await undo(2)).status, 200);
  assert.deepEqual(store.read().garden, SAMPLE);
});

test('an entry that is not there is not found, and neither is one without a garden', async (t) => {
  const answers = async (entry: string) => [
    await statusAndError(correct(entry, { text: 'Друго' })),
    await statusAndError(removeEntry(entry)),
  ];
  const both = (error: string) => [
    [404, error],
    [404, error],
  ];
  assert.deepEqual(await statusAndError(addEntry(PICKED)), [404, 'no_garden']);
  assert.deepEqual(await answers('tomato-blight'), both('no_garden'));
  importSample();
  // The last two cannot be decoded.
  for (const entry of ['none', 'tomato', '%', 'tomato-blight%ff']) {
    assert.deepEqual(await answers(entry), both('not_found'), entry);
  }
  for (const [method, path] of [
    ['GET', '/api/journal'],
    ['PATCH', '/api/journal'],
    ['POST', '/api/journal/tomato-blight'],
    ['PUT', '/api/journal/tomato-blight'],
  ] as const) {
    const answer = ask(method, path, JSON_BODY);
    assert.deepEqual(await statusAndError(answer), [404, 'not_found'], `${method} ${path}`);
  }
  assert.equal(store.read().version, 1);

  const takeAway = () => {
    const by = { who: WHO, via: 'mcp', summary: 'Без записа.' } as const;
    other.change([{ do: 'remove', list: 'journal', id: 'tomato-blight' }], by);
  };
  atTheLastMoment(t, takeAway);
  assert.deepEqual(await statusAndError(correct('tomato-blight', { text: 'Друго' })), [
    404,
    'not_found',
  ]);
  other.undo(2, { who: WHO, via: 'mcp' });
  atTheLastMoment(t, takeAway);
  assert.deepEqual(await statusAndError(removeEntry('tomato-blight')), [404, 'not_found']);
  assert.equal(other.read().version, 4);
});

// What neither a new entry nor a correction may have.
const WRONG_FIELDS: [string, Record<string, unknown>][] = [
  ['empty words', { text: '' }],
  ['too many words', { text: 'щ'.repeat(2001) }],
  ['a day that does not exist', { day: '2027-02-29' }],
  ['no day', { day: '' }],
  ['no weight', { kg: 0 }],
  ['a negative weight', { kg: -0.01 }],
  ['a weight a little above the most', { kg: 10_000.0000001 }],
  ['a weight as text', { kg: '2,5' }],
  ['an unknown bed', { bed: 'none' }],
  ['an unknown crop', { crop: 'none', variety: null }],
  ['an unknown variety', { variety: 'none' }],
  ['a variety without its crop', { crop: null, variety: 'tomato-dawn' }],
  ['a variety of another crop', { crop: 'pepper', variety: 'tomato-dawn' }],
  ['too many photos', { photos: Array.from({ length: 7 }, () => PHOTO) }],
  ['a photo that names a path', { photos: ['../garden.sqlite'] }],
  ['an unknown field', { photo: 'x' }],
  ['an id', { id: 'mine' }],
];

for (const [what, fields] of WRONG_FIELDS) {
  test(`an entry with ${what} is refused, new or corrected`, async () => {
    importSample();
    const refusal = [400, 'bad_request'];
    assert.deepEqual(await statusAndError(addEntry({ ...PICKED, ...fields })), refusal);
    assert.deepEqual(await statusAndError(correct('tomato-blight', fields)), refusal);
    assert.deepEqual(store.read(), { garden: SAMPLE, version: 1, ticks: [] });
  });
}

test('an entry at the limits is kept', async () => {
  importSample();
  for (const fields of [{ text: 'щ'.repeat(2000) }, { kg: 10_000 }, { kg: 0.0000001 }]) {
    const answer = await addEntry({ ...PICKED, ...fields });
    assert.equal(answer.status, 200);
    const { id } = answer.body as { id: string };
    assert.deepEqual(entryOf(id), { ...PICKED, ...fields, id, treatment: '' });
    assert.equal((await correct('pepper-picking', fields)).status, 200);
  }
});

test('a new entry needs each of its fields, and takes no treatment', async () => {
  importSample();
  for (const field of Object.keys(PICKED)) {
    const without = Object.fromEntries(Object.entries(PICKED).filter(([name]) => name !== field));
    assert.deepEqual(await statusAndError(addEntry(without)), [400, 'bad_request'], field);
  }
  const treated = addEntry({ ...PICKED, treatment: '' });
  assert.deepEqual(await statusAndError(treated), [400, 'bad_request']);
  assert.equal(store.read().version, 1);
});

test('a new entry and a correction whose body is broken or too large are refused', async () => {
  importSample();
  const both = [
    ['POST', '/api/journal'],
    ['PATCH', '/api/journal/tomato-blight'],
  ] as const;
  for (const [method, path] of both) {
    for (const body of ['', '{"text":', 'null', '[]', '"щ"', '{"kg":1e999}']) {
      const answer = ask(method, path, JSON_BODY, body);
      assert.deepEqual(await statusAndError(answer), [400, 'bad_request'], `${method} ${body}`);
    }
    const large = ask(method, path, JSON_BODY, JSON.stringify({ text: 'x'.repeat(2_000_000) }));
    assert.deepEqual(await statusAndError(large), [413, 'too_large'], method);
  }
  assert.equal(store.read().version, 1);
});

test('only an owner on the own page may write in the journal', async () => {
  importSample();
  const page = { origin: `https://${TAILNET}` };
  const refused: [string, OutgoingHttpHeaders][] = [
    ['another login', { ...GUEST, ...page }],
    ['a foreign origin', { ...OWNER, origin: 'https://evil.example' }],
    ['a foreign origin on this computer', { origin: 'http://localhost:4000' }],
    ['a form', { ...OWNER, ...page, 'content-type': 'text/plain' }],
  ];
  for (const [name, headers] of refused) {
    const refusal = [403, 'forbidden'];
    assert.deepEqual(await statusAndError(addEntry(PICKED, headers)), refusal, name);
    const correction = correct('tomato-blight', { text: 'Друго' }, headers);
    assert.deepEqual(await statusAndError(correction), refusal, name);
    assert.deepEqual(await statusAndError(removeEntry('tomato-blight', headers)), refusal, name);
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
