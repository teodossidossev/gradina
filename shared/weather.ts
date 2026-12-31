import type { Day } from './day.ts';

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

// As a whole number with a real minus, which zero does not have: „−3°“, „0°“.
export function temperatureWords(celsius: number): string {
  // Without its sign, or a half would go up below zero too and -2.5 would be -2.
  const degrees = Math.round(Math.abs(celsius));
  return `${celsius < 0 && degrees > 0 ? '−' : ''}${degrees}°`;
}
