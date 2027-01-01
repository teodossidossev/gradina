import { addDays, daysBetween, isDay, type Day } from './day.ts';
import type { Chore, Garden } from './garden.ts';
import { eventsBetween, type GardenEvent } from './season.ts';

// Something that has to be done, on one of the days from `day` to `until`. The id of an event does not
// tell its day, so that a planting that moves keeps its ticks.
export type Work = { id: string; day: Day; until: Day } & (
  { event: GardenEvent; chore: null } | { event: null; chore: Chore }
);

// A work that is done.
export interface Tick {
  work: string;
  // The day on which it was done.
  day: Day;
  // The name of who ticked it.
  who: string;
}

const A_MONDAY = '2027-01-04';
const [FIRST_DAY, LAST_DAY] = ['0000-01-01', '9999-12-31'];

// By their first day. Those of one day come in the order of `eventsBetween`, then of the chores.
export function worksBetween(garden: Garden, from: Day, to: Day): Work[] {
  return [
    ...eventsBetween(garden, from, to).map(workOfEvent),
    ...garden.chores
      .flatMap((chore) =>
        chore.everyWeeks === null ? workOnce(chore) : weeksOf(chore, chore.everyWeeks, from, to),
      )
      .filter(({ day, until }) => day <= to && until >= from),
  ].sort((one, other) => (one.day < other.day ? -1 : one.day > other.day ? 1 : 0));
}

// How long a work is told as late, in days after its last one.
export const DAYS_LATE = 60;

// The works that ended in the days before `from` and have no tick.
export function lateWorks(garden: Garden, ticks: Tick[], from: Day): Work[] {
  const done = new Set(ticks.map(({ work }) => work));
  return worksBetween(garden, addDays(from, -DAYS_LATE), addDays(from, -1)).filter(
    ({ id, until }) => until < from && !done.has(id),
  );
}

// What a list of these days shows: every work that begins in them, and one that began before them for
// as long as it is not over and has no tick.
export function worksListed(garden: Garden, ticks: Tick[], from: Day, to: Day): Work[] {
  const done = new Set(ticks.map(({ work }) => work));
  return worksBetween(garden, from, to).filter(({ id, day }) => day >= from || !done.has(id));
}

export interface Week {
  from: Day;
  to: Day;
}

// From Monday to Sunday, but not beyond the days that can be written.
export function weekAround(day: Day): Week {
  const monday = sinceMonday(day);
  return {
    from: addDays(day, -Math.min(monday, daysBetween(FIRST_DAY, day))),
    to: addDays(day, Math.min(6 - monday, daysBetween(day, LAST_DAY))),
  };
}

// Null when the garden has no work with this id. The ids of plantings and chores have no `:` inside,
// so what follows it tells an event from a week.
export function workOf(garden: Garden, id: string): Work | null {
  const [thing, part] = id.split(':');
  const chore = garden.chores.find((one) => one.id === thing);
  const planting = garden.plantings.find((one) => one.id === thing);
  let work: Work | undefined;
  if (part === undefined) {
    work = chore?.everyWeeks === null ? workOnce(chore) : undefined;
  } else if (isDay(part)) {
    work = chore && chore.everyWeeks !== null ? weekOf(chore, chore.everyWeeks, part) : undefined;
  } else if (planting !== undefined) {
    work = eventsBetween({ ...garden, plantings: [planting] }, FIRST_DAY, LAST_DAY)
      .map(workOfEvent)
      .find((one) => one.id === id);
  }
  return work?.id === id ? work : null;
}

function workOfEvent(event: GardenEvent): Work {
  const { day, kind, planting } = event;
  return { id: `${planting.id}:${kind}`, day, until: day, event, chore: null };
}

function workOnce(chore: Chore): Work {
  return { id: chore.id, day: chore.from, until: chore.to, event: null, chore };
}

// The weeks of a chore are counted in days after its `from`, where the first Monday is 0 or before.
// They are found by the number, because a chore may have more weeks than anybody asks for.
function weeksOf(chore: Chore, everyWeeks: number, from: Day, to: Day): Work[] {
  const [first, step] = [firstMonday(chore), 7 * everyWeeks];
  const firstAsked = daysBetween(chore.from, from) - 6;
  const last = daysBetween(chore.from, to < chore.to ? to : chore.to);
  const works: Work[] = [];
  let monday = first + step * Math.max(0, Math.ceil((firstAsked - first) / step));
  for (; monday <= last; monday += step) {
    works.push(workOfWeek(chore, monday));
  }
  return works;
}

// The work of the week that this day is in, whichever of its days it is: `workOf` compares the ids.
function weekOf(chore: Chore, everyWeeks: number, day: Day): Work | undefined {
  const monday = daysBetween(chore.from, day) - sinceMonday(day);
  const weeks = (monday - firstMonday(chore)) / (7 * everyWeeks);
  const isOne = Number.isInteger(weeks) && weeks >= 0 && day <= chore.to;
  return isOne ? workOfWeek(chore, monday) : undefined;
}

const firstMonday = ({ from }: Chore): number => -sinceMonday(from);

function sinceMonday(day: Day): number {
  const days = daysBetween(A_MONDAY, day) % 7;
  return days < 0 ? days + 7 : days;
}

function workOfWeek(chore: Chore, monday: number): Work {
  const { id, from, to } = chore;
  const sunday = monday + 6;
  // The first week of the calendar begins before the year 0, where no day can be written, so its
  // first day stands for its Monday.
  const isWritten = monday >= daysBetween(from, FIRST_DAY);
  return {
    id: `${id}:${isWritten ? addDays(from, monday) : FIRST_DAY}`,
    day: monday < 0 ? from : addDays(from, monday),
    // Compared as numbers, because the last Sunday may be a day after the end of the year 9999.
    until: sunday < daysBetween(from, to) ? addDays(from, sunday) : to,
    event: null,
    chore,
  };
}
