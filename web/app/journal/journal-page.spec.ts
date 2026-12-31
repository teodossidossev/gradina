import { Location } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  type TestRequest,
} from '@angular/common/http/testing';
import { provideLocationMocks, type SpyLocation } from '@angular/common/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { gardenSchema, type Garden, type JournalEntry } from '../../../shared/garden.ts';
import sample from '../../../samples/garden.json';
import { routes } from '../app.routes';
import { EVENT_SOURCE } from '../garden/garden-data';
import { NBSP, TODAY } from '../garden/words';
import { SHRINK_PHOTO, type ShrunkPhoto } from './shrink-photo';

const garden = sample as Garden;

// What stands for a photo of this name once it is made anew.
const srcOf = (name: string): string => `data:image/jpeg;base64,${btoa(name)}`;
const shrunk = (name: string): ShrunkPhoto => ({
  jpeg: new Blob([name], { type: 'image/jpeg' }),
  src: srcOf(name),
});

// The name of a photo on the server, of one character over and over.
const kept = (character: string): string => `${character.repeat(64)}.jpg`;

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
  let today: string;
  let shrink: (file: Blob) => Promise<ShrunkPhoto>;

  beforeEach(() => {
    today = '2027-06-28';
    shrink = async (file) => {
      const { name } = file as File;
      if (name.startsWith('broken')) {
        throw new Error('This is no picture.');
      }
      return shrunk(name);
    };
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
        { provide: TODAY, useValue: () => today },
        { provide: SHRINK_PHOTO, useValue: (file: Blob) => shrink(file) },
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

  async function answer(body: Garden, owner = false): Promise<void> {
    http
      .expectOne('/api/garden')
      .flush({ garden: body, version: 1, visitor: { name: 'Някой', owner } });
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

    it('show their photos under their words, each as a link to itself in the same window', async () => {
      const photos = [kept('a'), kept('b')];
      const treatment = 'Отстрани листата.';
      await open('/journal', withJournal({ day: '2027-06-28', photos, treatment }, {}));
      const [without, entry] = entries();
      const links = [...entry!.querySelectorAll('.photos a')];
      expect(
        links.map((link) => {
          const picture = link.querySelector('img')!;
          return [
            link.getAttribute('href'),
            link.getAttribute('target'),
            picture.getAttribute('src'),
            picture.alt.replaceAll(NBSP, ' '),
          ];
        }),
      ).toEqual([
        [`/api/photos/${kept('a')}`, null, `/api/photos/${kept('a')}`, 'Снимка 1 от 28 юни'],
        [`/api/photos/${kept('b')}`, null, `/api/photos/${kept('b')}`, 'Снимка 2 от 28 юни'],
      ]);
      expect([...entry!.children].map(({ className }) => className).slice(1, 3)).toEqual([
        'words',
        'photos',
      ]);
      expect(without!.querySelector('.photos')).toBeNull();
      // A guest sees them and can change nothing.
      expect(page.querySelectorAll('button, input')).toHaveLength(0);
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

  describe('for an owner', () => {
    const [blight, picking] = garden.journal as [JournalEntry, JournalEntry];
    const BLIGHT = '/api/journal/tomato-blight';
    const PICKING = '/api/journal/pepper-picking';
    // The sample with the blight changed.
    const having = (fields: Partial<JournalEntry>): Garden => ({
      ...garden,
      journal: [{ ...blight, ...fields }, picking],
    });

    const openAsOwner = async (url = '/journal', body = garden): Promise<void> => {
      await openEmpty(url);
      await answer(body, true);
    };
    // The garden comes again, as after every change.
    const readAgain = async (body: Garden): Promise<void> => {
      line.dispatchEvent(new Event('change'));
      // Every answer is an object of its own.
      await answer({ ...body }, true);
    };
    const failReading = async (): Promise<void> => {
      http.expectOne('/api/garden').error(new ProgressEvent('error'));
      await settle();
    };
    const loseReading = async (): Promise<void> => {
      line.dispatchEvent(new Event('change'));
      await failReading();
    };

    const newForm = (): HTMLFormElement => page.querySelector('form.new')!;
    const entryAt = (index: number): HTMLElement => entries()[index] as HTMLElement;
    const wordsIn = (within: Element): string[] => textsOf('[role="alert"]', within);
    const NOT_SAVED = 'Не се записа. Опитай пак.';

    type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
    const fieldOf = (name: string, within: Element = newForm()): Field => {
      const label = [...within.querySelectorAll('label')].find((one) => plain(one) === name)!;
      return document.getElementById(label.htmlFor) as Field;
    };
    const WORDS = 'Какво видя, направи или набра?';
    const write = async (name: string, value: string, within?: Element): Promise<void> => {
      const field = fieldOf(name, within);
      field.value = value;
      field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input'));
      await settle();
    };
    // By its words, as they are seen.
    const choose = (name: string, option: string, within: Element = newForm()): Promise<void> => {
      const { options } = fieldOf(name, within) as HTMLSelectElement;
      return write(name, [...options].find((one) => plain(one) === option)!.value, within);
    };
    const chosen = (name: string, within?: Element): string =>
      plain((fieldOf(name, within) as HTMLSelectElement).selectedOptions[0]!);
    const standsIn = (within: Element = newForm()): string[] => [
      fieldOf(WORDS, within).value,
      fieldOf('Ден', within).value,
      chosen('Леха', within),
      chosen('Зеленчук', within),
      fieldOf('Килограми', within).value,
    ];
    const EMPTY = ['', '2027-06-28', 'Без леха', 'Без зеленчук', ''];

    const buttonIn = (within: Element, words: string): HTMLButtonElement =>
      [...within.querySelectorAll('button')].find((one) => plain(one) === words)!;
    const press = async (within: Element, words: string): Promise<void> => {
      const button = buttonIn(within, words);
      button.focus();
      button.click();
      await settle();
    };

    // Also those in a group of fields that is disabled as a whole.
    const areAllDisabled = (): boolean =>
      [...page.querySelectorAll('button')].every((one) => one.matches(':disabled'));

    const NOT_OPENED = 'Тази снимка не се отваря. Избери друга.';
    const picturesIn = (within: Element): HTMLImageElement[] => [
      ...within.querySelectorAll<HTMLImageElement>('.photos img'),
    ];
    const photosIn = (within: Element = newForm()): (string | null)[] =>
      picturesIn(within).map((one) => one.getAttribute('src'));
    const photoWords = (within: Element = newForm()): string[] =>
      picturesIn(within).map(({ alt }) => alt.replaceAll(NBSP, ' '));
    const removals = (within: Element = newForm()): HTMLButtonElement[] => [
      ...within.querySelectorAll<HTMLButtonElement>('.photos button'),
    ];
    const pressRemoval = async (index: number, within?: Element): Promise<void> => {
      const button = removals(within)[index]!;
      button.focus();
      button.click();
      await settle();
    };
    // As the browser tells once somebody has chosen in its window.
    const choosePhotos = async (
      names: string[],
      within: Element = newForm(),
      words = 'Избери снимка',
    ): Promise<void> => {
      const isCamera = words === 'Снимай';
      const input = [...within.querySelectorAll<HTMLInputElement>('[type="file"]')].find(
        (one) => one.hasAttribute('capture') === isCamera,
      )!;
      buttonIn(within, words).focus();
      const files = names.map((name) => new File([name], name));
      Object.defineProperty(input, 'files', { configurable: true, value: files });
      input.dispatchEvent(new Event('change'));
      await settle();
    };

    const expectWrite = (method: string, url: string, body: unknown = null): TestRequest => {
      const write = http.expectOne({ method, url });
      expect(write.request.body).toEqual(body);
      return write;
    };
    const keep = async (write: TestRequest, change: object | null): Promise<void> => {
      write.flush(change, change === null ? { status: 204, statusText: 'No Content' } : {});
      await settle();
    };
    // The write is kept, and the garden is read after it.
    const finish = async (
      write: TestRequest,
      change: object | null,
      body: Garden,
    ): Promise<void> => {
      await keep(write, change);
      await answer({ ...body }, true);
    };
    const refuse = async (write: TestRequest, status: number, body: object): Promise<void> => {
      write.flush(body, { status, statusText: 'No' });
      await settle();
    };

    // A new entry of words alone, and what the garden has of it.
    const plainEntry = (text: string) => ({
      day: '2027-06-28',
      text,
      bed: null,
      crop: null,
      variety: null,
      kg: null,
    });
    const ADDED = { number: 2, id: 'entry-new' };
    const withAdded = (fields: Partial<JournalEntry>, body = garden): Garden => ({
      ...body,
      journal: [
        ...body.journal,
        { id: 'entry-new', ...plainEntry('Полях'), treatment: '', ...fields },
      ],
    });

    describe('the form', () => {
      it('is of today and without a bed, whatever day stands in the address', async () => {
        await openAsOwner('/journal?day=2026-05-02&bed=crate-9');
        expect(standsIn()).toEqual(EMPTY);
        expect(textsOf('label', newForm())).toEqual([
          WORDS,
          'Ден',
          'Леха',
          'Зеленчук',
          'Килограми',
        ]);
      });

      it('has the bed of the address and still the day of today', async () => {
        await openAsOwner('/journal?day=2026-05-02&bed=crate-1');
        expect(chosen('Леха')).toBe('Каса 1');
        expect(fieldOf('Ден').value).toBe('2027-06-28');
      });

      it('that is empty goes on to the next day, and what is written keeps its own', async () => {
        await openAsOwner();
        today = '2027-06-29';
        await readAgain(garden);
        expect(fieldOf('Ден').value).toBe('2027-06-29');
        await write(WORDS, 'Полях');
        today = '2027-06-30';
        await readAgain(garden);
        expect(fieldOf('Ден').value).toBe('2027-06-29');
      });

      it('has every crop with its varieties below it', async () => {
        await openAsOwner();
        const options = textsOf('option', fieldOf('Зеленчук'));
        expect(options.slice(0, 6)).toEqual([
          'Без зеленчук',
          'Домат',
          'Домат Ранна зора',
          'Домат Есенна жарава',
          'Пипер',
          'Пипер Сладък рог',
        ]);
        expect(options).toHaveLength(1 + garden.crops.length + garden.varieties.length);
      });

      it('takes as many characters as an entry may have', async () => {
        await openAsOwner();
        const { maxLength } = fieldOf(WORDS) as HTMLTextAreaElement;
        const { text } = gardenSchema.shape.journal.unwrap().element.shape;
        expect(text.safeParse('щ'.repeat(maxLength)).success).toBe(true);
        expect(text.safeParse('щ'.repeat(maxLength + 1)).success).toBe(false);
      });

      it.each([
        ['words', '', '2027-06-28'],
        ['words but spaces', ' \n', '2027-06-28'],
        ['a day', 'Полях', ''],
      ])('cannot be saved without %s', async (_, text, day) => {
        await openAsOwner();
        await write(WORDS, 'Полях');
        expect(buttonIn(newForm(), 'Запиши').disabled).toBe(false);
        await write(WORDS, text);
        await write('Ден', day);
        expect(buttonIn(newForm(), 'Запиши').disabled).toBe(true);
      });

      it('keeps what stands in it when the garden is read again', async () => {
        await openAsOwner('/journal?bed=crate-1');
        await write(WORDS, 'Полях');
        await write('Ден', '2027-06-20');
        await choose('Леха', 'Каса 2');
        await choose('Зеленчук', 'Домат Ранна зора');
        await write('Килограми', '2.5');
        await readAgain(withJournal({}));
        expect(standsIn()).toEqual(['Полях', '2027-06-20', 'Каса 2', 'Домат Ранна зора', '2.5']);
      });

      it('shows and sends none for a bed and a variety that the garden has no more', async () => {
        await openAsOwner();
        await write(WORDS, 'Полях');
        await choose('Леха', 'Каса 2');
        await choose('Зеленчук', 'Лук Златна глава');
        const less = {
          ...garden,
          beds: garden.beds.filter(({ id }) => id !== 'crate-2'),
          varieties: garden.varieties.filter(({ id }) => id !== 'onion-gold'),
        };
        await readAgain(less);
        expect(standsIn()).toEqual(['Полях', ...EMPTY.slice(1)]);
        await press(newForm(), 'Запиши');
        await finish(expectWrite('POST', '/api/journal', plainEntry('Полях')), ADDED, less);
      });
    });

    describe('the photos of a form', () => {
      it('are seen before „Запиши“, and each can be taken away', async () => {
        await openAsOwner();
        await choosePhotos(['leaf', 'root']);
        await choosePhotos(['fruit'], newForm(), 'Снимай');
        expect(photosIn()).toEqual([srcOf('leaf'), srcOf('root'), srcOf('fruit')]);
        expect(photoWords()).toEqual(['Снимка 1', 'Снимка 2', 'Снимка 3']);
        expect(removals().map((one) => [plain(one), one.getAttribute('aria-label')])).toEqual([
          ['Махни', 'Махни снимка 1'],
          ['Махни', 'Махни снимка 2'],
          ['Махни', 'Махни снимка 3'],
        ]);

        await pressRemoval(1);
        expect(photosIn()).toEqual([srcOf('leaf'), srcOf('fruit')]);
        expect(document.activeElement).toBe(removals()[1]);
        await pressRemoval(1);
        expect(document.activeElement).toBe(removals()[0]);
        await pressRemoval(0);
        expect(photosIn()).toEqual([]);
        expect(document.activeElement).toBe(buttonIn(newForm(), 'Избери снимка'));
      });

      it('come from the pictures of the device, or one from its camera', async () => {
        await openAsOwner();
        const opened: HTMLInputElement[] = [];
        for (const input of newForm().querySelectorAll<HTMLInputElement>('[type="file"]')) {
          input.addEventListener('click', () => opened.push(input));
        }
        await press(newForm(), 'Избери снимка');
        await press(newForm(), 'Снимай');
        expect(
          opened.map((input) => [input.accept, input.multiple, input.getAttribute('capture')]),
        ).toEqual([
          ['image/*', true, null],
          ['image/*', false, 'environment'],
        ]);
      });

      it('are up to 6: with 5 one more can be chosen, and with 6 none', async () => {
        await openAsOwner();
        const areDisabled = (): boolean[] =>
          ['Избери снимка', 'Снимай'].map((words) => buttonIn(newForm(), words).disabled);
        await choosePhotos(['1', '2', '3', '4', '5']);
        expect(areDisabled()).toEqual([false, false]);
        await choosePhotos(['6']);
        expect(photosIn()).toHaveLength(6);
        expect(areDisabled()).toEqual([true, true]);
        expect(document.activeElement).toBe(removals()[5]);
        await pressRemoval(5);
        expect(areDisabled()).toEqual([false, false]);
      });

      it('are the first of those that are chosen when there is no place for all', async () => {
        await openAsOwner();
        await choosePhotos(['1', '2', '3', '4']);
        await choosePhotos(['5', '6', '7', '8']);
        expect(photosIn()).toEqual(['1', '2', '3', '4', '5', '6'].map(srcOf));
      });

      it('leave no place for another in the correction of an entry with 6', async () => {
        const photos = ['1', '2', '3', '4', '5', '6'].map(kept);
        await openAsOwner('/journal', having({ photos }));
        await press(entryAt(1), 'Поправи');
        expect(buttonIn(entryAt(1), 'Избери снимка').disabled).toBe(true);
        expect(buttonIn(entryAt(1), 'Снимай').disabled).toBe(true);
        await pressRemoval(0, entryAt(1));
        expect(buttonIn(entryAt(1), 'Избери снимка').disabled).toBe(false);
        expect(buttonIn(entryAt(1), 'Снимай').disabled).toBe(false);
      });

      it('do not have a file that does not open, and the form says so until the next choice', async () => {
        await openAsOwner();
        await choosePhotos(['broken']);
        expect(photosIn()).toEqual([]);
        expect(wordsIn(newForm())).toEqual([NOT_OPENED]);
        await choosePhotos(['leaf']);
        expect(photosIn()).toEqual([srcOf('leaf')]);
        expect(wordsIn(newForm())).toEqual([]);
      });

      it('have those that open when one between them does not', async () => {
        await openAsOwner();
        await choosePhotos(['leaf', 'broken', 'root']);
        expect(photosIn()).toEqual([srcOf('leaf'), srcOf('root')]);
        expect(wordsIn(newForm())).toEqual([NOT_OPENED]);
      });

      it('stay as they are when nothing is chosen after all', async () => {
        await openAsOwner();
        await choosePhotos(['leaf', 'broken']);
        await choosePhotos([]);
        expect(photosIn()).toEqual([srcOf('leaf')]);
        expect(wordsIn(newForm())).toEqual([NOT_OPENED]);
      });

      it('cannot be left behind: the form is not saved while one is still opening', async () => {
        await openAsOwner();
        await write(WORDS, 'Полях');
        let open: () => void = () => undefined;
        shrink = () => new Promise((resolve) => (open = () => resolve(shrunk('leaf'))));
        await choosePhotos(['leaf']);
        const areDisabled = (): boolean[] =>
          ['Избери снимка', 'Снимай', 'Запиши'].map((words) => buttonIn(newForm(), words).disabled);
        expect(areDisabled()).toEqual([true, true, true]);
        open();
        await settle();
        expect(photosIn()).toEqual([srcOf('leaf')]);
        expect(areDisabled()).toEqual([false, false, false]);
        expect(document.activeElement).toBe(buttonIn(newForm(), 'Избери снимка'));
      });

      it('keep the day on which the first was chosen, as words do', async () => {
        await openAsOwner();
        await choosePhotos(['leaf']);
        today = '2027-06-29';
        await readAgain(garden);
        expect(fieldOf('Ден').value).toBe('2027-06-28');
        expect(photosIn()).toEqual([srcOf('leaf')]);
      });

      it('begin with those of the entry in a correction', async () => {
        await openAsOwner('/journal', having({ photos: [kept('a'), kept('b')] }));
        await press(entryAt(1), 'Поправи');
        await choosePhotos(['leaf'], entryAt(1));
        expect(photosIn(entryAt(1))).toEqual([
          `/api/photos/${kept('a')}`,
          `/api/photos/${kept('b')}`,
          srcOf('leaf'),
        ]);
        expect(photosIn()).toEqual([]);
      });
    });

    describe('a form with a photo and without words', () => {
      const NO_WORDS = 'Напиши и няколко думи.';
      const told = (within: Element): string[] =>
        textsOf('.actions [aria-live]', within).filter((words) => words !== '');

      it('says that it wants words, and with the first one no more', async () => {
        await openAsOwner();
        expect(told(newForm())).toEqual([]);
        await choosePhotos(['leaf']);
        expect(told(newForm())).toEqual([NO_WORDS]);
        await write(WORDS, ' \n');
        expect(told(newForm())).toEqual([NO_WORDS]);
        await write(WORDS, 'П');
        expect(told(newForm())).toEqual([]);
        expect(buttonIn(newForm(), 'Запиши').disabled).toBe(false);
      });

      it('says so no more when the photo is taken away', async () => {
        await openAsOwner();
        await choosePhotos(['leaf']);
        await pressRemoval(0);
        expect(told(newForm())).toEqual([]);
      });

      it('says so also in a correction whose words are deleted', async () => {
        await openAsOwner('/journal', having({ photos: [kept('a')] }));
        await press(entryAt(1), 'Поправи');
        expect(told(entryAt(1))).toEqual([]);
        await write(WORDS, '', entryAt(1));
        expect(told(entryAt(1))).toEqual([NO_WORDS]);
        expect(told(newForm())).toEqual([]);
      });
    });

    describe('„Попитай помощника“', () => {
      const waysToChat = (): HTMLAnchorElement[] => [
        ...page.querySelectorAll<HTMLAnchorElement>('.entry a[href^="/chat"]'),
      ];

      it('stands at an entry with a photo and leads to the chat about it', async () => {
        const blightWithPhoto = having({ day: '2027-06-28', photos: [kept('a')] });
        await openAsOwner('/journal?day=2026-05-02&bed=crate-1&year=2027', blightWithPhoto);
        expect(entries().map((entry) => textsOf('.actions a', entry))).toEqual([
          [],
          ['Попитай помощника'],
        ]);
        const [way] = waysToChat();
        expect(way!.getAttribute('aria-label')!.replaceAll(NBSP, ' ')).toBe(
          'Попитай помощника за записа от 28 юни',
        );
        expect(way!.getAttribute('href')).toBe(
          '/chat?day=2026-05-02&bed=crate-1&entry=tomato-blight',
        );
      });

      it('goes with the entry when that is removed', async () => {
        const body = having({ photos: [kept('a')] });
        await openAsOwner('/journal', body);
        await press(entryAt(1), 'Махни');
        await finish(expectWrite('DELETE', BLIGHT), { number: 2 }, { ...body, journal: [picking] });
        expect(plain(entryAt(1))).toContain('Записът от 15 юни е махнат.');
        expect(waysToChat()).toEqual([]);
      });
    });

    describe('a new entry', () => {
      it('has everything that was written, and no button can be pressed until the garden is read', async () => {
        await openAsOwner('/journal?bed=crate-1');
        await write(WORDS, 'Набрах първите.');
        await write('Ден', '2027-06-27');
        await choose('Зеленчук', 'Домат Ранна зора');
        await write('Килограми', '2,5');
        await press(newForm(), 'Запиши');
        const sent = {
          day: '2027-06-27',
          text: 'Набрах първите.',
          bed: 'crate-1',
          crop: 'tomato',
          variety: 'tomato-dawn',
          kg: 2.5,
        };
        const adding = expectWrite('POST', '/api/journal', sent);
        expect(areAllDisabled()).toBe(true);
        await keep(adding, ADDED);
        expect(areAllDisabled()).toBe(true);
        expect(fieldOf(WORDS).value).toBe('Набрах първите.');

        await answer(withAdded(sent), true);
        expect(textsOf('.words')).toEqual([picking.text, 'Набрах първите.', blight.text]);
        expect(about()[1]).toBe('Домат Ранна зора · Каса 1 · 2,5 кг');
        expect(
          [...entryAt(1).querySelectorAll('button')].map((one) => [
            one.disabled,
            one.getAttribute('aria-label')?.replaceAll(NBSP, ' '),
          ]),
        ).toEqual([
          [false, 'Поправи записа от 27 юни'],
          [false, 'Махни записа от 27 юни'],
          [false, 'Върни записа от 27 юни'],
        ]);
        expect(standsIn()).toEqual(['', '2027-06-28', 'Каса 1', 'Без зеленчук', '']);
        expect(document.activeElement).toBe(entryAt(1));
      });

      it('of another year than that of the address is seen at once, with „Върни“', async () => {
        await openAsOwner('/journal?day=2026-05-02&year=2026', twoYears);
        await write(WORDS, 'Полях');
        await press(newForm(), 'Запиши');
        const adding = expectWrite('POST', '/api/journal', plainEntry('Полях'));
        await finish(adding, ADDED, withAdded({}, twoYears));
        expect(location().path()).toBe('/journal?day=2026-05-02&year=2027');
        expect(title()).toEqual(['Дневник 2027']);
        expect(textsOf('.words')).toEqual([picking.text, 'Полях', blight.text]);
        expect(textsOf('button', entryAt(1))).toEqual(['Поправи', 'Махни', 'Върни']);

        location().back();
        await settle();
        expect(title()).toEqual(['Дневник 2026']);
      });

      it('puts the year that is seen already in the address without a step for Back', async () => {
        await openAsOwner();
        await write(WORDS, 'Полях');
        await press(newForm(), 'Запиши');
        const adding = expectWrite('POST', '/api/journal', plainEntry('Полях'));
        await finish(adding, ADDED, withAdded({}));
        expect(location().urlChanges.at(-1)).toBe('replace: /journal?year=2027');
      });

      it.each(['много', '-1', '0', '0,0049', '10000,01', '1e3', '9'.repeat(400)])(
        'with „%s“ for kilograms is not sent',
        async (kg) => {
          await openAsOwner();
          await write(WORDS, 'Набрах');
          await write('Килограми', kg);
          expect(wordsIn(newForm())).toEqual([]);
          await press(newForm(), 'Запиши');
          expect(wordsIn(newForm())).toEqual(['Напиши число, например 2,5.']);
          expect(fieldOf('Килограми').value).toBe(kg);
          expect(fieldOf('Килограми').getAttribute('aria-invalid')).toBe('true');
          expect(document.activeElement).toBe(fieldOf('Килограми'));
          await write('Килограми', '2');
          expect(wordsIn(newForm())).toEqual([]);
        },
      );

      it.each([
        ['0,01', 0.01],
        ['0,005', 0.01],
        ['10 000', 10_000],
        ['10000,004', 10_000],
        ['2.5', 2.5],
      ])('with „%s“ for kilograms is sent with %d', async (text, kg) => {
        await openAsOwner();
        await write(WORDS, 'Полях');
        await write('Килограми', text);
        await press(newForm(), 'Запиши');
        const adding = expectWrite('POST', '/api/journal', { ...plainEntry('Полях'), kg });
        await finish(adding, ADDED, withAdded({ kg }));
      });

      it.each<[string, (write: TestRequest) => Promise<void>]>([
        [
          'is refused',
          async (write) => {
            await refuse(write, 400, { error: 'bad_request' });
            await answer(garden, true);
          },
        ],
        [
          'does not come to the server',
          async (write) => {
            write.error(new ProgressEvent('error'));
            await settle();
          },
        ],
        [
          'has no answer',
          async () => {
            await vi.advanceTimersByTimeAsync(15_000);
            await settle();
          },
        ],
      ])('that %s keeps its fields, and the next press sends them again', async (_, fail) => {
        await openAsOwner();
        await write(WORDS, 'Набрах');
        await write('Ден', '2027-06-20');
        await write('Килограми', '2,5');
        const sent = { ...plainEntry('Набрах'), day: '2027-06-20', kg: 2.5 };
        await press(newForm(), 'Запиши');
        await fail(expectWrite('POST', '/api/journal', sent));
        expect(wordsIn(newForm())).toEqual([NOT_SAVED]);
        expect(standsIn()).toEqual(['Набрах', '2027-06-20', 'Без леха', 'Без зеленчук', '2,5']);
        expect(document.activeElement).toBe(buttonIn(newForm(), 'Запиши'));

        await press(newForm(), 'Запиши');
        expect(wordsIn(newForm())).toEqual([]);
        await finish(expectWrite('POST', '/api/journal', sent), ADDED, withAdded(sent));
        expect(standsIn()).toEqual(EMPTY);
      });

      describe('when the garden cannot be read after it', () => {
        const status = (): Element => page.querySelector('[role="status"]')!;
        const isLocked = (): boolean => buttonIn(entryAt(0), 'Поправи').disabled;
        const addAndKeep = async (): Promise<void> => {
          await write(WORDS, 'Полях');
          await press(newForm(), 'Запиши');
          await keep(expectWrite('POST', '/api/journal', plainEntry('Полях')), ADDED);
          expect(isLocked()).toBe(true);
        };
        const waitInVain = async (): Promise<void> => {
          await vi.advanceTimersByTimeAsync(14_999);
          await settle();
          expect(isLocked()).toBe(true);
          await vi.advanceTimersByTimeAsync(1);
          await settle();
        };
        // The write is over, the older garden stands with the words above it, and the way out works.
        const expectFailedReading = async (): Promise<void> => {
          expect(isLocked()).toBe(false);
          expect(standsIn()).toEqual(EMPTY);
          expect(wordsIn(newForm())).toEqual([]);
          expect(textsOf('.words')).toEqual([picking.text, blight.text]);
          expect(plain(status())).toBe('Градината не се зареди. Опитай пак');

          await press(status(), 'Опитай пак');
          await answer(withAdded({}), true);
          expect(plain(status())).toBe('');
          expect(textsOf('button', entryAt(1))).toEqual(['Поправи', 'Махни', 'Върни']);
        };

        it('is over with the failure, and is seen with the next reading', async () => {
          await openAsOwner();
          await addAndKeep();
          await failReading();
          await expectFailedReading();
        });

        it('is over with the failure also when the reading before it had failed', async () => {
          await openAsOwner();
          await loseReading();
          await addAndKeep();
          await failReading();
          await expectFailedReading();
        });

        it('is over with the failure of the reading that a change asks for meanwhile', async () => {
          await openAsOwner();
          await loseReading();
          await addAndKeep();
          const first = http.expectOne('/api/garden');
          line.dispatchEvent(new Event('change'));
          expect(first.cancelled).toBe(true);
          expect(isLocked()).toBe(true);
          await failReading();
          await expectFailedReading();
        });

        it('is over also when it was refused and the reading before it had failed', async () => {
          await openAsOwner();
          await loseReading();
          await write(WORDS, 'Полях');
          await press(newForm(), 'Запиши');
          await refuse(expectWrite('POST', '/api/journal', plainEntry('Полях')), 500, {});
          expect(isLocked()).toBe(true);
          await failReading();
          expect(isLocked()).toBe(false);
          expect(wordsIn(newForm())).toEqual([NOT_SAVED]);
          expect(fieldOf(WORDS).value).toBe('Полях');
          expect(plain(status())).toBe('Градината не се зареди. Опитай пак');
        });

        it('is over with a failure when no answer comes in time', async () => {
          await openAsOwner();
          await addAndKeep();
          http.expectOne('/api/garden');
          await waitInVain();
          await expectFailedReading();
        });

        it('is over with a failure when no answer comes and the reading before it had failed', async () => {
          await openAsOwner();
          await loseReading();
          await addAndKeep();
          http.expectOne('/api/garden');
          await waitInVain();
          await expectFailedReading();
        });

        it('is seen when the answer comes late after all', async () => {
          await openAsOwner();
          await addAndKeep();
          const late = http.expectOne('/api/garden');
          await waitInVain();
          expect(plain(status())).toContain('Градината не се зареди.');
          late.flush({
            garden: withAdded({}),
            version: 2,
            visitor: { name: 'Някой', owner: true },
          });
          await settle();
          expect(plain(status())).toBe('');
          expect(textsOf('.words')).toEqual([picking.text, 'Полях', blight.text]);
        });
      });

      it('is seen when the garden can be read again after a failed reading', async () => {
        await openAsOwner();
        await loseReading();
        await write(WORDS, 'Полях');
        await press(newForm(), 'Запиши');
        const adding = expectWrite('POST', '/api/journal', plainEntry('Полях'));
        await finish(adding, ADDED, withAdded({}));
        expect(textsOf('[role="status"]')).toEqual(['']);
        expect(textsOf('.words')).toEqual([picking.text, 'Полях', blight.text]);
        expect(document.activeElement).toBe(entryAt(1));
      });

      it('is sent once also after two quick presses', async () => {
        await openAsOwner();
        await write(WORDS, 'Полях');
        const button = buttonIn(newForm(), 'Запиши');
        button.click();
        button.click();
        await settle();
        const adding = expectWrite('POST', '/api/journal', plainEntry('Полях'));
        await finish(adding, ADDED, withAdded({}));
      });

      it('does not call back a reader who has left the page', async () => {
        await openAsOwner();
        await write(WORDS, 'Полях');
        await press(newForm(), 'Запиши');
        const adding = expectWrite('POST', '/api/journal', plainEntry('Полях'));
        await harness.navigateByUrl('/notes');
        await finish(adding, ADDED, withAdded({}));
        expect(location().path()).toBe('/notes');
      });
    });

    describe('a correction', () => {
      it('opens in the place of the entry with all that it has', async () => {
        await openAsOwner('/journal', having({ kg: 1.234 }));
        await press(entryAt(1), 'Поправи');
        expect(textsOf('.words')).toEqual([picking.text]);
        expect(standsIn(entryAt(1))).toEqual([
          blight.text,
          '2027-06-15',
          'Оранжерия запад',
          'Домат Ранна зора',
          '1,23',
        ]);
        expect(fieldOf('Лечение', entryAt(1)).value).toBe(blight.treatment);
        expect((fieldOf('Лечение', entryAt(1)) as HTMLTextAreaElement).maxLength).toBe(2000);
        expect(textsOf('button', entryAt(1))).toEqual([
          'Избери снимка',
          'Снимай',
          'Запиши',
          'Откажи',
        ]);
        expect(document.activeElement).toBe(fieldOf(WORDS, entryAt(1)));

        await press(entryAt(1), 'Откажи');
        expect(textsOf('.words')).toEqual([picking.text, blight.text]);
        expect(document.activeElement).toBe(buttonIn(entryAt(1), 'Поправи'));
      });

      it('of the words alone sends only them, also when a treatment is written meanwhile', async () => {
        await openAsOwner();
        await press(entryAt(1), 'Поправи');
        await write(WORDS, 'Видях мана.', entryAt(1));
        await readAgain(having({ treatment: 'Пръскай.' }));
        expect(fieldOf(WORDS, entryAt(1)).value).toBe('Видях мана.');
        await press(entryAt(1), 'Запиши');
        await finish(
          expectWrite('PATCH', BLIGHT, { text: 'Видях мана.' }),
          { number: 3 },
          having({ text: 'Видях мана.', treatment: 'Пръскай.' }),
        );
        expect(textsOf('.words')).toEqual([picking.text, 'Видях мана.']);
        expect(textsOf('.text p', entryAt(1))).toEqual(['Пръскай.']);
        expect(textsOf('button', entryAt(1))).toEqual(['Поправи', 'Махни', 'Върни']);
        expect(document.activeElement).toBe(entryAt(1));
      });

      it.each<[string, () => Promise<void>, Partial<JournalEntry>]>([
        ['day', () => write('Ден', '2027-06-14', entryAt(1)), { day: '2027-06-14' }],
        ['bed', () => choose('Леха', 'Без леха', entryAt(1)), { bed: null }],
        [
          'variety',
          () => choose('Зеленчук', 'Домат Есенна жарава', entryAt(1)),
          { variety: 'tomato-ember' },
        ],
        [
          'plant',
          () => choose('Зеленчук', 'Без зеленчук', entryAt(1)),
          { crop: null, variety: null },
        ],
        ['kilograms', () => write('Килограми', '1,24', entryAt(1)), { kg: 1.24 }],
        ['kilograms to none', () => write('Килограми', '', entryAt(1)), { kg: null }],
        ['treatment', () => write('Лечение', '', entryAt(1)), { treatment: '' }],
      ])('of the %s alone sends only this', async (_, change, sent) => {
        await openAsOwner('/journal', having({ kg: 1.234 }));
        await press(entryAt(1), 'Поправи');
        await change();
        await press(entryAt(1), 'Запиши');
        await finish(expectWrite('PATCH', BLIGHT, sent), { number: 2 }, having(sent));
      });

      it('closes and sends nothing when nothing differs, also with more decimals than it shows', async () => {
        await openAsOwner('/journal', having({ kg: 1.234 }));
        await press(entryAt(1), 'Поправи');
        await write('Килограми', '1,2', entryAt(1));
        await write('Килограми', '1,23', entryAt(1));
        await press(entryAt(1), 'Запиши');
        expect(textsOf('.words')).toEqual([picking.text, blight.text]);
        expect(document.activeElement).toBe(buttonIn(entryAt(1), 'Поправи'));
      });

      it('closes when the server has the same already, and gives nothing to take back', async () => {
        await openAsOwner();
        await press(entryAt(1), 'Поправи');
        await write(WORDS, 'Друго', entryAt(1));
        await press(entryAt(1), 'Запиши');
        const patch = expectWrite('PATCH', BLIGHT, { text: 'Друго' });
        await finish(patch, null, having({ text: 'Друго' }));
        expect(textsOf('.words')).toEqual([picking.text, 'Друго']);
        expect(textsOf('button', entryAt(1))).toEqual(['Поправи', 'Махни']);
      });

      it.each<[string, () => Promise<void>, Partial<JournalEntry>]>([
        ['it', () => write('Ден', '2026-06-15', entryAt(1)), { day: '2026-06-15' }],
        ['somebody else', () => write(WORDS, 'Друго', entryAt(1)), { text: 'Друго' }],
      ])('shows the other year to which %s has moved the entry', async (_, change, sent) => {
        await openAsOwner();
        await press(entryAt(1), 'Поправи');
        await change();
        await press(entryAt(1), 'Запиши');
        const body = having({ ...sent, day: '2026-06-15' });
        await finish(expectWrite('PATCH', BLIGHT, sent), { number: 2 }, body);
        expect(location().path()).toBe('/journal?year=2026');
        expect(textsOf('.words')).toEqual([sent.text ?? blight.text]);
        expect(textsOf('button', entryAt(0))).toEqual(['Поправи', 'Махни', 'Върни']);
        expect(document.activeElement).toBe(entryAt(0));
      });

      it('goes with its entry, and does not come back with it', async () => {
        await openAsOwner();
        await press(entryAt(1), 'Поправи');
        await write(WORDS, 'Друго', entryAt(1));
        await readAgain({ ...garden, journal: [picking] });
        expect(entries()).toHaveLength(1);
        await readAgain(garden);
        expect(textsOf('.words')).toEqual([picking.text, blight.text]);
      });

      it('that fails keeps its fields, and the next press sends what differs then', async () => {
        await openAsOwner();
        await press(entryAt(0), 'Поправи');
        await write(WORDS, 'Първо', entryAt(0));
        await press(entryAt(1), 'Поправи');
        await write(WORDS, 'Второ', entryAt(1));
        await write('Лечение', 'Изчакай.', entryAt(1));
        await press(entryAt(1), 'Запиши');
        const patch = expectWrite('PATCH', BLIGHT, { text: 'Второ', treatment: 'Изчакай.' });
        await refuse(patch, 500, {});
        await answer({ ...garden }, true);
        expect(entries().map(wordsIn)).toEqual([[], [NOT_SAVED]]);
        expect(entries().map((one) => fieldOf(WORDS, one).value)).toEqual(['Първо', 'Второ']);

        await write('Лечение', blight.treatment, entryAt(1));
        await press(entryAt(1), 'Запиши');
        const again = expectWrite('PATCH', BLIGHT, { text: 'Второ' });
        await finish(again, { number: 2 }, having({ text: 'Второ' }));
        expect(textsOf('.words')).toEqual(['Второ']);
        expect(fieldOf(WORDS, entryAt(0)).value).toBe('Първо');
      });
    });

    describe('saving with photos', () => {
      const [A, B, C] = [kept('a'), kept('b'), kept('c')];
      const twoPhotos = having({ photos: [A, B] });
      // The next photo on its way, by what stands for its bytes.
      const expectPhoto = async (name: string): Promise<TestRequest> => {
        const sending = http.expectOne({ method: 'POST', url: '/api/photos' });
        const body = sending.request.body as Blob;
        expect([body.type, await body.text()]).toEqual(['image/jpeg', name]);
        return sending;
      };
      const writeWithTwo = async (): Promise<void> => {
        await openAsOwner();
        await write(WORDS, 'Полях');
        await choosePhotos(['leaf', 'root']);
        await press(newForm(), 'Запиши');
      };
      const expectBothKept = (): void => {
        expect(wordsIn(newForm())).toEqual([NOT_SAVED]);
        expect(fieldOf(WORDS).value).toBe('Полях');
        expect(photosIn()).toEqual([srcOf('leaf'), srcOf('root')]);
        expect(document.activeElement).toBe(buttonIn(newForm(), 'Запиши'));
      };
      const entryWithTwo = { ...plainEntry('Полях'), photos: [A, B] };

      it('sends them one after the other and then the entry with their names in their order', async () => {
        await writeWithTwo();
        const first = await expectPhoto('leaf');
        expect(areAllDisabled()).toBe(true);
        await keep(first, { name: A });
        const second = await expectPhoto('root');
        expect(areAllDisabled()).toBe(true);
        await keep(second, { name: B });
        const adding = expectWrite('POST', '/api/journal', entryWithTwo);
        expect(areAllDisabled()).toBe(true);
        await keep(adding, ADDED);
        expect(areAllDisabled()).toBe(true);
        await answer(withAdded(entryWithTwo), true);
        expect(standsIn()).toEqual(EMPTY);
        expect(photosIn()).toEqual([]);
        expect(buttonIn(newForm(), 'Избери снимка').matches(':disabled')).toBe(false);
        expect(document.activeElement).toBe(entryAt(1));
      });

      it.each<[string, (sending: TestRequest) => Promise<void>]>([
        [
          'is refused',
          async (sending) => {
            await refuse(sending, 413, { error: 'too_large' });
            await answer(garden, true);
          },
        ],
        [
          'does not come to the server',
          async (sending) => {
            sending.error(new ProgressEvent('error'));
            await settle();
          },
        ],
        [
          'has no answer in a minute',
          async () => {
            await vi.advanceTimersByTimeAsync(59_999);
            await settle();
            expect(areAllDisabled()).toBe(true);
            await vi.advanceTimersByTimeAsync(1);
            await settle();
          },
        ],
      ])(
        'keeps the words and both photos when the second %s, and the next press sends all again',
        async (_, fail) => {
          await writeWithTwo();
          await keep(await expectPhoto('leaf'), { name: A });
          await fail(await expectPhoto('root'));
          http.expectNone('/api/journal');
          expectBothKept();

          await press(newForm(), 'Запиши');
          expect(wordsIn(newForm())).toEqual([]);
          await keep(await expectPhoto('leaf'), { name: A });
          await keep(await expectPhoto('root'), { name: B });
          const adding = expectWrite('POST', '/api/journal', entryWithTwo);
          await finish(adding, ADDED, withAdded(entryWithTwo));
        },
      );

      it('sends no other photo when the first fails', async () => {
        await writeWithTwo();
        await refuse(await expectPhoto('leaf'), 500, {});
        http.expectNone('/api/photos');
        await answer(garden, true);
        expectBothKept();
      });

      it('keeps the words and the photos when the entry after them fails', async () => {
        await writeWithTwo();
        await keep(await expectPhoto('leaf'), { name: A });
        await keep(await expectPhoto('root'), { name: B });
        await refuse(expectWrite('POST', '/api/journal', entryWithTwo), 500, {});
        await answer(garden, true);
        expectBothKept();
      });

      it('gives every photo and the entry a time of its own for the answer', async () => {
        await writeWithTwo();
        const first = await expectPhoto('leaf');
        await vi.advanceTimersByTimeAsync(50_000);
        await keep(first, { name: A });
        const second = await expectPhoto('root');
        await vi.advanceTimersByTimeAsync(50_000);
        await keep(second, { name: B });
        const adding = expectWrite('POST', '/api/journal', entryWithTwo);
        await vi.advanceTimersByTimeAsync(14_000);
        await finish(adding, ADDED, withAdded(entryWithTwo));
        expect(standsIn()).toEqual(EMPTY);
      });

      it('says nothing of them when the only one was taken away again', async () => {
        await openAsOwner();
        await write(WORDS, 'Полях');
        await choosePhotos(['leaf']);
        await pressRemoval(0);
        await press(newForm(), 'Запиши');
        const adding = expectWrite('POST', '/api/journal', plainEntry('Полях'));
        expect(adding.request.body).not.toHaveProperty('photos');
        await finish(adding, ADDED, withAdded({}));
      });

      it('of a correction keeps the words and all photos when the new one fails', async () => {
        await openAsOwner('/journal', having({ photos: [A] }));
        await press(entryAt(1), 'Поправи');
        await write(WORDS, 'Друго', entryAt(1));
        await choosePhotos(['leaf'], entryAt(1));
        await press(entryAt(1), 'Запиши');
        await refuse(await expectPhoto('leaf'), 500, {});
        http.expectNone(BLIGHT);
        await answer(having({ photos: [A] }), true);
        expect(wordsIn(entryAt(1))).toEqual([NOT_SAVED]);
        expect(fieldOf(WORDS, entryAt(1)).value).toBe('Друго');
        expect(photosIn(entryAt(1))).toEqual([`/api/photos/${A}`, srcOf('leaf')]);
      });

      it('of a correction that is not kept after its photo sends all of it again', async () => {
        const before = having({ photos: [A] });
        await openAsOwner('/journal', before);
        await press(entryAt(1), 'Поправи');
        await choosePhotos(['leaf'], entryAt(1));
        await press(entryAt(1), 'Запиши');
        await keep(await expectPhoto('leaf'), { name: B });
        await refuse(expectWrite('PATCH', BLIGHT, { photos: [A, B] }), 500, {});
        await answer({ ...before }, true);
        expect(wordsIn(entryAt(1))).toEqual([NOT_SAVED]);
        expect(photosIn(entryAt(1))).toEqual([`/api/photos/${A}`, srcOf('leaf')]);

        await press(entryAt(1), 'Запиши');
        await keep(await expectPhoto('leaf'), { name: B });
        const patch = expectWrite('PATCH', BLIGHT, { photos: [A, B] });
        await finish(patch, { number: 2 }, twoPhotos);
      });

      it('of a correction without one of two sends the name of the other alone', async () => {
        await openAsOwner('/journal', twoPhotos);
        await press(entryAt(1), 'Поправи');
        await pressRemoval(0, entryAt(1));
        await press(entryAt(1), 'Запиши');
        const patch = expectWrite('PATCH', BLIGHT, { photos: [B] });
        await finish(patch, { number: 2 }, having({ photos: [B] }));
      });

      it('of a correction without any sends an empty list', async () => {
        await openAsOwner('/journal', having({ photos: [A] }));
        await press(entryAt(1), 'Поправи');
        await pressRemoval(0, entryAt(1));
        await press(entryAt(1), 'Запиши');
        const patch = expectWrite('PATCH', BLIGHT, { photos: [] });
        await finish(patch, { number: 2 }, having({ photos: [] }));
      });

      it('of a correction with one more sends that one, and then the names of all', async () => {
        await openAsOwner('/journal', twoPhotos);
        await press(entryAt(1), 'Поправи');
        await choosePhotos(['leaf'], entryAt(1));
        await press(entryAt(1), 'Запиши');
        await keep(await expectPhoto('leaf'), { name: C });
        const patch = expectWrite('PATCH', BLIGHT, { photos: [A, B, C] });
        await finish(patch, { number: 2 }, having({ photos: [A, B, C] }));
      });

      describe('of a correction in which a photo of the entry is taken away and chosen again', () => {
        const chooseAgain = async (index: number): Promise<void> => {
          await openAsOwner('/journal', twoPhotos);
          await press(entryAt(1), 'Поправи');
          await pressRemoval(index, entryAt(1));
          await choosePhotos(['again'], entryAt(1));
        };
        // The server gives the photo the name that it had.
        const saveAs = async (name: string): Promise<void> => {
          await press(entryAt(1), 'Запиши');
          await keep(await expectPhoto('again'), { name });
        };

        it('sends no correction when nothing else is changed, and ends as one that is kept', async () => {
          await chooseAgain(1);
          await saveAs(B);
          http.expectNone(BLIGHT);
          expect(areAllDisabled()).toBe(true);
          await answer({ ...twoPhotos }, true);
          expect(photosIn(entryAt(1))).toEqual([`/api/photos/${A}`, `/api/photos/${B}`]);
          // Without „Върни“, because there is nothing to take back.
          expect(textsOf('button', entryAt(1))).toEqual(['Поправи', 'Махни']);
          expect(document.activeElement).toBe(entryAt(1));
        });

        it('sends the other changes without the photos', async () => {
          await chooseAgain(1);
          await write(WORDS, 'Друго', entryAt(1));
          await saveAs(B);
          const patch = expectWrite('PATCH', BLIGHT, { text: 'Друго' });
          await finish(patch, { number: 2 }, having({ text: 'Друго', photos: [A, B] }));
        });

        it('sends the photos when their order is another one now', async () => {
          await chooseAgain(0);
          await saveAs(A);
          const patch = expectWrite('PATCH', BLIGHT, { photos: [B, A] });
          await finish(patch, { number: 2 }, having({ photos: [B, A] }));
        });
      });

      it('of a correction of the words alone sends no photos', async () => {
        await openAsOwner('/journal', twoPhotos);
        await press(entryAt(1), 'Поправи');
        await write(WORDS, 'Видях мана.', entryAt(1));
        await press(entryAt(1), 'Запиши');
        const text = 'Видях мана.';
        const patch = expectWrite('PATCH', BLIGHT, { text });
        await finish(patch, { number: 2 }, having({ text, photos: [A, B] }));
      });

      it.each([
        ['with photos', twoPhotos],
        ['with an empty list of them', having({ photos: [] })],
      ])('of a correction that changes nothing of an entry %s sends nothing', async (_, body) => {
        await openAsOwner('/journal', body);
        await press(entryAt(1), 'Поправи');
        await press(entryAt(1), 'Запиши');
        expect(textsOf('.words')).toEqual([picking.text, blight.text]);
      });
    });

    describe('a removal', () => {
      it('leaves „Върни“ in the place of the entry, and a press brings the entry back', async () => {
        await openAsOwner();
        await press(entryAt(1), 'Махни');
        const removal = expectWrite('DELETE', BLIGHT);
        expect(removal.request.headers.get('content-type')).toBe('application/json');
        await finish(removal, { number: 2 }, { ...garden, journal: [picking] });
        expect(textsOf('.words')).toEqual([picking.text]);
        expect(textsOf('p', entryAt(1))).toEqual(['Записът от 15 юни е махнат.']);
        expect(textsOf('button', entryAt(1))).toEqual(['Върни']);
        expect(document.activeElement).toBe(entryAt(1));

        await press(entryAt(1), 'Върни');
        await finish(expectWrite('POST', '/api/changes/2/undo', {}), { number: 3 }, garden);
        expect(textsOf('.words')).toEqual([picking.text, blight.text]);
        expect(textsOf('button', entryAt(1))).toEqual(['Поправи', 'Махни']);
        expect(document.activeElement).toBe(entryAt(1));
      });

      describe('of one of three entries of a day', () => {
        const day = withJournal({ text: 'Сутрин' }, { text: 'Обед' }, { text: 'Вечер' });
        const without = (...ids: string[]): Garden => ({
          ...day,
          journal: day.journal.filter(({ id }) => !ids.includes(id)),
        });
        const GONE = 'Записът от 15 юли е махнат.';
        const removeAt = async (index: number, id: string): Promise<void> => {
          await openAsOwner('/journal', day);
          await press(entryAt(index), 'Махни');
          await finish(expectWrite('DELETE', `/api/journal/${id}`), { number: 2 }, without(id));
        };

        it.each([
          ['oldest', 2, 'entry-0', ['Вечер', 'Обед', GONE]],
          ['middle', 1, 'entry-1', ['Вечер', GONE, 'Сутрин']],
          ['newest', 0, 'entry-2', [GONE, 'Обед', 'Сутрин']],
        ])('leaves „Върни“ in the place of the %s', async (_, index, id, shown) => {
          await removeAt(index, id);
          expect(textsOf('.entry > p')).toEqual(shown);
          expect(textsOf('button', entryAt(index))).toEqual(['Върни']);
          expect(document.activeElement).toBe(entryAt(index));
        });

        it('keeps that place when another of them goes and a new one comes', async () => {
          await removeAt(1, 'entry-1');
          const added = { day: '2027-07-15', text: 'Нощ' };
          await readAgain(withAdded(added, without('entry-1', 'entry-2')));
          expect(textsOf('.entry > p')).toEqual(['Нощ', GONE, 'Сутрин']);
          await readAgain(withAdded(added, without('entry-1', 'entry-0')));
          expect(textsOf('.entry > p')).toEqual(['Нощ', 'Вечер', GONE]);
        });

        it('keeps that place when an older entry is moved to its day', async () => {
          const [morning, noon] = day.journal as [JournalEntry, JournalEntry];
          const earlier = { ...morning, day: '2027-07-14' };
          await openAsOwner('/journal', { ...day, journal: [earlier, noon] });
          await press(entryAt(0), 'Махни');
          const removal = expectWrite('DELETE', '/api/journal/entry-1');
          await finish(removal, { number: 2 }, { ...day, journal: [earlier] });
          await readAgain({ ...day, journal: [morning] });
          expect(textsOf('.entry > p')).toEqual([GONE, 'Сутрин']);
        });
      });

      it('that fails says so beside its button', async () => {
        await openAsOwner();
        await press(entryAt(0), 'Махни');
        await refuse(expectWrite('DELETE', PICKING), 500, {});
        await answer({ ...garden }, true);
        expect(entries().map(wordsIn)).toEqual([[NOT_SAVED], []]);
        expect(document.activeElement).toBe(buttonIn(entryAt(0), 'Махни'));

        await press(entryAt(0), 'Махни');
        const removal = expectWrite('DELETE', PICKING);
        await finish(removal, { number: 2 }, { ...garden, journal: [blight] });
        expect(wordsIn(page)).toEqual([]);
      });

      it('of the only entry of a year leaves the year in the list, for its „Върни“', async () => {
        await openAsOwner('/journal?year=2026', twoYears);
        await press(entryAt(0), 'Махни');
        await finish(expectWrite('DELETE', '/api/journal/old'), { number: 2 }, garden);
        expect(textsOf('.content > p')).toEqual([]);
        await chooseYear('2027');
        expect(textsOf('.title option')).toEqual(['2026', '2027']);
        await chooseYear('2026');
        expect(textsOf('button', entryAt(0))).toEqual(['Върни']);
      });
    });

    describe('„Върни“', () => {
      const removePicking = async (): Promise<void> => {
        await openAsOwner();
        await press(entryAt(0), 'Махни');
        const removal = expectWrite('DELETE', PICKING);
        await finish(removal, { number: 2 }, { ...garden, journal: [blight] });
      };

      it('stands only at the last change', async () => {
        await removePicking();
        await press(entryAt(1), 'Поправи');
        await write(WORDS, 'Друго', entryAt(1));
        await press(entryAt(1), 'Запиши');
        const journal = [{ ...blight, text: 'Друго' }];
        const patch = expectWrite('PATCH', BLIGHT, { text: 'Друго' });
        await finish(patch, { number: 3 }, { ...garden, journal });
        expect(entries()).toHaveLength(1);
        expect(textsOf('button', entryAt(0))).toEqual(['Поправи', 'Махни', 'Върни']);
      });

      it('takes a new entry away again', async () => {
        await openAsOwner();
        await write(WORDS, 'Полях');
        await press(newForm(), 'Запиши');
        const adding = expectWrite('POST', '/api/journal', plainEntry('Полях'));
        await finish(adding, ADDED, withAdded({}));
        await press(entryAt(1), 'Върни');
        await finish(expectWrite('POST', '/api/changes/2/undo', {}), { number: 3 }, garden);
        expect(textsOf('.words')).toEqual([picking.text, blight.text]);
        expect(document.activeElement).toBe(newForm());
      });

      it('goes with the entry to the year that it has again', async () => {
        await openAsOwner();
        await press(entryAt(1), 'Поправи');
        await write('Ден', '2026-06-15', entryAt(1));
        await press(entryAt(1), 'Запиши');
        const day = '2026-06-15';
        await finish(expectWrite('PATCH', BLIGHT, { day }), { number: 2 }, having({ day }));
        await press(entryAt(0), 'Върни');
        await finish(expectWrite('POST', '/api/changes/2/undo', {}), { number: 3 }, garden);
        expect(location().path()).toBe('/journal?year=2027');
        expect(document.activeElement).toBe(entryAt(1));
      });

      it('has the words of the server beside it when it is refused', async () => {
        await removePicking();
        await press(entryAt(0), 'Върни');
        const text = 'Тази промяна вече е върната.';
        const answered = { error: 'already_undone', text, later: [] };
        await refuse(expectWrite('POST', '/api/changes/2/undo', {}), 409, answered);
        await answer({ ...garden, journal: [blight] }, true);
        expect(wordsIn(entryAt(0))).toEqual([text]);
        expect(textsOf('button', entryAt(0))).toEqual(['Върни']);
      });

      it('says so when nobody knows why it failed, and can be pressed again', async () => {
        await removePicking();
        await press(entryAt(0), 'Върни');
        expectWrite('POST', '/api/changes/2/undo', {}).error(new ProgressEvent('error'));
        await settle();
        expect(wordsIn(entryAt(0))).toEqual(['Не се върна. Опитай пак.']);
        await press(entryAt(0), 'Върни');
        expect(wordsIn(entryAt(0))).toEqual([]);
        await finish(expectWrite('POST', '/api/changes/2/undo', {}), { number: 3 }, garden);
        expect(textsOf('.words')).toEqual([picking.text, blight.text]);
      });
    });

    it('nobody else has a field, a button or the way to the assistant', async () => {
      await open('/journal?bed=crate-1', having({ photos: [kept('a')] }));
      expect(textsOf('.words')).toEqual([picking.text, blight.text]);
      expect(page.querySelectorAll('form, input, textarea, select, button')).toHaveLength(0);
      expect(page.querySelectorAll('.entry a[href^="/chat"]')).toHaveLength(0);
    });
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
