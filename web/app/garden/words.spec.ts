import { TestBed } from '@angular/core/testing';
import type { Bed, Garden, Planting } from '../../../shared/garden.ts';
import sample from '../../../samples/garden.json';
import {
  amountWords,
  bedsWords,
  daysFromTo,
  dayWords,
  doneWords,
  fullestDayWords,
  layoutWords,
  MONTHS,
  NBSP,
  nearDaysWords,
  nothingToDoWords,
  pickedWords,
  seasonWords,
  SHORT_MONTHS,
  sizeWords,
  TODAY,
  untilWords,
  weekdayOf,
  weekWords,
  weightWords,
  wishComparisonWords,
  wishFieldWords,
  wishOfText,
  wishWords,
  workDaysWords,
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

describe('the words of days near each other', () => {
  const words = (from: string, to: string, months = MONTHS): string =>
    plain(nearDaysWords({ from, to }, months));

  it('say the month once when it is one, and otherwise at both ends, and never the year', () => {
    expect(words('2027-04-12', '2027-04-18')).toBe('12 – 18 април');
    expect(words('2027-04-26', '2027-05-02')).toBe('26 април – 2 май');
    expect(words('2027-12-27', '2027-12-31')).toBe('27 – 31 декември');
    expect(words('2027-12-31', '2028-01-02', SHORT_MONTHS)).toBe('31 дек – 2 ян');
    // The same month of two years is not one.
    expect(words('2027-04-12', '2028-04-18')).toBe('12 април – 18 април');
  });

  it('say a single day once', () => {
    expect(words('2028-01-01', '2028-01-01')).toBe('1 януари');
  });

  it('say of weeks without a work that nothing is planned', () => {
    expect(plain(nothingToDoWords({ from: '2027-04-19', to: '2027-05-02' }))).toBe(
      '19 април – 2 май: нищо по плана',
    );
  });
});

describe('the words of the days of a work', () => {
  const week = { from: '2027-04-12', to: '2027-04-18' };
  const words = (day: string, until: string): string => plain(workDaysWords({ day, until }, week));

  it.each([
    ['one day', '2027-04-14', '2027-04-14', '14 апр'],
    ['one day, the Monday', '2027-04-12', '2027-04-12', '12 апр'],
    ['the whole week', '2027-04-12', '2027-04-18', 'до 18 апр'],
    ['from the Monday, but not to the Sunday', '2027-04-12', '2027-04-16', 'до 16 апр'],
    ['from before the week', '2027-03-20', '2027-04-16', 'до 16 апр'],
    ['from the Tuesday to the Sunday', '2027-04-13', '2027-04-18', '13 – 18 апр'],
    ['inside the week', '2027-04-14', '2027-04-16', '14 – 16 апр'],
    ['one day longer than the week', '2027-04-12', '2027-04-19', '12 – 19 апр'],
    ['longer than the week', '2027-04-12', '2027-05-02', '12 апр – 2 май'],
    ['from before the week and longer', '2027-03-20', '2027-04-19', '20 март – 19 апр'],
  ])('tell %s', (_, day, until, expected) => {
    expect(words(day, until)).toBe(expected);
  });
});

describe('the words of a work that is done', () => {
  it('tell the day and who it was, and the year of a day in another one', () => {
    const tick = { work: 'feeding', day: '2027-04-13', who: 'Гост' };
    expect(plain(doneWords(tick, '2027'))).toBe('свършено на 13 апр, Гост');
    expect(plain(doneWords(tick, '2028'))).toBe('свършено на 13 апр 2027, Гост');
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

describe('the field of a wish', () => {
  it.each([
    [2.5, '2,5'],
    [60, '60'],
    [null, ''],
    [2.255, '2,26'],
    [10000, '10 000'],
  ])('shows %s as „%s“', (kg, text) => {
    expect(plain(wishFieldWords(kg))).toBe(text);
  });

  it.each([
    ['45', 45],
    ['2,5', 2.5],
    ['2.5', 2.5],
    [' 2,5 ', 2.5],
    ['2,', 2],
    [',5', 0.5],
    ['10 000', 10000],
    [`10${NBSP}000`, 10000],
    ['', null],
    ['  ', null],
    // Rounded to two decimals, by the digits that were written.
    ['1,005', 1.01],
    ['2,554', 2.55],
    // The limits hold after the rounding.
    ['0,01', 0.01],
    ['0,005', 0.01],
    ['10000,004', 10000],
  ])('is read from „%s“ as %s', (text, kg) => {
    expect(wishOfText(text)).toBe(kg);
  });

  it.each([
    'много',
    '45 кг',
    '-45',
    '1e3',
    '2,5,5',
    '2 5',
    ',',
    'NaN',
    'Infinity',
    '9'.repeat(400),
    '0',
    '0,004',
    '0,0049999',
    '10000,005',
    '10000,01',
    '10001',
  ])('is no wish with „%s“', (text) => {
    expect(wishOfText(text)).toBeUndefined();
  });
});

describe('the words of what a crop gives', () => {
  const whole = (kg: number) => ({ kg, isWhole: true });
  const part = (kg: number) => ({ kg, isWhole: false });

  it('tell the roots and the harvest, as far as it is known', () => {
    expect(plain(amountWords(17, whole(56)))).toBe('17 корена, около 56 кг');
    expect(plain(amountWords(17, part(52.5)))).toBe('17 корена, поне 53 кг');
    expect(plain(amountWords(6, null))).toBe('6 корена, добивът не е известен');
    expect(plain(amountWords(6, whole(0.4)))).toBe('6 корена, около 400 г');
  });

  it('say a single root in the singular', () => {
    expect(plain(amountWords(1, whole(3.5)))).toBe('1 корен, около 3,5 кг');
    expect(plain(amountWords(21, null))).toBe('21 корена, добивът не е известен');
  });

  it('keep a number with what it counts on one line', () => {
    expect(amountWords(17, whole(56))).toBe(`17${NBSP}корена, около 56${NBSP}кг`);
    expect(wishWords(60, null)).toBe(`искаме 60${NBSP}кг`);
  });

  it('tell what was picked of what was expected, as far as that is known', () => {
    expect(plain(pickedWords(12.4, whole(56)))).toBe('набрани 12,4 кг от около 56 кг');
    expect(plain(pickedWords(12.4, part(52.5)))).toBe('набрани 12,4 кг от поне 53 кг');
    expect(plain(pickedWords(12.4, null))).toBe('набрани 12,4 кг');
    expect(plain(pickedWords(0.25, whole(0.4)))).toBe('набрани 0,25 кг от около 400 г');
    expect(pickedWords(12.4, whole(56))).toBe(`набрани 12,4${NBSP}кг от около 56${NBSP}кг`);
  });

  it.each([
    [4, '4 кг'],
    // As the sum of 2.3 and 1.05 comes out.
    [3.3499999999999996, '3,35 кг'],
    // The same of 1.005 and 1.01, which is 2.015.
    [2.0149999999999997, '2,02 кг'],
    [2.0149, '2,01 кг'],
    [0.014, '0,01 кг'],
    [0.015, '0,02 кг'],
    [99.994, '99,99 кг'],
    [99.995, '100 кг'],
    [12345.6, '12 345,6 кг'],
    // The tiniest weight is still not nothing.
    [0.01, '0,01 кг'],
    [0.005, '0,01 кг'],
    [0.0049, '0,01 кг'],
    [0.000001, '0,01 кг'],
  ])('write picked %d kg with at most two decimals', (kg, words) => {
    expect(plain(pickedWords(kg, null))).toBe(`набрани ${words}`);
  });

  it('compare the harvest with the wish', () => {
    expect(plain(wishWords(60, whole(56)))).toBe('искаме 60 кг, стига');
    expect(plain(wishWords(30, whole(22.5)))).toBe('искаме 30 кг, с 7,5 кг по-малко');
    expect(plain(wishWords(12, whole(25)))).toBe('искаме 12 кг, с 13 кг повече');
    // Exactly a tenth is still enough, a gram more is not.
    expect(plain(wishWords(60, whole(54)))).toBe('искаме 60 кг, стига');
    expect(plain(wishWords(60, whole(53.999)))).toBe('искаме 60 кг, с 6,0 кг по-малко');
  });

  it('compare nothing when the harvest is not known for every planting, or at all', () => {
    expect(plain(wishWords(60, part(52.5)))).toBe('искаме 60 кг');
    expect(plain(wishWords(60, null))).toBe('искаме 60 кг');
  });

  it.each([
    [0.01, '0,01 кг'],
    [0.5, '0,5 кг'],
    [2.255, '2,26 кг'],
    [12.5, '12,5 кг'],
    [9999.999, '10 000 кг'],
    [10000, '10 000 кг'],
  ])('write a wish of %d kg with at most two decimals', (kg, words) => {
    expect(plain(wishWords(kg, null))).toBe(`искаме ${words}`);
  });

  it('compare without the wish itself, for a row that has it in a field', () => {
    expect(plain(wishComparisonWords(45, whole(56)))).toBe('с 11 кг повече');
    expect(plain(wishComparisonWords(60, whole(56)))).toBe('стига');
    expect(plain(wishComparisonWords(30, whole(22.5)))).toBe('с 7,5 кг по-малко');
  });

  it.each([
    ['without a wish', null, whole(56)],
    ['with an unknown harvest', 60, null],
    ['with a harvest that is known in part', 60, part(52.5)],
  ])('have no comparison %s', (_, wishKg, harvest) => {
    expect(wishComparisonWords(wishKg, harvest)).toBe('');
  });

  it('tell the same for a week of picking', () => {
    expect(plain(weekWords(56, 123, 60))).toBe(
      'на седмица, докато се бере: около 3,2 кг, искаме 3,4 кг',
    );
    expect(plain(weekWords(23, 53, null))).toBe('на седмица, докато се бере: около 3,0 кг');
  });

  it('take a few days of picking for a whole week', () => {
    const words = 'на седмица, докато се бере: около 5,0 кг, искаме 4,0 кг';
    expect(plain(weekWords(5, 1, 4))).toBe(words);
    expect(plain(weekWords(5, 7, 4))).toBe(words);
    expect(plain(weekWords(5, 8, 4))).not.toBe(words);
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
