import { Component, computed, inject, signal } from '@angular/core';
import { cropsOfYear, harvestOf, yearsCounted, type CropOfYear } from '../../../shared/crops.ts';
import type { Garden } from '../../../shared/garden.ts';
import { PageDay, sameDayIn, yearsOf } from '../garden/day-bar';
import { GardenData } from '../garden/garden-data';
import { amountWords, NBSP, seasonWords, weekWords, wishWords } from '../garden/words';
import { SiteNav } from '../site-nav';

const ALPHABET = new Intl.Collator('bg');

// Every crop with its roots of one year, what they give and how much of it is wanted.
@Component({
  selector: 'app-crops-page',
  imports: [SiteNav],
  providers: [PageDay],
  templateUrl: './crops-page.html',
  styleUrl: './crops-page.css',
})
export class CropsPage {
  private readonly data = inject(GardenData);
  protected readonly place = inject(PageDay);

  protected readonly garden = this.data.garden;
  protected readonly state = this.data.state;
  protected readonly year = computed(() => this.place.day().slice(0, 4));
  protected readonly years = computed(() => {
    const garden = this.garden();
    return garden === null
      ? []
      : [...new Set([...yearsOf(garden, this.year()), ...yearsCounted(garden)])].sort();
  });
  protected readonly rows = computed(() => {
    const garden = this.garden();
    return garden === null ? [] : rowsOf(garden, this.year());
  });
  // The ids of the crops whose plantings are shown.
  protected readonly open = signal<ReadonlySet<string>>(new Set());

  protected toggle(id: string): void {
    this.open.update((open) =>
      open.has(id) ? new Set([...open].filter((one) => one !== id)) : new Set([...open, id]),
    );
  }

  protected chooseYear(event: Event): void {
    const year = (event.target as HTMLSelectElement).value;
    this.place.chooseDay(sameDayIn(year, this.place.day()));
  }

  protected readAgain(): void {
    this.data.read();
  }
}

function rowsOf(garden: Garden, year: string) {
  const varietyName = new Map(garden.varieties.map(({ id, name }) => [id, name]));
  const bedName = new Map(garden.beds.map(({ id, name }) => [id, name]));
  return cropsOfYear(garden, year)
    .sort((one, other) => ALPHABET.compare(one.crop.name, other.crop.name))
    .map((one) => ({
      id: one.crop.id,
      name: one.crop.name,
      ...linesOf(one, year),
      plantings: one.plantings.map((planting) => ({
        id: planting.id,
        variety: varietyName.get(planting.variety),
        bed: bedName.get(planting.bed),
        amount: amountWords(planting.count, harvestOf([planting])),
        season: seasonWords(planting, year),
      })),
    }));
}

// Null for a line that the row does not have.
function linesOf({ wishKg, plantings, roots, harvest, pickingDays }: CropOfYear, year: string) {
  return {
    amount: plantings.length === 0 ? `нищо за${NBSP}${year}` : amountWords(roots, harvest),
    wish: wishKg === null ? null : wishWords(wishKg, harvest),
    week:
      harvest !== null && harvest.isWhole && pickingDays > 0
        ? weekWords(harvest.kg, pickingDays, wishKg)
        : null,
  };
}
