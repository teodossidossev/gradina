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
  await page.route('**/api/photos/*', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1067"/>',
    }),
  );
  await page.clock.setFixedTime(new Date('2027-06-28T12:00:00'));
};

// Stands in the metadata of every photo that is drawn here.
const PLACE = 'a made-up place';

// A JPEG that is green on its left half and blue on its right one, with an EXIF block of the place and
// of the way in which the camera was held: 1 as the picture lies, 6 upright with its left side on top.
const drawPhoto = async (
  page: Page,
  width: number,
  height: number,
  orientation = 1,
): Promise<Buffer> => {
  const address = await page.evaluate(
    ([width, height]) => {
      const canvas = Object.assign(document.createElement('canvas'), { width, height });
      const context = canvas.getContext('2d')!;
      context.fillStyle = 'rgb(0 160 0)';
      context.fillRect(0, 0, width, height);
      context.fillStyle = 'rgb(0 0 200)';
      context.fillRect(width / 2, 0, width / 2, height);
      return canvas.toDataURL('image/jpeg');
    },
    [width, height] as const,
  );
  const jpeg = bytesOf(address);
  const place = Buffer.from(`${PLACE}\0`);
  // The head, the number of the fields, two of them, and no other list of fields after this one.
  const fields = Buffer.alloc(8 + 2 + 2 * 12 + 4);
  fields.write('II*\0', 'latin1');
  fields.writeUInt32LE(8, 4);
  fields.writeUInt16LE(2, 8);
  // The description of the picture: a text of this length, which stands after the fields.
  fields.writeUInt16LE(0x010e, 10);
  fields.writeUInt16LE(2, 12);
  fields.writeUInt32LE(place.length, 14);
  fields.writeUInt32LE(fields.length, 18);
  // The orientation: one short number.
  fields.writeUInt16LE(0x0112, 22);
  fields.writeUInt16LE(3, 24);
  fields.writeUInt32LE(1, 26);
  fields.writeUInt16LE(orientation, 30);
  const block = Buffer.concat([Buffer.from('Exif\0\0'), fields, place]);
  const start = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, 0]);
  start.writeUInt16BE(block.length + 2, 4);
  return Buffer.concat([start, block, jpeg.subarray(2)]);
};

const bytesOf = (dataAddress: string): Buffer => Buffer.from(dataAddress.split(',')[1]!, 'base64');

const hasMetadata = (jpeg: Buffer): boolean => jpeg.includes('Exif') || jpeg.includes(PLACE);

const choosePhotos = async (page: Page, form: Locator, photos: Buffer[]): Promise<void> => {
  const opened = page.waitForEvent('filechooser');
  await form.getByRole('button', { name: 'Избери снимка' }).click();
  await (
    await opened
  ).setFiles(
    photos.map((buffer, index) => ({ name: `${index}.jpg`, mimeType: 'image/jpeg', buffer })),
  );
};

const sizeOf = (picture: Locator): Promise<number[]> =>
  picture.evaluate(async (image: HTMLImageElement) => {
    await image.decode();
    return [image.naturalWidth, image.naturalHeight];
  });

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

test('a photo is made anew: small enough, upright and without its metadata', async ({ page }) => {
  await serve(page, garden, true);
  await page.goto('/journal');
  const form = page.getByRole('form', { name: 'Нов запис' });
  await expect(form).toBeVisible();
  const photos = [
    await drawPhoto(page, 3000, 2000, 6),
    await drawPhoto(page, 640, 480),
    await drawPhoto(page, 1200, 1600),
    await drawPhoto(page, 1200, 1601),
    await drawPhoto(page, 4000, 1),
  ];
  expect(photos.every(hasMetadata)).toBe(true);
  await choosePhotos(page, form, photos);
  const pictures = form.getByRole('img');
  await expect(pictures).toHaveCount(5);
  const all = await pictures.all();
  expect(await Promise.all(all.map(sizeOf))).toEqual([
    [1067, 1600],
    [640, 480],
    [1200, 1600],
    [1199, 1600],
    [1600, 1],
  ]);
  for (const picture of all) {
    const anew = bytesOf((await picture.getAttribute('src'))!);
    expect([...anew.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    expect(hasMetadata(anew)).toBe(false);
  }
  // What was on the left while the camera was held upright is on top.
  const [top, bottom] = await pictures.first().evaluate((image: HTMLImageElement) => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 1067, height: 1600 });
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    return [100, 1500].map((y) => [...context.getImageData(500, y, 1, 1).data]);
  });
  expect(top![1]).toBeGreaterThan(top![2]!);
  expect(bottom![2]).toBeGreaterThan(bottom![1]!);

  await choosePhotos(page, form, [Buffer.from('This is no picture.')]);
  await expect(form.getByText('Тази снимка не се отваря. Избери друга.')).toBeVisible();
  await expect(pictures).toHaveCount(5);
});

// The server is shared, so the entries of a test do not stay there, also when it fails.
const takeAway = async (request: APIRequestContext, words: string): Promise<void> => {
  const read = await request.get('/api/garden');
  expect(read.ok()).toBe(true);
  const { journal } = ((await read.json()) as { garden: Garden }).garden;
  for (const { id } of journal.filter(({ text }) => text.startsWith(words))) {
    const removal = await request.delete(`/api/journal/${id}`, {
      headers: { 'content-type': 'application/json' },
    });
    expect(removal.ok()).toBe(true);
  }
};

test.describe('on the server', () => {
  const WORDS = 'Проба с клавиатурата.';
  test.afterEach(({ request }) => takeAway(request, WORDS));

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

test.describe('on the server with a photo', () => {
  const WORDS = 'Проба със снимка.';
  test.afterEach(({ request }) => takeAway(request, WORDS));

  test('a photo goes from the form to its entry, smaller and without its metadata', async ({
    page,
  }) => {
    await page.clock.setFixedTime(new Date('2027-06-28T12:00:00'));
    await page.goto('/journal');
    const form = page.getByRole('form', { name: 'Нов запис' });
    await form.getByRole('textbox', { name: 'Какво видя' }).fill(WORDS);
    const photo = await drawPhoto(page, 3000, 2000);
    expect(hasMetadata(photo)).toBe(true);
    await choosePhotos(page, form, [photo]);
    await expect(form.getByRole('img', { name: 'Снимка 1' })).toBeVisible();
    await form.getByRole('button', { name: 'Запиши' }).click();

    const entry = page.getByRole('article').filter({ hasText: WORDS });
    const picture = entry.getByRole('img', { name: 'Снимка 1 от 28 юни' });
    expect(await sizeOf(picture)).toEqual([1600, 1067]);
    await expect(form.getByRole('img')).toHaveCount(0);
    const address = (await entry
      .getByRole('link', { name: 'Снимка 1 от 28 юни' })
      .getAttribute('href'))!;
    const served = await page.request.get(address);
    expect(served.headers()['content-type']).toBe('image/jpeg');
    expect(hasMetadata(await served.body())).toBe(false);

    await picture.click();
    await expect(page).toHaveURL(address);
    await page.goBack();
    await expect(page).toHaveURL('/journal?year=2027');
    await expect(picture).toBeVisible();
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
      photos: Array.from('abcdef', (letter) => `${letter.repeat(64)}.jpg`),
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
      const controls = page
        .locator('.content :is(button, input, select, textarea)')
        .filter({ visible: true });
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
      await expect(form.getByRole('button', { name: 'Избери снимка' })).toBeVisible();
      await expect(form.getByRole('button', { name: 'Снимай' })).toBeVisible({ visible: hasTouch });
      await page.evaluate(() => document.fonts.ready);
      await expectRoom();

      const last = page.locator('.entry').last();
      await last.getByRole('button', { name: /^Поправи/ }).click();
      await expect(last.getByRole('img')).toHaveCount(body === wide ? 6 : 0);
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
