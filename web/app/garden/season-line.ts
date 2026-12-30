import { Component, computed, input } from '@angular/core';
import { addDays, daysBetween, type Day } from '../../../shared/day.ts';
import type { Planting } from '../../../shared/garden.ts';
import { stageOn, type Stage } from '../../../shared/season.ts';

// So many days of the year from its first one, which is day 0.
interface Period {
  stage: Stage;
  start: number;
  days: number;
}

// The year of the day as a line, with what the planting does on it.
@Component({
  selector: 'app-season-line',
  template: `
    @for (period of periods(); track period.start) {
      <span
        class="period"
        [class]="period.stage"
        [style.--start]="period.start"
        [style.--length]="period.days"
      ></span>
    }
    <span class="day" [style.--day]="index()"></span>
  `,
  styles: `
    :host {
      position: relative;
      display: block;
      height: var(--season-mark);
    }

    /* The whole year. */
    :host::before {
      position: absolute;
      top: calc(50% - var(--line-thin));
      width: 100%;
      height: var(--line-medium);
      background: var(--line);
      content: '';
    }

    .period {
      position: absolute;
      top: calc((100% - var(--season-height)) / 2);
      left: calc(100% * var(--start) / var(--days));
      width: calc(100% * var(--length) / var(--days));
      height: var(--season-height);
      opacity: var(--season-share);
    }

    .seedling {
      background: var(--seedling);
    }

    .growing {
      background: var(--growing);
    }

    .harvest {
      background: var(--picking);
    }

    .day {
      position: absolute;
      left: calc(100% * (var(--day) + 0.5) / var(--days));
      width: var(--line-medium);
      height: 100%;
      margin-left: calc(var(--line-medium) / -2);
      background: var(--ink);
    }
  `,
  host: { 'aria-hidden': 'true', '[style.--days]': 'days()' },
})
export class SeasonLine {
  readonly planting = input.required<Planting>();
  readonly day = input.required<Day>();

  private readonly firstDay = computed<Day>(() => `${this.day().slice(0, 4)}-01-01`);
  protected readonly days = computed(
    () => daysBetween(this.firstDay(), `${this.day().slice(0, 4)}-12-31`) + 1,
  );
  protected readonly index = computed(() => daysBetween(this.firstDay(), this.day()));

  // Every day is asked for its stage, so that the rule of the stages is not written here again.
  protected readonly periods = computed(() => {
    const periods: Period[] = [];
    for (let index = 0; index < this.days(); index++) {
      const stage = stageOn(this.planting(), addDays(this.firstDay(), index));
      const last = periods.at(-1);
      if (last?.stage === stage) {
        last.days++;
      } else {
        periods.push({ stage, start: index, days: 1 });
      }
    }
    return periods.filter(({ stage }) => stage !== 'before' && stage !== 'over');
  });
}
