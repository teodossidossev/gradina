import { Location } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideLocationMocks, type SpyLocation } from '@angular/common/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { Garden } from '../../../shared/garden.ts';
import type { Tick } from '../../../shared/works.ts';
import sample from '../../../samples/garden.json';
import { EVENT_SOURCE } from './garden-data';
import { TEXT_WIDTH } from './garden-map';
import { MapPage, NARROW, REDUCED_MOTION } from './map-page';
import { NBSP, TODAY } from './words';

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

  async function answer(body: Garden, ticks: Tick[] = []): Promise<void> {
    http
      .expectOne('/api/garden')
      .flush({ garden: body, version: 1, ticks, visitor: { name: 'Гост', owner: false } });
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
    it('is the next work when this year has none any more', async () => {
      await open('/', { today: '2026-12-31' });
      expect(day()).toBe('15 януари');
      expect(address()).toBe('/');
    });

    it('is the one in the address, with its bed', async () => {
      await open('/?day=2027-04-02&bed=crate-1');
      expect(day()).toBe('2 април');
      expect(chosenBed()).toBe('Каса 1');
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

  describe('the way to the other pages', () => {
    const wayTo = (name: string): string | null | undefined =>
      [...page.querySelectorAll('app-site-nav a')]
        .find((link) => link.textContent?.trim() === name)
        ?.getAttribute('href');

    it('has the day and the bed that are shown', async () => {
      await open('/?day=2027-04-02&bed=crate-1');
      expect(wayTo('Записки')).toBe('/notes?day=2027-04-02&bed=crate-1');
      expect(wayTo('Календар')).toBe('/calendar?day=2027-04-02&bed=crate-1');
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

  it('follows the steps of its top, also to today', async () => {
    await open('/?day=2028-03-05');
    await press('Седмица ›');
    expect(day()).toBe('12 март');
    await press('Днес');
    expect(day()).toBe('28 юни');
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

  describe('the works of the week', () => {
    // From 19 to 30 April, so that it is still open in the week of 26 April, in which the lettuce begins.
    const net = garden.chores.find(({ id }) => id === 'hail-net')!;
    const lettuce = 'Започни да береш Маруля Пролетна роза';
    const rows = (): string[] =>
      [...page.querySelectorAll('app-work-list label')].map((one) => one.textContent?.trim() ?? '');
    const doneRows = (): string[] =>
      [...page.querySelectorAll('app-work-list .done .state')].map((one) =>
        (one.textContent ?? '').replaceAll(NBSP, ' '),
      );
    const boxOf = (words: string): HTMLInputElement =>
      [...page.querySelectorAll<HTMLInputElement>('app-work-list input')].find((box) =>
        box.labels?.[0]?.textContent?.includes(words),
      )!;
    const tick = async (words: string): Promise<void> => {
      boxOf(words).click();
      await pass(0);
    };
    const tickOfNet = { work: net.id, day: '2027-04-28', who: 'Гост' };

    it('are ticked in their card, and one from before the week stays until the day moves', async () => {
      await open('/?day=2027-04-28', { today: '2027-04-28' });
      expect(rows()).toEqual([net.title, lettuce]);
      await tick(net.title);
      expect(doneRows()).toEqual(['свършено на 28 апр, ти']);
      http.expectOne({ method: 'PUT', url: '/api/ticks/hail-net' }).flush(tickOfNet);
      await answer(garden, [tickOfNet]);
      expect(rows()).toEqual([net.title, lettuce]);
      expect(doneRows()).toEqual(['свършено на 28 апр, Гост']);

      await drag(118);
      expect(day()).toBe('29 април');
      expect(rows()).toEqual([lettuce]);
      // In the week in which it begins it stands with its tick.
      await drag(110);
      expect(rows()).toContain(net.title);
    });

    it('are without one from before the week that somebody has ticked elsewhere', async () => {
      await open('/?day=2027-04-28');
      expect(rows()).toEqual([net.title, lettuce]);
      line.dispatchEvent(new Event('change'));
      await answer(garden, [tickOfNet]);
      expect(rows()).toEqual([lettuce]);
    });

    it('say in their row when a tick was refused, with the focus still on the box', async () => {
      await open('/?day=2027-04-28');
      boxOf(net.title).focus();
      await tick(net.title);
      http
        .expectOne({ method: 'PUT', url: '/api/ticks/hail-net' })
        .flush({ error: 'internal' }, { status: 500, statusText: 'No' });
      await answer(garden);
      expect(doneRows()).toEqual([]);
      expect(boxOf(net.title).checked).toBe(false);
      expect(textOf('app-work-list [role="alert"]')).toBe('Не се записа. Опитай пак.');
      expect(document.activeElement).toBe(boxOf(net.title));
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
      await open('/?day=2027-04-08', { today: '2027-04-06' });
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

    const followWork = async (name: string): Promise<void> => {
      [...page.querySelectorAll<HTMLElement>('app-work-list a')]
        .find((link) => link.textContent?.trim() === name)
        ?.click();
      await pass(0);
    };

    it('of a work chooses its day too, which the entry before keeps', async () => {
      await open('/?day=2027-04-06', { narrow: true });
      // The lettuce of 5 April comes first.
      await followWork('Оранжерия запад');
      expect([day(), chosenBed()]).toEqual(['5 април', 'Оранжерия запад']);
      expect(moves).toEqual([['app-bed-card', 'smooth']]);
      await pass(1000);
      expect(writes()).toEqual([
        'replace: /?day=2027-04-05',
        '/?day=2027-04-05&bed=greenhouse-west',
      ]);
    });

    it('of a work that has a whole structure gives up the chosen bed, and nothing moves', async () => {
      await open('/?day=2027-08-11&bed=crate-1', { narrow: true });
      // The feeding of this week, in both beds of the greenhouse.
      await followWork('Оранжерия');
      expect([day(), chosenBed()]).toEqual(['9 август', undefined]);
      expect(moves).toEqual([]);
      await pass(1000);
      expect(address()).toBe('/?day=2027-08-09');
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
