import { Location } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  type TestRequest,
} from '@angular/common/http/testing';
import { provideLocationMocks, type SpyLocation } from '@angular/common/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { Garden, JournalEntry, Planting } from '../../../shared/garden.ts';
import sample from '../../../samples/garden.json';
import { routes } from '../app.routes';
import { EVENT_SOURCE } from '../garden/garden-data';
import { NBSP, TODAY } from '../garden/words';

const garden = sample as Garden;

const withPlanting = (id: string, change: Partial<Planting>): Garden => ({
  ...garden,
  plantings: garden.plantings.map((one) => (one.id === id ? { ...one, ...change } : one)),
});

// The garden with these as its only entries, of the tomato when they name no other crop.
const withJournal = (
  entries: (Pick<JournalEntry, 'day' | 'kg'> & Partial<JournalEntry>)[],
  body = garden,
): Garden => ({
  ...body,
  journal: entries.map((entry, index) => ({
    id: `entry-${index}`,
    text: 'Набрах домати.',
    bed: null,
    crop: 'tomato',
    variety: null,
    treatment: '',
    ...entry,
  })),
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
        'Всяко засаждане се брои в годината, в която започва да се бере. Ако няма беритба, се брои първата година в лехата. Набраното се брои в годината, в която е набрано.',
      ]);
    });

    it('tells what was picked in the year, below what was expected', async () => {
      const body = withJournal([
        { day: '2027-07-01', kg: 2.3, variety: 'tomato-dawn' },
        { day: '2027-08-01', kg: 1.05 },
        { day: '2028-01-10', kg: 4 },
      ]);
      await open('/crops?day=2027-06-28', body);
      expect(linesOf('Домат')).toEqual([
        '17 корена, около 56 кг',
        'набрани 3,35 кг от около 56 кг',
        'искаме 60 кг, стига',
        'на седмица, докато се бере: около 3,2 кг, искаме 3,4 кг',
      ]);
      expect(years()).toEqual(['2027', '2028']);

      await chooseYear('2028');
      expect(linesOf('Домат')).toEqual(['нищо за 2028', 'набрани 4 кг', 'искаме 60 кг']);
      await pass(300);
    });

    it('tells it of the crop that the entry names', async () => {
      await open();
      expect(linesOf('Пипер').slice(0, 2)).toEqual([
        '12 корена, около 14 кг',
        'набрани 1,2 кг от около 14 кг',
      ]);
      expect(textsOf('.crop').filter((text) => text.includes('набрани'))).toHaveLength(1);
    });

    it('says „поне“ of what was expected when one planting is not known', async () => {
      const part = withPlanting('middle-tomato', { yieldKg: null });
      await open('/crops', withJournal([{ day: '2027-07-01', kg: 2.3 }], part));
      expect(linesOf('Домат')[1]).toBe('набрани 2,3 кг от поне 53 кг');
    });

    it('tells only what was picked when no harvest is known', async () => {
      const unknown = withPlanting('cucumbers', { yieldKg: null });
      const picked = [{ day: '2027-07-01', kg: 2.3, crop: 'cucumber' }];
      await open('/crops', withJournal(picked, unknown));
      expect(linesOf('Краставица')).toEqual([
        '5 корена, добивът не е известен',
        'набрани 2,3 кг',
        'искаме 12 кг',
      ]);
    });

    it.each([
      ['without kilograms', { day: '2027-07-01', kg: null }],
      ['without a crop', { day: '2027-07-01', kg: 2.3, crop: null }],
    ])('has no line for an entry %s', async (_, entry) => {
      await open('/crops', withJournal([entry]));
      expect(textsOf('.crop').filter((text) => text.includes('набрани'))).toEqual([]);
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

  describe('for an owner', () => {
    const NOT_SAVED = 'Не се записа. Опитай пак.';
    const NOT_UNDONE = 'Не се върна. Опитай пак.';
    const HOW = 'Напиши килограми, например 2,5, или остави полето празно.';

    // The garden at a version, with these wishes in the place of its own.
    const answerAt = async (
      version: number,
      wishes: Record<string, number | null> = {},
      owner = true,
    ): Promise<void> => {
      const crops = garden.crops.map((crop) =>
        crop.id in wishes ? { ...crop, wishKg: wishes[crop.id] } : crop,
      );
      const visitor = { name: 'Стопанин', owner };
      http.expectOne('/api/garden').flush({ garden: { ...garden, crops }, version, visitor });
      await pass(0);
    };
    const openFor = async (wishes?: Record<string, number | null>): Promise<void> => {
      await openEmpty('/crops');
      await answerAt(1, wishes);
    };
    const readAt = async (
      version: number,
      wishes: Record<string, number | null>,
      owner?: boolean,
    ): Promise<void> => {
      line.dispatchEvent(new Event('change'));
      await answerAt(version, wishes, owner);
    };

    const fieldOf = (name: string): HTMLInputElement => rowOf(name).querySelector('.wish input')!;
    const wordsOf = (name: string): string => textsOf('.words', rowOf(name)).join();
    const undoOf = (name: string): HTMLButtonElement | null =>
      rowOf(name).querySelector('.wish button');
    const undoable = (): string[] =>
      textsOf('h2').filter((name) => undoOf(name) !== null && plain(undoOf(name)!) === 'Върни');

    const write = async (name: string, text: string): Promise<void> => {
      const field = fieldOf(name);
      field.focus();
      field.value = text;
      field.dispatchEvent(new Event('input'));
      await pass(0);
    };
    const leave = async (name: string): Promise<void> => {
      fieldOf(name).blur();
      await pass(0);
    };
    const enter = async (name: string): Promise<void> => {
      fieldOf(name).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      await pass(0);
    };
    const writeAndLeave = async (name: string, text: string): Promise<void> => {
      await write(name, text);
      await leave(name);
    };

    const wishFor = (crop: string) =>
      http.expectOne({ method: 'PUT', url: `/api/crops/${crop}/wish` });
    const undoRequest = (number: number) =>
      http.expectOne({ method: 'POST', url: `/api/changes/${number}/undo` });
    const keep = async (crop: string, number: number): Promise<void> => {
      wishFor(crop).flush({ number });
      await pass(0);
    };
    const lose = async (request: TestRequest): Promise<void> => {
      request.error(new ProgressEvent('error'));
      await pass(0);
    };
    // The undo of the change 2 is kept, and its crop has this wish again.
    const giveBack = async (wishKg: number | null): Promise<void> => {
      undoRequest(2).flush({ number: 3, wishKg });
      await pass(0);
    };
    const pressUndo = async (name: string): Promise<void> => {
      undoOf(name)!.click();
      await pass(0);
    };
    // The tomato goes from 60 to 45 as the change 2, and the reader has left the field.
    const openWithSaved = async (): Promise<void> => {
      await openFor();
      await writeAndLeave('Домат', '45');
      await keep('tomato', 2);
    };

    it('has a field for the wish of every crop, with the comparison after it', async () => {
      await openFor({ lettuce: 2.5 });
      expect(textsOf('h2').map((name) => fieldOf(name).value)).toEqual([
        '60',
        '12',
        '',
        '2,5',
        '',
        '',
        '',
        '',
      ]);
      expect(textsOf('.wish label')[2]).toBe('Искаме от Лук, кг');
      expect(fieldOf('Лук').labels?.[0]).toBe(rowOf('Лук').querySelector('label'));
      expect(textsOf('.wish > span', rowOf('Домат'))).toEqual(['кг, стига']);
      expect(textsOf('.wish > span', rowOf('Лук'))).toEqual(['кг']);
      expect(linesOf('Домат')).toEqual([
        '17 корена, около 56 кг',
        'на седмица, докато се бере: около 3,2 кг, искаме 3,4 кг',
      ]);
      expect(undoable()).toEqual([]);
    });

    it('tells what was picked as for everybody else, above the field', async () => {
      await openFor();
      const lines = [...rowOf('Пипер').querySelector('.lines')!.children];
      expect(lines.slice(0, 2).map(plain)).toEqual([
        '12 корена, около 14 кг',
        'набрани 1,2 кг от около 14 кг',
      ]);
      expect(lines[2]?.classList).toContain('wish');
    });

    it('saves with Enter once, compares anew and offers to take it back', async () => {
      await openFor();
      await write('Домат', '45');
      await enter('Домат');
      const request = wishFor('tomato');
      expect(request.request.body).toEqual({ kg: 45 });
      expect(textsOf('.wish > span', rowOf('Домат'))).toEqual(['кг, с 11 кг повече']);
      expect(undoable()).toEqual([]);
      await enter('Домат');
      request.flush({ number: 2 });
      await pass(0);
      await leave('Домат');
      expect(fieldOf('Домат').value).toBe('45');
      expect(linesOf('Домат').at(-1)).toContain('искаме 2,6 кг');
      expect(undoable()).toEqual(['Домат']);
      expect(wordsOf('Домат')).toBe('');
    });

    it.each([
      ['2,5', 2.5, '2,5'],
      ['2.5', 2.5, '2,5'],
      ['2.50', 2.5, '2,5'],
      ['', null, ''],
    ])('sends „%s“ as %s when the reader leaves the field', async (text, kg, shown) => {
      await openFor();
      await writeAndLeave('Домат', text);
      const request = wishFor('tomato');
      expect(request.request.body).toEqual({ kg });
      expect(fieldOf('Домат').value).toBe(shown);
      request.flush({ number: 2 });
    });

    it.each(['много', '0,004', '0', '10001'])('keeps „%s“ and says how to write', async (text) => {
      await openFor();
      await writeAndLeave('Домат', text);
      expect(fieldOf('Домат').value).toBe(text);
      expect(fieldOf('Домат').getAttribute('aria-invalid')).toBe('true');
      expect(wordsOf('Домат')).toBe(HOW);
      await readAt(2, { tomato: 50 });
      expect(fieldOf('Домат').value).toBe(text);

      await writeAndLeave('Домат', '45');
      expect(wordsOf('Домат')).toBe('');
      expect(fieldOf('Домат').getAttribute('aria-invalid')).toBeNull();
      wishFor('tomato').flush({ number: 3 });
    });

    it('says how to write after Enter too, and a wish that is written then is sent', async () => {
      await openFor();
      await write('Домат', 'много');
      await enter('Домат');
      expect(wordsOf('Домат')).toBe(HOW);
      await write('Домат', '45');
      await enter('Домат');
      expect(wishFor('tomato').request.body).toEqual({ kg: 45 });
    });

    it('sends nothing when the number is the same', async () => {
      // The assistant may write more decimals than the field shows.
      await openFor({ lettuce: 2.5, cucumber: 2.255 });
      await writeAndLeave('Маруля', '2.50');
      expect(fieldOf('Маруля').value).toBe('2,5');
      await writeAndLeave('Краставица', '2,26 ');
      expect(fieldOf('Краставица').value).toBe('2,26');
      await writeAndLeave('Лук', ' ');
      expect(fieldOf('Лук').value).toBe('');
    });

    it('moves „Върни“ to the crop that was changed last', async () => {
      await openWithSaved();
      expect(undoable()).toEqual(['Домат']);
      await writeAndLeave('Маруля', '20');
      expect(undoable()).toEqual([]);
      await keep('lettuce', 3);
      expect(undoable()).toEqual(['Маруля']);
    });

    it('keeps „Върни“ while the reader is on another page', async () => {
      await openWithSaved();
      await harness.navigateByUrl('/notes');
      expect(document.querySelector('.crop')).toBeNull();
      await harness.navigateByUrl('/crops');
      page = harness.routeNativeElement as HTMLElement;
      await pass(0);
      expect(fieldOf('Домат').value).toBe('45');
      expect(undoable()).toEqual(['Домат']);
    });

    it('saves what is written when the reader goes back in the browser', async () => {
      await openFor();
      await write('Домат', '45');
      await harness.navigateByUrl('/notes');
      expect(wishFor('tomato').request.body).toEqual({ kg: 45 });
    });

    describe('when a wish is not saved', () => {
      it('has the old number again and says so, until a reading knows better', async () => {
        await openFor();
        await writeAndLeave('Домат', '45');
        await lose(wishFor('tomato'));
        expect(fieldOf('Домат').value).toBe('60');
        expect(wordsOf('Домат')).toBe(NOT_SAVED);
        await answerAt(1);
        expect(wordsOf('Домат')).toBe(NOT_SAVED);
        await readAt(2, { tomato: 45 });
        expect(fieldOf('Домат').value).toBe('45');
        expect(wordsOf('Домат')).toBe('');
      });

      it('does the same while the reader is still in the field after Enter', async () => {
        await openFor();
        await write('Домат', '45');
        await enter('Домат');
        await lose(wishFor('tomato'));
        expect(fieldOf('Домат').value).toBe('60');
        await answerAt(1);

        // The same number once more is a new try.
        await write('Домат', '45');
        await enter('Домат');
        await lose(wishFor('tomato'));
        await answerAt(2, { tomato: 45 });
        expect(fieldOf('Домат').value).toBe('45');
        expect(wordsOf('Домат')).toBe('');
      });

      it('has the old number also when the reader came into the field before the answer', async () => {
        await openFor();
        await writeAndLeave('Домат', '45');
        fieldOf('Домат').focus();
        await lose(wishFor('tomato'));
        expect(fieldOf('Домат').value).toBe('60');
        await answerAt(1);
      });

      it('keeps what the reader writes meanwhile, and sends the same number again', async () => {
        await openFor();
        await write('Домат', '45');
        await enter('Домат');
        await write('Домат', '4');
        await lose(wishFor('tomato'));
        await answerAt(1);
        expect(fieldOf('Домат').value).toBe('4');
        expect(wordsOf('Домат')).toBe(NOT_SAVED);
        await writeAndLeave('Домат', '45');
        expect(wishFor('tomato').request.body).toEqual({ kg: 45 });
      });

      it('sends nothing when the reader writes the old number over itself', async () => {
        await openFor();
        await writeAndLeave('Домат', '45');
        await lose(wishFor('tomato'));
        await answerAt(1);
        await writeAndLeave('Домат', '60');
        http.expectNone('/api/crops/tomato/wish');
        expect(wordsOf('Домат')).toBe(NOT_SAVED);
      });

      it('sends nothing when a text that is no wish is corrected to the old number', async () => {
        await openFor({ tomato: 2.255 });
        await writeAndLeave('Домат', '45');
        await lose(wishFor('tomato'));
        await answerAt(1, { tomato: 2.255 });
        await writeAndLeave('Домат', 'много');
        await writeAndLeave('Домат', '2,26');
        http.expectNone('/api/crops/tomato/wish');
        expect(fieldOf('Домат').value).toBe('2,26');
        expect(wordsOf('Домат')).toBe(NOT_SAVED);
      });

      it('goes back to the last of three that was saved', async () => {
        await openFor();
        for (const text of ['45', '50', '55']) {
          await writeAndLeave('Домат', text);
        }
        await keep('tomato', 2);
        await lose(wishFor('tomato'));
        await answerAt(2, { tomato: 45 });
        expect(fieldOf('Домат').value).toBe('55');
        expect(wordsOf('Домат')).toBe('');
        await lose(wishFor('tomato'));
        expect(fieldOf('Домат').value).toBe('45');
        expect(wordsOf('Домат')).toBe(NOT_SAVED);
        expect(undoable()).toEqual(['Домат']);
        await answerAt(2, { tomato: 45 });
      });
    });

    describe('„Върни“', () => {
      it('gives the old number back, which no older reading covers', async () => {
        await openWithSaved();
        undoOf('Домат')!.focus();
        await pressUndo('Домат');
        expect(fieldOf('Домат').value).toBe('45');
        expect(undoable()).toEqual([]);
        // The button is gone, and the keyboard goes on from its row.
        expect(document.activeElement).toBe(rowOf('Домат').querySelector('.wish'));

        await giveBack(60);
        expect(fieldOf('Домат').value).toBe('60');
        expect(textsOf('.wish > span', rowOf('Домат'))).toEqual(['кг, стига']);
        expect(undoable()).toEqual([]);
        await readAt(2, { tomato: 45 });
        expect(fieldOf('Домат').value).toBe('60');
        await readAt(3, { tomato: 60 });
        expect(fieldOf('Домат').value).toBe('60');
        await readAt(4, { tomato: 70 });
        expect(fieldOf('Домат').value).toBe('70');
      });

      it('takes the place of a text that is no wish', async () => {
        await openWithSaved();
        await writeAndLeave('Домат', 'много');
        expect(wordsOf('Домат')).toBe(HOW);
        await pressUndo('Домат');
        expect(fieldOf('Домат').value).toBe('45');
        expect(wordsOf('Домат')).toBe('');
        await giveBack(60);
        expect(fieldOf('Домат').value).toBe('60');
      });

      it('gives the old number back into a field that the reader only came into meanwhile', async () => {
        await openWithSaved();
        await pressUndo('Домат');
        fieldOf('Домат').focus();
        await pass(0);
        expect(fieldOf('Домат').value).toBe('45');
        await giveBack(60);
        expect(fieldOf('Домат').value).toBe('60');
        expect(textsOf('.wish > span', rowOf('Домат'))).toEqual(['кг, стига']);
      });

      it('leaves what the reader writes meanwhile', async () => {
        await openWithSaved();
        await pressUndo('Домат');
        await write('Домат', '5');
        await giveBack(60);
        expect(fieldOf('Домат').value).toBe('5');
        await writeAndLeave('Домат', '50');
        expect(wishFor('tomato').request.body).toEqual({ kg: 50 });
      });

      it('leaves a number that the reader has confirmed meanwhile', async () => {
        await openWithSaved();
        await pressUndo('Домат');
        await write('Домат', '50');
        await enter('Домат');
        await giveBack(60);
        expect(fieldOf('Домат').value).toBe('50');
        await keep('tomato', 4);
        expect(fieldOf('Домат').value).toBe('50');
        await leave('Домат');
        expect(fieldOf('Домат').value).toBe('50');
      });

      it('keeps the saved number when it failed after a reading of the old one', async () => {
        await openWithSaved();
        await pressUndo('Домат');
        const request = undoRequest(2);
        await readAt(3, { tomato: 60 });
        await lose(request);
        expect(fieldOf('Домат').value).toBe('45');
        expect(textsOf('.wish > span', rowOf('Домат'))).toEqual(['кг, с 11 кг повече']);
        expect(wordsOf('Домат')).toBe(NOT_UNDONE);
        expect(undoable()).toEqual(['Домат']);
        await pressUndo('Домат');
        await giveBack(60);
        expect(fieldOf('Домат').value).toBe('60');
      });

      it('empties the field of a crop that had no wish', async () => {
        await openFor();
        await writeAndLeave('Лук', '5');
        await keep('onion', 2);
        await pressUndo('Лук');
        await giveBack(null);
        expect(fieldOf('Лук').value).toBe('');
      });

      it('comes back when it failed, and tries the same change again', async () => {
        await openWithSaved();
        await pressUndo('Домат');
        await lose(undoRequest(2));
        expect(fieldOf('Домат').value).toBe('45');
        expect(wordsOf('Домат')).toBe(NOT_UNDONE);
        expect(undoable()).toEqual(['Домат']);

        await pressUndo('Домат');
        await giveBack(60);
        expect(fieldOf('Домат').value).toBe('60');
        expect(wordsOf('Домат')).toBe('');
      });

      it('is gone when it is refused, and the row shows why', async () => {
        const text = 'Тази промяна вече е върната.';
        await openWithSaved();
        await pressUndo('Домат');
        undoRequest(2).flush({ error: 'already_undone', text }, { status: 409, statusText: 'No' });
        await pass(0);
        expect(fieldOf('Домат').value).toBe('45');
        expect(wordsOf('Домат')).toBe(text);
        expect(undoable()).toEqual([]);
      });

      it('says that it failed also when another crop was changed meanwhile', async () => {
        await openWithSaved();
        await pressUndo('Домат');
        await writeAndLeave('Маруля', '20');
        await lose(undoRequest(2));
        expect(fieldOf('Домат').value).toBe('45');
        expect(wordsOf('Домат')).toBe(NOT_UNDONE);
        expect(undoable()).toEqual([]);
        await keep('lettuce', 3);
        expect(wordsOf('Домат')).toBe(NOT_UNDONE);
        expect(wordsOf('Маруля')).toBe('');
        expect(undoable()).toEqual(['Маруля']);
      });

      it('has no words of a refusal beside the next number once that is saved', async () => {
        const text = 'Тази промяна вече е върната.';
        await openWithSaved();
        await pressUndo('Домат');
        await writeAndLeave('Домат', '50');
        undoRequest(2).flush({ error: 'already_undone', text }, { status: 409, statusText: 'No' });
        await pass(0);
        expect(fieldOf('Домат').value).toBe('50');
        expect(wordsOf('Домат')).toBe(text);
        await keep('tomato', 3);
        expect(fieldOf('Домат').value).toBe('50');
        expect(wordsOf('Домат')).toBe('');
        expect(undoable()).toEqual(['Домат']);
      });
    });

    describe('at a planting', () => {
      const NO_PLACE = 'Тук няма място за още един корен.';
      const EARLY = 'Ранна зора, Оранжерия запад';
      const LATE = 'Есенна жарава, Оранжерия запад';
      const MIDDLE = 'Есенна жарава, Кръгла леха запад';
      const without = (id: string): Garden => ({
        ...garden,
        plantings: garden.plantings.filter((one) => one.id !== id),
      });
      const nineEarly = withPlanting('early-tomatoes', {
        count: 9,
        yieldKg: 27,
        seedlings: { sow: '2027-02-10', count: 13 },
      });

      const answerWith = async (version: number, body: Garden, owner = true): Promise<void> => {
        const visitor = { name: 'Стопанин', owner };
        http.expectOne('/api/garden').flush({ garden: body, version, visitor });
        await pass(0);
      };
      const readWith = async (version: number, body: Garden, owner?: boolean): Promise<void> => {
        line.dispatchEvent(new Event('change'));
        await answerWith(version, body, owner);
      };
      const openTomato = async (body = garden): Promise<void> => {
        await openEmpty('/crops');
        await answerWith(1, body);
        await press('Домат');
      };

      const plantingOf = (name: string): Element | undefined =>
        [...page.querySelectorAll('.planting')].find((one) => textsOf('h3', one)[0] === name);
      const buttonsOf = (name: string): HTMLButtonElement[] => [
        ...plantingOf(name)!.querySelectorAll<HTMLButtonElement>('button'),
      ];
      // The line of the roots, with its buttons, and the words below it.
      const rootsOf = (name: string): string => textsOf('.roots', plantingOf(name)).join();
      const wordsAt = (name: string): string => textsOf('.words', plantingOf(name)).join();
      const pressAt = async (name: string, words: string): Promise<void> => {
        const button = buttonsOf(name).find((one) => plain(one) === words)!;
        button.focus();
        button.click();
        await pass(0);
      };
      const rootsFor = (planting: string) =>
        http.expectOne({ method: 'PUT', url: `/api/plantings/${planting}/count` });
      const removalOf = (planting: string) =>
        http.expectOne({ method: 'DELETE', url: `/api/plantings/${planting}` });
      const flush = async (request: TestRequest, body: object): Promise<void> => {
        request.flush(body);
        await pass(0);
      };
      const refuse = async (request: TestRequest): Promise<void> => {
        const body = { error: 'no_place', text: NO_PLACE, later: [] };
        request.flush(body, { status: 409, statusText: 'No' });
        await pass(0);
      };

      it('has buttons around the roots, named with the planting', async () => {
        await openTomato();
        expect(rootsOf(EARLY)).toBe('− 10 + корена, около 30 кг');
        expect(rootsOf(MIDDLE)).toBe('Махни 1 + корен, около 3,5 кг');
        const names = (name: string) =>
          buttonsOf(name).map((one) => one.getAttribute('aria-label'));
        expect(names(EARLY)).toEqual([
          `Един корен по-малко, ${EARLY}`,
          `Един корен повече, ${EARLY}`,
        ]);
        expect(names(MIDDLE)).toEqual([`Махни ${MIDDLE}`, `Един корен повече, ${MIDDLE}`]);
        expect(plantingOf(EARLY)!.querySelector('.words')?.getAttribute('aria-live')).toBe(
          'polite',
        );
      });

      it('shows one root less at once, the rest with the next reading, and takes it back', async () => {
        await openTomato();
        await pressAt(EARLY, '−');
        const request = rootsFor('early-tomatoes');
        expect(request.request.body).toEqual({ count: 9 });
        expect(rootsOf(EARLY)).toBe('− 9 + корена, около 30 кг');
        expect(document.activeElement).toBe(buttonsOf(EARLY)[0]);
        await flush(request, { number: 2 });
        expect(linesOf('Домат')[0]).toBe('17 корена, около 56 кг');

        await readWith(2, nineEarly);
        expect(rootsOf(EARLY)).toBe('− 9 + корена, около 27 кг Върни');
        expect(document.activeElement).toBe(buttonsOf(EARLY)[0]);
        expect(linesOf('Домат')[0]).toBe('16 корена, около 53 кг');
        expect(textsOf('.wish > span', rowOf('Домат'))).toEqual(['кг, с 7,0 кг по-малко']);
        expect(undoable()).toEqual([]);

        await pressAt(EARLY, 'Върни');
        // The button is gone, and the keyboard goes on from its line.
        expect(document.activeElement).toBe(plantingOf(EARLY)!.querySelector('.roots'));
        expect(rootsOf(EARLY)).toBe('− 9 + корена, около 27 кг');
        const back = undoRequest(2);
        expect(back.request.body).toEqual({ planting: 'early-tomatoes' });
        await flush(back, { number: 3, count: 10 });
        expect(rootsOf(EARLY)).toBe('− 10 + корена, около 27 кг');
        await readWith(3, garden);
        expect(rootsOf(EARLY)).toBe('− 10 + корена, около 30 кг');
        expect(linesOf('Домат')[0]).toBe('17 корена, около 56 кг');
      });

      it('counts each of three quick presses from the number before it', async () => {
        await openTomato();
        const [less] = buttonsOf(EARLY);
        for (let presses = 0; presses < 3; presses++) {
          less!.click();
        }
        await pass(0);
        expect(rootsOf(EARLY)).toBe('− 7 + корена, около 30 кг');
        for (const [count, number] of [
          [9, 2],
          [8, 3],
          [7, 4],
        ] as const) {
          const request = rootsFor('early-tomatoes');
          expect(request.request.body).toEqual({ count });
          await flush(request, { number });
        }
        await pressAt(EARLY, 'Върни');
        await flush(undoRequest(4), { number: 5, count: 8 });
        expect(rootsOf(EARLY)).toBe('− 8 + корена, около 30 кг');
      });

      it('has the old number again and says so when there is no place', async () => {
        await openTomato();
        await pressAt(EARLY, '+');
        const request = rootsFor('early-tomatoes');
        expect(request.request.body).toEqual({ count: 11 });
        expect(rootsOf(EARLY)).toBe('− 11 + корена, около 30 кг');
        await refuse(request);
        expect(rootsOf(EARLY)).toBe('− 10 + корена, около 30 кг');
        expect(wordsAt(EARLY)).toBe(NO_PLACE);
        expect(wordsAt(LATE)).toBe('');
        expect(textsOf('.lines .words', rowOf('Домат'))).toEqual(['']);
        expect(document.activeElement).toBe(buttonsOf(EARLY)[1]);
        await answerWith(1, garden);
        expect(wordsAt(EARLY)).toBe(NO_PLACE);

        await pressAt(EARLY, '−');
        expect(wordsAt(EARLY)).toBe('');
        await lose(rootsFor('early-tomatoes'));
        expect(rootsOf(EARLY)).toBe('− 10 + корена, около 30 кг');
        expect(wordsAt(EARLY)).toBe(NOT_SAVED);
        await answerWith(1, garden);
      });

      it('says that there is no place above the most roots that a planting may have', async () => {
        const most = withPlanting('early-tomatoes', { count: 10_000, yieldKg: 5000 });
        await openTomato(most);
        const before = rootsOf(EARLY);
        await pressAt(EARLY, '+');
        const request = rootsFor('early-tomatoes');
        expect(request.request.body).toEqual({ count: 10_001 });
        const body = { error: 'bad_request', text: NO_PLACE };
        request.flush(body, { status: 400, statusText: 'No' });
        await pass(0);
        expect(rootsOf(EARLY)).toBe(before);
        expect(wordsAt(EARLY)).toBe(NO_PLACE);
        await answerWith(1, most);
        expect(wordsAt(EARLY)).toBe(NO_PLACE);
      });

      it('has „Махни“ in the place of „−“ at the last root, and keeps the keyboard on it', async () => {
        await openTomato(withPlanting('early-tomatoes', { count: 2, yieldKg: null }));
        await pressAt(EARLY, '−');
        expect(rootsOf(EARLY)).toBe('Махни 1 + корен, добивът не е известен');
        expect(document.activeElement).toBe(buttonsOf(EARLY)[0]);
        await flush(rootsFor('early-tomatoes'), { number: 2 });
        await pressAt(EARLY, '+');
        expect(rootsOf(EARLY)).toBe('− 2 + корена, добивът не е известен');
        expect(rootsFor('early-tomatoes').request.body).toEqual({ count: 2 });
      });

      it('takes a planting away at once, and „Върни“ at the crop brings it back', async () => {
        await openTomato();
        await pressAt(MIDDLE, 'Махни');
        // It stays without its buttons until the garden is read again.
        expect(rootsOf(MIDDLE)).toBe('1 корен, около 3,5 кг');
        expect(buttonsOf(MIDDLE)).toEqual([]);
        expect(document.activeElement).toBe(rowOf('Домат').querySelector('.wish'));
        await flush(removalOf('middle-tomato'), { number: 2 });
        expect(buttonsOf(MIDDLE)).toEqual([]);
        expect(undoable()).toEqual(['Домат']);

        await readWith(2, without('middle-tomato'));
        expect(plantingOf(MIDDLE)).toBeUndefined();
        expect(linesOf('Домат')[0]).toBe('16 корена, около 53 кг');
        expect(document.activeElement).toBe(rowOf('Домат').querySelector('.wish'));

        await pressUndo('Домат');
        const back = undoRequest(2);
        expect(back.request.body).toEqual({ crop: 'tomato' });
        await flush(back, { number: 3, wishKg: 60 });
        await readWith(3, garden);
        expect(rootsOf(MIDDLE)).toBe('Махни 1 + корен, около 3,5 кг');
        expect(fieldOf('Домат').value).toBe('60');
        expect(undoable()).toEqual([]);
      });

      it('keeps its last number while it is taken away right after quick presses', async () => {
        await openTomato(withPlanting('early-tomatoes', { count: 3, yieldKg: 9 }));
        await pressAt(EARLY, '−');
        await pressAt(EARLY, '−');
        await pressAt(EARLY, 'Махни');
        const left = '1 корен, около 9,0 кг';
        expect(rootsOf(EARLY)).toBe(left);
        expect(buttonsOf(EARLY)).toEqual([]);
        await flush(rootsFor('early-tomatoes'), { number: 2 });
        await flush(rootsFor('early-tomatoes'), { number: 3 });
        expect(rootsOf(EARLY)).toBe(left);
        // The harvest is of the newest reading, and the number is not.
        await readWith(2, withPlanting('early-tomatoes', { count: 2, yieldKg: 6 }));
        expect(rootsOf(EARLY)).toBe('1 корен, около 6,0 кг');
        await flush(removalOf('early-tomatoes'), { number: 4 });
        expect(rootsOf(EARLY)).toBe('1 корен, около 6,0 кг');

        await pressUndo('Домат');
        expect(rootsOf(EARLY)).toBe('1 корен, около 6,0 кг');
        await flush(undoRequest(4), { number: 5, wishKg: 60 });
        expect(rootsOf(EARLY)).toBe('1 корен, около 6,0 кг');
        await readWith(5, withPlanting('early-tomatoes', { count: 1, yieldKg: 3 }));
        expect(rootsOf(EARLY)).toBe('Махни 1 + корен, около 3,0 кг');
      });

      it('has „Върни“ at a crop that has no planting left', async () => {
        const lastRoot = withPlanting('cucumbers', { count: 1, yieldKg: 5 });
        await openEmpty('/crops');
        await answerWith(1, lastRoot);
        await press('Краставица');
        await pressAt('Зелена лоза, Оранжерия изток', 'Махни');
        await flush(removalOf('cucumbers'), { number: 2 });
        await readWith(2, without('cucumbers'));
        expect(linesOf('Краставица')[0]).toBe('нищо за 2027');
        expect(undoable()).toEqual(['Краставица']);
        await pressUndo('Краставица');
        await flush(undoRequest(2), { number: 3, wishKg: 12 });
        await readWith(3, lastRoot);
        expect(plantingsOf('Краставица')).toHaveLength(1);
      });

      it('has its buttons again and says so when it was not taken away', async () => {
        await openTomato();
        await pressAt(MIDDLE, 'Махни');
        await lose(removalOf('middle-tomato'));
        expect(rootsOf(MIDDLE)).toBe('Махни 1 + корен, около 3,5 кг');
        expect(wordsAt(MIDDLE)).toBe(NOT_SAVED);
        expect(textsOf('.lines .words', rowOf('Домат'))).toEqual(['']);
        expect(undoable()).toEqual([]);
        await answerWith(1, garden);
      });

      it('has no buttons and the roots of the garden once the visitor is no owner any more', async () => {
        await openTomato();
        await pressAt(EARLY, '−');
        const request = rootsFor('early-tomatoes');
        await readWith(1, garden, false);
        expect(page.querySelectorAll('.planting button, .planting .words')).toHaveLength(0);
        expect(rootsOf(EARLY)).toBe('10 корена, около 30 кг');
        request.flush({ number: 2 });
      });
    });

    describe('a reading', () => {
      it('from before the saved wish leaves it, and a later one does not', async () => {
        await openWithSaved();
        await readAt(1, { tomato: 60 });
        expect(fieldOf('Домат').value).toBe('45');
        await readAt(3, { tomato: 50 });
        expect(fieldOf('Домат').value).toBe('50');
      });

      it('leaves what the reader is writing', async () => {
        await openFor();
        await write('Домат', '4');
        await readAt(2, { tomato: 50, cucumber: 20 });
        expect(fieldOf('Домат').value).toBe('4');
        expect(fieldOf('Краставица').value).toBe('20');
        await writeAndLeave('Домат', '45');
        expect(wishFor('tomato').request.body).toEqual({ kg: 45 });
      });

      it('shows at once in a field that has only the focus, and leaving it sends nothing', async () => {
        await openFor({ tomato: 45 });
        fieldOf('Домат').focus();
        await readAt(2, { tomato: 50 });
        expect(fieldOf('Домат').value).toBe('50');
        await leave('Домат');
        expect(fieldOf('Домат').value).toBe('50');
        http.expectNone('/api/crops/tomato/wish');
      });

      it('shows in a field whose number the reader has confirmed and not written in since', async () => {
        await openFor();
        await write('Домат', '45');
        await enter('Домат');
        await keep('tomato', 2);
        await readAt(3, { tomato: 50 });
        expect(fieldOf('Домат').value).toBe('50');
        await leave('Домат');
        http.expectNone('/api/crops/tomato/wish');
      });

      it('of another number lets the one of before it be written again', async () => {
        await openFor({ tomato: 45 });
        await write('Домат', '4');
        await readAt(2, { tomato: 50 });
        await writeAndLeave('Домат', '45');
        expect(wishFor('tomato').request.body).toEqual({ kg: 45 });
        expect(fieldOf('Домат').value).toBe('45');
      });

      it('of the number that the reader is writing leaves nothing to send', async () => {
        await openFor();
        await write('Домат', '50.0');
        await readAt(2, { tomato: 50 });
        expect(fieldOf('Домат').value).toBe('50.0');
        await leave('Домат');
        http.expectNone('/api/crops/tomato/wish');
        expect(fieldOf('Домат').value).toBe('50');
      });

      describe('while a text that is no wish stands in the field', () => {
        const openWithWrong = async (): Promise<void> => {
          await openFor();
          await writeAndLeave('Домат', 'много');
          await readAt(2, { tomato: 50 });
        };

        it('leaves the text and its words, also when the reader only comes back and goes', async () => {
          await openWithWrong();
          fieldOf('Домат').focus();
          await pass(0);
          expect(fieldOf('Домат').value).toBe('много');
          expect(wordsOf('Домат')).toBe(HOW);
          await leave('Домат');
          expect(fieldOf('Домат').value).toBe('много');
          expect(wordsOf('Домат')).toBe(HOW);
        });

        it.each<[string, (name: string) => Promise<void>]>([
          ['leaving the field', leave],
          ['Enter', enter],
        ])('lets the number of before be written again with %s', async (_, end) => {
          await openWithWrong();
          await write('Домат', '60');
          await end('Домат');
          const request = wishFor('tomato');
          expect(request.request.body).toEqual({ kg: 60 });
          expect(fieldOf('Домат').value).toBe('60');
          expect(wordsOf('Домат')).toBe('');
          request.flush({ number: 3 });
        });

        it('sends nothing when the reader corrects it to the number of the garden', async () => {
          await openWithWrong();
          await writeAndLeave('Домат', '50');
          expect(fieldOf('Домат').value).toBe('50');
          expect(wordsOf('Домат')).toBe('');
        });

        it('lets the number of before be written also when the reader never left the field', async () => {
          await openFor();
          await write('Домат', 'много');
          await enter('Домат');
          await readAt(2, { tomato: 50 });
          expect(fieldOf('Домат').value).toBe('много');
          await write('Домат', '60');
          await enter('Домат');
          expect(wishFor('tomato').request.body).toEqual({ kg: 60 });
        });
      });

      it('of a visitor who is no owner any more takes the field and „Върни“ away', async () => {
        await openWithSaved();
        await readAt(2, { tomato: 45 }, false);
        expect(page.querySelectorAll('.crop input')).toHaveLength(0);
        expect(textsOf('.lines button')).toEqual([]);
        expect(linesOf('Домат')[1]).toBe('искаме 45 кг, с 11 кг повече');
      });

      it('of a visitor who is no owner any more forgets what was being written', async () => {
        await openFor();
        await write('Домат', '4');
        await readAt(2, {}, false);
        await readAt(3, { tomato: 50 });
        expect(fieldOf('Домат').value).toBe('50');
      });

      it('of a visitor who is no owner any more leaves nothing to send on the way out', async () => {
        await openFor();
        await write('Домат', '4');
        await readAt(2, {}, false);
        await harness.navigateByUrl('/notes');
        http.expectNone('/api/crops/tomato/wish');
      });

      describe('of a visitor who is no owner any more shows the wish of the garden', () => {
        const ofGarden = [
          '17 корена, около 56 кг',
          'искаме 60 кг, стига',
          'на седмица, докато се бере: около 3,2 кг, искаме 3,4 кг',
        ];

        it('while a wish waits for its answer, and after it is refused', async () => {
          await openFor();
          await writeAndLeave('Домат', '45');
          const request = wishFor('tomato');
          await readAt(1, {}, false);
          expect(page.querySelectorAll('.crop input')).toHaveLength(0);
          expect(linesOf('Домат')).toEqual(ofGarden);

          request.flush({ error: 'forbidden' }, { status: 403, statusText: 'No' });
          await answerAt(1, {}, false);
          expect(linesOf('Домат')).toEqual(ofGarden);
        });

        it('while a wish for nothing waits for its answer', async () => {
          await openFor();
          await writeAndLeave('Домат', '');
          const request = wishFor('tomato');
          await readAt(1, {}, false);
          expect(linesOf('Домат')).toEqual(ofGarden);
          request.flush({ number: 2 });
        });

        it('while an undo waits for its answer, and after it failed', async () => {
          await openWithSaved();
          await pressUndo('Домат');
          const request = undoRequest(2);
          await readAt(3, { tomato: 60 }, false);
          expect(linesOf('Домат')).toEqual(ofGarden);
          await lose(request);
          expect(linesOf('Домат')).toEqual(ofGarden);
        });
      });
    });
  });

  it('has no field and no „Върни“ for a visitor who is no owner', async () => {
    await openEmpty('/crops');
    http
      .expectOne('/api/garden')
      .flush({ garden, version: 1, visitor: { name: 'Гост', owner: false } });
    await pass(0);
    expect(page.querySelectorAll('.crop input')).toHaveLength(0);
    expect(textsOf('.lines button')).toEqual([]);
    expect(linesOf('Домат')[1]).toBe('искаме 60 кг, стига');
    await press('Домат');
    expect(textsOf('.planting .roots')[0]).toBe('10 корена, около 30 кг');
    expect(page.querySelectorAll('.planting button')).toHaveLength(0);
  });

  it('stands third among the pages, and every way keeps the day and the bed', async () => {
    await open('/crops?day=2027-04-12&bed=crate-1');
    const ways = [...page.querySelectorAll('app-site-nav a')];
    expect(ways.map(plain)).toEqual([
      'Карта',
      'Календар',
      'Зеленчуци',
      'Записки',
      'Дневник',
      'Чат',
    ]);
    expect(textsOf('app-site-nav [aria-current="page"]')).toEqual(['Зеленчуци']);
    expect(ways.map((way) => way.getAttribute('href'))).toEqual([
      '/?day=2027-04-12&bed=crate-1',
      '/calendar?day=2027-04-12&bed=crate-1',
      '/crops?day=2027-04-12&bed=crate-1',
      '/notes?day=2027-04-12&bed=crate-1',
      '/journal?day=2027-04-12&bed=crate-1',
      '/chat?day=2027-04-12&bed=crate-1',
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
