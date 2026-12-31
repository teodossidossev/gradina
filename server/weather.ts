import { z } from 'zod';
import { daysBetween, type Day } from '../shared/day.ts';
import { day } from '../shared/garden.ts';
import type { Coordinates } from './settings.ts';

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

export interface WeatherOptions {
  // Without a place nobody is asked, and there are no days.
  place: Coordinates | null;
  // The address of the service. A test puts its own server here.
  address?: string;
  now?: () => Date;
}

const OPEN_METEO = 'https://api.open-meteo.com/v1/forecast';
const DAYS = 7;
const KEPT_MS = 3_600_000;
const WAIT_MS = 5000;

const sevenOf = <Value extends z.ZodType>(value: Value) => z.array(value).length(DAYS);

const followEachOther = (days: Day[]): boolean =>
  days.every((day, index) => daysBetween(days[0] ?? day, day) === index);

const forecastSchema = z.object({
  daily: z.object({
    time: sevenOf(day).refine(followEachOther),
    temperature_2m_min: sevenOf(z.number()),
    temperature_2m_max: sevenOf(z.number()),
    precipitation_sum: sevenOf(z.number()),
    weather_code: sevenOf(z.number()),
    wind_gusts_10m_max: sevenOf(z.number()),
  }),
});

// Gives the function that reads the forecast. It never fails: without a forecast there are no days.
export function weatherOf({
  place,
  address = OPEN_METEO,
  now = () => new Date(),
}: WeatherOptions): () => Promise<ForecastDay[]> {
  let kept: { days: ForecastDay[]; at: number } | null = null;
  // The request that is on its way, which everybody who comes meanwhile waits for too.
  let asking: Promise<ForecastDay[]> | null = null;

  const ask = async (from: Coordinates): Promise<ForecastDay[]> => {
    try {
      const days = await fetchDays(address, from);
      kept = { days, at: now().getTime() };
      return days;
    } catch (error) {
      console.error(`The forecast did not come: ${reasonOf(error)}`);
      return [];
    } finally {
      asking = null;
    }
  };

  return async () => {
    if (place === null) {
      return [];
    }
    if (kept !== null) {
      const age = now().getTime() - kept.at;
      // The age is negative after the clock was set back, and nobody knows then how old the days are.
      if (age >= 0 && age < KEPT_MS) {
        return kept.days;
      }
    }
    asking ??= ask(place);
    return asking;
  };
}

async function fetchDays(address: string, place: Coordinates): Promise<ForecastDay[]> {
  const url = new URL(address);
  url.search = new URLSearchParams({
    latitude: rounded(place.latitude),
    longitude: rounded(place.longitude),
    daily:
      'temperature_2m_min,temperature_2m_max,precipitation_sum,weather_code,wind_gusts_10m_max',
    timezone: 'auto',
    forecast_days: String(DAYS),
  }).toString();
  const response = await fetch(url, { signal: AbortSignal.timeout(WAIT_MS) });
  if (!response.ok) {
    throw new Error(`the service answered with the status ${response.status}`);
  }
  const answer = forecastSchema.safeParse(await response.json());
  if (!answer.success) {
    throw new Error('the answer of the service is no forecast of seven days');
  }
  const { daily } = answer.data;
  // The schema has seen to it that every list has a value for each of the days.
  const at = (values: number[], index: number) => values[index] as number;
  return daily.time.map((day, index) => ({
    day,
    minC: at(daily.temperature_2m_min, index),
    maxC: at(daily.temperature_2m_max, index),
    rainMm: at(daily.precipitation_sum, index),
    code: at(daily.weather_code, index),
    gustKmh: at(daily.wind_gusts_10m_max, index),
  }));
}

// Two decimals are about a kilometre: enough for a forecast, and too little to find a garden.
const rounded = (degrees: number): string => String(Number(degrees.toFixed(2)));

// In one line. `fetch` itself says only that it failed, and has the reason in the cause.
function reasonOf(error: unknown): string {
  const { message, cause } = error as Error & { cause?: NodeJS.ErrnoException };
  return (cause?.code ?? message).replace(/\s*[\r\n]\s*/g, ' ');
}
