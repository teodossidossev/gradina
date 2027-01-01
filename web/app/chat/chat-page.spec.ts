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
import type { ChatChange, ChatQuestion } from '../../../shared/chat.ts';
import type { Garden, JournalEntry } from '../../../shared/garden.ts';
import sample from '../../../samples/garden.json';
import { routes } from '../app.routes';
import { EVENT_SOURCE } from '../garden/garden-data';
import { TODAY } from '../garden/words';

const FAILED = 'Помощникът не успя да отговори.';
const INTERRUPTED = 'Сайтът се рестартира, преди да дойде отговорът.';
const NEW_CONVERSATION = 'Помощникът започна нов разговор и не помни казаното дотук.';
const NOT_SENT = 'Въпросът не се изпрати. Опитай пак.';
const NOT_READ = 'Разговорът не се зареди.';

const asked = (number: number, more: Partial<ChatQuestion> = {}): ChatQuestion => ({
  number,
  at: '2027-04-15T09:30:00.000Z',
  question: `Въпрос ${number}`,
  assistant: 'codex',
  state: 'waiting',
  answer: null,
  newConversation: false,
  changes: [],
  reason: null,
  ...more,
});
const answered = (number: number, answer = `Отговор ${number}`, more: Partial<ChatQuestion> = {}) =>
  asked(number, { state: 'answered', answer, ...more });
const changed = (number: number, undone = false): ChatChange => ({
  number,
  summary: `Промяна ${number}.`,
  undone,
});

// The names of two photos on the server.
const LEAF = `${'a'.repeat(64)}.jpg`;
const FRUIT = `${'b'.repeat(64)}.jpg`;

// The sample with its first entry changed: by itself it is „tomato-blight“ of 15 June, without photos.
const withEntry = (fields: Partial<JournalEntry> = {}): Garden => {
  const garden = sample as Garden;
  const [first, ...others] = garden.journal;
  const photographed = { day: '2027-06-28', photos: [LEAF, FRUIT] };
  return { ...garden, journal: [{ ...first!, ...photographed, ...fields }, ...others] };
};

describe('ChatPage', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;
  let page: HTMLElement;
  // The line on which the server tells of changes.
  let line: EventTarget;
  // Where the page has scrolled to.
  let moves: unknown[];

  beforeEach(() => {
    vi.useFakeTimers();
    line = new EventTarget();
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

  // The garden answers here, unless the test does it, and the conversation is still to be read.
  async function openEmpty({
    url = '/chat',
    hasGarden = true,
    isAnswered = true,
    garden = sample as Garden,
  } = {}): Promise<void> {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter(routes),
        provideLocationMocks(),
        {
          provide: EVENT_SOURCE,
          useValue: () => Object.assign(line, { close: () => undefined }),
        },
        { provide: TODAY, useValue: () => '2027-06-28' },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create(url);
    page = harness.routeNativeElement as HTMLElement;
    if (isAnswered) {
      answerGarden(hasGarden, 1, garden);
    }
    await pass(0);
  }

  async function open(questions: ChatQuestion[], owner = true): Promise<void> {
    await openEmpty();
    await tell(questions, owner);
  }

  function answerGarden(isThere: boolean, version = 1, garden = sample as Garden): void {
    const request = http.expectOne('/api/garden');
    if (isThere) {
      request.flush({ garden, version, visitor: { name: 'Гост', owner: false } });
    } else {
      request.flush({ error: 'no_garden' }, { status: 404, statusText: 'No' });
    }
  }

  async function pass(ms: number): Promise<void> {
    await vi.advanceTimersByTimeAsync(ms);
    harness.detectChanges();
  }

  // The one that is still wanted: a newer one takes the place of the one before it.
  function reading(): TestRequest {
    const wanted = http
      .match({ method: 'GET', url: '/api/chat' })
      .filter(({ cancelled }) => !cancelled);
    expect(wanted).toHaveLength(1);
    return wanted[0]!;
  }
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
  // The changes of a question, each with what stands beside it.
  const lines = (row = 0): string[] =>
    [...rows()[row]!.querySelectorAll('.changes li')].map((change) =>
      [...change.children].map(plain).join(' '),
    );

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

  describe('the sentence that only the last questions are here', () => {
    const ONLY_THE_LAST = 'Тук са последните 50 въпроса.';
    const many = (count: number): ChatQuestion[] =>
      Array.from({ length: count }, (_, index) => answered(index + 1));

    it('is not there with 49 questions, and comes with the fiftieth', async () => {
      await open(many(49));
      expect(words()).not.toContain('последните');
      await write('Въпрос 50');
      await press('Попитай');
      sending().flush(answered(50));
      await pass(0);
      expect(words()).toContain(ONLY_THE_LAST);
    });

    it('stands above the first of 50 questions', async () => {
      await open(many(50));
      expect(plain(rows()[0]!.previousElementSibling!)).toBe(ONLY_THE_LAST);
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
      await tell([]);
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

    it('has a field that tells the keyboard of a phone that Enter sends', async () => {
      await open([]);
      expect(field()!.getAttribute('enterkeyhint')).toBe('send');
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

    describe('says when it was asked', () => {
      // Neither the zone of the server's times nor the one of whoever runs the tests.
      beforeEach(() => vi.stubEnv('TZ', 'Asia/Kolkata'));
      afterEach(() => vi.unstubAllEnvs());

      const times = (): string[] => textsOf('.exchange time');

      it('by the clock of the browser, and with the whole moment for a program', async () => {
        await open([answered(1, 'Да.', { at: '2027-06-28T08:50:00.000Z' })]);
        expect(times()).toEqual(['28 юни, 14:20']);
        expect(page.querySelector('time')!.dateTime).toBe('2027-06-28T08:50:00.000Z');
        expect(textsOf('h2')).toEqual(['Въпрос 1']);
      });

      it('with the year when it is another one', async () => {
        await open([answered(1, 'Да.', { at: '2026-06-28T08:50:00.000Z' })]);
        expect(times()).toEqual(['28 юни 2026, 14:20']);
      });

      it('in the year of the browser when that has begun and the one of the server has not', async () => {
        await open([
          answered(1, 'Да.', { at: '2026-12-31T18:29:59.999Z' }),
          answered(2, 'Да.', { at: '2026-12-31T18:30:00.000Z' }),
        ]);
        expect(times()).toEqual(['31 декември 2026, 23:59', '1 януари, 00:00']);
      });

      it('while it waits', async () => {
        await open([asked(1, { at: '2027-06-28T03:35:00.000Z' })]);
        expect(times()).toEqual(['28 юни, 09:05']);
        expect(words()).toContain('Мисли…');
      });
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

  describe('a question about an entry of the journal', () => {
    const ABOUT = '/chat?day=2027-04-12&bed=crate-1&entry=tomato-blight';
    const ORDINARY = '/chat?day=2027-04-12&bed=crate-1';
    const NOTHING = { words: [], photos: [] };

    const address = (): string => TestBed.inject(Router).url;
    // What the page says above the field, and the photos there.
    const above = () => ({
      words: textsOf('form [role="group"] p'),
      photos: [...page.querySelectorAll<HTMLImageElement>('form img')].map((one) => [
        one.getAttribute('src'),
        one.alt.replace(/\s+/g, ' '),
      ]),
    });
    const OF_JUNE = {
      words: ['За записа от 28 юни'],
      photos: [
        [`/api/photos/${LEAF}`, 'Снимка 1 от 28 юни'],
        [`/api/photos/${FRUIT}`, 'Снимка 2 от 28 юни'],
      ],
    };

    async function openAbout(garden = withEntry(), questions: ChatQuestion[] = []): Promise<void> {
      await openEmpty({ url: ABOUT, garden });
      await tell(questions);
    }

    async function ask(text = 'Какво е това?'): Promise<TestRequest> {
      await write(text);
      await press('Попитай');
      return sending();
    }

    it('has the day and the photos of the entry above an empty field, and is sent with its id', async () => {
      await openAbout();
      expect(above()).toEqual(OF_JUNE);
      expect(field()!.value).toBe('');
      const request = await ask();
      expect(request.request.body).toEqual({ question: 'Какво е това?', entry: 'tomato-blight' });
      expect(address()).toBe(ABOUT);
      request.flush(answered(1, 'Мана.', { question: 'Какво е това?', entry: 'tomato-blight' }));
      await pass(0);
      expect(address()).toBe(ORDINARY);
      expect(above()).toEqual(NOTHING);

      expect((await ask('А после?')).request.body).toEqual({ question: 'А после?' });
    });

    it('says the year of an entry of another year', async () => {
      await openAbout(withEntry({ day: '2026-06-28' }));
      expect(above().words).toEqual(['За записа от 28 юни 2026']);
    });

    it('has only the day of an entry without photos', async () => {
      await openAbout(sample as Garden);
      expect(above()).toEqual({ words: ['За записа от 15 юни'], photos: [] });
      expect(page.querySelector('form ul')).toBeNull();
    });

    it('is an ordinary one after „Без записа“, and what was written stays', async () => {
      await openAbout();
      await write('Кога садя?');
      buttonOf('Без записа')!.focus();
      await press('Без записа');
      expect(above()).toEqual(NOTHING);
      expect(buttonOf('Без записа')).toBeUndefined();
      expect(address()).toBe(ORDINARY);
      // The button is gone, and the keyboard goes on from the field.
      expect(document.activeElement).toBe(field());
      await press('Попитай');
      expect(sending().request.body).toEqual({ question: 'Кога садя?' });
    });

    it('is an ordinary one when the garden has no such entry', async () => {
      await openAbout({ ...withEntry(), journal: [] });
      expect(above()).toEqual(NOTHING);
      expect(buttonOf('Без записа')).toBeUndefined();
      expect((await ask()).request.body).toEqual({ question: 'Какво е това?' });
    });

    it('is not for a visitor who may not ask', async () => {
      await openEmpty({ url: ABOUT, garden: withEntry() });
      await tell([], false);
      expect(words()).not.toContain('За записа');
    });

    it('cannot be sent before the garden tells whether it has the entry', async () => {
      await openEmpty({ url: ABOUT, isAnswered: false });
      await tell([]);
      expect(above()).toEqual({ words: ['Зареждам записа…'], photos: [] });
      await write('Какво е това?');
      expect(buttonOf('Попитай')!.disabled).toBe(true);
      await pressKey({ key: 'Enter' });
      http.expectNone({ method: 'POST', url: '/api/chat' });

      answerGarden(true, 1, withEntry());
      await pass(0);
      await tell([]);
      expect(above()).toEqual(OF_JUNE);
      await press('Попитай');
      expect(sending().request.body).toEqual({ question: 'Какво е това?', entry: 'tomato-blight' });
    });

    describe('when the garden cannot be read', () => {
      beforeEach(async () => {
        await openEmpty({ url: ABOUT, isAnswered: false });
        await tell([]);
        await lose(http.expectOne('/api/garden'));
        await write('Какво е това?');
      });

      it('does not lose its entry in silence: the page says so and tries again', async () => {
        expect(above()).toEqual({ words: ['Записът не се зареди.'], photos: [] });
        expect(buttonOf('Попитай')!.disabled).toBe(true);
        await press('Опитай пак');
        expect(above().words).toEqual(['Зареждам записа…']);
        answerGarden(true, 1, withEntry());
        await pass(0);
        await tell([]);
        expect(above()).toEqual(OF_JUNE);
        expect(buttonOf('Опитай пак')).toBeUndefined();
        await press('Попитай');
        expect(sending().request.body).toEqual({
          question: 'Какво е това?',
          entry: 'tomato-blight',
        });
      });

      it('is an ordinary one after „Без записа“', async () => {
        await press('Без записа');
        expect(above()).toEqual(NOTHING);
        await press('Попитай');
        expect(sending().request.body).toEqual({ question: 'Какво е това?' });
      });
    });

    it('is not kept after the refusal no_entry, and the page says so', async () => {
      await openAbout();
      await refuse(await ask(), 400, 'no_entry');
      noReading();
      expect(refusals()).toEqual([NOT_SENT]);
      expect(field()!.value).toBe('Какво е това?');
      expect(buttonOf('Попитай')!.disabled).toBe(false);
      expect(address()).toBe(ABOUT);
    });

    it('takes the entry out of the address also when only the conversation tells that it is kept', async () => {
      await openAbout();
      await lose(await ask());
      expect(address()).toBe(ABOUT);
      await tell([answered(1, 'Мана.', { question: 'Какво е това?', entry: 'tomato-blight' })]);
      await pass(0);
      expect(address()).toBe(ORDINARY);
    });

    it('keeps the entry for the next try when the conversation has it not', async () => {
      await openAbout();
      await lose(await ask());
      await tell([]);
      expect(refusals()).toEqual([NOT_SENT]);
      expect((await ask()).request.body).toEqual({
        question: 'Какво е това?',
        entry: 'tomato-blight',
      });
    });

    // The links between the words of a question and its answer, each with where it leads.
    const links = (): (string | null)[][] =>
      rows().map((row) =>
        [...row.querySelectorAll('a')].flatMap((link) => [plain(link), link.getAttribute('href')]),
      );
    const TO_JUNE = ['Записът от 28 юни', '/journal?day=2027-04-12&bed=crate-1&year=2027'];

    it('has a link to the year of its entry in the conversation, and one about none has not', async () => {
      const about = { entry: 'tomato-blight' };
      await openAbout(withEntry(), [answered(1, 'Мана.', about), answered(2), asked(3, about)]);
      expect(links()).toEqual([TO_JUNE, [], TO_JUNE]);
      const [words, link] = [rows()[0]!.querySelector('h2')!, rows()[0]!.querySelector('a')!];
      expect(words.nextElementSibling!.contains(link)).toBe(true);
    });

    it('has the link also for a visitor who may not ask', async () => {
      await openEmpty({ url: ORDINARY, garden: withEntry() });
      await tell([answered(1, 'Мана.', { entry: 'tomato-blight' })], false);
      expect(links()).toEqual([TO_JUNE]);
    });

    it('has a link to another year with that year in its words', async () => {
      await openAbout(withEntry({ day: '2026-06-28' }), [
        answered(1, 'Мана.', { entry: 'tomato-blight' }),
      ]);
      expect(links()).toEqual([
        ['Записът от 28 юни 2026', '/journal?day=2027-04-12&bed=crate-1&year=2026'],
      ]);
    });

    it('has no link when the garden has the entry no more', async () => {
      await openAbout(withEntry(), [answered(1, 'Мана.', { entry: 'gone' })]);
      expect(links()).toEqual([[]]);
    });

    it('is sent with the same entry by „Попитай пак“, which leaves the one above the field', async () => {
      const failed = asked(1, { state: 'failed', entry: 'pepper-picking' });
      await openAbout(withEntry(), [failed]);
      await press('Попитай пак');
      const request = sending();
      expect(request.request.body).toEqual({ question: 'Въпрос 1', entry: 'pepper-picking' });
      request.flush(asked(2, { question: 'Въпрос 1', entry: 'pepper-picking' }));
      await pass(0);
      expect(above()).toEqual(OF_JUNE);
      expect(address()).toBe(ABOUT);
    });

    it('is sent without an entry by „Попитай пак“ when it had none, whatever stands above the field', async () => {
      await openAbout(withEntry(), [asked(1, { state: 'failed' })]);
      await press('Попитай пак');
      expect(sending().request.body).toEqual({ question: 'Въпрос 1' });
    });

    it('has its field in view: the page goes to its end once the garden is there too', async () => {
      await openEmpty({ url: ABOUT, isAnswered: false });
      await tell([answered(1)]);
      expect(moves).toEqual([]);
      answerGarden(true, 1, withEntry());
      await pass(0);
      expect(moves).toHaveLength(1);
      await tell([answered(1)]);
      expect(moves).toHaveLength(1);
    });
  });

  describe('the changes of a question', () => {
    const undoing = (number: number): TestRequest =>
      http.expectOne({ method: 'POST', url: `/api/changes/${number}/undo` });
    const noUndoing = (): void =>
      http.expectNone(({ method, url }) => method === 'POST' && url.endsWith('/undo'));
    const buttons = (): HTMLButtonElement[] => [
      ...page.querySelectorAll<HTMLButtonElement>('.changes button'),
    ];

    const TOO_LATE = 'След тази промяна същото е променяно пак, затова тя не може да се върне.';
    const NOT_UNDONE = 'Не се върна. Опитай пак.';
    const two = (isFirstUndone = false, isSecondUndone = false): ChatQuestion =>
      answered(1, 'Готово.', { changes: [changed(4, isFirstUndone), changed(7, isSecondUndone)] });

    async function pressUndo(index: number): Promise<void> {
      buttons()[index]!.click();
      await pass(0);
    }

    async function refuseUndo(number: number, text: string): Promise<void> {
      undoing(number).flush({ error: 'refused', text }, { status: 409, statusText: 'No' });
      await pass(0);
    }

    it('stand under it in their order, whatever has become of it', async () => {
      const changes = [changed(4), changed(7)];
      await open([
        answered(1, 'Готово.', { changes }),
        asked(2, { state: 'failed', changes: [changed(8)] }),
        asked(3, { state: 'interrupted', changes: [changed(9)] }),
        asked(4, { changes: [changed(10)] }),
      ]);
      expect(rows().map((_, row) => lines(row))).toEqual([
        ['Промяна 4. Върни', 'Промяна 7. Върни'],
        ['Промяна 8. Върни'],
        ['Промяна 9. Върни'],
        ['Промяна 10. Върни'],
      ]);
      const [answer, below] = [page.querySelector('.text')!, page.querySelector('.changes')!];
      expect(answer.compareDocumentPosition(below)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it('are no list where there are none', async () => {
      await open([answered(1)]);
      expect(page.querySelector('.changes')).toBeNull();
    });

    it('each have a button that tells a screen reader which one it takes back', async () => {
      await open([two()]);
      expect(buttons().map((button) => button.getAttribute('aria-label'))).toEqual([
        'Върни: Промяна 4.',
        'Върни: Промяна 7.',
      ]);
    });

    it('have no button for another visitor, who sees what is taken back', async () => {
      await open([two(true)], false);
      expect(lines()).toEqual(['Промяна 4. Върнато', 'Промяна 7.']);
      expect(buttons()).toEqual([]);
    });

    it('have their button also when the garden itself was taken back', async () => {
      await openEmpty({ hasGarden: false });
      await tell([two()]);
      expect(lines()).toEqual(['Промяна 4. Върни', 'Промяна 7. Върни']);
    });

    it('are taken back with one press, and „Върнато“ comes in the place of „Върни“', async () => {
      await open([two()]);
      buttons()[0]!.focus();
      await pressUndo(0);
      const request = undoing(4);
      expect(request.request.body).toEqual({});
      expect(buttons().map(({ disabled }) => disabled)).toEqual([true, false]);
      // The keyboard stays at the change whose button goes away.
      expect(plain(document.activeElement!)).toContain('Промяна 4.');
      await pressUndo(0);
      noUndoing();
      noReading();

      request.flush({ number: 8 });
      await pass(0);
      expect(lines()).toEqual(['Промяна 4. Върнато', 'Промяна 7. Върни']);
      await tell([two(true)]);
      expect(lines()).toEqual(['Промяна 4. Върнато', 'Промяна 7. Върни']);
      expect(buttons()[0]!.disabled).toBe(false);
      expect(refusals()).toEqual([]);
    });

    it('stay taken back when the reading after it fails', async () => {
      await open([two()]);
      await pressUndo(0);
      undoing(4).flush({ number: 8 });
      await pass(0);
      await lose(reading());
      expect(lines()).toEqual(['Промяна 4. Върнато', 'Промяна 7. Върни']);
    });

    it('say the refusal of the server beside their button, and keep it over the readings', async () => {
      await open([two()]);
      await pressUndo(0);
      await refuseUndo(4, TOO_LATE);
      expect(buttons()[0]!.disabled).toBe(false);
      await tell([two()]);
      const refused = [`Промяна 4. Върни ${TOO_LATE}`, 'Промяна 7. Върни'];
      expect(lines()).toEqual(refused);
      await becomeVisible();
      await tell([two(), answered(2)]);
      expect(lines()).toEqual(refused);
    });

    it('lose the text of a refusal at the next press', async () => {
      await open([two()]);
      await pressUndo(0);
      await refuseUndo(4, TOO_LATE);
      await tell([two()]);
      await pressUndo(1);
      expect(lines()[0]).toContain(TOO_LATE);
      undoing(7).flush({ number: 8 });
      await pass(0);
      await tell([two(false, true)]);
      expect(lines()).toEqual([`Промяна 4. Върни ${TOO_LATE}`, 'Промяна 7. Върнато']);

      await pressUndo(0);
      expect(lines()[0]).toBe('Промяна 4. Върни');
      undoing(4).flush({ number: 9 });
      await pass(0);
      await tell([two(true, true)]);
    });

    it('lose the text of a refusal for good when the change is taken back elsewhere', async () => {
      await open([two()]);
      await pressUndo(0);
      await refuseUndo(4, TOO_LATE);
      await tell([two(true)]);
      expect(lines()[0]).toBe('Промяна 4. Върнато');
      // It is in force again after an undo of that undo.
      await becomeVisible();
      await tell([two()]);
      expect(lines()[0]).toBe('Промяна 4. Върни');
    });

    for (const [failure, fail] of [
      ['is lost', (request: TestRequest) => request.error(new ProgressEvent('error'))],
      [
        'is a refusal without a text',
        (request: TestRequest) =>
          request.flush({ error: 'not_found' }, { status: 404, statusText: 'No' }),
      ],
      [
        'is no JSON',
        (request: TestRequest) => request.flush('Bad gateway', { status: 502, statusText: 'No' }),
      ],
      ['does not come', () => vi.advanceTimersByTime(15_000)],
    ] as const) {
      it(`ask for another try when the answer ${failure}`, async () => {
        await open([two()]);
        await pressUndo(0);
        fail(undoing(4));
        await pass(0);
        await tell([two()]);
        expect(lines()).toEqual([`Промяна 4. Върни ${NOT_UNDONE}`, 'Промяна 7. Върни']);
        expect(buttons()[0]!.disabled).toBe(false);
      });
    }

    it('are taken back also when the answer was lost and the conversation says so', async () => {
      await open([two()]);
      await pressUndo(0);
      await lose(undoing(4));
      await tell([two(true)]);
      expect(lines()).toEqual(['Промяна 4. Върнато', 'Промяна 7. Върни']);
    });

    it('are not read again when the page was left before the answer', async () => {
      await open([two()]);
      await pressUndo(0);
      const request = undoing(4);
      await TestBed.inject(Router).navigateByUrl('/notes');
      request.flush({ number: 8 });
      await pass(0);
      noReading();
    });
  });

  describe('a failure', () => {
    const LOGIN_OF_CODEX =
      'Входът на Codex е изтекъл. На компютъра, на който върви сайтът, отвори терминал и напиши codex login.';
    const LOGIN_OF_CLAUDE =
      'Входът на Claude е изтекъл. На компютъра, на който върви сайтът, отвори терминал, напиши claude и после /login.';
    for (const [assistant, reason, told] of [
      ['codex', 'missing', 'Програмата Codex липсва на компютъра, на който върви сайтът.'],
      ['codex', 'login', LOGIN_OF_CODEX],
      ['codex', 'limit', 'Лимитът на Codex свърши. Попитай пак, когато се поднови.'],
      ['codex', 'other', FAILED],
      ['claude', 'missing', 'Програмата Claude липсва на компютъра, на който върви сайтът.'],
      ['claude', 'login', LOGIN_OF_CLAUDE],
      ['claude', 'limit', 'Лимитът на Claude свърши. Попитай пак, когато се поднови.'],
      ['claude', 'other', FAILED],
    ] as const) {
      it(`has the words of its reason, on the page and for a screen reader: ${reason} of ${assistant}`, async () => {
        await open([asked(1, { assistant })]);
        await pass(2000);
        await tell([asked(1, { assistant, state: 'failed', reason })]);
        expect(textsOf('p', rows()[0])).toEqual([`${told} Попитай пак`]);
        expect(textsOf('.visually-hidden[role="status"]')).toEqual([told]);
      });
    }

    it('names the assistant that was asked, also when another one was asked after it', async () => {
      await open([
        asked(1, { assistant: 'codex', state: 'failed', reason: 'missing' }),
        asked(2, { assistant: 'claude', state: 'failed', reason: 'missing' }),
      ]);
      expect(rows().map((row) => /Codex|Claude/.exec(plain(row))?.[0])).toEqual([
        'Codex',
        'Claude',
      ]);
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
    it('does not wait for the garden when the address has no entry', async () => {
      await openEmpty({ isAnswered: false });
      await tell([answered(1)]);
      expect(moves).toHaveLength(1);
      answerGarden(true);
      await pass(0);
      await tell([answered(1)]);
      expect(moves).toHaveLength(1);
    });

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

    it('come after a new version of the garden, and not after the same one', async () => {
      await open([answered(1, 'Готово.', { changes: [changed(4)] })]);
      line.dispatchEvent(new Event('change'));
      answerGarden(true, 5);
      await pass(0);
      await tell([answered(1, 'Готово.', { changes: [changed(4, true)] })]);
      expect(lines()).toEqual(['Промяна 4. Върнато']);

      // As after a tick, which has no number.
      line.dispatchEvent(new Event('change'));
      answerGarden(true, 5);
      await pass(0);
      noReading();
    });

    it('come after the first garden too, which may be newer than the conversation', async () => {
      await openEmpty({ isAnswered: false });
      await tell([answered(1, 'Готово.', { changes: [changed(4)] })]);
      answerGarden(true, 5);
      await pass(0);
      await tell([answered(1, 'Готово.', { changes: [changed(4, true)] })]);
      expect(lines()).toEqual(['Промяна 4. Върнато']);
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
      '/journal?day=2027-04-12&bed=crate-1',
      '/chat?day=2027-04-12&bed=crate-1',
    ]);
  });
});
