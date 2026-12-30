import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import type { Garden, GardenNote } from '../shared/garden.ts';

const garden = JSON.parse(
  readFileSync(new URL('../samples/garden.json', import.meta.url), 'utf8'),
) as Garden;

const noteOf = (text: string): GardenNote => ({ id: 'plan', title: 'План', year: 2027, text });

const answerOf = (...notes: GardenNote[]) => ({
  json: { garden: { ...garden, notes }, version: 1, visitor: { name: 'Гост', owner: false } },
});

// The garden with these notes in the place of its own ones.
const serve = async (page: Page, ...notes: GardenNote[]): Promise<void> => {
  await page.route('**/api/garden', (route) => route.fulfill(answerOf(...notes)));
  await page.route('**/api/events', (route) => route.fulfill({ status: 204 }));
};

const sidewaysOf = (page: Page): Promise<number> =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

const partIsAtTheTop = (page: Page): Promise<void> =>
  expect
    .poll(async () => (await page.getByRole('heading', { name: 'Поливане' }).boundingBox())?.y)
    .toBeLessThan(60);

test('from the map to a part of a note and back, where the day and the bed are as before', async ({
  page,
}) => {
  // So low that the second part can stand at the top of the window.
  await page.setViewportSize({ width: 390, height: 300 });
  await page.goto('/?day=2027-06-28');
  const strip = page.getByRole('slider', { name: 'Ден от годината' });
  const bed = page.getByRole('button', { name: /^Голямата леха:/ });
  await strip.focus();
  await page.keyboard.press('ArrowRight');
  await bed.press('Enter');
  await expect(page).toHaveURL('/?day=2027-06-29&bed=open-bed');

  await page.getByRole('link', { name: 'Записки' }).click();
  await expect(page).toHaveURL('/notes?day=2027-06-29&bed=open-bed');
  await page.getByRole('link', { name: 'План 2027' }).click();
  await expect(page).toHaveURL('/notes/plan-2027?day=2027-06-29&bed=open-bed');
  await expect(page.getByRole('heading', { level: 1, name: 'План 2027' })).toBeVisible();

  // A page that loads anew would lose this.
  await page.evaluate(() => Object.assign(window, { stayed: true }));
  await page.getByRole('article').getByRole('link', { name: 'Поливане' }).click();
  const atPart = '/notes/plan-2027?day=2027-06-29&bed=open-bed#polivane-2';
  await expect(page).toHaveURL(atPart);
  await partIsAtTheTop(page);
  expect(await page.evaluate(() => 'stayed' in window)).toBe(true);

  await page.reload();
  await expect(page).toHaveURL(atPart);
  await expect(page.getByRole('heading', { name: 'Поливане' })).toBeInViewport({ ratio: 1 });
  await partIsAtTheTop(page);

  await page.getByRole('link', { name: 'Карта' }).click();
  await expect(page).toHaveURL('/?day=2027-06-29&bed=open-bed');
  await expect(strip).toHaveAttribute('aria-valuetext', /^29\sюни$/);
  await expect(bed).toHaveAttribute('aria-pressed', 'true');
});

test('HTML and a link with a script in a note do nothing and show as text', async ({ page }) => {
  await serve(
    page,
    noteOf(
      [
        '<script>window.hurt = true</script>',
        '<img src="/none.png" onerror="window.hurt = true">',
        'Виж [тук](javascript:window.hurt=true).',
      ].join('\n\n'),
    ),
  );
  await page.goto('/notes');
  const text = page.locator('.text');
  await expect(text).toContainText('<script>window.hurt = true</script>');
  await expect(text).toContainText('<img src="/none.png" onerror="window.hurt = true">');
  await page.getByText('Виж тук.').click();
  await expect(text.locator('script, img, a')).toHaveCount(0);
  expect(await page.evaluate(() => 'hurt' in window)).toBe(false);
});

const wideTable = (columns: number): string => {
  const row = (cell: (column: number) => string): string =>
    `| ${Array.from({ length: columns }, (_, column) => cell(column)).join(' | ')} |`;
  return [
    row((column) => (column === 0 ? 'Леха' : `Месец ${column}`)),
    row(() => '---'),
    row((column) => (column === 0 ? 'Оранжерия запад' : `${column * 10} л`)),
  ].join('\n');
};

test('a table with eight columns scrolls in its own frame at 360 px, and the page does not', async ({
  page,
}) => {
  await serve(page, noteOf(wideTable(8)));
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/notes');
  const frame = page.getByRole('region', { name: 'Таблица' });
  await expect(frame).toBeVisible();
  const measured = await frame.evaluate((element) => ({
    window: window.innerWidth,
    page: document.documentElement.scrollWidth,
    frame: element.getBoundingClientRect().width,
    inside: element.clientWidth,
    table: element.querySelector('table')!.scrollWidth,
  }));
  expect(measured.page).toBeLessThanOrEqual(measured.window);
  expect(measured.frame).toBeLessThanOrEqual(measured.window);
  expect(measured.table).toBeGreaterThan(measured.inside);

  // With the keyboard, and the names of the rows stay in view with room for the others.
  const first = frame.getByRole('cell', { name: 'Оранжерия запад' });
  const before = (await first.boundingBox())!;
  await frame.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => frame.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
  const after = (await first.boundingBox())!;
  expect(after.x).toBeCloseTo(before.x, 0);
  expect(after.width).toBeLessThan(measured.inside / 2);
});

for (const [width, height] of [
  [1440, 900],
  [360, 740],
] as const) {
  test(`at ${width} px the links to the pages stay in their place when the page changes`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/?day=2027-06-28');
    const link = page.getByRole('link', { name: 'Записки' });
    await expect(
      page.getByRole('heading', { level: 1, name: 'Примерна градина 2027' }),
    ).toBeAttached();
    const before = (await link.boundingBox())!;
    expect(before.height).toBeGreaterThanOrEqual(36);
    await link.click();
    await expect(page.getByRole('heading', { level: 1, name: 'План 2027' })).toBeVisible();
    await expect(link).toHaveAttribute('aria-current', 'page');
    expect(await sidewaysOf(page)).toBe(0);
    expect(await link.boundingBox()).toEqual(before);
  });
}

test('many titles are a column beside the text at 800 px, and below it a row that scrolls in itself', async ({
  page,
}) => {
  const notes = Array.from({ length: 12 }, (_, index) => ({
    ...noteOf('Текст.'),
    id: `plan-${index}`,
    title: `План номер ${index}`,
  }));
  await serve(page, ...notes);
  const titles = page.getByRole('navigation', { name: 'Всички записки' });
  const measure = async (width: number) => {
    await page.setViewportSize({ width, height: 740 });
    await page.goto('/notes');
    await expect(titles.getByRole('link')).toHaveCount(12);
    expect(await sidewaysOf(page)).toBe(0);
    const scrolls = await titles.evaluate((row) => row.scrollWidth > row.clientWidth);
    const row = (await titles.boundingBox())!;
    const heading = (await page.getByRole('heading', { level: 1 }).boundingBox())!;
    return {
      scrolls,
      beside: row.x + row.width <= heading.x,
      above: row.y + row.height <= heading.y,
    };
  };
  expect(await measure(800)).toEqual({ scrolls: false, beside: true, above: false });
  expect(await measure(799)).toEqual({ scrolls: true, beside: false, above: true });
  expect(await measure(360)).toEqual({ scrolls: true, beside: false, above: true });

  // The last title comes into the row with the keyboard.
  await titles.getByRole('link').last().focus();
  await expect(titles.getByRole('link').last()).toBeInViewport({ ratio: 1 });
  expect(await sidewaysOf(page)).toBe(0);
});

// Serves the first text, and the second one with a change once the answer is called.
const serveChange = async (page: Page, before: string, after: string): Promise<() => void> => {
  let text = before;
  let shown = (): void => undefined;
  const isShown = new Promise<void>((resolve) => (shown = resolve));
  let lines = 0;
  await page.route('**/api/garden', (route) => route.fulfill(answerOf(noteOf(text))));
  await page.route('**/api/events', async (route) => {
    if (lines++ > 0) {
      await route.fulfill({ status: 204 });
      return;
    }
    await isShown;
    text = after;
    await route.fulfill({
      contentType: 'text/event-stream',
      body: 'event: change\ndata: {"version":2}\n\n',
    });
  });
  return shown;
};

const linesOf = (name: string): string =>
  Array.from({ length: 40 }, (_, index) => `${name} ${index}.`).join('\n\n');
const twoParts = `${linesOf('Увод')}\n\n## Работа\n\n${linesOf('Ред')}`;

for (const [where, after] of [
  ['at the end', `${twoParts}\n\nНов ред.`],
  ['above in the same part', twoParts.replace('Ред 3.', 'Ред 3.\n\nНов ред.\n\nОще един.')],
  ['in the part before', twoParts.replace('Увод 3.', 'Увод 3.\n\nНов ред.\n\nОще един.')],
  ['as a new part above', twoParts.replace('## Работа', '## Нова\n\nНов ред.\n\n## Работа')],
  ['in the place of lines above', twoParts.replace(/Ред 2\.[^]*Ред 9\./, 'Нов ред.')],
] as const) {
  test(`new text ${where} leaves the line that is read where it is`, async ({ page }) => {
    const change = await serveChange(page, twoParts, after);
    await page.goto('/notes/plan');
    const read = page.getByText('Ред 20.', { exact: true });
    await read.evaluate((line) => line.scrollIntoView({ block: 'center' }));
    const before = (await read.boundingBox())!;
    change();
    await expect(page.getByText('Нов ред.')).toBeAttached();
    expect(Math.abs((await read.boundingBox())!.y - before.y)).toBeLessThanOrEqual(1);
  });
}

test('a link to a part whose name is no valid address leaves the reader in place', async ({
  page,
}) => {
  await serve(page, noteOf(twoParts.replace('Ред 20.', 'Ред 20 [тук](#100%).')));
  await page.goto('/notes/plan?day=2027-06-29&bed=open-bed');
  const link = page.getByRole('link', { name: 'тук' });
  await link.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  const before = await page.evaluate(() => window.scrollY);
  expect(before).toBeGreaterThan(0);
  await link.click();
  await expect(page).toHaveURL('/notes/plan?day=2027-06-29&bed=open-bed#100%25');
  await expect(page.getByRole('heading', { level: 1, name: 'План' })).toBeAttached();
  expect(await page.evaluate(() => window.scrollY)).toBe(before);
});

test('a table that is read keeps its place and the focus when its text changes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const change = await serveChange(page, wideTable(8), `Нов ред.\n\n${wideTable(8)}`);
  await page.goto('/notes/plan');
  const frame = page.getByRole('region', { name: 'Таблица' });
  await frame.focus();
  await frame.evaluate((element) => (element.scrollLeft = 120));
  change();
  await expect(page.getByText('Нов ред.')).toBeAttached();
  expect(await frame.evaluate((element) => element.scrollLeft)).toBe(120);
  await expect(frame).toBeFocused();
});

test('the second of two tables with the same headings keeps its own place and the focus', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const [april, may] = [wideTable(8), wideTable(8).replace('запад', 'изток')];
  const text = `## Поливане\n\nПрез април:\n\n${april}\n\nПрез май:\n\n${may}`;
  const change = await serveChange(page, text, text.replaceAll('През', 'Нов ред.\n\nПрез'));
  await page.goto('/notes/plan');
  const frames = page.getByRole('region', { name: 'Таблица' });
  await frames.nth(0).evaluate((element) => (element.scrollLeft = 30));
  await frames.nth(1).focus();
  await frames.nth(1).evaluate((element) => (element.scrollLeft = 120));
  change();
  await expect(page.getByText('Нов ред.')).toHaveCount(2);
  await expect(frames.nth(1)).toBeFocused();
  expect(await frames.evaluateAll((all) => all.map(({ scrollLeft }) => scrollLeft))).toEqual([
    30, 120,
  ]);
});

test('among lines that repeat, the one that is read stays where it is', async ({ page }) => {
  const same = Array.from({ length: 60 }, () => 'Полив.').join('\n\n');
  const change = await serveChange(page, same, `Нов ред.\n\nОще един.\n\n${same}`);
  await page.goto('/notes/plan');
  const read = page.getByText('Полив.', { exact: true }).nth(30);
  await read.evaluate((line) => line.scrollIntoView({ block: 'center' }));
  const before = (await read.boundingBox())!;
  change();
  await expect(page.getByText('Нов ред.')).toBeAttached();
  expect(Math.abs((await read.boundingBox())!.y - before.y)).toBeLessThanOrEqual(1);
});

test('long lines end at the measure of the text, and long words do not push the page wide', async ({
  page,
}) => {
  const word = 'дълга'.repeat(20);
  const parts = ['Едно', 'Две', word].map(
    (title) => `## ${title}\n\n${word} ${'дума '.repeat(60)}`,
  );
  await serve(page, { ...noteOf(parts.join('\n\n')), title: 'я'.repeat(80) });
  for (const width of [1440, 800, 360]) {
    await page.setViewportSize({ width, height: 740 });
    await page.goto('/notes');
    await expect(page.getByRole('link', { name: 'Две' })).toBeVisible();
    expect(await sidewaysOf(page)).toBe(0);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  // The usual zero of the typeface, without the wider ones of the tables.
  const [text, measure] = await page.locator('.text').evaluate((element) => {
    const zeros = document.createElement('span');
    zeros.textContent = '0'.repeat(75);
    zeros.style.fontVariantNumeric = 'normal';
    document.body.append(zeros);
    const widths = [element, zeros].map((one) => one.getBoundingClientRect().width);
    zeros.remove();
    return widths;
  });
  expect(Math.abs(text! - measure!)).toBeLessThanOrEqual(1);
});
