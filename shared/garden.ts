import { z } from 'zod';
import { isDay } from './day.ts';

// One garden as one JSON document. Lengths are centimetres. On the ground `x` grows to the east and
// `y` to the south, both from the north-west corner.

const MOST = 10_000;

const id = z
  .string()
  .max(60)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'expected a-z, 0-9 and single hyphens inside');
const name = z.string().min(1).max(80);
const note = z.string().max(1000);
const size = z.number().positive().max(MOST);
const weight = z.number().positive().max(MOST);
const offset = z.number().min(0).max(MOST);
const count = z.int().positive().max(MOST);

const day = z.string().refine(isDay, 'expected a day that exists, such as 2027-04-15');
const dayOfYear = z.string().refine(
  // 2027 has 365 days, so the 29th of February is refused.
  (text) => isDay(`2027-${text}`),
  'expected a month and a day that every year has, such as 04-18',
);
const period = z.strictObject({ from: day, to: day });

// Offsets are never negative, so a structure reaches beyond the area only to the east and the south.
const structure = z.strictObject({
  id,
  name,
  kind: z.enum(['greenhouse', 'tent', 'building', 'path', 'hedge', 'tree', 'water', 'compost']),
  x: offset,
  y: offset,
  width: size,
  length: size,
  note,
});

// The width and the length of a `round` bed are both its diameter.
const bed = z.strictObject({
  id,
  name,
  kind: z.enum(['raised', 'round', 'crate']),
  x: offset,
  y: offset,
  width: size,
  length: size,
  depth: size,
  structure: id.nullable(),
  note,
});

const crop = z.strictObject({
  id,
  name,
  family: name,
  // How the map draws the plant.
  shape: z.enum(['fruit', 'long', 'leaf', 'root', 'vine', 'herb', 'pod', 'bulb']),
  colour: z.string().regex(/^#[0-9a-f]{6}$/i, 'expected a colour as #rrggbb'),
});

const variety = z.strictObject({
  id,
  crop: id,
  name,
  link: z
    .string()
    .refine(
      (text) => text.startsWith('https://') && URL.canParse(text),
      'expected an address that begins with https://',
    )
    .nullable(),
  note,
});

// Measured from the north-west corner of the bed, or of its bounding square when it is round.
// The gaps are the distances between the middles of two neighbours.
const grid = z.strictObject({
  kind: z.literal('grid'),
  x: offset,
  y: offset,
  columns: count,
  rows: count,
  columnGap: size,
  rowGap: size,
});

// A circle around the middle of the bed.
const ring = z.strictObject({ kind: z.literal('ring'), radius: offset });

const planting = z.strictObject({
  id,
  bed: id,
  variety: id,
  count,
  layout: z.discriminatedUnion('kind', [grid, ring]),
  // The width of a grown plant.
  spread: size,
  start: z.enum(['sown', 'planted']),
  // Raised elsewhere before they come into the bed.
  seedlings: z.strictObject({ sow: day, count }).nullable(),
  // The first and the last day in the bed. Without a last day the planting stays.
  from: day,
  to: day.nullable(),
  harvest: period.nullable(),
  // For the whole planting.
  yieldKg: weight.nullable(),
  note,
});

export const gardenSchema = z.strictObject({
  name,
  area: z.strictObject({ width: size, length: size }),
  // Frost is likely until the first day in spring and again from the second one in autumn.
  frost: z.strictObject({ until: dayOfYear, from: dayOfYear }).nullable(),
  structures: z.array(structure),
  beds: z.array(bed),
  crops: z.array(crop),
  varieties: z.array(variety),
  plantings: z.array(planting),
});

export type Garden = z.infer<typeof gardenSchema>;
export type Structure = z.infer<typeof structure>;
export type Bed = z.infer<typeof bed>;
export type Crop = z.infer<typeof crop>;
export type Variety = z.infer<typeof variety>;
export type Planting = z.infer<typeof planting>;
