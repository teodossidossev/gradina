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
import type { Garden } from '../shared/garden.ts';
import type { Tick } from '../shared/works.ts';

const garden = JSON.parse(
  readFileSync(new URL('../samples/garden.json', import.meta.url), 'utf8'),
) as Garden;

const answer = {
  json: { garden, version: 1, visitor: { name: 'Гост', owner: false }, ticks: [] },
};

// The garden with no ticks, whatever stands on the server that all tests share.
const serve = async (page: Page): Promise<void> => {
  await page.route('**/api/garden', (route) => route.fulfill(answer));
  await page.route('**/api/events', (route) => route.fulfill({ status: 204 }));
};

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

  // The three links to the pages and the three buttons of the top come first.
  for (let before = 6; before > 0; before--) {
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
const openWindow = async (browser: Browser, width: number) => {
  const hasTouch = width < 700;
  const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch });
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

// The widths between are those at which the rows change how they stand.
for (const width of [1440, 1024, 768, 700, 390, 360]) {
  test(`at ${width} px nothing scrolls sideways, also with long names in the rows`, async ({
    browser,
  }) => {
    const { context, page, ticks, hasTouch } = await openWindow(browser, width);
    await page.route('**/api/ticks/*', async (route) => {
      const tick = longTickOf(decodeURIComponent(route.request().url().split('/').at(-1)!));
      ticks.push(tick);
      await route.fulfill({ json: tick });
    });

    for (const [address, rows] of [
      ['/calendar', 20],
      ['/', 2],
    ] as const) {
      ticks.length = 0;
      await page.goto(address);
      const boxes = page.locator('app-work-list input');
      await expect(boxes.first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      expect(await sidewaysOf(page)).toBe(0);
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
