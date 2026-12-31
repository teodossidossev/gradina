import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { Chore, Garden } from '../../../shared/garden.ts';
import {
  weekAround,
  worksBetween,
  worksListed,
  type Tick,
  type Work,
} from '../../../shared/works.ts';
import sample from '../../../samples/garden.json';
import { NBSP } from '../garden/words';
import { WorkList, type TickChange, type WorkBed } from './work-list';

const garden = sample as Garden;
const [shoots] = garden.chores;
const choreOf = (chore: Partial<Chore>): Chore => ({
  ...shoots!,
  id: 'mulch',
  title: 'Покрий със слама',
  everyWeeks: null,
  note: '',
  ...chore,
});
const withChores = (...chores: Chore[]): Garden => ({ ...garden, plantings: [], chores });
const tickOf = (work: string): Tick => ({ work, day: '2027-04-13', who: 'Гост' });

@Component({ selector: 'app-other-page', template: 'Друга страница' })
class OtherPage {}

interface Options {
  body?: Garden;
  works?: Work[];
  ticks?: Tick[];
  bedsOnPage?: boolean;
}

// The works of the week of a day.
async function open(day: string, { body = garden, works, ticks = [], bedsOnPage }: Options = {}) {
  TestBed.configureTestingModule({
    providers: [provideRouter([{ path: '**', component: OtherPage }])],
  });
  const fixture = TestBed.createComponent(WorkList);
  const week = weekAround(day);
  const set = async (name: string, value: unknown): Promise<void> => {
    fixture.componentRef.setInput(name, value);
    await fixture.whenStable();
  };
  fixture.componentRef.setInput('garden', body);
  fixture.componentRef.setInput('works', works ?? worksListed(body, [], week.from, week.to));
  fixture.componentRef.setInput('ticks', ticks);
  fixture.componentRef.setInput('refused', new Set());
  fixture.componentRef.setInput('year', day.slice(0, 4));
  // Works from elsewhere stand for the weeks of their own.
  fixture.componentRef.setInput('week', works === undefined ? week : null);
  fixture.componentRef.setInput('bedsOnPage', bedsOnPage ?? false);
  await fixture.whenStable();

  const list = fixture.nativeElement as HTMLElement;
  // The focus stays only in what stands in the document.
  document.body.append(list);
  const plain = (text: string | null | undefined): string =>
    (text ?? '').replaceAll(NBSP, ' ').replace(/\s+/g, ' ').trim();
  const textsOf = (selector: string): string[] =>
    [...list.querySelectorAll(selector)].map((one) => plain(one.textContent));
  const boxes = (): HTMLInputElement[] => [...list.querySelectorAll('input')];
  const isChecked = (): boolean[] => boxes().map(({ checked }) => checked);
  const links = (): HTMLAnchorElement[] => [...list.querySelectorAll('a')];
  // What a screen reader says of a box after its words.
  const saidOf = (index: number): string =>
    (boxes()[index]?.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => plain(document.getElementById(id)?.textContent))
      .filter((text) => text !== '')
      .join(', ');
  const changes: TickChange[] = [];
  fixture.componentInstance.tickChange.subscribe((change) => changes.push(change));
  const chosen: WorkBed[] = [];
  fixture.componentInstance.bedChosen.subscribe((bed) => chosen.push(bed));
  const press = async (element: HTMLElement | undefined, init: MouseEventInit = {}) => {
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, ...init });
    element?.dispatchEvent(event);
    await fixture.whenStable();
    return event;
  };
  return { set, textsOf, boxes, isChecked, links, saidOf, changes, chosen, press };
}

describe('the words of a work', () => {
  it('say what it is, with the number of what is sown or planted, and a chore its title', async () => {
    const april = await open('2027-04-08');
    expect(april.textsOf('label')).toEqual([
      'Извади Маруля Пролетна роза',
      'Засади Домат Ранна зора, 10 бр.',
    ]);
    TestBed.resetTestingModule();
    const february = await open('2027-02-10');
    expect(february.textsOf('label')).toEqual(['Засей разсад Домат Ранна зора, 14 бр.']);
    expect(february.textsOf('.places')).toEqual(['за Оранжерия запад']);
    TestBed.resetTestingModule();
    const august = await open('2027-08-16');
    expect(august.textsOf('label')).toEqual(['Махни колтуците']);
  });
});

describe('the days of a work', () => {
  const daysOf = async (day: string, ...chores: Partial<Chore>[]): Promise<string[]> => {
    const body = withChores(
      ...chores.map((chore, index) => choreOf({ id: `c-${index}`, ...chore })),
    );
    return (await open(day, { body })).textsOf('.when');
  };

  it('are one, the last one or both, by the week in which the work stands', async () => {
    expect(
      await daysOf(
        '2027-04-14',
        { from: '2027-04-12', to: '2027-04-12' },
        { from: '2027-04-12', to: '2027-04-18' },
        { from: '2027-04-12', to: '2027-05-02' },
        { from: '2027-04-14', to: '2027-04-16' },
        { from: '2027-04-15', to: '2027-04-30' },
      ),
    ).toEqual(['12 апр', 'до 18 апр', '12 апр – 2 май', '14 – 16 апр', '15 – 30 апр']);
  });

  it('are the shorter ones in the first and in the last week of a weekly chore', async () => {
    // From a Wednesday to a Friday.
    const weekly = { from: '2027-04-14', to: '2027-04-30', everyWeeks: 1 };
    expect(await daysOf('2027-04-14', weekly)).toEqual(['14 – 18 апр']);
    TestBed.resetTestingModule();
    expect(await daysOf('2027-04-20', weekly)).toEqual(['до 25 апр']);
    TestBed.resetTestingModule();
    expect(await daysOf('2027-04-30', weekly)).toEqual(['до 30 апр']);
  });

  it('are told against the week of its own first day when the work is late', async () => {
    const body = withChores(
      choreOf({ id: 'whole-week', from: '2027-04-12', to: '2027-04-18' }),
      choreOf({ id: 'longer', from: '2027-04-19', to: '2027-05-02' }),
      choreOf({ id: 'one-day', from: '2027-05-04', to: '2027-05-04' }),
    );
    const works = worksBetween(body, '2027-04-01', '2027-05-30');
    const { textsOf } = await open('2027-05-31', { body, works });
    expect(textsOf('.when')).toEqual(['до 18 апр', '19 апр – 2 май', '4 май']);
  });

  it('do not say the year when a chore goes over its end', async () => {
    expect(await daysOf('2027-12-31', { from: '2027-12-31', to: '2028-01-02' })).toEqual([
      '31 дек – 2 ян',
    ]);
    TestBed.resetTestingModule();
    expect(await daysOf('2028-01-01', { from: '2027-12-31', to: '2028-01-02' })).toEqual([
      '31 дек – 2 ян',
    ]);
  });

  it('are shown once for works of the same ones, and a screen reader gets them with each', async () => {
    const same = { from: '2027-04-14', to: '2027-04-14' };
    const body = withChores(
      choreOf({ ...same }),
      choreOf({ ...same, id: 'water', title: 'Полей' }),
    );
    const { textsOf, saidOf } = await open('2027-04-14', { body });
    expect(textsOf('.when:not(.visually-hidden)')).toEqual(['14 апр']);
    expect([saidOf(0), saidOf(1)]).toEqual(['14 апр', '14 апр']);
  });
});

describe('the box of a work', () => {
  const id = 'side-shoots:2027-08-16';

  it('asks for a tick and for its end, and leaves the decision to the page', async () => {
    const { set, boxes, isChecked, changes, press } = await open('2027-08-16');
    expect(isChecked()).toEqual([false]);
    await press(boxes()[0]);
    expect(changes).toEqual([{ work: id, done: true }]);
    await set('ticks', [tickOf(id)]);
    expect(isChecked()).toEqual([true]);
    await press(boxes()[0]);
    expect(changes.at(-1)).toEqual({ work: id, done: false });
  });

  it('is named by the words of the work, which can be pressed too', async () => {
    const { boxes } = await open('2027-08-16');
    const [box] = boxes();
    expect(box?.labels?.[0]?.textContent?.trim()).toBe('Махни колтуците');
  });

  it('shows a tick that arrives, with who it was and when, also to a screen reader', async () => {
    const { set, isChecked, textsOf, saidOf } = await open('2027-08-16');
    expect(textsOf('.state')).toEqual(['']);
    expect(saidOf(0)).toBe('до 22 авг');
    await set('ticks', [tickOf(id)]);
    expect(isChecked()).toEqual([true]);
    expect(textsOf('.done .state')).toEqual(['свършено на 13 апр, Гост']);
    expect(saidOf(0)).toBe('до 22 авг, свършено на 13 апр, Гост');
    await set('ticks', []);
    expect(isChecked()).toEqual([false]);
    expect(textsOf('.done')).toEqual([]);
  });

  it('goes back after a refusal, which its row says, and keeps the focus', async () => {
    const { set, boxes, isChecked, textsOf, press } = await open('2027-08-16');
    boxes()[0]?.focus();
    await press(boxes()[0]);
    await set('ticks', [tickOf(id)]);
    expect(textsOf('[role="alert"]')).toEqual([]);
    await set('ticks', []);
    await set('refused', new Set([id]));
    expect(isChecked()).toEqual([false]);
    expect(textsOf('li [role="alert"]')).toEqual(['Не се записа. Опитай пак.']);
    expect(document.activeElement).toBe(boxes()[0]);
  });

  it('goes back also when the refusal comes before the tick was ever drawn', async () => {
    const { set, boxes, isChecked, press } = await open('2027-08-16');
    await press(boxes()[0]);
    await set('refused', new Set([id]));
    expect(isChecked()).toEqual([false]);
  });
});

describe('the note of a work', () => {
  it('opens in its row and closes again, and stays open while other things change', async () => {
    const { set, textsOf, press } = await open('2027-08-16');
    const button = (): HTMLButtonElement => document.querySelector('app-work-list button, button')!;
    expect(button().textContent?.trim()).toBe('Как?');
    expect(button().getAttribute('aria-expanded')).toBe('false');
    await press(button());
    expect(textsOf('.note')).toEqual(['Сутрин, докато са малки.']);
    expect(button().getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById(button().getAttribute('aria-controls') ?? '')).not.toBeNull();

    await set('ticks', [tickOf('side-shoots:2027-08-16')]);
    await set('garden', { ...garden, name: 'По-нова градина' });
    expect(textsOf('.note')).toHaveLength(1);
    await press(button());
    expect(textsOf('.note')).toEqual([]);
  });

  it('is the one of the planting for its events, and there is no button without one', async () => {
    const { textsOf, press } = await open('2027-05-05');
    // The peppers have no note, unlike the beans that are sown on the same day.
    expect(textsOf('label')).toEqual([
      'Засей Фасул Жълта шушулка, 8 бр.',
      'Засади Пипер Сладък рог, 12 бр.',
    ]);
    expect(textsOf('button')).toEqual(['Как?']);
    await press(document.querySelector('li button') as HTMLElement);
    expect(textsOf('.note')).toEqual(['Катери се по пръти, събрани на върха.']);
  });
});

describe('the beds of a work', () => {
  const days = { from: '2027-04-14', to: '2027-04-14' };
  const both = choreOf({ ...days, beds: ['greenhouse-east', 'round-west', 'greenhouse-west'] });
  const placesOf = async (beds: string[]) => {
    const { textsOf, links } = await open('2027-04-12', {
      body: withChores(choreOf({ ...days, beds })),
    });
    return {
      words: textsOf('.places'),
      addresses: links().map((link) => link.getAttribute('href')),
    };
  };

  it('are links to the map on the day of the work', async () => {
    expect(await placesOf(['greenhouse-west', 'round-west'])).toEqual({
      words: ['Оранжерия запад, Кръгла леха запад'],
      addresses: ['/?day=2027-04-14&bed=greenhouse-west', '/?day=2027-04-14&bed=round-west'],
    });
  });

  it('are told by their structure when the chore has all of them', async () => {
    expect(await placesOf(both.beds)).toEqual({
      words: ['Оранжерия, Кръгла леха запад'],
      addresses: ['/?day=2027-04-14', '/?day=2027-04-14&bed=round-west'],
    });
  });

  it('are the whole garden when the chore names none, without a link', async () => {
    expect(await placesOf([])).toEqual({ words: ['цялата градина'], addresses: [] });
  });

  it('lead to the map from another page', async () => {
    const { links, chosen, press } = await open('2027-04-12', { body: withChores(both) });
    await press(links()[1]);
    expect(TestBed.inject(Router).url).toBe('/?day=2027-04-14&bed=round-west');
    expect(chosen).toEqual([]);
  });

  it('are chosen on the page that shows them, and another tab is left to the browser', async () => {
    const { links, chosen, press } = await open('2027-04-12', {
      body: withChores(both),
      bedsOnPage: true,
    });
    expect(links().map((link) => link.getAttribute('href'))).toEqual([
      '/?day=2027-04-14',
      '/?day=2027-04-14&bed=round-west',
    ]);
    // jsdom cannot follow a link, so the test stops it where the browser would begin.
    const seen: boolean[] = [];
    const stop = (event: Event): void => {
      seen.push(event.defaultPrevented);
      event.preventDefault();
    };
    document.addEventListener('click', stop);
    await press(links()[1], { ctrlKey: true });
    await press(links()[1], { shiftKey: true });
    await press(links()[1], { button: 1 });
    expect(chosen).toEqual([]);
    await press(links()[0]);
    await press(links()[1]);
    document.removeEventListener('click', stop);
    expect(seen).toEqual([false, false, false, true, true]);
    expect(chosen).toEqual([
      { day: '2027-04-14', bed: null },
      { day: '2027-04-14', bed: 'round-west' },
    ]);
    expect(TestBed.inject(Router).url).toBe('/');
  });
});
