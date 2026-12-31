import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Crop, Garden, Planting } from './garden.ts';
import { coldNightWords, dayWarnings, temperatureWords, type ForecastDay } from './weather.ts';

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

const TODAY = '2027-05-20';
const TOMORROW = '2027-05-21';

const mild = (day: string): ForecastDay => ({
  day,
  minC: 12,
  maxC: 24,
  rainMm: 0,
  code: 0,
  gustKmh: 15,
});

const nightOf = (minC: number): ForecastDay[] => [mild(TODAY), { ...mild(TOMORROW), minC }];

const cropOf = (id: string, name: string, coverBelowC?: number | null): Crop => ({
  id,
  name,
  family: 'Картофови',
  shape: 'fruit',
  colour: '#d64532',
  ...(coverBelowC === undefined ? {} : { coverBelowC }),
});

const plantingOf = (variety: string, days: Partial<Planting> = {}): Planting => ({
  id: `${variety}-planting`,
  bed: 'round',
  variety,
  count: 5,
  layout: { kind: 'ring', radius: 20 },
  spread: 50,
  start: 'planted',
  seedlings: { sow: '2027-02-10', count: 8 },
  from: '2027-04-08',
  to: '2027-09-30',
  harvest: null,
  yieldKg: null,
  note: '',
  ...days,
});

// Each crop has one variety, with the id of the crop.
const gardenOf = (crops: Crop[], plantings: Planting[]): Garden => ({
  name: 'Градина',
  area: { width: 500, length: 500 },
  frost: null,
  structures: [],
  beds: [],
  crops,
  varieties: crops.map(({ id }) => ({ id, crop: id, name: 'Сорт', link: null, note: '' })),
  plantings,
  notes: [],
  chores: [],
  journal: [],
});

const tomato = cropOf('tomato', 'Домат', 5);
const pepper = cropOf('pepper', 'Пипер', 8);

const nightWordsOf = (minC: number, crop = tomato, days: Partial<Planting> = {}) =>
  coldNightWords(gardenOf([crop], [plantingOf(crop.id, days)]), nightOf(minC), TODAY);

test('a cold night names the crops to cover once each, in the order of the crops', () => {
  const plantings = [
    plantingOf('pepper'),
    plantingOf('tomato'),
    plantingOf('tomato', { id: 'more-tomatoes', bed: 'long' }),
  ];
  const garden = gardenOf([tomato, pepper], plantings);
  assert.equal(coldNightWords(garden, nightOf(2), TODAY), 'Тази нощ 2 °C. Покрий: Домат, Пипер.');
  // Too cold for the peppers only.
  assert.equal(coldNightWords(garden, nightOf(6), TODAY), 'Тази нощ 6 °C. Покрий: Пипер.');
});

test('two crops with the same name are named once', () => {
  const cherry = cropOf('cherry-tomato', 'Домат', 6);
  const garden = gardenOf([tomato, cherry], [plantingOf('tomato'), plantingOf('cherry-tomato')]);
  assert.equal(coldNightWords(garden, nightOf(2), TODAY), 'Тази нощ 2 °C. Покрий: Домат.');
});

test('a crop is covered below its degrees and not at them, whatever the rounded number is', () => {
  assert.equal(nightWordsOf(5), null);
  assert.equal(nightWordsOf(5.0000001), null);
  assert.equal(nightWordsOf(4.9999999), 'Тази нощ 5 °C. Покрий: Домат.');
  assert.equal(nightWordsOf(4.4), 'Тази нощ 4 °C. Покрий: Домат.');
});

test('a night below zero is told with a real minus', () => {
  assert.equal(nightWordsOf(-2.5), `Тази нощ ${MINUS}3 °C. Покрий: Домат.`);
  assert.equal(nightWordsOf(-0.3), 'Тази нощ 0 °C. Покрий: Домат.');
});

test('a crop that is covered below 0 °C is one that the cold matters to', () => {
  const hardy = cropOf('onion', 'Лук', 0);
  assert.equal(nightWordsOf(0, hardy), null);
  assert.equal(nightWordsOf(-1, hardy), `Тази нощ ${MINUS}1 °C. Покрий: Лук.`);
});

test('a crop without degrees is never covered', () => {
  assert.equal(nightWordsOf(-20, cropOf('onion', 'Лук')), null);
  assert.equal(nightWordsOf(-20, cropOf('onion', 'Лук', null)), null);
});

test('only what is in a bed today and tomorrow is covered', () => {
  const covered = 'Тази нощ 2 °C. Покрий: Домат.';
  const cases: [what: string, days: Partial<Planting>, words: string | null][] = [
    ['planted today', { from: TODAY }, covered],
    ['planted tomorrow', { from: TOMORROW }, null],
    ['cleared today', { to: TODAY }, null],
    ['cleared tomorrow', { to: TOMORROW }, covered],
    ['stays through the years', { to: null }, covered],
  ];
  for (const [what, days, words] of cases) {
    assert.equal(nightWordsOf(2, tomato, days), words, what);
  }
});

test('the night is the one of tomorrow, found by its date', () => {
  const garden = gardenOf([tomato], [plantingOf('tomato')]);
  const cold = (day: string): ForecastDay => ({ ...mild(day), minC: 2 });
  const [yesterday, later] = ['2027-05-19', '2027-05-22'];
  const others = [cold(yesterday), cold(TODAY), mild(TOMORROW), cold(later)];
  assert.equal(coldNightWords(garden, others, TODAY), null);
  assert.equal(coldNightWords(garden, [cold(TODAY)], TODAY), null);
  assert.equal(coldNightWords(garden, [], TODAY), null);
  const kept = [mild(yesterday), mild(TODAY), cold(TOMORROW), mild(later)];
  assert.equal(coldNightWords(garden, kept, TODAY), 'Тази нощ 2 °C. Покрий: Домат.');
});

const warningsOf = (weather: Partial<ForecastDay>) =>
  dayWarnings([{ ...mild(TODAY), ...weather }, mild(TOMORROW)], TODAY);

const isWarned = (cases: [weather: Partial<ForecastDay>, warnings: string[]][]): void => {
  for (const [weather, warnings] of cases) {
    assert.deepEqual(warningsOf(weather), warnings, JSON.stringify(weather));
  }
};

test('from 35 °C on there is a warning of heat, and the rounded number does not decide', () => {
  isWarned([
    [{ maxC: 34.9 }, []],
    [{ maxC: 34.9999999 }, []],
    [{ maxC: 35 }, ['Жега до 35 °C.']],
    [{ maxC: 35.5 }, ['Жега до 36 °C.']],
  ]);
});

test('from 10 mm of rain on there is a warning not to water', () => {
  isWarned([
    [{ rainMm: 9.9 }, []],
    [{ rainMm: 9.9999999 }, []],
    [{ rainMm: 10 }, ['Силен дъжд, 10 мм: не поливай.']],
    [{ rainMm: 14.4 }, ['Силен дъжд, 14 мм: не поливай.']],
  ]);
});

test('the codes 95, 96 and 99 are a storm, and those around them are not', () => {
  const storm = ['Гръмотевична буря.'];
  isWarned([
    [{ code: 80 }, []],
    [{ code: 94 }, []],
    [{ code: 95 }, storm],
    [{ code: 96 }, storm],
    [{ code: 97 }, []],
    [{ code: 98 }, []],
    [{ code: 99 }, storm],
  ]);
});

test('from gusts of 60 km/h on there is a warning of wind', () => {
  isWarned([
    [{ gustKmh: 59.9 }, []],
    [{ gustKmh: 59.9999999 }, []],
    [{ gustKmh: 60 }, ['Вятър до 60 км/ч.']],
    [{ gustKmh: 71.6 }, ['Вятър до 72 км/ч.']],
  ]);
});

test('the warnings of a day come as heat, rain, storm and wind', () => {
  assert.deepEqual(warningsOf({ maxC: 36, rainMm: 14, code: 95, gustKmh: 72 }), [
    'Жега до 36 °C.',
    'Силен дъжд, 14 мм: не поливай.',
    'Гръмотевична буря.',
    'Вятър до 72 км/ч.',
  ]);
});

test('the warnings are those of today, found by its date', () => {
  const hot = (day: string): ForecastDay => ({ ...mild(day), maxC: 36 });
  const yesterday = '2027-05-19';
  assert.deepEqual(dayWarnings([hot(yesterday), mild(TODAY), hot(TOMORROW)], TODAY), []);
  assert.deepEqual(dayWarnings([mild(yesterday), hot(TODAY)], TODAY), ['Жега до 36 °C.']);
  assert.deepEqual(dayWarnings([hot(TOMORROW)], TODAY), []);
  assert.deepEqual(dayWarnings([], TODAY), []);
});
