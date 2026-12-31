import { Location } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideLocationMocks } from '@angular/common/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { Garden, GardenNote } from '../../../shared/garden.ts';
import sample from '../../../samples/garden.json';
import { routes } from '../app.routes';
import { EVENT_SOURCE } from '../garden/garden-data';

const garden = sample as Garden;

const note = (id: string, year: number, text = `Текст на ${id}.`): GardenNote => ({
  id,
  title: `Записка ${id}`,
  year,
  text,
});
const withNotes = (...notes: GardenNote[]): Garden => ({ ...garden, notes });

const threeParts = '## Едно\n\nКъм [края](#tri-3).\n\n## Две\n\n## Три\n\nКрай.';

describe('NotesPage', () => {
  let http: HttpTestingController;
  let line: EventTarget;
  let harness: RouterTestingHarness;
  // The parts that the page moved to.
  let moves: string[];

  beforeEach(() => {
    moves = [];
    // jsdom has no layout and so no such function.
    Element.prototype.scrollIntoView = function () {
      moves.push(this.id);
    };
  });

  afterEach(() => {
    http.verify();
    delete (Element.prototype as Partial<Element>).scrollIntoView;
  });

  async function openEmpty(url: string): Promise<void> {
    line = Object.assign(new EventTarget(), { close: () => undefined });
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter(routes),
        provideLocationMocks(),
        { provide: EVENT_SOURCE, useValue: () => line },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create(url);
  }

  async function open(url: string, body: Garden): Promise<void> {
    await openEmpty(url);
    await answer(body);
  }

  async function answer(body: Garden): Promise<void> {
    http
      .expectOne('/api/garden')
      .flush({ garden: body, version: 1, visitor: { name: 'Гост', owner: false } });
    await harness.fixture.whenStable();
  }

  async function change(body: Garden): Promise<void> {
    line.dispatchEvent(new Event('change'));
    await answer(body);
  }

  async function fail(status: number, error: string): Promise<void> {
    http.expectOne('/api/garden').flush({ error }, { status, statusText: 'No' });
    await harness.fixture.whenStable();
  }

  async function go(url: string): Promise<void> {
    await TestBed.inject(Router).navigateByUrl(url);
    await harness.fixture.whenStable();
  }

  const page = (): HTMLElement => harness.routeNativeElement as HTMLElement;
  const textOf = (selector: string): string =>
    (page().querySelector(selector)?.textContent ?? '').trim();
  const address = (): string => TestBed.inject(Location).path(true);
  const titles = (): string[] =>
    [...page().querySelectorAll('.titles a')].map((link) => link.textContent?.trim() ?? '');
  const marked = (): string[] =>
    [...page().querySelectorAll('.titles [aria-current="page"]')].map(
      (link) => link.textContent?.trim() ?? '',
    );
  const linkOf = (name: string): HTMLAnchorElement => {
    const link = [...page().querySelectorAll('a')].find((one) => one.textContent?.trim() === name);
    if (link === undefined) {
      throw new Error(`no link ${name}`);
    }
    return link;
  };
  // Whether the page has taken the click over from the browser.
  async function click(name: string, options: MouseEventInit = {}): Promise<boolean> {
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, ...options });
    // jsdom cannot follow a link, and says so.
    const stay = (last: Event): void => {
      taken = last.defaultPrevented;
      last.preventDefault();
    };
    let taken = false;
    window.addEventListener('click', stay, { once: true });
    linkOf(name).dispatchEvent(event);
    await new Promise((resolve) => setTimeout(resolve));
    await harness.fixture.whenStable();
    return taken;
  }

  describe('the note that opens', () => {
    const several = withNotes(note('a', 2026), note('b', 2027), note('c', 2025), note('d', 2027));

    it('is the last one of the highest year, and the address stays', async () => {
      await open('/notes', several);
      expect(textOf('h1')).toBe('Записка d');
      expect(textOf('.text')).toBe('Текст на d.');
      expect(marked()).toEqual(['Записка d']);
      expect(address()).toBe('/notes');
    });

    it('stands among the titles by year, the newest first', async () => {
      await open('/notes', several);
      expect(titles()).toEqual(['Записка d', 'Записка b', 'Записка a', 'Записка c']);
      expect([...page().querySelectorAll('.titles .year')].map((one) => one.textContent)).toEqual([
        '2027',
        '2026',
        '2025',
      ]);
    });

    it('is the one in the address', async () => {
      await open('/notes/a', several);
      expect(textOf('h1')).toBe('Записка a');
      expect(marked()).toEqual(['Записка a']);
    });

    it('is another one after its title is pressed, which keeps the day and the bed', async () => {
      await open('/notes?day=2027-04-02&bed=crate-1', several);
      await click('Записка c');
      expect(textOf('h1')).toBe('Записка c');
      expect(marked()).toEqual(['Записка c']);
      expect(address()).toBe('/notes/c?day=2027-04-02&bed=crate-1');
    });
  });

  it('says that a note is unknown, with the way to all of them', async () => {
    await open('/notes/nowhere?day=2027-04-02', withNotes(note('a', 2027)));
    expect(textOf('h1')).toBe('Записки');
    expect(textOf('.content')).toContain('Няма такава записка.');
    expect(marked()).toEqual([]);
    await click('Всички записки');
    expect(address()).toBe('/notes?day=2027-04-02');
    expect(textOf('h1')).toBe('Записка a');
    expect(textOf('.content')).not.toContain('Няма такава записка.');
  });

  it('says that a note is unknown also when there is none at all', async () => {
    await open('/notes/nowhere', withNotes());
    expect(textOf('.content')).toContain('Няма такава записка.');
    expect(textOf('.content')).not.toContain('Още няма записки.');
  });

  it('says how notes come in when there is none yet', async () => {
    await open('/notes', withNotes());
    expect(textOf('h1')).toBe('Записки');
    expect([...page().querySelectorAll('.content p')].map((one) => one.textContent)).toEqual([
      'Още няма записки.',
      'Добавят се през асистента, свързан с градината.',
    ]);
    expect(page().querySelector('.titles')).toBeNull();
  });

  describe('without a garden', () => {
    it('says that it is loading', async () => {
      await openEmpty('/notes');
      expect(textOf('h1')).toBe('Записки');
      expect(textOf('[role="status"]')).toBe('Зареждам градината…');
      expect(textOf('.content')).not.toContain('Още няма записки.');
      await answer(garden);
      expect(textOf('.content')).not.toContain('Зареждам');
    });

    it('says how a garden comes in when there is none', async () => {
      await openEmpty('/notes');
      await fail(404, 'no_garden');
      expect(textOf('h1')).toBe('Записки');
      expect(textOf('.content')).toContain('Тук още няма градина.');
      expect(textOf('.content')).toContain('Внася се с командата npm run garden -- import <файл>.');
      expect(textOf('.content')).not.toContain('Още няма записки.');
    });

    it('says that reading failed and tries again', async () => {
      await openEmpty('/notes');
      await fail(500, 'internal');
      expect(textOf('[role="status"]')).toContain('Градината не се зареди.');
      page().querySelector('button')?.click();
      await answer(garden);
      expect(textOf('.content')).not.toContain('Градината не се зареди.');
      expect(textOf('h1')).toBe('План 2027');
    });
  });

  describe('when the garden changes', () => {
    it('shows the new text of the open note and moves nothing', async () => {
      await open('/notes/a', withNotes(note('a', 2027)));
      await change(withNotes(note('a', 2027, 'Нов текст.'), note('b', 2028)));
      expect(textOf('.text')).toBe('Нов текст.');
      expect(marked()).toEqual(['Записка a']);
      expect(address()).toBe('/notes/a');
      expect(moves).toEqual([]);
    });

    it('opens a newer note in the place of the newest one', async () => {
      await open('/notes', withNotes(note('a', 2027)));
      await change(withNotes(note('a', 2027), note('b', 2027)));
      expect(textOf('h1')).toBe('Записка b');
      expect(marked()).toEqual(['Записка b']);
      expect(address()).toBe('/notes');
    });

    it('keeps the note when the new reading fails', async () => {
      await open('/notes', withNotes(note('a', 2027)));
      line.dispatchEvent(new Event('change'));
      await fail(500, 'internal');
      expect(textOf('.content')).toContain('Градината не се зареди.');
      expect(textOf('h1')).toBe('Записка a');
    });

    describe('with a table that is read', () => {
      const table = (...beds: string[]): string =>
        ['| Леха | Вода |', '| --- | --- |', ...beds.map((bed) => `| ${bed} | 10 л |`)].join('\n');
      const april = table('Сандък 1', 'Сандък 2');
      const may = table('Сандък 3', 'Сандък 4');
      const text = `## Поливане\n\nПрез април:\n\n${april}\n\nПрез май:\n\n${may}`;

      const frames = (): HTMLElement[] => [...page().querySelectorAll<HTMLElement>('.table')];
      // The reader scrolls the first table a little and reads the second one.
      async function readSecond(after: string): Promise<void> {
        await open('/notes/a', withNotes(note('a', 2027, text)));
        frames()[0]!.scrollLeft = 30;
        frames()[1]!.scrollLeft = 120;
        frames()[1]!.focus();
        await change(withNotes(note('a', 2027, after)));
      }
      const lefts = (): number[] => frames().map(({ scrollLeft }) => scrollLeft);
      const focused = (): number => frames().indexOf(document.activeElement as HTMLElement);

      it.each([
        ['the text around it', text.replace('През май:', 'През юни:')],
        ['all its rows', text.replace(may, table('Сандък 5'))],
        ['a row of the other one', text.replace('Сандък 1', 'Сандък 5')],
      ])('keeps its place and the focus after a change of %s', async (_, after) => {
        await readSecond(after);
        expect(lefts()).toEqual([30, 120]);
        expect(focused()).toBe(1);
      });

      it('has a new one after it begin at its left edge', async () => {
        await readSecond(`${text}\n\nПрез юни:\n\n${table('Сандък 5')}`);
        expect(lefts()).toEqual([30, 120, 0]);
        expect(focused()).toBe(1);
      });

      it('leaves the other in its place when it is gone', async () => {
        await readSecond(text.replace(may, ''));
        expect(lefts()).toEqual([30]);
        expect(focused()).toBe(-1);
      });
    });

    describe('with a link that has the focus', () => {
      const links = 'Виж [тук](#a).\n\nИ пак [тук](#b).';

      it.each([
        ['when the text around it changes', `${links}\n\nОще.`],
        ['when another with the same words comes before it', `И [тук](#c).\n\n${links}`],
        ['when the other with the same words is gone', 'И пак [тук](#b).'],
        ['when the heading above is new', `## Връзки\n\n${links}`],
      ])('keeps the focus there %s', async (_, after) => {
        await open('/notes/a', withNotes(note('a', 2027, links)));
        page().querySelector<HTMLElement>('.text a[href$="#b"]')!.focus();
        await change(withNotes(note('a', 2027, after)));
        expect(document.activeElement?.getAttribute('href')).toBe('/notes/a#b');
      });

      it('keeps the focus there when it leads to another part now', async () => {
        await open('/notes/a', withNotes(note('a', 2027, links)));
        page().querySelector<HTMLElement>('.text a[href$="#b"]')!.focus();
        await change(withNotes(note('a', 2027, links.replace('#b', '#d'))));
        expect(document.activeElement?.getAttribute('href')).toBe('/notes/a#d');
      });

      it('keeps the focus in the list of parts when a part comes before it', async () => {
        const text = '## Май\n\n## Юни\n\n## Май';
        await open('/notes/a', withNotes(note('a', 2027, text)));
        page().querySelector<HTMLElement>('.parts a[href$="#may-3"]')!.focus();
        await change(withNotes(note('a', 2027, `## Април\n\n${text}`)));
        expect(document.activeElement?.getAttribute('href')).toBe('/notes/a#may-4');
      });
    });

    it('says that the open note is unknown when it is gone', async () => {
      await open('/notes/a', withNotes(note('a', 2027)));
      await change(withNotes(note('b', 2027)));
      expect(textOf('.content')).toContain('Няма такава записка.');
    });
  });

  describe('the parts', () => {
    // The styles show one of the two lists, the one in the column or the one above the text.
    const partsIn = (place: string): string[] =>
      [...page().querySelectorAll(`${place} .parts a`)].map(
        (link) => link.getAttribute('href') ?? '',
      );

    it('are links from three on, which keep the note and the whole query', async () => {
      await open('/notes/a?day=2027-04-02&x=1', withNotes(note('a', 2027, threeParts)));
      const links = ['edno-1', 'dve-2', 'tri-3'].map((id) => `/notes/a?day=2027-04-02&x=1#${id}`);
      expect(partsIn('.titles')).toEqual(links);
      expect(partsIn('article')).toEqual(links);
      expect([...page().querySelectorAll('.text h2')].map(({ id }) => id)).toEqual([
        'edno-1',
        'dve-2',
        'tri-3',
      ]);
    });

    it('are no links when there are two', async () => {
      await open('/notes', withNotes(note('a', 2027, '## Едно\n\n### Още\n\n## Две')));
      expect(page().querySelectorAll('.text h2')).toHaveLength(2);
      expect(page().querySelector('.parts')).toBeNull();
    });

    it('are reached from their links, once for each press', async () => {
      await open('/notes?bed=crate-1', withNotes(note('a', 2027, threeParts)));
      await click('Две');
      expect(address()).toBe('/notes?bed=crate-1#dve-2');
      expect(moves).toEqual(['dve-2']);
      await click('Две');
      expect(moves).toEqual(['dve-2', 'dve-2']);
      await click('Три');
      expect(moves).toEqual(['dve-2', 'dve-2', 'tri-3']);
    });

    it('are reached from a link in the text, on the address as it stands', async () => {
      await open('/notes?bed=crate-1', withNotes(note('a', 2027, threeParts)));
      expect(linkOf('края').getAttribute('href')).toBe('/notes?bed=crate-1#tri-3');
      expect(await click('края')).toBe(true);
      expect(address()).toBe('/notes?bed=crate-1#tri-3');
      expect(moves).toEqual(['tri-3']);

      await click('Записка a');
      expect(linkOf('края').getAttribute('href')).toBe('/notes/a?bed=crate-1#tri-3');
    });

    it('are reached from the text of a note that comes after an unknown one', async () => {
      await open('/notes/nowhere', withNotes(note('a', 2027, threeParts)));
      await go('/notes/a');
      expect(await click('края')).toBe(true);
      expect(address()).toBe('/notes/a#tri-3');
      await go('/notes/nowhere');
      await go('/notes');
      expect(await click('края')).toBe(true);
      expect(moves).toEqual(['tri-3', 'tri-3']);
    });

    it('open in another tab as every link does', async () => {
      await open('/notes', withNotes(note('a', 2027, threeParts)));
      for (const options of [
        { ctrlKey: true },
        { metaKey: true },
        { shiftKey: true },
        { altKey: true },
        { button: 1 },
      ]) {
        expect(await click('края', options)).toBe(false);
      }
      expect(address()).toBe('/notes');
      expect(moves).toEqual([]);
    });

    it('leave other links of the text to the browser', async () => {
      const text = '[карта](/?day=2027-04-02) [друга](/notes/b#edno-1) [сайт](https://example.com)';
      await open('/notes', withNotes(note('a', 2027, text)));
      for (const name of ['карта', 'друга', 'сайт']) {
        expect(await click(name)).toBe(false);
      }
      expect(address()).toBe('/notes');
    });
  });

  describe('a part in the address', () => {
    it('is reached once, when the garden has arrived', async () => {
      await openEmpty('/notes/a#tri-3');
      expect(moves).toEqual([]);
      await answer(withNotes(note('a', 2027, threeParts)));
      expect(moves).toEqual(['tri-3']);
      await change(withNotes(note('a', 2027, `${threeParts}\n\nОще.`)));
      expect(textOf('.text')).toContain('Още.');
      expect(moves).toEqual(['tri-3']);
    });

    it('that the note does not have leaves the page in place, also later', async () => {
      await open('/notes/a#chetiri-4', withNotes(note('a', 2027, threeParts)));
      expect(moves).toEqual([]);
      await change(withNotes(note('a', 2027, `${threeParts}\n\n## Четири`)));
      expect(page().querySelector('#chetiri-4')).not.toBeNull();
      expect(moves).toEqual([]);
    });
  });

  describe('the part that is read', () => {
    // So high that the upper third of the window ends at 300.
    const WINDOW = 900;
    // Where each title stands on the page.
    let tops: Record<string, number>;
    let pageHeight: number;
    let scrolled: number;

    beforeEach(() => {
      tops = { 'edno-1': 200, 'dve-2': 1000, 'tri-3': 2000 };
      pageHeight = 3000;
      scrolled = 0;
      vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(WINDOW);
      vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => scrolled);
      vi.spyOn(window, 'scrollBy').mockImplementation((by) => {
        scrolled += (by as ScrollToOptions).top ?? 0;
      });
      vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockImplementation(
        () => pageHeight,
      );
      vi.spyOn(HTMLHeadingElement.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: HTMLHeadingElement,
      ) {
        return new DOMRect(0, (tops[this.id] ?? 0) - scrolled, 500, 30);
      });
      Element.prototype.scrollIntoView = function () {
        scrolled = Math.min(tops[this.id] ?? 0, pageHeight - WINDOW);
      };
    });

    afterEach(() => vi.restoreAllMocks());

    async function scrollTo(top: number): Promise<void> {
      scrolled = top;
      window.dispatchEvent(new Event('scroll'));
      await harness.fixture.whenStable();
    }
    const read = (): string[] =>
      [...page().querySelectorAll('[aria-current="true"]')].map(
        (link) => link.textContent?.trim() ?? '',
      );

    it('is the last one whose title has passed the upper third of the window', async () => {
      await open('/notes', withNotes(note('a', 2027, threeParts)));
      await scrollTo(699.9);
      expect(read()).toEqual(['Едно']);
      await scrollTo(700);
      expect(read()).toEqual(['Две']);
      await scrollTo(1700);
      expect(read()).toEqual(['Три']);
      await scrollTo(1699.9);
      expect(read()).toEqual(['Две']);
      expect(address()).toBe('/notes');
    });

    it('is the first one above all titles', async () => {
      tops['edno-1'] = 600;
      await open('/notes', withNotes(note('a', 2027, `Увод.\n\n${threeParts}`)));
      expect(read()).toEqual(['Едно']);
    });

    it('is the last one at the end of the page, also when its title stands lower', async () => {
      tops['tri-3'] = 2900;
      await open('/notes', withNotes(note('a', 2027, threeParts)));
      await scrollTo(2098);
      expect(read()).toEqual(['Две']);
      // A page of a broken height ends a part of a pixel earlier.
      await scrollTo(2099.4);
      expect(read()).toEqual(['Три']);
    });

    it('is not the last one only because the whole note is in view', async () => {
      tops = { 'edno-1': 100, 'dve-2': 400, 'tri-3': 600 };
      pageHeight = WINDOW;
      await open('/notes', withNotes(note('a', 2027, threeParts)));
      expect(read()).toEqual(['Едно']);
    });

    // The browser tells of a move only after it.
    const settle = (): Promise<void> => scrollTo(scrolled);

    it('is the pressed one when its title comes to the top', async () => {
      await open('/notes', withNotes(note('a', 2027, threeParts)));
      await click('Две');
      expect(read()).toEqual(['Две']);
      await settle();
      expect(read()).toEqual(['Две']);
    });

    it.each([
      [1301, 'Две'],
      [1300, 'Три'],
    ])('after a press follows from where the next title stands, at %d', async (top, title) => {
      tops['tri-3'] = top;
      await open('/notes', withNotes(note('a', 2027, threeParts)));
      await click('Две');
      expect(read()).toEqual([title]);
      await settle();
      expect(read()).toEqual([title]);
    });

    it('is the last one after a press that ends at the end of the page', async () => {
      tops['dve-2'] = 2500;
      tops['tri-3'] = 2800;
      await open('/notes', withNotes(note('a', 2027, threeParts)));
      await click('Две');
      expect(read()).toEqual(['Три']);
      await settle();
      expect(read()).toEqual(['Три']);
    });

    it('is the one in the address when the note opens there', async () => {
      await open('/notes/a#dve-2', withNotes(note('a', 2027, threeParts)));
      expect(read()).toEqual(['Две']);
    });

    it('is the last one when the address opens at the end of the page', async () => {
      tops['dve-2'] = 2500;
      tops['tri-3'] = 2800;
      await open('/notes/a#dve-2', withNotes(note('a', 2027, threeParts)));
      expect(read()).toEqual(['Три']);
    });

    it('stays the same when a part comes before it', async () => {
      await open('/notes', withNotes(note('a', 2027, threeParts)));
      await scrollTo(800);
      expect(read()).toEqual(['Две']);
      const before = tops;
      tops = { ...before, 'nula-1': 200, 'edno-2': 1000, 'dve-3': 1800, 'tri-4': 2800 };
      pageHeight = 3800;
      await change(withNotes(note('a', 2027, `## Нула\n\n${threeParts}`)));
      expect(read()).toEqual(['Две']);
    });

    it('is found anew when the window gets another height', async () => {
      await open('/notes', withNotes(note('a', 2027, threeParts)));
      await scrollTo(600);
      expect(read()).toEqual(['Едно']);
      vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(1200);
      window.dispatchEvent(new Event('resize'));
      await harness.fixture.whenStable();
      expect(read()).toEqual(['Две']);
    });

    it('is the first one of another note, which opens at its beginning', async () => {
      vi.spyOn(window, 'scrollTo').mockImplementation((to) => {
        scrolled = (to as ScrollToOptions).top ?? 0;
      });
      const [one, other] = [note('a', 2027, threeParts), note('b', 2026, threeParts)];
      await open('/notes/a', withNotes(one, other));
      await click('Две');
      await click('Записка b');
      expect(scrolled).toBe(0);
      expect(read()).toEqual(['Едно']);
    });

    it('is where the browser puts the reader in a note that comes back', async () => {
      const moveTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
      const [one, other] = [note('a', 2027, threeParts), note('b', 2026, threeParts)];
      await open('/notes/a', withNotes(one, other));
      // The test harness opens an address without listening to Back.
      TestBed.inject(Router).setUpLocationChangeListener();
      await click('Записка b');
      scrolled = 1000;
      TestBed.inject(Location).back();
      await new Promise((resolve) => setTimeout(resolve));
      await harness.fixture.whenStable();
      expect(textOf('h1')).toBe('Записка a');
      expect(moveTo).not.toHaveBeenCalled();
      expect(read()).toEqual(['Две']);
    });

    it('is not marked in a note with two parts', async () => {
      await open('/notes', withNotes(note('a', 2027, '## Едно\n\n## Две')));
      await scrollTo(1000);
      expect(read()).toEqual([]);
    });
  });

  describe('the way back to the parts', () => {
    // The window of jsdom is always 1024 px wide. There the styles hide the list that the way leads
    // to, and nothing hidden takes the focus.
    const narrow = document.createElement('style');
    narrow.textContent = 'article .parts { display: block !important; }';

    beforeEach(() => document.head.append(narrow));

    afterEach(() => narrow.remove());

    const ways = (): HTMLAnchorElement[] =>
      [...page().querySelectorAll('a')].filter((one) => one.textContent?.trim() === 'Към частите');

    it('stands after every part', async () => {
      await open('/notes', withNotes(note('a', 2027, `Увод.\n\n${threeParts}`)));
      const order = [...page().querySelectorAll('.text h2, .text a')].map((one) =>
        one.textContent?.trim(),
      );
      expect(order).toEqual([
        'Едно',
        'края',
        'Към частите',
        'Две',
        'Към частите',
        'Три',
        'Към частите',
      ]);
    });

    it('leads to the list with the focus on it, and the address stays', async () => {
      await open('/notes/a?bed=crate-1#dve-2', withNotes(note('a', 2027, threeParts)));
      expect(await click('Към частите')).toBe(true);
      expect(document.activeElement?.getAttribute('aria-label')).toBe('Части на записката');
      expect(document.activeElement?.closest('article')).not.toBeNull();
      expect(moves.at(-1)).toBe(document.activeElement?.id);
      expect(address()).toBe('/notes/a?bed=crate-1#dve-2');
    });

    it('opens in another tab as every link does', async () => {
      await open('/notes', withNotes(note('a', 2027, threeParts)));
      expect(await click('Към частите', { ctrlKey: true })).toBe(false);
      expect(moves).toEqual([]);
      expect(linkOf('Към частите').getAttribute('href')).toBe('/notes#parts');
    });

    it('leads to the list also in the tab that opens, once the garden has arrived', async () => {
      await openEmpty('/notes/a#parts');
      await answer(withNotes(note('a', 2027, threeParts)));
      const list = page().querySelector('article .parts');
      expect(document.activeElement).toBe(list);
      expect(moves).toEqual(['parts']);

      linkOf('края').focus();
      await change(withNotes(note('a', 2027, `${threeParts}\n\nОще.`)));
      expect(document.activeElement).toBe(linkOf('края'));
      expect(moves).toEqual(['parts']);
    });

    it('leads to the list in the column where that is the one in view', async () => {
      narrow.remove();
      await open('/notes/a#parts', withNotes(note('a', 2027, threeParts)));
      expect(document.activeElement).toBe(page().querySelector('.titles .parts'));
      expect(moves).toEqual([]);
    });

    it('leaves the reader in place in a note with two parts', async () => {
      await open('/notes/a#parts', withNotes(note('a', 2027, '## Едно\n\n## Две')));
      expect(document.activeElement).toBe(document.body);
      expect(moves).toEqual([]);
    });

    it('is not there in a note with two parts', async () => {
      await open('/notes', withNotes(note('a', 2027, '## Едно\n\n## Две')));
      expect(ways()).toEqual([]);
    });
  });

  it('shows HTML of a note as text and keeps the frame of a table', async () => {
    const text =
      '<script>alert(1)</script>\n\n<img src="x" onerror="alert(1)">\n\n[тук](javascript:alert(1))\n\n| а |\n| --- |\n| 1 |';
    await open('/notes', withNotes(note('a', 2027, text)));
    const body = page().querySelector('.text') as HTMLElement;
    expect(body.querySelector('script, img, a')).toBeNull();
    expect(body.textContent).toContain('<script>alert(1)</script>');
    expect(body.textContent).toContain('<img src="x" onerror="alert(1)">');
    expect(body.textContent).toContain('тук');
    const frame = body.querySelector('.table');
    expect(['role', 'aria-label', 'tabindex'].map((name) => frame?.getAttribute(name))).toEqual([
      'region',
      'Таблица',
      '0',
    ]);
  });

  describe('the way to the map', () => {
    const ways = (): (string | null)[] =>
      ['Карта', 'Записки'].map((name) => linkOf(name).getAttribute('href'));

    it('has the day and the bed, but not the part', async () => {
      await open('/notes/a?day=2027-04-02&bed=crate-1#edno-1', withNotes(note('a', 2027)));
      expect(ways()).toEqual(['/?day=2027-04-02&bed=crate-1', '/notes?day=2027-04-02&bed=crate-1']);
      expect(linkOf('Записки').getAttribute('aria-current')).toBe('page');
      expect(linkOf('Карта').getAttribute('aria-current')).toBeNull();
    });

    it('has neither when the notes were opened by themselves', async () => {
      await open('/notes', withNotes(note('a', 2027)));
      expect(ways()).toEqual(['/', '/notes']);
      expect(linkOf('Записка a').getAttribute('href')).toBe('/notes/a');
    });
  });
});
