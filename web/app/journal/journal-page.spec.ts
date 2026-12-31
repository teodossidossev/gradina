import { Location } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideLocationMocks, type SpyLocation } from '@angular/common/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { Garden, JournalEntry } from '../../../shared/garden.ts';
import sample from '../../../samples/garden.json';
import { routes } from '../app.routes';
import { EVENT_SOURCE } from '../garden/garden-data';
import { NBSP, TODAY } from '../garden/words';

const garden = sample as Garden;

// The garden with these as its only entries, of words alone when they say nothing more.
const withJournal = (...entries: Partial<JournalEntry>[]): Garden => ({
  ...garden,
  journal: entries.map((entry, index) => ({
    id: `entry-${index}`,
    day: '2027-07-15',
    text: 'Полях доматите.',
    bed: null,
    crop: null,
    variety: null,
    kg: null,
    treatment: '',
    ...entry,
  })),
});

// The sample and an entry of the year before.
const twoYears: Garden = {
  ...garden,
  journal: [
    ...garden.journal,
    ...withJournal({ id: 'old', day: '2026-05-02', text: 'Копах лехите.' }).journal,
  ],
};

const NO_GARDEN = [{ error: 'no_garden' }, { status: 404, statusText: 'No' }] as const;

describe('JournalPage', () => {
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

  async function openEmpty(url = '/journal'): Promise<void> {
    line = Object.assign(new EventTarget(), { close: () => undefined });
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter(routes),
        provideLocationMocks(),
        { provide: EVENT_SOURCE, useValue: () => line },
        { provide: TODAY, useValue: () => '2027-06-28' },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create(url);
    page = harness.routeNativeElement as HTMLElement;
    // The test harness opens an address without listening to Back.
    TestBed.inject(Router).setUpLocationChangeListener();
  }

  async function open(url?: string, body = garden): Promise<void> {
    await openEmpty(url);
    await answer(body);
  }

  async function answer(body: Garden): Promise<void> {
    http.expectOne('/api/garden').flush({ garden: body, version: 1 });
    await settle();
  }

  async function settle(): Promise<void> {
    // Back and Forward come to the page only with the next timer.
    await vi.advanceTimersByTimeAsync(0);
    harness.detectChanges();
  }

  const plain = (element: Element): string =>
    (element.textContent ?? '').replaceAll(NBSP, ' ').replace(/\s+/g, ' ').trim();
  const textsOf = (selector: string, within: Element = page): string[] =>
    [...within.querySelectorAll(selector)].map(plain);
  const entries = (): Element[] => [...page.querySelectorAll('.entry')];
  // What an entry says besides its words and its treatment.
  const about = (): string[] => textsOf('.about');
  const title = (): string[] => textsOf('h1');
  const years = (): string[] => textsOf('select option');
  const chosenYear = (): string => page.querySelector('select')!.value;
  const hrefs = (): (string | null)[] =>
    [...page.querySelectorAll('app-site-nav a')].map((way) => way.getAttribute('href'));
  const location = (): SpyLocation => TestBed.inject(Location) as SpyLocation;
  const chooseYear = async (year: string): Promise<void> => {
    const list = page.querySelector('select')!;
    list.value = year;
    list.dispatchEvent(new Event('change'));
    await settle();
  };

  describe('the entries', () => {
    it('are those of the year of today, the newest day first', async () => {
      await open('/journal', twoYears);
      expect(title()).toEqual(['Дневник 2027']);
      expect(textsOf('h2')).toEqual(['15 юли', '15 юни']);
      expect(textsOf('.words')).toEqual([
        'Набрах 1,2 кг пипер.',
        'Видях мана по доматите Ранна зора.',
      ]);
    });

    it('of one day begin with the one that was added last', async () => {
      await open('/journal', withJournal({ text: 'Сутринта' }, { text: 'Вечерта' }));
      expect(textsOf('.words')).toEqual(['Вечерта', 'Сутринта']);
    });

    it('show everything that they have', async () => {
      const everything = {
        bed: 'greenhouse-west',
        crop: 'tomato',
        variety: 'tomato-dawn',
        kg: 1.2,
        text: 'Видях мана.\nМахнах листата.',
        treatment: 'Отстрани болните листа. [Източник](https://example.com/)',
      };
      await open('/journal', withJournal(everything));
      const [entry] = entries();
      expect(textsOf('h2', entry)).toEqual(['15 юли']);
      expect(about()).toEqual(['Домат Ранна зора · Оранжерия запад · 1,2 кг']);
      expect(entry?.querySelector('.words')?.textContent).toBe(everything.text);
      expect(textsOf('h3', entry)).toEqual(['Лечение']);
      expect(textsOf('.text p', entry)).toEqual(['Отстрани болните листа. Източник']);
      expect(entry?.querySelector('.text a')?.getAttribute('href')).toBe('https://example.com/');
    });

    it('with words alone show only their day and them', async () => {
      await open('/journal', withJournal({}));
      expect(entries().map(plain)).toEqual(['15 юлиПолях доматите.']);
      expect(page.querySelectorAll('.about, h3, .text')).toHaveLength(0);
    });

    it.each<[string, Partial<JournalEntry>, string]>([
      ['a crop', { crop: 'pepper' }, 'Пипер'],
      ['a crop with its variety', { crop: 'tomato', variety: 'tomato-dawn' }, 'Домат Ранна зора'],
      ['a bed', { bed: 'greenhouse-west' }, 'Оранжерия запад'],
      ['a weight', { kg: 0.35 }, '0,35 кг'],
    ])('name only %s when nothing else is there', async (_, entry, words) => {
      await open('/journal', withJournal(entry));
      expect(about()).toEqual([words]);
    });

    it.each([
      [0.0000001, '0,01 кг'],
      [0.0049, '0,01 кг'],
      [0.01, '0,01 кг'],
      [0.0149, '0,01 кг'],
      [0.35, '0,35 кг'],
      [12.45, '12,45 кг'],
      [12.996, '13 кг'],
      [9999.99, '9999,99 кг'],
      [10_000, '10 000 кг'],
    ])('write %d kg as „%s“', async (kg, words) => {
      await open('/journal', withJournal({ day: '2027-07-15', kg }));
      expect(textsOf('h2')).toEqual(['15 юли']);
      expect(about()).toEqual([words]);
    });

    it('have the names that the garden has now', async () => {
      const entry = { bed: 'greenhouse-west', crop: 'tomato', variety: 'tomato-dawn' };
      const body = withJournal(entry);
      await open('/journal', body);
      const renamed = <One extends { id: string; name: string }>(all: One[], id: string): One[] =>
        all.map((one) => (one.id === id ? { ...one, name: `Нов ${one.name}` } : one));
      line.dispatchEvent(new Event('change'));
      await answer({
        ...body,
        beds: renamed(body.beds, 'greenhouse-west'),
        crops: renamed(body.crops, 'tomato'),
        varieties: renamed(body.varieties, 'tomato-dawn'),
      });
      expect(about()).toEqual(['Нов Домат Нов Ранна зора · Нов Оранжерия запад']);
    });

    it('show a treatment with its parts below „Лечение“, and its own links stay on the year', async () => {
      const treatment = 'Виж [после](#posle).\n\n# Сега\n\n## Листа\n\nОткъсни ги.';
      await open('/journal?day=2026-05-02', withJournal({ treatment }));
      expect(
        [...page.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((one) => [
          one.tagName,
          plain(one),
        ]),
      ).toEqual([
        ['H1', 'Дневник 2027'],
        ['H2', '15 юли'],
        ['H3', 'Лечение'],
        ['H4', 'Сега'],
        ['H5', 'Листа'],
      ]);
      expect(page.querySelector('.text a')?.getAttribute('href')).toBe('/journal?year=2027#posle');
    });

    it('put a heading inside a list right below „Лечение“ when the treatment has no parts', async () => {
      await open('/journal', withJournal({ treatment: '- # Листа' }));
      expect(textsOf('.text h4')).toEqual(['Листа']);
    });

    it('show the tags of their words and of their treatment as text', async () => {
      const tag = '<img src="x">';
      await open('/journal', withJournal({ text: tag, treatment: tag }));
      expect(page.querySelector('.entry img')).toBeNull();
      expect(textsOf('.words, .text')).toEqual([tag, tag]);
    });
  });

  describe('the year', () => {
    it('is chosen from those with entries, and stands in the address', async () => {
      await open('/journal', twoYears);
      expect(page.querySelector('select')?.getAttribute('aria-label')).toBe('Година');
      expect(years()).toEqual(['2026', '2027']);
      expect(chosenYear()).toBe('2027');
      expect(textsOf('h1 .visually-hidden')).toEqual(['2027']);

      await chooseYear('2026');
      expect(location().path()).toBe('/journal?year=2026');
      expect(title()).toEqual(['Дневник 2026']);
      expect(textsOf('.words')).toEqual(['Копах лехите.']);
    });

    it('is that of the address after a reload', async () => {
      await open('/journal?year=2026', twoYears);
      expect(title()).toEqual(['Дневник 2026']);
      expect(chosenYear()).toBe('2026');
      expect(textsOf('.words')).toEqual(['Копах лехите.']);
    });

    it('has no list when it is the only one', async () => {
      await open();
      expect(title()).toEqual(['Дневник 2027']);
      expect(page.querySelector('h1 .visually-hidden')).toBeNull();
      expect(page.querySelector('select')).toBeNull();
    });

    it('without entries says so, and stands in its place in the list', async () => {
      await open('/journal?year=2025', twoYears);
      expect(textsOf('.content > p')).toEqual(['Още няма записи за 2025.']);
      expect(entries()).toHaveLength(0);
      expect(years()).toEqual(['2025', '2026', '2027']);
      expect(chosenYear()).toBe('2025');
    });

    it('says that it has no entries when the whole journal is empty', async () => {
      await open('/journal', withJournal());
      expect(title()).toEqual(['Дневник 2027']);
      expect(textsOf('.content > p')).toEqual(['Още няма записи за 2027.']);
    });

    it.each(['', '&year=27', '&year=', '&year=20270', '&year=2026%0A', '&year=02e3'])(
      'is that of today with „%s“ in the address, which stays as it is',
      async (year) => {
        const url = `/journal?day=2026-05-02&bed=crate-1${year}`;
        await open(url, twoYears);
        expect(title()).toEqual(['Дневник 2027']);
        expect(location().path()).toBe(url);
        expect(location().urlChanges.slice(1)).toEqual([]);
      },
    );

    it.each(['', '&year=27'])(
      'keeps the day and the bed after „%s“, and Back and Forward bring each year again',
      async (year) => {
        const position = 'day=2026-05-02&bed=crate-1';
        await open(`/journal?${position}${year}`, twoYears);
        await chooseYear('2026');
        const address = new URL(location().path(), 'http://localhost');
        expect(address.pathname).toBe('/journal');
        expect(Object.fromEntries(address.searchParams)).toEqual({
          day: '2026-05-02',
          bed: 'crate-1',
          year: '2026',
        });
        expect(hrefs()[0]).toBe(`/?${position}`);

        location().back();
        await settle();
        expect(title()).toEqual(['Дневник 2027']);
        expect(chosenYear()).toBe('2027');
        expect(textsOf('h2')).toEqual(['15 юли', '15 юни']);

        location().forward();
        await settle();
        expect(title()).toEqual(['Дневник 2026']);
        expect(chosenYear()).toBe('2026');
        expect(textsOf('h2')).toEqual(['2 май']);
      },
    );
  });

  describe('the way to the other pages', () => {
    it('has this one before the chat, and carries the day and the bed without the year', async () => {
      await open('/journal?day=2026-05-02&bed=crate-1&year=2027');
      expect(textsOf('app-site-nav a')).toEqual([
        'Карта',
        'Календар',
        'Зеленчуци',
        'Записки',
        'Дневник',
        'Чат',
      ]);
      expect(textsOf('app-site-nav [aria-current="page"]')).toEqual(['Дневник']);
      const position = 'day=2026-05-02&bed=crate-1';
      expect(hrefs()).toEqual([
        `/?${position}`,
        `/calendar?${position}`,
        `/crops?${position}`,
        `/notes?${position}`,
        `/journal?${position}`,
        `/chat?${position}`,
      ]);
    });

    it.each([
      ['/journal', '/'],
      ['/journal?day=2026-05-02', '/?day=2026-05-02'],
      ['/journal?bed=crate-1', '/?bed=crate-1'],
    ])('from %s leads to the map at %s', async (url, map) => {
      await open(url);
      expect(hrefs()[0]).toBe(map);
    });
  });

  describe('without a garden', () => {
    it('says that it is loading', async () => {
      await openEmpty();
      expect(title()).toEqual(['Дневник']);
      expect(textsOf('[role="status"]')).toEqual(['Зареждам градината…']);
      expect(textsOf('.content > p')).toEqual([]);
      await answer(garden);
      expect(textsOf('[role="status"]')).toEqual(['']);
    });

    it('says how a garden comes in when there is none', async () => {
      await openEmpty();
      http.expectOne('/api/garden').flush(...NO_GARDEN);
      await settle();
      expect(title()).toEqual(['Дневник']);
      expect(textsOf('[role="status"] p')).toEqual([
        'Тук още няма градина.',
        'Внася се с командата npm run garden -- import <файл>.',
      ]);
      expect(textsOf('.content > p')).toEqual([]);
    });

    it('says that reading failed and tries again', async () => {
      await openEmpty();
      http.expectOne('/api/garden').error(new ProgressEvent('error'));
      await settle();
      expect(textsOf('[role="status"]')[0]).toContain('Градината не се зареди.');
      expect(textsOf('.content > p')).toEqual([]);
      const again = page.querySelector<HTMLButtonElement>('[role="status"] button')!;
      expect(plain(again)).toBe('Опитай пак');
      again.click();
      await answer(garden);
      expect(textsOf('h2')).toEqual(['15 юли', '15 юни']);
      expect(textsOf('[role="status"]')).toEqual(['']);
    });
  });
});
