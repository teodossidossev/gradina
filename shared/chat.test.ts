import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkQuestion } from './chat.ts';

const accepted = (question: string) => ({ question, problem: null });
const TOO_LONG = { question: null, problem: 'too_long' };

// A space at which no line breaks, as a phone may put it into a pasted text.
const NBSP = String.fromCodePoint(0xa0);

test('the spaces and lines around a question go, those inside it stay', () => {
  assert.deepEqual(
    checkQuestion(` \n\tКога садя?\n\nА  после?${NBSP}\n`),
    accepted('Кога садя?\n\nА  после?'),
  );
});

test('a question of spaces alone is empty', () => {
  for (const text of ['', ' ', `\n\t${NBSP} `]) {
    assert.deepEqual(checkQuestion(text), { question: null, problem: 'empty' });
  }
});

test('a question has at most 2000 characters', () => {
  assert.deepEqual(checkQuestion('щ'.repeat(2000)), accepted('щ'.repeat(2000)));
  assert.deepEqual(checkQuestion('щ'.repeat(2001)), TOO_LONG);
});

test('a last character of two code units counts as two', () => {
  assert.deepEqual(checkQuestion(`${'щ'.repeat(1998)}🍅`), accepted(`${'щ'.repeat(1998)}🍅`));
  assert.deepEqual(checkQuestion(`${'щ'.repeat(1999)}🍅`), TOO_LONG);
});

test('the spaces around a question do not count', () => {
  const question = 'щ'.repeat(2000);
  assert.deepEqual(checkQuestion(`  ${question}  `), accepted(question));
});
