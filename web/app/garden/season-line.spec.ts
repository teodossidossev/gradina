import { TestBed } from '@angular/core/testing';
import type { Planting } from '../../../shared/garden.ts';
import { SeasonLine } from './season-line';

const tomatoes: Planting = {
  id: 'tomatoes',
  bed: 'west',
  variety: 'tomato',
  count: 5,
  layout: { kind: 'ring', radius: 20 },
  spread: 50,
  start: 'planted',
  seedlings: { sow: '2027-01-02', count: 8 },
  from: '2027-01-11',
  to: '2027-02-28',
  harvest: { from: '2027-02-01', to: '2027-02-20' },
  yieldKg: null,
  note: '',
};

async function open(planting: Partial<Planting>, day = '2027-06-28') {
  const fixture = TestBed.createComponent(SeasonLine);
  fixture.componentRef.setInput('planting', { ...tomatoes, ...planting });
  fixture.componentRef.setInput('day', day);
  await fixture.whenStable();
  const line = fixture.nativeElement as HTMLElement;
  const numberOf = (element: Element | null, name: string): number =>
    Number((element as HTMLElement).style.getPropertyValue(name));
  return {
    // The kind of every period with its first day and its number of days.
    periods: [...line.querySelectorAll('.period')].map((one) => [
      one.className.replace('period', '').trim(),
      numberOf(one, '--start'),
      numberOf(one, '--length'),
    ]),
    days: numberOf(line, '--days'),
    mark: numberOf(line.querySelector('.day'), '--day'),
  };
}

describe('SeasonLine', () => {
  it('shows the seedlings, the days in the bed and the picking, each to its last day', async () => {
    const { periods, days } = await open({});
    expect(days).toBe(365);
    expect(periods).toEqual([
      ['seedling', 1, 9],
      ['growing', 10, 21],
      ['harvest', 31, 20],
      ['growing', 51, 8],
    ]);
  });

  it('begins with the year when the planting began before it', async () => {
    const { periods } = await open({
      seedlings: { sow: '2026-11-01', count: 8 },
      from: '2026-12-01',
    });
    expect(periods[0]).toEqual(['growing', 0, 31]);
    const { periods: raised } = await open({ seedlings: { sow: '2026-12-01', count: 8 } });
    expect(raised[0]).toEqual(['seedling', 0, 10]);
  });

  it('ends with the year when the planting goes on after it', async () => {
    const late = { seedlings: null, from: '2027-12-01', to: '2028-03-01' };
    const harvest = { from: '2027-12-31', to: '2028-02-01' };
    expect((await open({ ...late, harvest })).periods).toEqual([
      ['growing', 334, 30],
      ['harvest', 364, 1],
    ]);
    const stays = { seedlings: null, from: '2026-04-15', to: null, harvest: null };
    expect((await open(stays)).periods).toEqual([['growing', 0, 365]]);
  });

  it('marks the day, also the last one of a leap year', async () => {
    expect((await open({}, '2027-01-01')).mark).toBe(0);
    expect(await open({}, '2028-12-31')).toEqual({ periods: [], days: 366, mark: 365 });
  });
});
