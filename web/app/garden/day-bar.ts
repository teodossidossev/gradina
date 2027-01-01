import {
  Component,
  computed,
  DestroyRef,
  DOCUMENT,
  ElementRef,
  inject,
  Injectable,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { addDays, daysBetween, isDay, type Day } from '../../../shared/day.ts';
import type { Garden } from '../../../shared/garden.ts';
import { worksBetween } from '../../../shared/works.ts';
import { GardenData } from './garden-data';
import { watchSize } from './garden-map';
import { dayWords, TODAY, weekdayOf } from './words';
import { YearStrip } from './year-strip';

export const WEEK = 7;
const WRITE_AFTER_MS = 300;

// The latest day that a garden can name.
const END_OF_TIME: Day = '9999-12-31';

// Marks the navigations of this page itself, which it must not read back: a slow one would bring
// back a day that the reader has left already.
const OWN = Symbol('own navigation');

interface Address {
  day: Day | null;
  bed: string | null;
}

// The day and the bed of a page and of its address, which nobody else writes. A page provides one of
// its own.
@Injectable()
export class PageDay {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly garden = inject(GardenData).garden;
  private readonly askToday = inject(TODAY);

  readonly today = signal(this.askToday());
  // Whoever sets it here keeps the day out of the address until `writeDay`.
  readonly chosenDay = signal<Day | null>(null);
  // Stays as it is when the garden changes, so that no change moves the page to another day.
  private readonly openingDay = linkedSignal<Garden | null, Day | null>({
    source: this.garden,
    computation: (garden, before) =>
      before?.value ?? (garden === null ? null : openingDayOf(garden, untracked(this.today))),
  });
  readonly day = computed<Day>(() => this.chosenDay() ?? this.openingDay() ?? this.today());
  // The one that the links take along. Without a garden only the address may have named a day.
  readonly shownDay = computed(() => (this.garden() === null ? this.chosenDay() : this.day()));
  private readonly chosenBed = signal<string | null>(null);
  readonly bed = this.chosenBed.asReadonly();

  // The reader has chosen a day, or has come to another address.
  readonly taken = new Subject<void>();

  // What the address says, or will say when the navigation that is on its way has ended.
  private written: Address = { day: null, bed: null };
  private writing: Promise<unknown> = Promise.resolve();
  private writeTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((params) => {
      if (this.router.currentNavigation()?.extras.info !== OWN) {
        this.follow({ day: params.get('day'), bed: params.get('bed') });
      }
    });
    inject(DestroyRef).onDestroy(() => this.dropWriting());
  }

  chooseDay(day: Day): void {
    this.taken.next();
    this.dropWriting();
    this.chosenDay.set(day);
    this.writeTimer = setTimeout(() => this.writeDay(), WRITE_AFTER_MS);
  }

  chooseToday(): void {
    this.today.set(this.askToday());
    this.chooseDay(this.today());
  }

  chooseBed(bed: string | null): void {
    if (this.writeTimer !== undefined) {
      // The entry that stays behind keeps the day on which it was left.
      this.writeDay();
    }
    this.chosenBed.set(bed);
    this.write({ day: this.written.day, bed }, false);
  }

  // Gives up a bed that the garden does not have, without a new entry.
  forgetBed(): void {
    this.chosenBed.set(null);
    this.write({ ...this.written, bed: null }, true);
  }

  writeDay(): void {
    this.dropWriting();
    this.write({ day: this.chosenDay(), bed: this.bed() }, true);
  }

  // Leaves a day that waits for its writing out of the address.
  dropWriting(): void {
    clearTimeout(this.writeTimer);
    this.writeTimer = undefined;
  }

  // Takes over an address that was opened, or that Back and Forward have brought.
  private follow({ day, bed }: Address): void {
    this.taken.next();
    this.dropWriting();
    const existing = day !== null && isDay(day) ? day : null;
    this.written = { day: existing, bed };
    this.chosenDay.set(existing);
    this.chosenBed.set(bed);
    if (day !== existing) {
      this.write(this.written, true);
    }
  }

  // One after the other, since a navigation cancels the one before it that has not ended.
  private write(address: Address, replaceUrl: boolean): void {
    this.written = address;
    this.writing = this.writing.then(() =>
      this.router.navigate([], {
        relativeTo: this.route,
        queryParams: address,
        replaceUrl,
        info: OWN,
      }),
    );
  }
}

// The top of a page: the garden and its year, the day, the steps and the strip of the year. What the
// page puts inside comes after the steps.
@Component({
  selector: 'app-day-bar',
  imports: [YearStrip],
  templateUrl: './day-bar.html',
  styleUrl: './day-bar.css',
})
export class DayBar {
  readonly garden = input.required<Garden | null>();
  readonly day = input.required<Day>();
  readonly today = input.required<Day>();
  readonly dayChange = output<Day>();
  readonly todayAsked = output<void>();
  // How high it is inside its padding.
  readonly heightChange = output<number>();

  protected readonly week = WEEK;
  protected readonly year = computed(() => this.day().slice(0, 4));
  protected readonly years = computed(() => {
    const garden = this.garden();
    return garden === null ? [] : yearsOf(garden, this.year());
  });
  protected readonly dayWords = computed(() => dayWords(this.day()));
  protected readonly weekday = computed(() => weekdayOf(this.day()));

  private readonly top = viewChild.required<ElementRef<Element>>('top');
  private readonly strip = viewChild(YearStrip);

  constructor() {
    // It is the document that scrolls, and the top may break into two rows at any width.
    const { style } = inject(DOCUMENT).documentElement;
    watchSize(this.top, (_, height) => {
      this.heightChange.emit(height);
      // With its padding and its border, which the height that is told leaves out.
      const whole = this.top().nativeElement.getBoundingClientRect().height;
      style.setProperty('--top-reserve', `${whole}px`);
    });
    inject(DestroyRef).onDestroy(() => style.removeProperty('--top-reserve'));
  }

  // The strip says its day to a screen reader when it gets the focus.
  focusStrip(): void {
    this.strip()?.focus();
  }

  protected step(days: number): void {
    this.dayChange.emit(movedInYear(this.day(), days));
  }

  protected chooseYear(event: Event): void {
    this.dayChange.emit(sameDayIn((event.target as HTMLSelectElement).value, this.day()));
  }
}

export function sameDayIn(year: string, day: Day): Day {
  const same = `${year}${day.slice(4)}`;
  // Only the 29th of February is missing in other years.
  return isDay(same) ? same : `${year}-02-28`;
}

export const firstDayOf = (year: string): Day => `${year}-01-01`;
export const lastDayOf = (year: string): Day => `${year}-12-31`;

// The day so many days later, or earlier, but no further than the ends of its year. The movement is
// cut and not its result, since a day after the year 9999 does not compare as text.
export function movedInYear(day: Day, days: number): Day {
  const year = day.slice(0, 4);
  const back = daysBetween(day, firstDayOf(year));
  const ahead = daysBetween(day, lastDayOf(year));
  return addDays(day, Math.max(back, Math.min(days, ahead)));
}

// Today when the garden still has something to do this year, or nothing any more, else the first day
// of its next work.
function openingDayOf(garden: Garden, today: Day): Day {
  const next = worksBetween(garden, today, END_OF_TIME).find(({ day }) => day >= today);
  return next === undefined || next.day.slice(0, 4) === today.slice(0, 4) ? today : next.day;
}

// The years of the plantings and the one on the page, which the reader could not leave otherwise.
export function yearsOf({ plantings }: Garden, shown: string): string[] {
  const starts = plantings.map(({ seedlings, from }) => seedlings?.sow ?? from);
  // An open end adds no year, but its beginning counts.
  const ends = plantings.map(({ from, to }) => to ?? from);
  const years = new Set([shown]);
  if (plantings.length > 0) {
    const [first, last] = [Math.min(...starts.map(yearOf)), Math.max(...ends.map(yearOf))];
    for (let year = first; year <= last; year++) {
      years.add(String(year).padStart(4, '0'));
    }
  }
  return [...years].sort();
}

const yearOf = (day: Day): number => Number(day.slice(0, 4));
