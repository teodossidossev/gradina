import { daysBetween, type Day } from './day.ts';
import type { Bed, Garden, Planting } from './garden.ts';

// The middle of a plant in centimetres from the bed's north-west corner.
export interface Place {
  x: number;
  y: number;
}

export type Stage = 'before' | 'seedling' | 'growing' | 'harvest' | 'over';

// In the order in which the events of one day are told.
const EVENT_KINDS = ['sow_seedlings', 'sow', 'plant', 'harvest', 'clear'] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

export interface GardenEvent {
  day: Day;
  kind: EventKind;
  planting: Planting;
}

export function placesOf(bed: Bed, planting: Planting): Place[] {
  const { count, layout } = planting;
  if (layout.kind === 'grid') {
    // Plants for which the grid has no place are an error of the garden and stand nowhere.
    return Array.from({ length: Math.min(count, layout.columns * layout.rows) }, (_, index) => ({
      x: layout.x + (index % layout.columns) * layout.columnGap,
      y: layout.y + Math.floor(index / layout.columns) * layout.rowGap,
    }));
  }
  return Array.from({ length: count }, (_, index) => {
    const angle = (2 * Math.PI * index) / count;
    return {
      x: bed.width / 2 + layout.radius * Math.sin(angle),
      y: bed.length / 2 - layout.radius * Math.cos(angle),
    };
  });
}

export function stageOn(planting: Planting, day: Day): Stage {
  const { seedlings, from, to, harvest } = planting;
  if (day < from) {
    return seedlings !== null && day >= seedlings.sow ? 'seedling' : 'before';
  }
  if (to !== null && day > to) {
    return 'over';
  }
  return harvest !== null && day >= harvest.from && day <= harvest.to ? 'harvest' : 'growing';
}

export function standingOn(garden: Garden, bedId: string, day: Day): Planting[] {
  return garden.plantings.filter((planting) => {
    const stage = stageOn(planting, day);
    return planting.bed === bedId && (stage === 'growing' || stage === 'harvest');
  });
}

export interface BedsInUse {
  // With a plant on the day.
  standing: Bed[];
  // Those of them in which something is picked.
  picked: Bed[];
}

export function bedsOn(garden: Garden, day: Day): BedsInUse {
  const used = garden.beds
    .map((bed) => ({ bed, plantings: standingOn(garden, bed.id, day) }))
    .filter(({ plantings }) => plantings.length > 0);
  const picked = used.filter(({ plantings }) =>
    plantings.some((planting) => stageOn(planting, day) === 'harvest'),
  );
  return { standing: used.map(({ bed }) => bed), picked: picked.map(({ bed }) => bed) };
}

// How far from a day its fullest day may lie, in days.
const FULLEST_WITHIN = 365;

// The day on which something is picked in the most beds, when these are more than on `day`: the
// earliest such day ahead, and only when there is none the earliest one behind. The number of picked
// beds grows only when a harvest begins, so no other day can be the first of the fullest ones.
export function fullestDay(garden: Garden, day: Day): Day | null {
  const pickedOn = (one: Day): number => bedsOn(garden, one).picked.length;
  const least = pickedOn(day);
  const starts = garden.plantings
    .flatMap(({ harvest }) => (harvest === null ? [] : [harvest.from]))
    .sort();
  const fullestOf = (days: Day[]): Day | null => {
    const counted = days.map((one) => ({ day: one, picked: pickedOn(one) }));
    const most = Math.max(...counted.map(({ picked }) => picked));
    return most > least ? (counted.find(({ picked }) => picked === most)?.day ?? null) : null;
  };
  // Distances and not end days, since a day after the year 9999 does not compare as text.
  const within = (from: number, to: number): Day[] =>
    starts.filter((start) => {
      const away = daysBetween(day, start);
      return away >= from && away <= to;
    });
  return fullestOf(within(1, FULLEST_WITHIN)) ?? fullestOf(within(-FULLEST_WITHIN, -1));
}

// The first day after `day` on which something is planted or sown in the bed.
export function nextPlantingDay(garden: Garden, bedId: string, day: Day): Day | null {
  const days = garden.plantings
    .filter(({ bed, from }) => bed === bedId && from > day)
    .map(({ from }) => from);
  return days.sort()[0] ?? null;
}

// The plantings that are in the bed, or raised for it, on some day of the year, by their first day in
// the bed.
export function plantingsOfYear(garden: Garden, bedId: string, year: string): Planting[] {
  const [first, last] = [`${year}-01-01`, `${year}-12-31`];
  return garden.plantings
    .filter(({ bed, seedlings, from, to }) => {
      const begins = seedlings?.sow ?? from;
      return bed === bedId && begins <= last && (to === null || to >= first);
    })
    .sort((one, other) => (one.from < other.from ? -1 : one.from > other.from ? 1 : 0));
}

export function eventsBetween(garden: Garden, from: Day, to: Day): GardenEvent[] {
  return EVENT_KINDS.flatMap((kind) =>
    garden.plantings.flatMap((planting) => {
      const day = dayOf(kind, planting);
      return day !== null && day >= from && day <= to ? [{ day, kind, planting }] : [];
    }),
  ).sort((one, other) => (one.day < other.day ? -1 : one.day > other.day ? 1 : 0));
}

// How many plants an event is about: more seedlings are often raised than are planted.
export function countOf({ kind, planting }: GardenEvent): number {
  return (kind === 'sow_seedlings' ? planting.seedlings?.count : undefined) ?? planting.count;
}

export function pickedBetween(garden: Garden, from: Day, to: Day): Planting[] {
  return garden.plantings.filter(
    ({ harvest }) => harvest !== null && harvest.from <= to && harvest.to >= from,
  );
}

function dayOf(kind: EventKind, planting: Planting): Day | null {
  switch (kind) {
    case 'sow_seedlings':
      return planting.seedlings?.sow ?? null;
    case 'sow':
      return planting.start === 'sown' ? planting.from : null;
    case 'plant':
      return planting.start === 'planted' ? planting.from : null;
    case 'harvest':
      return planting.harvest?.from ?? null;
    case 'clear':
      return planting.to;
  }
}
