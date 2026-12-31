import assert from 'node:assert/strict';
import { test } from 'node:test';
import { temperatureWords } from './weather.ts';

// By its number, because in the text it looks like a hyphen.
const MINUS = String.fromCodePoint(0x2212);

const isTold = (cases: [celsius: number, words: string][]): void => {
  for (const [celsius, words] of cases) {
    assert.equal(temperatureWords(celsius), words, String(celsius));
  }
};

test('a temperature is told as the nearest whole number', () => {
  isTold([
    [17.4, '17°'],
    [17.499, '17°'],
    [17.5, '18°'],
    [31, '31°'],
  ]);
});

test('a temperature below zero has a real minus and is rounded as one above it', () => {
  isTold([
    [-2.7, `${MINUS}3°`],
    [-2.5, `${MINUS}3°`],
    [-2.499, `${MINUS}2°`],
    [-0.5, `${MINUS}1°`],
  ]);
});

test('zero has no minus, also when it was rounded from below', () => {
  isTold([
    [0, '0°'],
    [-0, '0°'],
    [-0.3, '0°'],
    [-0.499, '0°'],
  ]);
});
