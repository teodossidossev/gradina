import type { JournalEntry } from './garden.ts';

// The most photos that an entry may have.
export const MOST_PHOTOS = 6;

// The newest day first, and of one day the entry that was added last.
export function newestFirst(entries: readonly JournalEntry[]): JournalEntry[] {
  // The list has the entry that was added last at its end, and the sort keeps the order of one day.
  return [...entries]
    .reverse()
    .sort((one, other) => (one.day > other.day ? -1 : one.day < other.day ? 1 : 0));
}

// The years with entries, the oldest first.
export function journalYears(entries: readonly JournalEntry[]): string[] {
  return [...new Set(entries.map(({ day }) => day.slice(0, 4)))].sort();
}
