import { Component, computed, input, output } from '@angular/core';
import { addDays, daysBetween, type Day } from '../../../shared/day.ts';
import type { Bed, Garden } from '../../../shared/garden.ts';
import { standingOn, stageOn } from '../../../shared/season.ts';
import { dayWords, monthOf, MONTHS, SHORT_MONTHS } from './words';

const WEEK = 7;
// The day of a week that stands for all of it, from 0.
const MIDDLE_OF_WEEK = 3;

// Between two columns, in days.
const GAP = 0.25;

// One unit of the drawing is a day in width and a hundredth of all beds in height.
interface Span {
  x: number;
  width: number;
}

interface Column extends Span {
  standing: number;
  picked: number;
}

@Component({
  selector: 'app-year-strip',
  templateUrl: './year-strip.html',
  styleUrl: './year-strip.css',
  host: { '[style.--days]': 'days()' },
})
export class YearStrip {
  readonly garden = input.required<Garden>();
  readonly day = input.required<Day>();
  readonly today = input.required<Day>();
  readonly dayChange = output<Day>();

  protected readonly gap = GAP;

  private readonly year = computed(() => this.day().slice(0, 4));
  private readonly firstDay = computed<Day>(() => `${this.year()}-01-01`);
  private readonly lastDay = computed<Day>(() => `${this.year()}-12-31`);

  protected readonly days = computed(() => this.indexOf(this.lastDay()) + 1);
  protected readonly index = computed(() => this.indexOf(this.day()));
  protected readonly words = computed(() => dayWords(this.day()));
  protected readonly todayIndex = computed(() =>
    this.today().startsWith(this.year()) ? this.indexOf(this.today()) : null,
  );

  protected readonly months = computed(() =>
    MONTHS.map((name, month) => {
      const start = this.indexOf(`${this.year()}-${String(month + 1).padStart(2, '0')}-01`);
      return { name, short: SHORT_MONTHS[month], start };
    }).map((month, index, all) => ({
      ...month,
      width: (all[index + 1]?.start ?? this.days()) - month.start,
    })),
  );
  protected readonly chosenMonth = computed(() => monthOf(this.day()));

  protected readonly frost = computed<Span[]>(() => {
    const { frost } = this.garden();
    if (frost === null) {
      return [];
    }
    const back = this.indexOf(`${this.year()}-${frost.from}`);
    return [
      { x: 0, width: this.indexOf(`${this.year()}-${frost.until}`) + 1 },
      { x: back, width: this.days() - back },
    ];
  });

  protected readonly columns = computed<Column[]>(() => {
    const garden = this.garden();
    const all = sumOfAreas(garden.beds);
    const share = (beds: Bed[]): number => (all === 0 ? 0 : (100 * sumOfAreas(beds)) / all);
    return Array.from({ length: Math.ceil(this.days() / WEEK) }, (_, week) => {
      const x = week * WEEK;
      const width = Math.min(WEEK, this.days() - x);
      const day = addDays(this.firstDay(), x + Math.min(MIDDLE_OF_WEEK, width - 1));
      const used = garden.beds
        .map((bed) => ({ bed, plantings: standingOn(garden, bed.id, day) }))
        .filter(({ plantings }) => plantings.length > 0);
      const picked = used.filter(({ plantings }) =>
        plantings.some((planting) => stageOn(planting, day) === 'harvest'),
      );
      return {
        x,
        width,
        standing: share(used.map(({ bed }) => bed)),
        picked: share(picked.map(({ bed }) => bed)),
      };
    });
  });

  protected choose(event: Event): void {
    const { valueAsNumber } = event.target as HTMLInputElement;
    this.dayChange.emit(addDays(this.firstDay(), valueAsNumber));
  }

  private indexOf(day: Day): number {
    return daysBetween(this.firstDay(), day);
  }
}

function sumOfAreas(beds: Bed[]): number {
  return beds.reduce(
    (sum, { kind, width, length }) => sum + width * length * (kind === 'round' ? Math.PI / 4 : 1),
    0,
  );
}
