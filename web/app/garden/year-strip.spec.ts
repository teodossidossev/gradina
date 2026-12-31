import { TestBed } from '@angular/core/testing';
import type { Bed, Garden, Planting } from '../../../shared/garden.ts';
import { YearStrip } from './year-strip';

const square: Bed = {
  id: 'square',
  name: 'Квадратна',
  kind: 'raised',
  x: 0,
  y: 0,
  width: 100,
  length: 100,
  depth: 30,
  structure: null,
  note: '',
};
const round: Bed = { ...square, id: 'round', name: 'Кръгла', kind: 'round', x: 200 };

const lettuce: Planting = {
  id: 'lettuce',
  bed: 'square',
  variety: 'lettuce',
  count: 1,
  layout: { kind: 'ring', radius: 0 },
  spread: 30,
  start: 'planted',
  seedlings: null,
  from: '2027-01-04',
  to: '2027-01-17',
  harvest: { from: '2027-01-11', to: '2027-01-17' },
  yieldKg: null,
  note: '',
};

const garden: Garden = {
  name: 'Градина',
  area: { width: 300, length: 100 },
  frost: { until: '04-18', from: '10-25' },
  structures: [],
  beds: [square, round],
  crops: [],
  varieties: [],
  plantings: [
    lettuce,
    { ...lettuce, id: 'late', bed: 'round', from: '2027-12-31', to: null, harvest: null },
  ],
  notes: [],
  chores: [],
  journal: [],
};

async function open(inputs: Partial<{ garden: Garden; day: string; today: string }> = {}) {
  const fixture = TestBed.createComponent(YearStrip);
  const all = { garden, day: '2027-06-28', today: '2027-06-28', ...inputs };
  for (const [name, value] of Object.entries(all)) {
    fixture.componentRef.setInput(name, value);
  }
  await fixture.whenStable();
  const strip = fixture.nativeElement as HTMLElement;
  const input = strip.querySelector('input') as HTMLInputElement;
  const numbers = (selector: string, name: string): number[] =>
    [...strip.querySelectorAll(selector)].map((one) => Number(one.getAttribute(name)));
  return { fixture, strip, input, numbers };
}

describe('YearStrip', () => {
  it('says the day in words to a screen reader', async () => {
    const { input } = await open();
    expect(input.getAttribute('aria-label')).toBe('Ден от годината');
    expect(input.getAttribute('aria-valuetext')).toBe('28 юни');
    expect(input.valueAsNumber).toBe(178);
  });

  it('takes the focus for the keyboard', async () => {
    const { fixture, input } = await open();
    fixture.componentInstance.focus();
    expect(document.activeElement).toBe(input);
  });

  it('chooses the day to which it is moved, one step a day', async () => {
    const { fixture, input } = await open();
    const chosen: string[] = [];
    fixture.componentInstance.dayChange.subscribe((day) => chosen.push(day));
    for (const value of [input.min, '179', input.max]) {
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
    expect(chosen).toEqual(['2027-01-01', '2027-06-29', '2027-12-31']);
  });

  it('reaches the last day of a leap year', async () => {
    const { input } = await open({ day: '2028-12-31' });
    expect(input.valueAsNumber).toBe(365);
    expect(input.max).toBe('365');
  });

  it('fills a week by the area of the beds in use on its fourth day', async () => {
    const { numbers } = await open();
    const full = numbers('.standing', 'height');
    expect(full).toHaveLength(53);
    // The square has 10 000 of 17 854 cm2.
    expect(full[0]).toBeCloseTo(56.01, 1);
    expect(full[1]).toBeCloseTo(56.01, 1);
    expect(full[2]).toBe(0);
    // The last column has only 31 December, the day on which the round bed is planted.
    expect(full[51]).toBe(0);
    expect(full[52]).toBeCloseTo(43.99, 1);
  });

  it('takes 31 December for the last column of a leap year too', async () => {
    const { numbers } = await open({
      day: '2028-06-28',
      garden: { ...garden, plantings: [{ ...lettuce, from: '2028-12-31', to: null }] },
    });
    expect(numbers('.standing', 'height')[52]).toBeCloseTo(56.01, 1);
  });

  it('shows in red the part that is picked, from below', async () => {
    const { numbers } = await open();
    const picked = numbers('.picked', 'height');
    expect(picked[0]).toBe(0);
    expect(picked[1]).toBeCloseTo(56.01, 1);
    expect(numbers('.picked', 'y')[1]).toBeCloseTo(43.99, 1);
  });

  it('is empty for a garden without beds', async () => {
    const { numbers } = await open({ garden: { ...garden, beds: [], plantings: [] } });
    expect(numbers('.standing', 'height').every((height) => height === 0)).toBe(true);
  });

  it('shows frost until the last day of spring and from the first one of autumn', async () => {
    const { numbers } = await open();
    // 18 April is the 108th day and 25 October the 298th of 365.
    expect(numbers('.frost', 'x')).toEqual([0, 297]);
    expect(numbers('.frost', 'width')).toEqual([108, 68]);
    const without = await open({ garden: { ...garden, frost: null } });
    expect(without.numbers('.frost', 'x')).toEqual([]);
  });

  it('marks today only in its own year', async () => {
    const { strip } = await open();
    expect(strip.querySelector('.today')).not.toBeNull();
    const other = await open({ day: '2028-06-28' });
    expect(other.strip.querySelector('.today')).toBeNull();
  });

  it('has the month of the day in bold', async () => {
    const { strip } = await open();
    expect(strip.querySelector('.month.chosen')?.textContent).toContain('юни');
  });
});
