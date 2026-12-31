import { Location } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideLocationMocks, type SpyLocation } from '@angular/common/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { Garden } from '../../../shared/garden.ts';
import sample from '../../../samples/garden.json';
import { EVENT_SOURCE } from './garden-data';
import { TEXT_WIDTH } from './garden-map';
import { MapPage, NARROW, REDUCED_MOTION } from './map-page';
import { TODAY } from './words';

const garden = sample as Garden;

@Component({ selector: 'app-other-page', template: 'Друга страница' })
class OtherPage {}

describe('MapPage', () => {
  let http: HttpTestingController;
  let line: EventTarget;
  let harness: RouterTestingHarness;
  let page: HTMLElement;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = () => undefined;
        unobserve = () => undefined;
        disconnect = () => undefined;
      },
    );
  });

  afterEach(() => {
    http.verify();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function openEmpty(
    url: string,
    { today = '2027-06-28', lessMotion = false, narrow = false } = {},
  ): Promise<void> {
    line = Object.assign(new EventTarget(), { close: () => undefined });
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          { path: '', component: MapPage },
          { path: 'other', component: OtherPage },
        ]),
        provideLocationMocks(),
        { provide: EVENT_SOURCE, useValue: () => line },
        { provide: TEXT_WIDTH, useValue: (text: string) => text.length / 2 },
        { provide: TODAY, useValue: () => today },
        { provide: REDUCED_MOTION, useValue: () => lessMotion },
        { provide: NARROW, useValue: () => narrow },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    // The start of the application does this, and there is none here.
    TestBed.inject(Router).setUpLocationChangeListener();
    harness = await RouterTestingHarness.create(url);
    page = harness.routeNativeElement as HTMLElement;
  }

  async function open(
    url: string,
    options: { today?: string; lessMotion?: boolean; narrow?: boolean; garden?: Garden } = {},
  ): Promise<void> {
    await openEmpty(url, options);
    await answer(options.garden ?? garden);
  }

  async function answer(body: Garden): Promise<void> {
    http
      .expectOne('/api/garden')
      .flush({ garden: body, version: 1, visitor: { name: 'Гост', owner: false } });
    await pass(0);
  }

  async function fail(status: number, error: string): Promise<void> {
    http.expectOne('/api/garden').flush({ error }, { status, statusText: 'No' });
    await pass(0);
  }

  async function pass(ms: number): Promise<void> {
    await vi.advanceTimersByTimeAsync(ms);
    harness.detectChanges();
  }

  const press = async (name: string): Promise<void> => {
    const button = [...page.querySelectorAll('button')].find((one) =>
      one.textContent?.includes(name),
    );
    if (button === undefined) {
      throw new Error(`no button ${name}`);
    }
    button.click();
    await pass(0);
  };
  const drag = async (index: number): Promise<void> => {
    const strip = page.querySelector('input') as HTMLInputElement;
    strip.value = String(index);
    strip.dispatchEvent(new Event('input'));
    await pass(0);
  };
  const clickBed = async (name: string): Promise<void> => {
    page
      .querySelector(`[aria-label^="${name}:"]`)
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await pass(0);
  };
  const textOf = (selector: string): string =>
    (page.querySelector(selector)?.textContent ?? '').replaceAll(' ', ' ').trim();
  const day = (): string => textOf('.date');
  const chosenBed = (): string | undefined =>
    page.querySelector('[aria-pressed="true"]')?.getAttribute('aria-label')?.split(':')[0];
  const address = (): string => TestBed.inject(Location).path();
  // What was written into the history since the page was opened; a new entry has no `replace: `.
  const writes = (): string[] => (TestBed.inject(Location) as SpyLocation).urlChanges.slice(1);

  describe('the day on which it opens', () => {
    it('is today while the garden still has something to tell this year', async () => {
      await open('/');
      expect(day()).toBe('28 юни');
      expect(textOf('.weekday')).toBe('понеделник');
      expect(textOf('h1')).toBe('Примерна градина 2027');
      await pass(1000);
      expect(writes()).toEqual([]);
    });

    it('is the next event when this year has none any more', async () => {
      await open('/', { today: '2026-12-31' });
      expect(day()).toBe('15 януари');
      expect(textOf('h1')).toBe('Примерна градина 2027');
      expect(address()).toBe('/');
    });

    it('is today when nothing comes any more', async () => {
      await open('/', { today: '2027-12-30' });
      expect(day()).toBe('30 декември');
    });

    it('is the one in the address, with its bed', async () => {
      await open('/?day=2027-04-02&bed=crate-1');
      expect(day()).toBe('2 април');
      expect(chosenBed()).toBe('Каса 1');
    });

    it('is not a day that does not exist, which leaves the address', async () => {
      await open('/?day=2027-02-30');
      expect(day()).toBe('28 юни');
      expect(writes()).toEqual(['replace: /']);
    });

    it('is not a day that does not exist, and the bed beside it stays', async () => {
      await open('/?day=2027-02-30&bed=crate-1');
      expect(day()).toBe('28 юни');
      expect(chosenBed()).toBe('Каса 1');
      expect(writes()).toEqual(['replace: /?bed=crate-1']);
    });

    it('is kept when the bed beside it is unknown', async () => {
      await open('/?day=2027-04-02&bed=nowhere');
      expect(day()).toBe('2 април');
      expect(chosenBed()).toBeUndefined();
      expect(writes()).toEqual(['replace: /?day=2027-04-02']);
    });
  });

  describe('the address', () => {
    it('gets the day once, 300 ms after the last movement, in the same entry', async () => {
      await open('/');
      await drag(100);
      await pass(299);
      await drag(101);
      await pass(299);
      expect(writes()).toEqual([]);
      await pass(1);
      expect(writes()).toEqual(['replace: /?day=2027-04-12']);
    });

    it('gets a bed at once, as a new entry', async () => {
      await open('/');
      await clickBed('Каса 1');
      expect(writes()).toEqual(['/?bed=crate-1']);
      await clickBed('Каса 1');
      expect(chosenBed()).toBeUndefined();
      expect(writes()).toEqual(['/?bed=crate-1', '/']);
    });

    it('leaves the day behind when a bed is chosen right after it', async () => {
      await open('/');
      await drag(100);
      await clickBed('Каса 1');
      await pass(1000);
      expect(writes()).toEqual(['replace: /?day=2027-04-11', '/?day=2027-04-11&bed=crate-1']);
    });

    it('sets the day and the bed when the reader goes back and forward', async () => {
      await open('/?day=2027-04-02');
      await clickBed('Каса 1');
      await drag(200);
      await pass(300);
      const location = TestBed.inject(Location);
      location.back();
      await pass(1000);
      expect([day(), chosenBed()]).toEqual(['2 април', undefined]);
      location.forward();
      await pass(1000);
      expect([day(), chosenBed()]).toEqual(['20 юли', 'Каса 1']);
    });

    it('writes nothing after the page is left', async () => {
      await open('/');
      await drag(100);
      await TestBed.inject(Router).navigateByUrl('/other');
      await pass(1000);
      expect(address()).toBe('/other');
    });
  });

  describe('the way to the notes', () => {
    const wayTo = (name: string): string | null | undefined =>
      [...page.querySelectorAll('app-site-nav a')]
        .find((link) => link.textContent?.trim() === name)
        ?.getAttribute('href');

    it('has the day and the bed that are shown', async () => {
      await open('/?day=2027-04-02&bed=crate-1');
      expect(wayTo('Записки')).toBe('/notes?day=2027-04-02&bed=crate-1');
      expect(wayTo('Карта')).toBe('/?day=2027-04-02&bed=crate-1');
      expect(page.querySelector('app-site-nav [aria-current="page"]')?.textContent?.trim()).toBe(
        'Карта',
      );
    });

    it('has the day on which the map opened, and no bed when none is chosen', async () => {
      await open('/');
      expect(wayTo('Записки')).toBe('/notes?day=2027-06-28');
    });

    it('has a new day before the address has it', async () => {
      await open('/?day=2027-04-02');
      await drag(100);
      expect(wayTo('Записки')).toBe('/notes?day=2027-04-11');
    });

    it('has only what the address says while there is no garden', async () => {
      await openEmpty('/?bed=crate-1');
      expect(wayTo('Записки')).toBe('/notes?bed=crate-1');
      await answer(garden);
      expect(wayTo('Записки')).toBe('/notes?day=2027-06-28&bed=crate-1');
    });
  });

  describe('the steps', () => {
    it('go a week back and forward and stop at the ends of the year', async () => {
      await open('/?day=2027-12-21');
      await press('Седмица ›');
      expect(day()).toBe('28 декември');
      await press('Седмица ›');
      expect(day()).toBe('31 декември');
      await drag(2);
      await press('‹ Седмица');
      expect(day()).toBe('1 януари');
    });

    it('stop at the end of the last year that a day can name', async () => {
      await open('/?day=9999-12-28');
      await press('Седмица ›');
      expect(day()).toBe('31 декември');
      await pass(300);
      expect(address()).toBe('/?day=9999-12-31');
    });

    it('go to today, also from another year', async () => {
      await open('/?day=2028-03-05');
      await press('Днес');
      expect(day()).toBe('28 юни');
      expect(textOf('h1')).toBe('Примерна градина 2027');
    });
  });

  describe('the line above the map', () => {
    const sentence = (): string => textOf('.summary p');
    const button = (): string => textOf('.summary button');
    const [first] = garden.plantings;
    // `count` beds with a planting each, from and to the days that each of them names.
    const gardenWith = (
      count: number,
      plantings: { from: string; to: string; picked: string }[],
    ): Garden => ({
      ...garden,
      beds: Array.from({ length: count }, (_, index) => ({
        ...garden.beds[0]!,
        id: `bed-${index}`,
        name: `Леха ${index}`,
      })),
      plantings: plantings.map(({ from, to, picked }, index) => ({
        ...first!,
        id: `planting-${index}`,
        bed: `bed-${index}`,
        seedlings: null,
        from,
        to,
        harvest: { from: picked, to },
      })),
    });

    it('is the first thing in the card of the map and says how many beds are in use', async () => {
      await open('/?day=2027-07-05');
      expect(page.querySelector('.card.map')?.firstElementChild?.className).toBe('summary');
      expect(sentence()).toBe('Растения има в 5 от 7 лехи, бере се от 5.');
      await drag(150);
      expect(sentence()).toBe('Растения има в 6 от 7 лехи, бере се от 1.');
    });

    it('says nothing of picking while nothing is picked', async () => {
      await open('/?day=2027-03-12');
      expect(sentence()).toBe('Растения има в 2 от 7 лехи.');
    });

    it('says that nothing grows in winter', async () => {
      await open('/?day=2027-01-05');
      expect(sentence()).toBe('В лехите няма растения.');
    });

    it('is not told anew by a screen reader on every day', async () => {
      await open('/?day=2027-01-05');
      expect(page.querySelector('.summary')?.closest('[role="status"], [aria-live]')).toBeNull();
      expect(page.querySelector('.summary [role="status"], .summary [aria-live]')).toBeNull();
    });

    it('leads to the fullest day, writes it and gives the focus to the strip', async () => {
      await open('/?day=2027-01-05');
      expect(button()).toBe('Покажи най-пълния ден, 5 юли');
      await press('Покажи най-пълния ден');
      expect(day()).toBe('5 юли');
      expect(button()).toBe('');
      expect(document.activeElement).toBe(page.querySelector('input'));
      expect(document.activeElement?.getAttribute('aria-valuetext')).toMatch(/^5\sюли$/);
      await pass(300);
      expect(writes()).toEqual(['replace: /?day=2027-07-05']);
    });

    it('names the year of a fullest day in another one', async () => {
      await open('/?day=2026-12-31');
      expect(button()).toBe('Покажи най-пълния ден, 5 юли 2027');
    });

    it('has the button only while fewer than half of the beds have a plant', async () => {
      const later = { from: '2027-06-01', to: '2027-06-30', picked: '2027-06-20' };
      const now = { from: '2027-03-01', to: '2027-06-30', picked: '2027-06-20' };
      await open('/?day=2027-04-01', { garden: gardenWith(4, [now, later, later]) });
      expect(sentence()).toBe('Растения има в 1 от 4 лехи.');
      expect(button()).toBe('Покажи най-пълния ден, 20 юни');
      line.dispatchEvent(new Event('change'));
      await answer(gardenWith(4, [now, now, later]));
      expect(sentence()).toBe('Растения има в 2 от 4 лехи.');
      expect(button()).toBe('');
      line.dispatchEvent(new Event('change'));
      await answer(gardenWith(5, [now, now, later]));
      expect(button()).toBe('Покажи най-пълния ден, 20 юни');
    });

    it('has no button when no day is fuller', async () => {
      await open('/?day=2027-01-05', { garden: { ...garden, plantings: [] } });
      expect(sentence()).toBe('В лехите няма растения.');
      expect(button()).toBe('');
    });

    it('has no button for a garden without beds', async () => {
      await open('/?day=2027-01-05', { garden: { ...garden, beds: [], plantings: [] } });
      expect(sentence()).toBe('В лехите няма растения.');
      expect(button()).toBe('');
    });

    it('loses the button on a fullest day with few plants, and the focus is on the strip', async () => {
      const summer = { from: '2027-05-01', to: '2027-08-31', picked: '2027-07-10' };
      await open('/?day=2027-01-05', { garden: gardenWith(8, [summer, summer]) });
      await press('Покажи най-пълния ден');
      expect(day()).toBe('10 юли');
      expect(sentence()).toBe('Растения има в 2 от 8 лехи, бере се от 2.');
      expect(button()).toBe('');
      expect(document.activeElement).toBe(page.querySelector('input'));
    });

    it('gives the focus to the strip also when a still fuller day keeps the button', async () => {
      const [now, next] = [
        { from: '2027-05-01', to: '2027-08-31', picked: '2027-07-10' },
        { from: '2028-05-01', to: '2028-08-31', picked: '2028-06-10' },
      ];
      await open('/?day=2027-01-05', { garden: gardenWith(8, [now, next, next]) });
      await press('Покажи най-пълния ден, 10');
      expect(button()).toBe('Покажи най-пълния ден, 10 юни 2028');
      expect(document.activeElement).toBe(page.querySelector('input'));
    });

    it('has no button while the year plays', async () => {
      await open('/?day=2027-01-05');
      await press('Пусни годината');
      expect(button()).toBe('');
      await pass(45);
      expect(day()).toBe('6 януари');
      expect(sentence()).toBe('В лехите няма растения.');
      expect(button()).toBe('');
      await press('Спри');
      expect(button()).toBe('Покажи най-пълния ден, 5 юли');
    });
  });

  describe('the list of years', () => {
    const [first] = garden.plantings;
    const twoYears = {
      ...garden,
      plantings: [
        ...garden.plantings,
        { ...first, id: 'next', seedlings: null, from: '2028-03-01', to: '2028-05-01' },
      ],
    } as Garden;
    const years = (): string[] =>
      [...page.querySelectorAll('option')].map((option) => option.textContent ?? '');

    it('is there only when the garden has more than one', async () => {
      await open('/');
      expect(page.querySelector('select')).toBeNull();
      line.dispatchEvent(new Event('change'));
      await answer(twoYears);
      expect(years()).toEqual(['2027', '2028']);
    });

    it('keeps the day and the month, but for 29 February', async () => {
      await open('/?day=2028-02-29', { garden: twoYears });
      const list = page.querySelector('select') as HTMLSelectElement;
      expect(list.value).toBe('2028');
      list.value = '2027';
      list.dispatchEvent(new Event('change'));
      await pass(300);
      expect(address()).toBe('/?day=2027-02-28');
    });

    it('stands in the place of the year, which the heading still tells once', async () => {
      await open('/?day=2027-06-28', { garden: twoYears });
      const list = page.querySelector('select') as HTMLSelectElement;
      const hidden = () => textOf('h1 .visually-hidden');
      expect(textOf('h1')).toBe('Примерна градина 2027');
      expect([hidden(), list.value]).toEqual(['2027', '2027']);
      expect(page.querySelector('h1')?.nextElementSibling).toBe(list);

      list.value = '2028';
      list.dispatchEvent(new Event('change'));
      await pass(300);
      expect(textOf('h1')).toBe('Примерна градина 2028');
      expect([hidden(), list.value]).toEqual(['2028', '2028']);
    });

    it('leaves the year in sight in the heading when there is only one', async () => {
      await open('/');
      expect(textOf('h1')).toBe('Примерна градина 2027');
      expect(page.querySelector('h1 .visually-hidden')).toBeNull();
    });
  });

  describe('choosing a bed in a card', () => {
    // Where the page moved, and how.
    let moves: [string, unknown][];

    beforeEach(() => {
      moves = [];
      // jsdom has no layout and so no such function.
      Element.prototype.scrollIntoView = function (options) {
        moves.push([this.tagName.toLowerCase(), (options as ScrollIntoViewOptions).behavior]);
      };
    });

    afterEach(() => {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    });

    const cards = (): string[] =>
      [...page.querySelectorAll('.cards h2')].map((heading) => heading.textContent ?? '');

    it('opens its card and is written into the address, as on the map', async () => {
      await open('/?day=2027-04-08');
      expect(cards()).toEqual(['Тази седмица', 'Разсад вкъщи', 'Бере се сега']);
      await press('Оранжерия запад');
      expect(cards()).toEqual(['Оранжерия запад', 'Тази седмица', 'Разсад вкъщи', 'Бере се сега']);
      expect(chosenBed()).toBe('Оранжерия запад');
      expect(writes()).toEqual(['/?day=2027-04-08&bed=greenhouse-west']);

      await press('Цялата градина');
      expect(cards()[0]).toBe('Тази седмица');
      expect(chosenBed()).toBeUndefined();
      expect(address()).toBe('/?day=2027-04-08');
    });

    it('leaves a wide page and its focus where they are', async () => {
      await open('/?day=2027-04-08');
      await press('Оранжерия запад');
      expect(moves).toEqual([]);
      expect(document.activeElement?.tagName).not.toBe('H2');
    });

    it('moves a narrow page to the card, with the focus on its heading', async () => {
      await open('/?day=2027-04-08', { narrow: true });
      await press('Оранжерия запад');
      expect(moves).toEqual([['app-bed-card', 'smooth']]);
      expect(document.activeElement).toBe(page.querySelector('app-bed-card h2'));
    });

    it('moves it at once when the reader prefers less motion', async () => {
      await open('/?day=2027-04-08', { narrow: true, lessMotion: true });
      await press('Оранжерия запад');
      expect(moves).toEqual([['app-bed-card', 'instant']]);
    });

    it('comes back to the card of a bed that is chosen already, without a new entry', async () => {
      await open('/?day=2027-04-08&bed=greenhouse-west', { narrow: true });
      await press('Оранжерия запад');
      expect(moves).toEqual([['app-bed-card', 'smooth']]);
      expect(chosenBed()).toBe('Оранжерия запад');
      expect(writes()).toEqual([]);
    });

    it('leaves a narrow page at the map when the bed is chosen there', async () => {
      await open('/?day=2027-04-08', { narrow: true });
      await clickBed('Оранжерия запад');
      expect(cards()[0]).toBe('Оранжерия запад');
      expect(moves).toEqual([]);
    });
  });

  describe('playing the year', () => {
    it('moves a day every 45 ms, stops on 31 December and writes the address once', async () => {
      await open('/?day=2027-12-01');
      await press('Пусни годината');
      await pass(45);
      expect(day()).toBe('2 декември');
      expect(textOf('.play .wide')).toBe('Спри');
      await pass(28 * 45);
      expect(day()).toBe('30 декември');
      expect(writes()).toEqual([]);
      await pass(45);
      expect(day()).toBe('31 декември');
      expect(textOf('.play .wide')).toBe('Пусни годината');
      await pass(5000);
      expect(day()).toBe('31 декември');
      expect(writes()).toEqual(['replace: /?day=2027-12-31']);
    });

    it('begins on 1 January when it stands at the end', async () => {
      await open('/?day=2027-12-31');
      await press('Пусни годината');
      expect(day()).toBe('1 януари');
      await press('Спри');
      expect(address()).toBe('/?day=2027-01-01');
      await pass(1000);
      expect(day()).toBe('1 януари');
    });

    it('goes in steps of a week when the reader prefers less motion', async () => {
      await open('/?day=2027-12-20', { lessMotion: true });
      await press('Пусни годината');
      await pass(599);
      expect(day()).toBe('20 декември');
      await pass(1);
      expect(day()).toBe('27 декември');
      await pass(600);
      expect(day()).toBe('31 декември');
      expect(textOf('.play .wide')).toBe('Пусни годината');
      await pass(5000);
      expect(day()).toBe('31 декември');
    });

    it('stops in steps of a week at the end of the last year that a day can name', async () => {
      await open('/?day=9999-12-28', { lessMotion: true });
      await press('Пусни годината');
      await pass(600);
      expect(day()).toBe('31 декември');
      expect(textOf('.play .wide')).toBe('Пусни годината');
      await pass(5000);
      expect(writes()).toEqual(['replace: /?day=9999-12-31']);
    });

    it('stops when another day is chosen', async () => {
      await open('/?day=2027-03-01');
      await press('Пусни годината');
      await pass(90);
      await press('Седмица ›');
      expect(day()).toBe('10 март');
      await pass(1000);
      expect(day()).toBe('10 март');
      expect(writes()).toEqual(['replace: /?day=2027-03-10']);
    });

    it('goes on when a bed is chosen, and keeps its days out of the address', async () => {
      await open('/?day=2027-03-01');
      await press('Пусни годината');
      await pass(45);
      await clickBed('Каса 1');
      expect(writes()).toEqual(['/?day=2027-03-01&bed=crate-1']);
      await pass(45);
      expect(day()).toBe('3 март');
      await press('Спри');
      expect(address()).toBe('/?day=2027-03-03&bed=crate-1');
    });

    it('ends when the page is left', async () => {
      await open('/?day=2027-03-01');
      await press('Пусни годината');
      await TestBed.inject(Router).navigateByUrl('/other');
      // Long enough to reach 31 December and to write it.
      await pass(30_000);
      expect(address()).toBe('/other');
    });
  });

  describe('without a garden', () => {
    it('says that it is loading', async () => {
      await openEmpty('/');
      expect(textOf('h1')).toBe('Градина');
      expect(textOf('.content')).toBe('Зареждам градината…');
      await answer(garden);
      expect(textOf('.content')).not.toContain('Зареждам');
    });

    it('says how a garden comes in when there is none', async () => {
      await openEmpty('/');
      await fail(404, 'no_garden');
      expect(textOf('h1')).toBe('Градина');
      expect(textOf('.content')).toContain('Тук още няма градина.');
      expect(textOf('.content')).toContain('Внася се с командата npm run garden -- import <файл>.');
    });

    it('says that reading failed and tries again', async () => {
      await openEmpty('/');
      await fail(404, 'not_found');
      expect(textOf('h1')).toBe('Градина');
      expect(textOf('.content')).toContain('Градината не се зареди.');
      await press('Опитай пак');
      await answer(garden);
      expect(textOf('.content')).not.toContain('Градината не се зареди.');
      expect(textOf('h1')).toBe('Примерна градина 2027');
    });
  });

  describe('when the garden changes', () => {
    it('keeps the garden, the day and the bed when the new reading fails', async () => {
      await open('/?day=2027-04-02&bed=crate-1');
      line.dispatchEvent(new Event('change'));
      await fail(500, 'internal');
      expect(textOf('.content')).toContain('Градината не се зареди.');
      expect(textOf('h1')).toBe('Примерна градина 2027');
      expect([day(), chosenBed()]).toEqual(['2 април', 'Каса 1']);
    });

    it('stays on the day on which it opened', async () => {
      await open('/', { today: '2026-12-31' });
      line.dispatchEvent(new Event('change'));
      const [first] = garden.plantings;
      await answer({
        ...garden,
        plantings: [{ ...first, seedlings: null, from: '2027-01-02' }],
      } as Garden);
      expect(day()).toBe('15 януари');
    });

    it('gives up a chosen bed that is gone', async () => {
      await open('/?day=2027-04-02&bed=crate-1');
      line.dispatchEvent(new Event('change'));
      await answer({
        ...garden,
        beds: garden.beds.filter(({ id }) => id !== 'crate-1'),
        plantings: garden.plantings.filter(({ bed }) => bed !== 'crate-1'),
      });
      expect(chosenBed()).toBeUndefined();
      expect(day()).toBe('2 април');
      expect(address()).toBe('/?day=2027-04-02');
    });

    it('gives up the chosen bed when the whole garden is gone, also for a later one', async () => {
      await open('/?day=2027-04-02&bed=crate-1');
      line.dispatchEvent(new Event('change'));
      await fail(404, 'no_garden');
      expect(writes()).toEqual(['replace: /?day=2027-04-02']);
      line.dispatchEvent(new Event('change'));
      await answer(garden);
      expect(chosenBed()).toBeUndefined();
      expect(day()).toBe('2 април');
    });

    it('keeps the bed of the address while the first reading fails', async () => {
      await openEmpty('/?bed=crate-1');
      await fail(500, 'internal');
      expect(address()).toBe('/?bed=crate-1');
      await press('Опитай пак');
      await answer(garden);
      expect(chosenBed()).toBe('Каса 1');
    });
  });
});
