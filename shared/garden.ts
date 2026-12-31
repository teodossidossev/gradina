import { z } from 'zod';
import { LEAST_WISH_KG, MOST_WISH_KG } from './crops.ts';
import { isDay } from './day.ts';
import { MOST_PHOTOS } from './journal.ts';

// One garden as one JSON document. The descriptions are read by the clients of the MCP server too,
// which see no other explanation of a field.

const MOST = 10_000;

const id = z
  .string()
  .max(60)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'expected a-z, 0-9 and single hyphens inside');
const ownId = id.describe(
  'Its own id, once in its list: a-z, 0-9 and single hyphens inside, such as early-tomatoes. It never changes.',
);
const name = z.string().min(1).max(80).describe('The name that people read, in Bulgarian.');
const note = z.string().max(1000).describe('Free text in Bulgarian. "" when there is none.');
const size = z.number().positive().max(MOST);
const weight = z.number().positive().max(MOST);
const offset = z.number().min(0).max(MOST);
// A tree beside the garden reaches over it from the west and the north too.
const signedOffset = z.number().min(-MOST).max(MOST);
const count = z.int().positive().max(MOST);

export const day = z
  .string()
  .refine(isDay, 'expected a day that exists, such as 2027-04-15')
  .describe('A day as 2027-04-15.');
const dayOfYear = z
  .string()
  .refine(
    // 2027 has 365 days, so the 29th of February is refused.
    (text) => isDay(`2027-${text}`),
    'expected a month and a day that every year has, such as 04-18',
  )
  .describe('A month and a day of every year, as 04-18.');

const structure = z
  .strictObject({
    id: ownId,
    name,
    kind: z.enum(['greenhouse', 'tent', 'building', 'path', 'hedge', 'tree', 'water', 'compost']),
    x: signedOffset.describe(
      'Centimetres from the west edge of the garden to the west side of the structure, growing to the east. Negative when it begins west of the garden.',
    ),
    y: signedOffset.describe(
      'Centimetres from the north edge of the garden to the north side of the structure, growing to the south. Negative when it begins north of the garden.',
    ),
    width: size.describe('Centimetres from west to east.'),
    length: size.describe('Centimetres from north to south.'),
    note,
  })
  .describe(
    'What else stands on the ground, such as a greenhouse or a tree. It may reach beyond the garden.',
  );

const bed = z
  .strictObject({
    id: ownId,
    name,
    kind: z.enum(['raised', 'round', 'crate']),
    x: offset.describe(
      'Centimetres from the west edge of the garden to the west side of the bed, growing to the east.',
    ),
    y: offset.describe(
      'Centimetres from the north edge of the garden to the north side of the bed, growing to the south.',
    ),
    width: size.describe('Centimetres from west to east. The diameter of a round bed.'),
    length: size.describe(
      'Centimetres from north to south. The diameter of a round bed, the same as its width.',
    ),
    depth: size.describe('The depth of the soil in centimetres.'),
    structure: id
      .nullable()
      .describe('The id of the structure that the bed is inside, or null in the open.'),
    note,
  })
  .describe('A bed for plants, wholly inside the area of the garden.');

const crop = z
  .strictObject({
    id: ownId,
    name,
    family: name.describe(
      'The botanical family in Bulgarian, written the same for all of its crops. A planting gives a remark when one of the same family began in the same bed in one of the two calendar years before. Plantings that stay, with null for "to", do not count.',
    ),
    shape: z
      .enum(['fruit', 'long', 'leaf', 'root', 'vine', 'herb', 'pod', 'bulb'])
      .describe('How the map draws the plant.'),
    colour: z
      .string()
      .regex(/^#[0-9a-f]{6}$/i, 'expected a colour as #rrggbb')
      .describe('The colour of the plant on the map, as #d64532.'),
    // Optional, because older files and databases have crops without it.
    wishKg: z
      .number()
      .min(LEAST_WISH_KG)
      .max(MOST_WISH_KG)
      .nullable()
      .optional()
      .describe(
        'How many kilograms of the crop the family wants from a season, over all of its varieties. It holds for every year until it is changed. null, or no field, when nothing is said.',
      ),
    // Optional for the same reason.
    coverBelowC: z
      .number()
      .min(-20)
      .max(20)
      .nullable()
      .optional()
      .describe(
        'Below how many degrees Celsius at night the plants of the crop have to be covered, for all of its varieties: from -20 to 20, such as 5. null, or no field, when the cold does not matter to it.',
      ),
  })
  .describe('What is grown, such as the tomato. Its sorts are varieties.');

const variety = z
  .strictObject({
    id: ownId,
    crop: id.describe('The id of its crop.'),
    name,
    link: z
      .string()
      .refine(
        (text) => text.startsWith('https://') && URL.canParse(text),
        'expected an address that begins with https://',
      )
      .nullable()
      .describe('An address about the variety that begins with https://, or null.'),
    note,
  })
  .describe('One sort of a crop. A planting names a variety, not a crop.');

const grid = z
  .strictObject({
    kind: z.literal('grid'),
    x: offset.describe(
      'Centimetres from the west side of the bed to the middle of the first plant, growing to the east. In a round bed from the west side of the square around it.',
    ),
    y: offset.describe(
      'Centimetres from the north side of the bed to the middle of the first plant, growing to the south. In a round bed from the north side of the square around it.',
    ),
    columns: count.describe('Places in a row, from west to east.'),
    rows: count.describe('Rows, from north to south.'),
    columnGap: size.describe('Centimetres between the middles of two neighbours in a row.'),
    rowGap: size.describe('Centimetres between the middles of two neighbouring rows.'),
  })
  .describe(
    'Plants in rows. The places fill from the first one to the east, then row by row to the south, and columns times rows must be at least the count.',
  );

const ring = z
  .strictObject({
    kind: z.literal('ring'),
    radius: offset.describe(
      'Centimetres from the middle of the bed to the middle of each plant. 0 for a single plant in the middle.',
    ),
  })
  .describe(
    'Plants evenly on a circle around the middle of any bed, the first one to the north and the others clockwise.',
  );

const planting = z
  .strictObject({
    id: ownId,
    bed: id.describe('The id of its bed.'),
    variety: id.describe('The id of its variety.'),
    count: count.describe('How many plants stand in the bed.'),
    layout: z
      .discriminatedUnion('kind', [grid, ring])
      .describe('Where the plants stand in the bed. The middle of every plant is inside the bed.'),
    spread: size.describe(
      'The width of one grown plant in centimetres. Two plantings that share a bed and a day give a remark when the middles of their plants are nearer than a quarter of the sum of both spreads.',
    ),
    start: z
      .enum(['sown', 'planted'])
      .describe('Whether seeds are sown in the bed on the day "from", or plants are planted.'),
    seedlings: z
      .strictObject({
        sow: day.describe('The day of their sowing as 2027-02-10, before the day "from".'),
        count: count.describe('How many are raised, often more than are planted.'),
      })
      .nullable()
      .describe(
        'The plants when they are raised elsewhere first. null when they are bought or when the planting is sown in the bed.',
      ),
    from: day.describe(
      'The first day in the bed as 2027-04-15: of the sowing there, or of the planting.',
    ),
    to: day
      .nullable()
      .describe(
        'The last day in the bed as 2027-09-30, or null when the planting stays through the years.',
      ),
    harvest: z
      .strictObject({
        from: day.describe('The first day of picking as 2027-06-20.'),
        to: day.describe('The last day of picking as 2027-09-15.'),
      })
      .nullable()
      .describe('When it is picked, within its days in the bed. null when nothing is picked.'),
    yieldKg: weight
      .nullable()
      .describe('The expected harvest of the whole planting in kilograms, or null.'),
    note,
  })
  .describe('Plants of one variety that stand in one bed from one day to another.');

const gardenNote = z
  .strictObject({
    id: ownId,
    title: name,
    year: z.int().min(2000).max(2200).describe('The year the note is for, from 2000 to 2200.'),
    text: z
      .string()
      .min(1)
      .max(200_000)
      .describe('Markdown in Bulgarian, from 1 to 200,000 characters.'),
  })
  .describe('A note about the garden, such as the plan of a year.');

const chore = z
  .strictObject({
    id: ownId,
    title: name.describe('What to do, in Bulgarian, such as „Махни колтуците“.'),
    beds: z
      .array(id)
      .describe('The ids of its beds, each one once. An empty list means the whole garden.'),
    from: day.describe('The first day on which it may be done, as 2027-05-03.'),
    to: day.describe(
      'The last day on which it may be done, as 2027-09-26. The same as "from" for a single day.',
    ),
    everyWeeks: z
      .int()
      .min(1)
      .max(26)
      .nullable()
      .describe(
        'null for something done once between "from" and "to". Else it is done once in a week from Monday to Sunday: 1 for every week, 2 for every second one, up to 26, counted from the week of "from".',
      ),
    note,
  })
  .describe(
    'Work that no planting tells of itself, such as feeding the plants or putting a net over them.',
  );

// The server makes a path of it, so no other form may pass.
export const photoName = z
  .string()
  .regex(/^[0-9a-f]{64}\.jpg$/, 'expected 64 of the characters 0-9 and a-f, and .jpg');

const journalEntry = z
  .strictObject({
    id: ownId,
    day,
    text: z
      .string()
      .min(1)
      .max(2000)
      .describe(
        "The owner's own words in Bulgarian, from 1 to 2000 characters. Add only what the owner tells you, such as what has helped.",
      ),
    bed: id.nullable().describe('The id of the bed, or null when none is named.'),
    crop: id
      .nullable()
      .describe(
        'The id of the crop, or null when none is named. When a variety is named, give its crop too.',
      ),
    variety: id.nullable().describe('The id of the variety, or null when none is named.'),
    kg: weight
      .nullable()
      .describe('How much was picked in kilograms, or null when no weight is given.'),
    treatment: z
      .string()
      .max(2000)
      .describe(
        'A short treatment in Bulgarian with a link to its source, in Markdown up to 2000 characters. Use "" when there is none.',
      ),
    // Optional, because older files and databases have entries without it.
    photos: z
      .array(photoName)
      .max(MOST_PHOTOS)
      .optional()
      .describe(
        `The names of up to ${MOST_PHOTOS} photos in their order. Only the page adds photos. An empty list, or no field, when there are none.`,
      ),
  })
  .describe('What was seen, done or picked in the garden.');

export const gardenSchema = z.strictObject({
  name,
  area: z
    .strictObject({
      width: size.describe('Centimetres from west to east.'),
      length: size.describe('Centimetres from north to south.'),
    })
    .describe('The ground of the garden. Its north-west corner is x 0 and y 0.'),
  frost: z
    .strictObject({
      until: dayOfYear.describe('Frost is likely until this day in spring, as 04-18.'),
      from: dayOfYear.describe('Frost is likely again from this day in autumn, as 10-25.'),
    })
    .nullable()
    .describe('The frost days of every year, or null when they are not known.'),
  structures: z.array(structure),
  beds: z.array(bed),
  crops: z.array(crop),
  varieties: z.array(variety),
  plantings: z.array(planting),
  // A file from before one of these lists does not have it.
  notes: z.array(gardenNote).default([]),
  chores: z.array(chore).default([]),
  journal: z.array(journalEntry).default([]),
});

export type Garden = z.infer<typeof gardenSchema>;
export type Structure = z.infer<typeof structure>;
export type Bed = z.infer<typeof bed>;
export type Crop = z.infer<typeof crop>;
export type Variety = z.infer<typeof variety>;
export type Planting = z.infer<typeof planting>;
export type GardenNote = z.infer<typeof gardenNote>;
export type Chore = z.infer<typeof chore>;
export type JournalEntry = z.infer<typeof journalEntry>;
