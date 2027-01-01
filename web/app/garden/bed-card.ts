import { Component, computed, ElementRef, inject, input, output, viewChild } from '@angular/core';
import type { Day } from '../../../shared/day.ts';
import type { Bed, Garden } from '../../../shared/garden.ts';
import { plantingsOfYear, standingOn } from '../../../shared/season.ts';
import { BedCloseUp } from './bed-close-up';
import { SeasonLine } from './season-line';
import {
  countWords,
  layoutWords,
  MONTHS,
  seasonWords,
  sizeWords,
  sortsOf,
  sortWords,
  weightWords,
} from './words';

// What grows in one bed through the year of the day, and where each plant stands.
@Component({
  selector: 'app-bed-card',
  imports: [BedCloseUp, SeasonLine],
  templateUrl: './bed-card.html',
  styleUrl: './bed-card.css',
})
export class BedCard {
  readonly garden = input.required<Garden>();
  readonly bed = input.required<Bed>();
  readonly day = input.required<Day>();
  // The reader wants to see the whole garden again.
  readonly closed = output<void>();

  private readonly card = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly heading = viewChild.required<ElementRef<HTMLElement>>('heading');

  protected readonly letters = MONTHS.map((month) => month.slice(0, 1));
  protected readonly size = computed(() => sizeWords(this.bed()));

  private readonly year = computed(() => this.day().slice(0, 4));
  // Everything that stays the same while the day moves through its year.
  protected readonly plantings = computed(() => {
    const sorts = sortsOf(this.garden());
    const [bed, year] = [this.bed(), this.year()];
    return plantingsOfYear(this.garden(), bed.id, year).flatMap((planting, index) => {
      const sort = sorts.get(planting.variety);
      if (sort === undefined) {
        return [];
      }
      const { count, yieldKg } = planting;
      const weight = yieldKg === null ? '' : `, около ${weightWords(yieldKg)}`;
      return [
        {
          number: index + 1,
          planting,
          crop: sort.crop,
          name: sortWords(sort),
          amount: countWords(count) + weight,
          season: seasonWords(planting, year),
          layout: layoutWords(bed, planting),
        },
      ];
    });
  });

  protected readonly standing = computed(() => {
    const now = new Set(standingOn(this.garden(), this.bed().id, this.day()));
    return this.plantings().filter(({ planting }) => now.has(planting));
  });

  // Scrolls the page to the card and moves the focus into it.
  bringIntoView(behavior: ScrollBehavior): void {
    this.heading().nativeElement.focus({ preventScroll: true });
    this.card.nativeElement.scrollIntoView({ behavior, block: 'start' });
  }
}
