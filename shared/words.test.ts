import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Garden } from './garden.ts';
import { eventsBetween, type EventKind } from './season.ts';
import { aboutWords, EVENT_WORDS, sortsOf } from './words.ts';

const SAMPLE = JSON.parse(
  readFileSync(new URL('../samples/garden.json', import.meta.url), 'utf8'),
) as Garden;

// By its number, because in the text it looks like any other space.
const NBSP = String.fromCodePoint(0xa0);

const wordsOf = (id: string, kind: EventKind): [string, string] => {
  const event = eventsBetween(SAMPLE, '2027-01-01', '2027-12-31').find(
    (one) => one.planting.id === id && one.kind === kind,
  );
  assert.ok(event, `${id}:${kind}`);
  return [EVENT_WORDS[event.kind], aboutWords(event, sortsOf(SAMPLE).get(event.planting.variety))];
};

test('a planting is told with its sort and how many plants, kept on one line with their number', () => {
  assert.deepEqual(wordsOf('early-tomatoes', 'plant'), [
    'Засади',
    `Домат Ранна зора, 10${NBSP}бр.`,
  ]);
});

test('a clearing is told with its sort alone, since it is about the whole planting', () => {
  assert.deepEqual(wordsOf('spring-lettuce', 'clear'), ['Извади', 'Маруля Пролетна роза']);
});
