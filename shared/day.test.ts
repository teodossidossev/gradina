import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, daysBetween, isDay } from './day.ts';

test('only a day that exists is a day', () => {
  assert.equal(isDay('2028-02-29'), true);
  for (const text of ['2027-02-29', '2027-13-01', '2027-1-1', '15.04.2027', '']) {
    assert.equal(isDay(text), false, text);
  }
});

test('days are counted over the end of a month, of a year and over the change of the clock', () => {
  assert.equal(addDays('2027-02-28', 1), '2027-03-01');
  assert.equal(addDays('2027-01-01', -1), '2026-12-31');
  assert.equal(daysBetween('2027-03-27', '2027-03-29'), 2);
  assert.equal(daysBetween('2027-04-15', '2027-04-01'), -14);
});
