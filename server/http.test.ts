import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { get, type OutgoingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { siteServer } from './http.ts';
import { openStore, type Store } from './store.ts';

let folder: string;
let store: Store;
let server: Server;
let address: string;

before(async () => {
  folder = await mkdtemp(join(tmpdir(), 'gradina-'));
  const web = join(folder, 'web');
  await mkdir(web);
  await writeFile(join(folder, 'private.txt'), 'private');
  await writeFile(join(web, 'index.html'), '<h1>Site</h1>');
  await writeFile(join(web, 'main-ABCD1234.js'), 'export {};');
  store = openStore(join(folder, 'data'));
  server = siteServer({ web, store, hosts: ['garden.example.ts.net'], owners: [] });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  store.close();
  await rm(folder, { recursive: true });
});

// `fetch` tidies `..` away and chooses the `Host` itself, so this one sends both as they are.
function statusOf(
  path: string,
  headers: OutgoingHttpHeaders = {},
  setHost = true,
): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    get(address + path, { headers, setHost }, (response) => {
      response.resume();
      resolve(response.statusCode);
    }).on('error', reject);
  });
}

test('every page address opens the application', async () => {
  for (const path of ['/', '/karta', '/karta/legla']) {
    const response = await fetch(address + path);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), '<h1>Site</h1>');
    assert.equal(response.headers.get('cache-control'), 'no-cache');
  }
});

test('a file whose name carries its hash may be kept by the browser', async () => {
  const response = await fetch(`${address}/main-ABCD1234.js`);
  assert.equal(response.headers.get('content-type'), 'text/javascript; charset=utf-8');
  assert.match(response.headers.get('cache-control') ?? '', /immutable/);
});

test('nothing outside the site is served', async () => {
  for (const path of ['/../private.txt', '/%2e%2e/private.txt', '/..%2fprivate.txt', '/no.js']) {
    assert.equal(await statusOf(path), 404, path);
  }
});

test('the health check answers, an unknown address of the API does not', async () => {
  assert.deepEqual(await (await fetch(`${address}/api/health`)).json(), { ok: true });
  assert.equal((await fetch(`${address}/api/none`)).status, 404);
  assert.equal((await fetch(`${address}/`, { method: 'POST' })).status, 405);
});

test('the pages open only under a known name and for a visitor with a name', async () => {
  const login = { 'tailscale-user-login': 'guest@example.com' };
  assert.equal(await statusOf('/', { host: 'garden.example.ts.net', ...login }), 200);
  assert.equal(await statusOf('/', { host: 'evil.example' }), 403);
  assert.equal(await statusOf('/', {}, false), 403);
  assert.equal(await statusOf('/', { host: 'evil.example', ...login }), 403);
  assert.equal(await statusOf('/', { host: 'garden.example.ts.net' }), 403);
  assert.equal(await statusOf('/', { host: 'localhost', 'x-forwarded-for': '192.0.2.1' }), 403);
});

test('every answer tells the browser to trust only the own site', async () => {
  for (const path of ['/', '/main-ABCD1234.js', '/no.js', '/api/health', '/api/none', '/mcp']) {
    const { headers } = await fetch(address + path);
    assert.equal(headers.get('x-content-type-options'), 'nosniff', path);
    assert.equal(headers.get('referrer-policy'), 'same-origin', path);
    const policy = headers.get('content-security-policy') ?? '';
    for (const rule of [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      "frame-ancestors 'none'",
    ]) {
      assert.ok(policy.split('; ').includes(rule), `${path}: ${rule}`);
    }
  }
});
