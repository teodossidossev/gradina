import { TestBed } from '@angular/core/testing';
import { dayWords, MONTHS, SHORT_MONTHS, TODAY, weekdayOf } from './words';

describe('the words of a day', () => {
  it('keeps the day and its month on one line', () => {
    expect(dayWords('2027-06-28')).toBe('28 юни');
    expect(dayWords('2027-04-01')).toBe('1 април');
  });

  it('writes the month short where there is little room', () => {
    expect(dayWords('2027-09-05', SHORT_MONTHS)).toBe('5 сеп');
  });

  it('names the day of the week', () => {
    expect(weekdayOf('2027-06-28')).toBe('понеделник');
    expect(weekdayOf('2027-01-03')).toBe('неделя');
    expect(weekdayOf('2028-02-29')).toBe('вторник');
  });

  it('has the twelve months, long and short', () => {
    expect(MONTHS).toHaveLength(12);
    expect(SHORT_MONTHS).toHaveLength(12);
  });
});

describe('today', () => {
  afterEach(() => vi.useRealTimers());

  it('is the date on the calendar of the reader, not the one of UTC', () => {
    // Both are minutes from midnight, so that every zone but UTC itself has another date in one.
    for (const [hour, minute] of [
      [0, 5],
      [23, 55],
    ] as const) {
      vi.useFakeTimers({ now: new Date(2027, 2, 9, hour, minute) });
      expect(TestBed.inject(TODAY)()).toBe('2027-03-09');
    }
  });
});
