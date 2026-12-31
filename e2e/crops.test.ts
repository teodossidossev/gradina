import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import type { Garden } from '../shared/garden.ts';

const garden = JSON.parse(
  readFileSync(new URL('../samples/garden.json', import.meta.url), 'utf8'),
) as Garden;

const serve = async (page: Page, body: Garden): Promise<void> => {
  const answer = {
    garden: body,
    version: 1,
    visitor: { name: 'Гост', owner: false },
    ticks: [],
  };
  await page.route('**/api/garden', (route) => route.fulfill({ json: answer }));
  await page.route('**/api/events', (route) => route.fulfill({ status: 204 }));
};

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
