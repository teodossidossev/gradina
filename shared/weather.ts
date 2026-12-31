import { addDays, type Day } from './day.ts';
import type { Crop, Garden } from './garden.ts';

export interface ForecastDay {
  day: Day;
  // The lowest and the highest temperature, in °C.
  minC: number;
  maxC: number;
  // Rain and melted snow together, in millimetres.
  rainMm: number;
  // What the sky does, as a WMO code: 0 is clear, 61 is light rain.
  code: number;
  // The strongest gust of wind, in km/h.
  gustKmh: number;
}

const HEAT_FROM_C = 35;
const HEAVY_RAIN_FROM_MM = 10;
const STRONG_GUST_FROM_KMH = 60;
// The WMO codes of a thunderstorm: without hail, and with slight and with heavy hail.
const STORM_CODES: readonly number[] = [95, 96, 99];

// As a whole number with a real minus, which zero does not have: „−3°“, „0°“.
export const temperatureWords = (celsius: number): string => `${degreesOf(celsius)}°`;

function degreesOf(celsius: number): string {
  // Without its sign, or a half would go up below zero too and -2.5 would be -2.
  const degrees = Math.round(Math.abs(celsius));
  return `${celsius < 0 && degrees > 0 ? '−' : ''}${degrees}`;
}

// What to cover for the night after `today`: „Тази нощ 2 °C. Покрий: Домат.“. Null when there is nothing
// to cover or when the forecast does not know that night.
export function coldNightWords(garden: Garden, forecast: ForecastDay[], today: Day): string | null {
  const tomorrow = addDays(today, 1);
  // The coldest hour of a night is mostly before sunrise, so it belongs to the next day.
  const night = forecast.find(({ day }) => day === tomorrow);
  if (night === undefined) {
    return null;
  }
  const crops = cropsToCover(garden, night.minC, today);
  // Two crops may have the same name.
  const names = [...new Set(crops.map(({ name }) => name))];
  return names.length === 0
    ? null
    : `Тази нощ ${degreesOf(night.minC)} °C. Покрий: ${names.join(', ')}.`;
}

// What `today` brings besides the cold, one sentence for each: heat, rain, storm and wind. The value of
// the forecast decides, so 34.9 is no heat although it would be told as 35.
export function dayWarnings(forecast: ForecastDay[], today: Day): string[] {
  const weather = forecast.find(({ day }) => day === today);
  if (weather === undefined) {
    return [];
  }
  const { maxC, rainMm, code, gustKmh } = weather;
  return [
    ...(maxC >= HEAT_FROM_C ? [`Жега до ${degreesOf(maxC)} °C.`] : []),
    ...(rainMm >= HEAVY_RAIN_FROM_MM ? [`Силен дъжд, ${Math.round(rainMm)} мм: не поливай.`] : []),
    ...(STORM_CODES.includes(code) ? ['Гръмотевична буря.'] : []),
    ...(gustKmh >= STRONG_GUST_FROM_KMH ? [`Вятър до ${Math.round(gustKmh)} км/ч.`] : []),
  ];
}

// The crops for which `minC` is too cold, in their order in the garden.
function cropsToCover({ crops, varieties, plantings }: Garden, minC: number, today: Day): Crop[] {
  const cropOf = new Map(varieties.map(({ id, crop }) => [id, crop]));
  // In the bed tomorrow too: what is cleared today needs no cover for the night.
  const staying = plantings.filter(({ from, to }) => from <= today && (to === null || to > today));
  const planted = new Set(staying.map(({ variety }) => cropOf.get(variety)));
  return crops.filter(
    ({ id, coverBelowC }) =>
      typeof coverBelowC === 'number' && minC < coverBelowC && planted.has(id),
  );
}
