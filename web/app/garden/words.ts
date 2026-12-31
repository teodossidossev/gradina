import { InjectionToken } from '@angular/core';
import {
  LEAST_WISH_KG,
  MOST_WISH_KG,
  surplusOf,
  weeksOf,
  type Harvest,
} from '../../../shared/crops.ts';
import type { Day } from '../../../shared/day.ts';
import type { Bed, Crop, Garden, Planting, Variety } from '../../../shared/garden.ts';
import { countOf, placesOf, type EventKind, type GardenEvent } from '../../../shared/season.ts';
import type { Tick, Week, Work } from '../../../shared/works.ts';
import { dottedLines } from './plants';

// Keeps a number and what it counts on one line.
export const NBSP = ' ';

export const MONTHS: readonly string[] = [
  'януари',
  'февруари',
  'март',
  'април',
  'май',
  'юни',
  'юли',
  'август',
  'септември',
  'октомври',
  'ноември',
  'декември',
];

export const SHORT_MONTHS: readonly string[] = [
  'ян',
  'фев',
  'март',
  'апр',
  'май',
  'юни',
  'юли',
  'авг',
  'сеп',
  'окт',
  'ное',
  'дек',
];

const WEEKDAYS: readonly string[] = [
  'неделя',
  'понеделник',
  'вторник',
  'сряда',
  'четвъртък',
  'петък',
  'събота',
];

// The reader's own calendar date.
export const TODAY = new InjectionToken<() => Day>('TODAY', {
  providedIn: 'root',
  factory: () => () => {
    const now = new Date();
    const two = (number: number): string => String(number).padStart(2, '0');
    return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  },
});

// From 0 for January.
export function monthOf(day: Day): number {
  return Number(day.slice(5, 7)) - 1;
}

export function dayWords(day: Day, months = MONTHS): string {
  return `${Number(day.slice(8))}${NBSP}${months[monthOf(day)]}`;
}

export function weekdayOf(day: Day): string {
  return WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()] ?? '';
}

// A day outside the year on the page says its own year too.
export function dayInYear(day: Day, year: string, months = SHORT_MONTHS): string {
  const words = dayWords(day, months);
  return day.startsWith(year) ? words : `${words}${NBSP}${day.slice(0, 4)}`;
}

export function daysFromTo(from: Day, to: Day, year: string, months = SHORT_MONTHS): string {
  const [first, last] = [dayInYear(from, year, months), dayInYear(to, year, months)];
  return from === to ? first : `${first}${NBSP}– ${last}`;
}

// Days that lie near each other, so none says its year: „12 – 18 април“, „26 април – 2 май“.
export function nearDaysWords({ from, to }: Week, months = SHORT_MONTHS): string {
  if (from === to) {
    return dayWords(from, months);
  }
  const isOneMonth = from.slice(0, 7) === to.slice(0, 7);
  const first = isOneMonth ? String(Number(from.slice(8))) : dayWords(from, months);
  return `${first}${NBSP}– ${dayWords(to, months)}`;
}

// When a work may be done, as its row in this week says it.
export function workDaysWords({ day, until }: Pick<Work, 'day' | 'until'>, week: Week): string {
  const isToTheEnd = day <= week.from && until <= week.to && day !== until;
  return isToTheEnd
    ? `до${NBSP}${dayWords(until, SHORT_MONTHS)}`
    : nearDaysWords({ from: day, to: until });
}

export const doneWords = ({ day, who }: Tick, year: string): string =>
  `свършено на${NBSP}${dayInYear(day, year)}, ${who}`;

export const nothingToDoWords = (days: Week): string =>
  `${nearDaysWords(days, MONTHS)}: нищо по плана`;

// How many beds of all have plants, and in how many of them something is picked.
export function bedsWords(standing: number, picked: number, total: number): string {
  if (standing === 0) {
    return 'В лехите няма растения.';
  }
  const beds = `${total}${NBSP}${total === 1 ? 'леха' : 'лехи'}`;
  const picking = picked === 0 ? '' : `, бере се от${NBSP}${picked}`;
  return `Растения има в ${standing} от${NBSP}${beds}${picking}.`;
}

export const fullestDayWords = (day: Day, year: string): string =>
  `Покажи най-пълния ден, ${dayInYear(day, year, MONTHS)}`;

// What an empty bed says, and until when it is so.
export const FREE = 'свободно';
export const untilWords = (day: Day, year: string): string => `до${NBSP}${dayInYear(day, year)}`;

const DECIMALS = 2;

// With a decimal comma and without zeros at the end.
function numberWords(value: number, decimals = DECIMALS): string {
  return new Intl.NumberFormat('bg', { maximumFractionDigits: decimals }).format(value);
}

const cm = (length: number): string => `${numberWords(length)}${NBSP}см`;

export const countWords = (count: number): string => `${count}${NBSP}бр.`;

// As exact as a forecast is: grams below a kilogram, one decimal below ten, also when it is a zero,
// and whole ones from there. The rounded weight decides, so 999,6 g are „1,0 кг“ and 9,96 kg „10 кг“.
export function weightWords(kg: number): string {
  // The tiniest weight is still not nothing.
  const grams = Math.max(1, Math.round(kg * 1000));
  if (grams < 1000) {
    return `${grams}${NBSP}г`;
  }
  const tenths = Math.round(kg * 10);
  return tenths < 100
    ? `${Math.floor(tenths / 10)},${tenths % 10}${NBSP}кг`
    : `${numberWords(kg, 0)}${NBSP}кг`;
}

// How many plants there are and what they give: „17 корена, около 56 кг“.
export function amountWords(roots: number, harvest: Harvest | null): string {
  const plants = `${roots}${NBSP}${roots === 1 ? 'корен' : 'корена'}`;
  return harvest === null
    ? `${plants}, добивът не е известен`
    : `${plants}, ${harvestWords(harvest)}`;
}

const harvestWords = ({ kg, isWhole }: Harvest): string =>
  `${isWhole ? 'около' : 'поне'} ${weightWords(kg)}`;

// What was picked of it: „набрани 12,4 кг от около 56 кг“.
export function pickedWords(pickedKg: number, harvest: Harvest | null): string {
  // Without the error of adding decimals, or 1,005 and 1,01 would be 2,01.
  const sum = Number(pickedKg.toFixed(6));
  // The tiniest weight is still not nothing.
  const kg = Math.max(1 / 10 ** DECIMALS, sum);
  const picked = `набрани ${numberWords(kg)}${NBSP}кг`;
  return harvest === null ? picked : `${picked} от ${harvestWords(harvest)}`;
}

// What is wanted of a crop, and whether its harvest is enough where that can be told.
export function wishWords(wishKg: number, harvest: Harvest | null): string {
  const wish = `искаме ${numberWords(wishKg)}${NBSP}кг`;
  const comparison = wishComparisonWords(wishKg, harvest);
  return comparison === '' ? wish : `${wish}, ${comparison}`;
}

// The comparison alone: „стига“, „с 11 кг повече“. Empty where nothing can be compared.
export function wishComparisonWords(wishKg: number | null, harvest: Harvest | null): string {
  if (wishKg === null || harvest === null || !harvest.isWhole) {
    return '';
  }
  const surplus = surplusOf(harvest.kg, wishKg);
  return surplus === 0
    ? 'стига'
    : `с${NBSP}${weightWords(Math.abs(surplus))} ${surplus < 0 ? 'по-малко' : 'повече'}`;
}

// A wish as it stands in its field, which is empty when nothing is wanted.
export const wishFieldWords = (wishKg: number | null): string =>
  wishKg === null ? '' : numberWords(wishKg);

// Digits, also in groups of three as the field shows them, with a comma or a point.
const WISH_TEXT = /^(\d+|\d{1,3}(\s\d{3})+)?([.,]\d*)?$/;

// The other way: what a reader has written in the field, or undefined when it is no wish.
export function wishOfText(text: string): number | null | undefined {
  const written = text.trim();
  if (written === '') {
    return null;
  }
  if (!WISH_TEXT.test(written)) {
    return undefined;
  }
  // Moved by its text and not multiplied, or 1,005 would be a little less than it is.
  const hundredths = Math.round(
    Number(`${written.replace(/\s/g, '').replace(',', '.')}e${DECIMALS}`),
  );
  const kg = hundredths / 10 ** DECIMALS;
  return kg >= LEAST_WISH_KG && kg <= MOST_WISH_KG ? kg : undefined;
}

// The same for one week of so many days of picking.
export function weekWords(harvestKg: number, pickingDays: number, wishKg: number | null): string {
  const inWeek = (kg: number): string => weightWords(kg / weeksOf(pickingDays));
  const wish = wishKg === null ? '' : `, искаме ${inWeek(wishKg)}`;
  return `на седмица, докато се бере: около ${inWeek(harvestKg)}${wish}`;
}

export function sizeWords({ kind, width, length, depth }: Bed): string {
  const metres = (side: number): string => numberWords(Math.round(side) / 100);
  const sides =
    kind === 'round' ? `Ø${NBSP}${cm(width)}` : `${metres(length)} × ${metres(width)}${NBSP}м`;
  return `${sides}, дълбочина ${cm(depth)}`;
}

// What happens with a planting, in the order of its days.
export function seasonWords(planting: Planting, year: string): string {
  const { seedlings, start, from, to, harvest } = planting;
  return [
    ...(seedlings === null ? [] : [`разсад от ${dayInYear(seedlings.sow, year)}`]),
    `${start === 'sown' ? 'сее се' : 'засажда се'} ${dayInYear(from, year)}`,
    ...(harvest === null ? [] : [`бере се ${daysFromTo(harvest.from, harvest.to, year)}`]),
    ...(to === null ? ['остава'] : []),
  ].join(', ');
}

// Less than these words can show.
const HAIR = 0.5 / 10 ** DECIMALS;

// Where in its bed each plant comes.
export function layoutWords(bed: Bed, planting: Planting): string {
  const { layout } = planting;
  const places = placesOf(bed, planting);
  const [first] = places;
  if (layout.kind === 'ring') {
    if (layout.radius === 0) {
      return 'в средата';
    }
    return places.length > 1
      ? `в кръг на ${cm(layout.radius)} от средата`
      : `на ${cm(layout.radius)} северно от средата`;
  }
  if (first !== undefined && places.length === 1) {
    const isInTheMiddle =
      Math.abs(first.x - bed.width / 2) < HAIR && Math.abs(first.y - bed.length / 2) < HAIR;
    return isInTheMiddle
      ? 'в средата'
      : `на ${cm(first.x)} от западния край и ${cm(first.y)} от северния край`;
  }
  const { columnGap, rowGap } = layout;
  const columns = new Set(places.map(({ x }) => x)).size;
  const rows = new Set(places.map(({ y }) => y)).size;
  if (columns === 1 || rows === 1) {
    return `на ${cm(columns === 1 ? rowGap : columnGap)} един от друг`;
  }
  // The plants of a row stand nearer to each other than the rows.
  const [inRow, betweenRows, count] =
    columnGap <= rowGap ? [columnGap, rowGap, rows] : [rowGap, columnGap, columns];
  return dottedLines(bed, planting) === null
    ? `на ${cm(inRow)} един от друг, ${count}${NBSP}реда на ${cm(betweenRows)}`
    : `в редове през ${cm(betweenRows)}`;
}

export const EVENT_WORDS: Record<EventKind, string> = {
  sow_seedlings: 'Засей разсад',
  sow: 'Засей',
  plant: 'Засади',
  harvest: 'Започни да береш',
  clear: 'Извади',
};

// What is counted when it happens. Picking and clearing are about the whole planting.
const COUNTED: readonly EventKind[] = ['sow_seedlings', 'sow', 'plant'];

// What an event is about, after its own word: „Домат Ранна зора, 8 бр.“.
export function aboutWords(event: GardenEvent, sort: Sort | undefined): string {
  const amount = COUNTED.includes(event.kind) ? `, ${countWords(countOf(event))}` : '';
  return (sort === undefined ? '' : sortWords(sort)) + amount;
}

export interface Sort {
  crop: Crop;
  variety: Variety;
}

export const sortWords = ({ crop, variety }: Sort): string => `${crop.name} ${variety.name}`;

// Every variety with its crop, by the id of the variety.
export function sortsOf({ crops, varieties }: Garden): Map<string, Sort> {
  const cropOf = new Map(crops.map((crop) => [crop.id, crop]));
  return new Map(
    varieties.flatMap((variety): [string, Sort][] => {
      const crop = cropOf.get(variety.crop);
      return crop === undefined ? [] : [[variety.id, { crop, variety }]];
    }),
  );
}
