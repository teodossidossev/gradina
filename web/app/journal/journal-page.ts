import { Component, computed, inject, ViewEncapsulation } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import type { Garden, JournalEntry } from '../../../shared/garden.ts';
import { journalYears, newestFirst } from '../../../shared/journal.ts';
import { GardenData } from '../garden/garden-data';
import { dayWords, NBSP, sortsOf, sortWords, TODAY, wishFieldWords } from '../garden/words';
import { lowered, partsOf } from '../notes/markdown';
import { SiteNav } from '../site-nav';

const YEAR = /^[0-9]{4}$/;

// The tiniest weight is still not nothing.
const LEAST_SHOWN_KG = 0.01;

// What was seen, done or picked in the garden in one year, the newest day first.
@Component({
  selector: 'app-journal-page',
  imports: [SiteNav],
  templateUrl: './journal-page.html',
  styleUrls: ['../notes/markdown.css', './journal-page.css'],
  // What comes through `[innerHTML]` has none of the attributes that Angular's own scopes need.
  encapsulation: ViewEncapsulation.None,
})
export class JournalPage {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly data = inject(GardenData);
  private readonly askToday = inject(TODAY);

  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });
  // Where the reader stood on the map. The day there may be of another year than this page.
  protected readonly position = computed(() => ({
    day: this.query().get('day'),
    bed: this.query().get('bed'),
  }));

  protected readonly garden = this.data.garden;
  protected readonly state = this.data.state;
  protected readonly year = computed(() => {
    const year = this.query().get('year');
    return year !== null && YEAR.test(year) ? year : this.askToday().slice(0, 4);
  });
  protected readonly years = computed(() => {
    const garden = this.garden();
    return garden === null
      ? []
      : [...new Set([...journalYears(garden.journal), this.year()])].sort();
  });
  protected readonly entries = computed(() => {
    const garden = this.garden();
    return garden === null ? [] : entriesOf(garden, this.year());
  });

  protected chooseYear(event: Event): void {
    const year = (event.target as HTMLSelectElement).value;
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { year },
      queryParamsHandling: 'merge',
    });
  }

  protected readAgain(): void {
    this.data.read();
  }
}

function entriesOf(garden: Garden, year: string) {
  const aboutOf = aboutIn(garden);
  return newestFirst(garden.journal.filter(({ day }) => day.startsWith(year))).map((entry) => ({
    id: entry.id,
    day: entry.day,
    title: dayWords(entry.day),
    about: aboutOf(entry),
    text: entry.text,
    treatment: treatmentOf(entry, year),
  }));
}

// What there is of the plant, the bed and the kilograms of an entry, by the names of this garden.
function aboutIn(garden: Garden): (entry: JournalEntry) => string {
  const sorts = sortsOf(garden);
  const cropName = new Map(garden.crops.map(({ id, name }) => [id, name]));
  const bedName = new Map(garden.beds.map(({ id, name }) => [id, name]));
  return ({ crop, variety, bed, kg }) => {
    // No id is empty, so what the entry does not name has no name here.
    const sort = sorts.get(variety ?? '');
    const plant = sort === undefined ? cropName.get(crop ?? '') : sortWords(sort);
    const weight =
      kg === null ? undefined : `${wishFieldWords(Math.max(LEAST_SHOWN_KG, kg))}${NBSP}кг`;
    return [plant, bedName.get(bed ?? ''), weight].filter((part) => part !== undefined).join(' · ');
  };
}

// The parts with their titles as an `h4` below „Лечение“, which is an `h3`, and with their other
// headings below that.
function treatmentOf({ treatment }: JournalEntry, year: string) {
  return treatment.trim() === ''
    ? []
    : partsOf(treatment, `/journal?year=${year}`).map(({ id, title, html }) => ({
        id,
        title,
        html: lowered(html, title === null ? 4 : 5),
      }));
}
