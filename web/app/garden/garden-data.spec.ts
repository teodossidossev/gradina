import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { Garden } from '../../../shared/garden.ts';
import type { Tick } from '../../../shared/works.ts';
import sample from '../../../samples/garden.json';
import { EVENT_SOURCE, GardenData } from './garden-data';
import { TODAY } from './words';

const garden = sample as Garden;
const later: Garden = { ...garden, name: 'По-нова градина' };

describe('GardenData', () => {
  let lines: { url: string; line: EventTarget }[];
  let http: HttpTestingController;

  beforeEach(() => {
    lines = [];
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: TODAY, useValue: () => '2027-06-28' },
        {
          provide: EVENT_SOURCE,
          useValue: (url: string) => {
            const line = Object.assign(new EventTarget(), { close: () => undefined });
            lines.push({ url, line });
            return line;
          },
        },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  const answer = (body: Garden): void =>
    http
      .expectOne('/api/garden')
      .flush({ garden: body, version: 1, visitor: { name: 'Гост', owner: false } });
  const fail = (status: number, error: string): void =>
    http.expectOne('/api/garden').flush({ error }, { status, statusText: 'No' });
  const say = (...events: string[]): void =>
    events.forEach((event) => lines[0]?.line.dispatchEvent(new Event(event)));

  it('is loading until the garden arrives', () => {
    const data = TestBed.inject(GardenData);
    expect(data.state()).toBe('loading');
    answer(garden);
    expect(data.state()).toBe('ready');
    expect(data.garden()?.name).toBe('Примерна градина');
  });

  it('knows a server without a garden from an address that does not exist', () => {
    const data = TestBed.inject(GardenData);
    fail(404, 'no_garden');
    expect(data.state()).toBe('absent');

    data.read();
    fail(404, 'not_found');
    expect(data.state()).toBe('failed');
  });

  it('keeps the garden when a later reading fails, and tries again when asked', () => {
    const data = TestBed.inject(GardenData);
    answer(garden);
    say('change');
    fail(500, 'internal');
    expect(data.state()).toBe('failed');
    expect(data.garden()?.name).toBe('Примерна градина');

    data.read();
    answer(later);
    expect(data.state()).toBe('ready');
    expect(data.garden()?.name).toBe('По-нова градина');
  });

  it('is loading again when the first reading failed and is tried again', () => {
    const data = TestBed.inject(GardenData);
    http.expectOne('/api/garden').error(new ProgressEvent('error'));
    expect(data.state()).toBe('failed');
    data.read();
    expect(data.state()).toBe('loading');
    answer(garden);
  });

  it('forgets a garden that the server no longer has', () => {
    const data = TestBed.inject(GardenData);
    answer(garden);
    say('change');
    fail(404, 'no_garden');
    expect(data.garden()).toBeNull();
    expect(data.state()).toBe('absent');
  });

  it('reads again when the garden has changed', () => {
    const data = TestBed.inject(GardenData);
    answer(garden);
    say('change');
    expect(data.state()).toBe('ready');
    answer(later);
    expect(data.garden()?.name).toBe('По-нова градина');
  });

  it('shows a garden that came after the first reading and before the line was open', () => {
    const data = TestBed.inject(GardenData);
    fail(404, 'no_garden');
    expect(data.state()).toBe('absent');
    say('open');
    answer(garden);
    expect(data.state()).toBe('ready');
    expect(data.garden()?.name).toBe('Примерна градина');
  });

  it('does not trust a first reading that is still on its way when the line opens', () => {
    const data = TestBed.inject(GardenData);
    const first = http.expectOne('/api/garden');
    say('open');
    expect(first.cancelled).toBe(true);
    answer(later);
    expect(data.garden()?.name).toBe('По-нова градина');
  });

  it('takes the answer to the last question when two changes come close together', () => {
    const data = TestBed.inject(GardenData);
    const first = http.expectOne('/api/garden');
    say('change');
    expect(first.cancelled).toBe(true);
    answer(later);
    expect(data.garden()?.name).toBe('По-нова градина');
  });

  it('reads again when a broken line has come back, since a change may have passed meanwhile', () => {
    const data = TestBed.inject(GardenData);
    answer(garden);
    say('open');
    answer(garden);
    say('error', 'error');
    http.expectNone('/api/garden');
    say('open');
    answer(later);
    expect(data.garden()?.name).toBe('По-нова градина');
  });

  it('opens one line for all who use it', () => {
    TestBed.inject(GardenData);
    TestBed.inject(GardenData);
    answer(garden);
    expect(lines.map(({ url }) => url)).toEqual(['/api/events']);
  });

  it('tells the version of the garden that was read last', () => {
    const data = TestBed.inject(GardenData);
    expect(data.version()).toBe(0);
    answer(garden);
    expect(data.version()).toBe(1);
    say('change');
    http.expectOne('/api/garden').flush({ garden: later, version: 7 });
    expect(data.version()).toBe(7);
    say('change');
    fail(500, 'internal');
    expect(data.version()).toBe(7);
    data.read();
    fail(404, 'no_garden');
    expect(data.version()).toBe(0);
  });

  it('knows an owner, and takes nobody for one without being told', () => {
    const data = TestBed.inject(GardenData);
    expect(data.isOwner()).toBe(false);
    answer(garden);
    expect(data.isOwner()).toBe(false);
    const answerFor = (visitor?: { name: string; owner: boolean }): void => {
      say('change');
      http.expectOne('/api/garden').flush({ garden, version: 1, visitor });
    };
    answerFor({ name: 'Стопанин', owner: true });
    expect(data.isOwner()).toBe(true);
    answerFor();
    expect(data.isOwner()).toBe(false);
    answerFor({ name: 'Стопанин', owner: true });
    say('change');
    fail(404, 'no_garden');
    expect(data.isOwner()).toBe(false);
  });

  it('tells of every reading, also of one that finds no garden, but not of a failed one', () => {
    const data = TestBed.inject(GardenData);
    const versions: number[] = [];
    data.readings.subscribe(() => versions.push(data.version()));
    answer(garden);
    say('change');
    fail(500, 'internal');
    expect(versions).toEqual([1]);
    data.read();
    fail(404, 'no_garden');
    expect(versions).toEqual([1, 0]);
  });

  it('tells of every failed reading, also of one right after another, but not of an answer', () => {
    const data = TestBed.inject(GardenData);
    const states: string[] = [];
    data.failedReadings.subscribe(() => states.push(data.state()));
    fail(404, 'no_garden');
    data.read();
    answer(garden);
    expect(states).toEqual([]);
    data.read();
    fail(500, 'internal');
    expect(states).toEqual(['failed']);
    data.read();
    fail(500, 'internal');
    expect(states).toEqual(['failed', 'failed']);
  });

  describe('the ticks', () => {
    const [shoots, feeding] = ['side-shoots:2027-06-28', 'feeding:2027-06-28'];
    const tickOf = (work: string, day = '2027-06-28', who = 'Гост'): Tick => ({ work, day, who });
    const answerWith = (...ticks: Tick[]): void =>
      http.expectOne('/api/garden').flush({ garden, ticks });
    const askedFor = (method: string, work = 'side-shoots%3A2027-06-28') =>
      http.expectOne({ method, url: `/api/ticks/${work}` });

    // The garden is read, with these ticks.
    const openWith = (...ticks: Tick[]): GardenData => {
      const data = TestBed.inject(GardenData);
      answerWith(...ticks);
      return data;
    };

    it('come with the garden, and an answer without them has none', () => {
      const data = openWith(tickOf(feeding));
      expect(data.ticks()).toEqual([tickOf(feeding)]);
      say('change');
      answer(garden);
      expect(data.ticks()).toEqual([]);
    });

    it('are gone with the garden', () => {
      const data = openWith(tickOf(feeding));
      say('change');
      fail(404, 'no_garden');
      expect(data.ticks()).toEqual([]);
    });

    it('show a new one at once as the visitor’s own, and then as the server has kept it', () => {
      const data = openWith();
      data.setTick(shoots, true);
      expect(data.ticks()).toEqual([tickOf(shoots, '2027-06-28', 'ти')]);

      const request = askedFor('PUT');
      expect(request.request.body).toEqual({});
      const kept = tickOf(shoots, '2027-06-29', 'без име');
      request.flush(kept);
      expect(data.ticks()).toEqual([kept]);
      answerWith(kept);
      expect(data.ticks()).toEqual([kept]);
    });

    it('lose one at once, and keep the others', () => {
      const data = openWith(tickOf(shoots), tickOf(feeding));
      data.setTick(shoots, false);
      expect(data.ticks()).toEqual([tickOf(feeding)]);

      const request = askedFor('DELETE');
      expect(request.request.body).toBeNull();
      request.flush(null, { status: 204, statusText: 'No Content' });
      expect(data.ticks()).toEqual([tickOf(feeding)]);
      answerWith(tickOf(feeding));
    });

    it('go back when the server refuses, and say so until the next try', () => {
      const data = openWith();
      data.setTick(shoots, true);
      askedFor('PUT').flush({ error: 'forbidden' }, { status: 403, statusText: 'No' });
      expect(data.ticks()).toEqual([]);
      expect([...data.refused()]).toEqual([shoots]);
      answerWith();
      expect([...data.refused()]).toEqual([shoots]);

      data.setTick(shoots, true);
      expect([...data.refused()]).toEqual([]);
      askedFor('PUT').flush(tickOf(shoots));
      answerWith(tickOf(shoots));
      expect([...data.refused()]).toEqual([]);
    });

    it('come back when taking one away does not reach the server', () => {
      const data = openWith(tickOf(shoots));
      data.setTick(shoots, false);
      askedFor('DELETE').error(new ProgressEvent('error'));
      expect(data.ticks()).toEqual([tickOf(shoots)]);
      expect([...data.refused()]).toEqual([shoots]);
      answerWith(tickOf(shoots));
    });

    it('go back when the server does not answer at all', () => {
      vi.useFakeTimers();
      try {
        const data = openWith();
        data.setTick(shoots, true);
        const request = askedFor('PUT');
        vi.advanceTimersByTime(14_999);
        expect(data.ticks()).toHaveLength(1);
        vi.advanceTimersByTime(1);
        expect(request.cancelled).toBe(true);
        expect(data.ticks()).toEqual([]);
        expect([...data.refused()]).toEqual([shoots]);
        answerWith();
      } finally {
        vi.useRealTimers();
      }
    });

    it('say nothing of a refusal when the server has kept the tick after all', () => {
      const data = openWith();
      data.setTick(shoots, true);
      askedFor('PUT').error(new ProgressEvent('error'));
      expect([...data.refused()]).toEqual([shoots]);
      answerWith(tickOf(shoots));
      expect(data.ticks()).toEqual([tickOf(shoots)]);
      expect([...data.refused()]).toEqual([]);
    });

    it('keep a new one over a reading that does not have it yet, with the change of another work', () => {
      const data = openWith();
      data.setTick(shoots, true);
      say('change');
      answerWith(tickOf(feeding, '2027-06-27', 'Гостенка'));
      expect(data.ticks()).toEqual([
        tickOf(feeding, '2027-06-27', 'Гостенка'),
        tickOf(shoots, '2027-06-28', 'ти'),
      ]);
      askedFor('PUT').flush(tickOf(shoots));
      expect(data.ticks()).toHaveLength(2);
      answerWith(tickOf(shoots), tickOf(feeding));
    });

    it('keep one away over a reading that still has it, with the change of another work', () => {
      const data = openWith(tickOf(shoots));
      data.setTick(shoots, false);
      say('change');
      answerWith(tickOf(shoots), tickOf(feeding));
      expect(data.ticks()).toEqual([tickOf(feeding)]);
      askedFor('DELETE').flush(null, { status: 204, statusText: 'No Content' });
      expect(data.ticks()).toEqual([tickOf(feeding)]);
      answerWith(tickOf(feeding));
    });

    it('do not believe a reading that was asked for before the answer to the tick', () => {
      const data = openWith();
      data.setTick(shoots, true);
      say('change');
      const old = http.expectOne('/api/garden');
      askedFor('PUT').flush(tickOf(shoots));
      expect(old.cancelled).toBe(true);
      // Somebody else has taken it away in the meantime.
      answerWith();
      expect(data.ticks()).toEqual([]);
    });

    it('send two presses one after the other and show the last one all the time', () => {
      const data = openWith();
      data.setTick(shoots, true);
      data.setTick(shoots, false);
      expect(data.ticks()).toEqual([]);
      http.expectNone({ method: 'DELETE' });

      askedFor('PUT').flush(tickOf(shoots));
      expect(data.ticks()).toEqual([]);
      http.expectNone('/api/garden');
      askedFor('DELETE').flush(null, { status: 204, statusText: 'No Content' });
      answerWith();
      expect(data.ticks()).toEqual([]);
    });

    it('say that the last press was not kept, until a reading knows better', () => {
      const data = openWith();
      data.setTick(shoots, true);
      data.setTick(shoots, false);
      // The tick is written and only its answer is lost.
      askedFor('PUT').error(new ProgressEvent('error'));
      askedFor('DELETE').error(new ProgressEvent('error'));
      expect([...data.refused()]).toEqual([shoots]);
      http.expectOne('/api/garden').error(new ProgressEvent('error'));
      expect([...data.refused()]).toEqual([shoots]);

      say('change');
      answerWith(tickOf(shoots));
      expect(data.ticks()).toEqual([tickOf(shoots)]);
      expect([...data.refused()]).toEqual([shoots]);

      say('change');
      answerWith();
      expect([...data.refused()]).toEqual([]);
    });

    it('ask for the last press also when the one before it was refused', () => {
      const data = openWith(tickOf(shoots));
      data.setTick(shoots, false);
      data.setTick(shoots, true);
      askedFor('DELETE').flush({ error: 'internal' }, { status: 500, statusText: 'No' });
      expect(data.ticks()).toEqual([tickOf(shoots, '2027-06-28', 'ти')]);
      expect([...data.refused()]).toEqual([]);
      askedFor('PUT').flush(tickOf(shoots));
      answerWith(tickOf(shoots));
      expect([...data.refused()]).toEqual([]);
    });

    // A second press waits while the first one is answered and a reading from before that comes late.
    it('go back to a new one that was kept, though a late reading does not have it', () => {
      const data = openWith();
      data.setTick(shoots, true);
      data.setTick(shoots, false);
      say('change');
      askedFor('PUT').flush(tickOf(shoots));
      answerWith(tickOf(feeding));
      // What somebody else has changed is taken over.
      expect(data.ticks()).toEqual([tickOf(feeding)]);

      askedFor('DELETE').flush({ error: 'internal' }, { status: 500, statusText: 'No' });
      http.expectOne('/api/garden').error(new ProgressEvent('error'));
      expect(data.ticks()).toEqual([tickOf(feeding), tickOf(shoots)]);
      expect([...data.refused()]).toEqual([shoots]);
    });

    it('stay without one that was taken away, though a late reading still has it', () => {
      const data = openWith(tickOf(shoots));
      data.setTick(shoots, false);
      data.setTick(shoots, true);
      say('change');
      askedFor('DELETE').flush(null, { status: 204, statusText: 'No Content' });
      answerWith(tickOf(shoots), tickOf(feeding));

      askedFor('PUT').flush({ error: 'internal' }, { status: 500, statusText: 'No' });
      http.expectOne('/api/garden').error(new ProgressEvent('error'));
      expect(data.ticks()).toEqual([tickOf(feeding)]);
      expect([...data.refused()]).toEqual([shoots]);
    });

    it('believe a reading that was asked for after the answer, while the next press waits', () => {
      const data = openWith();
      data.setTick(shoots, true);
      data.setTick(shoots, false);
      askedFor('PUT').flush(tickOf(shoots));
      // Somebody else has ticked it since then.
      const newer = tickOf(shoots, '2027-06-29', 'Гостенка');
      say('change');
      answerWith(newer);

      askedFor('DELETE').flush({ error: 'internal' }, { status: 500, statusText: 'No' });
      http.expectOne('/api/garden').error(new ProgressEvent('error'));
      expect(data.ticks()).toEqual([newer]);
    });

    // The words for a failed reading would push the rows away from under the finger.
    it('leave a failed reading after them to the row, and only that one', () => {
      const data = openWith();
      let failed = 0;
      data.failedReadings.subscribe(() => failed++);
      data.setTick(shoots, true);
      askedFor('PUT').error(new ProgressEvent('error'));
      http.expectOne('/api/garden').error(new ProgressEvent('error'));
      expect(failed).toBe(1);
      expect(data.state()).toBe('ready');
      expect([...data.refused()]).toEqual([shoots]);

      say('change');
      http.expectOne('/api/garden').error(new ProgressEvent('error'));
      expect(data.state()).toBe('failed');
    });

    it('do not hide the failure of a reading that a change has asked for', () => {
      const data = openWith();
      data.setTick(shoots, true);
      data.setTick(feeding, true);
      say('change');
      const asked = http.expectOne('/api/garden');
      askedFor('PUT').flush(tickOf(shoots));
      const askedAgain = http.expectOne('/api/garden');
      expect([asked.cancelled, askedAgain.cancelled]).toEqual([true, false]);
      askedFor('PUT', 'feeding%3A2027-06-28').flush(tickOf(feeding));
      http.expectOne('/api/garden').error(new ProgressEvent('error'));
      expect(data.state()).toBe('failed');
    });

    it('do not wait for another work', () => {
      const data = openWith();
      data.setTick(shoots, true);
      data.setTick(feeding, true);
      askedFor('PUT', 'feeding%3A2027-06-28').flush(tickOf(feeding));
      expect(data.ticks()).toEqual([tickOf(feeding), tickOf(shoots, '2027-06-28', 'ти')]);
      const between = http.expectOne('/api/garden');
      askedFor('PUT').flush(tickOf(shoots));
      expect(between.cancelled).toBe(true);
      answerWith(tickOf(shoots), tickOf(feeding));
      expect(data.ticks()).toHaveLength(2);
    });
  });
});
