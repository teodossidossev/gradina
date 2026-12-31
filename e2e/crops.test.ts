import { readFileSync } from 'node:fs';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import type { Garden } from '../shared/garden.ts';

const garden = JSON.parse(
  readFileSync(new URL('../samples/garden.json', import.meta.url), 'utf8'),
) as Garden;

const serve = async (page: Page, body: Garden, owner = false): Promise<void> => {
  const answer = {
    garden: body,
    version: 1,
    visitor: { name: 'Гост', owner },
    ticks: [],
  };
  await page.route('**/api/garden', (route) => route.fulfill({ json: answer }));
  await page.route('**/api/events', (route) => route.fulfill({ status: 204 }));
};

const wishOf = (page: Page, crop: string): Locator =>
  page.getByRole('textbox', { name: `Искаме от ${crop}, кг` });

const sidewaysOf = (page: Page): Promise<number> =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test('the way from the map keeps the day and the bed, and the keyboard opens a crop', async ({
  page,
}) => {
  await serve(page, garden);
  await page.goto('/?day=2027-06-28&bed=crate-1');
  await page.getByRole('link', { name: 'Зеленчуци' }).click();
  await expect(page).toHaveURL('/crops?day=2027-06-28&bed=crate-1');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^\s*Зеленчуци\s+2027\s*$/);

  // The last link of the navigation comes before the first crop.
  await page.getByRole('link', { name: 'Записки' }).focus();
  await page.keyboard.press('Tab');
  const tomato = page.getByRole('button', { name: 'Домат' });
  await expect(tomato).toBeFocused();
  await expect(tomato).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('Enter');
  await expect(tomato).toHaveAttribute('aria-expanded', 'true');
  await expect(tomato).toBeFocused();
  await expect(page.getByRole('heading', { name: 'Ранна зора, Оранжерия запад' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 3 })).toHaveCount(3);

  await page.keyboard.press('Space');
  await expect(page.getByRole('heading', { level: 3 })).toHaveCount(0);
  await expect(page).toHaveURL('/crops?day=2027-06-28&bed=crate-1');
});

test.describe('on the server', () => {
  // No other test reads the wish of the onion there, and it is left as it was found.
  const takeAway = async (request: APIRequestContext): Promise<void> => {
    const answer = await request.put('/api/crops/onion/wish', { data: { kg: null } });
    expect(answer.ok()).toBe(true);
  };
  test.beforeEach(({ request }) => takeAway(request));
  test.afterEach(({ request }) => takeAway(request));

  test('a wish that is written with the keyboard comes to an open page, and is taken back', async ({
    context,
  }) => {
    const open = async (): Promise<Page> => {
      const page = await context.newPage();
      await page.goto('/crops?day=2027-06-28');
      await expect(wishOf(page, 'Лук')).toHaveValue('');
      return page;
    };
    const page = await open();
    const other = await open();

    await page.bringToFront();
    await wishOf(page, 'Маруля').focus();
    await page.keyboard.press('Shift+Tab');
    // The name of the lettuce stands between the two fields.
    await page.keyboard.press('Shift+Tab');
    await expect(wishOf(page, 'Лук')).toBeFocused();
    await page.keyboard.type('2.5');
    await page.keyboard.press('Enter');
    await expect(wishOf(page, 'Лук')).toHaveValue('2,5');
    await expect(wishOf(other, 'Лук')).toHaveValue('2,5');

    const undo = page.getByRole('button', { name: 'Върни' });
    await expect(undo).toHaveCount(1);
    await expect(other.getByRole('button', { name: 'Върни' })).toHaveCount(0);
    await page.keyboard.press('Tab');
    await expect(undo).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(undo).toHaveCount(0);
    await expect(wishOf(page, 'Лук')).toHaveValue('');
    await expect(wishOf(other, 'Лук')).toHaveValue('');

    // The keyboard goes on from the row.
    await page.keyboard.press('Tab');
    await expect(wishOf(page, 'Лук')).toBeFocused();
  });
});

for (const width of [390, 360]) {
  test(`at ${width} px a finger hits the field of a wish and „Върни“, and nothing scrolls sideways`, async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: true });
    const page = await context.newPage();
    // How high the part is in which a finger hits it, through its middle.
    const heightOf = (one: Locator): Promise<number> =>
      one.evaluate((element) => {
        element.scrollIntoView({ block: 'center' });
        const { left, top, width, height } = element.getBoundingClientRect();
        const middle = top + height / 2;
        const isHit = (y: number): boolean =>
          document.elementFromPoint(left + width / 2, y) === element;
        let [up, down] = [0, 0];
        while (isHit(middle - up - 0.5)) up += 0.5;
        while (isHit(middle + down + 0.5)) down += 0.5;
        return up + down;
      });

    for (const [body, name] of [
      [garden, 'Домат'],
      [wide, longName],
    ] as const) {
      await serve(page, body, true);
      let number = 1;
      await page.route('**/api/crops/tomato/wish', (route) =>
        route.fulfill({ json: { number: ++number } }),
      );
      await page.goto('/crops?day=2027-06-28');
      const field = wishOf(page, name);
      await field.fill('9999,99');
      await field.press('Enter');
      const undo = page.getByRole('button', { name: 'Върни' });
      await expect(undo).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      expect(await heightOf(field)).toBeGreaterThanOrEqual(43.5);
      expect(await heightOf(undo)).toBeGreaterThanOrEqual(43.5);
      // The whole number is seen.
      expect(await field.evaluate((one) => one.scrollWidth - one.clientWidth)).toBe(0);
      expect(await sidewaysOf(page)).toBe(0);

      await field.fill('много');
      await field.press('Enter');
      await expect(page.getByText('Напиши килограми, например 2,5,')).toBeVisible();
      expect(await sidewaysOf(page)).toBe(0);
    }
    await context.close();
  });
}

// Names as long as the schema allows, without a place to break, and a second year to choose.
const longName = 'Щ'.repeat(80);
const wide: Garden = {
  ...garden,
  crops: garden.crops.map((crop) => (crop.id === 'tomato' ? { ...crop, name: longName } : crop)),
  varieties: garden.varieties.map((one) => ({ ...one, name: longName })),
  beds: garden.beds.map((bed) => ({ ...bed, name: longName })),
  plantings: garden.plantings.map((one) =>
    one.id === 'thyme' ? { ...one, harvest: { from: '2028-06-01', to: '2028-09-30' } } : one,
  ),
};

for (const width of [1440, 390, 360]) {
  test(`at ${width} px nothing scrolls sideways, also with long names in open rows`, async ({
    browser,
  }) => {
    const hasTouch = width < 700;
    const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch });
    const page = await context.newPage();

    for (const body of [garden, wide]) {
      await serve(page, body);
      await page.goto('/crops?day=2027-06-28');
      const crops = page.locator('.crop button');
      await expect(crops.first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      expect(await sidewaysOf(page)).toBe(0);

      const links = page.getByRole('navigation', { name: 'Страници' }).getByRole('link');
      await expect(links).toHaveCount(4);
      const boxes = await links.evaluateAll((all) =>
        all.map((link) => {
          const { top, right } = link.getBoundingClientRect();
          return { top, right };
        }),
      );
      expect(new Set(boxes.map(({ top }) => top)).size).toBe(1);
      expect(Math.max(...boxes.map(({ right }) => right))).toBeLessThanOrEqual(width);

      if (hasTouch) {
        const heights = await crops.evaluateAll((all) =>
          all.map((one) => one.getBoundingClientRect().height),
        );
        expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
      }
      await crops.evaluateAll((all) => all.forEach((one) => (one as HTMLButtonElement).click()));
      await expect(page.locator('.planting').first()).toBeVisible();
      expect(await sidewaysOf(page)).toBe(0);
    }
    await expect(page.getByRole('combobox', { name: 'Година' })).toBeVisible();
    await context.close();
  });
}
