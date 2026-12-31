import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  type TestRequest,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { Garden } from '../../../shared/garden.ts';
import sample from '../../../samples/garden.json';
import { GardenChanges } from './garden-changes';
import { EVENT_SOURCE, GardenData } from './garden-data';

const garden = sample as Garden;

const NOT_SAVED = 'Не се записа. Опитай пак.';
const NOT_UNDONE = 'Не се върна. Опитай пак.';

const failures: [string, (request: TestRequest) => void][] = [
  ['does not reach the server', (request) => request.error(new ProgressEvent('error'))],
  ['is not found', (request) => refuse(request, 404, { error: 'not_found' })],
  ['breaks the server', (request) => refuse(request, 500, { error: 'internal' })],
  ['has no answer for 15 seconds', () => vi.advanceTimersByTime(15_000)],
];

function refuse(request: TestRequest, status: number, body: object): void {
  request.flush(body, { status, statusText: 'No' });
}

describe('GardenChanges', () => {
  let http: HttpTestingController;
  let line: EventTarget;
  let changes: GardenChanges;

  beforeEach(() => {
    vi.useFakeTimers();
    line = Object.assign(new EventTarget(), { close: () => undefined });
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: EVENT_SOURCE, useValue: () => line },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    changes = TestBed.inject(GardenChanges);
    answerGarden(1);
  });

  afterEach(() => {
    http.verify();
    vi.useRealTimers();
  });

  // The garden as the server has it at this version, with these wishes in the place of its own.
  function answerGarden(version: number, wishes: Record<string, number | null> = {}): void {
    const crops = garden.crops.map((crop) =>
      crop.id in wishes ? { ...crop, wishKg: wishes[crop.id] } : crop,
    );
    http.expectOne('/api/garden').flush({ garden: { ...garden, crops }, version });
  }

  const change = (): void => void line.dispatchEvent(new Event('change'));
  const readAt = (version: number, wishes?: Record<string, number | null>): void => {
    change();
    answerGarden(version, wishes);
  };

  const wishFor = (crop: string): TestRequest =>
    http.expectOne({ method: 'PUT', url: `/api/crops/${crop}/wish` });
  const undoOf = (number: number): TestRequest =>
    http.expectOne({ method: 'POST', url: `/api/changes/${number}/undo` });
  const lose = (request: TestRequest): void => request.error(new ProgressEvent('error'));
  // The undo of a change is kept as the change with this number, and the crop has this wish again.
  const giveBack = (undone: number, number: number, wishKg: number | null): void =>
    undoOf(undone).flush({ number, wishKg });

  // A wish that the server keeps as the change with this number.
  const save = (crop: string, kg: number | null, number: number): void => {
    changes.setWish(crop, kg);
    wishFor(crop).flush({ number });
  };

  const tomato = () => ({
    kg: changes.wishOf('tomato'),
    words: changes.wordsOf('tomato'),
    canUndo: changes.undoable() === 'tomato',
  });

  it('shows a wish at once, and lets it be undone once it is saved', () => {
    expect(tomato()).toEqual({ kg: 60, words: null, canUndo: false });
    changes.setWish('tomato', 45);
    expect(tomato()).toEqual({ kg: 45, words: null, canUndo: false });

    const request = wishFor('tomato');
    expect(request.request.body).toEqual({ kg: 45 });
    request.flush({ number: 2 });
    expect(tomato()).toEqual({ kg: 45, words: null, canUndo: true });
  });

  it('sends nothing wanted as null', () => {
    changes.setWish('tomato', null);
    const request = wishFor('tomato');
    expect(request.request.body).toEqual({ kg: null });
    request.flush({ number: 2 });
    expect(tomato()).toEqual({ kg: null, words: null, canUndo: true });
  });

  it('sends the wishes of all crops one after the other, and only the last can be undone', () => {
    changes.setWish('tomato', 45);
    changes.setWish('lettuce', 20);
    expect(changes.wishOf('lettuce')).toBe(20);
    http.expectNone('/api/crops/lettuce/wish');

    wishFor('tomato').flush({ number: 2 });
    expect(changes.undoable()).toBeNull();
    wishFor('lettuce').flush({ number: 3 });
    expect(changes.undoable()).toBe('lettuce');
    expect(tomato().kg).toBe(45);
  });

  it('has no undo while the next wish is being saved', () => {
    save('tomato', 45, 2);
    changes.setWish('lettuce', 20);
    expect(changes.undoable()).toBeNull();
    wishFor('lettuce').flush({ number: 3 });
    expect(changes.undoable()).toBe('lettuce');
  });

  describe('a wish that is not saved', () => {
    it.each(failures)('goes back and says so when it %s', (_, fail) => {
      changes.setWish('tomato', 45);
      fail(wishFor('tomato'));
      expect(tomato()).toEqual({ kg: 60, words: NOT_SAVED, canUndo: false });
      answerGarden(1);
      expect(tomato()).toEqual({ kg: 60, words: NOT_SAVED, canUndo: false });

      save('tomato', 45, 2);
      expect(tomato()).toEqual({ kg: 45, words: null, canUndo: true });
    });

    it('waits for its answer up to the last moment', () => {
      changes.setWish('tomato', 45);
      const request = wishFor('tomato');
      vi.advanceTimersByTime(14_999);
      expect(tomato()).toEqual({ kg: 45, words: null, canUndo: false });
      request.flush({ number: 2 });
      expect(tomato()).toEqual({ kg: 45, words: null, canUndo: true });
    });

    it('goes back to nothing when nothing was wanted', () => {
      changes.setWish('onion', 5);
      lose(wishFor('onion'));
      expect(changes.wishOf('onion')).toBeNull();
      expect(changes.wordsOf('onion')).toBe(NOT_SAVED);
      answerGarden(1);
    });

    it('says nothing when the garden has it after all', () => {
      changes.setWish('tomato', 45);
      lose(wishFor('tomato'));
      answerGarden(2, { tomato: 45 });
      expect(tomato()).toEqual({ kg: 45, words: null, canUndo: false });
      // The words stay away when somebody writes another one later.
      readAt(3, { tomato: 50 });
      expect(tomato()).toEqual({ kg: 50, words: null, canUndo: false });
    });

    it('says nothing when a reading had it already before the request failed', () => {
      save('lettuce', 20, 2);
      changes.setWish('tomato', 45);
      const request = wishFor('tomato');
      readAt(3, { tomato: 45, lettuce: 20 });
      lose(request);
      expect(tomato()).toEqual({ kg: 45, words: null, canUndo: false });
      // It was the last change, and its number is not known.
      expect(changes.undoable()).toBeNull();
      lose(http.expectOne('/api/garden'));
      expect(tomato()).toEqual({ kg: 45, words: null, canUndo: false });
      readAt(4, { tomato: 50, lettuce: 20 });
      expect(tomato()).toEqual({ kg: 50, words: null, canUndo: false });
    });

    it('says so when a reading before the failure had another one', () => {
      changes.setWish('tomato', 45);
      const request = wishFor('tomato');
      readAt(2, { tomato: 50 });
      lose(request);
      expect(tomato()).toEqual({ kg: 50, words: NOT_SAVED, canUndo: false });
      answerGarden(2, { tomato: 50 });
    });

    it('says so only once the garden has another one, when it is the saved one again', () => {
      save('tomato', 45, 2);
      changes.setWish('tomato', 50);
      changes.setWish('tomato', 45);
      lose(wishFor('tomato'));
      lose(http.expectOne('/api/garden'));
      lose(wishFor('tomato'));
      expect(tomato()).toEqual({ kg: 45, words: null, canUndo: true });
      // The 50 was written after all, and only its answer was lost.
      answerGarden(3, { tomato: 50 });
      expect(tomato()).toMatchObject({ kg: 50, words: NOT_SAVED });
    });

    it('leaves a failed reading after it to its row', () => {
      changes.setWish('tomato', 45);
      lose(wishFor('tomato'));
      lose(http.expectOne('/api/garden'));
      expect(TestBed.inject(GardenData).state()).toBe('ready');
      expect(tomato()).toEqual({ kg: 60, words: NOT_SAVED, canUndo: false });
    });

    it('gives the undo of the change before it back', () => {
      save('tomato', 45, 2);
      changes.setWish('lettuce', 20);
      refuse(wishFor('lettuce'), 500, {});
      answerGarden(2, { tomato: 45 });
      expect(changes.wordsOf('lettuce')).toBe(NOT_SAVED);
      expect(tomato()).toEqual({ kg: 45, words: null, canUndo: true });
      changes.undo();
      giveBack(2, 3, 60);
      expect(tomato().kg).toBe(60);
    });

    it.each<[string, () => void]>([
      ['the garden was read in between', () => answerGarden(1)],
      ['the reading after it failed too', () => lose(http.expectOne('/api/garden'))],
    ])('leaves the undo of a later change when somebody writes it, and %s', (_, end) => {
      changes.setWish('lettuce', 20);
      lose(wishFor('lettuce'));
      end();
      save('tomato', 45, 2);
      readAt(3, { tomato: 45, lettuce: 20 });
      expect(changes.wordsOf('lettuce')).toBeNull();
      expect(tomato()).toEqual({ kg: 45, words: null, canUndo: true });
    });

    it('leaves the undo of a later change also when there was one before it', () => {
      save('cucumber', 20, 2);
      changes.setWish('lettuce', 20);
      lose(wishFor('lettuce'));
      lose(http.expectOne('/api/garden'));
      save('tomato', 45, 3);
      readAt(4, { cucumber: 20, tomato: 45, lettuce: 20 });
      expect(changes.wordsOf('lettuce')).toBeNull();
      expect(changes.undoable()).toBe('tomato');
    });

    it('leaves the undo of the change before it when only a later reading has it', () => {
      save('tomato', 45, 2);
      changes.setWish('lettuce', 20);
      lose(wishFor('lettuce'));
      // It was not written, so whoever writes it later is somebody else.
      answerGarden(2, { tomato: 45 });
      readAt(3, { tomato: 45, lettuce: 20 });
      expect(changes.wordsOf('lettuce')).toBeNull();
      expect(changes.undoable()).toBe('tomato');
    });

    // Its number is not known, and the change before it is no longer the last one.
    it('leaves nothing to undo when it was the last change after all', () => {
      save('tomato', 45, 2);
      changes.setWish('lettuce', 20);
      lose(wishFor('lettuce'));
      answerGarden(3, { tomato: 45, lettuce: 20 });
      expect(changes.wordsOf('lettuce')).toBeNull();
      expect(changes.undoable()).toBeNull();
    });
  });

  it('keeps the last of three wishes on the row, and goes back to the one that was saved', () => {
    changes.setWish('tomato', 45);
    changes.setWish('tomato', 50);
    changes.setWish('tomato', 55);
    wishFor('tomato').flush({ number: 2 });
    expect(tomato()).toEqual({ kg: 55, words: null, canUndo: false });

    refuse(wishFor('tomato'), 500, {});
    answerGarden(2, { tomato: 45 });
    expect(tomato()).toEqual({ kg: 55, words: null, canUndo: false });

    refuse(wishFor('tomato'), 500, {});
    expect(tomato()).toEqual({ kg: 45, words: NOT_SAVED, canUndo: true });
    answerGarden(2, { tomato: 45 });
    expect(tomato()).toEqual({ kg: 45, words: NOT_SAVED, canUndo: true });
  });

  it('does not go back to a wish that was not saved itself', () => {
    changes.setWish('tomato', 50);
    changes.setWish('tomato', 55);
    lose(wishFor('tomato'));
    lose(http.expectOne('/api/garden'));
    lose(wishFor('tomato'));
    expect(tomato().kg).toBe(60);
    answerGarden(1);
  });

  describe('a reading', () => {
    it('from before a saved wish does not cover it, and a later one does', () => {
      save('tomato', 45, 2);
      readAt(1);
      expect(tomato().kg).toBe(45);
      readAt(3, { tomato: 50 });
      expect(tomato().kg).toBe(50);
    });

    it('with exactly the saved change is believed from then on', () => {
      save('tomato', 45, 2);
      readAt(2, { tomato: 45 });
      expect(tomato().kg).toBe(45);
      // As after an older copy of the garden was put back.
      readAt(1);
      expect(tomato().kg).toBe(60);
    });

    it('that is later than the answer to the wish is not covered by it', () => {
      changes.setWish('tomato', 45);
      const request = wishFor('tomato');
      readAt(3, { tomato: 50 });
      expect(tomato().kg).toBe(45);
      request.flush({ number: 2 });
      expect(tomato().kg).toBe(50);
    });

    it('without a garden forgets what was written into the old one', () => {
      save('tomato', 45, 2);
      changes.setWish('lettuce', 20);
      lose(wishFor('lettuce'));
      refuse(http.expectOne('/api/garden'), 404, { error: 'no_garden' });
      readAt(1);
      expect(tomato()).toEqual({ kg: 60, words: null, canUndo: false });
      expect(changes.wordsOf('lettuce')).toBeNull();
    });
  });

  it('reads the garden again after an answer without a change, and keeps the wish until then', () => {
    save('lettuce', 20, 2);
    change();
    const old = http.expectOne('/api/garden');
    changes.setWish('tomato', 45);
    wishFor('tomato').flush(null, { status: 204, statusText: 'No Content' });
    expect(old.cancelled).toBe(true);
    expect(tomato()).toEqual({ kg: 45, words: null, canUndo: false });
    expect(changes.undoable()).toBe('lettuce');
    lose(http.expectOne('/api/garden'));
    expect(tomato().kg).toBe(45);
    readAt(4, { tomato: 50, lettuce: 20 });
    expect(tomato().kg).toBe(50);
  });

  describe('an undo', () => {
    it('keeps the saved wish until its answer, and then gives the one before it back', () => {
      save('tomato', 45, 2);
      changes.undo();
      expect(tomato()).toEqual({ kg: 45, words: null, canUndo: false });
      const request = undoOf(2);
      expect(request.request.body).toEqual({ crop: 'tomato' });
      // The change is told to all pages before this one has its answer.
      readAt(3, { tomato: 60 });
      expect(tomato()).toEqual({ kg: 45, words: null, canUndo: false });

      request.flush({ number: 3, wishKg: 60 });
      expect(tomato()).toEqual({ kg: 60, words: null, canUndo: false });
    });

    it('gives the wish of another owner back that this page has never read', () => {
      // The page knows 60 when it saves 45, and somebody has written 50 as the change 2.
      save('tomato', 45, 3);
      changes.undo();
      giveBack(3, 4, 50);
      expect(tomato()).toEqual({ kg: 50, words: null, canUndo: false });
      change();
      lose(http.expectOne('/api/garden'));
      expect(tomato().kg).toBe(50);
    });

    it('does not cover a reading that is later than it', () => {
      save('tomato', 45, 2);
      changes.undo();
      const request = undoOf(2);
      readAt(4, { tomato: 70 });
      request.flush({ number: 3, wishKg: 60 });
      expect(tomato().kg).toBe(70);
    });

    it('is not covered by a reading from before it, but by one with it or a later one', () => {
      save('tomato', 45, 2);
      changes.undo();
      giveBack(2, 3, 60);
      readAt(2, { tomato: 45 });
      expect(tomato().kg).toBe(60);
      readAt(3, { tomato: 60 });
      expect(tomato().kg).toBe(60);
      readAt(4, { tomato: 70 });
      expect(tomato().kg).toBe(70);
    });

    it('gives a crop without a wish none again', () => {
      save('onion', 5, 2);
      changes.undo();
      giveBack(2, 3, null);
      expect(changes.wishOf('onion')).toBeNull();
    });

    it('is sent once, however often it is asked for', () => {
      save('tomato', 45, 2);
      changes.undo();
      changes.undo();
      giveBack(2, 3, 60);
      changes.undo();
    });

    it.each(failures)('can be tried again when it %s', (_, fail) => {
      save('tomato', 45, 2);
      changes.undo();
      fail(undoOf(2));
      expect(tomato()).toEqual({ kg: 45, words: NOT_UNDONE, canUndo: true });

      changes.undo();
      expect(tomato()).toEqual({ kg: 45, words: null, canUndo: false });
      giveBack(2, 3, 60);
      expect(tomato()).toEqual({ kg: 60, words: null, canUndo: false });
    });

    describe('that a reading had already when it failed', () => {
      it.each(failures)('keeps the saved wish and can be tried again when it %s', (_, fail) => {
        save('tomato', 45, 2);
        changes.undo();
        const request = undoOf(2);
        readAt(3, { tomato: 60 });
        fail(request);
        expect(tomato()).toEqual({ kg: 45, words: NOT_UNDONE, canUndo: true });

        changes.undo();
        expect(tomato()).toEqual({ kg: 45, words: null, canUndo: false });
        giveBack(2, 3, 60);
        expect(tomato()).toEqual({ kg: 60, words: null, canUndo: false });
      });

      it('shows the garden again when the server refuses the next try', () => {
        const text = 'Тази промяна вече е върната.';
        save('tomato', 45, 2);
        changes.undo();
        const request = undoOf(2);
        readAt(3, { tomato: 60 });
        lose(request);
        changes.undo();
        refuse(undoOf(2), 409, { error: 'already_undone', text });
        expect(tomato()).toEqual({ kg: 60, words: text, canUndo: false });
      });

      it('goes back to the wish of the garden when the next one on the row is not saved', () => {
        save('tomato', 45, 2);
        changes.undo();
        const request = undoOf(2);
        readAt(3, { tomato: 60 });
        lose(request);
        changes.setWish('tomato', 50);
        refuse(wishFor('tomato'), 500, {});
        expect(tomato()).toEqual({ kg: 60, words: NOT_SAVED, canUndo: true });
        answerGarden(3);
      });
    });

    it('says no more that it failed once a later reading has another wish', () => {
      save('tomato', 45, 2);
      changes.undo();
      lose(undoOf(2));
      readAt(2, { tomato: 45 });
      expect(tomato()).toEqual({ kg: 45, words: NOT_UNDONE, canUndo: true });
      readAt(3, { tomato: 60 });
      expect(tomato()).toEqual({ kg: 60, words: null, canUndo: true });
    });

    it('that is refused shows why, and cannot be tried again', () => {
      const text = 'Тази промяна вече е върната.';
      save('tomato', 45, 2);
      changes.undo();
      refuse(undoOf(2), 409, { error: 'already_undone', text });
      expect(tomato()).toEqual({ kg: 45, words: text, canUndo: false });
      changes.undo();

      save('tomato', 50, 4);
      expect(tomato()).toEqual({ kg: 50, words: null, canUndo: true });
    });

    describe('on a row whose last wish was not saved', () => {
      const text = 'Тази промяна вече е върната.';

      it.each<[string, (request: TestRequest) => void, object]>([
        [
          'has no words when it is done',
          (request) => request.flush({ number: 3, wishKg: 60 }),
          { kg: 60, words: null, canUndo: false },
        ],
        ['says that it failed', lose, { kg: 45, words: NOT_UNDONE, canUndo: true }],
        [
          'says why it is refused',
          (request) => refuse(request, 409, { error: 'already_undone', text }),
          { kg: 45, words: text, canUndo: false },
        ],
      ])('%s', (_, end, row) => {
        save('tomato', 45, 2);
        changes.setWish('tomato', 50);
        refuse(wishFor('tomato'), 500, {});
        answerGarden(2, { tomato: 45 });
        expect(tomato()).toEqual({ kg: 45, words: NOT_SAVED, canUndo: true });
        changes.undo();
        expect(tomato()).toEqual({ kg: 45, words: null, canUndo: false });
        end(undoOf(2));
        expect(tomato()).toEqual(row);
      });
    });

    it('lets a wish wait that comes after it', () => {
      save('tomato', 45, 2);
      changes.undo();
      changes.setWish('tomato', 50);
      changes.setWish('lettuce', 20);
      http.expectNone('/api/crops/tomato/wish');
      giveBack(2, 3, 60);
      expect(tomato()).toEqual({ kg: 50, words: null, canUndo: false });

      refuse(wishFor('tomato'), 500, {});
      answerGarden(3);
      expect(tomato()).toEqual({ kg: 60, words: NOT_SAVED, canUndo: false });
      wishFor('lettuce').flush({ number: 4 });
      expect(changes.undoable()).toBe('lettuce');
    });

    it('cannot be tried again when the garden went away before it failed', () => {
      save('tomato', 45, 2);
      changes.undo();
      const request = undoOf(2);
      change();
      refuse(http.expectOne('/api/garden'), 404, { error: 'no_garden' });
      refuse(request, 404, { error: 'no_garden' });
      // Another garden may have a change of the same number.
      readAt(1);
      expect(tomato()).toEqual({ kg: 60, words: null, canUndo: false });
    });

    it('cannot be tried again when a later change of this page turned up before it failed', () => {
      save('tomato', 45, 2);
      changes.setWish('lettuce', 20);
      lose(wishFor('lettuce'));
      lose(http.expectOne('/api/garden'));
      changes.undo();
      const request = undoOf(2);
      readAt(3, { tomato: 45, lettuce: 20 });
      lose(request);
      expect(tomato()).toEqual({ kg: 45, words: NOT_UNDONE, canUndo: false });
      expect(changes.undoable()).toBeNull();
    });

    describe('while a wish of another crop waits behind it', () => {
      it.each(failures)('says on its own row that it failed when it %s', (_, fail) => {
        save('tomato', 45, 2);
        changes.undo();
        changes.setWish('lettuce', 20);
        fail(undoOf(2));
        expect(tomato()).toEqual({ kg: 45, words: NOT_UNDONE, canUndo: false });
        expect(changes.undoable()).toBeNull();

        // The reader may not have seen it yet when the other wish is saved a moment later.
        wishFor('lettuce').flush({ number: 3 });
        expect(tomato()).toEqual({ kg: 45, words: NOT_UNDONE, canUndo: false });
        expect(changes.undoable()).toBe('lettuce');
        expect(changes.wordsOf('lettuce')).toBeNull();
        readAt(3, { tomato: 45, lettuce: 20 });
        expect(tomato().words).toBe(NOT_UNDONE);
        readAt(4, { tomato: 60, lettuce: 20 });
        expect(tomato()).toEqual({ kg: 60, words: null, canUndo: false });
      });

      it('can be tried again when that wish is not saved', () => {
        save('tomato', 45, 2);
        changes.undo();
        changes.setWish('lettuce', 20);
        lose(undoOf(2));
        refuse(wishFor('lettuce'), 500, {});
        answerGarden(2, { tomato: 45 });
        expect(changes.wordsOf('lettuce')).toBe(NOT_SAVED);
        expect(tomato()).toEqual({ kg: 45, words: NOT_UNDONE, canUndo: true });
        changes.undo();
        expect(tomato()).toEqual({ kg: 45, words: null, canUndo: false });
        giveBack(2, 3, 60);
        expect(tomato()).toEqual({ kg: 60, words: null, canUndo: false });
      });

      it('shows on its own row why it is refused', () => {
        const text = 'Тази промяна вече е върната.';
        save('tomato', 45, 2);
        changes.undo();
        changes.setWish('lettuce', 20);
        refuse(undoOf(2), 409, { error: 'already_undone', text });
        expect(tomato()).toEqual({ kg: 45, words: text, canUndo: false });
        wishFor('lettuce').flush({ number: 3 });
        expect(tomato()).toEqual({ kg: 45, words: text, canUndo: false });
        expect(changes.undoable()).toBe('lettuce');
      });
    });

    it('still says that it failed when a wish of another crop is written right after it', () => {
      save('tomato', 45, 2);
      changes.undo();
      lose(undoOf(2));
      changes.setWish('lettuce', 20);
      expect(tomato()).toEqual({ kg: 45, words: NOT_UNDONE, canUndo: false });
      wishFor('lettuce').flush({ number: 3 });
      expect(tomato()).toEqual({ kg: 45, words: NOT_UNDONE, canUndo: false });
    });

    describe('while the next wish of the same crop waits behind it', () => {
      const text = 'Тази промяна вече е върната.';
      const ends: [string, (request: TestRequest) => void, string][] = [
        ['is refused', (request) => refuse(request, 409, { error: 'already_undone', text }), text],
        ['fails', lose, NOT_UNDONE],
      ];

      const queueBehind = (end: (request: TestRequest) => void): void => {
        save('tomato', 45, 2);
        changes.undo();
        changes.setWish('tomato', 50);
        end(undoOf(2));
      };

      it.each(ends)('%s, and says so only until that wish is saved', (_, end, words) => {
        queueBehind(end);
        expect(tomato()).toEqual({ kg: 50, words, canUndo: false });
        wishFor('tomato').flush({ number: 3 });
        expect(tomato()).toEqual({ kg: 50, words: null, canUndo: true });
        readAt(3, { tomato: 50 });
        expect(tomato()).toEqual({ kg: 50, words: null, canUndo: true });
      });

      it.each(ends)(
        '%s, and still says so when that wish fails with another behind it',
        (_, end, words) => {
          save('tomato', 45, 2);
          changes.undo();
          changes.setWish('tomato', 50);
          changes.setWish('tomato', 55);
          end(undoOf(2));
          lose(wishFor('tomato'));
          answerGarden(2, { tomato: 45 });
          expect(tomato()).toEqual({ kg: 55, words, canUndo: false });
          wishFor('tomato').flush({ number: 3 });
          expect(tomato()).toEqual({ kg: 55, words: null, canUndo: true });
        },
      );

      it.each(ends)('%s, and says so only until the server has that wish already', (_, end) => {
        queueBehind(end);
        wishFor('tomato').flush(null, { status: 204, statusText: 'No Content' });
        expect(tomato()).toMatchObject({ kg: 50, words: null });
        answerGarden(3, { tomato: 50 });
        expect(tomato()).toMatchObject({ kg: 50, words: null });
      });

      it.each(ends)('%s, and is silent when that wish is saved but its answer lost', (_, end) => {
        queueBehind(end);
        lose(wishFor('tomato'));
        expect(tomato()).toMatchObject({ kg: 45, words: NOT_SAVED });
        answerGarden(3, { tomato: 50 });
        expect(tomato()).toEqual({ kg: 50, words: null, canUndo: false });
      });
    });
  });
});
