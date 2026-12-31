import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import files from 'node:fs/promises';
import {
  request,
  type IncomingHttpHeaders,
  type OutgoingHttpHeaders,
  type Server,
} from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { siteServer } from './http.ts';
import { openStore, type Store } from './store.ts';

const TAILNET = 'garden.example.ts.net';
const OWNER = { host: TAILNET, 'tailscale-user-login': 'owner@example.com' };
const GUEST = { host: TAILNET, 'tailscale-user-login': 'guest@example.com' };
const PAGE = { origin: `https://${TAILNET}` };
const JPEG_TYPE = { 'content-type': 'image/jpeg' };
const MOST_BYTES = 5 * 1024 * 1024;

const START = [0xff, 0xd8, 0xff];
// Its bytes are no text in UTF-8.
const JPEG = Buffer.from([...START, 0xe0, 0x00, 0x10, 0x80, 0xfe, 0xff, 0xd9]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

let folder: string;
let photos: string;
let store: Store;
let server: Server;

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'gradina-'));
  photos = join(folder, 'photos');
  store = openStore(folder);
  await serve(photos);
});

afterEach(async () => {
  await closed();
  store.close();
  rmSync(folder, { recursive: true });
});

async function serve(folderOfPhotos?: string): Promise<void> {
  server = siteServer({
    web: folder,
    store,
    hosts: [TAILNET],
    owners: ['owner@example.com'],
    ...(folderOfPhotos === undefined ? {} : { photos: folderOfPhotos }),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
}

const closed = () => new Promise((resolve) => server.close(resolve));

interface Answer {
  status: number | undefined;
  headers: IncomingHttpHeaders;
  bytes: Buffer;
}

// Not `fetch`, because that one does not let a caller choose the `Host`.
function ask(
  method: string,
  path: string,
  headers: OutgoingHttpHeaders = {},
  body: Buffer | string = '',
): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const { port } = server.address() as AddressInfo;
    request({ host: '127.0.0.1', port, method, path, headers: { host: 'localhost', ...headers } })
      .on('response', (response) => {
        response
          .toArray()
          .then((chunks: Buffer[]) =>
            resolve({
              status: response.statusCode,
              headers: response.headers,
              bytes: Buffer.concat(chunks),
            }),
          )
          .catch(reject);
      })
      .on('error', reject)
      .end(body);
  });
}

const send = (photo: Buffer, headers: OutgoingHttpHeaders = {}) =>
  ask('POST', '/api/photos', { ...JPEG_TYPE, ...headers }, photo);

const read = (name: string, headers: OutgoingHttpHeaders = {}) =>
  ask('GET', `/api/photos/${name}`, headers);

const jsonOf = ({ bytes }: Answer): unknown => JSON.parse(bytes.toString());

async function sent(photo: Buffer, headers: OutgoingHttpHeaders = {}): Promise<string> {
  const answer = await send(photo, headers);
  assert.equal(answer.status, 200);
  return (jsonOf(answer) as { name: string }).name;
}

async function assertRefused(answer: Promise<Answer>, status: number, error: string, what = '') {
  const refusal = await answer;
  assert.deepEqual([refusal.status, jsonOf(refusal)], [status, { error }], what);
}

const modeOf = (path: string) => statSync(path).mode & 0o777;

// A JPEG by its first bytes, which is all that the server looks at.
function jpegOf(size: number): Buffer {
  const photo = Buffer.alloc(size, 7);
  photo.set(START);
  return photo;
}

test('an owner sends a photo and reads the same bytes back', async () => {
  const answer = await send(JPEG, { ...OWNER, ...PAGE });
  assert.equal(answer.status, 200);
  const name = `${createHash('sha256').update(JPEG).digest('hex')}.jpg`;
  assert.deepEqual(jsonOf(answer), { name });

  const { status, headers, bytes } = await read(name, OWNER);
  assert.equal(status, 200);
  assert.equal(headers['content-type'], 'image/jpeg');
  assert.equal(headers['cache-control'], 'private, max-age=31536000, immutable');
  assert.deepEqual(bytes, JPEG);
});

test('only the user of the service can read the photos and their folder, which the first one makes', async () => {
  assert.equal((await read(`${'a'.repeat(64)}.jpg`)).status, 404);
  assert.equal(existsSync(photos), false);
  const name = await sent(JPEG);
  assert.equal(modeOf(photos), 0o700);
  assert.equal(modeOf(join(photos, name)), 0o600);
});

test('the same photo again has the same name and is not written again, and another one stands beside it', async () => {
  const name = await sent(JPEG);
  const { ino, mtimeMs } = statSync(join(photos, name));
  assert.equal(await sent(JPEG), name);
  assert.deepEqual(readdirSync(photos), [name]);
  const after = statSync(join(photos, name));
  assert.deepEqual([after.ino, after.mtimeMs], [ino, mtimeMs]);

  const other = await sent(jpegOf(100));
  assert.notEqual(other, name);
  assert.deepEqual(readdirSync(photos).sort(), [name, other].sort());
  assert.deepEqual((await read(name)).bytes, JPEG);
});

test('the same photo several times at once is one whole file', async () => {
  const photo = jpegOf(1_000_000);
  const names = await Promise.all(Array.from({ length: 8 }, () => sent(photo)));
  assert.equal(new Set(names).size, 1);
  assert.deepEqual(readdirSync(photos), [names[0]]);
  assert.deepEqual((await read(String(names[0]))).bytes, photo);
});

test('a guest reads a photo and may not send one', async () => {
  const name = await sent(JPEG, OWNER);
  const { status, bytes } = await read(name, GUEST);
  assert.deepEqual([status, bytes], [200, JPEG]);
  await assertRefused(send(jpegOf(100), { ...GUEST, ...PAGE }), 403, 'forbidden');
  assert.deepEqual(readdirSync(photos), [name]);
});

test('whoever cannot be named neither reads a photo nor sends one', async () => {
  const name = await sent(JPEG);
  for (const headers of [{ host: TAILNET }, { 'x-forwarded-for': '192.0.2.1' }]) {
    await assertRefused(read(name, headers), 403, 'forbidden');
    await assertRefused(send(jpegOf(100), headers), 403, 'forbidden');
  }
  assert.deepEqual(readdirSync(photos), [name]);
});

test('an owner sends a photo only from the own page and only as a JPEG', async () => {
  const refused: [string, OutgoingHttpHeaders][] = [
    ['a foreign origin', { ...OWNER, origin: 'https://evil.example' }],
    ['a foreign origin on this computer', { origin: 'http://localhost:4000' }],
    ['a form', { ...OWNER, ...PAGE, 'content-type': 'text/plain' }],
    ['another type of picture', { ...OWNER, ...PAGE, 'content-type': 'image/png' }],
  ];
  for (const [what, headers] of refused) {
    await assertRefused(send(JPEG, headers), 403, 'forbidden', what);
  }
  await assertRefused(ask('POST', '/api/photos', OWNER, JPEG), 403, 'forbidden', 'no type');
  assert.equal(existsSync(photos), false);
});

test('what does not begin as a JPEG is refused', async () => {
  for (const [what, body] of [
    ['a PNG', PNG],
    ['nothing', Buffer.alloc(0)],
    ['two of the three bytes', Buffer.from(START.slice(0, 2))],
    ['another third byte', Buffer.from([0xff, 0xd8, 0xfe, 0xff])],
    ['a JPEG after another byte', Buffer.from([0x00, ...START])],
  ] as const) {
    await assertRefused(send(body), 400, 'bad_request', what);
  }
  assert.equal(existsSync(photos), false);
});

test('a photo of 5 MB is kept, and one byte more is too large', async () => {
  const most = jpegOf(MOST_BYTES);
  const name = await sent(most);
  assert.ok((await read(name)).bytes.equals(most));
  await assertRefused(send(jpegOf(MOST_BYTES + 1)), 413, 'too_large');
  assert.deepEqual(readdirSync(photos), [name]);
});

test('a name of another form is not found, also when such a file is there', async () => {
  const name = await sent(JPEG);
  const letters = name.slice(0, 64);
  for (const file of [`${letters}.png`, `${name}.unfinished`, `${letters.slice(1)}.jpg`]) {
    writeFileSync(join(photos, file), JPEG);
  }
  for (const wrong of [
    '..%2Fgarden.sqlite',
    '..%2Fphotos%2F' + name,
    '%2e%2e%2fgarden.sqlite',
    `.%2F${name}`,
    `${letters}.png`,
    `${name}.unfinished`,
    `${letters.slice(1)}.jpg`,
    `${letters.toUpperCase()}.jpg`,
    `${name}%00`,
    `${name}%0A`,
    `${name}/`,
    '%',
    '',
  ]) {
    await assertRefused(read(wrong), 404, 'not_found', wrong);
  }
});

test('a photo that is not there is not found, before the first one and after it', async () => {
  const none = `${'0'.repeat(64)}.jpg`;
  await assertRefused(read(none), 404, 'not_found');
  await sent(JPEG);
  await assertRefused(read(none), 404, 'not_found');
});

test('no other method knows the addresses of the photos', async () => {
  const name = await sent(JPEG);
  for (const [method, path] of [
    ['GET', '/api/photos'],
    ['POST', `/api/photos/${name}`],
    ['PUT', `/api/photos/${name}`],
    ['DELETE', `/api/photos/${name}`],
  ] as const) {
    await assertRefused(ask(method, path, JPEG_TYPE, JPEG), 404, 'not_found', `${method} ${path}`);
  }
  assert.deepEqual((await read(name)).bytes, JPEG);
});

test('a photo that cannot be written is not told as kept, and is kept when it is sent again', async (t) => {
  const log = t.mock.method(console, 'error', () => undefined);
  // So that the folder cannot be made.
  writeFileSync(photos, 'x');
  await assertRefused(send(JPEG), 500, 'internal');
  assert.equal(log.mock.callCount(), 1);
  assert.equal(readFileSync(photos, 'utf8'), 'x');
  rmSync(photos);
  assert.deepEqual((await read(await sent(JPEG))).bytes, JPEG);
});

test('a photo that does not get its name leaves nothing behind', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const failing = t.mock.method(files, 'rename', () => Promise.reject(new Error('no space')));
  // The server has the function by its name, which follows the module only when it is told.
  syncBuiltinESMExports();
  try {
    await assertRefused(send(JPEG), 500, 'internal');
  } finally {
    failing.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(failing.mock.callCount(), 1);
  assert.deepEqual(readdirSync(photos), []);
  assert.deepEqual((await read(await sent(JPEG))).bytes, JPEG);
});

test('a site without a folder for photos does not know their addresses', async () => {
  const name = await sent(JPEG);
  await closed();
  await serve();
  await assertRefused(read(name), 404, 'not_found');
  await assertRefused(send(JPEG), 404, 'not_found');
});
