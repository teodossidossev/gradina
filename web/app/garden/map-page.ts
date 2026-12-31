import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  InjectionToken,
  Injector,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { Day } from '../../../shared/day.ts';
import { bedsOn, fullestDay } from '../../../shared/season.ts';
import { weekAround, worksListed } from '../../../shared/works.ts';
import { SiteNav } from '../site-nav';
import { PageTicks, type WorkBed } from '../works/work-list';
import { BedCard } from './bed-card';
import { DayBar, firstDayOf, lastDayOf, movedInYear, PageDay, WEEK } from './day-bar';
import { GardenData } from './garden-data';
import { GardenMap } from './garden-map';
import { WeekCards } from './week-cards';
import { bedsWords, fullestDayWords } from './words';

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

const PLAY = { days: 1, everyMs: 45 };
const CALM_PLAY = { days: WEEK, everyMs: 600 };

@Component({
  selector: 'app-map-page',
  imports: [BedCard, DayBar, GardenMap, SiteNav, WeekCards],
  providers: [PageDay, PageTicks],
  templateUrl: './map-page.html',
  styleUrl: './map-page.css',
  host: { '[style.--top-height]': 'topHeight() + "px"' },
})
export class MapPage {
  private readonly data = inject(GardenData);
  private readonly prefersLessMotion = inject(REDUCED_MOTION);
  private readonly isNarrow = inject(NARROW);
  private readonly injector = inject(Injector);
  protected readonly place = inject(PageDay);
  protected readonly pageTicks = inject(PageTicks);

  protected readonly garden = this.data.garden;
  protected readonly state = this.data.state;
  protected readonly day = this.place.day;
  private readonly year = computed(() => this.day().slice(0, 4));

  protected readonly chosenBed = computed(() =>
    this.garden()?.beds.find(({ id }) => id === this.place.bed()),
  );
  private readonly bedCard = viewChild(BedCard);
  private readonly dayBar = viewChild.required(DayBar);
  protected readonly topHeight = signal(0);

  // Those of the week of the day.
  protected readonly works = computed(() => {
    const garden = this.garden();
    const { from, to } = weekAround(this.day());
    return garden === null ? [] : worksListed(garden, this.pageTicks.settled(), from, to);
  });

  private playTimer?: ReturnType<typeof setInterval>;
  protected readonly playing = signal(false);

  private readonly bedCounts = computed(() => {
    const garden = this.garden();
    const { standing, picked } =
      garden === null ? { standing: [], picked: [] } : bedsOn(garden, this.day());
    return { standing: standing.length, picked: picked.length, total: garden?.beds.length ?? 0 };
  });
  protected readonly bedsWords = computed(() => {
    const { standing, picked, total } = this.bedCounts();
    return bedsWords(standing, picked, total);
  });
  // Offered while fewer than half of the beds have a plant, but never while the year plays.
  protected readonly fullestDay = computed(() => {
    const garden = this.garden();
    const { standing, total } = this.bedCounts();
    if (garden === null || this.playing() || 2 * standing >= total) {
      return null;
    }
    const day = fullestDay(garden, this.day());
    return day === null ? null : { day, words: fullestDayWords(day, this.year()) };
  });

  constructor() {
    this.place.taken.pipe(takeUntilDestroyed()).subscribe(() => this.endPlay());
    effect(() => {
      const garden = this.garden();
      const bed = this.place.bed();
      // While a garden is still loading, or could not be read, nothing says that the bed is gone.
      const isKnown = garden !== null || this.state() === 'absent';
      if (isKnown && bed !== null && !garden?.beds.some(({ id }) => id === bed)) {
        this.place.forgetBed();
      }
    });
    inject(DestroyRef).onDestroy(() => this.endPlay());
  }

  // The button is gone on most of the days to which it leads, so the strip gets its focus and says the
  // new day.
  protected chooseFullestDay(day: Day): void {
    this.place.chooseDay(day);
    afterNextRender(() => this.dayBar().focusStrip(), { injector: this.injector });
  }

  protected chooseBedOfWork({ day, bed }: WorkBed): void {
    this.place.chooseDay(day);
    if (bed !== null) {
      this.chooseBedInCard(bed);
    } else if (this.place.bed() !== null) {
      this.place.chooseBed(null);
    }
  }

  // The map shows its choice at once, but a card may stand far below the one of the bed.
  protected chooseBedInCard(bed: string): void {
    if (bed !== this.place.bed()) {
      this.place.chooseBed(bed);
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
    this.place.dropWriting();
    const { days, everyMs } = this.prefersLessMotion() ? CALM_PLAY : PLAY;
    const lastDay = lastDayOf(this.year());
    if (this.day() === lastDay) {
      this.place.chosenDay.set(firstDayOf(this.year()));
    }
    this.playing.set(true);
    this.playTimer = setInterval(() => {
      this.place.chosenDay.set(movedInYear(this.day(), days));
      if (this.day() === lastDay) {
        this.stopPlaying();
      }
    }, everyMs);
  }

  protected readAgain(): void {
    this.data.read();
  }

  private stopPlaying(): void {
    this.endPlay();
    this.place.writeDay();
  }

  private endPlay(): void {
    clearInterval(this.playTimer);
    this.playing.set(false);
  }
}
