import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { get, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { siteServer } from './http.ts';

let folder: string;
let server: Server;
let address: string;

before(async () => {
  folder = await mkdtemp(join(tmpdir(), 'gradina-'));
  const web = join(folder, 'web');
  await mkdir(web);
  await writeFile(join(folder, 'private.txt'), 'private');
  await writeFile(join(web, 'index.html'), '<h1>Site</h1>');
  await writeFile(join(web, 'main-ABCD1234.js'), 'export {};');
  server = siteServer({ web });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(folder, { recursive: true });
});

// `fetch` tidies `..` away before it asks, so this one sends the path as it is.
function statusOf(path: string): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    get(address + path, (response) => {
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
