import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { Garden } from '../../../shared/garden.ts';
import sample from '../../../samples/garden.json';
import { EVENT_SOURCE, GardenData } from './garden-data';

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
});
