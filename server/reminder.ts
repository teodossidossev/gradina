import type { Day } from '../shared/day.ts';
import type { Garden } from '../shared/garden.ts';
import { aboutWords, EVENT_WORDS, NBSP, sortsOf } from '../shared/words.ts';
import { worksBetween, type Tick, type Work } from '../shared/works.ts';
import type { Store } from './store.ts';

export interface Reminder {
  // From now on a message goes out at 7 o'clock of each day on which a work begins or ends. When that
  // hour is over already, the first one can be that of tomorrow.
  start(): void;
  stop(): void;
}

export interface ReminderOptions {
  // The secret topic of ntfy. Without it no message goes out.
  topic: string | null;
  // The address of the site, for the press on a message. Without it a message has no link.
  address: string | null;
  store: Pick<Store, 'read'>;
  // The address of ntfy. A test puts its own server here.
  service?: string;
  now?: () => Date;
}

const NTFY = 'https://ntfy.sh/';
const TITLE = 'Градината';
const HOUR_OF_MESSAGE = 7;
const CHECK_MS = 60_000;
const WAIT_MS = 5000;
const MOST_WORKS = 3;

export function dailyReminder({
  topic,
  address,
  store,
  service = NTFY,
  now = () => new Date(),
}: ReminderOptions): Reminder {
  let timer: NodeJS.Timeout | undefined;
  let due = new Date(0);
  // The last day whose message had its turn.
  let told: Day | null = null;

  const remind = async (secret: string, day: Day): Promise<void> => {
    try {
      const { garden, ticks } = store.read();
      const works = garden === null ? [] : worksToTell(garden, ticks, day);
      if (garden === null || works.length === 0) {
        return;
      }
      await send(service, {
        topic: secret,
        title: TITLE,
        message: messageWords(garden, works),
        ...(address === null ? {} : { click: `${address}/calendar?day=${day}` }),
      });
    } catch (error) {
      // The site is worth more than its message, so it goes on.
      console.error(`The message of ${day} was not sent: ${reasonOf(error)}`);
    }
  };

  const remindWhenDue = (secret: string): void => {
    const time = now();
    const next = nextMessage(time);
    if (time < due) {
      // When the clock was set back, the next message comes earlier than was thought.
      due = next < due ? next : due;
      return;
    }
    due = next;
    const day = dayOf(time);
    // A computer may wake on a later day before 7 o'clock, and a clock that was set back comes to the
    // same hour twice.
    if (time < messageTime(time, 0) || day === told) {
      return;
    }
    told = day;
    void remind(secret, day);
  };

  return {
    start(): void {
      if (topic !== null) {
        due = nextMessage(now());
        // Not one long timer: that one would not notice a computer that slept or a clock that was set.
        timer = setInterval(() => remindWhenDue(topic), CHECK_MS);
      }
    },
    stop: () => clearInterval(timer),
  };
}

// The first 7 o'clock after this time.
function nextMessage(now: Date): Date {
  const today = messageTime(now, 0);
  return now < today ? today : messageTime(now, 1);
}

function messageTime(now: Date, daysLater: number): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysLater, HOUR_OF_MESSAGE);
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

function messageWords(garden: Garden, works: Work[]): string {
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
