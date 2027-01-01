import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import { checkQuestion, type Conversation } from '../shared/chat.ts';
import { LEAST_WISH_KG, MOST_WISH_KG } from '../shared/crops.ts';
import type { Day } from '../shared/day.ts';
import {
  day,
  gardenSchema,
  type Garden,
  type JournalEntry,
  type Planting,
} from '../shared/garden.ts';
import { withRoots } from '../shared/roots.ts';
import type { Tick } from '../shared/works.ts';
import { gardenChat, type ChatOptions, type ChatRefusal, type GardenChat } from './chat.ts';
import type { CopyTry } from './copies.ts';
import { isJpeg, keepPhoto, MAX_PHOTO_BYTES, readPhoto } from './photos.ts';
import { StoreError, type Actor, type Change, type ChangeResult, type Store } from './store.ts';
import { isOwnOrigin, mayChange, mayTick, mayUntick, type Visitor } from './visitor.ts';
import type { ForecastDay } from './weather.ts';

export interface Health {
  // The commit of the installed release, or null when the site runs from a checkout.
  commit: string | null;
  // The newest try of a nightly copy, or null when there was none.
  copy: CopyTry | null;
}

export interface ApiOptions {
  store: Store;
  // What the health check tells besides that the site answers.
  health?: () => Health;
  // Without it the site has no chat, and `/api/chat` is an address that is not known.
  chat?: ChatOptions;
  // The folder of the photos, which the first photo makes. Without it the addresses of the photos are
  // not known.
  photos?: string;
  // Gives the forecast. Without it `/api/weather` has no days.
  weather?: () => Promise<ForecastDay[]>;
  // The secret topic of ntfy, which only an owner may learn. Without it nobody gets a link to the
  // reminders.
  topic?: string | null;
}

export interface GardenApi {
  // Answers every address under `/api/`, for a visitor whose host is known already.
  handle(request: IncomingMessage, response: ServerResponse, visitor: Visitor): Promise<void>;
  // The number of the question of the chat that waits for its answer, or null.
  waitingQuestion(): number | null;
  // Ends the open lines of `/api/events` and the assistant that is answering.
  close(): void;
}

const CHANGES_SHOWN = 100;
const MAX_BODY_BYTES = 1024 * 1024;
const POLL_MS = 1000;
const COMMENT_MS = 25_000;

// Why an undo is refused, as the pages show it.
const REFUSALS: Partial<Record<StoreError['code'], string>> = {
  already_undone: 'Тази промяна вече е върната.',
  changed_since: 'След тази промяна същото е променяно пак, затова тя не може да се върне.',
  breaks_rules: 'Ако върнеш тази промяна, в градината ще има грешки.',
};

// Why another number of roots is refused.
const NO_PLACE = 'Тук няма място за още един корен.';

const tickBody = z.strictObject({ day: day.optional() });
// The crop whose wish after the undo is asked for, or the planting whose roots are.
const undoBody = z.object({ crop: z.string().optional(), planting: z.string().optional() });
const wishBody = z.strictObject({
  kg: z.number().min(LEAST_WISH_KG).max(MOST_WISH_KG).nullable(),
});
const rootsBody = z.strictObject({ count: gardenSchema.shape.plantings.element.shape.count });
const entryFields = gardenSchema.shape.journal.unwrap().element.omit({ id: true });
const newEntryBody = entryFields.omit({ treatment: true });
const correctionBody = entryFields.partial();
const chatBody = z.strictObject({ question: z.string(), entry: z.string().optional() });

const CHAT_REFUSALS: Record<ChatRefusal, number> = {
  closing: 503,
  no_garden: 404,
  no_entry: 400,
  busy: 409,
};

export function gardenApi({
  store,
  health,
  chat: chatOptions,
  photos,
  weather,
  topic,
}: ApiOptions): GardenApi {
  const listeners = listenersOf(store);
  const chat = chatOptions && gardenChat(store, chatOptions);
  const reminders = topic ? remindersLink(topic) : null;

  async function handle(
    request: IncomingMessage,
    response: ServerResponse,
    visitor: Visitor,
  ): Promise<void> {
    const { pathname } = new URL(request.url ?? '/', 'http://localhost');
    // Node leaves the body out of the answer to a HEAD.
    const method = request.method === 'HEAD' ? 'GET' : request.method;
    const undo = /^\/api\/changes\/([^/]+)\/undo$/.exec(pathname);
    const tick = /^\/api\/ticks\/([^/]+)$/.exec(pathname);
    const wish = /^\/api\/crops\/([^/]+)\/wish$/.exec(pathname);
    const roots = /^\/api\/plantings\/([^/]+)\/count$/.exec(pathname);
    const planting = /^\/api\/plantings\/([^/]+)$/.exec(pathname);
    const entry = /^\/api\/journal\/([^/]+)$/.exec(pathname);
    const photo = /^\/api\/photos\/([^/]+)$/.exec(pathname);
    if (method === 'POST' && undo !== null) {
      await answerUndo(request, response, visitor, String(undo[1]));
    } else if (method === 'PUT' && wish !== null) {
      await answerWish(request, response, visitor, String(wish[1]));
    } else if (method === 'PUT' && roots !== null) {
      await answerRoots(request, response, visitor, String(roots[1]));
    } else if (method === 'DELETE' && planting !== null) {
      answerRemoval(request, response, visitor, String(planting[1]));
    } else if (method === 'POST' && pathname === '/api/journal') {
      await answerNewEntry(request, response, visitor);
    } else if (method === 'PATCH' && entry !== null) {
      await answerCorrection(request, response, visitor, String(entry[1]));
    } else if (method === 'DELETE' && entry !== null) {
      answerEntryRemoval(request, response, visitor, String(entry[1]));
    } else if (method === 'PUT' && tick !== null) {
      await answerTick(request, response, visitor, String(tick[1]));
    } else if (method === 'DELETE' && tick !== null) {
      answerUntick(request, response, String(tick[1]));
    } else if (method === 'GET' && pathname === '/api/health') {
      sendJson(response, 200, { ok: true, ...health?.() });
    } else if (method === 'GET' && pathname === '/api/garden') {
      const { garden, version, ticks } = store.read();
      const { name, owner } = visitor;
      if (garden === null) {
        sendJson(response, 404, { error: 'no_garden' });
      } else {
        sendJson(response, 200, {
          garden,
          version,
          ticks,
          visitor: { name, owner, ...(owner && reminders !== null ? { reminders } : {}) },
        });
      }
    } else if (method === 'GET' && pathname === '/api/changes') {
      sendJson(response, 200, { changes: store.changes(CHANGES_SHOWN) });
    } else if (method === 'GET' && pathname === '/api/weather') {
      sendJson(response, 200, { days: (await weather?.()) ?? [] });
    } else if (method === 'GET' && pathname === '/api/chat' && chat !== undefined) {
      const conversation: Conversation = { questions: chat.questions(), owner: visitor.owner };
      sendJson(response, 200, conversation);
    } else if (method === 'POST' && pathname === '/api/chat' && chat !== undefined) {
      await answerQuestion(request, response, visitor, chat);
    } else if (method === 'POST' && pathname === '/api/photos' && photos !== undefined) {
      await answerNewPhoto(request, response, visitor, photos);
    } else if (method === 'GET' && photo !== null && photos !== undefined) {
      await sendPhoto(response, photos, String(photo[1]));
    } else if (request.method === 'GET' && pathname === '/api/events') {
      listeners.add(response);
    } else {
      sendJson(response, 404, { error: 'not_found' });
    }
  }

  async function answerUndo(
    request: IncomingMessage,
    response: ServerResponse,
    visitor: Visitor,
    number: string,
  ): Promise<void> {
    if (!mayChange(request.headers, visitor)) {
      sendJson(response, 403, { error: 'forbidden' });
      return;
    }
    const body = await readBody(request);
    if (body === null) {
      sendJson(response, 413, { error: 'too_large' });
      return;
    }
    const wanted = jsonOf(body);
    if (wanted === undefined) {
      sendJson(response, 400, { error: 'bad_request' });
      return;
    }
    if (!/^[1-9]\d*$/.test(number)) {
      sendJson(response, 404, { error: 'not_found' });
      return;
    }
    let change: Change;
    try {
      ({ change } = store.undo(Number(number), onSite(visitor)));
    } catch (error) {
      sendRefusal(response, error);
      return;
    }
    // A page may not have read yet what stood there before the change that it takes back.
    const { crop, planting } = undoBody.safeParse(wanted).data ?? {};
    sendJson(response, 200, {
      ...change,
      ...(crop === undefined ? {} : { wishKg: wishNow(crop) }),
      ...(planting === undefined ? {} : { count: rootsNow(planting) }),
    });
  }

  function wishNow(id: string): number | null {
    return store.read().garden?.crops.find((crop) => crop.id === id)?.wishKg ?? null;
  }

  function rootsNow(id: string): number | null {
    return store.read().garden?.plantings.find((planting) => planting.id === id)?.count ?? null;
  }

  async function answerWish(
    request: IncomingMessage,
    response: ServerResponse,
    visitor: Visitor,
    part: string,
  ): Promise<void> {
    if (!mayChange(request.headers, visitor)) {
      sendJson(response, 403, { error: 'forbidden' });
      return;
    }
    const body = await readBody(request);
    if (body === null) {
      sendJson(response, 413, { error: 'too_large' });
      return;
    }
    const wanted = wishBody.safeParse(jsonOf(body));
    if (!wanted.success) {
      sendJson(response, 400, { error: 'bad_request' });
      return;
    }
    const { garden } = store.read();
    if (garden === null) {
      sendJson(response, 404, { error: 'no_garden' });
      return;
    }
    const id = decoded(part);
    const crop = garden.crops.find((one) => one.id === id);
    if (crop === undefined) {
      sendJson(response, 404, { error: 'not_found' });
      return;
    }
    const { kg } = wanted.data;
    // The store takes a null in the place of no field for a change.
    if ((crop.wishKg ?? null) === kg) {
      sendNothing(response);
      return;
    }
    write(response, () =>
      store.change([{ do: 'change', list: 'crops', id: crop.id, fields: { wishKg: kg } }], {
        ...onSite(visitor),
        summary: wishSummary(crop.name, kg),
      }),
    );
  }

  async function answerRoots(
    request: IncomingMessage,
    response: ServerResponse,
    visitor: Visitor,
    part: string,
  ): Promise<void> {
    if (!mayChange(request.headers, visitor)) {
      sendJson(response, 403, { error: 'forbidden' });
      return;
    }
    const body = await readBody(request);
    if (body === null) {
      sendJson(response, 413, { error: 'too_large' });
      return;
    }
    const wanted = rootsBody.safeParse(jsonOf(body));
    if (!wanted.success) {
      // One root more than any planting may have is what „+“ asks for at the most of them.
      const isTooMany = wanted.error.issues.every(({ code }) => code === 'too_big');
      sendJson(response, 400, { error: 'bad_request', ...(isTooMany ? { text: NO_PLACE } : {}) });
      return;
    }
    const { count } = wanted.data;
    try {
      write(response, () =>
        store.changeFrom(({ garden, ticks }) => {
          const planting = plantingIn(garden, part);
          const { id, count: before } = planting;
          if (count === before) {
            throw new StoreError('no_change', `The planting ${id} has ${count} roots already.`);
          }
          const seedlingsSown = ticks.some(({ work }) => work === `${id}:sow_seedlings`);
          const fields = withRoots(garden, planting, count, seedlingsSown);
          if (fields === null) {
            throw new StoreError('breaks_rules', `The planting ${id} has no place for ${count}.`);
          }
          return {
            ops: [{ do: 'change', list: 'plantings', id, fields }],
            summary: `${plantingWords(garden, planting)}: ${count} вместо ${before} бр.`,
          };
        }, onSite(visitor)),
      );
    } catch (error) {
      if (error instanceof StoreError && error.code === 'breaks_rules') {
        sendJson(response, 409, { error: 'no_place', text: NO_PLACE, later: [] });
      } else {
        throw error;
      }
    }
  }

  function answerRemoval(
    request: IncomingMessage,
    response: ServerResponse,
    visitor: Visitor,
    part: string,
  ): void {
    if (!mayChange(request.headers, visitor)) {
      sendJson(response, 403, { error: 'forbidden' });
      return;
    }
    write(response, () =>
      store.changeFrom(({ garden }) => {
        const planting = plantingIn(garden, part);
        return {
          ops: [{ do: 'remove', list: 'plantings', id: planting.id }],
          summary: `${plantingWords(garden, planting)}: махнато от плана.`,
        };
      }, onSite(visitor)),
    );
  }

  async function answerNewEntry(
    request: IncomingMessage,
    response: ServerResponse,
    visitor: Visitor,
  ): Promise<void> {
    const fields = await journalBody(request, response, visitor, newEntryBody);
    if (fields === null) {
      return;
    }
    const id = `entry-${randomUUID()}`;
    writeEntry(
      response,
      () =>
        store.change([{ do: 'add', list: 'journal', item: { id, ...fields, treatment: '' } }], {
          ...onSite(visitor),
          summary: `Дневник: нов запис за ${fields.day}.`,
        }),
      { id },
    );
  }

  async function answerCorrection(
    request: IncomingMessage,
    response: ServerResponse,
    visitor: Visitor,
    part: string,
  ): Promise<void> {
    const fields = await journalBody(request, response, visitor, correctionBody);
    if (fields === null) {
      return;
    }
    writeEntry(response, () =>
      store.changeFrom(({ garden }) => {
        const { id, day: before } = entryIn(garden, part);
        return {
          ops: [{ do: 'change', list: 'journal', id, fields }],
          summary: `Дневник: поправен запис за ${fields.day ?? before}.`,
        };
      }, onSite(visitor)),
    );
  }

  function answerEntryRemoval(
    request: IncomingMessage,
    response: ServerResponse,
    visitor: Visitor,
    part: string,
  ): void {
    if (!mayChange(request.headers, visitor)) {
      sendJson(response, 403, { error: 'forbidden' });
      return;
    }
    write(response, () =>
      store.changeFrom(({ garden }) => {
        const { id, day } = entryIn(garden, part);
        return {
          ops: [{ do: 'remove', list: 'journal', id }],
          summary: `Дневник: махнат запис за ${day}.`,
        };
      }, onSite(visitor)),
    );
  }

  // An entry may name what the garden does not have, which only its rules tell.
  function writeEntry(response: ServerResponse, work: () => ChangeResult, more?: object): void {
    try {
      write(response, work, more);
    } catch (error) {
      if (error instanceof StoreError && error.code === 'breaks_rules') {
        sendJson(response, 400, { error: 'bad_request' });
      } else {
        throw error;
      }
    }
  }

  // Answers with the change once it is written, and with `more` beside its fields. What the rules of the
  // garden refuse is thrown.
  function write(response: ServerResponse, work: () => ChangeResult, more: object = {}): void {
    let change: Change;
    try {
      ({ change } = work());
    } catch (error) {
      const code = error instanceof StoreError ? error.code : null;
      if (code === 'no_change') {
        sendNothing(response);
      } else if (code === 'no_garden' || code === 'not_found') {
        sendJson(response, 404, { error: code });
      } else if (code === 'invalid_operation') {
        // Another process has taken the thing away since the garden was read.
        sendJson(response, 404, { error: 'not_found' });
      } else {
        throw error;
      }
      return;
    }
    sendJson(response, 200, { ...change, ...more });
  }

  async function answerTick(
    request: IncomingMessage,
    response: ServerResponse,
    visitor: Visitor,
    part: string,
  ): Promise<void> {
    if (!mayTick(request.headers)) {
      sendJson(response, 403, { error: 'forbidden' });
      return;
    }
    const body = await readBody(request);
    if (body === null) {
      sendJson(response, 413, { error: 'too_large' });
      return;
    }
    const now = today();
    const wanted = tickBody.safeParse(jsonOf(body));
    const doneOn = wanted.data?.day ?? now;
    if (!wanted.success || doneOn > now) {
      sendJson(response, 400, { error: 'bad_request' });
      return;
    }
    const work = decoded(part);
    if (work === null) {
      sendJson(response, 404, { error: 'not_found' });
      return;
    }
    let tick: Tick;
    try {
      const { login, name } = visitor;
      tick = store.tick(work, doneOn, { login, name });
    } catch (error) {
      sendRefusal(response, error);
      return;
    }
    sendJson(response, 200, tick);
  }

  function answerUntick(request: IncomingMessage, response: ServerResponse, part: string): void {
    if (!mayUntick(request.headers)) {
      sendJson(response, 403, { error: 'forbidden' });
      return;
    }
    const work = decoded(part);
    if (work === null) {
      sendJson(response, 404, { error: 'not_found' });
      return;
    }
    try {
      store.untick(work);
    } catch (error) {
      sendRefusal(response, error);
      return;
    }
    sendNothing(response);
  }

  function close(): void {
    listeners.close();
    chat?.close();
  }

  return { handle, waitingQuestion: () => chat?.waiting() ?? null, close };
}

// Answers as soon as the question is kept. The page asks for the answer later.
async function answerQuestion(
  request: IncomingMessage,
  response: ServerResponse,
  visitor: Visitor,
  chat: GardenChat,
): Promise<void> {
  if (!mayChange(request.headers, visitor)) {
    sendJson(response, 403, { error: 'forbidden' });
    return;
  }
  // Before the body, because a connection that is gone after it has no port any more.
  const { localPort } = request.socket;
  const body = await readBody(request);
  if (body === null) {
    sendJson(response, 413, { error: 'too_large' });
    return;
  }
  const wanted = chatBody.safeParse(jsonOf(body));
  const question = wanted.success ? checkQuestion(wanted.data.question).question : null;
  if (question === null || localPort === undefined) {
    sendJson(response, 400, { error: 'bad_request' });
    return;
  }
  const kept = chat.ask(question, wanted.data?.entry, localPort);
  if (typeof kept === 'string') {
    sendJson(response, CHAT_REFUSALS[kept], { error: kept });
    return;
  }
  sendJson(response, 200, kept);
}

async function answerNewPhoto(
  request: IncomingMessage,
  response: ServerResponse,
  { owner }: Visitor,
  folder: string,
): Promise<void> {
  // A form of a foreign page cannot send a body of this type.
  const isPhoto = request.headers['content-type']?.toLowerCase() === 'image/jpeg';
  if (!owner || !isPhoto || !isOwnOrigin(request.headers)) {
    sendJson(response, 403, { error: 'forbidden' });
    return;
  }
  const bytes = await readBytes(request, MAX_PHOTO_BYTES);
  if (bytes === null) {
    sendJson(response, 413, { error: 'too_large' });
    return;
  }
  if (!isJpeg(bytes)) {
    sendJson(response, 400, { error: 'bad_request' });
    return;
  }
  sendJson(response, 200, { name: await keepPhoto(folder, bytes) });
}

async function sendPhoto(response: ServerResponse, folder: string, name: string): Promise<void> {
  const bytes = await readPhoto(folder, name);
  if (bytes === null) {
    sendJson(response, 404, { error: 'not_found' });
    return;
  }
  response.writeHead(200, {
    'content-type': 'image/jpeg',
    // The name changes with the content, so a browser may keep the photo.
    'cache-control': 'private, max-age=31536000, immutable',
  });
  response.end(bytes);
}

// What an owner sends for an entry of the journal, or null when it is refused and answered already.
async function journalBody<Fields>(
  request: IncomingMessage,
  response: ServerResponse,
  visitor: Visitor,
  schema: z.ZodType<Fields>,
): Promise<Fields | null> {
  if (!mayChange(request.headers, visitor)) {
    sendJson(response, 403, { error: 'forbidden' });
    return null;
  }
  const body = await readBody(request);
  if (body === null) {
    sendJson(response, 413, { error: 'too_large' });
    return null;
  }
  const wanted = schema.safeParse(jsonOf(body));
  if (!wanted.success) {
    sendJson(response, 400, { error: 'bad_request' });
    return null;
  }
  return wanted.data;
}

export function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  response.end(JSON.stringify(body));
}

// Opens the ntfy app on a phone, which subscribes to the topic and shows it under this name.
function remindersLink(topic: string): string {
  return `ntfy://ntfy.sh/${topic}?display=${encodeURIComponent('Градината')}`;
}

function sendNothing(response: ServerResponse): void {
  response.writeHead(204, { 'cache-control': 'no-store' });
  response.end();
}

// „Домат: искаме 2,5 кг.“ The number is written as on the pages, but with plain spaces.
function wishSummary(crop: string, kg: number | null): string {
  if (kg === null) {
    return `${crop}: без желание.`;
  }
  const number = new Intl.NumberFormat('bg', { maximumFractionDigits: 2 }).format(kg);
  return `${crop}: искаме ${number.replace(/\s/g, ' ')} кг.`;
}

function plantingIn(garden: Garden, part: string): Planting {
  const wanted = decoded(part);
  const planting = garden.plantings.find(({ id }) => id === wanted);
  if (planting === undefined) {
    throw new StoreError('not_found', `There is no planting ${part}.`);
  }
  return planting;
}

function entryIn(garden: Garden, part: string): JournalEntry {
  const wanted = decoded(part);
  const entry = garden.journal.find(({ id }) => id === wanted);
  if (entry === undefined) {
    throw new StoreError('not_found', `There is no entry ${part}.`);
  }
  return entry;
}

// „Домат Ранна зора, Оранжерия запад“. The rules of the garden see to it that all of them are there.
function plantingWords({ crops, varieties, beds }: Garden, { variety, bed }: Planting): string {
  const sort = varieties.find(({ id }) => id === variety);
  const crop = crops.find(({ id }) => id === sort?.crop);
  return `${crop?.name} ${sort?.name}, ${beds.find(({ id }) => id === bed)?.name}`;
}

const onSite = ({ login, name }: Visitor): Actor => ({ who: { login, name }, via: 'site' });

function sendRefusal(response: ServerResponse, error: unknown): void {
  if (error instanceof StoreError) {
    const { code, later } = error;
    const text = REFUSALS[code];
    if (code === 'not_found') {
      sendJson(response, 404, { error: code });
      return;
    }
    if (text !== undefined) {
      sendJson(response, 409, { error: code, text, later });
      return;
    }
  }
  throw error;
}

// Null when it is too large.
export async function readBody(request: IncomingMessage): Promise<string | null> {
  const bytes = await readBytes(request, MAX_BODY_BYTES);
  return bytes === null ? null : bytes.toString();
}

// Null when there are more than `most`. They are read to their end all the same: a browser that is
// still sending would see a broken connection instead of the answer.
async function readBytes(request: IncomingMessage, most: number): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size <= most) {
      chunks.push(chunk);
    }
  }
  return size <= most ? Buffer.concat(chunks) : null;
}

// In the time zone of this computer.
export function today(): Day {
  const now = new Date();
  const two = (part: number): string => String(part).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

// Undefined when the text is no JSON.
function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

// Null when this part of an address cannot be decoded.
function decoded(part: string): string | null {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
}

// The pages that wait for changes. The store tells of its own, and is asked for those of another
// process only while there is such a page.
function listenersOf(store: Store) {
  const open = new Set<ServerResponse>();
  let stop = (): void => undefined;
  let closed = false;
  // Null when the lines may not know of everything, so that the next poll asks in any case.
  let dataVersion: number | null = null;
  // The last change that the open lines know of, and the mark of the ticks that they know of.
  let told = 0;
  let toldTicks = '';

  const lastNumber = (): number => store.changes(1)[0]?.number ?? 0;

  const send = (text: string): void => {
    for (const response of open) {
      response.write(`${text}\n\n`);
    }
  };

  const sendChange = (version: number): void =>
    send(`event: change\ndata: ${JSON.stringify({ version })}`);

  // The numbers have no gaps, so those between are changes of another process not told yet.
  const tellUpTo = (last: number): void => {
    while (told < last) {
      told++;
      sendChange(told);
    }
  };

  // A tick has no number, so the last one comes again for it.
  const tell = (last: number): void => {
    tellUpTo(last);
    const mark = store.tickMark();
    if (mark !== toldTicks) {
      sendChange(told);
      toldTicks = mark;
    }
  };

  const tellOwn = (last: number): void => {
    try {
      tell(last);
    } catch (error) {
      // What the store tells of is written already, so whoever wrote it must not get this error.
      console.error(error);
      dataVersion = null;
    }
  };

  const poll = (): void => {
    try {
      const now = store.dataVersion();
      if (now !== dataVersion) {
        tell(lastNumber());
        // Only now, so that a failed read is tried again.
        dataVersion = now;
      }
    } catch (error) {
      // Nobody waits for this timer, so its error would end the server.
      console.error(error);
    }
  };

  const start = (): void => {
    dataVersion = store.dataVersion();
    told = lastNumber();
    toldTicks = store.tickMark();
    const timers = [
      setInterval(poll, POLL_MS),
      setInterval(() => send(': still here'), COMMENT_MS),
    ];
    const endOwn = store.onChange(tellOwn);
    stop = () => {
      timers.forEach((timer) => clearInterval(timer));
      endOwn();
    };
  };

  return {
    add(response: ServerResponse): void {
      if (!closed) {
        if (open.size === 0) {
          start();
        } else {
          // What was written before this line opened is for the others alone.
          poll();
        }
      }
      response.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        // Otherwise the connection outlives the line and holds up the end of the server.
        connection: 'close',
      });
      if (closed) {
        response.end();
        return;
      }
      response.flushHeaders();
      open.add(response);
      response.on('close', () => {
        open.delete(response);
        if (open.size === 0) {
          stop();
        }
      });
    },

    close(): void {
      closed = true;
      stop();
      open.forEach((response) => response.end());
      open.clear();
    },
  };
}
