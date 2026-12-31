import {
  afterRenderEffect,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  signal,
  viewChildren,
} from '@angular/core';
import { cropsOfYear, harvestOf, yearsCounted, type CropOfYear } from '../../../shared/crops.ts';
import type { Garden, Planting } from '../../../shared/garden.ts';
import { PageDay, sameDayIn, yearsOf } from '../garden/day-bar';
import { GardenChanges } from '../garden/garden-changes';
import { GardenData, remove, set } from '../garden/garden-data';
import {
  amountWords,
  NBSP,
  pickedWords,
  seasonWords,
  weekWords,
  wishComparisonWords,
  wishFieldWords,
  wishOfText,
  wishWords,
} from '../garden/words';
import { SiteNav } from '../site-nav';

const ALPHABET = new Intl.Collator('bg');

const NO_WISH = 'Напиши килограми, например 2,5, или остави полето празно.';

// What the reader has written in the field of a wish and what is not saved yet. A field without it shows
// the number of its row, also while it has the focus.
interface Draft {
  text: string;
  // Whether it was to be saved and is no wish.
  isWrong: boolean;
}

// Every crop with its roots of one year, what they give, what was picked and how much of it is wanted.
@Component({
  selector: 'app-crops-page',
  imports: [SiteNav],
  providers: [PageDay],
  templateUrl: './crops-page.html',
  styleUrl: './crops-page.css',
})
export class CropsPage {
  private readonly data = inject(GardenData);
  private readonly changes = inject(GardenChanges);
  protected readonly place = inject(PageDay);

  // By the id of the crop.
  private readonly drafts = signal<ReadonlyMap<string, Draft>>(new Map());
  private readonly fields = viewChildren<ElementRef<HTMLInputElement>>('field');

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
    const isOwner = this.data.isOwner();
    // Who is no owner any more may still have a write without an answer.
    const wishOf = ({ crop, wishKg }: CropOfYear): number | null =>
      isOwner ? this.changes.wishOf(crop.id) : wishKg;
    return garden === null
      ? []
      : rowsOf(garden, this.year(), wishOf).map((row) => ({
          ...row,
          field: isOwner ? this.fieldOf(row.id) : null,
          plantings: row.plantings.map((one) => ({
            ...one,
            edit: isOwner ? this.editOf(one.planting) : null,
          })),
        }));
  });
  // The ids of the crops whose plantings are shown.
  protected readonly open = signal<ReadonlySet<string>>(new Set());

  constructor() {
    // Before the fields go: some browsers leave a field that is taken away, and others do not.
    effect(() => {
      if (!this.data.isOwner()) {
        this.drafts.set(new Map());
      }
    });
    // Not a binding: „2.5“ in the place of „2,5“ is no other wish, so the binding would see no change
    // and leave the text as it was written.
    afterRenderEffect(() => {
      const rows = this.rows();
      this.fields().forEach(({ nativeElement }, index) => {
        const text = rows[index]?.field?.text ?? '';
        // The same text once more would move the cursor.
        if (nativeElement.value !== text) {
          nativeElement.value = text;
        }
      });
    });
    // The way back in the browser leaves a field too, without telling it.
    inject(DestroyRef).onDestroy(() => [...this.drafts().keys()].forEach((id) => this.save(id)));
  }

  protected write(id: string, event: Event): void {
    const { value: text } = event.target as HTMLInputElement;
    set(this.drafts, id, { text, isWrong: false });
  }

  protected save(id: string): void {
    const draft = this.drafts().get(id);
    if (draft === undefined) {
      return;
    }
    const kg = wishOfText(draft.text);
    if (kg === undefined) {
      set(this.drafts, id, { ...draft, isWrong: true });
      return;
    }
    // As the field shows them: the assistant may have written more decimals.
    if (wishFieldWords(kg) !== wishFieldWords(this.changes.wishOf(id))) {
      this.changes.setWish(id, kg);
    }
    remove(this.drafts, id);
  }

  protected undo(id: string, event: Event): void {
    // The button goes away, and the keyboard has to stay in its row.
    (event.target as HTMLElement).closest<HTMLElement>('.wish')?.focus();
    // A text that is no wish would hide the number that comes back.
    remove(this.drafts, id);
    this.changes.undo();
  }

  // One root less, and the whole planting away at the last one.
  protected takeRoot(planting: string, crop: string, event: Event): void {
    const roots = this.changes.rootsOf(planting);
    if (roots === null) {
      return;
    }
    if (roots > 1) {
      this.changes.setRoots(planting, roots - 1);
      return;
    }
    // The buttons go away, and „Върни“ comes to the wish.
    const row = (event.target as HTMLElement).closest('.crop');
    row?.querySelector<HTMLElement>('.wish')?.focus();
    this.changes.removePlanting(planting, crop);
  }

  protected addRoot(planting: string): void {
    const roots = this.changes.rootsOf(planting);
    if (roots !== null) {
      this.changes.setRoots(planting, roots + 1);
    }
  }

  protected undoRoots(event: Event): void {
    // As with a wish, the button goes away.
    (event.target as HTMLElement).closest<HTMLElement>('.roots')?.focus();
    this.changes.undo();
  }

  private editOf(planting: Planting) {
    const { id } = planting;
    const count = this.changes.rootsOf(id);
    const shown = count ?? this.changes.rootsBeforeRemoval(id) ?? planting.count;
    const amount = amountWords(shown, harvestOf([planting]));
    return {
      amount,
      // Null while the garden here still has a planting that is taken away.
      roots:
        count === null
          ? null
          : {
              count,
              // The number stands alone between the buttons.
              rest: amount.slice(`${count}${NBSP}`.length),
              canUndo: this.changes.undoablePlanting() === id,
            },
      words: this.changes.wordsOfPlanting(id),
    };
  }

  private fieldOf(id: string) {
    const draft = this.drafts().get(id);
    const isWrong = draft?.isWrong ?? false;
    return {
      text: draft?.text ?? wishFieldWords(this.changes.wishOf(id)),
      isWrong,
      words: isWrong ? NO_WISH : this.changes.wordsOf(id),
      canUndo: this.changes.undoable() === id,
    };
  }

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

function rowsOf(garden: Garden, year: string, wishOf: (one: CropOfYear) => number | null) {
  const varietyName = new Map(garden.varieties.map(({ id, name }) => [id, name]));
  const bedName = new Map(garden.beds.map(({ id, name }) => [id, name]));
  return cropsOfYear(garden, year)
    .sort((one, other) => ALPHABET.compare(one.crop.name, other.crop.name))
    .map((one) => ({
      id: one.crop.id,
      name: one.crop.name,
      ...linesOf({ ...one, wishKg: wishOf(one) }, year),
      plantings: one.plantings.map((planting) => ({
        id: planting.id,
        planting,
        name: `${varietyName.get(planting.variety)}, ${bedName.get(planting.bed)}`,
        amount: amountWords(planting.count, harvestOf([planting])),
        season: seasonWords(planting, year),
      })),
    }));
}

// Null for a line that the row does not have.
function linesOf(
  { wishKg, plantings, roots, harvest, pickingDays, pickedKg }: CropOfYear,
  year: string,
) {
  return {
    amount: plantings.length === 0 ? `нищо за${NBSP}${year}` : amountWords(roots, harvest),
    picked: pickedKg === 0 ? null : pickedWords(pickedKg, harvest),
    wish: wishKg === null ? null : wishWords(wishKg, harvest),
    comparison: wishComparisonWords(wishKg, harvest),
    week:
      harvest !== null && harvest.isWhole && pickingDays > 0
        ? weekWords(harvest.kg, pickingDays, wishKg)
        : null,
  };
}
