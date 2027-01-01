import { daysBetween, type Day } from './day.ts';
import type { Crop, Garden, Planting } from './garden.ts';

// The least and the most that may be wanted of a crop for a season, in kilograms.
export const LEAST_WISH_KG = 0.01;
export const MOST_WISH_KG = 10_000;

const DAYS_OF_WEEK = 7;
// One of so many parts of the wish may be missing or left over.
const PARTS_OF_WISH = 10;
// Room for the error of decimals: 0.33 - 0.3 is a little more than a tenth of 0.3.
const HALF_GRAM_KG = 0.0005;

export interface Harvest {
  kg: number;
  // Whether it is known for every planting. Else `kg` is the least that it can be.
  isWhole: boolean;
}

// A crop with the plantings that count in one year, by their first day in the bed.
export interface CropOfYear {
  crop: Crop;
  wishKg: number | null;
  plantings: Planting[];
  roots: number;
  // Null when it is known for none of them.
  harvest: Harvest | null;
  // The days on which at least one of them is picked, each day once.
  pickingDays: number;
  // What the journal says was picked in the year, 0 when it says nothing.
  pickedKg: number;
}

// Every crop of the garden, in its order there, also without a planting in the year.
export function cropsOfYear(garden: Garden, year: string): CropOfYear[] {
  const cropOf = new Map(garden.varieties.map(({ id, crop }) => [id, crop]));
  const counted = garden.plantings.filter((planting) => yearOf(planting) === year).sort(byFirstDay);
  const picked = pickedOf(garden).filter((one) => one.year === year);
  return garden.crops.map((crop) => {
    const plantings = counted.filter(({ variety }) => cropOf.get(variety) === crop.id);
    return {
      crop,
      // What was stored before the wishes has no such field.
      wishKg: crop.wishKg ?? null,
      plantings,
      roots: plantings.reduce((sum, { count }) => sum + count, 0),
      harvest: harvestOf(plantings),
      pickingDays: pickingDaysOf(plantings),
      pickedKg: picked.reduce((sum, one) => (one.crop === crop.id ? sum + one.kg : sum), 0),
    };
  });
}

// The years in which at least one planting counts or something was picked of a crop, the earliest first.
export const yearsCounted = (garden: Garden): string[] =>
  [
    ...new Set([...garden.plantings.map(yearOf), ...pickedOf(garden).map(({ year }) => year)]),
  ].sort();

export function harvestOf(plantings: Planting[]): Harvest | null {
  const known = plantings.flatMap(({ yieldKg }) => (yieldKg === null ? [] : [yieldKg]));
  return known.length === 0
    ? null
    : { kg: known.reduce((sum, kg) => sum + kg, 0), isWhole: known.length === plantings.length };
}

// How many kilograms the harvest is above the wish, or below it when negative. 0 when they differ by
// so little that the harvest is enough.
export function surplusOf(harvestKg: number, wishKg: number): number {
  const surplus = harvestKg - wishKg;
  return Math.abs(surplus) <= wishKg / PARTS_OF_WISH + HALF_GRAM_KG ? 0 : surplus;
}

// Never less than one, or a few days of picking would seem to give more in a week than they give.
export const weeksOf = (days: number): number => Math.max(1, days / DAYS_OF_WEEK);

// A planting counts once: with everything in the year in which its picking begins, or its life in the
// bed when nothing is picked.
const yearOf = ({ from, harvest }: Planting): string => (harvest?.from ?? from).slice(0, 4);

// The entries of the journal that count: those with kilograms and a crop, each in the year of its day,
// also when its planting counts in another one.
const pickedOf = ({ journal }: Garden): { crop: string; year: string; kg: number }[] =>
  journal.flatMap(({ crop, day, kg }) =>
    crop === null || kg === null ? [] : [{ crop, year: day.slice(0, 4), kg }],
  );

const byFirstDay = (one: { from: Day }, other: { from: Day }): number =>
  one.from < other.from ? -1 : one.from > other.from ? 1 : 0;

function pickingDaysOf(plantings: Planting[]): number {
  const harvests = plantings
    .flatMap(({ harvest }) => (harvest === null ? [] : [harvest]))
    .sort(byFirstDay);
  let days = 0;
  // The last day that is counted already.
  let counted: Day | null = null;
  for (const { from, to } of harvests) {
    if (counted === null || from > counted) {
      days += daysBetween(from, to) + 1;
      counted = to;
    } else if (to > counted) {
      days += daysBetween(counted, to);
      counted = to;
    }
  }
  return days;
}
