import { Component, computed, input, output } from '@angular/core';
import { addDays, type Day } from '../../../shared/day.ts';
import type { Garden, Planting } from '../../../shared/garden.ts';
import { pickedBetween, stageOn, standingOn } from '../../../shared/season.ts';
import { weekAround, worksBetween, type Tick, type Work } from '../../../shared/works.ts';
import { WorkList, type TickChange, type WorkBed } from '../works/work-list';
import { firstDayOf, lastDayOf } from './day-bar';
import {
  countWords,
  daysFromTo,
  dayInYear,
  dayWords,
  EVENT_WORDS,
  MONTHS,
  sortsOf,
  sortWords,
} from './words';

// The work of the week, the seedlings at home and what is picked on the day.
@Component({
  selector: 'app-week-cards',
  imports: [WorkList],
  templateUrl: './week-cards.html',
  styleUrl: './week-cards.css',
})
export class WeekCards {
  readonly garden = input.required<Garden>();
  readonly day = input.required<Day>();
  readonly today = input.required<Day>();
  // Those of the week of the day.
  readonly works = input.required<Work[]>();
  readonly ticks = input.required<Tick[]>();
  readonly refused = input.required<ReadonlySet<string>>();
  readonly tickChange = output<TickChange>();
  // The id of a bed that the reader wants to see.
  readonly bedChosen = output<string>();
  readonly workBedChosen = output<WorkBed>();

  protected readonly year = computed(() => this.day().slice(0, 4));
  private readonly lastDay = computed(() => lastDayOf(this.year()));
  private readonly sorts = computed(() => sortsOf(this.garden()));
  private readonly bedNames = computed(
    () => new Map(this.garden().beds.map(({ id, name }) => [id, name])),
  );

  protected readonly week = computed(() => weekAround(this.day()));
  protected readonly isThisWeek = computed(
    () => this.week().from === weekAround(this.today()).from,
  );
  protected readonly weekWords = computed(() => {
    const { from, to } = this.week();
    return daysFromTo(from, to, this.year(), MONTHS);
  });

  // The first work that begins after the week in the same year, in words.
  protected readonly next = computed(() => {
    const { to } = this.week();
    if (to >= this.lastDay()) {
      return null;
    }
    const work = worksBetween(this.garden(), addDays(to, 1), this.lastDay()).find(
      ({ day }) => day > to,
    );
    if (work === undefined) {
      return null;
    }
    const { day, event, chore } = work;
    const words =
      event === null
        ? chore.title
        : `${EVENT_WORDS[event.kind].toLowerCase()} ${this.nameOf(event.planting)}`;
    return `Следващото е на ${dayWords(day)}: ${words}.`;
  });

  protected readonly seedlings = computed(() =>
    this.garden()
      .plantings.filter((planting) => stageOn(planting, this.day()) === 'seedling')
      .sort((one, other) => (one.from < other.from ? -1 : one.from > other.from ? 1 : 0))
      .map((planting, index, all) => ({
        id: planting.id,
        until: `до ${dayInYear(planting.from, this.year())}`,
        dayIsAbove: all[index - 1]?.from === planting.from,
        name: this.nameOf(planting),
        amount: countWords(planting.seedlings?.count ?? planting.count),
        bed: planting.bed,
        bedWords: `за ${this.bedNames().get(planting.bed) ?? ''}`,
      })),
  );

  // Every crop that is picked, with the first bed in which it is.
  protected readonly picked = computed(() => {
    const { beds, crops } = this.garden();
    const bedOf = new Map<string, string>();
    for (const { id } of beds) {
      for (const planting of standingOn(this.garden(), id, this.day())) {
        const crop = this.sorts().get(planting.variety)?.crop.id;
        if (crop !== undefined && !bedOf.has(crop) && stageOn(planting, this.day()) === 'harvest') {
          bedOf.set(crop, id);
        }
      }
    }
    // In the order of the crops, so that none changes its place while the day moves.
    return crops.flatMap(({ id, name, colour }) => {
      const bed = bedOf.get(id);
      return bed === undefined ? [] : [{ id, name, colour, bed }];
    });
  });

  protected readonly nothingPicked = computed(() => {
    const before = pickedBetween(this.garden(), firstDayOf(this.year()), this.day()).length > 0;
    const after = pickedBetween(this.garden(), this.day(), this.lastDay()).length > 0;
    return before === after ? 'Сега нищо.' : after ? 'Още нищо.' : 'Вече нищо.';
  });

  private nameOf({ variety }: Planting): string {
    const sort = this.sorts().get(variety);
    return sort === undefined ? '' : sortWords(sort);
  }
}
