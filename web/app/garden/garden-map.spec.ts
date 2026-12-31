import { TestBed } from '@angular/core/testing';
import type { Bed, Garden, Planting, Structure } from '../../../shared/garden.ts';
import sample from '../../../samples/garden.json';
import { GardenMap, TEXT_WIDTH } from './garden-map';

const garden = sample as Garden;

// How wide every letter is here, as a multiple of its size.
const LETTER = 0.45;

const lettuce = garden.plantings.find(({ id }) => id === 'cut-lettuce') as Planting;
const greenOnions = garden.plantings.find(({ id }) => id === 'green-onions') as Planting;
const tomatoes = garden.plantings.find(({ id }) => id === 'early-tomatoes') as Planting;

describe('GardenMap', () => {
  // jsdom has no layout, so the map gets the size that a test gives it.
  let resize: (width: number, height: number) => void;

  beforeEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(tell: ResizeObserverCallback) {
          resize = (width, height) =>
            tell([{ contentRect: { width, height } } as ResizeObserverEntry], this);
        }
        observe = () => undefined;
        unobserve = () => undefined;
        disconnect = () => undefined;
      },
    );
  });

  afterEach(() => vi.unstubAllGlobals());

  async function open(
    inputs: Partial<{ garden: Garden; day: string; chosen: string | null }> = {},
  ) {
    TestBed.configureTestingModule({
      providers: [{ provide: TEXT_WIDTH, useValue: (text: string) => text.length * LETTER }],
    });
    const fixture = TestBed.createComponent(GardenMap);
    const show = async (changed: typeof inputs) => {
      for (const [name, value] of Object.entries(changed)) {
        fixture.componentRef.setInput(name, value);
      }
      await fixture.whenStable();
    };
    await show({ garden, day: '2027-06-28', chosen: null, ...inputs });
    const map = fixture.nativeElement as HTMLElement;
    const chosen: (string | null)[] = [];
    fixture.componentInstance.chosenChange.subscribe((bed) => chosen.push(bed));
    const bed = (name: string): Element => {
      const found = [...map.querySelectorAll('[role="button"]')].find((one) =>
        one.getAttribute('aria-label')?.startsWith(`${name}:`),
      );
      if (found === undefined) {
        throw new Error(`no bed ${name}`);
      }
      return found;
    };
    const texts = (selector = 'text'): string[] =>
      [...map.querySelectorAll(selector)].map((one) =>
        (one.textContent ?? '').replaceAll(' ', ' ').trim(),
      );
    const name = (text: string): Element | undefined =>
      [...map.querySelectorAll('text')].find((one) => one.textContent?.trim() === text);
    return { fixture, show, map, bed, texts, name, chosen };
  }

  it('tells a screen reader what stands in every bed on the day', async () => {
    const { bed, show } = await open();
    expect(bed('Оранжерия запад').getAttribute('aria-label')).toBe(
      'Оранжерия запад: Домат Ранна зора, 10 бр.; Домат Есенна жарава, 6 бр.',
    );
    expect(bed('Каса 1').getAttribute('aria-label')).toBe('Каса 1: свободно');
    await show({ day: '2027-04-01' });
    expect(bed('Каса 1').getAttribute('aria-label')).toBe('Каса 1: Лук Златна глава, 21 бр.');
  });

  it('counts the plants that have a place, not those that the grid has no room for', async () => {
    const { bed } = await open({
      day: '2027-04-01',
      garden: { ...garden, plantings: [{ ...greenOnions, count: 40 }] },
    });
    expect(bed('Каса 1').getAttribute('aria-label')).toBe('Каса 1: Лук Златна глава, 21 бр.');
  });

  it('fills a bed that is empty in January and clears it again', async () => {
    const { bed, show } = await open({ day: '2027-01-15' });
    const plants = () => bed('Оранжерия запад').querySelectorAll('.plant').length;
    expect(plants()).toBe(0);
    await show({ day: '2027-07-15' });
    expect(plants()).toBe(16);
    await show({ day: '2027-12-21' });
    expect(plants()).toBe(0);
  });

  it('draws a dense row as a dotted line, with a second one while its roots are picked', async () => {
    const { bed, show } = await open({ day: '2027-05-01' });
    const lines = () => bed('Голямата леха').querySelectorAll('line');
    expect(lines()).toHaveLength(5);
    await show({ day: '2027-06-28' });
    expect(lines()).toHaveLength(10);
    expect(lines()[1]?.getAttribute('stroke')).toBe('#ed7d31');
  });

  it('lets fruits hang on a plant only while it is picked', async () => {
    const { bed, show } = await open({ day: '2027-06-19' });
    const fruits = () => bed('Оранжерия запад').querySelectorAll('[fill="#d64532"]').length;
    expect(fruits()).toBe(0);
    await show({ day: '2027-06-20' });
    expect(fruits()).toBe(50);
  });

  it('chooses a bed with a click, Enter or Space, and gives up the chosen one', async () => {
    const { bed, show, chosen } = await open();
    const press = (key: string) =>
      bed('Каса 2').dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }));
    bed('Каса 2').dispatchEvent(new MouseEvent('click'));
    press('Enter');
    // Otherwise the page would scroll.
    expect(press(' ')).toBe(false);
    expect(chosen).toEqual(['crate-2', 'crate-2', 'crate-2']);

    expect(bed('Каса 2').getAttribute('aria-pressed')).toBe('false');
    await show({ chosen: 'crate-2' });
    expect(bed('Каса 2').getAttribute('aria-pressed')).toBe('true');
    press('Enter');
    expect(chosen.at(-1)).toBeNull();
  });

  it('lets the keyboard reach every bed', async () => {
    const { map } = await open();
    expect(map.querySelectorAll('[role="button"][tabindex="0"]')).toHaveLength(garden.beds.length);
  });

  it('names a crop by its variety only when the garden has several of it', async () => {
    const { texts } = await open();
    expect(texts('.inside')).toEqual([
      'Ранна зора',
      'Есенна жарава',
      'Краставица',
      'Пипер',
      'Морков',
      'Лук',
    ]);
  });

  it('gives no name to a planting between the plants of a wider one', async () => {
    const between: Planting = {
      ...tomatoes,
      id: 'between',
      variety: 'thyme-stone',
      count: 4,
      layout: { kind: 'grid', x: 60, y: 55, columns: 1, rows: 4, columnGap: 50, rowGap: 50 },
      spread: 25,
    };
    const { texts } = await open({ garden: { ...garden, plantings: [tomatoes, between] } });
    expect(texts('.inside')).toEqual(['Ранна зора']);
  });

  describe('the name of a planting that is only partly between wider ones', () => {
    // Two rows of two in 60 cm, from 30 to 90 cm in width and from `y` to `y` + 50 cm in length.
    const block = (id: string, y: number): Planting => ({
      ...tomatoes,
      id,
      count: 4,
      layout: { kind: 'grid', x: 30, y, columns: 2, rows: 2, columnGap: 60, rowGap: 50 },
    });
    // At 60, 100, 140 and 180 cm, with their mean at 120 cm.
    const herbs: Planting = {
      ...tomatoes,
      id: 'herbs',
      variety: 'thyme-stone',
      count: 4,
      layout: { kind: 'grid', x: 60, y: 60, columns: 1, rows: 4, columnGap: 40, rowGap: 40 },
      spread: 25,
    };
    const named = async (...plantings: Planting[]): Promise<boolean> => {
      const { texts } = await open({ garden: { ...garden, plantings: [...plantings, herbs] } });
      return texts('.inside').includes('Мащерка');
    };

    it('is left out when half of its plants are, though its middle is in the gap', async () => {
      expect(await named(block('north', 30), block('south', 180))).toBe(false);
    });

    it('stays when fewer than half of them are', async () => {
      expect(await named(block('north', 30), block('south', 190))).toBe(true);
    });

    it('stays when one plant is between two wider plantings at once', async () => {
      // Of two crops, since two of one crop would count as one planting here.
      const peppers = { ...block('also-north', 40), variety: 'pepper-horn' };
      expect(await named(block('north', 30), peppers)).toBe(true);
    });
  });

  describe('the names of plantings of one crop in a raised bed', () => {
    // One plant, or a column of plants that are 50 cm apart, from the corner of the bed.
    const planted = (variety: string, x: number, y: number, rows = 1, spread = 50): Planting => ({
      ...tomatoes,
      id: `${variety}-${x}-${y}`,
      variety,
      count: rows,
      layout: { kind: 'grid', x, y, columns: 1, rows, columnGap: 50, rowGap: 50 },
      spread,
    });
    const noon = { id: 'tomato-noon', crop: 'tomato', name: 'Обедна', link: null, note: '' };
    const varieties = [...garden.varieties, noon];
    // The bed lies 60 cm from the west and 100 cm from the north of the garden. The names are 12.5 cm
    // high there, „Ранна зора“ is 56.25 cm long and „Есенна жарава“ 73.125 cm.
    const namesOf = async (...plantings: Planting[]) => {
      const { map } = await open({ garden: { ...garden, varieties, plantings } });
      return [...map.querySelectorAll('.inside')].map((one) => ({
        text: one.textContent?.trim(),
        x: Number(one.getAttribute('x')),
        y: Number(one.getAttribute('y')),
      }));
    };
    const textsOf = async (...plantings: Planting[]) =>
      (await namesOf(...plantings)).map(({ text }) => text);

    it('are the one of the crop, in the middle, when they would lie on one another', async () => {
      const names = await namesOf(
        planted('tomato-dawn', 30, 200),
        planted('tomato-ember', 90, 200),
      );
      expect(names).toEqual([{ text: 'Домат', x: 120, y: 300 }]);
    });

    it('stay those of the varieties 200 cm apart from north to south', async () => {
      const names = await namesOf(
        planted('tomato-dawn', 60, 100),
        planted('tomato-ember', 60, 300),
      );
      expect(names).toEqual([
        { text: 'Ранна зора', x: 120, y: 200 },
        { text: 'Есенна жарава', x: 120, y: 400 },
      ]);
    });

    it('stay when one ends where the other begins, and not when it is a little nearer', async () => {
      const first = planted('tomato-dawn', 60, 100);
      expect(await textsOf(first, planted('tomato-ember', 60, 112.5))).toHaveLength(2);
      TestBed.resetTestingModule();
      expect(await textsOf(first, planted('tomato-ember', 60, 112.49))).toEqual(['Домат']);
    });

    it('are one when only the name between them touches both', async () => {
      const [north, south] = [planted('tomato-dawn', 60, 100), planted('tomato-noon', 60, 120)];
      expect(await textsOf(north, south)).toHaveLength(2);
      TestBed.resetTestingModule();
      const names = await namesOf(north, south, planted('tomato-ember', 60, 110));
      expect(names).toEqual([{ text: 'Домат', x: 120, y: 210 }]);
    });

    it('stay when only the common name of two others comes to lie on it', async () => {
      // The third stands south of the first and west of the second, and touches neither.
      const [first, second] = [planted('tomato-dawn', 30, 100), planted('tomato-ember', 90, 112)];
      const third = planted('tomato-dawn', 25, 113);
      expect(await textsOf(first, third)).toHaveLength(2);
      TestBed.resetTestingModule();
      expect(await textsOf(second, third)).toHaveLength(2);
      TestBed.resetTestingModule();
      expect(await namesOf(first, second, third)).toEqual([
        { text: 'Домат', x: 120, y: 206 },
        { text: 'Ранна зора', x: 85, y: 213 },
      ]);
    });

    it('leave out a narrower crop between two that have one name together', async () => {
      const rows = [
        planted('tomato-dawn', 30, 100, 4),
        planted('tomato-ember', 90, 100, 4),
      ] as const;
      const lettuces = planted('lettuce-snow', 60, 120, 3, 25);
      expect(await textsOf(...rows, lettuces)).toEqual(['Домат']);
      TestBed.resetTestingModule();
      // One row alone has nothing between its plants.
      expect(await textsOf(rows[0], lettuces)).toEqual(['Ранна зора', 'Снежна глава']);
    });

    it('leave out a crop that is narrower than only the widest of them', async () => {
      const texts = await textsOf(
        planted('tomato-dawn', 30, 100, 4, 30),
        planted('tomato-ember', 90, 100, 4, 50),
        planted('lettuce-snow', 60, 120, 3, 40),
      );
      expect(texts).toEqual(['Домат']);
    });

    it('stay when the name that they touch is the one of another crop', async () => {
      const texts = await textsOf(
        planted('tomato-dawn', 30, 200),
        planted('lettuce-snow', 90, 200),
      );
      expect(texts).toEqual(['Ранна зора', 'Снежна глава']);
    });
  });

  describe('an empty bed', () => {
    const labelOf = (one: Element): string =>
      (one.getAttribute('aria-label') ?? '').replaceAll(/\s/g, ' ');
    const numberOf = (one: Element | undefined, name: string): number =>
      Number(one?.getAttribute(name));

    it('that stays free says only that, in itself and as the name of its button', async () => {
      const { texts, bed, map } = await open({ day: '2027-12-30' });
      expect(texts('.empty-bed')).toEqual(['свободно', 'свободно', 'свободно']);
      expect(labelOf(bed('Оранжерия запад'))).toBe('Оранжерия запад: свободно');
      expect(labelOf(bed('Каса 1'))).toBe('Каса 1: свободно');
      // One line alone stands right in the middle of its bed.
      const first = map.querySelector('.empty-bed') ?? undefined;
      expect([numberOf(first, 'x'), numberOf(first, 'y')]).toEqual([120, 330]);
    });

    it('that is planted later this year says until when it is free', async () => {
      const { texts, bed } = await open({ day: '2027-01-05' });
      expect(texts('.empty-bed')).toEqual([
        'свободно',
        'до 20 фев',
        'свободно',
        'до 20 апр',
        'свободно',
        'до 15 март',
      ]);
      expect(labelOf(bed('Оранжерия запад'))).toBe('Оранжерия запад: свободно до 20 фев');
      // Below the crates and the round beds there is no room for the day, but their buttons say it.
      expect(texts('.under')).toEqual(['свободно', 'свободно', 'свободно', 'свободно']);
      expect(labelOf(bed('Каса 1'))).toBe('Каса 1: свободно до 10 март');
      expect(labelOf(bed('Кръгла леха запад'))).toBe('Кръгла леха запад: свободно до 15 апр');
    });

    it('that is planted next year says the year too', async () => {
      const { texts, bed } = await open({ day: '2026-12-31' });
      expect(texts('.empty-bed')).toEqual([
        'свободно',
        'до 20 фев 2027',
        'свободно',
        'до 20 апр 2027',
        'свободно',
        'до 15 март 2027',
      ]);
      expect(labelOf(bed('Оранжерия запад'))).toBe('Оранжерия запад: свободно до 20 фев 2027');
      expect(labelOf(bed('Каса 1'))).toBe('Каса 1: свободно до 10 март 2027');
    });

    it('says it only on the days without a plant', async () => {
      const { texts, show } = await open({ day: '2027-02-19' });
      expect(texts('.empty-bed')).toHaveLength(6);
      await show({ day: '2027-02-20' });
      expect(texts('.empty-bed')).toHaveLength(4);
      await show({ day: '2027-06-28' });
      expect(texts('.empty-bed')).toEqual([]);
    });

    describe('with two lines', () => {
      const raised = garden.beds.find(({ id }) => id === 'greenhouse-west') as Bed;
      // „до 20 фев“ is the longest line with 9 letters, 50.625 cm in names of 12.5 cm.
      const linesIn = async (place: Partial<Bed>) => {
        const { map } = await open({
          day: '2027-01-05',
          garden: { ...garden, structures: [], beds: [{ ...raised, ...place }] },
        });
        return [...map.querySelectorAll('.empty-bed')].map((line) => ({
          x: numberOf(line, 'x'),
          y: numberOf(line, 'y'),
          size: numberOf(line, 'font-size'),
          turn: line.getAttribute('transform'),
        }));
      };

      it('has them one below the other around its middle when it is wide enough', async () => {
        const [free, until] = await linesIn({ x: 200, y: 200, width: 50.63, length: 100 });
        expect([free!.x, until!.x]).toEqual([225.315, 225.315]);
        expect([free!.turn, until!.turn]).toEqual([null, null]);
        expect(until!.y - free!.y).toBeGreaterThan(free!.size);
        expect((until!.y + free!.y) / 2).toBeCloseTo(250);
      });

      it('has them along it, read from below, when they are wider than it', async () => {
        const [free, until] = await linesIn({ x: 199.69, y: 200, width: 50.62, length: 100 });
        expect([free!.y, until!.y]).toEqual([250, 250]);
        expect(free!.turn).toBe(`rotate(-90 ${free!.x} 250)`);
        expect(until!.turn).toBe(`rotate(-90 ${until!.x} 250)`);
        // What was below is on the right after the turn.
        expect(until!.x - free!.x).toBeGreaterThan(free!.size);
        expect((until!.x + free!.x) / 2).toBeCloseTo(225);
      });

      it('has them across when it is no longer than it is wide', async () => {
        const along = await linesIn({ x: 200, y: 200, width: 50, length: 50.01 });
        expect(along.map(({ turn }) => turn)).not.toContain(null);
        TestBed.resetTestingModule();
        const lines = await linesIn({ x: 200, y: 200, width: 50, length: 50 });
        expect(lines.map(({ turn }) => turn)).toEqual([null, null]);
      });

      it('keeps them apart and inside the area when it lies at the edge', async () => {
        const [free, until] = await linesIn({ x: 0, y: 200, width: 10, length: 100 });
        expect(free!.x).toBeGreaterThan(free!.size / 2);
        expect(until!.x - free!.x).toBeGreaterThan(free!.size);
      });
    });

    it('takes the place of a name that would stand below a crate beside it', async () => {
      const [raised, crate] = ['greenhouse-west', 'crate-1'].map((id) =>
        garden.beds.find((one) => one.id === id),
      ) as [Bed, Bed];
      const beds = [
        { ...crate, x: 300, y: 200, width: 40, length: 40 },
        // Its words reach over its edges, to where the name of the crate would be.
        { ...raised, x: 345, y: 240, width: 20, length: 20 },
      ];
      const { map } = await open({
        day: '2027-01-05',
        garden: { ...garden, structures: [], beds, plantings: [] },
      });
      const [words, name] = ['.empty-bed', '.under'].map((one) => map.querySelector(one)!);
      // Every letter is 0.45 of its size wide here, and both texts have 8 of them.
      const long = 8 * LETTER * numberOf(words, 'font-size');
      const right = numberOf(name, 'x') + (8 * LETTER * numberOf(name, 'font-size')) / 2;
      const isBeside = right <= numberOf(words, 'x') - long / 2;
      const isAway =
        Math.abs(numberOf(words, 'y') - numberOf(name, 'y')) >= numberOf(words, 'font-size');
      expect(isBeside || isAway).toBe(true);
    });
  });

  it('writes the crops under a crate and a round bed, and that it is free', async () => {
    const { texts } = await open();
    expect(texts('.under')).toEqual(['Мащерка, Домат', 'Фасул', 'свободно', 'свободно']);
  });

  describe('the names under crates and round beds', () => {
    const phone = async (fixture: { whenStable(): Promise<unknown> }) => {
      resize(326, 270);
      await fixture.whenStable();
    };
    const crate = garden.beds.find(({ id }) => id === 'crate-1') as Bed;
    const at = (id: string, x: number, y: number): Bed => ({ ...crate, id, name: id, x, y });
    const cucumber: Planting = { ...greenOnions, variety: 'cucumber-vine', bed: 'middle' };
    const heightOf = (one: Element | undefined): number => Number(one?.getAttribute('y'));

    it('tell the first crop and the number of the others when there is no room for all', async () => {
      const { texts, fixture } = await open({
        day: '2027-05-01',
        garden: {
          ...garden,
          beds: [at('left', 450, 440), at('middle', 540, 440), at('right', 630, 440)],
          plantings: [
            { ...greenOnions, bed: 'middle' },
            { ...lettuce, bed: 'middle' },
          ],
        },
      });
      expect(texts('.under')).toEqual(['свободно', 'Лук, Маруля', 'свободно']);
      await phone(fixture);
      expect(texts('.under')).toEqual(['свободно', 'Лук +1', 'свободно']);
    });

    it('use the free ground beside the bed for a long name', async () => {
      const { texts, fixture } = await open({
        day: '2027-05-01',
        garden: { ...garden, plantings: [{ ...cucumber, bed: 'crate-1' }] },
      });
      await phone(fixture);
      expect(texts('.under')).toContain('Краставица');
    });

    it('lose their last letters, and not the whole name, between two near beds', async () => {
      const { map, texts, fixture } = await open({
        day: '2027-05-01',
        garden: {
          ...garden,
          beds: [at('left', 475, 440), at('middle', 540, 440), at('right', 605, 440)],
          plantings: [cucumber],
        },
      });
      await phone(fixture);
      expect(texts('.under')[1]).toMatch(/^Кра.*…$/);
      // The map is 900 cm wide on 326 pixels, and nobody reads letters under 7 pixels.
      const sizes = [...map.querySelectorAll('.under')].map((one) =>
        Number(one.getAttribute('font-size')),
      );
      expect(Math.min(...sizes) * (326 / 900)).toBeGreaterThan(7);
    });

    it('stand above a bed when another one, or the end of the garden, is right below', async () => {
      const { map } = await open({
        garden: {
          ...garden,
          structures: [],
          plantings: [],
          beds: [at('upper', 540, 440), at('lower', 540, 485), at('last', 100, 660)],
        },
      });
      const [upper, lower, last] = [...map.querySelectorAll('.under')].map(heightOf);
      expect(upper).toBeLessThan(440);
      expect(lower).toBeGreaterThan(525);
      expect(last).toBeLessThan(660);
    });

    it('stand on the bed when it is closed in from above and below', async () => {
      const { map } = await open({
        garden: {
          ...garden,
          plantings: [],
          beds: [at('upper', 540, 440), at('between', 540, 482), at('lower', 540, 524)],
        },
      });
      const name = map.querySelectorAll('.under')[1];
      expect(heightOf(name)).toBe(502);
      expect(name?.classList).toContain('light');
    });
  });

  describe('the names of what stands around', () => {
    const hedge: Structure = {
      id: 'hedge',
      name: 'Жив плет',
      kind: 'hedge',
      x: 100,
      y: 620,
      width: 200,
      length: 40,
      note: '',
    };
    const withOne = (one: Structure) => ({ ...garden, structures: [one] });

    it('stand above a greenhouse and turned along a path', async () => {
      const { name } = await open();
      expect(Number(name('Оранжерия')?.getAttribute('y'))).toBeLessThan(80);
      expect(name('Пътека')?.getAttribute('transform')).toContain('rotate(-90');
      expect(name('Стена на къщата')?.getAttribute('transform')).toBeNull();
    });

    it('stand in the middle of the part that is seen', async () => {
      const { name } = await open({ garden: withOne({ ...hedge, x: 700, width: 600 }) });
      expect(Number(name('Жив плет')?.getAttribute('x'))).toBe(800);
    });

    it('stay inside the area', async () => {
      const tree: Structure = { ...hedge, kind: 'tree', x: 850, y: 600, width: 90, length: 90 };
      const { name } = await open({ garden: withOne({ ...tree, name: 'Стара круша' }) });
      const x = Number(name('Стара круша')?.getAttribute('x'));
      // The trunk stands at 895 of 900 cm, and half of the name is about 30 cm.
      expect(x).toBeLessThan(875);
      expect(x).toBeGreaterThan(840);
    });

    it('are cut when they are longer than the garden is wide', async () => {
      const long = 'Живият плет с дивите рози, който дели градината от улицата и от съседите';
      const { texts, fixture } = await open({ garden: withOne({ ...hedge, name: long }) });
      expect(texts('.hedge')).toContain(long);
      resize(180, 149);
      await fixture.whenStable();
      expect(texts('text.hedge')[0]).toMatch(/^Живият плет.*…$/);
    });

    it('are left out when they would touch a bed', async () => {
      const { name } = await open({ garden: withOne({ ...hedge, x: 20, y: 530 }) });
      expect(name('Жив плет')).toBeUndefined();
    });
  });
});
