import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  type TestRequest,
} from '@angular/common/http/testing';
import { provideLocationMocks } from '@angular/common/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { ChatQuestion } from '../../../shared/chat.ts';
import sample from '../../../samples/garden.json';
import { routes } from '../app.routes';
import { EVENT_SOURCE } from '../garden/garden-data';

const FAILED = 'Помощникът не успя да отговори.';
const INTERRUPTED = 'Сайтът се рестартира, преди да дойде отговорът.';
const NEW_CONVERSATION = 'Помощникът започна нов разговор и не помни казаното дотук.';
const NOT_SENT = 'Въпросът не се изпрати. Опитай пак.';
const NOT_READ = 'Разговорът не се зареди.';

const asked = (number: number, more: Partial<ChatQuestion> = {}): ChatQuestion => ({
  number,
  at: '2027-04-15T09:30:00.000Z',
  question: `Въпрос ${number}`,
  state: 'waiting',
  answer: null,
  newConversation: false,
  ...more,
});
const answered = (number: number, answer = `Отговор ${number}`, more: Partial<ChatQuestion> = {}) =>
  asked(number, { state: 'answered', answer, ...more });

describe('ChatPage', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;
  let page: HTMLElement;
  // Where the page has scrolled to.
  let moves: unknown[];

  beforeEach(() => {
    vi.useFakeTimers();
    moves = [];
    // jsdom has no layout and so no such function.
    vi.spyOn(window, 'scrollTo').mockImplementation((...where: unknown[]) => {
      moves.push(where);
    });
  });

  afterEach(() => {
    http.verify();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  // The garden answers here, and the conversation is still to be read.
  async function openEmpty({ url = '/chat', hasGarden = true } = {}): Promise<void> {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter(routes),
        provideLocationMocks(),
        {
          provide: EVENT_SOURCE,
          useValue: () => Object.assign(new EventTarget(), { close: () => undefined }),
        },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create(url);
    page = harness.routeNativeElement as HTMLElement;
    answerGarden(hasGarden);
    await pass(0);
  }

  async function open(questions: ChatQuestion[], owner = true): Promise<void> {
    await openEmpty();
    await tell(questions, owner);
  }

  function answerGarden(isThere: boolean): void {
    const request = http.expectOne('/api/garden');
    if (isThere) {
      request.flush({ garden: sample, version: 1, visitor: { name: 'Гост', owner: false } });
    } else {
      request.flush({ error: 'no_garden' }, { status: 404, statusText: 'No' });
    }
  }

  async function pass(ms: number): Promise<void> {
    await vi.advanceTimersByTimeAsync(ms);
    harness.detectChanges();
  }

  const reading = (): TestRequest => http.expectOne({ method: 'GET', url: '/api/chat' });
  const noReading = (): void => http.expectNone({ method: 'GET', url: '/api/chat' });
  const sending = (): TestRequest => http.expectOne({ method: 'POST', url: '/api/chat' });

  async function tell(questions: ChatQuestion[], owner = true): Promise<void> {
    reading().flush({ questions, owner });
    await pass(0);
  }

  async function lose(request: TestRequest): Promise<void> {
    request.error(new ProgressEvent('error'));
    await pass(0);
  }

  async function refuse(request: TestRequest, status: number, error: string): Promise<void> {
    request.flush({ error }, { status, statusText: 'No' });
    await pass(0);
  }

  const plain = (element: Element): string =>
    (element.textContent ?? '').replace(/\s+/g, ' ').trim();
  const textsOf = (selector: string, within: Element = page): string[] =>
    [...within.querySelectorAll(selector)].map(plain);
  const words = (): string => plain(page.querySelector('.content')!);
  const rows = (): Element[] => [...page.querySelectorAll('.exchange')];
  const field = (): HTMLTextAreaElement | null => page.querySelector('textarea');
  const buttonOf = (name: string): HTMLButtonElement | undefined =>
    [...page.querySelectorAll('button')].find((button) => plain(button) === name);
  const refusals = (): string[] => textsOf('[role="alert"]');

  async function write(text: string): Promise<void> {
    field()!.value = text;
    field()!.dispatchEvent(new Event('input'));
    await pass(0);
  }

  async function press(name: string): Promise<void> {
    buttonOf(name)!.click();
    await pass(0);
  }

  async function pressKey(options: KeyboardEventInit): Promise<boolean> {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...options });
    field()!.dispatchEvent(event);
    await pass(0);
    return event.defaultPrevented;
  }

  async function becomeVisible(): Promise<void> {
    document.dispatchEvent(new Event('visibilitychange'));
    await pass(0);
  }

  describe('who may ask', () => {
    it('is an owner, who has the field with its label and the button', async () => {
      await open([answered(1)]);
      expect(textsOf('label')).toEqual(['Твоят въпрос']);
      expect(page.querySelector('label')!.htmlFor).toBe(field()!.id);
      expect(textsOf('button')).toEqual(['Попитай']);
    });

    it('is no other visitor, who reads the same conversation', async () => {
      await open([answered(1), asked(2, { state: 'failed' })], false);
      expect(rows().map((row) => textsOf('h2', row)[0])).toEqual(['Въпрос 1', 'Въпрос 2']);
      expect(words()).toContain('Отговор 1');
      expect(words()).toContain(FAILED);
      expect(field()).toBeNull();
      expect(textsOf('button')).toEqual([]);
    });
  });

  describe('its words', () => {
    it('while the conversation is read', async () => {
      await openEmpty();
      expect(textsOf('h1')).toEqual(['Чат']);
      expect(textsOf('.content > .below > [role="status"]')[0]).toBe('Зареждам разговора…');
      expect(field()).toBeNull();
      await tell([]);
      expect(words()).not.toContain('Зареждам');
    });

    it('when it could not be read, with the way to try again', async () => {
      await openEmpty();
      await lose(reading());
      expect(words()).toContain(NOT_READ);
      expect(words()).not.toContain('Още няма въпроси.');
      await press('Опитай пак');
      expect(words()).toContain('Зареждам разговора…');
      await tell([answered(1)]);
      expect(words()).not.toContain(NOT_READ);
      expect(words()).toContain('Отговор 1');
    });

    it('when it could not be read again, and what was read before stays', async () => {
      await open([answered(1)]);
      await becomeVisible();
      await lose(reading());
      expect(words()).toContain(NOT_READ);
      expect(words()).toContain('Отговор 1');
      expect(field()).not.toBeNull();
    });

    it('when a reading has no answer for too long', async () => {
      await openEmpty();
      const request = reading();
      await pass(15_000);
      expect(request.cancelled).toBe(true);
      expect(words()).toContain(NOT_READ);
    });

    const EXAMPLE = 'Питай с твои думи, например: Какво да посея тази седмица?';

    it('when there are no questions, with an example for an owner', async () => {
      await open([]);
      expect(words()).toContain('Още няма въпроси.');
      expect(words()).toContain(EXAMPLE);
    });

    it('when there are no questions, without the example for another visitor', async () => {
      await open([], false);
      expect(words()).toContain('Още няма въпроси.');
      expect(words()).not.toContain(EXAMPLE);
    });

    it('when a question has no answer', async () => {
      await open([asked(1, { state: 'interrupted' }), asked(2, { state: 'failed' }), asked(3)]);
      expect(rows().map((row) => textsOf('p', row))).toEqual([[INTERRUPTED], [FAILED], ['Мисли…']]);
    });
  });

  describe('without a garden', () => {
    const NO_GARDEN = 'Тук още няма градина.Внася се с командата npm run garden -- import <файл>.';

    it('has the way in for an owner in the place of the field, below what was said', async () => {
      await openEmpty({ hasGarden: false });
      await tell([answered(1), asked(2, { state: 'failed' })]);
      expect(words()).toContain('Отговор 1');
      expect(words()).toContain(NO_GARDEN);
      expect(field()).toBeNull();
      expect(textsOf('button')).toEqual([]);
    });

    it('has only the conversation for another visitor', async () => {
      await openEmpty({ hasGarden: false });
      await tell([answered(1)], false);
      expect(words()).toContain('Отговор 1');
      expect(words()).not.toContain('Тук още няма градина.');
    });

    it('takes the field away when the server says so, without other words', async () => {
      await open([]);
      await write('Кога садя?');
      await press('Попитай');
      await refuse(sending(), 404, 'no_garden');
      answerGarden(false);
      await pass(0);
      expect(field()).toBeNull();
      expect(words()).toContain(NO_GARDEN);
      expect(refusals()).toEqual([]);
    });
  });

  describe('a question', () => {
    it('stands there as soon as it is kept, and „Мисли…“ gives way to the answer', async () => {
      await open([answered(1)]);
      await write('  Кога садя?\n');
      await press('Попитай');
      expect(rows()).toHaveLength(1);
      const request = sending();
      expect(request.request.body).toEqual({ question: 'Кога садя?' });
      const kept = asked(2, { question: 'Кога садя?' });
      request.flush(kept);
      await pass(0);
      expect(textsOf('h2')).toEqual(['Въпрос 1', 'Кога садя?']);
      expect(textsOf('p', rows()[1])).toEqual(['Мисли…']);
      expect(field()!.value).toBe('');

      await pass(2000);
      await tell([answered(1), { ...kept, state: 'answered', answer: 'През **май**.' }]);
      expect(words()).not.toContain('Мисли…');
      expect(textsOf('.text strong', rows()[1])).toEqual(['май']);
    });

    it('is sent with Enter, and Shift with Enter begins a new line', async () => {
      await open([]);
      await write('Кога садя?');
      expect(await pressKey({ key: 'Enter', shiftKey: true })).toBe(false);
      expect(await pressKey({ key: 'Enter', isComposing: true })).toBe(false);
      http.expectNone({ method: 'POST', url: '/api/chat' });
      expect(await pressKey({ key: 'Enter' })).toBe(true);
      sending().flush(asked(1));
      await pass(0);
      expect(textsOf('h2')).toEqual(['Въпрос 1']);
    });

    it('is not sent when it is empty', async () => {
      await open([]);
      expect(buttonOf('Попитай')!.disabled).toBe(true);
      await write(' \n ');
      expect(buttonOf('Попитай')!.disabled).toBe(true);
      await pressKey({ key: 'Enter' });
      http.expectNone({ method: 'POST', url: '/api/chat' });
      expect(refusals()).toEqual([]);
    });

    it('is not sent when it is too long, and the page says why', async () => {
      await open([]);
      await write('щ'.repeat(2000));
      expect(buttonOf('Попитай')!.disabled).toBe(false);
      await write('щ'.repeat(2001));
      expect(buttonOf('Попитай')!.disabled).toBe(true);
      await pressKey({ key: 'Enter' });
      http.expectNone({ method: 'POST', url: '/api/chat' });
      expect(refusals()).toEqual(['Въпросът може да има най-много 2000 знака.']);
    });

    it('can be written while another one waits, but not sent', async () => {
      await open([asked(1)]);
      await write('А после?');
      expect(buttonOf('Попитай')!.disabled).toBe(true);
      await pressKey({ key: 'Enter' });
      http.expectNone({ method: 'POST', url: '/api/chat' });
      await pass(2000);
      await tell([answered(1)]);
      expect(field()!.value).toBe('А после?');
      expect(buttonOf('Попитай')!.disabled).toBe(false);
    });

    it('is sent once, however often the button and Enter are pressed', async () => {
      await open([]);
      await write('Кога садя?');
      await press('Попитай');
      expect(buttonOf('Попитай')!.disabled).toBe(true);
      await pressKey({ key: 'Enter' });
      sending().flush(asked(1));
      await pass(0);
    });

    it('stays the last of fifty', async () => {
      await open(Array.from({ length: 50 }, (_, index) => answered(index + 1)));
      await write('Въпрос 51');
      await press('Попитай');
      sending().flush(asked(51));
      await pass(0);
      expect(rows()).toHaveLength(50);
      expect(textsOf('h2')[0]).toBe('Въпрос 2');
      expect(textsOf('h2').at(-1)).toBe('Въпрос 51');
    });

    it('is not covered by a reading that was asked for before it', async () => {
      await open([]);
      await write('Кога садя?');
      await press('Попитай');
      const request = sending();
      await becomeVisible();
      const old = reading();
      request.flush(asked(1));
      await pass(0);
      expect(old.cancelled).toBe(true);
      expect(rows()).toHaveLength(1);
      await pass(2000);
      await tell([answered(1)]);
    });
  });

  describe('„Попитай пак“', () => {
    it('stands only at the newest question, when that one has no answer', async () => {
      const older = [asked(1, { state: 'failed' }), asked(2, { state: 'interrupted' })];
      const buttonsWith = async (newest: ChatQuestion): Promise<string[][]> => {
        await becomeVisible();
        await tell([...older, newest]);
        return rows().map((row) => textsOf('button', row));
      };
      await open([]);
      expect(await buttonsWith(asked(3, { state: 'failed' }))).toEqual([[], [], ['Попитай пак']]);
      expect(await buttonsWith(asked(3, { state: 'interrupted' }))).toEqual([
        [],
        [],
        ['Попитай пак'],
      ]);
      expect(await buttonsWith(answered(3))).toEqual([[], [], []]);
      expect(await buttonsWith(asked(3))).toEqual([[], [], []]);
      await pass(2000);
      await tell([]);
    });

    it('sends the same words as a new question, and leaves the field alone', async () => {
      const failed = asked(1, { state: 'failed' });
      await open([failed]);
      await write('Друго');
      await press('Попитай пак');
      const request = sending();
      expect(request.request.body).toEqual({ question: 'Въпрос 1' });
      request.flush(asked(2, { question: 'Въпрос 1' }));
      await pass(0);
      expect(textsOf('h2')).toEqual(['Въпрос 1', 'Въпрос 1']);
      expect(rows().map((row) => textsOf('p', row))).toEqual([[FAILED], ['Мисли…']]);
      expect(field()!.value).toBe('Друго');
      // The button is gone, and the keyboard goes on from the new question.
      expect(document.activeElement).toBe(rows()[1]);
    });
  });

  describe('a question that is not sent', () => {
    async function send(before: ChatQuestion[] = []): Promise<TestRequest> {
      await open(before);
      await write('Кога садя?');
      await press('Попитай');
      return sending();
    }

    for (const [status, code] of [
      [403, 'forbidden'],
      [413, 'too_large'],
      [400, 'bad_request'],
      [503, 'closing'],
    ] as const) {
      it(`says so after the refusal ${code}, and keeps its text`, async () => {
        await refuse(await send(), status, code);
        noReading();
        expect(refusals()).toEqual([NOT_SENT]);
        expect(field()!.value).toBe('Кога садя?');
        expect(buttonOf('Попитай')!.disabled).toBe(false);

        // The words go with the next try.
        await press('Попитай');
        expect(refusals()).toEqual([]);
        sending().flush(asked(1));
        await pass(0);
      });
    }

    it('shows the question of somebody else that waits, and keeps the text without other words', async () => {
      await refuse(await send(), 409, 'busy');
      await tell([asked(1)]);
      expect(textsOf('p', rows()[0])).toEqual(['Мисли…']);
      expect(refusals()).toEqual([]);
      expect(field()!.value).toBe('Кога садя?');
    });

    it('looks for the question of somebody else again when the reading fails', async () => {
      await refuse(await send(), 409, 'busy');
      await lose(reading());
      expect(words()).toContain(NOT_READ);
      await pass(2000);
      await tell([asked(1)]);
      expect(words()).not.toContain(NOT_READ);
      expect(textsOf('p', rows()[0])).toEqual(['Мисли…']);
      expect(field()!.value).toBe('Кога садя?');
    });

    async function expectNoSending(): Promise<void> {
      expect(buttonOf('Попитай')!.disabled).toBe(true);
      await pressKey({ key: 'Enter' });
      http.expectNone({ method: 'POST', url: '/api/chat' });
    }

    it('cannot be sent again after the refusal busy before the conversation is read', async () => {
      await refuse(await send(), 409, 'busy');
      await expectNoSending();
      await write('Кога садя? И какво?');
      await expectNoSending();
      await tell([answered(1)]);
      expect(field()!.value).toBe('Кога садя? И какво?');
      expect(buttonOf('Попитай')!.disabled).toBe(false);
    });

    it('cannot be sent again after the refusal busy while the readings fail or a question waits', async () => {
      await refuse(await send(), 409, 'busy');
      await lose(reading());
      await expectNoSending();
      await pass(2000);
      await expectNoSending();
      await lose(reading());
      await expectNoSending();
      await pass(2000);
      await tell([asked(1)]);
      await expectNoSending();
      await pass(2000);
      await tell([answered(1)]);
      expect(field()!.value).toBe('Кога садя?');
      expect(buttonOf('Попитай')!.disabled).toBe(false);
    });

    it('counts as sent after an empty answer when the conversation has it', async () => {
      const request = await send();
      request.flush(null);
      await pass(0);
      await expectNoSending();
      await tell([asked(1, { question: 'Кога садя?' })]);
      expect(refusals()).toEqual([]);
      expect(field()!.value).toBe('');
      expect(textsOf('h2')).toEqual(['Кога садя?']);
      expect(textsOf('p', rows()[0])).toEqual(['Мисли…']);
    });

    it('counts as not sent after an empty answer when the conversation has it not', async () => {
      const request = await send([answered(1)]);
      request.flush(null);
      await pass(0);
      await tell([answered(1)]);
      expect(refusals()).toEqual([NOT_SENT]);
      expect(field()!.value).toBe('Кога садя?');
      expect(textsOf('h2')).toEqual(['Въпрос 1']);
      expect(buttonOf('Попитай')!.disabled).toBe(false);
    });

    it('keeps the text after another question of the same words that waits', async () => {
      await refuse(await send(), 409, 'busy');
      await tell([asked(1, { question: 'Кога садя?' })]);
      expect(refusals()).toEqual([]);
      expect(field()!.value).toBe('Кога садя?');
    });

    it('counts as sent without an answer when the conversation has it', async () => {
      await lose(await send([answered(1)]));
      expect(buttonOf('Попитай')!.disabled).toBe(true);
      await tell([answered(1), asked(2, { question: 'Кога садя?' })]);
      expect(refusals()).toEqual([]);
      expect(field()!.value).toBe('');
      expect(textsOf('h2')).toEqual(['Въпрос 1', 'Кога садя?']);
    });

    it('counts as sent after an answer that never came', async () => {
      await send();
      await pass(15_000);
      await tell([asked(1, { question: 'Кога садя?' })]);
      expect(field()!.value).toBe('');
    });

    it('counts as not sent without an answer when only an older question has its words', async () => {
      const older = answered(1, 'През май.', { question: 'Кога садя?' });
      await lose(await send([older]));
      await tell([older]);
      expect(refusals()).toEqual([NOT_SENT]);
      expect(field()!.value).toBe('Кога садя?');
    });

    it('counts as not sent when the new question has other words', async () => {
      await refuse(await send(), 500, 'internal');
      await tell([answered(1)]);
      expect(refusals()).toEqual([NOT_SENT]);
      expect(field()!.value).toBe('Кога садя?');
    });

    it('is found by a later reading when the one after the sending fails too', async () => {
      await lose(await send());
      await lose(reading());
      expect(refusals()).toEqual([NOT_SENT]);
      expect(words()).toContain(NOT_READ);
      // It may be waiting there already.
      await expectNoSending();
      await pass(2000);
      await tell([answered(1, 'През май.', { question: 'Кога садя?' })]);
      expect(refusals()).toEqual([]);
      expect(field()!.value).toBe('');
    });
  });

  describe('a new conversation', () => {
    it('is told at its question, also without an older answer on the page', async () => {
      await open([
        asked(51, { state: 'failed' }),
        answered(52, 'Да.', { newConversation: true }),
        answered(53),
      ]);
      expect(rows().map((row) => plain(row).includes(NEW_CONVERSATION))).toEqual([
        false,
        true,
        false,
      ]);
    });

    it('is not told when nothing is forgotten', async () => {
      await open([asked(1, { state: 'failed' }), answered(2)]);
      expect(words()).not.toContain(NEW_CONVERSATION);
    });
  });

  describe('an answer', () => {
    it('has its headings below the question', async () => {
      await open([answered(1, '## Сеитба\n\n### Срок\n\nМай.\n\n> ## Пример\n\n###### Дребно')]);
      expect(textsOf('h2')).toEqual(['Въпрос 1']);
      expect(textsOf('h3')).toEqual(['Сеитба']);
      expect(textsOf('h4')).toEqual(['Срок', 'Пример']);
      expect(textsOf('h6')).toEqual(['Дребно']);
      expect(page.querySelector('h3')!.hasAttribute('id')).toBe(false);
    });

    it('has a heading before its first part right below the question', async () => {
      await open([answered(1, '> ## Пример\n\nТекст.')]);
      expect(textsOf('h2')).toEqual(['Въпрос 1']);
      expect(textsOf('h3')).toEqual(['Пример']);
    });

    it('has HTML as text, also a heading', async () => {
      await open([answered(1, '<h2>Не</h2>\n\nТекст <img src=x onerror=alert(1)> `<h3>`')]);
      expect(textsOf('.text')[0]).toBe('<h2>Не</h2>Текст <img src=x onerror=alert(1)> <h3>');
      expect(page.querySelectorAll('.text :is(h2, h3, img)')).toHaveLength(0);
    });

    it('has a table in a frame, and links to a part on the address of the page', async () => {
      await openEmpty({ url: '/chat?day=2027-04-12&bed=crate-1' });
      await tell([answered(1, '| Леха | Кога |\n|-|-|\n| Каса | май |\n\n[Горе](#srok)')]);
      expect(page.querySelectorAll('.text .table table')).toHaveLength(1);
      expect(page.querySelector('.text a')!.getAttribute('href')).toBe(
        '/chat?day=2027-04-12&bed=crate-1#srok',
      );
    });

    it('is told to a screen reader when it comes, and takes no focus', async () => {
      await open([asked(1)]);
      const news = page.querySelector('.visually-hidden[role="status"]')!;
      field()!.focus();
      expect(plain(news)).toBe('');
      moves = [];
      await pass(2000);
      await tell([answered(1)]);
      expect(plain(news)).toBe('Отговорът дойде.');
      expect(document.activeElement).toBe(field());
      expect(moves).toEqual([]);
    });

    it('is told anew after another one, also when the next question waits already', async () => {
      await open([asked(1)]);
      await pass(2000);
      await tell([answered(1), asked(2)]);
      const news = page.querySelector('.visually-hidden[role="status"]')!;
      const first = news.firstElementChild!;
      expect(plain(first)).toBe('Отговорът дойде.');
      await pass(2000);
      await tell([answered(1), answered(2)]);
      expect(plain(news)).toBe('Отговорът дойде.');
      expect(news.firstElementChild).not.toBe(first);
    });

    it('is told also when its question is seen only together with it', async () => {
      await open([]);
      await write('Кога садя?');
      await press('Попитай');
      await lose(sending());
      await tell([answered(1, 'През май.', { question: 'Кога садя?' })]);
      expect(textsOf('.visually-hidden[role="status"]')).toEqual(['Отговорът дойде.']);
    });

    it('is no news when it was there from the beginning', async () => {
      await open([answered(1)]);
      expect(textsOf('.visually-hidden[role="status"]')).toEqual(['']);
    });
  });

  describe('its place', () => {
    it('is the end of the conversation when it opens and when the owner asks', async () => {
      await openEmpty();
      expect(moves).toEqual([]);
      await tell([answered(1)]);
      expect(moves).toHaveLength(1);
      await becomeVisible();
      await tell([answered(1), answered(2)]);
      expect(moves).toHaveLength(1);
      await write('Кога садя?');
      await press('Попитай');
      sending().flush(asked(3));
      await pass(0);
      expect(moves).toHaveLength(2);
    });
  });

  describe('the readings', () => {
    it('come every two seconds while a question waits, also after a failed one', async () => {
      await open([asked(1)]);
      await pass(1999);
      noReading();
      await pass(1);
      await tell([asked(1)]);
      await pass(2000);
      await lose(reading());
      expect(words()).toContain('Мисли…');
      await pass(2000);
      await tell([answered(1)]);
      expect(words()).not.toContain(NOT_READ);
      await pass(10_000);
      noReading();
    });

    it('come also for a visitor who may not ask', async () => {
      await open([asked(1)], false);
      await pass(2000);
      await tell([answered(1)], false);
      expect(words()).toContain('Отговор 1');
    });

    it('end when the page is left', async () => {
      await open([asked(1)]);
      await TestBed.inject(Router).navigateByUrl('/notes');
      await pass(10_000);
      await becomeVisible();
      noReading();
    });

    it('come when the page becomes visible again, and not when it is hidden', async () => {
      await open([answered(1)]);
      const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      await becomeVisible();
      noReading();
      visibility.mockReturnValue('visible');
      await becomeVisible();
      await tell([answered(1), answered(2)]);
      expect(rows()).toHaveLength(2);
    });
  });

  it('stands last among the pages, and every way keeps the day and the bed', async () => {
    await openEmpty({ url: '/chat?day=2027-04-12&bed=crate-1' });
    await tell([]);
    expect(textsOf('app-site-nav [aria-current="page"]')).toEqual(['Чат']);
    const ways = [...page.querySelectorAll('app-site-nav a')];
    expect(ways.map((way) => way.getAttribute('href'))).toEqual([
      '/?day=2027-04-12&bed=crate-1',
      '/calendar?day=2027-04-12&bed=crate-1',
      '/crops?day=2027-04-12&bed=crate-1',
      '/notes?day=2027-04-12&bed=crate-1',
      '/chat?day=2027-04-12&bed=crate-1',
    ]);
  });
});
