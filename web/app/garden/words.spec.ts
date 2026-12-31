import { TestBed } from '@angular/core/testing';
import type { Bed, Garden, Planting } from '../../../shared/garden.ts';
import sample from '../../../samples/garden.json';
import {
  bedsWords,
  daysFromTo,
  dayWords,
  fullestDayWords,
  layoutWords,
  MONTHS,
  NBSP,
  seasonWords,
  SHORT_MONTHS,
  sizeWords,
  TODAY,
  untilWords,
  weekdayOf,
  weightWords,
} from './words';

const garden = sample as Garden;
const plantingOf = (id: string): Planting => garden.plantings.find((one) => one.id === id)!;
const bedOf = (id: string): Bed => garden.beds.find((one) => one.id === id)!;
// The texts here are written with plain spaces.
const plain = (text: string): string => text.replaceAll(NBSP, ' ');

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

describe('the words of a period', () => {
  it('tell the year only of a day outside the one on the page', () => {
    expect(plain(daysFromTo('2027-06-25', '2027-10-05', '2027'))).toBe('25 юни – 5 окт');
    expect(plain(daysFromTo('2026-12-31', '2027-01-01', '2027'))).toBe('31 дек 2026 – 1 ян');
    expect(plain(daysFromTo('2027-12-31', '2028-01-01', '2027'))).toBe('31 дек – 1 ян 2028');
  });

  it('tell a single day once', () => {
    expect(plain(daysFromTo('2027-06-25', '2027-06-25', '2027'))).toBe('25 юни');
  });
});

describe('the words of the beds in use', () => {
  const words = (standing: number, picked: number, total: number): string =>
    plain(bedsWords(standing, picked, total));

  it('tell how many beds have plants, and how many are picked when some are', () => {
    expect(words(2, 0, 16)).toBe('Растения има в 2 от 16 лехи.');
    expect(words(15, 13, 16)).toBe('Растения има в 15 от 16 лехи, бере се от 13.');
    expect(words(1, 1, 1)).toBe('Растения има в 1 от 1 леха, бере се от 1.');
  });

  it('tell that nothing grows, also in a garden without beds', () => {
    expect(words(0, 0, 16)).toBe('В лехите няма растения.');
    expect(words(0, 0, 0)).toBe('В лехите няма растения.');
  });

  it('keep a number with what it counts on one line, and break between the other words', () => {
    expect(bedsWords(15, 13, 16)).toBe(
      `Растения има в 15 от${NBSP}16${NBSP}лехи, бере се от${NBSP}13.`,
    );
  });
});

describe('the words with a day in them', () => {
  it('name the fullest day with its whole month, and its year when it is another one', () => {
    expect(plain(fullestDayWords('2027-07-15', '2027'))).toBe('Покажи най-пълния ден, 15 юли');
    expect(plain(fullestDayWords('2027-02-20', '2027'))).toBe('Покажи най-пълния ден, 20 февруари');
    expect(fullestDayWords('2027-02-20', '2026')).toBe(
      `Покажи най-пълния ден, 20${NBSP}февруари${NBSP}2027`,
    );
  });

  it('name the day until which a bed is free with a short month, and its year likewise', () => {
    expect(plain(untilWords('2027-03-02', '2027'))).toBe('до 2 март');
    expect(untilWords('2027-02-20', '2027')).toBe(`до${NBSP}20${NBSP}фев`);
    expect(plain(untilWords('2027-03-10', '2026'))).toBe('до 10 март 2027');
  });
});

describe('the words of a weight', () => {
  it.each([
    [0.0001, '1 г'],
    [0.3, '300 г'],
    [0.999, '999 г'],
    [0.9994, '999 г'],
    [0.9996, '1,0 кг'],
    [1, '1,0 кг'],
    [1.04, '1,0 кг'],
    [1.25, '1,3 кг'],
    [8, '8,0 кг'],
    [9.94, '9,9 кг'],
    [9.96, '10 кг'],
    [10, '10 кг'],
    [10.04, '10 кг'],
    [10.4, '10 кг'],
    [22.5, '23 кг'],
  ])('%d kg are „%s“', (kg, words) => {
    expect(plain(weightWords(kg))).toBe(words);
  });
});

describe('the words of a size', () => {
  const west = bedOf('greenhouse-west');

  it('tell the length and the width in metres, however the bed lies', () => {
    expect(plain(sizeWords(west))).toBe('4,6 × 1,2 м, дълбочина 40 см');
    expect(plain(sizeWords(bedOf('open-bed')))).toBe('1,2 × 3 м, дълбочина 30 см');
    expect(plain(sizeWords(bedOf('crate-1')))).toBe('0,4 × 0,6 м, дълбочина 25 см');
  });

  it('have at most two decimals', () => {
    const odd = { ...west, length: 340.4, width: 100.5, depth: 22.5 };
    expect(plain(sizeWords(odd))).toBe('3,4 × 1,01 м, дълбочина 22,5 см');
  });

  it('tell the diameter of a round bed in centimetres', () => {
    expect(plain(sizeWords({ ...bedOf('round-west'), width: 80, length: 80, depth: 48 }))).toBe(
      'Ø 80 см, дълбочина 48 см',
    );
  });
});

describe('the words of a season', () => {
  const words = (planting: Planting, year = '2027'): string => plain(seasonWords(planting, year));
  const thyme = plantingOf('thyme');

  it('begin with the seedlings when there are some', () => {
    expect(words(plantingOf('early-tomatoes'))).toBe(
      'разсад от 10 фев, засажда се 8 апр, бере се 20 юни – 15 сеп',
    );
  });

  it('tell what is sown in the bed', () => {
    expect(words(plantingOf('spring-carrots'))).toBe('сее се 20 март, бере се 15 юни – 10 юли');
  });

  it('end with what stays', () => {
    expect(words(thyme)).toBe('засажда се 15 апр, бере се 1 юни – 30 сеп, остава');
    expect(words({ ...thyme, harvest: null, from: '2026-04-15' })).toBe(
      'засажда се 15 апр 2026, остава',
    );
  });

  it('say nothing of picking when nothing is picked', () => {
    expect(words({ ...thyme, harvest: null, to: '2027-10-01' })).toBe('засажда се 15 апр');
  });
});

describe('the words of a layout', () => {
  const west = bedOf('greenhouse-west');
  const tomatoes = plantingOf('early-tomatoes');
  const words = (bed: Bed, planting: Planting): string => plain(layoutWords(bed, planting));
  const inGrid = (layout: object, count: number): Planting =>
    ({ ...tomatoes, count, layout: { ...tomatoes.layout, ...layout } }) as Planting;
  const inRing = (radius: number, count: number): Planting => ({
    ...tomatoes,
    count,
    layout: { kind: 'ring', radius },
  });

  it('tell the smaller gap within a row and the larger one between the rows', () => {
    expect(words(west, tomatoes)).toBe('на 50 см един от друг, 2 реда на 60 см');
    expect(words(west, inGrid({ columnGap: 40 }, 10))).toBe(
      'на 40 см един от друг, 5 реда на 50 см',
    );
    // With equal gaps the rows run along the width.
    expect(words(west, inGrid({ columnGap: 50 }, 10))).toBe(
      'на 50 см един от друг, 5 реда на 50 см',
    );
  });

  it('count only the rows in which something stands', () => {
    expect(words(west, inGrid({ columnGap: 40 }, 5))).toBe(
      'на 40 см един от друг, 3 реда на 50 см',
    );
    expect(words(west, inGrid({ columns: 3 }, 2))).toBe('на 60 см един от друг');
  });

  it('tell one gap when all plants stand in one line', () => {
    expect(words(west, inGrid({ columns: 1 }, 5))).toBe('на 50 см един от друг');
    expect(words(west, inGrid({ rows: 1, columns: 3, columnGap: 22.5 }, 3))).toBe(
      'на 22,5 см един от друг',
    );
    // Also when they are so dense that they are drawn as a line.
    expect(words(west, inGrid({ rows: 40, columns: 1, rowGap: 3 }, 40))).toBe(
      'на 3 см един от друг',
    );
  });

  it('tell only how far apart the lines of a dense planting are', () => {
    expect(words(bedOf('open-bed'), plantingOf('spring-carrots'))).toBe('в редове през 20 см');
    const upright = { columns: 5, rows: 40, columnGap: 8, rowGap: 3 };
    expect(words(west, inGrid(upright, 200))).toBe('в редове през 8 см');
  });

  it('tell where a single plant stands', () => {
    expect(words(west, inGrid({ x: 60, y: 230 }, 1))).toBe('в средата');
    expect(words(west, inGrid({ x: 60, y: 229 }, 1))).toBe(
      'на 60 см от западния край и 229 см от северния край',
    );
    // As far from the middle as a sum of decimals may be, and as little as the words can tell.
    expect(words(west, inGrid({ x: 60.000000001, y: 230 }, 1))).toBe('в средата');
    expect(words(west, inGrid({ x: 60.01, y: 230 }, 1))).toBe(
      'на 60,01 см от западния край и 230 см от северния край',
    );
  });

  it('tell the ring, and the one plant that stands on it', () => {
    const round = bedOf('round-west');
    expect(words(round, inRing(28, 5))).toBe('в кръг на 28 см от средата');
    expect(words(round, inRing(28, 1))).toBe('на 28 см северно от средата');
    expect(words(round, inRing(0, 1))).toBe('в средата');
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
