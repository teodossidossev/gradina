import {
  afterNextRender,
  Component,
  computed,
  inject,
  Injector,
  signal,
  viewChild,
} from '@angular/core';
import { addDays, daysBetween, type Day } from '../../../shared/day.ts';
import { lateWorks, weekAround, worksListed, type Week, type Work } from '../../../shared/works.ts';
import { DayBar, firstDayOf, lastDayOf, PageDay, WEEK } from '../garden/day-bar';
import { GardenData } from '../garden/garden-data';
import { monthOf, MONTHS, nearDaysWords, nothingToDoWords } from '../garden/words';
import { SiteNav } from '../site-nav';
import { PageTicks, WorkList } from '../works/work-list';

const LAST_YEAR = 9999;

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
  protected readonly day = this.place.day;
  protected readonly year = computed(() => this.day().slice(0, 4));
  protected readonly openNotes = signal<ReadonlySet<string>>(new Set());
  private readonly dayBar = viewChild.required(DayBar);
  protected readonly topHeight = signal(0);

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
      const name = MONTHS[monthOf(from)] ?? '';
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

  protected readonly late = computed(() => {
    const garden = this.garden();
    const { from } = weekAround(this.day());
    return garden === null || from !== this.thisMonday()
      ? []
      : lateWorks(garden, this.pageTicks.settled(), from);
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

  protected readAgain(): void {
    this.data.read();
  }
}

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
