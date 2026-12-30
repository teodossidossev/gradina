import { Component, computed, input, output } from '@angular/core';
import { addDays, daysBetween, type Day } from '../../../shared/day.ts';
import type { Garden, Planting } from '../../../shared/garden.ts';
import {
  countOf,
  eventsBetween,
  pickedBetween,
  stageOn,
  standingOn,
  type EventKind,
} from '../../../shared/season.ts';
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

const LAST_OF_WEEK = 6;

// The first and the last day that can be written.
const ENDS: readonly [Day, Day] = ['0000-01-01', '9999-12-31'];

// What is counted when it happens. Picking and clearing are about the whole planting.
const COUNTED: readonly EventKind[] = ['sow_seedlings', 'sow', 'plant'];

// The work of the week, the seedlings at home and what is picked on the day.
@Component({
  selector: 'app-week-cards',
  templateUrl: './week-cards.html',
  styleUrl: './week-cards.css',
})
export class WeekCards {
  readonly garden = input.required<Garden>();
  readonly day = input.required<Day>();
  // The id of a bed that the reader wants to see.
  readonly bedChosen = output<string>();

  private readonly year = computed(() => this.day().slice(0, 4));
  private readonly lastDay = computed<Day>(() => `${this.year()}-12-31`);
  private readonly sorts = computed(() => sortsOf(this.garden()));
  private readonly bedNames = computed(
    () => new Map(this.garden().beds.map(({ id, name }) => [id, name])),
  );

  private readonly week = computed(() => weekAround(this.day()));
  protected readonly weekWords = computed(() => {
    const { from, to } = this.week();
    return daysFromTo(from, to, this.year(), MONTHS);
  });

  protected readonly events = computed(() => {
    const { from, to } = this.week();
    return eventsBetween(this.garden(), from, to).map((event, index, all) => {
      const { kind, planting, day } = event;
      const bed = this.bedNames().get(planting.bed) ?? '';
      const amount = COUNTED.includes(kind) ? `, ${countWords(countOf(event))}` : '';
      return {
        id: `${kind} ${planting.id}`,
        when: dayInYear(day, this.year()),
        dayIsAbove: all[index - 1]?.day === day,
        what: EVENT_WORDS[kind],
        about: this.nameOf(planting) + amount,
        bed: planting.bed,
        bedWords: kind === 'sow_seedlings' ? `за ${bed}` : bed,
      };
    });
  });

  // The first event after the week in the same year, in words.
  protected readonly next = computed(() => {
    const { to } = this.week();
    if (to >= this.lastDay()) {
      return null;
    }
    const [event] = eventsBetween(this.garden(), addDays(to, 1), this.lastDay());
    return event === undefined
      ? null
      : `Следващото е на ${dayWords(event.day)}: ${EVENT_WORDS[event.kind].toLowerCase()} ${this.nameOf(event.planting)}.`;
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
    const before = pickedBetween(this.garden(), `${this.year()}-01-01`, this.day()).length > 0;
    const after = pickedBetween(this.garden(), this.day(), this.lastDay()).length > 0;
    return before === after ? 'Сега нищо.' : after ? 'Още нищо.' : 'Вече нищо.';
  });

  private nameOf({ variety }: Planting): string {
    const sort = this.sorts().get(variety);
    return sort === undefined ? '' : sortWords(sort);
  }
}

// From Monday to Sunday, but not beyond the days that can be written.
function weekAround(day: Day): { from: Day; to: Day } {
  const sinceMonday = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
  const [first, last] = ENDS;
  return {
    from: addDays(day, -Math.min(sinceMonday, daysBetween(first, day))),
    to: addDays(day, Math.min(LAST_OF_WEEK - sinceMonday, daysBetween(day, last))),
  };
}
