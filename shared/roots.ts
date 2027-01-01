import type { Garden, Planting } from './garden.ts';
import { checkGarden, type Finding } from './rules.ts';

type Layout = Planting['layout'];

// The sine and the product with it are off by a few units in the last binary place. Without this,
// six plants on a ring with a radius of 30 cm would stand a little less than 30 cm apart.
const ROUNDING = 16 * Number.EPSILON;

// What a planting of the garden becomes with another number of roots, or null when it has no place
// for them. Whether the garden allows a root in a place that the grid has free, or fewer roots on a
// ring, only its rules can tell.
export function withRoots(
  garden: Garden,
  planting: Planting,
  roots: number,
  seedlingsSown: boolean,
): Pick<Planting, 'count' | 'layout' | 'yieldKg' | 'seedlings'> | null {
  const { count, seedlings, yieldKg } = planting;
  const layout = layoutFor(garden, planting, roots);
  if (layout === null) {
    return null;
  }
  return {
    count: roots,
    layout,
    yieldKg: yieldKg === null ? null : (yieldKg / count) * roots,
    // By as many as the roots, so that the reserve stays.
    seedlings:
      seedlings === null || seedlingsSown
        ? seedlings
        : { ...seedlings, count: Math.max(1, seedlings.count + roots - count) },
  };
}

// A new place is made only for a single root more, which is what the page asks for.
function layoutFor(garden: Garden, planting: Planting, roots: number): Layout | null {
  const { count, layout } = planting;
  const places = layout.kind === 'grid' ? layout.columns * layout.rows : count;
  if (roots <= places) {
    return layout;
  }
  if (roots > count + 1) {
    return null;
  }
  // A remark tells the smallest distance between two plantings in its text. So where they are too
  // near already, one more root is allowed when that distance stays the same.
  const before = findingsWith(garden, planting);
  const isAllowed = (grown: Layout): boolean =>
    findingsWith(garden, { ...planting, count: roots, layout: grown }).every(({ at, text }) =>
      before.some((known) => known.at === at && known.text === text),
    );
  return layoutsWithNewPlace(planting).find(isAllowed) ?? null;
}

// The layouts that a full one can become, the best one first. The rules of the garden do not look at
// the distance between plants of one planting, so it is kept here.
function layoutsWithNewPlace({ count, layout, spread }: Planting): Layout[] {
  if (layout.kind === 'ring') {
    const apart = 2 * layout.radius * Math.sin(Math.PI / (count + 1));
    return apart * (1 + ROUNDING) >= spread ? [layout] : [];
  }
  const { columns, rows, columnGap, rowGap } = layout;
  // With a single place in a direction no two plants stand at its gap yet, so the stored number may
  // be too small for them.
  const gapAlong = (places: number, gap: number): number =>
    places === 1 ? Math.max(gap, spread) : gap;
  const longerRow = { ...layout, columns: columns + 1, columnGap: gapAlong(columns, columnGap) };
  const oneMoreRow = { ...layout, rows: rows + 1, rowGap: gapAlong(rows, rowGap) };
  // The places fill row by row, so one more column would move the plants of every row but the first.
  return rows === 1 ? [longerRow, oneMoreRow] : [oneMoreRow];
}

function findingsWith(garden: Garden, planting: Planting): Finding[] {
  const plantings = garden.plantings.map((one) => (one.id === planting.id ? planting : one));
  const { errors, remarks } = checkGarden({ ...garden, plantings });
  return [...errors, ...remarks];
}
