import type { Planting } from './garden.ts';

// What a planting becomes with another number of roots, or null when it has no place for them. Whether
// the garden allows them, only its rules can tell.
export function withRoots(
  { count, layout, seedlings, yieldKg }: Planting,
  roots: number,
  seedlingsSown: boolean,
): Pick<Planting, 'count' | 'yieldKg' | 'seedlings'> | null {
  // A ring is always full: it has no free place that one more could fill.
  const places = layout.kind === 'grid' ? layout.columns * layout.rows : count;
  if (roots > places) {
    return null;
  }
  return {
    count: roots,
    yieldKg: yieldKg === null ? null : (yieldKg / count) * roots,
    // By as many as the roots, so that the reserve stays.
    seedlings:
      seedlings === null || seedlingsSown
        ? seedlings
        : { ...seedlings, count: Math.max(1, seedlings.count + roots - count) },
  };
}
