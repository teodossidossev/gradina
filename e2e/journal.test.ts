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
  await page.clock.setFixedTime(new Date('2027-06-28T12:00:00'));
};

const sidewaysOf = (page: Page): Promise<number> =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

const entry = garden.journal[0]!;

test('the way from the map leads to the entries of the year, and another year is chosen', async ({
  page,
}) => {
  await serve(page, {
    ...garden,
    journal: [
      ...garden.journal,
      { ...entry, id: 'old', day: '2026-05-02', text: 'Копах лехите.\nСложих тор.' },
    ],
  });
  await page.goto('/?day=2027-06-28&bed=crate-1');
  await page.getByRole('link', { name: 'Дневник' }).click();
  await expect(page).toHaveURL('/journal?day=2027-06-28&bed=crate-1');
  const days = page.getByRole('heading', { level: 2 });
  await expect(days).toHaveText([/^\s*15\sюли\s*$/, /^\s*15\sюни\s*$/]);
  await expect(page.getByText('Набрах 1,2 кг пипер.')).toBeVisible();
  await expect(page.getByText('Видях мана по доматите Ранна зора.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Източник' })).toBeVisible();

  const year = page.getByRole('combobox', { name: 'Година' });
  await year.selectOption('2026');
  await expect(page).toHaveURL('/journal?day=2027-06-28&bed=crate-1&year=2026');
  await expect(days).toHaveText([/^\s*2\sмай\s*$/]);
  await page.reload();
  await expect(year).toHaveValue('2026');
  await expect(days).toHaveText([/^\s*2\sмай\s*$/]);
  // Each line of the words stands on its own.
  expect(await page.locator('.words').innerText()).toBe('Копах лехите.\nСложих тор.');

  await page.goBack();
  await expect(year).toHaveValue('2027');
  await expect(days).toHaveCount(2);
  await page.goForward();
  await expect(year).toHaveValue('2026');
  await expect(days).toHaveCount(1);
});

// Names as long as the schema allows and words without a place to break, with a wide table.
const long = 'Щ'.repeat(80);
const wide: Garden = {
  ...garden,
  beds: garden.beds.map((bed) => ({ ...bed, name: long })),
  crops: garden.crops.map((crop) => ({ ...crop, name: long })),
  varieties: garden.varieties.map((one) => ({ ...one, name: long })),
  journal: [
    { ...entry, id: 'old', day: '2026-05-02' },
    {
      ...entry,
      kg: 9999.99,
      text: 'щ'.repeat(300),
      treatment: `## ${long}\n\n| ${'Краставица | '.repeat(8)}\n|${'-|'.repeat(8)}\n\n${'щ'.repeat(200)}`,
    },
  ],
};

for (const width of [1440, 390, 360]) {
  test(`at ${width} px nothing scrolls sideways, also with long names and words`, async ({
    browser,
  }) => {
    const hasTouch = width < 700;
    const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch });
    const page = await context.newPage();
    for (const body of [garden, wide]) {
      await serve(page, body);
      await page.goto('/journal');
      await expect(page.locator('.entry').first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      expect(await sidewaysOf(page)).toBe(0);
    }
    await expect(page.locator('.table')).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Година' })).toBeInViewport({ ratio: 1 });
    await context.close();
  });
}
