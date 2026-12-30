import { readFileSync } from 'node:fs';
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import type { Garden } from '../shared/garden.ts';

const garden = JSON.parse(
  readFileSync(new URL('../samples/garden.json', import.meta.url), 'utf8'),
) as Garden;

const answerOf = (body: Garden) => ({
  json: { garden: body, version: 1, visitor: { name: 'Гост', owner: false } },
});

const strip = (page: Page): Locator => page.getByRole('slider', { name: 'Ден от годината' });
const bed = (page: Page, name: string): Locator =>
  page.getByRole('button', { name: new RegExp(`^${name}:`) });

const serve = async (page: Page, body: Garden): Promise<void> => {
  await page.clock.setFixedTime(new Date('2027-06-28T12:00:00'));
  await page.route('**/api/garden', (route) => route.fulfill(answerOf(body)));
  await page.route('**/api/events', (route) => route.fulfill({ status: 204 }));
};

test.beforeEach(({ page }) => serve(page, garden));

test('the day moves with the keyboard and the buttons, and a reload keeps it and the bed', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Примерна градина 2027' })).toBeVisible();
  await expect(strip(page)).toHaveAttribute('aria-valuetext', /^28\sюни$/);

  await strip(page).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page).toHaveURL('/?day=2027-06-29');
  await page.getByRole('button', { name: 'Седмица ›' }).click();
  await expect(page).toHaveURL('/?day=2027-07-06');

  await bed(page, 'Голямата леха').click();
  await expect(page).toHaveURL('/?day=2027-07-06&bed=open-bed');
  await page.reload();
  await expect(strip(page)).toHaveAttribute('aria-valuetext', /^6\sюли$/);
  await expect(bed(page, 'Голямата леха')).toHaveAttribute('aria-pressed', 'true');

  await page.goBack();
  await expect(bed(page, 'Голямата леха')).toHaveAttribute('aria-pressed', 'false');
});

test('a click on the strip chooses the day under the pointer', async ({ page }) => {
  await page.goto('/?day=2027-06-28');
  const box = await strip(page).boundingBox();
  const months = await page.locator('app-year-strip').boundingBox();
  if (box === null || months === null) {
    throw new Error('the strip is not on the page');
  }
  // The middle of 1 October, the 274th day of 365.
  const x = months.x + (months.width * 273.5) / 365;
  await page.mouse.click(x, box.y + 20);
  await expect(page).toHaveURL('/?day=2027-10-01');
});

test('a bed fills over the year and its plants grow', async ({ page }) => {
  const plants = bed(page, 'Оранжерия запад').locator('.plant');
  await page.goto('/?day=2027-01-05');
  await expect(bed(page, 'Оранжерия запад')).toHaveAccessibleName('Оранжерия запад: свободно');
  await expect(plants).toHaveCount(0);

  const widthOn = async (day: string): Promise<number> => {
    await page.goto(`/?day=${day}`);
    return (await plants.first().boundingBox())?.width ?? 0;
  };
  const young = await widthOn('2027-04-10');
  const grown = await widthOn('2027-07-10');
  expect(young).toBeGreaterThan(0);
  expect(young).toBeLessThan(grown / 1.5);
  await expect(plants).toHaveCount(16);
});

test('a bed is chosen and given up with a click and with the keyboard', async ({ page }) => {
  await page.goto('/?day=2027-06-28');
  const west = bed(page, 'Оранжерия запад');
  await expect(west).toHaveAccessibleName(
    'Оранжерия запад: Домат Ранна зора, 10 бр.; Домат Есенна жарава, 6 бр.',
  );
  await west.click();
  await expect(west).toHaveAttribute('aria-pressed', 'true');
  await west.click();
  await expect(west).toHaveAttribute('aria-pressed', 'false');

  // The first bed comes right after the last button of the top.
  await page.getByRole('button', { name: 'Пусни годината' }).focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(west).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(west).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Space');
  await expect(west).toHaveAttribute('aria-pressed', 'false');
});

test('a bed is chosen from the work of the week, tells its year and is given up', async ({
  page,
}) => {
  await page.goto('/?day=2027-04-08');
  const work = page.getByRole('region', { name: 'Тази седмица' }).getByRole('listitem');
  await work
    .filter({ hasText: 'Домат Ранна зора' })
    .getByRole('button', { name: 'Оранжерия запад' })
    .click();
  await expect(page).toHaveURL('/?day=2027-04-08&bed=greenhouse-west');

  const card = page.getByRole('region', { name: 'Оранжерия запад' });
  await expect(card.getByRole('heading', { level: 3 })).toHaveText([
    'Маруля Пролетна роза',
    'Домат Ранна зора',
    'Домат Есенна жарава',
    'Маруля Снежна глава',
  ]);
  await expect(card.getByRole('listitem').locator('.disc')).toHaveText(['1', '2', '3', '4']);
  // Only the early tomatoes stand there on this day, with the number that they have in the list.
  await expect(card.getByRole('img').locator('.disc')).toHaveText(['2']);

  await card.getByRole('button', { name: 'Цялата градина' }).click();
  await expect(card).toHaveCount(0);
  await expect(page).toHaveURL('/?day=2027-04-08');
});

// The last planting once more a year later, which brings the list of years into the top.
const twoYears: Garden = {
  ...garden,
  plantings: [
    ...garden.plantings,
    {
      ...garden.plantings.at(-1)!,
      id: 'next',
      seedlings: null,
      from: '2028-04-08',
      to: null,
      harvest: null,
    },
  ],
};

for (const [where, width, body] of [
  ['on a phone', 390, garden],
  ['on a phone with a list of years, under a top of two rows', 390, twoYears],
  ['on a tablet, under a top of two rows', 768, garden],
] as const) {
  test(`a bed that is chosen in a card comes into view ${where}`, async ({ page }) => {
    // Without a movement the page is where it stays as soon as the heading has the focus.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.route('**/api/garden', (route) => route.fulfill(answerOf(body)));
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/?day=2027-06-28');
    await page
      .getByRole('region', { name: 'Бере се сега' })
      .getByRole('button', { name: 'Мащерка' })
      .click();
    const heading = page.getByRole('heading', { name: 'Кръгла леха запад' });
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport({ ratio: 1 });
    const top = (await page.locator('header.top').boundingBox())!;
    const card = (await page.locator('app-bed-card').boundingBox())!;
    expect(card.y).toBeGreaterThanOrEqual(top.y + top.height);
  });
}

test('the map stands whole below the links to the pages, with the beginning of the legend in view', async ({
  page,
}) => {
  const height = 900;
  await page.setViewportSize({ width: 1440, height });
  // With the card of a bed the page is long enough for the links to scroll away.
  await page.goto('/?day=2027-06-28&bed=open-bed');
  await expect(page.locator('.legend')).toBeVisible();
  await lettersAreThere(page);
  const boxOf = async (selector: string) => (await page.locator(selector).boundingBox())!;
  const nav = await boxOf('app-site-nav');
  expect(nav.y).toBe(0);
  expect((await boxOf('header.top')).y).toBeCloseTo(nav.height, 0);
  const map = await boxOf('.card.map');
  expect(map.y + map.height).toBeLessThan(height);
  await expect(page.getByText('расте като разсад')).toBeInViewport({ ratio: 0.8 });

  // The links go away with the page, and the top stays.
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await expect(page.locator('app-site-nav')).not.toBeInViewport();
  expect((await boxOf('header.top')).y).toBe(0);
});

const longCards = '/?day=2027-04-08&bed=greenhouse-west';

for (const [width, height, stays, cards, address] of [
  [1440, 900, true, 'the cards', longCards],
  // The page scrolls here only because of the legend.
  [1440, 900, true, 'cards shorter than itself', '/?day=2027-06-28'],
  [1024, 768, true, 'the cards', longCards],
  // The narrowest window with two columns: the legend has two rows and the map all the height.
  [960, 640, true, 'the cards', longCards],
  [959, 640, false, 'the cards', longCards],
  [390, 844, false, 'the cards', longCards],
] as const) {
  const what = stays ? 'stays whole beside' : 'scrolls away over';
  test(`at ${width} px the map ${what} ${cards}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(address);
    await expect(page.locator('app-week-cards')).toBeVisible();
    await lettersAreThere(page);
    const scrolls = await page.evaluate(() => {
      const root = document.documentElement;
      return root.scrollHeight > root.clientHeight;
    });
    expect(scrolls).toBe(true);

    const last = page.getByRole('region', { name: 'Бере се сега' });
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await expect(last).toBeInViewport({ ratio: 0.99 });
    const top = (await page.locator('header.top').boundingBox())!;
    const map = (await page.locator('.card.map').boundingBox())!;
    if (stays) {
      const room = map.y - top.y - top.height;
      if (cards === 'the cards') {
        expect(room).toBeCloseTo(8, 0);
      } else {
        // The page may end before the map comes as near to the top.
        expect(room).toBeGreaterThanOrEqual(8);
        await expect(page.locator('.legend')).toBeInViewport({ ratio: 0.99 });
      }
      expect(map.y + map.height).toBeLessThanOrEqual(height);
      expect(map.x + map.width).toBeLessThan((await last.boundingBox())!.x);
    } else {
      expect(map.y + map.height).toBeLessThanOrEqual(top.y + top.height);
    }
  });
}

for (const [width, height] of [
  [1024, 768],
  [390, 844],
] as const) {
  test(`at ${width} px the keyboard goes through the page in its order and never under the top`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/?day=2027-06-16&bed=greenhouse-west');
    await expect(page.locator('.crops button').first()).toBeVisible();
    const reached = 'a, button, input, [tabindex="0"]';
    const count = await page.locator(reached).count();
    // Which one of them has the focus, and how far below the top of the page it stands. The links
    // to the pages stand above the top, so they are measured from the edge of the window.
    const focused = () =>
      page.evaluate((reached) => {
        const all = [...document.querySelectorAll(reached)];
        const now = document.activeElement!;
        const top = document.querySelector('header.top')!;
        const edge = now.closest('app-site-nav') ? 0 : top.getBoundingClientRect().bottom;
        const below = now.getBoundingClientRect().top - edge;
        return { index: all.indexOf(now), below: top.contains(now) ? 0 : below };
      }, reached);
    const order = Array.from({ length: count }, (_, index) => index);
    for (const [key, expected] of [
      ['Tab', order],
      ['Shift+Tab', order.slice(0, -1).reverse()],
    ] as const) {
      for (const index of expected) {
        await page.keyboard.press(key);
        const now = await focused();
        expect(now.index).toBe(index);
        expect(now.below).toBeGreaterThanOrEqual(0);
      }
    }
  });
}

// What can be pressed on a page with works, a chosen bed and crops that are picked.
const pressable = async (browser: Browser, width: number, hasTouch: boolean, body: Garden) => {
  const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch });
  const page = await context.newPage();
  await serve(page, body);
  await page.goto('/?day=2027-06-16&bed=greenhouse-west');
  await expect(page.locator('.crops button').first()).toBeVisible();
  await lettersAreThere(page);
  const found = await page.evaluate(() => {
    const root = document.documentElement;
    const all = (selector: string) => [...document.querySelectorAll(selector)];
    // Whether a press so far from the middle of a button still reaches it.
    const isHit = (button: Element, away: number): boolean => {
      const { left, width, top, height } = button.getBoundingClientRect();
      const [x, y] = [left + width / 2, top + height / 2 + away];
      return document.elementFromPoint(x, y)?.closest('button') === button;
    };
    return {
      sideways: root.scrollWidth - root.clientWidth,
      framed: all('button:not(.link), select').map((button) => {
        const { width, height } = button.getBoundingClientRect();
        return { name: button.textContent?.trim(), width, height };
      }),
      lists: all('select').length,
      line: document.querySelector('.line')!.getBoundingClientRect().height,
      rows: all('.lines li').map((row) => row.getBoundingClientRect().height),
      links: all('.link').map((link) => {
        link.scrollIntoView({ block: 'center', behavior: 'instant' });
        return { above: isHit(link, -20), middle: isHit(link, 0), below: isHit(link, 20) };
      }),
    };
  });
  await context.close();
  return found;
};

for (const width of [390, 360]) {
  for (const [years, body] of [
    ['one year', garden],
    ['a list of years', twoYears],
  ] as const) {
    test(`at ${width} px with ${years} a finger hits every button, and a mouse finds them as they were`, async ({
      browser,
    }) => {
      const touch = await pressable(browser, width, true, body);
      const mouse = await pressable(browser, width, false, body);
      for (const { sideways, framed, links, lists } of [touch, mouse]) {
        expect(sideways).toBe(0);
        // The buttons of the top, and the carrots, the cucumbers and the thyme that are picked.
        expect(framed).toHaveLength(7 + lists);
        expect(lists).toBe(body === twoYears ? 1 : 0);
        // The way back to the whole garden, and the beds of the two works.
        expect(links).toHaveLength(3);
      }

      for (const { name, width: wide, height } of touch.framed) {
        expect(wide, name).toBeGreaterThanOrEqual(44);
        expect(height, name).toBeGreaterThanOrEqual(44);
      }
      // The buttons stand beside the day, and only a list of years takes their place there.
      expect(touch.line).toBeLessThanOrEqual(body === twoYears ? 44 + 8 + 44 : 44);
      expect(touch.links).toEqual(
        touch.links.map(() => ({ above: true, middle: true, below: true })),
      );

      expect(mouse.framed.map(({ height }) => height)).toEqual(mouse.framed.map(() => 36));
      expect(mouse.links).toEqual(
        mouse.links.map(() => ({ above: false, middle: true, below: false })),
      );
      expect(touch.rows).toHaveLength(2);
      expect(touch.rows).toEqual(mouse.rows);
    });
  }
}

test('a change that arrives shows the new garden and keeps the day and the bed', async ({
  page,
}) => {
  let changed = false;
  let lines = 0;
  let shown = (): void => undefined;
  const isShown = new Promise<void>((resolve) => (shown = resolve));
  await page.route('**/api/garden', (route) =>
    route.fulfill(answerOf(changed ? { ...garden, name: 'Нова градина' } : garden)),
  );
  await page.route('**/api/events', async (route) => {
    if (lines++ > 0) {
      await route.fulfill({ status: 204 });
      return;
    }
    await isShown;
    changed = true;
    await route.fulfill({
      contentType: 'text/event-stream',
      body: 'event: change\ndata: {"version":2}\n\n',
    });
  });

  await page.goto('/?day=2027-04-02&bed=crate-1');
  await expect(page.getByRole('heading', { name: 'Примерна градина 2027' })).toBeVisible();
  shown();
  await expect(page.getByRole('heading', { name: 'Нова градина 2027' })).toBeVisible();
  await expect(strip(page)).toHaveAttribute('aria-valuetext', /^2\sаприл$/);
  await expect(bed(page, 'Каса 1')).toHaveAttribute('aria-pressed', 'true');
});

// The names are measured again when their letters arrive, and drawn anew in the next frame.
const lettersAreThere = (page: Page): Promise<void> =>
  page.evaluate(async () => {
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    do {
      await document.fonts.ready;
      await frame();
      await frame();
    } while (document.fonts.status === 'loading');
  });

// Where the ground and all texts of the map stand on the screen.
const measure = async (page: Page) => {
  await lettersAreThere(page);
  return page.evaluate(() => {
    const boxOf = (element: Element) => {
      const { left, right, top, bottom } = element.getBoundingClientRect();
      return { left, right, top, bottom };
    };
    const root = document.documentElement;
    return {
      sideways: root.scrollWidth - root.clientWidth,
      card: boxOf(document.querySelector('.card.map')!),
      ground: boxOf(document.querySelector('app-garden-map .lawn')!),
      foot: [...document.querySelectorAll('app-garden-map .foot > *')].map(boxOf),
      names: [...document.querySelectorAll('app-garden-map .names text')].map((text) => ({
        text: text.textContent?.trim() ?? '',
        ...boxOf(text),
      })),
    };
  });
};

test('a garden narrower than a metre shows its foot whole and no plant beyond its edge', async ({
  page,
}) => {
  const [first] = garden.beds;
  const [planting] = garden.plantings;
  const corner = {
    kind: 'grid',
    x: 0,
    y: 0,
    columns: 1,
    rows: 1,
    columnGap: 1,
    rowGap: 1,
  } as const;
  const narrow: Garden = {
    ...garden,
    area: { width: 60, length: 200 },
    structures: [],
    beds: [{ ...first!, id: 'edge', kind: 'crate', x: 0, y: 0, width: 40, length: 40 }],
    plantings: [
      { ...planting!, bed: 'edge', count: 1, layout: corner, spread: 80, to: null, harvest: null },
    ],
  };
  await page.route('**/api/garden', (route) => route.fulfill(answerOf(narrow)));
  for (const [width, height] of [
    [1440, 900],
    [360, 740],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto('/?day=2027-06-28');
    await expect(page.locator('.plant')).toHaveCount(1);
    const { sideways, card, ground, foot } = await measure(page);
    expect(sideways).toBe(0);
    // The bar, its words, „север“ and the arrow, one after the other below the ground.
    expect(foot).toHaveLength(4);
    foot.forEach((part, index) => {
      expect(part.left).toBeGreaterThanOrEqual(foot[index - 1]?.right ?? card.left);
      expect(part.right).toBeLessThanOrEqual(card.right);
      expect(part.top).toBeGreaterThanOrEqual(ground.bottom);
      expect(part.bottom).toBeLessThanOrEqual(card.bottom);
    });
    // The plant is there up to the edge of the ground and not a pixel beyond.
    const isPlantAt = (x: number): Promise<boolean> =>
      page.evaluate(
        ([left, top]) => document.elementFromPoint(left!, top!)?.closest('.plant') !== null,
        [x, ground.top + 4],
      );
    expect(await isPlantAt(ground.left + 2)).toBe(true);
    expect(await isPlantAt(ground.left - 2)).toBe(false);
  }
});

for (const [letters, name] of [
  ['usual', 'Ограда с жълти и широколистни рози, шипки и люляци от градината на съседите'],
  ['the widest', '—'.repeat(60)],
  // No letter of the typeface, so another one of the machine takes its place.
  ['foreign', '葡萄'.repeat(30)],
] as const) {
  test(`long names in ${letters} letters stay inside the garden on a phone`, async ({ page }) => {
    const long: Garden = {
      ...garden,
      structures: garden.structures.map((structure) => ({ ...structure, name })),
      crops: garden.crops.map((crop) => ({ ...crop, name })),
    };
    await page.route('**/api/garden', (route) => route.fulfill(answerOf(long)));
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto('/?day=2027-06-28');
    await expect(page.locator('app-garden-map .names .building')).toContainText(name.slice(0, 10));
    const { sideways, ground, names } = await measure(page);
    expect(sideways).toBe(0);
    const shown = names.filter(({ left, right }) => right > left);
    // Under the two round beds and the two crates, and at least the house and the path.
    expect(shown.length).toBeGreaterThanOrEqual(6);
    for (const { text, left, right, top, bottom } of shown) {
      expect(left, text).toBeGreaterThanOrEqual(ground.left);
      expect(right, text).toBeLessThanOrEqual(ground.right);
      expect(top, text).toBeGreaterThanOrEqual(ground.top);
      expect(bottom, text).toBeLessThanOrEqual(ground.bottom);
    }
  });
}

test('two small beds side by side are each chosen by a click on a phone', async ({ page }) => {
  const crate = garden.beds.find(({ kind }) => kind === 'crate')!;
  const small: Garden = {
    ...garden,
    area: { width: 2000, length: 1000 },
    structures: [],
    beds: [
      { ...crate, id: 'left', name: 'Лява', x: 900, y: 500, width: 40, length: 40 },
      { ...crate, id: 'right', name: 'Дясна', x: 940, y: 500, width: 40, length: 40 },
      { ...crate, id: 'below', name: 'Долна', x: 900, y: 540, width: 40, length: 40 },
    ],
    plantings: [],
  };
  await page.route('**/api/garden', (route) => route.fulfill(answerOf(small)));
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/?day=2027-06-28');
  await expect(page.getByRole('button', { name: /: свободно$/ })).toHaveCount(3);
  for (const name of ['Лява', 'Дясна', 'Долна']) {
    const wall = await bed(page, name).locator('.wall').boundingBox();
    if (wall === null) {
      throw new Error(`the bed ${name} is not on the page`);
    }
    expect(wall.width).toBeLessThan(10);
    await page.mouse.click(wall.x + wall.width / 2, wall.y + wall.height / 2);
    await expect(bed(page, name)).toHaveAttribute('aria-pressed', 'true');
  }

  // A finger still hits a small bed on the side where no other one stands.
  const wall = await bed(page, 'Лява').locator('.wall').boundingBox();
  await page.mouse.click(wall!.x - 5, wall!.y + wall!.height / 2);
  await expect(bed(page, 'Лява')).toHaveAttribute('aria-pressed', 'true');
});

for (const [width, height] of [
  [1440, 900],
  [1024, 768],
  [390, 844],
  [360, 740],
] as const) {
  test(`at ${width} px nothing scrolls sideways and no name covers another`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    for (const address of [
      '/?day=2027-04-02',
      '/?day=2027-06-28',
      '/?day=2027-10-20',
      '/?day=2027-06-28&bed=greenhouse-west',
      '/?day=2027-06-28&bed=open-bed',
      '/?day=2027-06-28&bed=round-west',
    ]) {
      await page.goto(address);
      await expect(page.getByRole('group', { name: 'Карта на градината' })).toBeVisible();
      await expect(page.locator('app-bed-card')).toHaveCount(address.includes('bed') ? 1 : 0);
      await lettersAreThere(page);
      const { sideways, covered, names } = await page.evaluate(() => {
        const root = document.documentElement;
        const texts = [...document.querySelectorAll('app-garden-map text')]
          .map((text) => ({ text: text.textContent?.trim(), box: text.getBoundingClientRect() }))
          .filter(({ box }) => box.width > 0);
        return {
          sideways: root.scrollWidth - root.clientWidth,
          names: texts.length,
          covered: texts.flatMap(({ text, box }, index) =>
            texts
              .slice(index + 1)
              .filter(
                (other) =>
                  box.left < other.box.right &&
                  other.box.left < box.right &&
                  box.top < other.box.bottom &&
                  other.box.top < box.bottom,
              )
              .map((other) => `${text} / ${other.text}`),
          ),
        };
      });
      expect(sideways).toBe(0);
      expect(covered).toEqual([]);
      expect(names).toBeGreaterThan(8);
    }
  });
}
