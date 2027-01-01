import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { toNodeHandler } from '@modelcontextprotocol/node';
import {
  createMcpHandler,
  McpServer,
  type CallToolResult,
  type StandardSchemaWithJSON,
  type ToolAnnotations,
} from '@modelcontextprotocol/server';
import { z } from 'zod';
import { daysBetween, type Day } from '../shared/day.ts';
import {
  day,
  gardenSchema,
  type Garden,
  type JournalEntry,
  type Planting,
} from '../shared/garden.ts';
import { newestFirst } from '../shared/journal.ts';
import { LISTS, type Finding, type List } from '../shared/rules.ts';
import { countOf, pickedBetween, stageOn } from '../shared/season.ts';
import {
  DAYS_LATE,
  lateWorks,
  workOf,
  worksBetween,
  type Tick,
  type Work,
} from '../shared/works.ts';
import { readBody, sendJson, today } from './api.ts';
import {
  StoreError,
  unknownWork,
  type Actor,
  type Operation,
  type Store,
  type Who,
} from './store.ts';
import { isOwnOrigin, type Visitor } from './visitor.ts';
import type { ForecastDay } from './weather.ts';

export interface GardenMcp {
  // Answers `/mcp`, for a visitor whose host is known already.
  handle(request: IncomingMessage, response: ServerResponse, visitor: Visitor): Promise<void>;
}

const MOST_DAYS = 92;
const MOST_OPERATIONS = 200;
const MOST_CHANGES = 100;
// Of each list that is read and of the remarks, which grow with the garden, its years and the pairs
// of its plantings. Only the errors of a refusal are always told whole, so that all can be corrected.
const MOST_SHOWN = 100;
const MOST_IDS = 40;

const INSTRUCTIONS = `
This server keeps one vegetable garden. Everything in it has an id. Lengths are centimetres, days are
written as 2027-04-15, and names and texts are Bulgarian. Long texts, such as the plan of a year, are
notes: read_garden names them and read_note gives one. Chores are scheduled tasks. Ticks record who
finished when. What was seen, done or picked is an entry of the journal, which read_journal reads.

Read before you change: read_garden for the ground and the ids, read_plantings and read_days for what
grows when. An answer with next is not whole: ask again with it for the rest. Never invent the id of
something that has to exist already.

When more than five things change, or something is removed, call change_garden with try_only first,
tell the owner in plain words what would change and wait for their yes. Otherwise change at once.
Steps that belong together are one change.

After a change tell the owner its number, that it can be taken back, and its remarks. When a change
is refused, nothing was written: correct what the errors name and try again.
`.trim();

const READS = { readOnlyHint: true, openWorldHint: false };
const WRITES = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };
const TICKS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const isInOrder = ({ from, to }: { from?: Day; to?: Day }): boolean =>
  from === undefined || to === undefined || from <= to;
const NOT_IN_ORDER = { path: ['to'], error: 'the day "to" is before the day "from"' };

const next = z
  .string()
  .regex(/^\d+(\.[0-9a-f]+)?-\d+$/, 'expected the "next" of an answer')
  .optional()
  .describe(
    'The "next" of the answer before, to read what follows it. Give the other fields as they were.',
  );
const PAGES = `At most ${MOST_SHOWN} of each list come at once. When there are more, the answer has next: ask again with it, and with everything else as it was, until an answer has none.`;

const gardenInput = z.strictObject({ next });

const plantingsInput = z
  .strictObject({
    bed: z.string().optional().describe('Only in the bed with this id.'),
    crop: z.string().optional().describe('Only of the crop with this id.'),
    variety: z.string().optional().describe('Only of the variety with this id.'),
    from: day.optional().describe('Only what is there on this day or later, as 2027-04-15.'),
    to: day.optional().describe('Only what is there on this day or earlier, as 2027-04-15.'),
    next,
  })
  .refine(isInOrder, NOT_IN_ORDER);

const daysInput = z
  .strictObject({
    from: day.describe('The first day, as 2027-04-15.'),
    to: day.describe(`The last day, at most ${MOST_DAYS} days with the first one.`),
    next,
  })
  .refine(isInOrder, NOT_IN_ORDER)
  .refine(({ from, to }) => daysBetween(from, to) < MOST_DAYS, {
    path: ['to'],
    error: `these are more than ${MOST_DAYS} days`,
  });

const noteInput = z.strictObject({ id: z.string() });

const journalInput = z.strictObject({
  year: z
    .int()
    .min(2000)
    .max(2200)
    .optional()
    .describe('Only of the days of this year, from 2000 to 2200. All years when it is left out.'),
  bed: z.string().optional().describe('Only those that name the bed with this id.'),
  crop: z.string().optional().describe('Only those that name the crop with this id.'),
  next,
});

const weatherInput = z.strictObject({});

// The day has no meaning when a tick is taken away, so a wrong one must not stand in the way of that.
const tickInput = z.preprocess(
  (args) => {
    const removal = z.looseObject({ done: z.literal(false) }).safeParse(args);
    return removal.success ? { ...removal.data, day: undefined } : args;
  },
  z
    .strictObject({
      work: z.string().describe('The id of the work, as read_days gives it.'),
      done: z.boolean().describe('true to set the tick, false to take it away.'),
      day: day
        .optional()
        .describe(
          'The day on which it was done, as 2027-04-15, not after today. Today when it is left out. Without a meaning when done is false.',
        ),
    })
    .refine(({ day }) => day === undefined || day <= today(), {
      path: ['day'],
      error: 'this day is still to come',
    }),
);

const changeInput = z.strictObject({
  summary: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .describe(
      'What the change does, in one plain Bulgarian sentence. People read it in the list of changes.',
    ),
  // The client sees the whole schema of an operation, but only the store judges one: its refusal
  // names the thing that is wrong, where a check of the arguments would name a place in them.
  operations: z
    .array(z.unknown().meta(operationSchema()))
    .min(1)
    .max(MOST_OPERATIONS)
    .describe('The steps in their order. All of them are done, or none.'),
  try_only: z
    .boolean()
    .default(false)
    .describe('true to learn the remarks or the refusal without writing anything.'),
});

const changesInput = z.strictObject({
  limit: z.int().min(1).max(MOST_CHANGES).default(20).describe('How many changes.'),
});

const undoInput = z.strictObject({
  number: z.int().positive().describe('The number of the change to take back.'),
});

function operationSchema(): Record<string, unknown> {
  const list = (name: List) => z.literal(name).describe('The list of the thing.');
  const id = z.string().describe('The id of a thing that is in the list.');
  const { name, area, frost } = gardenSchema.shape;
  const operation = z.union([
    ...LISTS.flatMap((one) => {
      const item: z.ZodObject =
        // These lists have a default, which wraps their schema.
        one === 'notes' || one === 'chores' || one === 'journal'
          ? gardenSchema.shape[one].unwrap().element
          : gardenSchema.shape[one].element;
      return [
        z.strictObject({ do: z.literal('add'), list: list(one), item }),
        z.strictObject({
          do: z.literal('change'),
          list: list(one),
          id,
          fields: item
            .omit({ id: true })
            .partial()
            .describe('Only the fields that change, each with its whole new value.'),
        }),
      ];
    }),
    z
      .strictObject({ do: z.literal('remove'), list: z.enum(LISTS), id })
      .describe('Nothing that stays may name what is removed.'),
    z
      .strictObject({
        do: z.literal('garden'),
        fields: z.strictObject({ name, area, frost }).partial(),
      })
      .describe('Changes the name, the area or the frost days of the garden itself.'),
  ]);
  // Only the outermost schema may name its dialect.
  return { ...z.toJSONSchema(operation, { io: 'input' }), $schema: undefined };
}

export interface McpOptions {
  store: Store;
  // The number of the question of the chat that waits for its answer now, or null.
  waitingQuestion: () => number | null;
  // Gives the forecast. Without it `read_weather` has no days.
  weather?: () => Promise<ForecastDay[]>;
}

// What the library hands on from the request to its server.
interface Asker {
  who: Who;
  // The question of the chat for which the assistant works, as its address tells it, or null. It says
  // only where a change is shown and gives no right.
  question: number | null;
}

export function gardenMcp({ store, waitingQuestion, weather }: McpOptions): GardenMcp {
  const onerror = (error: Error): void => console.error(error);
  const answer = toNodeHandler(
    createMcpHandler(
      ({ authInfo }) => {
        const { who, question } = authInfo?.extra?.['asker'] as Asker;
        // Asked anew for every change, because the question may have ended since the request came.
        const actor = (): Actor => {
          const isWaiting = question !== null && question === waitingQuestion();
          return { who, via: 'mcp', ...(isWaiting && { question }) };
        };
        return serverFor(store, actor, weather);
      },
      { onerror },
    ),
    { onerror },
  );

  async function handle(
    request: IncomingMessage,
    response: ServerResponse,
    visitor: Visitor,
  ): Promise<void> {
    const { method, headers } = request;
    if (!visitor.owner || !isOwnOrigin(headers)) {
      sendJson(response, 403, { error: 'forbidden' });
      return;
    }
    // The library would break the connection of a client that is still sending.
    const body = await readBody(request);
    if (body === null) {
      sendJson(response, 413, { error: 'too_large' });
      return;
    }
    const { login, name } = visitor;
    const asker: Asker = { who: { login, name }, question: questionIn(request.url) };
    response.setHeader('cache-control', 'no-store');
    await answer(
      {
        method,
        url: '/mcp',
        headers,
        // The way of the library to hand on who asks. There is no token here.
        auth: { token: '', clientId: login ?? '', scopes: [], extra: { asker } },
        async *[Symbol.asyncIterator]() {
          yield body;
        },
      },
      response,
    );
  }

  return { handle };
}

// The number of `/mcp?chat=12`, or null.
function questionIn(url = ''): number | null {
  const chat = URL.parse(url, 'http://localhost')?.searchParams.get('chat') ?? '';
  return /^[1-9]\d*$/.test(chat) ? Number(chat) : null;
}

// One for each request, because there are no sessions.
function serverFor(store: Store, actor: () => Actor, weather: McpOptions['weather']): McpServer {
  const server = new McpServer(
    { name: 'gradina', version: '1.0.0' },
    // The tools never change, so no client keeps a line open that would hold up the end of the site.
    { instructions: INSTRUCTIONS, capabilities: { tools: { listChanged: false } } },
  );

  addTool(server, {
    name: 'read_garden',
    description: `The ground of the garden: its name, area, frost days, structures and beds with their places and sizes, its crops with their varieties, with the kilograms wanted of each for a season (wishKg, null when nothing is said) and with the degrees Celsius at night below which its plants have to be covered (coverBelowC, null when the cold does not matter to it), and how many plantings begin in each year. Also the number of the last change (version) and the day of today. The plantings are in read_plantings. Each note has its id, title, year and length in characters here; read_note gives the whole text. The chores are here whole, as they are planned; read_days tells on which days they are due and which are done. The journal is in read_journal. ${PAGES} A crop whose varieties do not fit comes again with the others.`,
    input: gardenInput,
    annotations: READS,
    work: (page) => groundOf(readFrom(store), page.next),
  });

  addTool(server, {
    name: 'read_plantings',
    description: `The plantings that match every given field, whole, by their first day in the bed. With from or to those that are in the bed, or grow as seedlings, on one of these days. ${PAGES}`,
    input: plantingsInput,
    annotations: READS,
    work: (wanted) => {
      const { garden, version } = readFrom(store);
      return pageOf({ plantings: matching(garden, wanted) }, version, wanted.next);
    },
  });

  addTool(server, {
    name: 'read_days',
    description: `What has to be done on these days: events (sow_seedlings elsewhere, sow or plant in the bed, begin the harvest, clear the bed) and chores, each of which can be done from its day until its last one (until), in the named beds or, without any, in the whole garden. Each has the id of the work (work) and its tick: who has done it and on which day, or null. Also what is picked on these days (picked, with the first and the last day of its harvest), and the works that ended in the ${DAYS_LATE} days before "from" and have no tick (late). At most ${MOST_DAYS} days. ${PAGES}`,
    input: daysInput,
    annotations: READS,
    work: ({ from, to, next }) => {
      const { garden, version, ticks } = readFrom(store);
      const days = daysOf(garden, ticks, from, to);
      return pageOf(days, version, next, markOf(days.late));
    },
  });

  addTool(server, {
    name: 'tick_work',
    description:
      'Says that a work of read_days is done, or with done false that it is not done after all. A new tick takes the place of the one before. Answers the work with its tick. This is no change of the garden and has no number.',
    input: tickInput,
    annotations: TICKS,
    work: ({ work: id, done, day }) => {
      const { garden } = readFrom(store);
      const work = workOf(garden, id);
      if (work === null) {
        throw unknownWork(id);
      }
      const entry = entryOf(garden, work);
      if (!done) {
        store.untick(id);
        return { ...entry, tick: null };
      }
      const tick = store.tick(id, day ?? today(), actor().who);
      return { ...entry, tick: { day: tick.day, who: tick.who } };
    },
  });

  const helpWithIds = ({ errors }: StoreError): Answer => knownIds(store.read().garden, errors);

  addTool(server, {
    name: 'read_note',
    description: 'One note whole, with its text in Markdown.',
    input: noteInput,
    annotations: READS,
    work: ({ id }) => {
      const { garden, version } = readFrom(store);
      const note = garden.notes.find((one) => one.id === id);
      if (note === undefined) {
        const missing = { list: 'notes', id } as const;
        throw new StoreError('not_found', `No note with id ${id}.`, {
          errors: [{ at: `notes/${id}`, text: 'It does not exist.', missing }],
        });
      }
      return { note, version };
    },
    help: helpWithIds,
  });

  addTool(server, {
    name: 'read_journal',
    description: `The entries of the journal that match every given field, whole: what was seen, done or picked in the garden. The newest day comes first, and of one day the entry that was added last. ${PAGES}`,
    input: journalInput,
    annotations: READS,
    work: (wanted) => {
      const { garden, version } = readFrom(store);
      return pageOf({ journal: journalOf(garden, wanted) }, version, wanted.next);
    },
  });

  addTool(server, {
    name: 'read_weather',
    description:
      'The forecast for the coming days, and the day of today (today). Each of the days has its date (day, as 2027-04-15), its lowest and highest temperature (minC and maxC, in °C), rain and melted snow together (rainMm, in millimetres), what the sky does as a WMO weather code (code, 0 is clear and 61 is light rain) and the strongest gust of wind (gustKmh, in km/h). The coldest hour is usually about dawn, so the night after a day is minC of the next day. The forecast is for the open air of the nearest town, so not for a greenhouse. An empty list means that there is no forecast now.',
    input: weatherInput,
    annotations: READS,
    work: async () => {
      const days = (await weather?.()) ?? [];
      // Only now, because midnight may have passed while the forecast was on its way.
      return { today: today(), days };
    },
  });

  addTool(server, {
    name: 'change_garden',
    description: `Changes the garden: adds, changes and removes things as one change with one number. Answers with the number, with how many things it touched (touched), and with the remarks that are new: what looks wrong but may be meant. At most ${MOST_SHOWN} remarks: remarks_left_out says how many more there are.`,
    input: changeInput,
    annotations: WRITES,
    work: ({ summary, operations, try_only }) => {
      // The store checks them, whatever they are.
      const ops = operations as Operation[];
      if (try_only) {
        const { touched, remarks } = store.try(ops);
        return { touched, ...withRemarks(remarks) };
      }
      const { change, touched, remarks } = store.change(ops, { ...actor(), summary });
      return { number: change.number, touched, ...withRemarks(remarks) };
    },
    help: helpWithIds,
  });

  addTool(server, {
    name: 'list_changes',
    description:
      'The last changes, the newest first: number, time in UTC, who made it and by which way, what it did, which change it takes back (undoes) and which one has taken it back (undone).',
    input: changesInput,
    annotations: READS,
    work: ({ limit }) => ({ changes: store.changes(limit) }),
  });

  addTool(server, {
    name: 'undo_change',
    description:
      'Takes one change back. This is a new change with its own number, and it can be taken back too. Refused when the same things have changed since: take those changes back first, the newest one first.',
    input: undoInput,
    annotations: WRITES,
    work: ({ number }) => {
      const { change, remarks } = store.undo(number, actor());
      return { change, ...withRemarks(remarks) };
    },
  });

  return server;
}

type Answer = Record<string, unknown>;

interface GardenTool<Input extends z.ZodType> {
  name: string;
  description: string;
  input: Input;
  annotations: ToolAnnotations;
  work: (args: z.output<Input>) => Answer | Promise<Answer>;
  // Adds to a refusal of the store what helps to correct it.
  help?: (refused: StoreError) => Answer;
}

function addTool<Input extends z.ZodType>(server: McpServer, tool: GardenTool<Input>): void {
  const { name, description, input, annotations, work, help = () => ({}) } = tool;
  const { jsonSchema } = input['~standard'];
  // Lets everything through to the check below, because the library would refuse wrong arguments
  // with plain text instead of JSON.
  const inputSchema: StandardSchemaWithJSON = {
    '~standard': { version: 1, vendor: 'gradina', jsonSchema, validate: (value) => ({ value }) },
  };
  server.registerTool(name, { description, inputSchema, annotations }, async (args) => {
    const parsed = input.safeParse(args);
    if (!parsed.success) {
      const errors = parsed.error.issues.map(({ path, message }) => ({
        at: path.join('.') || 'arguments',
        text: message,
      }));
      return refusal({ error: 'invalid_arguments', message: 'The arguments are wrong.', errors });
    }
    try {
      try {
        return resultOf(await work(parsed.data));
      } catch (error) {
        if (!(error instanceof StoreError)) {
          throw error;
        }
        const { code, message, later } = error;
        const errors = error.errors.map(({ at, text }) => ({ at, text }));
        const answer = { error: code, message, errors, ...(later.length > 0 && { later }) };
        return refusal({ ...answer, ...help(error) });
      }
    } catch (error) {
      // The library would tell its text to the client.
      console.error(error);
      const message = 'The server failed. Tell the owner to look at what it printed.';
      return refusal({ error: 'internal', message });
    }
  });
}

const refusal = (answer: Answer): CallToolResult => ({ ...resultOf(answer), isError: true });

function resultOf(answer: Answer): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(answer) }],
    structuredContent: answer,
  };
}

// These cannot be read on, because they belong to the moment of the change.
function withRemarks(remarks: Finding[]): Answer {
  const leftOut = remarks.length - MOST_SHOWN;
  return {
    remarks: remarks.slice(0, MOST_SHOWN),
    ...(leftOut > 0 && { remarks_left_out: leftOut }),
  };
}

// The same part of every list, and where the next part begins when one of them has more. The place
// holds only for the garden that it was counted in, so it goes with the version, and with a mark when
// something else than the garden decides what stands in the lists.
function pageOf<Lists extends Record<string, unknown[]>>(
  lists: Lists,
  version: number,
  next: string | undefined,
  mark = '',
): Lists & { next?: string } {
  const state = `${version}${mark && `.${mark}`}`;
  const [countedIn, from] = (next ?? `${state}-0`).split('-');
  const start = Number(from);
  if (countedIn !== state) {
    const text =
      'The garden or its ticks have changed since that answer. Start the reading again without "next".';
    throw new StoreError('page_expired', 'This "next" is too old.', {
      errors: [{ at: 'next', text }],
    });
  }
  const end = start + MOST_SHOWN;
  const parts = Object.entries(lists).map(([name, items]) => [name, items.slice(start, end)]);
  const isMore = Object.values(lists).some((items) => items.length > end);
  return {
    ...(Object.fromEntries(parts) as Lists),
    ...(isMore && { next: `${state}-${end}` }),
  };
}

// Short, and another one when other works are late: a tick takes one out of their list, and the next
// page would leave out the one that took its place.
const markOf = (late: Answer[]): string =>
  createHash('sha256')
    .update(late.map(({ work }) => String(work)).join())
    .digest('hex')
    .slice(0, 16);

function readFrom(store: Store): { garden: Garden; version: number; ticks: Tick[] } {
  const { garden, version, ticks } = store.read();
  if (garden === null) {
    throw new StoreError('no_garden', 'There is no garden yet.');
  }
  return { garden, version, ticks };
}

function groundOf(
  { garden, version }: { garden: Garden; version: number },
  next: string | undefined,
): Answer {
  const { name, area, frost, structures, beds, crops } = garden;
  const varietiesOf = Map.groupBy(garden.varieties, ({ crop }) => crop);
  const plantingsOf = Map.groupBy(garden.plantings, ({ from }) => from.slice(0, 4));
  const page = pageOf(
    {
      structures,
      beds,
      // One for each variety, because a single crop may have more of them than an answer.
      sorts: crops.flatMap((crop) =>
        (varietiesOf.get(crop.id) ?? [null]).map((variety) => ({ crop, variety })),
      ),
      years: [...plantingsOf].map(([year, { length }]) => [year, length] as const).sort(),
      notes: garden.notes.map(({ id, title, year, text }) => ({
        id,
        title,
        year,
        length: text.length,
      })),
      chores: garden.chores,
    },
    version,
    next,
  );
  const { sorts, years, ...rest } = page;
  return {
    name,
    area,
    frost,
    ...rest,
    crops: [...Map.groupBy(sorts, ({ crop }) => crop)].map(([crop, ofCrop]) => ({
      id: crop.id,
      name: crop.name,
      // What was stored before one of these fields does not have it.
      wishKg: crop.wishKg ?? null,
      coverBelowC: crop.coverBelowC ?? null,
      varieties: ofCrop.flatMap(({ variety }) =>
        variety === null ? [] : [{ id: variety.id, name: variety.name }],
      ),
    })),
    years: Object.fromEntries(years),
    version,
    today: today(),
  };
}

function matching(garden: Garden, wanted: z.output<typeof plantingsInput>): Planting[] {
  const { bed, crop, variety, from, to } = wanted;
  const cropOf = new Map(garden.varieties.map((one) => [one.id, one.crop]));
  return garden.plantings
    .filter(
      (planting) =>
        (bed === undefined || planting.bed === bed) &&
        (variety === undefined || planting.variety === variety) &&
        (crop === undefined || cropOf.get(planting.variety) === crop) &&
        (from === undefined || stageOn(planting, from) !== 'over') &&
        (to === undefined || stageOn(planting, to) !== 'before'),
    )
    .sort((one, other) => (one.from < other.from ? -1 : one.from > other.from ? 1 : 0));
}

function journalOf(garden: Garden, wanted: z.output<typeof journalInput>): JournalEntry[] {
  const { year, bed, crop } = wanted;
  return newestFirst(
    garden.journal.filter(
      (entry) =>
        (year === undefined || Number(entry.day.slice(0, 4)) === year) &&
        (bed === undefined || entry.bed === bed) &&
        (crop === undefined || entry.crop === crop),
    ),
  );
}

function daysOf(
  garden: Garden,
  ticks: Tick[],
  from: Day,
  to: Day,
): Record<'events' | 'picked' | 'chores' | 'late', Answer[]> {
  const tickOf = new Map(ticks.map(({ work, day, who }) => [work, { day, who }]));
  const works = worksBetween(garden, from, to);
  const entriesOf = (some: Work[]): Answer[] =>
    some.map((work) => ({ ...entryOf(garden, work), tick: tickOf.get(work.id) ?? null }));
  return {
    events: entriesOf(works.filter(({ event }) => event !== null)),
    picked: pickedBetween(garden, from, to).map((planting) => ({
      ...namesOf(garden, planting),
      ...planting.harvest,
    })),
    chores: entriesOf(works.filter(({ chore }) => chore !== null)),
    late: lateWorks(garden, ticks, from).map((work) => ({
      ...entryOf(garden, work),
      until: work.until,
    })),
  };
}

// A work as the lists of `read_days` tell it, without its tick.
function entryOf(garden: Garden, { id: work, day, until, event, chore }: Work): Answer {
  if (event !== null) {
    const { kind, planting } = event;
    return { work, day, kind, ...namesOf(garden, planting), count: countOf(event) };
  }
  const { title, beds, note } = chore;
  return { work, title, beds: beds.map((bed) => nameOfBed(garden, bed)), day, until, note };
}

function namesOf(garden: Garden, { id, bed, variety }: Planting): Answer {
  const sort = garden.varieties.find((one) => one.id === variety);
  return {
    planting: id,
    crop: garden.crops.find((one) => one.id === sort?.crop)?.name,
    variety: sort?.name,
    bed: nameOfBed(garden, bed),
  };
}

const nameOfBed = (garden: Garden, bed: string): string | undefined =>
  garden.beds.find(({ id }) => id === bed)?.name;

// The ids of every list that one of the errors misses something in.
function knownIds(garden: Garden | null, errors: Finding[]): Answer {
  if (garden === null) {
    return {};
  }
  // What the refused change itself would have removed was no wrong id.
  const lists = errors.flatMap(({ missing }) =>
    missing === undefined || garden[missing.list].some(({ id }) => id === missing.id)
      ? []
      : [missing.list],
  );
  const known = [...new Set(lists)].map((list) => {
    const all = garden[list].map(({ id }) => id);
    // The newest ones are the likelier.
    const shown = all.slice(-MOST_IDS);
    return { list, ids: shown, ...(all.length > MOST_IDS && { left_out: all.length - MOST_IDS }) };
  });
  return known.length > 0 ? { known } : {};
}
