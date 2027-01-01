import { Location } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideLocationMocks, type SpyLocation } from '@angular/common/testing';
import { Component, inject, signal, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { Garden } from '../../../shared/garden.ts';
import sample from '../../../samples/garden.json';
import { DayBar, PageDay } from './day-bar';
import { EVENT_SOURCE, GardenData } from './garden-data';
import { NBSP, TODAY } from './words';

const garden = sample as Garden;

// As little of a page as the top needs.
@Component({
  selector: 'app-bar-page',
  imports: [DayBar],
  providers: [PageDay],
  template: `
    <app-day-bar
      [garden]="data.garden()"
      [day]="place.day()"
      [today]="place.today()"
      (dayChange)="place.chooseDay($event)"
      (todayAsked)="place.chooseToday()"
      (heightChange)="height.set($event)"
    >
      <button type="button">Свое копче</button>
    </app-day-bar>
  `,
})
class BarPage {
  readonly data = inject(GardenData);
  readonly place = inject(PageDay);
  readonly height = signal(0);
  readonly bar = viewChild.required(DayBar);
}

@Component({ selector: 'app-other-page', template: 'Друга страница' })
class OtherPage {}

describe('the top of a page', () => {
  let http: HttpTestingController;
  let line: EventTarget;
  let harness: RouterTestingHarness;
  let page: HTMLElement;
  let place: BarPage;
  let resize: (height: number) => void;

  beforeEach(() => {
    vi.useFakeTimers();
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
  });

  afterEach(() => {
    http.verify();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function openEmpty(url: string, today = '2027-06-28'): Promise<void> {
    line = Object.assign(new EventTarget(), { close: () => undefined });
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          { path: '', component: BarPage },
          { path: 'other', component: OtherPage },
        ]),
        provideLocationMocks(),
        { provide: EVENT_SOURCE, useValue: () => line },
        { provide: TODAY, useValue: () => today },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    place = await harness.navigateByUrl(url, BarPage);
    page = harness.routeNativeElement as HTMLElement;
  }

  async function open(url: string, options: { today?: string; garden?: Garden } = {}) {
    await openEmpty(url, options.today);
    await answer(options.garden ?? garden);
  }

  async function answer(body: Garden): Promise<void> {
    http.expectOne('/api/garden').flush({ garden: body, ticks: [] });
    await pass(0);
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
  const drag = async (index: number): Promise<void> => {
    const strip = page.querySelector('input') as HTMLInputElement;
    strip.value = String(index);
    strip.dispatchEvent(new Event('input'));
    await pass(0);
  };
  const textOf = (selector: string): string =>
    (page.querySelector(selector)?.textContent ?? '').replaceAll(NBSP, ' ').trim();
  const day = (): string => textOf('.date');
  const address = (): string => TestBed.inject(Location).path();
  // What was written into the history since the page was opened; a new entry has no `replace: `.
  const writes = (): string[] => (TestBed.inject(Location) as SpyLocation).urlChanges.slice(1);

  describe('the day on which it opens', () => {
    const [chore] = garden.chores;
    const withChore = (from: string, to = from): Garden => ({
      ...garden,
      chores: [{ ...chore!, everyWeeks: null, from, to }],
    });

    it('is today while the garden still has something to do this year', async () => {
      await open('/');
      expect(day()).toBe('28 юни');
      expect(textOf('.weekday')).toBe('понеделник');
      expect(textOf('h1')).toBe('Примерна градина 2027');
      await pass(1000);
      expect(writes()).toEqual([]);
    });

    it('is the next event when this year has none any more', async () => {
      await open('/', { today: '2026-12-31' });
      expect(day()).toBe('15 януари');
      expect(textOf('h1')).toBe('Примерна градина 2027');
      expect(address()).toBe('/');
    });

    it('is the first day of a chore that comes before the next event', async () => {
      await open('/', { today: '2026-12-31', garden: withChore('2027-01-04') });
      expect(day()).toBe('4 януари');
    });

    it('is today when a chore of this year is still to come', async () => {
      await open('/', { today: '2026-12-30', garden: withChore('2026-12-31') });
      expect(day()).toBe('30 декември');
      expect(textOf('h1')).toBe('Примерна градина 2026');
    });

    it('does not count a chore that has begun already', async () => {
      await open('/', { today: '2026-12-31', garden: withChore('2026-12-20', '2027-01-10') });
      expect(day()).toBe('15 януари');
    });

    it('is today when nothing comes any more', async () => {
      await open('/', { today: '2027-12-30' });
      expect(day()).toBe('30 декември');
    });

    it('is the one in the address, with the bed beside it', async () => {
      await open('/?day=2027-04-02&bed=crate-1');
      expect(day()).toBe('2 април');
      expect(place.place.bed()).toBe('crate-1');
    });

    it('is not a day that does not exist, which leaves the address', async () => {
      await open('/?day=2027-02-30');
      expect(day()).toBe('28 юни');
      expect(writes()).toEqual(['replace: /']);
    });
  });

  describe('the steps', () => {
    it('go a week back and forward and stop at the ends of the year', async () => {
      await open('/?day=2027-12-21');
      await press('Седмица ›');
      expect(day()).toBe('28 декември');
      await press('Седмица ›');
      expect(day()).toBe('31 декември');
      await drag(2);
      await press('‹ Седмица');
      expect(day()).toBe('1 януари');
    });

    it('stop at the end of the last year that a day can name', async () => {
      await open('/?day=9999-12-28');
      await press('Седмица ›');
      expect(day()).toBe('31 декември');
      await pass(300);
      expect(address()).toBe('/?day=9999-12-31');
    });

    it('go to today, also from another year', async () => {
      await open('/?day=2028-03-05');
      await press('Днес');
      expect(day()).toBe('28 юни');
      expect(textOf('h1')).toBe('Примерна градина 2027');
    });

    it('stand before what the page puts beside them', async () => {
      await open('/');
      expect(page.querySelector('.buttons')?.lastElementChild?.textContent).toBe('Свое копче');
    });
  });

  describe('the list of years', () => {
    const [first] = garden.plantings;
    const twoYears = {
      ...garden,
      plantings: [
        ...garden.plantings,
        { ...first, id: 'next', seedlings: null, from: '2028-03-01', to: '2028-05-01' },
      ],
    } as Garden;
    const years = (): string[] =>
      [...page.querySelectorAll('option')].map((option) => option.textContent ?? '');

    it('is there only when the garden has more than one', async () => {
      await open('/');
      expect(page.querySelector('select')).toBeNull();
      line.dispatchEvent(new Event('change'));
      await answer(twoYears);
      expect(years()).toEqual(['2027', '2028']);
    });

    it('keeps the day and the month, but for 29 February', async () => {
      await open('/?day=2028-02-29', { garden: twoYears });
      const list = page.querySelector('select') as HTMLSelectElement;
      expect(list.value).toBe('2028');
      list.value = '2027';
      list.dispatchEvent(new Event('change'));
      await pass(300);
      expect(address()).toBe('/?day=2027-02-28');
    });

    it('stands in the place of the year, which the heading still tells once', async () => {
      await open('/?day=2027-06-28', { garden: twoYears });
      const list = page.querySelector('select') as HTMLSelectElement;
      const hidden = () => textOf('h1 .visually-hidden');
      expect(textOf('h1')).toBe('Примерна градина 2027');
      expect([hidden(), list.value]).toEqual(['2027', '2027']);
      expect(page.querySelector('h1')?.nextElementSibling).toBe(list);

      list.value = '2028';
      list.dispatchEvent(new Event('change'));
      await pass(300);
      expect(textOf('h1')).toBe('Примерна градина 2028');
      expect([hidden(), list.value]).toEqual(['2028', '2028']);
    });

    it('leaves the year in sight in the heading when there is only one', async () => {
      await open('/');
      expect(textOf('h1')).toBe('Примерна градина 2027');
      expect(page.querySelector('h1 .visually-hidden')).toBeNull();
    });
  });

  it('gives the focus to the strip when the page asks for it', async () => {
    await open('/');
    place.bar().focusStrip();
    expect(document.activeElement).toBe(page.querySelector('input'));
  });

  it('has only the name of the site while there is no garden', async () => {
    await openEmpty('/');
    expect(textOf('.top')).toBe('Градина');
    await answer(garden);
  });

  it('tells its height, and the document keeps as much free until the page is left', async () => {
    await open('/');
    const reserve = (): string => document.documentElement.style.getPropertyValue('--top-reserve');
    page.querySelector('.top')!.getBoundingClientRect = () => ({ height: 120 }) as DOMRect;
    resize(104);
    expect(place.height()).toBe(104);
    expect(reserve()).toBe('120px');
    await TestBed.inject(Router).navigateByUrl('/other');
    expect(reserve()).toBe('');
  });

  it('writes nothing after the page is left', async () => {
    await open('/');
    await drag(100);
    await TestBed.inject(Router).navigateByUrl('/other');
    await pass(1000);
    expect(address()).toBe('/other');
  });
});
