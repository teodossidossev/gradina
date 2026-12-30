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
import { afterEach, beforeEach, test } from 'node:test';
import type { Garden } from '../shared/garden.ts';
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
  return { status, headers, body: JSON.parse(Buffer.concat(chunks).toString()) };
}

const undo = (number: number | string, headers: OutgoingHttpHeaders = {}, body = '{}') =>
  ask('POST', `/api/changes/${number}/undo`, { ...JSON_BODY, ...headers }, body);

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
  ] as const) {
    assert.deepEqual(await statusAndError(ask(method, path)), [404, 'not_found'], path);
  }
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
