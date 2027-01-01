import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JournalEntry } from './garden.ts';
import { journalYears, newestFirst } from './journal.ts';

const entryOf = (id: string, day: string): JournalEntry => ({
  id,
  day,
  text: 'Полях доматите.',
  bed: null,
  crop: null,
  variety: null,
  kg: null,
  treatment: '',
});

const idsOf = (entries: JournalEntry[]): string[] => entries.map(({ id }) => id);

test('the newest day comes first, over the end of a year too', () => {
  const entries = [
    entryOf('june', '2027-06-15'),
    entryOf('new-year', '2028-01-01'),
    entryOf('december', '2027-12-31'),
    entryOf('may', '2027-05-20'),
  ];
  assert.deepEqual(idsOf(newestFirst(entries)), ['new-year', 'december', 'june', 'may']);
});

test('of one day the entry that was added last comes first', () => {
  const entries = [entryOf('morning', '2027-06-15'), entryOf('evening', '2027-06-15')];
  assert.deepEqual(idsOf(newestFirst(entries)), ['evening', 'morning']);
});

test('the order leaves the given list as it was', () => {
  const entries = [entryOf('may', '2027-05-20'), entryOf('june', '2027-06-15')];
  newestFirst(entries);
  assert.deepEqual(idsOf(entries), ['may', 'june']);
});

test('an empty journal has no entries in order', () => {
  assert.deepEqual(newestFirst([]), []);
});

test('the years are those with entries, each one once and the oldest first', () => {
  const entries = [
    entryOf('second', '2027-06-15'),
    entryOf('first', '2026-06-15'),
    entryOf('third', '2027-07-15'),
  ];
  assert.deepEqual(journalYears(entries), ['2026', '2027']);
});

test('an empty journal has no years', () => {
  assert.deepEqual(journalYears([]), []);
});
