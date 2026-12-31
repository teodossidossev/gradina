import { Location } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  type TestRequest,
} from '@angular/common/http/testing';
import { provideLocationMocks, type SpyLocation } from '@angular/common/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { Chore, Garden } from '../../../shared/garden.ts';
import type { ForecastDay } from '../../../shared/weather.ts';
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

// The week of 28 June with some weather. The first of these days is a Monday.
const WEEK: ForecastDay[] = [
  ['2027-06-28', 17.4, 31.2, 0],
  ['2027-06-29', 16.5, 28.6, 2.4],
  ['2027-06-30', 12, 19.9, 11.5],
  ['2027-07-01', 9.8, 21, 0.4],
  ['2027-07-02', 11.1, 24.3, 0],
  ['2027-07-03', 13.7, 27, 0],
  ['2027-07-04', 15.2, 29.5, 0.5],
].map(
  ([day, minC, maxC, rainMm]) => ({ day, minC, maxC, rainMm, code: 0, gustKmh: 20 }) as ForecastDay,
);

@Component({ selector: 'app-map-page', template: 'Карта' })
class MapPage {}

describe('CalendarPage', () => {
  let http: HttpTestingController;
  // The one question for the forecast that every opened page asks.
  let weather: TestRequest;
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
    weather = http.expectOne('/api/weather');
  }

  async function open(
    url: string,
    {
      today,
      body = garden,
      ticks,
      forecast = [],
    }: { today?: string; body?: Garden; ticks?: Tick[]; forecast?: ForecastDay[] } = {},
  ): Promise<void> {
    await openEmpty(url, today);
    weather.flush({ days: forecast });
    await answer(body, ticks);
  }

  async function answer(body: Garden, ticks: Tick[] = [], visitor?: object): Promise<void> {
    http.expectOne('/api/garden').flush({ garden: body, ticks, visitor });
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
    textsOf('.content :is(h2, h3, .nothing, label, .end, .reminders)');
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

  describe('„Времето“', () => {
    const today = '2027-06-28';
    const body = gardenOf(['Окопай', '2027-06-20'], ['Полей', '2027-06-30']);

    // What is seen of it, row by row. The heads of the columns say the whole day besides.
    const rows = (): string[][] =>
      [...page.querySelectorAll('.weather tr')].map((row) =>
        textsOf(':is(th, td) > [aria-hidden], :is(th, td):not(:has([aria-hidden]))', row),
      );
    const column = (index: number): (string | undefined)[] => rows().map((row) => row[index]);
    const heard = (): string[] => textsOf('.weather thead .visually-hidden');

    it('says for each of seven days how cold and warm it gets and how much it rains', async () => {
      await open('/calendar', { today, body, forecast: WEEK });
      expect(rows()).toEqual([
        ['', 'Днес', 'вт 29', 'ср 30', 'чт 1', 'пт 2', 'сб 3', 'нд 4'],
        ['Мин.', '17°', '17°', '12°', '10°', '11°', '14°', '15°'],
        ['Макс.', '31°', '29°', '20°', '21°', '24°', '27°', '30°'],
        ['Дъжд, мм', '0', '2', '12', '0', '0', '0', '1'],
      ]);
    });

    it('is heard with whole days', async () => {
      await open('/calendar', { today, body, forecast: WEEK });
      expect(heard()).toEqual([
        'Днес, понеделник, 28 юни',
        'вторник, 29 юни',
        'сряда, 30 юни',
        'четвъртък, 1 юли',
        'петък, 2 юли',
        'събота, 3 юли',
        'неделя, 4 юли',
      ]);
    });

    it('stands above everything else and says whose the data are', async () => {
      await open('/calendar', { today, body, forecast: WEEK });
      expect(outline().slice(0, 4)).toEqual(['Времето', 'Закъсняло', 'Окопай', 'Юни']);
      const source = page.querySelector('.weather a')!;
      expect(plain(source)).toBe('Данни за времето: Open-Meteo.com');
      expect(source.getAttribute('href')).toBe('https://open-meteo.com/');
    });

    it('has a real minus below zero, and none at zero', async () => {
      const [first, second] = WEEK;
      const forecast = [
        { ...first!, minC: -2.7 },
        { ...second!, minC: -0.3 },
      ];
      await open('/calendar', { today, body, forecast });
      // By its number, because in the text it looks like a hyphen.
      expect(rows()[1]).toEqual(['Мин.', `${String.fromCodePoint(0x2212)}3°`, '0°']);
    });

    it('begins with today whatever day the reader has chosen', async () => {
      await open('/calendar?day=2027-08-24', { today, body, forecast: WEEK });
      expect(column(1)).toEqual(['Днес', '17°', '31°', '0']);
      await press('Седмица ›');
      expect(column(1)).toEqual(['Днес', '17°', '31°', '0']);
    });

    it('leaves out the days before today', async () => {
      await open('/calendar', { today: '2027-07-03', body, forecast: WEEK });
      expect(rows()[0]).toEqual(['', 'Днес', 'нд 4']);
    });

    it('does not call its first day today when it is a later one', async () => {
      await open('/calendar', { today: '2027-06-27', body, forecast: WEEK });
      expect(column(1)[0]).toBe('пн 28');
      expect(heard()[0]).toBe('понеделник, 28 юни');
    });

    it('comes after the garden, which does not wait for it', async () => {
      await openEmpty('/calendar', today);
      await answer(body);
      expect(textsOf('h2')).toEqual([
        'Закъсняло',
        'Юни',
        'Юли',
        'Август',
        'Септември',
        'Октомври',
        'Ноември',
        'Декември',
      ]);
      weather.flush({ days: WEEK });
      await pass(0);
      expect(textsOf('h2').slice(0, 2)).toEqual(['Времето', 'Закъсняло']);
    });

    describe('is not there, and the works are,', () => {
      const isWithout = (): void => {
        expect(page.textContent).not.toContain('времето');
        expect(outline().slice(0, 2)).toEqual(['Закъсняло', 'Окопай']);
        expect(textsOf('.content [role="status"]')).toEqual(['']);
      };

      it('with an empty list', async () => {
        await open('/calendar', { today, body, forecast: [] });
        isWithout();
      });

      it('when all its days are over', async () => {
        await open('/calendar', { today: '2027-07-05', body, forecast: WEEK });
        expect(textsOf('h2')).not.toContain('Времето');
        expect(textsOf('.late label')).toEqual(['Окопай', 'Полей']);
      });

      it('after an answer of the server that says it failed', async () => {
        await openEmpty('/calendar', today);
        weather.flush(null, { status: 500, statusText: 'No' });
        await answer(body);
        isWithout();
      });

      it('when no answer comes through', async () => {
        await openEmpty('/calendar', today);
        weather.error(new ProgressEvent('error'));
        await answer(body);
        isWithout();
      });
    });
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
        'Ноември',
        '22 – 28 ноември',
        'Полей',
        // It belongs to the month of its Monday.
        '29 ноември – 5 декември',
        'Окопай',
        'Декември',
        '6 – 12 декември: нищо по плана',
        '13 – 19 декември',
        'Подрежи',
        '20 – 31 декември: нищо по плана',
        'Край на 2027.',
      ]);
    });

    it('without a work are one line, but each month has its own', async () => {
      await open('/calendar?day=2027-04-19', { body: gardenOf(['Полей', '2027-07-01']) });
      expect(upTo('Юли')).toEqual([
        'Април',
        '19 април – 2 май: нищо по плана',
        'Май',
        '3 май – 6 юни: нищо по плана',
        'Юни',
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
      expect(outline()).toEqual(['Декември', '20 – 31 декември: нищо по плана', 'Край на 9999.']);
    });
  });

  describe('a chore over several weeks', () => {
    const body = gardenOf(['Полей', '2027-04-07', '2027-04-30'], ['Окопай', '2027-04-21']);

    it('stands once, in the week in which it begins', async () => {
      await open('/calendar?day=2027-04-01', { body });
      expect(upTo('Май')).toEqual([
        // The Monday of the first week is in March.
        'Март',
        '29 март – 4 април: нищо по плана',
        'Април',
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
      expect(upTo('Май')).toEqual([
        'Април',
        '19 – 25 април',
        'Полей',
        'Окопай',
        '26 април – 2 май: нищо по плана',
      ]);
    });

    it('stands there up to the week of its last day, and no longer', async () => {
      await open('/calendar?day=2027-04-26', { body });
      expect(upTo('Май')).toEqual(['Април', '26 април – 2 май', 'Полей']);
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
        'Юни',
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

    describe('with its line, from the fourth work on,', () => {
      const three: Parameters<typeof gardenOf> = [
        ['Полей', '2027-06-01'],
        ['Окопай', '2027-06-02'],
        ['Подрежи', '2027-06-03'],
      ];
      const four = gardenOf(...three, ['Прекопай', '2027-06-04']);
      const all = ['Полей', 'Окопай', 'Подрежи', 'Прекопай'];
      const today = '2027-06-16';

      const lineOf = (): string[] => textsOf('.late .line');
      const button = (): HTMLButtonElement => page.querySelector('.late .line button')!;

      // Ticks a work, or takes its tick back, and the server then has these ones.
      const send = async (
        method: 'PUT' | 'DELETE',
        title: string,
        then: string[],
      ): Promise<void> => {
        await tick(title);
        http
          .expectOne({ method, url: `/api/ticks/${encodeURIComponent(title)}` })
          .flush(method === 'PUT' ? tickOf(title) : null);
        await answer(four, then.map(tickOf));
      };
      const refuse = async (method: 'PUT' | 'DELETE', then: string[]): Promise<void> => {
        http.expectOne({ method }).flush(null, { status: 500, statusText: 'No' });
        await answer(four, then.map(tickOf));
      };
      const goTo = async (url: string): Promise<void> => {
        await TestBed.inject(Router).navigateByUrl(url);
        await pass(0);
      };

      it('does not have it yet with three, which stand as rows', async () => {
        await open('/calendar', { today, body: gardenOf(...three) });
        expect(lineOf()).toEqual([]);
        expect(late()).toEqual(['Полей', 'Окопай', 'Подрежи']);
      });

      it('is one line, which counts only those without a tick', async () => {
        const five = gardenOf(...three, ['Прекопай', '2027-06-04'], ['Плеви', '2027-06-05']);
        await open('/calendar', { today, body: five, ticks: [tickOf('Плеви')] });
        expect(lineOf()).toEqual(['4 работи без отметка Покажи']);
        expect(late()).toEqual([]);
      });

      it('opens below the line and closes again, and the button keeps the focus', async () => {
        await open('/calendar', { today, body: four });
        const pressed = button();
        pressed.focus();
        expect(pressed.getAttribute('aria-expanded')).toBe('false');
        const about = pressed.getAttribute('aria-describedby')!.split(' ');
        expect(about.map((id) => plain(document.getElementById(id)!))).toEqual([
          'Закъсняло',
          '4 работи без отметка',
        ]);

        await press('Покажи');
        expect(late()).toEqual(all);
        expect(plain(pressed)).toBe('Скрий');
        expect(pressed.getAttribute('aria-expanded')).toBe('true');
        const opened = document.getElementById(pressed.getAttribute('aria-controls')!)!;
        expect(textsOf('label', opened)).toEqual(all);
        expect(document.activeElement).toBe(pressed);

        await press('Скрий');
        expect(late()).toEqual([]);
        expect(plain(pressed)).toBe('Покажи');
        expect(pressed.getAttribute('aria-expanded')).toBe('false');
        expect(document.activeElement).toBe(pressed);
        expect(writes()).toEqual([]);
      });

      it('counts one less after a tick and one more when it is taken back', async () => {
        await open('/calendar', { today, body: four });
        await press('Покажи');
        await send('PUT', 'Окопай', ['Окопай']);
        expect(lineOf()).toEqual(['3 работи без отметка Скрий']);
        expect(late()).toEqual(all);
        expect(boxOf('Окопай').checked).toBe(true);

        await send('DELETE', 'Окопай', []);
        expect(lineOf()).toEqual(['4 работи без отметка Скрий']);
        expect(late()).toEqual(all);
      });

      it('counts a tick at once, and no longer when it is refused', async () => {
        await open('/calendar', { today, body: four });
        await press('Покажи');
        await tick('Окопай');
        expect(lineOf()).toEqual(['3 работи без отметка Скрий']);
        await refuse('PUT', []);
        expect(lineOf()).toEqual(['4 работи без отметка Скрий']);
        expect(boxOf('Окопай').checked).toBe(false);
      });

      it('counts a tick again when taking it back is refused', async () => {
        await open('/calendar', { today, body: four });
        await press('Покажи');
        await send('PUT', 'Окопай', ['Окопай']);
        await tick('Окопай');
        expect(lineOf()).toEqual(['4 работи без отметка Скрий']);
        await refuse('DELETE', ['Окопай']);
        expect(lineOf()).toEqual(['3 работи без отметка Скрий']);
        expect(boxOf('Окопай').checked).toBe(true);
      });

      it('says a refusal that comes after it was closed, until its row says it', async () => {
        await open('/calendar', { today, body: four });
        await press('Покажи');
        await tick('Окопай');
        await press('Скрий');
        expect(textsOf('[role="alert"]')).toEqual([]);
        await refuse('PUT', []);
        expect(lineOf()).toEqual(['4 работи без отметка Покажи Има отметка, която не се записа.']);

        await press('Покажи');
        expect(lineOf()).toEqual(['4 работи без отметка Скрий']);
        expect(textsOf('[role="alert"]')).toEqual(['Не се записа. Опитай пак.']);
      });

      it('stays open down to the last tick, and can still be closed and opened', async () => {
        await open('/calendar', { today, body: four });
        await press('Покажи');
        for (const [index, title] of all.entries()) {
          await send('PUT', title, all.slice(0, index + 1));
          expect(late()).toEqual(all);
        }
        expect(lineOf()).toEqual(['0 работи без отметка Скрий']);
        await press('Скрий');
        expect(lineOf()).toEqual(['0 работи без отметка Покажи']);
        await press('Покажи');
        expect(late()).toEqual(all);
      });

      it('says a single work in the singular', async () => {
        await open('/calendar', { today, body: four });
        await change(four, all.slice(1).map(tickOf));
        expect(lineOf()).toEqual(['1 работа без отметка Покажи']);
      });

      it('keeps its line when somebody else has ticked all of them', async () => {
        await open('/calendar', { today, body: four });
        await press('Покажи');
        await change(four, all.map(tickOf));
        expect(lineOf()).toEqual(['0 работи без отметка Скрий']);
        expect(late()).toEqual([]);
      });

      it('keeps the rows that stand when a fourth one comes to them', async () => {
        await open('/calendar', { today, body: four, ticks: [tickOf('Окопай')] });
        expect(lineOf()).toEqual([]);
        await change(four);
        expect(lineOf()).toEqual(['4 работи без отметка Скрий']);
        expect(late()).toEqual(all);
      });

      it('stays open on another day of the week', async () => {
        await open('/calendar?day=2027-06-14', { today, body: four });
        await press('Покажи');
        await press('Днес');
        await pass(300);
        expect(address()).toBe('/calendar?day=2027-06-16');
        expect(lineOf()).toEqual(['4 работи без отметка Скрий']);
        expect(late()).toEqual(all);
      });

      it('stays closed on another day of the week', async () => {
        await open('/calendar?day=2027-06-14', { today, body: four });
        await goTo('/calendar?day=2027-06-15');
        expect(lineOf()).toEqual(['4 работи без отметка Покажи']);
        expect(late()).toEqual([]);
      });

      it('gives way to the last three rows when the day moves', async () => {
        await open('/calendar?day=2027-06-14', { today, body: four });
        await change(four, [tickOf('Окопай')]);
        expect(lineOf()).toEqual(['3 работи без отметка Покажи']);
        expect(late()).toEqual([]);
        await goTo('/calendar?day=2027-06-15');
        expect(lineOf()).toEqual([]);
        expect(late()).toEqual(['Полей', 'Подрежи', 'Прекопай']);
      });

      it('is closed again after another week', async () => {
        await open('/calendar', { today, body: four });
        await press('Покажи');
        await press('Седмица ›');
        expect(textsOf('h2')).not.toContain('Закъсняло');
        await press('‹ Седмица');
        expect(lineOf()).toEqual(['4 работи без отметка Покажи']);
        expect(late()).toEqual([]);
        await pass(300);
        expect(writes()).toEqual(['replace: /calendar?day=2027-06-16']);
      });

      it('is closed again after another week that an address has brought', async () => {
        await open('/calendar', { today, body: four });
        await press('Покажи');
        await goTo('/calendar?day=2027-06-23');
        await goTo('/calendar?day=2027-06-16');
        expect(lineOf()).toEqual(['4 работи без отметка Покажи']);
        expect(late()).toEqual([]);
      });

      it('is closed again after another page', async () => {
        await open('/calendar', { today, body: four });
        await press('Покажи');
        await harness.navigateByUrl('/');
        await harness.navigateByUrl('/calendar');
        page = harness.routeNativeElement as HTMLElement;
        http.expectOne('/api/weather');
        await pass(0);
        expect(lineOf()).toEqual(['4 работи без отметка Покажи']);
        expect(late()).toEqual([]);
      });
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
        'Декември',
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
        'Януари',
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
      expect(textsOf('h2')[0]).toBe('Януари');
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

    it('has the six of them in their order, with this one marked', async () => {
      await open('/calendar?day=2027-04-12&bed=crate-1');
      expect(textsOf('app-site-nav a')).toEqual([
        'Карта',
        'Календар',
        'Зеленчуци',
        'Записки',
        'Дневник',
        'Чат',
      ]);
      expect(textsOf('app-site-nav [aria-current="page"]')).toEqual(['Календар']);
      expect(ways()).toEqual([
        '/?day=2027-04-12&bed=crate-1',
        '/calendar?day=2027-04-12&bed=crate-1',
        '/crops?day=2027-04-12&bed=crate-1',
        '/notes?day=2027-04-12&bed=crate-1',
        '/journal?day=2027-04-12&bed=crate-1',
        '/chat?day=2027-04-12&bed=crate-1',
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
    expect(outline().slice(0, 3)).toEqual(['Януари', '4 – 10 януари', 'Полей']);
    expect(address()).toBe('/calendar');
  });

  it('has no way to play the year', async () => {
    await open('/calendar');
    expect(textsOf('app-day-bar button').join()).not.toContain('Пусни');
  });

  describe('the link to the reminders', () => {
    const reminders =
      'ntfy://ntfy.sh/made-up-topic?display=%D0%93%D1%80%D0%B0%D0%B4%D0%B8%D0%BD%D0%B0%D1%82%D0%B0';
    const words = 'Напомняния на телефона: Отвори в ntfy';
    const answerFor = (visitor: object): Promise<void> => answer(garden, [], visitor);
    // On a day on which the sample has late works.
    const openWith = async (forecast: ForecastDay[]): Promise<void> => {
      await openEmpty('/calendar', '2027-06-28');
      weather.flush({ days: forecast });
      await answerFor({ name: 'Стопанин', owner: true, reminders });
    };

    it('stands once, below the weather and above everything else', async () => {
      await openWith(WEEK);
      expect(outline().slice(0, 4)).toEqual(['Времето', words, 'Закъсняло', 'Юни']);
      const links = page.querySelectorAll('a[href^="ntfy:"]');
      expect([...links].map(plain)).toEqual(['Отвори в ntfy']);
      expect(links[0]?.getAttribute('href')).toBe(reminders);
    });

    it('is the first thing on the page without a forecast', async () => {
      await openWith([]);
      expect(outline().slice(0, 3)).toEqual([words, 'Закъсняло', 'Юни']);
      expect(plain(page.querySelector('.content > :first-child')!)).toBe(words);
    });

    it('leaves the end of the page to the end of the year', async () => {
      await openWith(WEEK);
      expect(plain(page.querySelector('.content > :last-child')!)).toBe('Край на 2027.');
    });

    it('is not there, and neither are its words, for an owner who gets none', async () => {
      await openEmpty('/calendar');
      weather.flush({ days: [] });
      await answerFor({ name: 'Стопанин', owner: true });
      expect(plain(page)).not.toMatch(/Напомняния|ntfy/);
      expect(page.querySelector('a[href^="ntfy:"]')).toBeNull();
    });

    it('goes away when the visitor no longer gets one', async () => {
      await openWith([]);
      line.dispatchEvent(new Event('change'));
      await answerFor({ name: 'Гост', owner: false });
      expect(plain(page)).not.toMatch(/Напомняния|ntfy/);
    });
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
