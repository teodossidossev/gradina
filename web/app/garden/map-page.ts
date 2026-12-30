import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  DOCUMENT,
  effect,
  ElementRef,
  inject,
  InjectionToken,
  Injector,
  linkedSignal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { addDays, daysBetween, isDay, type Day } from '../../../shared/day.ts';
import type { Garden } from '../../../shared/garden.ts';
import { eventsBetween } from '../../../shared/season.ts';
import { SiteNav } from '../site-nav';
import { BedCard } from './bed-card';
import { GardenData } from './garden-data';
import { GardenMap, watchSize } from './garden-map';
import { WeekCards } from './week-cards';
import { dayWords, TODAY, weekdayOf } from './words';
import { YearStrip } from './year-strip';

// Whether the reader prefers less motion.
export const REDUCED_MOTION = new InjectionToken<() => boolean>('REDUCED_MOTION', {
  providedIn: 'root',
  factory: () => () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
});

// Whether the column of the cards stands under the map, as `map-page.css` puts it.
export const NARROW = new InjectionToken<() => boolean>('NARROW', {
  providedIn: 'root',
  factory: () => () => window.matchMedia('(max-width: 959.98px)').matches,
});

const WEEK = 7;
const WRITE_AFTER_MS = 300;
const PLAY = { days: 1, everyMs: 45 };
const CALM_PLAY = { days: WEEK, everyMs: 600 };

// The latest day that a garden can name.
const END_OF_TIME: Day = '9999-12-31';

// Marks the navigations of this page itself, which it must not read back: a slow one would bring
// back a day that the reader has left already.
const OWN = Symbol('own navigation');

interface Address {
  day: Day | null;
  bed: string | null;
}

@Component({
  selector: 'app-map-page',
  imports: [BedCard, GardenMap, SiteNav, WeekCards, YearStrip],
  templateUrl: './map-page.html',
  styleUrl: './map-page.css',
  host: { '[style.--top-height]': 'topHeight() + "px"' },
})
export class MapPage {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly data = inject(GardenData);
  private readonly askToday = inject(TODAY);
  private readonly prefersLessMotion = inject(REDUCED_MOTION);
  private readonly isNarrow = inject(NARROW);
  private readonly injector = inject(Injector);

  protected readonly garden = this.data.garden;
  protected readonly state = this.data.state;

  protected readonly today = signal(this.askToday());
  private readonly chosenDay = signal<Day | null>(null);
  // Stays as it is when the garden changes, so that no change moves the page to another day.
  private readonly openingDay = linkedSignal<Garden | null, Day | null>({
    source: this.garden,
    computation: (garden, before) =>
      before?.value ?? (garden === null ? null : openingDayOf(garden, untracked(this.today))),
  });
  protected readonly day = computed<Day>(
    () => this.chosenDay() ?? this.openingDay() ?? this.today(),
  );
  // The one that the links take along. Without a garden only the address may have named a day.
  protected readonly shownDay = computed(() =>
    this.garden() === null ? this.chosenDay() : this.day(),
  );
  protected readonly bed = signal<string | null>(null);
  protected readonly chosenBed = computed(() =>
    this.garden()?.beds.find(({ id }) => id === this.bed()),
  );
  private readonly bedCard = viewChild(BedCard);

  protected readonly year = computed(() => this.day().slice(0, 4));
  protected readonly years = computed(() => {
    const garden = this.garden();
    return garden === null ? [] : yearsOf(garden, this.year());
  });
  protected readonly dayWords = computed(() => dayWords(this.day()));
  protected readonly weekday = computed(() => weekdayOf(this.day()));

  private readonly top = viewChild.required<ElementRef<Element>>('top');
  protected readonly topHeight = signal(0);

  // What the address says, or will say when the navigation that is on its way has ended.
  private written: Address = { day: null, bed: null };
  private writing: Promise<unknown> = Promise.resolve();
  private writeTimer?: ReturnType<typeof setTimeout>;
  private playTimer?: ReturnType<typeof setInterval>;
  protected readonly playing = signal(false);

  constructor() {
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((params) => {
      if (this.router.currentNavigation()?.extras.info !== OWN) {
        this.follow({ day: params.get('day'), bed: params.get('bed') });
      }
    });
    effect(() => {
      const garden = this.garden();
      const bed = this.bed();
      // While a garden is still loading, or could not be read, nothing says that the bed is gone.
      const isKnown = garden !== null || this.state() === 'absent';
      if (isKnown && bed !== null && !garden?.beds.some(({ id }) => id === bed)) {
        this.bed.set(null);
        this.write({ ...this.written, bed: null }, true);
      }
    });
    // It is the document that scrolls, and the top may break into two rows at any width.
    const { style } = inject(DOCUMENT).documentElement;
    watchSize(this.top, (_, height) => {
      this.topHeight.set(height);
      // With its padding and its border, which the height that is told leaves out.
      const whole = this.top().nativeElement.getBoundingClientRect().height;
      style.setProperty('--top-reserve', `${whole}px`);
    });
    inject(DestroyRef).onDestroy(() => {
      this.stopTimers();
      style.removeProperty('--top-reserve');
    });
  }

  protected chooseDay(day: Day): void {
    this.stopTimers();
    this.chosenDay.set(day);
    this.writeTimer = setTimeout(() => this.writeDay(), WRITE_AFTER_MS);
  }

  protected chooseToday(): void {
    this.today.set(this.askToday());
    this.chooseDay(this.today());
  }

  protected chooseYear(event: Event): void {
    const day = `${(event.target as HTMLSelectElement).value}${this.day().slice(4)}`;
    // Only the 29th of February is missing in other years.
    this.chooseDay(isDay(day) ? day : `${day.slice(0, 4)}-02-28`);
  }

  protected step(weeks: number): void {
    this.chooseDay(this.moved(weeks * WEEK));
  }

  protected chooseBed(bed: string | null): void {
    if (this.writeTimer !== undefined) {
      // The entry that stays behind keeps the day on which it was left.
      this.writeDay();
    }
    this.bed.set(bed);
    this.write({ day: this.written.day, bed }, false);
  }

  // The map shows its choice at once, but a card may stand far below the one of the bed.
  protected chooseBedInCard(bed: string): void {
    if (bed !== this.bed()) {
      this.chooseBed(bed);
    }
    if (this.isNarrow()) {
      afterNextRender(
        () => this.bedCard()?.bringIntoView(this.prefersLessMotion() ? 'instant' : 'smooth'),
        { injector: this.injector },
      );
    }
  }

  protected togglePlay(): void {
    if (this.playing()) {
      this.stopPlaying();
      return;
    }
    this.stopTimers();
    const { days, everyMs } = this.prefersLessMotion() ? CALM_PLAY : PLAY;
    if (this.day() === this.lastDay()) {
      this.chosenDay.set(`${this.year()}-01-01`);
    }
    this.playing.set(true);
    this.playTimer = setInterval(() => {
      this.chosenDay.set(this.moved(days));
      if (this.day() === this.lastDay()) {
        this.stopPlaying();
      }
    }, everyMs);
  }

  protected readAgain(): void {
    this.data.read();
  }

  private stopPlaying(): void {
    this.stopTimers();
    this.writeDay();
  }

  private stopTimers(): void {
    clearTimeout(this.writeTimer);
    clearInterval(this.playTimer);
    this.writeTimer = undefined;
    this.playing.set(false);
  }

  private lastDay(): Day {
    return `${this.year()}-12-31`;
  }

  // The day so many days later, or earlier, but no further than the ends of the year. The movement is
  // cut and not its result, since a day after the year 9999 does not compare as text.
  private moved(days: number): Day {
    const day = this.day();
    const back = daysBetween(day, `${this.year()}-01-01`);
    const ahead = daysBetween(day, this.lastDay());
    return addDays(day, Math.max(back, Math.min(days, ahead)));
  }

  // Takes over an address that was opened, or that Back and Forward have brought.
  private follow({ day, bed }: Address): void {
    this.stopTimers();
    const existing = day !== null && isDay(day) ? day : null;
    this.written = { day: existing, bed };
    this.chosenDay.set(existing);
    this.bed.set(bed);
    if (day !== existing) {
      this.write(this.written, true);
    }
  }

  private writeDay(): void {
    clearTimeout(this.writeTimer);
    this.writeTimer = undefined;
    this.write({ day: this.chosenDay(), bed: this.bed() }, true);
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

// Today when the garden still has something to tell this year, else the day of its next event.
function openingDayOf(garden: Garden, today: Day): Day {
  const next = eventsBetween(garden, today, END_OF_TIME)[0]?.day ?? today;
  return next.slice(0, 4) === today.slice(0, 4) ? today : next;
}

// The years of the plantings and the one on the page, which the reader could not leave otherwise.
function yearsOf({ plantings }: Garden, shown: string): string[] {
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
