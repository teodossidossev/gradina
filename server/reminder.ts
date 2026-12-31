import type { Day } from '../shared/day.ts';
import type { Garden } from '../shared/garden.ts';
import { coldNightWords, dayWarnings, type ForecastDay } from '../shared/weather.ts';
import { aboutWords, EVENT_WORDS, NBSP, sortsOf } from '../shared/words.ts';
import { worksBetween, type Tick, type Work } from '../shared/works.ts';
import type { Store } from './store.ts';

export interface Reminder {
  // From now on a message goes out at 7 o'clock of each day on which a work begins or ends or the
  // weather gives a warning, and another one at 17 when something has to be covered for the night. An
  // hour that is over already has its first message tomorrow.
  start(): void;
  stop(): void;
}

export interface ReminderOptions {
  // The secret topic of ntfy. Without it no message goes out.
  topic: string | null;
  // The address of the site, for the press on a message. Without it a message has no link.
  address: string | null;
  store: Pick<Store, 'read'>;
  // Reads the forecast. It never fails: without a forecast there are no days, and so no warnings.
  weather: () => Promise<ForecastDay[]>;
  // The address of ntfy. A test puts its own server here.
  service?: string;
  now?: () => Date;
}

const NTFY = 'https://ntfy.sh/';
const TITLE = 'Градината';
const MORNING_HOUR = 7;
const EVENING_HOUR = 17;
const CHECK_MS = 60_000;
const WAIT_MS = 5000;
const MOST_WORKS = 3;

export function dailyReminder({
  topic,
  address,
  store,
  weather,
  service = NTFY,
  now = () => new Date(),
}: ReminderOptions): Reminder {
  let timer: NodeJS.Timeout | undefined;

  const remind = async (secret: string, day: Day, wordsOf: WordsOfMessage): Promise<void> => {
    try {
      const { garden, ticks } = store.read();
      if (garden === null) {
        return;
      }
      const message = wordsOf(garden, ticks, await weather(), day);
      if (message === '') {
        return;
      }
      await send(service, {
        topic: secret,
        title: TITLE,
        message,
        ...(address === null ? {} : { click: `${address}/calendar?day=${day}` }),
      });
    } catch (error) {
      // The site is worth more than its message, so it goes on.
      console.error(`The message of ${day} was not sent: ${reasonOf(error)}`);
    }
  };

  return {
    start(): void {
      if (topic === null) {
        return;
      }
      const isMorningDue = dailyTurn(MORNING_HOUR, now());
      const isEveningDue = dailyTurn(EVENING_HOUR, now());
      // Not one long timer: that one would not notice a computer that slept or a clock that was set.
      timer = setInterval(() => {
        const time = now();
        // Both are asked each time, because each one keeps its own turn.
        const [isMorning, isEvening] = [isMorningDue(time), isEveningDue(time)];
        // After a sleep over both hours one message is enough: that of the morning has the night too.
        if (isMorning) {
          void remind(topic, dayOf(time), morningWords);
        } else if (isEvening) {
          void remind(topic, dayOf(time), eveningWords);
        }
      }, CHECK_MS);
    },
    stop: () => clearInterval(timer),
  };
}

// Gives the function that says, each time it is asked, whether the message of this hour has its turn now.
// It says so once a day at most, and for the first time at the first such hour after `start`.
function dailyTurn(hour: number, start: Date): (time: Date) => boolean {
  let due = nextTime(hour, start);
  // The last day whose message had its turn.
  let told: Day | null = null;
  return (time) => {
    const next = nextTime(hour, time);
    if (time < due) {
      // When the clock was set back, the next message comes earlier than was thought.
      due = next < due ? next : due;
      return false;
    }
    due = next;
    const day = dayOf(time);
    // A computer may wake on a later day before the hour, and a clock that was set back comes to the
    // same hour twice.
    if (time < timeOf(hour, time, 0) || day === told) {
      return false;
    }
    told = day;
    return true;
  };
}

// The first time after `now` when it is this hour.
function nextTime(hour: number, now: Date): Date {
  const today = timeOf(hour, now, 0);
  return now < today ? today : timeOf(hour, now, 1);
}

function timeOf(hour: number, now: Date, daysLater: number): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysLater, hour);
}

function dayOf(time: Date): Day {
  const [month, day] = [time.getMonth() + 1, time.getDate()].map((part) =>
    String(part).padStart(2, '0'),
  );
  return `${time.getFullYear()}-${month}-${day}`;
}

// Those that begin or end on the day and have no tick, in the order of the calendar.
function worksToTell(garden: Garden, ticks: Tick[], today: Day): Work[] {
  const done = new Set(ticks.map(({ work }) => work));
  return worksBetween(garden, today, today).filter(
    ({ id, day, until }) => (day === today || until === today) && !done.has(id),
  );
}

// What a message says on a day. Empty when there is nothing to say, and then no message goes out.
type WordsOfMessage = (
  garden: Garden,
  ticks: Tick[],
  forecast: ForecastDay[],
  today: Day,
) => string;

const morningWords: WordsOfMessage = (garden, ticks, forecast, today) => {
  const works = worksToTell(garden, ticks, today);
  const parts = [
    works.length === 0 ? null : workWords(garden, works),
    coldNightWords(garden, forecast, today),
    ...dayWarnings(forecast, today),
  ];
  return parts.filter((part) => part !== null).join(' ');
};

const eveningWords: WordsOfMessage = (garden, _ticks, forecast, today) =>
  coldNightWords(garden, forecast, today) ?? '';

function workWords(garden: Garden, works: Work[]): string {
  const sorts = sortsOf(garden);
  const parts = works.slice(0, MOST_WORKS).map(({ event, chore }) => {
    if (event === null) {
      return chore.title;
    }
    const words = `${EVENT_WORDS[event.kind]} ${aboutWords(event, sorts.get(event.planting.variety))}`;
    // A notification breaks its lines by itself, so it needs no spaces that hold a line together.
    return words.charAt(0).toLowerCase() + words.slice(1).replaceAll(NBSP, ' ');
  });
  const left = works.length - parts.length;
  if (left > 0) {
    parts.push(`още ${left}`);
  }
  // The last work may end with a full stop of its own, as „10 бр.“ does.
  return `Днес: ${parts.join('; ').replace(/[.\s]*$/, '.')}`;
}

async function send(service: string, message: Record<string, string>): Promise<void> {
  const response = await fetch(service, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(message),
    signal: AbortSignal.timeout(WAIT_MS),
  });
  // Nobody reads the answer, and an unread one would keep its connection.
  await response.body?.cancel();
  if (!response.ok) {
    throw new Error(`the service answered with the status ${response.status}`);
  }
}

// In one line. `fetch` itself says only that it failed, and has the reason in the cause.
function reasonOf(error: unknown): string {
  const { message, cause } = error as Error & { cause?: NodeJS.ErrnoException };
  return (cause?.code ?? message).replace(/\s*[\r\n]\s*/g, ' ');
}
