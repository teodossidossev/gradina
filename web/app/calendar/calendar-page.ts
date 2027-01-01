import { HttpClient } from '@angular/common/http';
import {
  afterNextRender,
  Component,
  computed,
  inject,
  Injector,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, map, of } from 'rxjs';
import { addDays, daysBetween, type Day } from '../../../shared/day.ts';
import { temperatureWords, type ForecastDay } from '../../../shared/weather.ts';
import {
  lateWorks,
  weekAround,
  worksListed,
  type Tick,
  type Week,
  type Work,
} from '../../../shared/works.ts';
import { DayBar, firstDayOf, lastDayOf, PageDay, WEEK } from '../garden/day-bar';
import { GardenData } from '../garden/garden-data';
import {
  dayWords,
  monthOf,
  MONTHS,
  NBSP,
  nearDaysWords,
  nothingToDoWords,
  weekdayOf,
} from '../garden/words';
import { SiteNav } from '../site-nav';
import { PageTicks, WorkList } from '../works/work-list';

const LAST_YEAR = 9999;

// More late works than these would push the week of today out of view.
const MOST_LATE_ROWS = 3;

const SHORT_WEEKDAY = new Intl.DateTimeFormat('bg', { weekday: 'short', timeZone: 'UTC' });

// A week as it stands on the page, which ends with the year and begins with it.
interface WeekOfYear extends Week {
  // The same one from its Monday to its Sunday.
  whole: Week;
  works: Work[];
}

// The weeks of a month: one with its works, or a run of those without any.
type Part = { key: Day; words: string } & (
  { works: Work[]; whole: Week } | { works: null; whole: null }
);

@Component({
  selector: 'app-calendar-page',
  imports: [DayBar, SiteNav, WorkList],
  providers: [PageDay, PageTicks],
  templateUrl: './calendar-page.html',
  styleUrl: './calendar-page.css',
  host: { '[style.--top-height]': 'topHeight() + "px"' },
})
export class CalendarPage {
  private readonly data = inject(GardenData);
  private readonly injector = inject(Injector);
  protected readonly place = inject(PageDay);
  protected readonly pageTicks = inject(PageTicks);

  protected readonly garden = this.data.garden;
  protected readonly state = this.data.state;
  protected readonly reminders = this.data.reminders;
  protected readonly day = this.place.day;
  protected readonly year = computed(() => this.day().slice(0, 4));
  protected readonly openNotes = signal<ReadonlySet<string>>(new Set());
  private readonly dayBar = viewChild.required(DayBar);
  protected readonly topHeight = signal(0);

  // Without a forecast the page has no word about it, so a failed request is an empty one.
  private readonly forecast = toSignal(
    inject(HttpClient)
      .get<{ days: ForecastDay[] }>('/api/weather')
      .pipe(
        map(({ days }) => days),
        catchError(() => of([])),
      ),
    { initialValue: [] },
  );

  // The server keeps a forecast for a while, so after midnight it may still begin with yesterday.
  protected readonly weather = computed(() => {
    const today = this.place.today();
    return this.forecast()
      .filter(({ day }) => day >= today)
      .map(({ day, minC, maxC, rainMm }) => ({
        day,
        ...headWords(day, today),
        min: temperatureWords(minC),
        max: temperatureWords(maxC),
        rain: Math.round(rainMm),
      }));
  });

  private readonly thisMonday = computed(() => weekAround(this.place.today()).from);

  private readonly weeks = computed<WeekOfYear[]>(() => {
    const garden = this.garden();
    if (garden === null) {
      return [];
    }
    const weeks = weeksToTheEnd(this.day());
    const from = weeks[0]?.from ?? this.day();
    const works = worksListed(garden, this.pageTicks.settled(), from, lastDayOf(this.year()));
    return weeks.map((week, index) => ({
      ...week,
      // What began before the page stands in its first week.
      works: works.filter(({ day }) => day <= week.to && (day >= week.from || index === 0)),
    }));
  });

  protected readonly months = computed(() => {
    const months: { name: string; parts: Part[] }[] = [];
    let empty: Week | undefined;
    for (const { from, to, whole, works } of this.weeks()) {
      const name = withCapital(MONTHS[monthOf(from)] ?? '');
      if (months.at(-1)?.name !== name) {
        months.push({ name, parts: [] });
        empty = undefined;
      }
      const parts = months.at(-1)!.parts;
      if (works.length > 0) {
        const isThisWeek = whole.from === this.thisMonday();
        const days = nearDaysWords({ from, to }, MONTHS);
        parts.push({ key: from, words: isThisWeek ? `Тази седмица, ${days}` : days, works, whole });
        empty = undefined;
      } else {
        if (empty !== undefined) {
          parts.pop();
        }
        empty = { from: empty?.from ?? from, to };
        parts.push({ key: empty.from, words: nothingToDoWords(empty), works: null, whole: null });
      }
    }
    return months;
  });

  protected readonly late = computed(() => this.lateWithout(this.pageTicks.settled()));

  private readonly lateLeft = computed(() => this.lateWithout(this.pageTicks.all()).length);
  protected readonly lateWords = computed(() => lateWords(this.lateLeft()));
  // Told beside the button while the row that would say it is closed.
  protected readonly isLateRefused = computed(() =>
    this.late().some(({ id }) => this.pageTicks.refused().has(id)),
  );

  // Whether the late works have a line above them that counts them, and whether their rows are seen.
  // The line stays when few are left, so that nothing moves under the finger before the day does. For
  // the same reason rows that are seen without a line stay when one more brings it.
  protected readonly lateView = linkedSignal<
    { day: Day; left: number; rows: number },
    { hasLine: boolean; isOpen: boolean }
  >({
    source: () => ({ day: this.day(), left: this.lateLeft(), rows: this.late().length }),
    computation: ({ day, left, rows }, before) => {
      const hadLine = before?.source.day === day && before.value.hasLine;
      const hasLine = left > MOST_LATE_ROWS || hadLine;
      const wasOpen =
        before !== undefined &&
        weekAround(before.source.day).from === weekAround(day).from &&
        before.value.isOpen;
      return { hasLine, isOpen: hasLine ? wasOpen : rows > 0 };
    },
  });

  // Null when the next year has no works.
  protected readonly nextYear = computed(() => {
    const garden = this.garden();
    const next = Number(this.year()) + 1;
    if (garden === null || next > LAST_YEAR) {
      return null;
    }
    const year = String(next).padStart(4, '0');
    const works = worksListed(garden, this.pageTicks.all(), firstDayOf(year), lastDayOf(year));
    return works.length > 0 ? year : null;
  });

  // The weeks begin anew, so the reader sees them from the first one.
  protected chooseDay(day: Day): void {
    this.place.chooseDay(day);
    showBeginning();
  }

  protected chooseToday(): void {
    this.place.chooseToday();
    showBeginning();
  }

  // The button leads somewhere else then or is gone, so the strip gets its focus and says the new day.
  protected chooseYear(year: string): void {
    this.chooseDay(firstDayOf(year));
    afterNextRender(() => this.dayBar().focusStrip(), { injector: this.injector });
  }

  protected toggleLate(): void {
    this.lateView.update(({ hasLine, isOpen }) => ({ hasLine, isOpen: !isOpen }));
  }

  protected readAgain(): void {
    this.data.read();
  }

  // Works are late only in the week of today.
  private lateWithout(ticks: Tick[]): Work[] {
    const garden = this.garden();
    const { from } = weekAround(this.day());
    return garden === null || from !== this.thisMonday() ? [] : lateWorks(garden, ticks, from);
  }
}

// A day of the forecast as it is seen, and as a screen reader says it.
function headWords(day: Day, today: Day): { seen: string; heard: string } {
  const whole = `${weekdayOf(day)}, ${dayWords(day)}`;
  if (day === today) {
    return { seen: 'Днес', heard: `Днес, ${whole}` };
  }
  const weekday = SHORT_WEEKDAY.format(new Date(`${day}T00:00:00Z`));
  return { seen: `${weekday}${NBSP}${Number(day.slice(8))}`, heard: whole };
}

const lateWords = (count: number): string =>
  `${count}${NBSP}${count === 1 ? 'работа' : 'работи'} без отметка`;

const withCapital = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1);

function showBeginning(): void {
  if (window.scrollY > 0) {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
}

// From the week of the day to the last one of its year.
function weeksToTheEnd(day: Day): Omit<WeekOfYear, 'works'>[] {
  const year = day.slice(0, 4);
  const [first, last] = [firstDayOf(year), lastDayOf(year)];
  const start = weekAround(day);
  // Counted, since a day after the year 9999 does not compare as text.
  const more = Math.ceil(Math.max(0, daysBetween(start.to, last)) / WEEK);
  const later = Array.from({ length: more }, (_, index) =>
    weekAround(addDays(start.to, 1 + index * WEEK)),
  );
  return [start, ...later].map((whole) => ({
    whole,
    from: whole.from < first ? first : whole.from,
    to: whole.to > last ? last : whole.to,
  }));
}
