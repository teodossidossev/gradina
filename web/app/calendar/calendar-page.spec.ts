import { Location } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideLocationMocks, type SpyLocation } from '@angular/common/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { Chore, Garden } from '../../../shared/garden.ts';
import type { Tick } from '../../../shared/works.ts';
import sample from '../../../samples/garden.json';
import { EVENT_SOURCE } from '../garden/garden-data';
import { NBSP, TODAY } from '../garden/words';
import { CalendarPage } from './calendar-page';

const garden = sample as Garden;
const [shoots] = garden.chores;

// A garden with these chores and nothing else to do. Each is done once, and its id is its title.
const gardenOf = (...chores: [title: string, from: string, to?: string][]): Garden => ({
  ...garden,
  plantings: [],
  chores: chores.map(([title, from, to = from]): Chore => ({
    ...shoots!,
    id: title,
    title,
    from,
    to,
    everyWeeks: null,
    note: '',
  })),
});
const tickOf = (work: string): Tick => ({ work, day: '2027-04-13', who: 'Гост' });

@Component({ selector: 'app-map-page', template: 'Карта' })
class MapPage {}

describe('CalendarPage', () => {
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
        disconnect = () => undefined;
      },
    );
  });

  afterEach(() => {
    http.verify();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function openEmpty(url: string, today = '2027-01-01'): Promise<void> {
    line = Object.assign(new EventTarget(), { close: () => undefined });
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          { path: '', component: MapPage },
          { path: 'calendar', component: CalendarPage },
        ]),
        provideLocationMocks(),
        { provide: EVENT_SOURCE, useValue: () => line },
        { provide: TODAY, useValue: () => today },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create(url);
    page = harness.routeNativeElement as HTMLElement;
  }

  async function open(
    url: string,
    { today, body = garden, ticks }: { today?: string; body?: Garden; ticks?: Tick[] } = {},
  ): Promise<void> {
    await openEmpty(url, today);
    await answer(body, ticks);
  }

  async function answer(body: Garden, ticks: Tick[] = []): Promise<void> {
    http.expectOne('/api/garden').flush({ garden: body, ticks });
    await pass(0);
  }

  async function change(body: Garden, ticks: Tick[] = []): Promise<void> {
    line.dispatchEvent(new Event('change'));
    await answer(body, ticks);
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
  const tick = async (title: string): Promise<void> => {
    boxOf(title).click();
    await pass(0);
  };
  const boxOf = (title: string): HTMLInputElement =>
    [...page.querySelectorAll<HTMLInputElement>('app-work-list input')].find(
      (box) => box.labels?.[0]?.textContent?.trim() === title,
    )!;
  const plain = (element: Element): string =>
    (element.textContent ?? '').replaceAll(NBSP, ' ').replace(/\s+/g, ' ').trim();
  const textsOf = (selector: string, within: Element = page): string[] =>
    [...within.querySelectorAll(selector)].map(plain);
  const address = (): string => TestBed.inject(Location).path();
  const writes = (): string[] => (TestBed.inject(Location) as SpyLocation).urlChanges.slice(1);

  // Everything below the top in its order: the months, the weeks with their works, and the rest.
  const outline = (): string[] =>
    textsOf('.content h2, .content h3, .content .nothing, .content label, .content .end');
  const upTo = (end: string): string[] => outline().slice(0, outline().indexOf(end));

  it('tells its styles how high its top is, as the map does', async () => {
    let resize!: (height: number) => void;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(tell: (entries: unknown[]) => void) {
          resize = (height) => tell([{ contentRect: { width: 1000, height } }]);
        }
        observe = () => undefined;
        disconnect = () => undefined;
      },
    );
    await open('/calendar');
    resize(120);
    await pass(0);
    expect(page.style.getPropertyValue('--top-height')).toBe('120px');
  });

  describe('the weeks', () => {
    it('go from the one of the day to the end of the year, with the months above them', async () => {
      const body = gardenOf(
        ['Полей', '2027-11-24'],
        ['Окопай', '2027-11-29'],
        ['Подрежи', '2027-12-19'],
      );
      await open('/calendar?day=2027-11-24', { body });
      expect(outline()).toEqual([
        'ноември',
        '22 – 28 ноември',
        'Полей',
        // It belongs to the month of its Monday.
        '29 ноември – 5 декември',
        'Окопай',
        'декември',
        '6 – 12 декември: нищо по плана',
        '13 – 19 декември',
        'Подрежи',
        '20 – 31 декември: нищо по плана',
        'Край на 2027.',
      ]);
    });

    it('without a work are one line, but each month has its own', async () => {
      await open('/calendar?day=2027-04-19', { body: gardenOf(['Полей', '2027-07-01']) });
      expect(upTo('юли')).toEqual([
        'април',
        '19 април – 2 май: нищо по плана',
        'май',
        '3 май – 6 юни: нищо по плана',
        'юни',
        '7 – 27 юни: нищо по плана',
        '28 юни – 4 юли',
        'Полей',
      ]);
    });

    it('name the one of today, wherever it stands', async () => {
      const body = gardenOf(['Полей', '2027-04-14'], ['Окопай', '2027-04-20']);
      await open('/calendar?day=2027-04-12', { today: '2027-04-18', body });
      expect(textsOf('h3')).toEqual(['Тази седмица, 12 – 18 април', '19 – 25 април']);
    });

    it('begin with another one when the day moves', async () => {
      const body = gardenOf(['Полей', '2027-04-14'], ['Окопай', '2027-04-20']);
      await open('/calendar?day=2027-04-12', { body });
      await press('Седмица ›');
      expect(textsOf('h3')).toEqual(['19 – 25 април']);
      await pass(300);
      expect(writes()).toEqual(['replace: /calendar?day=2027-04-19']);
    });

    it('end with the last one that can be written', async () => {
      await open('/calendar?day=9999-12-20');
      expect(outline()).toEqual(['декември', '20 – 31 декември: нищо по плана', 'Край на 9999.']);
    });
  });

  describe('a chore over several weeks', () => {
    const body = gardenOf(['Полей', '2027-04-07', '2027-04-30'], ['Окопай', '2027-04-21']);

    it('stands once, in the week in which it begins', async () => {
      await open('/calendar?day=2027-04-01', { body });
      expect(upTo('май')).toEqual([
        // The Monday of the first week is in March.
        'март',
        '29 март – 4 април: нищо по плана',
        'април',
        '5 – 11 април',
        'Полей',
        '12 – 18 април: нищо по плана',
        '19 – 25 април',
        'Окопай',
        '26 април – 2 май: нищо по плана',
      ]);
      expect(textsOf('.when')).toEqual(['7 – 30 апр', '21 апр']);
    });

    it('stands in the first week when it began before', async () => {
      await open('/calendar?day=2027-04-20', { body });
      expect(upTo('май')).toEqual([
        'април',
        '19 – 25 април',
        'Полей',
        'Окопай',
        '26 април – 2 май: нищо по плана',
      ]);
    });

    it('stands there up to the week of its last day, and no longer', async () => {
      await open('/calendar?day=2027-04-26', { body });
      expect(upTo('май')).toEqual(['април', '26 април – 2 май', 'Полей']);
      expect(textsOf('.when')).toEqual(['до 30 апр']);
      await press('Седмица ›');
      expect(textsOf('label')).toEqual([]);
    });

    it('is not there after its first week when it has a tick, but stays in that one', async () => {
      await open('/calendar?day=2027-04-20', { body, ticks: [tickOf('Полей')] });
      expect(textsOf('label')).toEqual(['Окопай']);
      await press('‹ Седмица');
      await press('‹ Седмица');
      expect(textsOf('label')).toEqual(['Полей', 'Окопай']);
    });

    it('keeps its note open when the day moves and it stands in another first week', async () => {
      const chore = {
        ...gardenOf(['Полей', '2027-04-07', '2027-04-30']).chores[0]!,
        note: 'Рано.',
      };
      await open('/calendar?day=2027-04-07', { body: { ...gardenOf(), chores: [chore] } });
      await press('Как?');
      expect(textsOf('.note')).toEqual(['Рано.']);
      await press('Седмица ›');
      expect(textsOf('.week h3')).toEqual(['12 – 18 април']);
      expect(textsOf('.note')).toEqual(['Рано.']);
    });

    it('stays where it is when it is ticked there, until the day moves', async () => {
      await open('/calendar?day=2027-04-20', { body });
      await tick('Полей');
      http.expectOne('/api/ticks/%D0%9F%D0%BE%D0%BB%D0%B5%D0%B9').flush(tickOf('Полей'));
      await answer(body, [tickOf('Полей')]);
      expect(textsOf('label')).toEqual(['Полей', 'Окопай']);
      expect(textsOf('.done .state')).toEqual(['свършено на 13 апр, Гост']);

      const strip = page.querySelector('input') as HTMLInputElement;
      strip.value = String(Number(strip.value) + 1);
      strip.dispatchEvent(new Event('input'));
      await pass(300);
      expect(address()).toBe('/calendar?day=2027-04-21');
      expect(textsOf('label')).toEqual(['Окопай']);
    });
  });

  describe('„Закъсняло“', () => {
    // Late in the week of 14 June: 15 April is the 60th day before its Monday.
    const body = gardenOf(
      ['Рано', '2027-04-14'],
      ['Полей', '2027-04-15'],
      ['Окопай', '2027-06-01', '2027-06-13'],
      ['Подрежи', '2027-06-14'],
    );
    const late = (): string[] => textsOf('.late label');

    it('stands above the months with what ended in the sixty days before the week', async () => {
      await open('/calendar?day=2027-06-16', { today: '2027-06-18', body });
      expect(outline().slice(0, 6)).toEqual([
        'Закъсняло',
        'Полей',
        'Окопай',
        'юни',
        'Тази седмица, 14 – 20 юни',
        'Подрежи',
      ]);
      expect(textsOf('.late .when')).toEqual(['15 апр', '1 – 13 юни']);
    });

    it('is there only in the week of today, and only when something is late', async () => {
      await open('/calendar?day=2027-06-21', { today: '2027-06-18', body });
      expect(textsOf('h2')).not.toContain('Закъсняло');
      await press('‹ Седмица');
      expect(late()).toEqual(['Полей', 'Окопай']);
      await change(body, [tickOf('Полей'), tickOf('Окопай')]);
      expect(textsOf('h2')).not.toContain('Закъсняло');
    });

    it('keeps a row that is ticked in it, and lets a wrong press be taken back', async () => {
      await open('/calendar?day=2027-06-14', { today: '2027-06-18', body });
      const address = '/api/ticks/%D0%9E%D0%BA%D0%BE%D0%BF%D0%B0%D0%B9';
      await tick('Окопай');
      http.expectOne({ method: 'PUT', url: address }).flush(tickOf('Окопай'));
      await answer(body, [tickOf('Окопай')]);
      expect(late()).toEqual(['Полей', 'Окопай']);
      expect(boxOf('Окопай').checked).toBe(true);

      await tick('Окопай');
      http.expectOne({ method: 'DELETE', url: address }).flush(null);
      await answer(body);
      expect(late()).toEqual(['Полей', 'Окопай']);
      expect(boxOf('Окопай').checked).toBe(false);
    });
  });

  describe('the turn of the year', () => {
    const body = gardenOf(
      ['Преди два месеца', '2027-10-28'],
      ['Преди седмица', '2027-12-26'],
      ['В последния ден', '2027-12-31'],
      ['През нощта', '2027-12-31', '2028-01-02'],
      ['В първия ден', '2028-01-01'],
      ['На втория ден', '2028-01-02'],
      ['След това', '2028-01-04'],
    );

    it('cuts the week at 31 December, without what begins after it', async () => {
      await open('/calendar?day=2027-12-31', { today: '2027-12-31', body });
      expect(outline()).toEqual([
        'Закъсняло',
        'Преди два месеца',
        'Преди седмица',
        'декември',
        'Тази седмица, 27 – 31 декември',
        'В последния ден',
        'През нощта',
        'Край на 2027. 2028 ›',
      ]);
      expect(textsOf('.week .when')).toEqual(['31 дек', '31 дек – 2 ян']);
    });

    it('begins the next year on 1 January, with what is still open', async () => {
      await open('/calendar?day=2028-01-01', { today: '2028-01-01', body });
      expect(outline().slice(0, 10)).toEqual([
        // The same as on the day before, because the Monday is the same.
        'Закъсняло',
        'Преди два месеца',
        'Преди седмица',
        'януари',
        'Тази седмица, 1 – 2 януари',
        'През нощта',
        'В първия ден',
        'На втория ден',
        '3 – 9 януари',
        'След това',
      ]);
      expect(textsOf('.week .when')).toEqual(['31 дек – 2 ян', '1 ян', '2 ян', '4 ян']);
    });

    it('keeps a tick over it, and says its year in the next one', async () => {
      const done = { work: 'В първия ден', day: '2027-12-31', who: 'Гост' };
      const ticks = [done, tickOf('През нощта')];
      await open('/calendar?day=2028-01-01', { body, ticks });
      expect(textsOf('.week label').slice(0, 2)).toEqual(['В първия ден', 'На втория ден']);
      expect(textsOf('.done .state')).toEqual(['свършено на 31 дек 2027, Гост']);
    });

    it('is a button to 1 January, which gives the focus to the strip', async () => {
      await open('/calendar?day=2027-12-20&bed=crate-1', { body });
      await press('2028 ›');
      expect(textsOf('h1')).toEqual(['Примерна градина 2028']);
      expect(textsOf('h2')[0]).toBe('януари');
      expect(document.activeElement).toBe(page.querySelector('app-year-strip input'));
      await pass(300);
      expect(writes()).toEqual(['replace: /calendar?day=2028-01-01&bed=crate-1']);
      // The year after this one has nothing to do.
      expect(textsOf('.end')).toEqual(['Край на 2028.']);
    });
  });

  describe('the way to the other pages', () => {
    const ways = (): (string | null)[] =>
      [...page.querySelectorAll('app-site-nav a')].map((link) => link.getAttribute('href'));

    it('has the three of them in their order, with this one marked', async () => {
      await open('/calendar?day=2027-04-12&bed=crate-1');
      expect(textsOf('app-site-nav a')).toEqual(['Карта', 'Календар', 'Записки']);
      expect(textsOf('app-site-nav [aria-current="page"]')).toEqual(['Календар']);
      expect(ways()).toEqual([
        '/?day=2027-04-12&bed=crate-1',
        '/calendar?day=2027-04-12&bed=crate-1',
        '/notes?day=2027-04-12&bed=crate-1',
      ]);
    });

    it('has the day on which the page opened, and a new one at once', async () => {
      await open('/calendar', { today: '2027-04-12' });
      expect(ways()[0]).toBe('/?day=2027-04-12');
      await press('Седмица ›');
      expect(ways()[0]).toBe('/?day=2027-04-19');
    });

    it('keeps a bed that the garden does not have, which only the map gives up', async () => {
      await open('/calendar?day=2027-04-12&bed=nowhere');
      await press('Седмица ›');
      await pass(300);
      expect(address()).toBe('/calendar?day=2027-04-19&bed=nowhere');
    });

    it('leads from a bed of a work to the map', async () => {
      await open('/calendar?day=2027-04-05');
      const [bed] = page.querySelectorAll<HTMLElement>('.week a');
      bed?.click();
      await pass(0);
      expect(address()).toBe('/?day=2027-04-05&bed=greenhouse-west');
    });
  });

  it('opens on the first day of the next work when this year has none any more', async () => {
    await open('/calendar', { today: '2026-12-31', body: gardenOf(['Полей', '2027-01-04']) });
    expect(outline().slice(0, 3)).toEqual(['януари', '4 – 10 януари', 'Полей']);
    expect(address()).toBe('/calendar');
  });

  it('has no way to play the year', async () => {
    await open('/calendar');
    expect(textsOf('app-day-bar button').join()).not.toContain('Пусни');
  });

  describe('without a garden', () => {
    it('says that it is loading', async () => {
      await openEmpty('/calendar');
      expect(textsOf('.content')).toEqual(['Зареждам градината…']);
      await answer(garden);
      expect(textsOf('[role="status"]')).toEqual(['']);
    });

    it('says how a garden comes in when there is none', async () => {
      await openEmpty('/calendar');
      http
        .expectOne('/api/garden')
        .flush({ error: 'no_garden' }, { status: 404, statusText: 'No' });
      await pass(0);
      expect(textsOf('.content')).toEqual([
        'Тук още няма градина.Внася се с командата npm run garden -- import <файл>.',
      ]);
    });

    it('says that reading failed and tries again', async () => {
      await openEmpty('/calendar');
      http.expectOne('/api/garden').error(new ProgressEvent('error'));
      await pass(0);
      expect(textsOf('.content')[0]).toContain('Градината не се зареди.');
      await press('Опитай пак');
      await answer(garden);
      expect(textsOf('h1')).toEqual(['Примерна градина 2027']);
      expect(TestBed.inject(Router).url).toBe('/calendar');
    });
  });
});
