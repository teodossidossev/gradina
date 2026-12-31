import { Location } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideLocationMocks, type SpyLocation } from '@angular/common/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { Garden, Planting } from '../../../shared/garden.ts';
import sample from '../../../samples/garden.json';
import { routes } from '../app.routes';
import { EVENT_SOURCE } from '../garden/garden-data';
import { NBSP, TODAY } from '../garden/words';

const garden = sample as Garden;

const withPlanting = (id: string, change: Partial<Planting>): Garden => ({
  ...garden,
  plantings: garden.plantings.map((one) => (one.id === id ? { ...one, ...change } : one)),
});

describe('CropsPage', () => {
  let http: HttpTestingController;
  let line: EventTarget;
  let harness: RouterTestingHarness;
  let page: HTMLElement;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    http.verify();
    vi.useRealTimers();
  });

  async function openEmpty(url: string, today = '2027-01-01'): Promise<void> {
    line = Object.assign(new EventTarget(), { close: () => undefined });
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter(routes),
        provideLocationMocks(),
        { provide: EVENT_SOURCE, useValue: () => line },
        { provide: TODAY, useValue: () => today },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create(url);
    page = harness.routeNativeElement as HTMLElement;
  }

  async function open(url = '/crops', body = garden, today?: string): Promise<void> {
    await openEmpty(url, today);
    await answer(body);
  }

  async function answer(body: Garden): Promise<void> {
    http.expectOne('/api/garden').flush({ garden: body, ticks: [] });
    await pass(0);
  }

  async function pass(ms: number): Promise<void> {
    await vi.advanceTimersByTimeAsync(ms);
    harness.detectChanges();
  }

  const plain = (element: Element): string =>
    (element.textContent ?? '').replaceAll(NBSP, ' ').replace(/\s+/g, ' ').trim();
  const textsOf = (selector: string, within: Element = page): string[] =>
    [...within.querySelectorAll(selector)].map(plain);
  const rowOf = (name: string): Element =>
    [...page.querySelectorAll('.crop')].find((row) => textsOf('h2', row)[0] === name)!;
  // The lines of a closed row below its name.
  const linesOf = (name: string): string[] => textsOf('p', rowOf(name));
  const buttonOf = (name: string): HTMLButtonElement | null =>
    rowOf(name).querySelector<HTMLButtonElement>('button');
  const plantingsOf = (name: string): string[][] =>
    [...rowOf(name).querySelectorAll('.planting')].map((one) => textsOf('h3, p', one));
  const press = async (name: string): Promise<void> => {
    buttonOf(name)!.click();
    await pass(0);
  };
  const years = (): string[] => textsOf('select option');
  const chooseYear = async (year: string): Promise<void> => {
    const list = page.querySelector('select')!;
    list.value = year;
    list.dispatchEvent(new Event('change'));
    await pass(0);
  };
  const address = (): string => TestBed.inject(Location).path();
  const writes = (): string[] => (TestBed.inject(Location) as SpyLocation).urlChanges.slice(1);

  describe('the list', () => {
    it('has every crop in the order of the Bulgarian alphabet', async () => {
      await open();
      expect(textsOf('h2')).toEqual([
        'Домат',
        'Краставица',
        'Лук',
        'Маруля',
        'Мащерка',
        'Морков',
        'Пипер',
        'Фасул',
      ]);
    });

    it('tells the roots, the wish and a week of picking', async () => {
      await open();
      expect(linesOf('Домат')).toEqual([
        '17 корена, около 56 кг',
        'искаме 60 кг, стига',
        'на седмица, докато се бере: около 3,2 кг, искаме 3,4 кг',
      ]);
      expect(linesOf('Маруля').slice(0, 2)).toEqual([
        '111 корена, около 23 кг',
        'искаме 30 кг, с 7,5 кг по-малко',
      ]);
      expect(linesOf('Краставица').slice(0, 2)).toEqual([
        '5 корена, около 25 кг',
        'искаме 12 кг, с 13 кг повече',
      ]);
    });

    it('has no line for a wish that is not there, and the week ends after the harvest', async () => {
      await open();
      expect(linesOf('Морков')).toEqual([
        '400 корена, около 23 кг',
        'на седмица, докато се бере: около 3,0 кг',
      ]);
    });

    it('says „поне“ and compares nothing when the harvest of one planting is not known', async () => {
      await open('/crops', withPlanting('middle-tomato', { yieldKg: null }));
      expect(linesOf('Домат')).toEqual(['17 корена, поне 53 кг', 'искаме 60 кг']);
    });

    it('says that the harvest is not known when it is so for all plantings', async () => {
      const body = withPlanting('cucumbers', { yieldKg: null });
      await open('/crops', body);
      expect(linesOf('Краставица')).toEqual(['5 корена, добивът не е известен', 'искаме 12 кг']);
    });

    it('has no line for a week when nothing is picked, but still compares', async () => {
      await open('/crops', withPlanting('cucumbers', { harvest: null }));
      expect(linesOf('Краставица')).toEqual([
        '5 корена, около 25 кг',
        'искаме 12 кг, с 13 кг повече',
      ]);
    });

    it('says that a crop has nothing in the year, without a comparison and without a way to open', async () => {
      await open('/crops?day=2028-04-12');
      expect(linesOf('Мащерка')).toEqual(['нищо за 2028']);
      expect(linesOf('Домат')).toEqual(['нищо за 2028', 'искаме 60 кг']);
      expect(page.querySelectorAll('.crop button')).toHaveLength(0);
    });

    it('ends with how the plantings are counted', async () => {
      await open();
      expect(textsOf('.content > p')).toEqual([
        'Всяко засаждане се брои в годината, в която започва да се бере. Ако няма беритба, се брои първата година в лехата.',
      ]);
    });

    it('follows a change of the garden and keeps its open rows', async () => {
      await open();
      await press('Краставица');
      line.dispatchEvent(new Event('change'));
      await answer(withPlanting('cucumbers', { count: 1, yieldKg: 5 }));
      expect(linesOf('Краставица')[0]).toBe('1 корен, около 5,0 кг');
      expect(buttonOf('Краставица')?.getAttribute('aria-expanded')).toBe('true');
    });
  });

  describe('a row', () => {
    it('opens to its plantings, and says so to a screen reader', async () => {
      await open();
      const button = buttonOf('Домат')!;
      expect(button.getAttribute('aria-expanded')).toBe('false');
      expect(plantingsOf('Домат')).toEqual([]);

      await press('Домат');
      expect(button.getAttribute('aria-expanded')).toBe('true');
      const opened = document.getElementById(button.getAttribute('aria-controls')!);
      expect(rowOf('Домат').contains(opened)).toBe(true);
      expect(plantingsOf('Домат')).toEqual([
        [
          'Ранна зора, Оранжерия запад',
          '10 корена, около 30 кг',
          'разсад от 10 фев, засажда се 8 апр, бере се 20 юни – 15 сеп',
        ],
        [
          'Есенна жарава, Оранжерия запад',
          '6 корена, около 23 кг',
          'разсад от 15 март, засажда се 10 май, бере се 1 авг – 20 окт',
        ],
        [
          'Есенна жарава, Кръгла леха запад',
          '1 корен, около 3,5 кг',
          'разсад от 15 март, засажда се 15 май, бере се 5 авг – 1 окт',
        ],
      ]);

      await press('Домат');
      expect(button.getAttribute('aria-expanded')).toBe('false');
      expect(button.getAttribute('aria-controls')).toBeNull();
      expect(plantingsOf('Домат')).toEqual([]);
    });

    it('opens and closes on its own', async () => {
      await open();
      await press('Домат');
      await press('Морков');
      expect(plantingsOf('Домат')).toHaveLength(3);
      expect(plantingsOf('Морков')).toHaveLength(2);
      await press('Домат');
      expect(plantingsOf('Морков')).toHaveLength(2);
      expect(writes()).toEqual([]);
    });

    it('says of a planting that its harvest is not known', async () => {
      await open('/crops', withPlanting('middle-tomato', { yieldKg: null }));
      await press('Домат');
      expect(plantingsOf('Домат')[2]?.[1]).toBe('1 корен, добивът не е известен');
    });
  });

  describe('the year', () => {
    const [first] = garden.plantings;
    const autumn: Planting = {
      ...first!,
      seedlings: null,
      from: '2027-10-05',
      to: null,
      harvest: { from: '2028-06-01', to: '2028-06-30' },
    };
    const overWinter: Garden = { ...garden, plantings: [autumn] };

    it('is that of the day in the address', async () => {
      await open('/crops?day=2027-04-12');
      expect(textsOf('h1')).toEqual(['Зеленчуци 2027']);
      expect(page.querySelector('h1 .visually-hidden')).toBeNull();
      expect(page.querySelector('select')).toBeNull();
    });

    it('is that of the next work without a day in the address', async () => {
      await open('/crops', garden, '2026-12-31');
      expect(textsOf('h1')).toEqual(['Зеленчуци 2027']);
      expect(address()).toBe('/crops');
    });

    it('can be one in which something is only picked for the first time', async () => {
      await open('/crops?day=2027-02-10', overWinter);
      expect(years()).toEqual(['2027', '2028']);
      expect(page.querySelector('select')?.getAttribute('aria-label')).toBe('Година');
      expect(linesOf('Маруля')[0]).toBe('нищо за 2027');
      expect(textsOf('h1 .visually-hidden')).toEqual(['2027']);

      await chooseYear('2028');
      expect(textsOf('h1')).toEqual(['Зеленчуци 2028']);
      expect(linesOf('Маруля')[0]).toBe('32 корена, около 8,0 кг');
      await press('Маруля');
      expect(plantingsOf('Маруля')[0]?.[2]).toBe(
        'засажда се 5 окт 2027, бере се 1 юни – 30 юни, остава',
      );
      await pass(300);
      expect(writes()).toEqual(['replace: /crops?day=2028-02-10']);
    });

    it('can also be one that only the map would offer', async () => {
      const seedlings = { sow: '2026-12-15', count: 40 };
      await open('/crops?day=2027-02-10', {
        ...garden,
        plantings: [{ ...first!, seedlings }],
      });
      expect(years()).toEqual(['2026', '2027']);
    });

    it('keeps the day, the month and the bed, but for 29 February', async () => {
      await open('/crops?day=2028-02-29&bed=crate-1', overWinter);
      await chooseYear('2027');
      await pass(300);
      expect(address()).toBe('/crops?day=2027-02-28&bed=crate-1');
    });
  });

  it('stands third among the pages, and every way keeps the day and the bed', async () => {
    await open('/crops?day=2027-04-12&bed=crate-1');
    const ways = [...page.querySelectorAll('app-site-nav a')];
    expect(ways.map(plain)).toEqual(['Карта', 'Календар', 'Зеленчуци', 'Записки']);
    expect(textsOf('app-site-nav [aria-current="page"]')).toEqual(['Зеленчуци']);
    expect(ways.map((way) => way.getAttribute('href'))).toEqual([
      '/?day=2027-04-12&bed=crate-1',
      '/calendar?day=2027-04-12&bed=crate-1',
      '/crops?day=2027-04-12&bed=crate-1',
      '/notes?day=2027-04-12&bed=crate-1',
    ]);
  });

  it('says how crops are added when there is none', async () => {
    await open('/crops', { ...garden, crops: [], varieties: [], plantings: [] });
    expect(textsOf('h1')).toEqual(['Зеленчуци 2027']);
    expect(textsOf('.content > p')).toEqual([
      'Още няма зеленчуци.',
      'Добавят се през асистента, свързан с градината.',
    ]);
  });

  describe('without a garden', () => {
    it('says that it is loading', async () => {
      await openEmpty('/crops');
      expect(textsOf('h1')).toEqual(['Зеленчуци']);
      expect(textsOf('[role="status"]')).toEqual(['Зареждам градината…']);
      expect(textsOf('.content > p')).toEqual([]);
      await answer(garden);
      expect(textsOf('[role="status"]')).toEqual(['']);
    });

    it('says how a garden comes in when there is none', async () => {
      await openEmpty('/crops?day=2027-04-12');
      http
        .expectOne('/api/garden')
        .flush({ error: 'no_garden' }, { status: 404, statusText: 'No' });
      await pass(0);
      expect(textsOf('h1')).toEqual(['Зеленчуци']);
      expect(textsOf('[role="status"] p')).toEqual([
        'Тук още няма градина.',
        'Внася се с командата npm run garden -- import <файл>.',
      ]);
      expect(textsOf('.content > p')).toEqual([]);
    });

    it('says that reading failed and tries again', async () => {
      await openEmpty('/crops');
      http.expectOne('/api/garden').error(new ProgressEvent('error'));
      await pass(0);
      expect(textsOf('[role="status"]')[0]).toContain('Градината не се зареди.');
      page.querySelector<HTMLButtonElement>('[role="status"] button')!.click();
      await answer(garden);
      expect(textsOf('h1')).toEqual(['Зеленчуци 2027']);
      expect(textsOf('[role="status"]')).toEqual(['']);
    });
  });
});
