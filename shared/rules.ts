import type { Day } from './day.ts';
import type { Bed, Chore, Garden, JournalEntry, Planting } from './garden.ts';
import { placesOf, type Place } from './season.ts';

// The fields of a garden that hold things with an id. Not beside the schema, because whoever imports
// a value from there gets the whole library of the schema, which the pages do not need.
export const LISTS = [
  'structures',
  'beds',
  'crops',
  'varieties',
  'plantings',
  'notes',
  'chores',
  'journal',
] as const;
export type List = (typeof LISTS)[number];

export interface Finding {
  // `<list>/<id>`, for example `plantings/early-tomatoes`, or `garden/frost`.
  at: string;
  text: string;
  // The thing that is named and does not exist, when that is what is wrong.
  missing?: { list: List; id: string };
}

export interface Findings {
  // A garden with errors must not be saved.
  errors: Finding[];
  // What looks wrong and may be meant.
  remarks: Finding[];
}

interface Box {
  x: number;
  y: number;
  width: number;
  length: number;
}

// A measured value and the limit that it misses.
type Miss = [value: number, limit: number];

// Sums of decimals and the sine of a ring are off by a few units in the last binary place of the
// lengths they are made of. This share of such a length covers that and nothing a person can
// measure: at 900 cm it is 0.000000000003 cm.
const ROUNDING = 16 * Number.EPSILON;

const USUAL_DECIMALS = 2;
// `Intl.NumberFormat` refuses more.
const MOST_DECIMALS = 100;

const YEARS_WITHOUT_FAMILY = 2;

export function checkGarden(garden: Garden): Findings {
  return {
    errors: [
      ...sharedIds(garden),
      ...unknownIds(garden),
      ...garden.beds.flatMap((bed) => bedErrors(garden, bed)),
      ...garden.plantings.flatMap((planting) => placeErrors(garden, planting)),
      ...frostErrors(garden),
      ...garden.plantings.flatMap(dayErrors),
      ...garden.chores.flatMap(choreErrors),
      ...garden.journal.flatMap((entry) => entryErrors(garden, entry)),
    ],
    remarks: [...nearPlantings(garden), ...repeatedFamilies(garden), ...bedsOutside(garden)],
  };
}

function sharedIds(garden: Garden): Finding[] {
  return LISTS.flatMap((list) =>
    repeated(garden[list].map(({ id }) => id)).map(([id, count]) => ({
      at: `${list}/${id}`,
      text: `The list has ${count} entries with this id.`,
    })),
  );
}

// The ids that stand there more than once, and how many times.
function repeated(ids: string[]): [id: string, count: number][] {
  const times = new Map<string, number>();
  for (const id of ids) {
    times.set(id, (times.get(id) ?? 0) + 1);
  }
  return [...times].filter(([, count]) => count > 1);
}

function unknownIds(garden: Garden): Finding[] {
  const unknown = (at: string, what: string, list: List, id: string): Finding[] =>
    garden[list].some((one) => one.id === id)
      ? []
      : [{ at, text: `The ${what} "${id}" does not exist.`, missing: { list, id } }];
  return [
    ...garden.beds.flatMap(({ id, structure }) =>
      structure === null ? [] : unknown(`beds/${id}`, 'structure', 'structures', structure),
    ),
    ...garden.varieties.flatMap(({ id, crop }) =>
      unknown(`varieties/${id}`, 'crop', 'crops', crop),
    ),
    ...garden.plantings.flatMap(({ id, bed, variety }) => [
      ...unknown(`plantings/${id}`, 'bed', 'beds', bed),
      ...unknown(`plantings/${id}`, 'variety', 'varieties', variety),
    ]),
    ...garden.chores.flatMap(({ id, beds }) =>
      [...new Set(beds)].flatMap((bed) => unknown(`chores/${id}`, 'bed', 'beds', bed)),
    ),
    ...garden.journal.flatMap(({ id, bed, crop, variety }) => [
      ...(bed === null ? [] : unknown(`journal/${id}`, 'bed', 'beds', bed)),
      ...(crop === null ? [] : unknown(`journal/${id}`, 'crop', 'crops', crop)),
      ...(variety === null ? [] : unknown(`journal/${id}`, 'variety', 'varieties', variety)),
    ]),
  ];
}

function bedErrors({ area }: Garden, bed: Bed): Finding[] {
  const at = `beds/${bed.id}`;
  const findings: Finding[] = [];
  const misses = missesOfBox(bed, { x: 0, y: 0, ...area });
  if (misses.length > 0) {
    const cm = formatterFor(misses);
    const east = cm(bed.x + bed.width);
    const south = cm(bed.y + bed.length);
    findings.push({
      at,
      text: `The bed reaches ${east} cm to the east and ${south} cm to the south, but the area ends at ${cm(area.width)} and ${cm(area.length)} cm.`,
    });
  }
  if (bed.kind === 'round' && bed.width !== bed.length) {
    findings.push({
      at,
      text: `A round bed has equal sides, but these are ${bed.width} and ${bed.length} cm.`,
    });
  }
  return findings;
}

function placeErrors(garden: Garden, planting: Planting): Finding[] {
  const at = `plantings/${planting.id}`;
  const { count, layout } = planting;
  if (layout.kind === 'ring' && layout.radius === 0 && count > 1) {
    return [
      {
        at,
        text: `${count} plants share the middle of the bed, because the radius of their ring is 0.`,
      },
    ];
  }
  const findings: Finding[] = [];
  if (layout.kind === 'grid' && count > layout.columns * layout.rows) {
    findings.push({
      at,
      text: `The grid of ${layout.columns} x ${layout.rows} has ${layout.columns * layout.rows} places, but the planting has ${count} plants.`,
    });
  }
  const bed = garden.beds.find(({ id }) => id === planting.bed);
  if (bed === undefined) {
    return findings;
  }
  const places = placesOf(bed, planting);
  const outside = places
    .map((place) => ({ place, misses: missesOfPlace(bed, place) }))
    .filter(({ misses }) => misses.length > 0);
  const [first] = outside;
  if (first !== undefined) {
    const cm = formatterFor(first.misses);
    const { x, y } = first.place;
    const stand = `${outside.length} of ${places.length} plants stand outside the`;
    const where = `the first one at (${cm(x)}, ${cm(y)})`;
    const radius = radiusOf(bed);
    findings.push({
      at,
      text:
        bed.kind === 'round'
          ? `${stand} round bed of ${cm(2 * radius)} cm, ${where}, ${cm(fromMiddle(bed, first.place))} cm from the middle instead of at most ${cm(radius)} cm.`
          : `${stand} bed of ${cm(bed.width)} x ${cm(bed.length)} cm, ${where}.`,
    });
  }
  return findings;
}

function frostErrors({ frost }: Garden): Finding[] {
  return frost === null || frost.until < frost.from
    ? []
    : [
        {
          at: 'garden/frost',
          text: `The frost lasts until ${frost.until}, which is not before its return on ${frost.from}.`,
        },
      ];
}

function dayErrors({ id, start, seedlings, from, to, harvest }: Planting): Finding[] {
  const texts: string[] = [];
  if (start === 'sown' && seedlings !== null) {
    texts.push(`It is sown in the bed on ${from}, but has seedlings from ${seedlings.sow} too.`);
  }
  if (seedlings !== null && seedlings.sow >= from) {
    texts.push(
      `The seedlings are sown on ${seedlings.sow}, which is not before the first day in the bed, ${from}.`,
    );
  }
  if (harvest !== null && harvest.from < from) {
    texts.push(`The harvest begins on ${harvest.from}, before the first day in the bed, ${from}.`);
  }
  if (harvest !== null && harvest.to < harvest.from) {
    texts.push(`The harvest ends on ${harvest.to}, before it begins on ${harvest.from}.`);
  }
  if (harvest !== null && to !== null && harvest.to > to) {
    texts.push(`The harvest ends on ${harvest.to}, after the last day in the bed, ${to}.`);
  }
  if (to !== null && to < from) {
    texts.push(`The last day in the bed, ${to}, is before the first one, ${from}.`);
  }
  return texts.map((text) => ({ at: `plantings/${id}`, text }));
}

function choreErrors({ id, beds, from, to }: Chore): Finding[] {
  const texts = repeated(beds).map(
    ([bed, count]) => `The bed "${bed}" stands ${count} times among its beds.`,
  );
  if (to < from) {
    texts.push(`The last day, ${to}, is before the first one, ${from}.`);
  }
  return texts.map((text) => ({ at: `chores/${id}`, text }));
}

function entryErrors({ crops, varieties }: Garden, { id, crop, variety }: JournalEntry): Finding[] {
  const named = varieties.find((one) => one.id === variety);
  // An unknown crop is an error of its own.
  const isCropUnknown = crop !== null && !crops.some((one) => one.id === crop);
  return named === undefined || isCropUnknown || named.crop === crop
    ? []
    : [
        {
          at: `journal/${id}`,
          text: `The entry has to name the crop "${named.crop}" of its variety.`,
        },
      ];
}

function nearPlantings(garden: Garden): Finding[] {
  const placed = garden.plantings.flatMap((planting) => {
    const bed = garden.beds.find(({ id }) => id === planting.bed);
    return bed === undefined ? [] : [{ planting, bed, places: placesOf(bed, planting) }];
  });
  return placed.flatMap((later, index) =>
    placed.slice(0, index).flatMap((earlier) => {
      const { bed } = later;
      if (earlier.bed !== bed) {
        return [];
      }
      const days = sharedDays(earlier.planting, later.planting);
      if (days === null) {
        return [];
      }
      const enough = (earlier.planting.spread + later.planting.spread) / 4;
      const distance = smallestDistance(earlier.places, later.places);
      if (distance >= enough - slackIn(bed)) {
        return [];
      }
      const cm = formatterFor([[distance, enough]]);
      return [
        {
          at: `plantings/${later.planting.id}`,
          text: `Its plants stand as near as ${cm(distance)} cm to those of ${earlier.planting.id}, less than ${cm(enough)} cm, ${days}.`,
        },
      ];
    }),
  );
}

// The days on which both are in the bed, in words, or null when there is none.
function sharedDays(one: Planting, other: Planting): string | null {
  const from = one.from > other.from ? one.from : other.from;
  const ends = [one.to, other.to].filter((day) => day !== null).sort();
  const to: Day | undefined = ends[0];
  if (to === undefined) {
    return `from ${from} on`;
  }
  return from <= to ? `from ${from} to ${to}` : null;
}

function smallestDistance(some: Place[], others: Place[]): number {
  let smallest = Infinity;
  for (const one of some) {
    for (const other of others) {
      smallest = Math.min(smallest, (one.x - other.x) ** 2 + (one.y - other.y) ** 2);
    }
  }
  return Math.sqrt(smallest);
}

function repeatedFamilies(garden: Garden): Finding[] {
  const familyOfCrop = new Map(garden.crops.map(({ id, family }) => [id, family]));
  const familyOfVariety = new Map(
    garden.varieties.map(({ id, crop }) => [id, familyOfCrop.get(crop)]),
  );
  const grown = garden.plantings
    .filter(({ to }) => to !== null)
    .map(({ id, bed, variety, from }) => ({
      id,
      bed,
      family: familyOfVariety.get(variety),
      year: Number(from.slice(0, 4)),
    }))
    .filter(({ family }) => family !== undefined);
  return grown.flatMap(({ id, bed, family, year }) => {
    const before = grown
      .filter((other) => other.bed === bed && other.family === family)
      .filter((other) => other.year < year && other.year >= year - YEARS_WITHOUT_FAMILY)
      .map((other) => `${other.id} in ${other.year}`);
    return before.length === 0
      ? []
      : [
          {
            at: `plantings/${id}`,
            // As JSON, because the free text may hold a line end.
            text: `The family ${JSON.stringify(family)} of ${year} grew in this bed in the ${YEARS_WITHOUT_FAMILY} years before too: ${before.join(', ')}.`,
          },
        ];
  });
}

function bedsOutside(garden: Garden): Finding[] {
  return garden.beds.flatMap((bed) => {
    const structure = garden.structures.find(({ id }) => id === bed.structure);
    if (structure === undefined) {
      return [];
    }
    const misses = missesOfBox(bed, structure);
    if (misses.length === 0) {
      return [];
    }
    const cm = formatterFor(misses);
    const extent = ({ x, y, width, length }: Box): string =>
      `x ${cm(x)} to ${cm(x + width)}, y ${cm(y)} to ${cm(y + length)}`;
    return [
      {
        at: `beds/${bed.id}`,
        text: `The bed (${extent(bed)}) is not wholly inside its structure ${structure.id} (${extent(structure)}).`,
      },
    ];
  });
}

function missesOfPlace(bed: Bed, place: Place): Miss[] {
  if (bed.kind === 'round') {
    const radius = radiusOf(bed);
    const distance = fromMiddle(bed, place);
    return distance > radius + slackIn(bed) ? [[distance, radius]] : [];
  }
  return missesOfBox({ ...place, width: 0, length: 0 }, { ...bed, x: 0, y: 0 });
}

// The places are as exact as the longer side of the bed, however short a distance between them is.
const slackIn = (bed: Bed): number => ROUNDING * Math.max(bed.width, bed.length);

// Two different sides are an error of a round bed, so its plants are measured with the smaller one.
const radiusOf = (bed: Bed): number => Math.min(bed.width, bed.length) / 2;

const fromMiddle = (bed: Bed, { x, y }: Place): number =>
  Math.hypot(x - bed.width / 2, y - bed.length / 2);

// None when the inner box is wholly inside the outer one.
function missesOfBox(inner: Box, outer: Box): Miss[] {
  return [
    ...missesAlong(inner.x, inner.width, outer.x, outer.width),
    ...missesAlong(inner.y, inner.length, outer.y, outer.length),
  ];
}

function missesAlong(start: number, size: number, outerStart: number, outerSize: number): Miss[] {
  const end = start + size;
  const outerEnd = outerStart + outerSize;
  // A structure from the west of the garden may end near 0, though its lengths are long.
  const slack = ROUNDING * Math.max(Math.abs(outerStart), outerEnd);
  const misses: Miss[] = [];
  if (start < outerStart - slack) {
    misses.push([start, outerStart]);
  }
  if (end > outerEnd + slack) {
    misses.push([end, outerEnd]);
  }
  return misses;
}

// Writes lengths so that every value can be told from the limit that it misses: one decimal more
// than the first digit of the smallest miss, so that rounding does not change the miss itself much.
function formatterFor(misses: Miss[]): (length: number) => string {
  const smallest = Math.min(...misses.map(([value, limit]) => Math.abs(value - limit)));
  const decimals = Math.max(USUAL_DECIMALS, 1 + Math.ceil(-Math.log10(smallest)));
  // Without zeros at the end, and never as `-0` or `5e-7`.
  const format = new Intl.NumberFormat('en', {
    maximumFractionDigits: Math.min(decimals, MOST_DECIMALS),
    useGrouping: false,
    signDisplay: 'negative',
  });
  return (length) => format.format(length);
}
