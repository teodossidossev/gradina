import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { EventEmitter, once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test, type TestContext } from 'node:test';
import type { Chore, Garden } from '../shared/garden.ts';
import type { ForecastDay } from '../shared/weather.ts';
import { dailyReminder, type Reminder, type ReminderOptions } from './reminder.ts';
import { openStore, type Store } from './store.ts';

// Its clocks change on 28 March 2027.
process.env['TZ'] = 'Europe/Sofia';

const SAMPLE = JSON.parse(
  readFileSync(new URL('../samples/garden.json', import.meta.url), 'utf8'),
) as Garden;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const LONGEST_WAIT_MS = 5000;

const TOPIC = 'made-up_Topic-07';
const ADDRESS = 'https://garden.example.ts.net:8443';
const VISITOR = { login: 'guest@example.com', name: 'Guest' };

const messageOf = (day: string, message: string) => ({
  topic: TOPIC,
  title: 'Градината',
  message,
  click: `${ADDRESS}/calendar?day=${day}`,
});

const TOMATOES = messageOf('2027-04-08', 'Днес: засади Домат Ранна зора, 10 бр.');
const THYME = messageOf('2027-04-15', 'Днес: засади Мащерка Каменна, 6 бр.');

let folder: string;
let store: Store;
// Stands in for ntfy.
let service: Server;
let status: number;
// What came to it.
let came: { method: string | undefined; url: string | undefined; body: unknown }[];
// Tells of each `message` that came and of each `line` in the log.
let news: EventEmitter;
let reminders: Reminder[];

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'gradina-'));
  store = openStore(folder);
  status = 200;
  came = [];
  news = new EventEmitter();
  reminders = [];
  service = createServer((request, response) => {
    request.toArray().then((chunks: Buffer[]) => {
      const { method, url } = request;
      came.push({ method, url, body: JSON.parse(Buffer.concat(chunks).toString()) });
      response.writeHead(status).end('{}');
      news.emit('message');
    }, assert.fail);
  });
  await new Promise<void>((resolve) => service.listen(0, '127.0.0.1', resolve));
});

afterEach(async () => {
  reminders.forEach((reminder) => reminder.stop());
  await closed(service);
  store.close();
  rmSync(folder, { recursive: true });
});

const closed = (server: Server) =>
  new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  });

const importGarden = (garden: Garden) =>
  store.importGarden(garden, { who: { login: null, name: 'този компютър' }, replace: false });

const changeCount = (planting: string, count: number) =>
  store.change([{ do: 'change', list: 'plantings', id: planting, fields: { count } }], {
    who: { login: 'owner@example.com', name: 'Owner' },
    via: 'site',
    summary: 'Друг брой.',
  });

function startReminder(options: Partial<ReminderOptions> = {}): void {
  const reminder = dailyReminder({
    topic: TOPIC,
    address: ADDRESS,
    store,
    weather: forecastOf({}),
    service: `http://127.0.0.1:${(service.address() as AddressInfo).port}/`,
    now: () => new Date(),
    ...options,
  });
  reminders.push(reminder);
  reminder.start();
}

// A forecast that knows only these days, each one mild but for what is given.
const forecastOf = (days: Record<string, Partial<ForecastDay>>) => () =>
  Promise.resolve(
    Object.entries(days).map(([day, weather]): ForecastDay => ({
      day,
      minC: 12,
      maxC: 24,
      rainMm: 0,
      code: 0,
      gustKmh: 15,
      ...weather,
    })),
  );

// The clock of the test, which the reminder and its timer follow.
function clockAt(t: TestContext, time: string) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date(time) });
  return {
    // Minute by minute, because in one long step every call of the timer would see the end of it.
    tick(ms: number): void {
      for (let passed = 0; passed < ms; passed += MINUTE) {
        t.mock.timers.tick(MINUTE);
      }
    },
  };
}

// Fails when nothing comes, so that a test never waits for ever.
const next = (what: 'message' | 'line') =>
  once(news, what, { signal: AbortSignal.timeout(LONGEST_WAIT_MS) });

// Waits until this many messages have come, and gives all that came. A message that must not go out
// is seen by the one that follows it.
async function messages(count: number): Promise<unknown[]> {
  while (came.length < count) {
    await next('message');
  }
  return came.map(({ body }) => body);
}

// What the site writes into its log during the test, one entry for each call.
function logOf(t: TestContext): string[] {
  const lines: string[] = [];
  t.mock.method(console, 'error', (...parts: unknown[]) => {
    lines.push(parts.join(' '));
    news.emit('line');
  });
  return lines;
}

test('at 7 o’clock one message tells the works of the day, and a press on it opens that day', async (t) => {
  importGarden(SAMPLE);
  changeCount('early-tomatoes', 9);
  const clock = clockAt(t, '2027-04-08T06:00');
  startReminder();
  clock.tick(59 * MINUTE);
  // A message that went out too early would have the number from before.
  changeCount('early-tomatoes', 10);
  clock.tick(MINUTE);
  await messages(1);
  assert.deepEqual(came, [{ method: 'POST', url: '/', body: TOMATOES }]);
  // No second one goes out until the next day with works.
  clock.tick(7 * DAY);
  assert.deepEqual(await messages(2), [TOMATOES, THYME]);
});

test('without the address of the site the message has no link', async (t) => {
  importGarden(SAMPLE);
  const clock = clockAt(t, '2027-04-08T06:00');
  startReminder({ address: null });
  clock.tick(HOUR);
  const { topic, title, message } = TOMATOES;
  assert.deepEqual(await messages(1), [{ topic, title, message }]);
});

test('the works that end today are told too, by their first day', async (t) => {
  importGarden(SAMPLE);
  const clock = clockAt(t, '2027-05-23T06:00');
  startReminder();
  clock.tick(HOUR);
  const both = messageOf('2027-05-23', 'Днес: Подхрани зеленчуците; Махни колтуците.');
  assert.deepEqual(await messages(1), [both]);
});

test('a work with a tick is not told', async (t) => {
  importGarden(SAMPLE);
  store.tick('feeding:2027-05-17', '2027-05-20', VISITOR);
  const clock = clockAt(t, '2027-05-23T06:00');
  startReminder();
  clock.tick(HOUR);
  assert.deepEqual(await messages(1), [messageOf('2027-05-23', 'Днес: Махни колтуците.')]);
});

test('a day whose works all have a tick has no message', async (t) => {
  importGarden(SAMPLE);
  store.tick('early-tomatoes:plant', '2027-04-07', VISITOR);
  const clock = clockAt(t, '2027-04-08T06:00');
  startReminder();
  clock.tick(7 * DAY + HOUR);
  assert.deepEqual(await messages(1), [THYME]);
});

test('a day on which nothing begins and nothing ends has no message, although works go on', async (t) => {
  importGarden(SAMPLE);
  const clock = clockAt(t, '2027-05-22T06:00');
  startReminder();
  clock.tick(DAY + HOUR);
  const nextDay = messageOf('2027-05-23', 'Днес: Подхрани зеленчуците; Махни колтуците.');
  assert.deepEqual(await messages(1), [nextDay]);
});

test('a garden that nobody has described yet has no message', async (t) => {
  const log = logOf(t);
  const clock = clockAt(t, '2027-04-08T06:00');
  startReminder();
  clock.tick(HOUR);
  importGarden(SAMPLE);
  clock.tick(7 * DAY);
  assert.deepEqual(await messages(1), [THYME]);
  assert.deepEqual(log, []);
});

// The sample with chores of this one day in the place of its own.
const withChores = (day: string, titles: readonly string[]): Garden => ({
  ...SAMPLE,
  chores: titles.map((title, index): Chore => ({
    id: `chore-${index}`,
    title,
    beds: [],
    from: day,
    to: day,
    everyWeeks: null,
    note: '',
  })),
});

for (const [count, titles, end] of [
  ['three works', ['Полей', 'Плеви'], '.'],
  ['four works', ['Полей', 'Плеви', 'Копай'], '; още 1.'],
  ['seven works', ['Полей', 'Плеви', 'Копай', 'Режи', 'Вържи', 'Покрий'], '; още 4.'],
] as const) {
  test(`of ${count} on one day the message has three and the number of the others`, async (t) => {
    importGarden(withChores('2027-04-08', titles));
    const clock = clockAt(t, '2027-04-08T06:00');
    startReminder();
    clock.tick(HOUR);
    const words = `Днес: засади Домат Ранна зора, 10 бр.; Полей; Плеви${end}`;
    assert.deepEqual(await messages(1), [messageOf('2027-04-08', words)]);
  });
}

for (const title of ['Полей касите', 'Полей касите.', 'Полей касите...', 'Полей касите. ']) {
  test(`after the chore „${title}“ the message ends with one full stop`, async (t) => {
    importGarden(withChores('2027-04-07', [title]));
    const clock = clockAt(t, '2027-04-07T06:00');
    startReminder();
    clock.tick(HOUR);
    assert.deepEqual(await messages(1), [messageOf('2027-04-07', 'Днес: Полей касите.')]);
  });
}

const COLD_NIGHT = 'Тази нощ 2 °C. Покрий: Домат, Пипер.';
const COLD_MORNING = messageOf('2027-05-20', `Днес: извади Лук Златна глава. ${COLD_NIGHT}`);
const COLD_EVENING = messageOf('2027-05-20', COLD_NIGHT);
const ONION_MORNING = messageOf('2027-05-20', 'Днес: извади Лук Златна глава.');
// The first message after that of 2027-05-20 when the weather gives none.
const FEEDING_ENDS = messageOf('2027-05-23', 'Днес: Подхрани зеленчуците; Махни колтуците.');

test('before a cold night the crops to cover are told after the works, and once more at 17 o’clock', async (t) => {
  importGarden(SAMPLE);
  const clock = clockAt(t, '2027-05-20T06:00');
  let minC = 2;
  startReminder({ weather: () => forecastOf({ '2027-05-20': {}, '2027-05-21': { minC } })() });
  clock.tick(HOUR);
  assert.deepEqual(await messages(1), [COLD_MORNING]);
  minC = 3;
  clock.tick(10 * HOUR - MINUTE);
  // A message that went out too early would have the temperature from before.
  minC = 2;
  clock.tick(MINUTE);
  assert.deepEqual(await messages(2), [COLD_MORNING, COLD_EVENING]);
  clock.tick(3 * DAY);
  assert.deepEqual(await messages(3), [COLD_MORNING, COLD_EVENING, FEEDING_ENDS]);
});

for (const [what, days] of [
  ['a night of exactly the degrees of the crops', { '2027-05-20': {}, '2027-05-21': { minC: 5 } }],
  ['no forecast', {}],
] as const) {
  test(`with ${what} the morning has only the works and nothing comes at 17`, async (t) => {
    importGarden(SAMPLE);
    const clock = clockAt(t, '2027-05-20T06:00');
    startReminder({ weather: forecastOf(days) });
    clock.tick(HOUR);
    assert.deepEqual(await messages(1), [ONION_MORNING]);
    clock.tick(3 * DAY);
    assert.deepEqual(await messages(2), [ONION_MORNING, FEEDING_ENDS]);
  });
}

for (const [what, day, nextDay, works] of [
  ['planted today is covered', '2027-04-08', '2027-04-09', 'засади Домат Ранна зора, 10 бр.'],
  ['cleared today is not covered', '2027-10-15', '2027-10-16', 'извади Пипер Сладък рог.'],
] as const) {
  test(`what is ${what}`, async (t) => {
    importGarden(SAMPLE);
    const clock = clockAt(t, `${day}T06:00`);
    startReminder({ weather: forecastOf({ [day]: {}, [nextDay]: { minC: 2 } }) });
    const night = 'Тази нощ 2 °C. Покрий: Домат.';
    const morning = messageOf(day, `Днес: ${works} ${night}`);
    clock.tick(HOUR);
    assert.deepEqual(await messages(1), [morning]);
    clock.tick(10 * HOUR);
    assert.deepEqual(await messages(2), [morning, messageOf(day, night)]);
  });
}

test('a day without works has a message in the morning when there is a warning, and none at 17', async (t) => {
  importGarden(SAMPLE);
  const clock = clockAt(t, '2027-05-22T06:00');
  startReminder({ weather: forecastOf({ '2027-05-22': { rainMm: 14 }, '2027-05-23': {} }) });
  clock.tick(HOUR);
  const rain = messageOf('2027-05-22', 'Силен дъжд, 14 мм: не поливай.');
  assert.deepEqual(await messages(1), [rain]);
  clock.tick(DAY);
  assert.deepEqual(await messages(2), [rain, FEEDING_ENDS]);
});

test('three works at most are told, and every warning after them', async (t) => {
  importGarden(withChores('2027-05-20', ['Полей', 'Плеви', 'Копай']));
  const clock = clockAt(t, '2027-05-20T06:00');
  const today = { maxC: 36, rainMm: 14, code: 95, gustKmh: 72 };
  startReminder({ weather: forecastOf({ '2027-05-20': today, '2027-05-21': { minC: 2 } }) });
  clock.tick(HOUR);
  const works = 'Днес: извади Лук Златна глава; Полей; Плеви; още 1.';
  const warnings =
    'Жега до 36 °C. Силен дъжд, 14 мм: не поливай. Гръмотевична буря. Вятър до 72 км/ч.';
  const whole = messageOf('2027-05-20', `${works} ${COLD_NIGHT} ${warnings}`);
  assert.deepEqual(await messages(1), [whole]);
  clock.tick(10 * HOUR);
  assert.deepEqual(await messages(2), [whole, COLD_EVENING]);
});

const COLD_FORECAST = forecastOf({ '2027-05-20': {}, '2027-05-21': { minC: 2 } });

test('a site that starts between 7 and 17 sends the message of 17', async (t) => {
  importGarden(SAMPLE);
  const clock = clockAt(t, '2027-05-20T07:30');
  startReminder({ weather: COLD_FORECAST });
  clock.tick(10 * HOUR);
  assert.deepEqual(await messages(1), [COLD_EVENING]);
});

test('a site that starts after 17 sends nothing more that day', async (t) => {
  importGarden(SAMPLE);
  const clock = clockAt(t, '2027-05-20T17:30');
  startReminder({ weather: COLD_FORECAST });
  clock.tick(3 * DAY);
  assert.deepEqual(await messages(1), [FEEDING_ENDS]);
});

test('a computer that slept only at 17 sends that message when it wakes in the evening', async (t) => {
  importGarden(SAMPLE);
  const clock = clockAt(t, '2027-05-20T06:00');
  let slept = 0;
  startReminder({ now: () => new Date(Date.now() + slept), weather: COLD_FORECAST });
  clock.tick(HOUR);
  await messages(1);
  slept = 12 * HOUR;
  clock.tick(MINUTE);
  assert.deepEqual(await messages(2), [COLD_MORNING, COLD_EVENING]);
});

test('a computer that slept at 7 and at 17 sends only the morning message, which has the night too', async (t) => {
  importGarden(SAMPLE);
  const clock = clockAt(t, '2027-05-20T06:00');
  let slept = 0;
  startReminder({ now: () => new Date(Date.now() + slept), weather: COLD_FORECAST });
  slept = 12 * HOUR;
  clock.tick(MINUTE);
  assert.deepEqual(await messages(1), [COLD_MORNING]);
  clock.tick(3 * DAY);
  assert.deepEqual(await messages(2), [COLD_MORNING, FEEDING_ENDS]);
});

test('a computer that slept at 17 and wakes after midnight sends nothing about the night before', async (t) => {
  importGarden(SAMPLE);
  const clock = clockAt(t, '2027-05-20T07:30');
  let slept = 0;
  // Both nights are cold, and a message before 7 would have another temperature than the right one.
  let minC = 3;
  const weather = () => forecastOf({ '2027-05-21': { minC }, '2027-05-22': { minC } })();
  startReminder({ now: () => new Date(Date.now() + slept), weather });
  slept = 18 * HOUR;
  clock.tick(HOUR);
  minC = 2;
  slept = 23 * HOUR + 30 * MINUTE;
  clock.tick(HOUR);
  assert.deepEqual(await messages(1), [messageOf('2027-05-21', COLD_NIGHT)]);
});

test('a clock that is set back over 17 does not send the message of the evening again', async (t) => {
  importGarden(SAMPLE);
  const clock = clockAt(t, '2027-05-20T16:59');
  let ahead = 0;
  startReminder({ now: () => new Date(Date.now() + ahead), weather: COLD_FORECAST });
  clock.tick(MINUTE);
  await messages(1);
  ahead = -10 * MINUTE;
  clock.tick(3 * DAY);
  assert.deepEqual(await messages(2), [COLD_EVENING, FEEDING_ENDS]);
});

const SHOOTS_BEGIN = messageOf('2027-05-24', 'Днес: Махни колтуците.');
const SHOOTS_END = messageOf('2027-05-30', 'Днес: Махни колтуците.');

test('a site that starts at 7:30 sends nothing that day and one message the next morning', async (t) => {
  importGarden(SAMPLE);
  const clock = clockAt(t, '2027-05-23T07:30');
  startReminder();
  clock.tick(DAY);
  assert.deepEqual(await messages(1), [SHOOTS_BEGIN]);
  clock.tick(6 * DAY);
  assert.deepEqual(await messages(2), [SHOOTS_BEGIN, SHOOTS_END]);
});

test('on the day when the clocks change the message comes at 7 of the new time', async (t) => {
  importGarden(withChores('2027-03-28', ['Полей', 'Плеви']));
  const clock = clockAt(t, '2027-03-28T02:00');
  startReminder();
  // Four hours later it is 7 o'clock, because the hour after 3 is left out.
  clock.tick(4 * HOUR - MINUTE);
  // A message that went out too early would have both.
  store.tick('chore-1', '2027-03-28', VISITOR);
  clock.tick(MINUTE);
  assert.deepEqual(await messages(1), [messageOf('2027-03-28', 'Днес: Полей.')]);
});

test('a computer that slept at 7 sends the message of that day when it wakes', async (t) => {
  importGarden(SAMPLE);
  // The timers stand still while the computer sleeps, and only its time of day goes on.
  const clock = clockAt(t, '2027-04-08T06:00');
  let slept = 0;
  startReminder({ now: () => new Date(Date.now() + slept) });
  slept = 5 * HOUR;
  clock.tick(MINUTE);
  assert.deepEqual(await messages(1), [TOMATOES]);
});

test('a computer that wakes on a later day before 7 sends the message of that day at 7', async (t) => {
  importGarden(SAMPLE);
  changeCount('thyme', 5);
  const clock = clockAt(t, '2027-04-08T06:00');
  let slept = 0;
  startReminder({ now: () => new Date(Date.now() + slept) });
  slept = 7 * DAY;
  clock.tick(59 * MINUTE);
  // A message that went out too early would have the number from before.
  changeCount('thyme', 6);
  clock.tick(MINUTE);
  assert.deepEqual(await messages(1), [THYME]);
});

test('a clock that is set back over 7 does not send the message of the day again', async (t) => {
  importGarden(SAMPLE);
  const clock = clockAt(t, '2027-04-08T06:59');
  let ahead = 0;
  startReminder({ now: () => new Date(Date.now() + ahead) });
  clock.tick(MINUTE);
  await messages(1);
  ahead = -10 * MINUTE;
  clock.tick(7 * DAY + HOUR);
  assert.deepEqual(await messages(2), [TOMATOES, THYME]);
});

test('a clock that was two months ahead and is set right does not end the messages', async (t) => {
  importGarden(SAMPLE);
  const clock = clockAt(t, '2027-04-07T12:00');
  let ahead = 61 * DAY;
  startReminder({ now: () => new Date(Date.now() + ahead) });
  ahead = 0;
  clock.tick(19 * HOUR);
  assert.deepEqual(await messages(1), [TOMATOES]);
});

test('a status 500 leaves one line in the log without the topic, and the next message goes out', async (t) => {
  const log = logOf(t);
  importGarden(SAMPLE);
  const clock = clockAt(t, '2027-04-08T06:00');
  status = 500;
  startReminder();
  const written = next('line');
  clock.tick(HOUR);
  await written;
  status = 200;
  clock.tick(7 * DAY);
  assert.deepEqual(await messages(2), [TOMATOES, THYME]);
  assert.deepEqual(log, [
    'The message of 2027-04-08 was not sent: the service answered with the status 500',
  ]);
});

test('a service that cannot be reached leaves one line in the log', async (t) => {
  const log = logOf(t);
  importGarden(SAMPLE);
  const clock = clockAt(t, '2027-04-08T06:00');
  startReminder();
  await closed(service);
  const written = next('line');
  clock.tick(HOUR);
  await written;
  assert.deepEqual(log, ['The message of 2027-04-08 was not sent: ECONNREFUSED']);
});

test('a garden that cannot be read leaves one line in the log, and the next message goes out', async (t) => {
  const log = logOf(t);
  importGarden(SAMPLE);
  const clock = clockAt(t, '2027-04-08T06:00');
  let isBroken = true;
  const read = () => {
    if (isBroken) {
      throw new Error('database is locked');
    }
    return store.read();
  };
  startReminder({ store: { read } });
  clock.tick(HOUR);
  isBroken = false;
  clock.tick(7 * DAY);
  assert.deepEqual(await messages(1), [THYME]);
  assert.deepEqual(log, ['The message of 2027-04-08 was not sent: database is locked']);
});

test('without a topic no request goes out', async (t) => {
  importGarden(SAMPLE);
  const clock = clockAt(t, '2027-04-08T06:00');
  startReminder({ topic: null });
  clock.tick(HOUR);
  // This one starts too late for the day, so only the message of the next one comes from it.
  startReminder();
  clock.tick(7 * DAY);
  assert.deepEqual(await messages(1), [THYME]);
});

test('a reminder that was stopped sends nothing', async (t) => {
  importGarden(SAMPLE);
  const clock = clockAt(t, '2027-04-08T06:00');
  startReminder();
  reminders[0]?.stop();
  clock.tick(HOUR);
  startReminder();
  clock.tick(7 * DAY);
  assert.deepEqual(await messages(1), [THYME]);
});
