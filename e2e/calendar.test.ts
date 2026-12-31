import { readFileSync } from 'node:fs';
import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from '@playwright/test';
import { addDays, type Day } from '../shared/day.ts';
import type { Garden } from '../shared/garden.ts';
import type { ForecastDay } from '../shared/weather.ts';
import type { Tick } from '../shared/works.ts';

const garden = JSON.parse(
  readFileSync(new URL('../samples/garden.json', import.meta.url), 'utf8'),
) as Garden;

const answer = {
  json: { garden, version: 1, visitor: { name: 'Гост', owner: false }, ticks: [] },
};

const serveForecast = (page: Page, days: ForecastDay[]): Promise<unknown> =>
  page.route('**/api/weather', (route) => route.fulfill({ json: { days } }));

// The garden with no ticks and no forecast, whatever stands on the server that all tests share.
const serve = async (page: Page): Promise<void> => {
  await page.route('**/api/garden', (route) => route.fulfill(answer));
  await page.route('**/api/events', (route) => route.fulfill({ status: 204 }));
  await serveForecast(page, []);
};

// Seven days with the widest numbers that a garden can meet.
const forecastFrom = (first: Day): ForecastDay[] =>
  Array.from({ length: 7 }, (_, index) => ({
    day: addDays(first, index),
    minC: -22.7,
    maxC: -11.2,
    rainMm: 128,
    code: 0,
    gustKmh: 20,
  }));

const weather = (page: Page): Locator => page.getByRole('table', { name: 'Времето' });

const strip = (page: Page): Locator => page.getByRole('slider', { name: 'Ден от годината' });

const weekOf = (page: Page, days: string): Locator =>
  page.locator('.week').filter({ has: page.getByRole('heading', { name: days }) });

const rowIn = (part: Locator, words: string): Locator =>
  part.getByRole('listitem').filter({ hasText: words });

const sidewaysOf = (page: Page): Promise<number> =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe('on the server', () => {
  const work = `/api/ticks/${encodeURIComponent('side-shoots:2027-08-16')}`;

  // No other test opens this week, and it is left as it was found.
  const takeAway = async (request: APIRequestContext): Promise<void> => {
    expect((await request.delete(work)).ok()).toBe(true);
  };
  test.beforeEach(({ request }) => takeAway(request));
  test.afterEach(({ request }) => takeAway(request));

  const open = async (context: BrowserContext, address: string): Promise<Page> => {
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date('2027-08-18T12:00:00'));
    await page.goto(address);
    return page;
  };

  test('a work that is ticked in the calendar is done on the map and on a page that was open', async ({
    context,
  }) => {
    // The same words stand also among the late works, so the row is looked for in its week.
    const inCalendar = (page: Page): Locator =>
      rowIn(weekOf(page, 'Тази седмица, 16 – 22 август'), 'Махни колтуците');
    const calendar = await open(context, '/calendar');
    const other = await open(context, '/calendar');
    for (const page of [calendar, other]) {
      await expect(inCalendar(page).getByRole('checkbox')).not.toBeChecked();
    }

    await inCalendar(calendar).getByRole('checkbox', { name: 'Махни колтуците' }).check();
    await expect(inCalendar(calendar)).toContainText('свършено на');

    await expect(inCalendar(other).getByRole('checkbox')).toBeChecked();
    await expect(inCalendar(other)).toContainText('свършено на');

    await calendar.getByRole('link', { name: 'Карта' }).click();
    const onMap = rowIn(calendar.getByRole('region', { name: 'Тази седмица' }), 'Махни колтуците');
    await expect(onMap.getByRole('checkbox')).toBeChecked();
    await expect(onMap).toContainText('свършено на');
  });
});

test('a tick that is refused goes back, says so in its row and keeps the focus', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2027-06-28T12:00:00'));
  await serve(page);
  await page.route('**/api/ticks/*', (route) => route.fulfill({ status: 500, json: {} }));
  await page.goto('/calendar');
  const row = rowIn(weekOf(page, 'Тази седмица, 28 юни – 4 юли'), 'Подхрани зеленчуците');
  const box = row.getByRole('checkbox');
  await box.click();
  await expect(row.getByRole('alert')).toHaveText('Не се записа. Опитай пак.');
  await expect(box).not.toBeChecked();
  await expect(box).toBeFocused();
  await expect(page.getByRole('alert')).toHaveCount(1);
});

test('the keyboard alone changes the day, ticks a work, opens its note and goes to its bed', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2027-01-05T12:00:00'));
  await serve(page);
  // The answer is late, so that the box is checked before it.
  await page.route('**/api/ticks/*', () => new Promise(() => undefined));
  await page.goto('/calendar?day=2027-08-24');
  await expect(strip(page)).toBeVisible();

  // The six links to the pages and the three buttons of the top come first.
  for (let before = 9; before > 0; before--) {
    await page.keyboard.press('Tab');
  }
  await page.keyboard.press('Tab');
  await expect(strip(page)).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page).toHaveURL('/calendar?day=2027-08-25');

  await page.keyboard.press('Tab');
  const row = rowIn(weekOf(page, '23 – 29 август'), 'Махни колтуците');
  const box = row.getByRole('checkbox', { name: 'Махни колтуците' });
  await expect(box).toBeFocused();
  await expect(box).toHaveAccessibleDescription('до 29 авг');
  await page.keyboard.press('Space');
  await expect(box).toBeChecked();
  await expect(box).toBeFocused();
  await expect(box).toHaveAccessibleDescription(/^до\s29\sавг\sсвършено\sна\s/);

  // Over its two beds.
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(row.getByRole('button', { name: 'Как?' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(row).toContainText('Сутрин, докато са малки.');

  await page.keyboard.press('Shift+Tab');
  await expect(row.getByRole('link', { name: 'Кръгла леха запад' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/?day=2027-08-23&bed=round-west');
  await expect(page.getByRole('region', { name: 'Кръгла леха запад' })).toBeVisible();
});

// A tick with the longest words: a long name and a day of another year.
const longTickOf = (work: string): Tick => ({
  work,
  day: '2026-12-31',
  who: 'Гостенка Примерна от съседната градина',
});

// A window so wide, for a finger on a phone, and the ticks that its server has.
const openWindow = async (browser: Browser, width: number, height = 844) => {
  const hasTouch = width < 700;
  const context = await browser.newContext({ viewport: { width, height }, hasTouch });
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date('2027-06-28T12:00:00'));
  await serve(page);
  const ticks: Tick[] = [];
  await page.route('**/api/garden', (route) => route.fulfill({ json: { ...answer.json, ticks } }));
  return { context, page, ticks, hasTouch };
};

test('at 360 px a refused removal leaves both texts of the row whole, one below the other', async ({
  browser,
}) => {
  const { context, page, ticks } = await openWindow(browser, 360);
  ticks.push(longTickOf('feeding:2027-06-28'));
  await page.route('**/api/ticks/*', (route) => route.fulfill({ status: 500, json: {} }));
  await page.goto('/calendar');
  const row = rowIn(weekOf(page, 'Тази седмица, 28 юни – 4 юли'), 'Подхрани зеленчуците');
  await row.getByRole('checkbox').click();

  const refusal = row.getByRole('alert');
  await expect(refusal).toHaveText('Не се записа. Опитай пак.');
  const done = row.getByText('Гостенка Примерна от съседната градина');
  await expect(done).toContainText('свършено на');
  for (const text of [done, refusal]) {
    const isCut = await text.evaluate(
      (one) => one.scrollWidth > one.clientWidth || one.scrollHeight > one.clientHeight,
    );
    expect(isCut).toBe(false);
  }
  const [above, below] = [await done.boundingBox(), await refusal.boundingBox()];
  expect(below!.y).toBeGreaterThanOrEqual(above!.y + above!.height);
  await context.close();
});

// Every tick is kept as this one.
const keepTicks = (page: Page, ticks: Tick[], tickOf: (work: string) => Tick): Promise<unknown> =>
  page.route('**/api/ticks/*', async (route) => {
    const tick = tickOf(decodeURIComponent(route.request().url().split('/').at(-1)!));
    ticks.push(tick);
    await route.fulfill({ json: tick });
  });

const late = (page: Page): Locator => page.getByRole('region', { name: 'Закъсняло' });

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const) {
  test.describe(`many late works at ${width} x ${height}`, () => {
    const button = (page: Page): Locator =>
      late(page).getByRole('button', { name: /Покажи|Скрий/ });
    const thisWeek = (page: Page): Locator =>
      page.getByRole('heading', { name: 'Тази седмица, 28 юни – 4 юли' });

    // On this day the sample has 21 late works.
    const open = async (browser: Browser) => {
      const { context, page, ticks } = await openWindow(browser, width, height);
      await keepTicks(page, ticks, (work) => ({ work, day: '2027-06-28', who: 'Гост' }));
      await page.goto('/calendar');
      await expect(late(page)).toContainText('21 работи без отметка');
      await page.evaluate(() => document.fonts.ready);
      return { context, page };
    };

    test('are one line, and the week of today is in view', async ({ browser }) => {
      const { context, page } = await open(browser);
      await expect(late(page).getByRole('checkbox')).toHaveCount(0);
      const words = await late(page).getByText('без отметка').boundingBox();
      const pressed = await button(page).boundingBox();
      expect(words!.y).toBeGreaterThanOrEqual(pressed!.y);
      expect(words!.y + words!.height).toBeLessThanOrEqual(pressed!.y + pressed!.height);
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      await expect(thisWeek(page)).toBeInViewport({ ratio: 1 });
      await context.close();
    });

    test('leave the week of today in view, also below the weather', async ({ browser }) => {
      const { context, page } = await openWindow(browser, width, height);
      await serveForecast(page, forecastFrom('2027-06-28'));
      await page.goto('/calendar');
      await expect(weather(page)).toBeInViewport({ ratio: 1 });
      await expect(late(page)).toContainText('21 работи без отметка');
      await page.evaluate(() => document.fonts.ready);
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      await expect(thisWeek(page)).toBeInViewport({ ratio: 1 });
      await context.close();
    });

    test('open below the button, are counted while they are ticked, and close', async ({
      browser,
    }) => {
      const { context, page } = await open(browser);
      // A page that is scrolled a little must not jump either.
      await page.evaluate(() => window.scrollTo(0, 30));
      const place = await button(page).boundingBox();
      const isInPlace = async (): Promise<void> => {
        const now = await button(page).boundingBox();
        expect([now!.x, now!.y]).toEqual([place!.x, place!.y]);
      };

      await button(page).click();
      const boxes = late(page).getByRole('checkbox');
      await expect(boxes).toHaveCount(21);
      await isInPlace();
      await boxes.nth(1).check();
      await expect(late(page)).toContainText('20 работи без отметка');
      await expect(late(page).getByText('свършено на')).toHaveCount(1);
      await expect(boxes).toHaveCount(21);
      await isInPlace();

      await button(page).click();
      await expect(boxes).toHaveCount(0);
      await expect(late(page)).toContainText('20 работи без отметка');
      await isInPlace();
      await context.close();
    });

    test('open, are ticked and close with the keyboard alone', async ({ browser }) => {
      const { context, page } = await open(browser);
      await strip(page).focus();
      await page.keyboard.press('Tab');
      await expect(button(page)).toBeFocused();
      await expect(button(page)).toHaveAccessibleDescription(/^Закъсняло 21\sработи без отметка$/);
      await page.keyboard.press('Enter');
      await expect(button(page)).toHaveText('Скрий');
      await expect(button(page)).toBeFocused();

      await page.keyboard.press('Tab');
      const first = late(page).getByRole('checkbox').first();
      await expect(first).toBeFocused();
      await page.keyboard.press('Space');
      await expect(first).toBeChecked();
      await expect(late(page)).toContainText('20 работи без отметка');

      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Space');
      await expect(late(page).getByRole('checkbox')).toHaveCount(0);
      await expect(button(page)).toHaveText('Покажи');
      await expect(button(page)).toBeFocused();
      await context.close();
    });
  });
}

test('at 360 px the days of the weather stand apart, and nothing scrolls sideways', async ({
  browser,
}) => {
  const { context, page } = await openWindow(browser, 360);
  // The days of this week have two digits each, so its heads are the widest.
  await page.clock.setFixedTime(new Date('2027-06-20T12:00:00'));
  await serveForecast(page, forecastFrom('2027-06-20'));
  await page.goto('/calendar');
  const heads = weather(page).getByRole('columnheader');
  await expect(heads).toHaveCount(7);
  await expect(page.locator('app-work-list input').first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  expect(await sidewaysOf(page)).toBe(0);

  const seen = await heads.locator('[aria-hidden]').evaluateAll((all) =>
    all.map((one) => {
      const { left, right } = one.getBoundingClientRect();
      return { left, right };
    }),
  );
  const gaps = seen.slice(1).map(({ left }, index) => left - seen[index]!.right);
  expect(Math.min(...gaps)).toBeGreaterThanOrEqual(4);
  // A table that is a little too wide goes into the padding of its card, which scrolls nothing.
  const left = await weather(page).evaluate((table) => {
    const card = table.parentElement!;
    const { paddingLeft, paddingRight } = getComputedStyle(card);
    return (
      card.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight) - table.clientWidth
    );
  });
  expect(left).toBeGreaterThanOrEqual(0);
  await context.close();
});

// The widths between are those at which the rows change how they stand.
for (const width of [1440, 1024, 768, 700, 390, 360]) {
  test(`at ${width} px nothing scrolls sideways, also with long names in the rows`, async ({
    browser,
  }) => {
    const { context, page, ticks, hasTouch } = await openWindow(browser, width);
    await keepTicks(page, ticks, longTickOf);

    for (const [address, rows] of [
      ['/calendar', 40],
      ['/', 2],
    ] as const) {
      ticks.length = 0;
      await page.goto(address);
      const boxes = page.locator('app-work-list input');
      await expect(boxes.first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      expect(await sidewaysOf(page)).toBe(0);
      if (address === '/calendar') {
        const show = late(page).getByRole('button', { name: 'Покажи' });
        if (hasTouch) {
          expect((await show.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        }
        await show.click();
        await expect(late(page).getByRole('checkbox')).toHaveCount(21);
        expect(await sidewaysOf(page)).toBe(0);
      }
      const count = await boxes.count();
      expect(count).toBeGreaterThanOrEqual(rows);
      if (hasTouch) {
        const heights = await boxes.evaluateAll((all) =>
          all.map((box) => box.getBoundingClientRect().height),
        );
        expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
      }

      await boxes.evaluateAll((all) => all.forEach((box) => (box as HTMLInputElement).click()));
      await expect(page.locator('.state', { hasText: 'Гостенка' })).toHaveCount(count);
      expect(await sidewaysOf(page)).toBe(0);
    }
    await context.close();
  });
}
