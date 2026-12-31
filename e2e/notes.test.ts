import { readFileSync } from 'node:fs';
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
import type { Garden, GardenNote } from '../shared/garden.ts';

const garden = JSON.parse(
  readFileSync(new URL('../samples/garden.json', import.meta.url), 'utf8'),
) as Garden;

const noteOf = (text: string): GardenNote => ({ id: 'plan', title: 'План', year: 2027, text });

const answerOf = (...notes: GardenNote[]) => ({
  json: { garden: { ...garden, notes }, version: 1, visitor: { name: 'Гост', owner: false } },
});

// The garden with these notes in the place of its own ones, for one page or for all tabs.
const serve = async (tabs: Page | BrowserContext, ...notes: GardenNote[]): Promise<void> => {
  await tabs.route('**/api/garden', (route) => route.fulfill(answerOf(...notes)));
  await tabs.route('**/api/events', (route) => route.fulfill({ status: 204 }));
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

const longNote = (parts: number): GardenNote =>
  noteOf(
    Array.from(
      { length: parts },
      (_, index) => `## ${index + 1}. Грижи\n\n${wideTable(8)}\n\n${linesOf(`Ред ${index + 1}`)}`,
    ).join('\n\n'),
  );
// The third part is so short that the fourth one comes near the top with it.
const shortThird = noteOf(
  longNote(9).text.replace(/(## 3\. Грижи\n\n)[^]*(## 4\.)/, '$1Ред.\n\n$2'),
);
const framesOf = (page: Page, frames: number): Promise<void> =>
  page.evaluate(async (count) => {
    for (let frame = 0; frame < count; frame++) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
  }, frames);
const titleOf = (page: Page, part: number): Locator =>
  page.getByRole('heading', { name: `${part}. Грижи`, exact: true });
const partLinkOf = (page: Page, part: number): Locator =>
  page.getByRole('link', { name: `${part}. Грижи`, exact: true });
const markedIn = (page: Page): Promise<string[]> =>
  page.locator('[aria-current="true"]').allTextContents();
const wheelTo = async (page: Page, title: Locator): Promise<void> => {
  await page.mouse.move(600, 300);
  await page.mouse.wheel(0, (await title.boundingBox())!.y - 100);
};
const yOf = async (one: Locator): Promise<number> => (await one.boundingBox())!.y;

for (const [width, height] of [
  [1440, 900],
  [1024, 768],
  [800, 700],
] as const) {
  test(`at ${width} px the parts stay in view beside the text, with the one that is read marked`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await serve(page, longNote(9));
    await page.goto('/notes/plan');
    await expect(partLinkOf(page, 1)).toHaveAttribute('aria-current', 'true');
    const lefts = await Promise.all(
      [page.getByRole('link', { name: 'План' }), partLinkOf(page, 1), titleOf(page, 1)].map(
        async (one) => (await one.boundingBox())!.x,
      ),
    );
    expect(lefts).toEqual([...lefts].sort((one, other) => one - other));
    expect(new Set(lefts).size).toBe(3);

    await wheelTo(page, titleOf(page, 8));
    await expect(partLinkOf(page, 8)).toHaveAttribute('aria-current', 'true');
    await expect(partLinkOf(page, 8)).toBeInViewport({ ratio: 1 });
    expect(await markedIn(page)).toEqual(['8. Грижи']);
    await expect(page).toHaveURL('/notes/plan');

    await partLinkOf(page, 3).click();
    await expect(page).toHaveURL('/notes/plan#3-grizhi-3');
    await expect.poll(() => yOf(titleOf(page, 3))).toBeLessThan(60);
    await expect(partLinkOf(page, 3)).toBeFocused();
    expect(await markedIn(page)).toEqual(['3. Грижи']);

    await wheelTo(page, titleOf(page, 4));
    await expect(partLinkOf(page, 4)).toHaveAttribute('aria-current', 'true');
    expect(await markedIn(page)).toEqual(['4. Грижи']);
    expect(await sidewaysOf(page)).toBe(0);
  });
}

test('the last part is marked at the end of the page, also when it is short', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await serve(page, noteOf(`${longNote(8).text}\n\n## 9. Грижи\n\nКрай.`));
  await page.goto('/notes/plan');
  await page.mouse.move(600, 300);
  await page.mouse.wheel(0, 100_000);
  await expect(partLinkOf(page, 9)).toHaveAttribute('aria-current', 'true');
  expect(await yOf(titleOf(page, 9))).toBeGreaterThan(300);
  expect(await markedIn(page)).toEqual(['9. Грижи']);
});

for (const [what, note, part] of [
  ['a long part marks it', longNote(9), 3],
  ['a short part marks the next one, whose title is in the upper third too', shortThird, 4],
] as const) {
  test(`a press on ${what} at once, and no other one while the page moves`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await serve(page, note);
    await page.goto('/notes/plan');
    await wheelTo(page, titleOf(page, 8));
    await expect(partLinkOf(page, 8)).toHaveAttribute('aria-current', 'true');
    await page.evaluate(() => {
      const seen: string[] = [];
      Object.assign(window, { seen });
      const look = (): void => {
        const marked = [...document.querySelectorAll('[aria-current="true"]')];
        const now = marked.map((link) => link.textContent).join(' + ');
        if (now !== seen.at(-1)) {
          seen.push(now);
        }
        requestAnimationFrame(look);
      };
      look();
    });
    await partLinkOf(page, 3).click();
    await expect.poll(() => yOf(titleOf(page, 3))).toBeLessThan(60);
    await framesOf(page, 20);
    expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual([
      '8. Грижи',
      `${part}. Грижи`,
    ]);
  });
}

test('a press on a part near the end of the page marks the last one', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await serve(page, noteOf(`${longNote(7).text}\n\n## 8. Грижи\n\nРед.\n\n## 9. Грижи\n\nКрай.`));
  await page.goto('/notes/plan');
  await partLinkOf(page, 8).click();
  await expect(titleOf(page, 8)).toBeInViewport();
  await framesOf(page, 20);
  expect(await yOf(titleOf(page, 8))).toBeGreaterThan(300);
  expect(await markedIn(page)).toEqual(['9. Грижи']);
});

test('another note opens at its beginning when its title is pressed far down', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await serve(page, longNote(9), { ...longNote(9), id: 'other', title: 'Друг план' });
  await page.goto('/notes/plan');
  await wheelTo(page, titleOf(page, 8));
  await expect(partLinkOf(page, 8)).toHaveAttribute('aria-current', 'true');
  await page.getByRole('link', { name: 'Друг план' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Друг план' })).toBeInViewport();
  await expect(partLinkOf(page, 1)).toHaveAttribute('aria-current', 'true');
});

test('the link of a part keeps the focus in view when the text changes, and when the list moves', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  const { text } = longNote(40);
  const change = await serveChange(page, text, `${text}\n\nНов ред.`);
  await page.goto('/notes/plan');
  const link = partLinkOf(page, 40);
  await link.focus();
  await expect(link).toBeInViewport({ ratio: 1 });
  change();
  await expect(page.getByText('Нов ред.')).toBeAttached();
  await framesOf(page, 5);
  await expect(link).toBeFocused();
  await expect(link).toBeInViewport({ ratio: 1 });

  // The other list takes the place of this one. More than once, because the browser may take the
  // focus from the hidden one before it tells of the new width, or after it.
  for (const width of [768, 1024, 768, 1024, 768, 1024]) {
    await page.setViewportSize({ width, height: 768 });
    await framesOf(page, 5);
    await expect(link).toBeFocused();
  }
});

test('the mark moves none of the other links in the column', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await serve(page, longNote(9));
  await page.goto('/notes/plan');
  const boxesOf = () =>
    page
      .getByRole('navigation', { name: 'Части на записката' })
      .getByRole('link')
      .evaluateAll((links) =>
        links.map((link) => {
          const { x, y, width, height } = link.getBoundingClientRect();
          return [x, y, width, height];
        }),
      );
  await wheelTo(page, titleOf(page, 2));
  await expect(partLinkOf(page, 2)).toHaveAttribute('aria-current', 'true');
  const before = await boxesOf();
  await wheelTo(page, titleOf(page, 7));
  await expect(partLinkOf(page, 7)).toHaveAttribute('aria-current', 'true');
  expect(await boxesOf()).toEqual(before);
});

test('forty parts scroll in their column, where the marked one stays in view', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await serve(page, longNote(40));
  await page.goto('/notes/plan');
  const column = page.getByRole('navigation', { name: 'Всички записки' });
  expect(await column.evaluate((one) => one.scrollHeight > one.clientHeight)).toBe(true);
  for (const part of [30, 40, 12, 1]) {
    await wheelTo(page, titleOf(page, part));
    await expect(partLinkOf(page, part)).toHaveAttribute('aria-current', 'true');
    await expect(partLinkOf(page, part)).toBeInViewport({ ratio: 1 });
  }

  // A lower window has a lower column, and the same part is read in it.
  await wheelTo(page, titleOf(page, 30));
  await expect(partLinkOf(page, 30)).toHaveAttribute('aria-current', 'true');
  await page.setViewportSize({ width: 1024, height: 400 });
  await expect(partLinkOf(page, 30)).toBeInViewport({ ratio: 1 });
  await expect(partLinkOf(page, 30)).toHaveAttribute('aria-current', 'true');
  await page.setViewportSize({ width: 1024, height: 768 });

  // The address leads to a part whose link the column does not show at its beginning.
  await page.goto('/notes');
  await page.goto('/notes/plan#35-grizhi-35');
  await expect(partLinkOf(page, 35)).toHaveAttribute('aria-current', 'true');
  await expect(partLinkOf(page, 35)).toBeInViewport({ ratio: 1 });

  // The column comes only when the window gets wide enough, with the mark in view as well.
  await page.setViewportSize({ width: 768, height: 1024 });
  await wheelTo(page, titleOf(page, 35));
  await expect.poll(() => yOf(titleOf(page, 35))).toBeLessThan(300);
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(page.locator('[aria-current="true"]')).toBeInViewport({ ratio: 1 });
});

test('only one list of the parts is there for the keyboard and a screen reader', async ({
  page,
}) => {
  await serve(page, longNote(3));
  await page.goto('/notes/plan');
  const lists = page.getByRole('navigation', { name: 'Части на записката' });
  const ways = page.getByRole('link', { name: 'Към частите' });
  const reached = async (): Promise<string[]> => {
    await page.getByRole('link', { name: 'План' }).focus();
    const names: string[] = [];
    for (let press = 0; press < 5; press++) {
      await page.keyboard.press('Tab');
      names.push(await page.evaluate(() => document.activeElement?.textContent?.trim() ?? ''));
    }
    return names.filter((name) => name.endsWith('. Грижи'));
  };
  for (const [width, waysBack] of [
    [800, 0],
    [799, 3],
  ] as const) {
    await page.setViewportSize({ width, height: 700 });
    await expect(lists).toHaveCount(1);
    await expect(ways).toHaveCount(waysBack);
    expect(await reached()).toEqual(['1. Грижи', '2. Грижи', '3. Грижи']);
  }
});

for (const width of [390, 360]) {
  test(`at ${width} px a finger comes from a part back to the list of the parts`, async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: true });
    const page = await context.newPage();
    await serve(page, longNote(9));
    await page.goto('/notes/plan#5-grizhi-5');
    const way = page.getByRole('link', { name: 'Към частите' }).nth(4);
    await way.scrollIntoViewIfNeeded();
    expect((await way.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await way.tap();
    const list = page.getByRole('navigation', { name: 'Части на записката' });
    await expect(list).toBeFocused();
    await expect(partLinkOf(page, 1)).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveURL('/notes/plan#5-grizhi-5');
    expect(await sidewaysOf(page)).toBe(0);
    await page.keyboard.press('Tab');
    await expect(partLinkOf(page, 1)).toBeFocused();
    await context.close();
  });

  test(`at ${width} px the way back is high enough for a finger also beside a mouse`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await serve(page, longNote(9));
    await page.goto('/notes/plan');
    const way = page.getByRole('link', { name: 'Към частите' }).nth(4);
    await expect(way).toBeVisible();
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(false);
    expect((await way.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await sidewaysOf(page)).toBe(0);
  });
}

test('the way back opens in another tab at the list, which has the focus', async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await serve(context, longNote(9));
  await page.goto('/notes/plan?day=2027-06-29#5-grizhi-5');
  const opened = context.waitForEvent('page');
  await page
    .getByRole('link', { name: 'Към частите' })
    .nth(4)
    .click({ modifiers: ['ControlOrMeta'] });
  const tab = await opened;
  await tab.setViewportSize({ width: 390, height: 844 });
  await expect(tab).toHaveURL('/notes/plan?day=2027-06-29#parts');
  const list = tab.getByRole('navigation', { name: 'Части на записката' });
  await expect(list).toBeFocused();
  await expect(partLinkOf(tab, 1)).toBeInViewport({ ratio: 1 });
  expect(await tab.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await tab.keyboard.press('Tab');
  await expect(partLinkOf(tab, 1)).toBeFocused();
  await expect(page).toHaveURL('/notes/plan?day=2027-06-29#5-grizhi-5');
});

test('the address of the list leads to the one in the column, and the focus follows the width', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await serve(page, longNote(9));
  await page.goto('/notes/plan#parts');
  const list = page.getByRole('navigation', { name: 'Части на записката' });
  await expect(list).toBeFocused();
  await expect(partLinkOf(page, 1)).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  for (const width of [768, 1024, 768, 1024, 768, 1024]) {
    await page.setViewportSize({ width, height: 768 });
    await framesOf(page, 5);
    await expect(list).toBeFocused();
  }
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
