import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, get, type OutgoingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test, type TestContext } from 'node:test';
import type { ApiOptions } from './api.ts';
import { siteServer } from './http.ts';
import type { Coordinates } from './settings.ts';
import { openStore, type Store } from './store.ts';
import { weatherOf } from './weather.ts';

const TOWN: Coordinates = { latitude: 42.5, longitude: 25.5 };
const HOUR_MS = 3_600_000;

const TAILNET = 'garden.example.ts.net';
const OWNER = { host: TAILNET, 'tailscale-user-login': 'owner@example.com' };
const GUEST = { host: TAILNET, 'tailscale-user-login': 'guest@example.com' };

const DAILY = {
  time: [
    '2027-04-15',
    '2027-04-16',
    '2027-04-17',
    '2027-04-18',
    '2027-04-19',
    '2027-04-20',
    '2027-04-21',
  ],
  temperature_2m_min: [3.1, -0.4, 2, 5.5, 6.1, 7, 4.9],
  temperature_2m_max: [14.2, 11, 13.7, 17.9, 19.3, 21, 16.4],
  precipitation_sum: [0.4, 0, 0, 0, 1.2, 8.6, 3],
  weather_code: [61, 0, 1, 2, 51, 95, 63],
  wind_gusts_10m_max: [24.1, 18, 15.5, 30.2, 28.8, 61.9, 40],
};

const DAYS = [
  { day: '2027-04-15', minC: 3.1, maxC: 14.2, rainMm: 0.4, code: 61, gustKmh: 24.1 },
  { day: '2027-04-16', minC: -0.4, maxC: 11, rainMm: 0, code: 0, gustKmh: 18 },
  { day: '2027-04-17', minC: 2, maxC: 13.7, rainMm: 0, code: 1, gustKmh: 15.5 },
  { day: '2027-04-18', minC: 5.5, maxC: 17.9, rainMm: 0, code: 2, gustKmh: 30.2 },
  { day: '2027-04-19', minC: 6.1, maxC: 19.3, rainMm: 1.2, code: 51, gustKmh: 28.8 },
  { day: '2027-04-20', minC: 7, maxC: 21, rainMm: 8.6, code: 95, gustKmh: 61.9 },
  { day: '2027-04-21', minC: 4.9, maxC: 16.4, rainMm: 3, code: 63, gustKmh: 40 },
];

const GOOD = { status: 200, text: JSON.stringify({ daily: DAILY }) };

let folder: string;
let store: Store;
// Stands in for Open-Meteo.
let service: Server;
let answer: { status: number; text: string };
let asked: URL[];
let time: number;
let sites: Server[];

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'gradina-'));
  store = openStore(folder);
  answer = GOOD;
  asked = [];
  time = Date.parse('2027-04-15T09:00:00Z');
  sites = [];
  service = createServer((request, response) => {
    asked.push(new URL(request.url ?? '/', 'http://localhost'));
    response.writeHead(answer.status, { 'content-type': 'application/json' });
    response.end(answer.text);
  });
  await listening(service);
});

afterEach(async () => {
  await Promise.all([service, ...sites].map(closed));
  store.close();
  rmSync(folder, { recursive: true });
});

const listening = (server: Server) =>
  new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

const closed = (server: Server) =>
  new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  });

const portOf = (server: Server) => (server.address() as AddressInfo).port;

const forecastFor = (place: Coordinates | null) =>
  weatherOf({
    place,
    address: `http://127.0.0.1:${portOf(service)}/v1/forecast`,
    now: () => new Date(time),
  });

async function siteWith(weather: ApiOptions['weather']): Promise<Server> {
  const site = siteServer({
    web: folder,
    store,
    hosts: [TAILNET],
    owners: ['owner@example.com'],
    ...(weather === undefined ? {} : { weather }),
  });
  sites.push(site);
  await listening(site);
  return site;
}

// Not `fetch`, because that one does not let a caller choose the `Host`.
function read(site: Server, headers: OutgoingHttpHeaders = {}) {
  return new Promise<{ status: number | undefined; body: unknown }>((resolve, reject) => {
    get({ host: '127.0.0.1', port: portOf(site), path: '/api/weather', headers }, (response) => {
      response.toArray().then((chunks: Buffer[]) => {
        const body: unknown = JSON.parse(Buffer.concat(chunks).toString());
        resolve({ status: response.statusCode, body });
      }, reject);
    }).on('error', reject);
  });
}

// What the site writes into its log during the test, one entry for each call.
function logOf(context: TestContext): string[] {
  const lines: string[] = [];
  context.mock.method(console, 'error', (...parts: unknown[]) => lines.push(parts.join(' ')));
  return lines;
}

test('an owner and a guest read the seven days of the service', async () => {
  const site = await siteWith(forecastFor(TOWN));
  for (const visitor of [OWNER, GUEST]) {
    assert.deepEqual(await read(site, visitor), { status: 200, body: { days: DAYS } });
  }
});

test('a visitor without a name gets no forecast and causes no request', async () => {
  const site = await siteWith(forecastFor(TOWN));
  assert.equal((await read(site, { host: TAILNET })).status, 403);
  assert.equal(asked.length, 0);
});

test('the service gets the place with two decimals, and nothing else about the garden', async () => {
  const site = await siteWith(forecastFor({ latitude: 42.5049, longitude: 25.4951 }));
  await read(site);
  assert.equal(asked.length, 1);
  assert.equal(asked[0]?.pathname, '/v1/forecast');
  assert.deepEqual(Object.fromEntries(asked[0]?.searchParams ?? []), {
    latitude: '42.5',
    longitude: '25.5',
    daily:
      'temperature_2m_min,temperature_2m_max,precipitation_sum,weather_code,wind_gusts_10m_max',
    timezone: 'auto',
    forecast_days: '7',
  });
});

test('nobody is asked until somebody wants the forecast, and then once an hour', async () => {
  const site = await siteWith(forecastFor(TOWN));
  assert.equal(asked.length, 0);
  await read(site, OWNER);
  time += HOUR_MS - 1;
  assert.deepEqual((await read(site, GUEST)).body, { days: DAYS });
  assert.equal(asked.length, 1);
  time += 1;
  assert.deepEqual((await read(site, GUEST)).body, { days: DAYS });
  assert.equal(asked.length, 2);
});

test('a clock that was set back does not keep the forecast for longer', async () => {
  const site = await siteWith(forecastFor(TOWN));
  await read(site);
  time -= 24 * HOUR_MS;
  await read(site);
  assert.equal(asked.length, 2);
});

test('who comes while the service is being asked waits for the same answer', async () => {
  const site = await siteWith(forecastFor(TOWN));
  const answers = await Promise.all([read(site, OWNER), read(site, GUEST), read(site)]);
  assert.deepEqual(
    answers.map(({ body }) => body),
    [{ days: DAYS }, { days: DAYS }, { days: DAYS }],
  );
  assert.equal(asked.length, 1);
});

const daily = (fields: object) => JSON.stringify({ daily: { ...DAILY, ...fields } });

// `Date` reads 29 February as 1 March, so by their distance these days follow each other.
const WITH_29_FEBRUARY = [
  '2027-02-28',
  '2027-02-29',
  '2027-03-02',
  '2027-03-03',
  '2027-03-04',
  '2027-03-05',
  '2027-03-06',
];

const FAILURES: [string, typeof GOOD][] = [
  ['a status 500, even with a forecast', { ...GOOD, status: 500 }],
  ['a page in the place of JSON', { status: 200, text: '<html>\n<p>\nClosed\n</html>' }],
  ['JSON without a forecast', { status: 200, text: '{"error":true}' }],
  ['a list that is missing', { status: 200, text: daily({ weather_code: undefined }) }],
  ['a list that is too short', { status: 200, text: daily({ precipitation_sum: [0.4, 0] }) }],
  ['no days at all', { status: 200, text: daily({ time: [] }) }],
  ['a day that does not exist', { status: 200, text: daily({ time: WITH_29_FEBRUARY }) }],
  ['the same day seven times', { status: 200, text: daily({ time: Array(7).fill('2027-04-15') }) }],
  [
    'a day that is left out',
    { status: 200, text: daily({ time: [...DAILY.time.slice(0, 6), '2027-04-22'] }) },
  ],
  ['the days backwards', { status: 200, text: daily({ time: DAILY.time.toReversed() }) }],
  ['words for numbers', { status: 200, text: daily({ temperature_2m_min: Array(7).fill('3') }) }],
  // JSON reads it as Infinity.
  ['a number without end', { status: 200, text: daily({}).replace('61.9', '1e999') }],
];

for (const [name, failure] of FAILURES) {
  test(`${name}: no days and one line in the log, and the next reading asks again`, async (t) => {
    const log = logOf(t);
    const site = await siteWith(forecastFor(TOWN));
    answer = failure;
    assert.deepEqual(await read(site), { status: 200, body: { days: [] } });
    assert.equal(log.length, 1);
    assert.match(log[0] ?? '', /^The forecast did not come: .+$/);
    answer = GOOD;
    assert.deepEqual((await read(site)).body, { days: DAYS });
    assert.equal(asked.length, 2);
    assert.equal(log.length, 1);
  });
}

test('a service that cannot be reached gives no days, and the log says why', async (t) => {
  const log = logOf(t);
  const site = await siteWith(forecastFor(TOWN));
  await closed(service);
  assert.deepEqual(await read(site), { status: 200, body: { days: [] } });
  assert.deepEqual(log, ['The forecast did not come: ECONNREFUSED']);
});

test('without a place there are no days, and no request goes out', async (t) => {
  const log = logOf(t);
  const site = await siteWith(forecastFor(null));
  assert.deepEqual(await read(site), { status: 200, body: { days: [] } });
  assert.equal(asked.length, 0);
  assert.deepEqual(log, []);
});

test('a site that was given no forecast has no days', async () => {
  const site = await siteWith(undefined);
  assert.deepEqual(await read(site), { status: 200, body: { days: [] } });
});
