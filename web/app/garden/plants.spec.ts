import type { Bed, Planting } from '../../../shared/garden.ts';
import { dottedLines, symbolOf, widthOn, type DottedLine } from './plants';

const bed: Bed = {
  id: 'bed',
  name: 'Леха',
  kind: 'raised',
  x: 0,
  y: 0,
  width: 300,
  length: 120,
  depth: 30,
  structure: null,
  note: '',
};

const tomatoes: Planting = {
  id: 'tomatoes',
  bed: 'bed',
  variety: 'tomato',
  count: 6,
  layout: { kind: 'grid', x: 30, y: 30, columns: 3, rows: 2, columnGap: 60, rowGap: 60 },
  spread: 60,
  start: 'planted',
  seedlings: { sow: '2027-02-10', count: 8 },
  from: '2027-05-01',
  to: '2027-09-30',
  harvest: { from: '2027-08-09', to: '2027-09-15' },
  yieldKg: null,
  note: '',
};

const carrots: Planting = {
  ...tomatoes,
  id: 'carrots',
  count: 30,
  layout: { kind: 'grid', x: 10, y: 20, columns: 12, rows: 3, columnGap: 3, rowGap: 20 },
  spread: 6,
  start: 'sown',
  seedlings: null,
};

describe('the width of a plant', () => {
  it('begins at a third for a planted seedling and at an eighth for a sown one', () => {
    expect(widthOn(tomatoes, '2027-05-01')).toBeCloseTo(20);
    expect(widthOn({ ...tomatoes, start: 'sown' }, '2027-05-01')).toBeCloseTo(7.5);
  });

  it('grows fast at first: a quarter of the way brings half of the growth', () => {
    // Picking begins 100 days after the planting.
    expect(widthOn(tomatoes, '2027-05-26')).toBeCloseTo(40);
  });

  it('is the whole spread from the first day of picking on', () => {
    expect(widthOn(tomatoes, '2027-08-09')).toBe(60);
    expect(widthOn(tomatoes, '2027-09-20')).toBe(60);
  });

  it('is the whole spread after 60 days when nothing is picked', () => {
    const flowers = { ...tomatoes, harvest: null };
    expect(widthOn(flowers, '2027-05-16')).toBeCloseTo(40);
    expect(widthOn(flowers, '2027-06-30')).toBe(60);
  });

  it('grows as slowly when the 60 days end after the last day of the calendar', () => {
    const late = { ...tomatoes, from: '9999-12-01', to: null, harvest: null };
    expect(widthOn(late, '9999-12-01')).toBeCloseTo(20);
    expect(widthOn(late, '9999-12-16')).toBeCloseTo(40);
  });

  it('is the whole spread at once when picking begins on the first day', () => {
    const ready = { ...tomatoes, harvest: { from: '2027-05-01', to: '2027-06-01' } };
    expect(widthOn(ready, '2027-05-01')).toBe(60);
  });
});

describe('the dotted lines', () => {
  // A dash of no length and a gap, again and again, puts a dot at the start and after every gap.
  const dotsOf = ({ x1, y1, x2, y2, gap }: DottedLine): number =>
    Math.floor((x2 - x1 + y2 - y1) / gap) + 1;

  it('stand for a dense grid, a line for each row and a dot for each plant', () => {
    const lines = dottedLines(bed, carrots);
    expect(lines?.map(({ y1, y2 }) => [y1, y2])).toEqual([
      [20, 20],
      [40, 40],
      [60, 60],
    ]);
    // The last row has only six plants.
    expect(lines?.map((line) => [line.x1, dotsOf(line)])).toEqual([
      [10, 12],
      [10, 12],
      [10, 6],
    ]);
    expect(lines?.every(({ gap }) => gap === 3)).toBe(true);
  });

  it('follow the columns when the plants stand closer from north to south', () => {
    const lines = dottedLines(bed, {
      ...carrots,
      layout: { kind: 'grid', x: 10, y: 20, columns: 4, rows: 8, columnGap: 20, rowGap: 4 },
    });
    expect(lines?.map((line) => [line.x1, line.x2, dotsOf(line)])).toEqual([
      [10, 10, 8],
      [30, 30, 8],
      [50, 50, 7],
      [70, 70, 7],
    ]);
  });

  it('are not drawn for few plants, for wide gaps or for a ring', () => {
    expect(dottedLines(bed, { ...carrots, count: 24 })).toBeNull();
    expect(
      dottedLines(bed, {
        ...carrots,
        layout: { kind: 'grid', x: 10, y: 20, columns: 12, rows: 3, columnGap: 12, rowGap: 20 },
      }),
    ).toBeNull();
    expect(dottedLines(bed, { ...carrots, layout: { kind: 'ring', radius: 40 } })).toBeNull();
  });
});

describe('the symbol of a plant', () => {
  const paints = (ripe: boolean) =>
    symbolOf('fruit', '#d64532', ripe).map(({ attributes }) => attributes['fill']);

  it('bears fruits in the colour of the crop only while it is picked', () => {
    expect(paints(false)).not.toContain('#d64532');
    expect(paints(true).filter((fill) => fill === '#d64532')).toHaveLength(5);
  });
});
