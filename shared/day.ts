// A day of the calendar as `2027-04-15`: no hour and no time zone, and days compare as text.
export type Day = string;

const MS_PER_DAY = 86_400_000;

export function isDay(text: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(msOf(text)) && dayAt(msOf(text)) === text
  );
}

export function addDays(day: Day, days: number): Day {
  return dayAt(msOf(day) + days * MS_PER_DAY);
}

// How many days `to` comes after `from`; negative when it comes before.
export function daysBetween(from: Day, to: Day): number {
  return Math.round((msOf(to) - msOf(from)) / MS_PER_DAY);
}

const msOf = (day: Day): number => Date.parse(`${day}T00:00:00Z`);
const dayAt = (ms: number): Day => new Date(ms).toISOString().slice(0, 10);
