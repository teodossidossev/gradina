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

test.describe('on the server', () => {
  const WORDS = 'Проба с клавиатурата.';
  // The server is shared, so nothing of this test stays there, also when it fails.
  const takeAway = async (request: APIRequestContext): Promise<void> => {
    const read = await request.get('/api/garden');
    expect(read.ok()).toBe(true);
    const { journal } = ((await read.json()) as { garden: Garden }).garden;
    for (const { id } of journal.filter(({ text }) => text.startsWith(WORDS))) {
      const removal = await request.delete(`/api/journal/${id}`, {
        headers: { 'content-type': 'application/json' },
      });
      expect(removal.ok()).toBe(true);
    }
  };
  test.afterEach(({ request }) => takeAway(request));

  test('an owner writes an entry with the keyboard, corrects it and takes that back', async ({
    page,
  }) => {
    await page.clock.setFixedTime(new Date('2027-06-28T12:00:00'));
    await page.goto('/journal?bed=crate-1');
    const form = page.getByRole('form', { name: 'Нов запис' });
    await expect(form).toBeVisible();
    const tabTo = async (one: Locator): Promise<void> => {
      // The parts of the day are more than one step.
      for (let step = 0; step < 10; step++) {
        await page.keyboard.press('Tab');
        if (await one.evaluate((element) => element === document.activeElement)) {
          return;
        }
      }
      await expect(one).toBeFocused();
    };

    await page.getByRole('link', { name: 'Чат' }).focus();
    await page.keyboard.press('Tab');
    await expect(form.getByRole('textbox', { name: 'Какво видя' })).toBeFocused();
    await page.keyboard.type(WORDS);
    const day = form.getByLabel('Ден');
    const save = form.getByRole('button', { name: 'Запиши' });
    await tabTo(day);
    // The other parts of the day stay while one is written anew. The language of the browser says
    // whether the day or the month comes first, so both get the same number.
    await page.keyboard.press('Backspace');
    await expect(save).toBeDisabled();
    await page.keyboard.type('0606');
    await expect(day).toHaveValue('2027-06-06');
    await tabTo(form.getByRole('combobox', { name: 'Леха' }));
    await page.keyboard.press('ArrowDown');
    await tabTo(form.getByRole('textbox', { name: 'Килограми' }));
    await page.keyboard.type('2.5');
    await tabTo(save);
    await page.keyboard.press('Enter');

    const entry = page.getByRole('article').filter({ hasText: WORDS });
    await expect(entry).toBeFocused();
    await expect(entry.getByRole('heading')).toHaveText(/^\s*6\sюни\s*$/);
    await expect(entry).toContainText(/Каса 2 · 2,5\sкг/);
    await expect(page).toHaveURL('/journal?bed=crate-1&year=2027');

    await page.keyboard.press('Tab');
    await expect(entry.getByRole('button', { name: 'Поправи записа от 6 юни' })).toBeFocused();
    await page.keyboard.press('Enter');
    // The words stand in a field now, which the filter by text does not see.
    const correction = page.getByRole('form', { name: 'Поправка на записа от 6 юни' });
    await expect(correction.getByRole('textbox', { name: 'Какво видя' })).toBeFocused();
    await page.keyboard.press('Control+End');
    await page.keyboard.type(' И още нещо.');
    await tabTo(correction.getByRole('button', { name: 'Запиши' }));
    await page.keyboard.press('Enter');
    await expect(entry.locator('.words')).toHaveText(`${WORDS} И още нещо.`);
    await expect(entry).toBeFocused();

    await tabTo(entry.getByRole('button', { name: 'Върни записа от 6 юни' }));
    await page.keyboard.press('Enter');
    await expect(entry.locator('.words')).toHaveText(WORDS);
    await expect(entry.getByRole('button', { name: /^Върни/ })).toHaveCount(0);
    await page.reload();
    await expect(entry.locator('.words')).toHaveText(WORDS);
  });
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

  test(`at ${width} px an owner finds room for the fields, the buttons and what they say`, async ({
    browser,
  }) => {
    const hasTouch = width < 700;
    const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch });
    const page = await context.newPage();
    const expectRoom = async (): Promise<void> => {
      expect(await sidewaysOf(page)).toBe(0);
      const controls = page.locator('.content :is(button, input, select, textarea)');
      const boxes = await controls.evaluateAll((all) =>
        all.map((one) => {
          const { right, width, height } = one.getBoundingClientRect();
          return { name: one.getAttribute('aria-label') ?? one.id, right, width, height };
        }),
      );
      for (const { name, ...box } of boxes) {
        expect(box.right, name).toBeLessThanOrEqual(width);
        expect(Math.min(box.width, box.height), name).toBeGreaterThanOrEqual(hasTouch ? 44 : 36);
      }
    };

    for (const body of [garden, wide]) {
      await serve(page, body, true);
      // The first write is refused, and every one after it is kept. Of those only a removal is seen in
      // the garden.
      let number = 0;
      await page.route('**/api/journal/*', async (route) => {
        if (route.request().method() === 'DELETE') {
          const id = route.request().url().split('/').at(-1);
          await serve(
            page,
            { ...body, journal: body.journal.filter((one) => one.id !== id) },
            true,
          );
        }
        await route.fulfill(number++ === 0 ? { status: 500, json: {} } : { json: { number } });
      });
      await page.route('**/api/changes/*/undo', (route) =>
        route.fulfill({
          status: 409,
          json: {
            text: 'След тази промяна същото е променяно пак, затова тя не може да се върне.',
          },
        }),
      );
      await page.goto('/journal');
      const form = page.getByRole('form', { name: 'Нов запис' });
      await form.getByRole('textbox', { name: 'Какво видя' }).fill('Полях');
      await form.getByRole('textbox', { name: 'Килограми' }).fill('много');
      await form.getByRole('button', { name: 'Запиши' }).click();
      await expect(form.getByText('Напиши число, например 2,5.')).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await expectRoom();

      const last = page.locator('.entry').last();
      await last.getByRole('button', { name: /^Поправи/ }).click();
      await last.getByRole('textbox', { name: 'Какво видя' }).fill('Полях');
      await last.getByRole('button', { name: /^Запиши/ }).click();
      await expect(last.getByText('Не се записа. Опитай пак.')).toBeVisible();
      await expectRoom();
      await last.getByRole('button', { name: /^Запиши/ }).click();
      await expect(last.getByRole('button')).toHaveCount(3);
      await last.getByRole('button', { name: /^Върни/ }).click();
      await expect(last.getByRole('alert')).toBeVisible();
      await expectRoom();
      await last.getByRole('button', { name: /^Махни/ }).click();
      await expect(last.getByRole('button')).toHaveCount(1);
      await expectRoom();
    }
    await context.close();
  });
}
