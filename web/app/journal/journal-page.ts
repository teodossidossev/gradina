import { NgTemplateOutlet } from '@angular/common';
import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  Directive,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  signal,
  viewChild,
  viewChildren,
  ViewEncapsulation,
  type WritableSignal,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { isDay } from '../../../shared/day.ts';
import type { Garden, JournalEntry } from '../../../shared/garden.ts';
import { journalYears, MOST_PHOTOS, newestFirst } from '../../../shared/journal.ts';
import { GardenData, remove, set } from '../garden/garden-data';
import {
  dayWords,
  NBSP,
  sortsOf,
  sortWords,
  TODAY,
  wishFieldWords,
  wishOfText,
} from '../garden/words';
import { lowered, partsOf } from '../notes/markdown';
import { SiteNav } from '../site-nav';
import {
  areSamePhotos,
  JournalData,
  type EntryFields,
  type OnOver,
  type Photo,
} from './journal-data';
import { SHRINK_PHOTO } from './shrink-photo';

const YEAR = /^[0-9]{4}$/;

// The tiniest weight is still not nothing.
const LEAST_SHOWN_KG = 0.01;

// As the schema of an entry has it. That one is not imported, because the whole library of the schema
// would come to the page with it.
const LONGEST_TEXT = 2000;

// What is written in the fields of a form.
interface Fields {
  text: string;
  // Empty while it is not a whole day. Null until something is written: then it is today, also after a
  // midnight.
  day: string | null;
  // The id of the bed, empty for none. Null until something is written: then it is that of the address.
  bed: string | null;
  // The value of an option of `plants`, empty for none.
  plant: string;
  kg: string;
  treatment: string;
}

interface FormPhoto {
  // What is saved of it.
  saved: Photo;
  // The address of its picture.
  src: string;
}

// A new entry, or the correction of one.
interface EntryForm {
  // The beginning of the ids of its fields.
  key: string;
  // The entry as it was when its correction began, or null for a new one.
  corrected: JournalEntry | null;
  fields: WritableSignal<Fields>;
  photos: WritableSignal<readonly FormPhoto[]>;
  // Whether chosen files are still on their way to `photos`.
  isOpening: WritableSignal<boolean>;
  // Whether one of those that were chosen last is no picture for this browser.
  isUnopened: WritableSignal<boolean>;
  // Why it is not saved, below the kilograms and beside the button.
  isKgWrong: WritableSignal<boolean>;
  isRefused: WritableSignal<boolean>;
}

// Not a binding of `value`: an unfinished day has no value, and to write that back would take away what
// is written of it already.
@Directive({ selector: '[appShown]' })
export class Shown {
  readonly appShown = input.required<string>();

  constructor() {
    const field: HTMLInputElement | HTMLTextAreaElement = inject(ElementRef).nativeElement;
    effect(() => {
      if (field.value !== this.appShown()) {
        field.value = this.appShown();
      }
    });
  }
}

// What was seen, done or picked in the garden in one year, the newest day first. An owner writes here
// too.
@Component({
  selector: 'app-journal-page',
  imports: [NgTemplateOutlet, RouterLink, Shown, SiteNav],
  providers: [JournalData],
  templateUrl: './journal-page.html',
  styleUrls: ['../notes/markdown.css', './journal-page.css'],
  // What comes through `[innerHTML]` has none of the attributes that Angular's own scopes need.
  encapsulation: ViewEncapsulation.None,
})
export class JournalPage {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly injector = inject(Injector);
  private readonly left = inject(DestroyRef);
  private readonly data = inject(GardenData);
  private readonly changes = inject(JournalData);
  private readonly askToday = inject(TODAY);
  private readonly shrink = inject(SHRINK_PHOTO);

  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });
  // Where the reader stood on the map. The day there may be of another year than this page.
  protected readonly position = computed(() => ({
    day: this.query().get('day'),
    bed: this.query().get('bed'),
  }));

  protected readonly garden = this.data.garden;
  protected readonly state = computed(() => (this.changes.isLate() ? 'failed' : this.data.state()));
  protected readonly isOwner = this.data.isOwner;
  protected readonly isBusy = this.changes.isBusy;
  // With the entry that was removed last, for its „Върни“.
  private readonly journal = computed(() => {
    const journal = this.garden()?.journal ?? [];
    const removed = this.isOwner() ? this.changes.last()?.removed : null;
    if (!removed || journal.some(({ id }) => id === removed.entry.id)) {
      return journal;
    }
    // After the last of the older ones, because one that is added meanwhile is newer.
    const place = journal.map(({ id }) => removed.older.has(id)).lastIndexOf(true) + 1;
    return [...journal.slice(0, place), removed.entry, ...journal.slice(place)];
  });
  protected readonly year = computed(() => {
    const year = this.query().get('year');
    return year !== null && YEAR.test(year) ? year : this.askToday().slice(0, 4);
  });
  protected readonly years = computed(() =>
    this.garden() === null
      ? []
      : [...new Set([...journalYears(this.journal()), this.year()])].sort(),
  );
  protected readonly entries = computed(() => {
    const garden = this.garden();
    return garden === null ? [] : this.rowsOf(garden);
  });

  protected readonly newEntry = signal(emptyForm());
  // The open corrections by the id of their entry.
  private readonly corrections = signal<ReadonlyMap<string, EntryForm>>(new Map());
  // The entry whose removal was not kept, or null.
  protected readonly unremoved = signal<string | null>(null);

  protected readonly beds = computed(() => this.garden()?.beds ?? []);
  protected readonly plants = computed(() => {
    const { crops, varieties } = this.garden() ?? { crops: [], varieties: [] };
    return crops.flatMap((crop) => [
      { value: plantValue(crop.id, null), words: crop.name, crop: crop.id, variety: null },
      ...varieties
        .filter((variety) => variety.crop === crop.id)
        .map((variety) => ({
          value: plantValue(crop.id, variety.id),
          words: sortWords({ crop, variety }),
          crop: crop.id,
          variety: variety.id,
        })),
    ]);
  });
  protected readonly longest = LONGEST_TEXT;

  private readonly rows = viewChildren<ElementRef<HTMLElement>>('row');
  private readonly newForm = viewChild<ElementRef<HTMLElement>>('newForm');

  constructor() {
    // A correction goes with its entry.
    this.data.readings.pipe(takeUntilDestroyed()).subscribe(() => {
      const ids = new Set(this.garden()?.journal.map(({ id }) => id));
      this.corrections.update((forms) => new Map([...forms].filter(([id]) => ids.has(id))));
    });
  }

  protected chooseYear(event: Event): void {
    void this.goTo((event.target as HTMLSelectElement).value);
  }

  protected readAgain(): void {
    this.data.read();
  }

  protected write(form: EntryForm, name: keyof Fields, event: Event): void {
    const { value } = event.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
    this.keepDayAndBed(form);
    form.fields.update((fields) => ({ ...fields, [name]: value }));
    if (name === 'kg') {
      form.isKgWrong.set(false);
    }
  }

  // Whatever is written or chosen is of the day and the bed that stand beside it now.
  private keepDayAndBed(form: EntryForm): void {
    const beside = { day: this.dayOf(form), bed: this.bedOf(form) };
    form.fields.update((fields) => ({ ...fields, ...beside }));
  }

  protected canChoose(form: EntryForm): boolean {
    return !form.isOpening() && form.photos().length < MOST_PHOTOS;
  }

  protected async choose(
    form: EntryForm,
    input: HTMLInputElement,
    button: HTMLButtonElement,
    photosAndButtons: HTMLElement,
  ): Promise<void> {
    const files = [...(input.files ?? [])].slice(0, MOST_PHOTOS - form.photos().length);
    // Otherwise the browser would not tell when the same file is chosen again.
    input.value = '';
    if (files.length === 0) {
      return;
    }
    form.isUnopened.set(false);
    form.isOpening.set(true);
    // One after the other, because a phone has no memory for several large pictures at once.
    for (const file of files) {
      try {
        const { jpeg, src } = await this.shrink(file);
        this.keepDayAndBed(form);
        form.photos.update((photos) => [...photos, { saved: jpeg, src }]);
      } catch {
        form.isUnopened.set(true);
      }
    }
    form.isOpening.set(false);
    // With all the photos in their place the button cannot have the keyboard.
    this.focusNext(button, () =>
      button.disabled ? removalIn(photosAndButtons, MOST_PHOTOS) : button,
    );
  }

  protected takeAway(
    form: EntryForm,
    index: number,
    event: Event,
    photosAndButtons: HTMLElement,
  ): void {
    form.photos.update((photos) => photos.filter((_, place) => place !== index));
    this.focusNext(
      event.currentTarget as HTMLElement,
      () => removalIn(photosAndButtons, index) ?? photosAndButtons.querySelector('button'),
    );
  }

  protected dayOf(form: EntryForm): string {
    return form.fields().day ?? this.askToday();
  }

  // A bed or a plant that the garden does not have is none, here and when it is sent.
  protected bedOf(form: EntryForm): string {
    const wanted = form.fields().bed ?? this.position().bed;
    return this.beds().find(({ id }) => id === wanted)?.id ?? '';
  }

  protected plantOf(form: EntryForm) {
    return this.plants().find(({ value }) => value === form.fields().plant);
  }

  protected canSave(form: EntryForm): boolean {
    const isWhole = hasWords(form) && isDay(this.dayOf(form));
    return isWhole && !this.isBusy() && !form.isOpening();
  }

  // Whoever has chosen a photo may think that it is enough.
  protected lacksWords(form: EntryForm): boolean {
    return form.photos().length > 0 && !hasWords(form);
  }

  protected save(form: EntryForm, event: Event): void {
    event.preventDefault();
    if (!this.canSave(form)) {
      return;
    }
    const element = event.currentTarget as HTMLElement;
    const kg = kgOf(form);
    if (kg === undefined) {
      form.isKgWrong.set(true);
      element.querySelector<HTMLElement>('[inputmode="decimal"]')?.focus();
      return;
    }
    const { text, treatment } = form.fields();
    const { crop = null, variety = null } = this.plantOf(form) ?? {};
    const entry = { day: this.dayOf(form), text, bed: this.bedOf(form) || null, crop, variety, kg };

    const { corrected } = form;
    const changed = corrected === null ? entry : changedFrom(corrected, { ...entry, treatment });
    const photos = form.photos().map(({ saved }) => saved);
    // With a new photo only `JournalData` can tell, once the server has given its name.
    if (
      corrected !== null &&
      Object.keys(changed).length === 0 &&
      areSamePhotos(photos, corrected.photos ?? [])
    ) {
      this.close(corrected.id);
      return;
    }
    form.isRefused.set(false);
    const onOver = this.overAt(element.querySelector<HTMLElement>('[type="submit"]')!, (isKept) => {
      if (!isKept) {
        form.isRefused.set(true);
      } else if (corrected === null) {
        this.newEntry.set(emptyForm());
      } else {
        remove(this.corrections, corrected.id);
      }
    });
    if (corrected === null) {
      this.changes.add(entry, photos, onOver);
    } else {
      this.changes.correct(corrected, changed, photos, onOver);
    }
  }

  protected correct(entry: JournalEntry): void {
    this.unremoved.set(null);
    set(this.corrections, entry.id, correctionOf(entry));
    this.focusNext(document.activeElement, () => this.rowOf(entry.id)?.querySelector('textarea'));
  }

  protected close(id: string): void {
    remove(this.corrections, id);
    this.focusNext(document.activeElement, () => this.rowOf(id)?.querySelector('button'));
  }

  protected removeEntry(entry: JournalEntry, event: Event): void {
    this.unremoved.set(null);
    const onOver = this.overAt(event.target as HTMLElement, (isKept) =>
      this.unremoved.set(isKept ? null : entry.id),
    );
    this.changes.remove(entry, onOver);
  }

  protected undo(event: Event): void {
    this.changes.undo(this.overAt(event.target as HTMLElement));
  }

  // What follows a write that begins with this button. The button cannot have the keyboard until the
  // write is over, so its place keeps it.
  private overAt(button: HTMLElement, tell?: (isKept: boolean) => void): OnOver {
    const place = button.closest<HTMLElement>('.entry, .new');
    place?.focus();
    return (id) => {
      tell?.(id !== null);
      if (id === null) {
        this.focusNext(place, () => button);
      } else {
        void this.show(id, place);
      }
    };
  }

  // Goes to the year of the entry as the garden has it now. An entry that was new and is taken back is
  // not there.
  private async show(id: string, from: HTMLElement | null): Promise<void> {
    const year = this.garden()
      ?.journal.find((one) => one.id === id)
      ?.day.slice(0, 4);
    if (year !== undefined && year !== this.query().get('year')) {
      // Back would lead to the same entries when the page shows this year already.
      await this.goTo(year, year === this.year());
    }
    this.focusNext(from, () => this.rowOf(id) ?? this.newForm()?.nativeElement);
  }

  // Once the page shows what has come. Whoever has gone elsewhere meanwhile is left there.
  private focusNext(from: Element | null, find: () => HTMLElement | null | undefined): void {
    const { activeElement } = document;
    const isElsewhere = activeElement !== from && activeElement !== document.body;
    if (isElsewhere || this.left.destroyed) {
      return;
    }
    afterNextRender({ read: () => find()?.focus() }, { injector: this.injector });
  }

  private rowOf(id: string): HTMLElement | undefined {
    const index = this.entries().findIndex((one) => one.id === id);
    return this.rows()[index]?.nativeElement;
  }

  private goTo(year: string, replaceUrl = false): Promise<boolean> {
    return this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { year },
      queryParamsHandling: 'merge',
      replaceUrl,
    });
  }

  private rowsOf(garden: Garden) {
    const year = this.year();
    const last = this.changes.last();
    const aboutOf = aboutIn(garden);
    return newestFirst(this.journal().filter(({ day }) => day.startsWith(year))).map((entry) => ({
      id: entry.id,
      entry,
      day: entry.day,
      title: dayWords(entry.day),
      about: aboutOf(entry),
      text: entry.text,
      photos: (entry.photos ?? []).map(photoAddress),
      treatment: treatmentOf(entry, year),
      isRemoved: !garden.journal.includes(entry),
      correction: this.isOwner() ? this.corrections().get(entry.id) : undefined,
      // Null where there is nothing to take back.
      undo: last?.id === entry.id ? last : null,
    }));
  }
}

const plantValue = (crop: string | null, variety: string | null): string =>
  variety !== null ? `variety/${variety}` : crop !== null ? `crop/${crop}` : '';

const hasWords = ({ fields }: EntryForm): boolean => fields().text.trim() !== '';

export const photoAddress = (name: string): string => `/api/photos/${name}`;

// The „Махни“ of the photo in this place, or of the last one. Undefined when there is no photo.
function removalIn(within: HTMLElement, index: number): HTMLElement | undefined {
  const removals = [...within.querySelectorAll<HTMLElement>('.photos button')];
  return removals[index] ?? removals.at(-1);
}

const formOf = (key: string, corrected: JournalEntry | null, fields: Fields): EntryForm => ({
  key,
  corrected,
  fields: signal(fields),
  photos: signal(
    (corrected?.photos ?? []).map((name) => ({ saved: name, src: photoAddress(name) })),
  ),
  isOpening: signal(false),
  isUnopened: signal(false),
  isKgWrong: signal(false),
  isRefused: signal(false),
});

const emptyForm = (): EntryForm =>
  formOf('field-new', null, { text: '', day: null, bed: null, plant: '', kg: '', treatment: '' });

const correctionOf = (entry: JournalEntry): EntryForm =>
  formOf(`field-of-${entry.id}`, entry, {
    text: entry.text,
    day: entry.day,
    bed: entry.bed ?? '',
    plant: plantValue(entry.crop, entry.variety),
    kg: kgWords(entry.kg),
    treatment: entry.treatment,
  });

const kgWords = (kg: number | null): string =>
  kg === null ? '' : wishFieldWords(Math.max(LEAST_SHOWN_KG, kg));

// Undefined when the text is no weight. A field that is as before has the weight of before, which may
// have more decimals than it shows.
function kgOf({ corrected, fields }: EntryForm): number | null | undefined {
  const { kg } = fields();
  return corrected !== null && kg === kgWords(corrected.kg) ? corrected.kg : wishOfText(kg);
}

const changedFrom = (before: JournalEntry, now: EntryFields): Partial<EntryFields> =>
  Object.fromEntries(
    Object.entries(now).filter(([name, value]) => value !== before[name as keyof EntryFields]),
  );

// What there is of the plant, the bed and the kilograms of an entry, by the names of this garden.
function aboutIn(garden: Garden): (entry: JournalEntry) => string {
  const sorts = sortsOf(garden);
  const cropName = new Map(garden.crops.map(({ id, name }) => [id, name]));
  const bedName = new Map(garden.beds.map(({ id, name }) => [id, name]));
  return ({ crop, variety, bed, kg }) => {
    // No id is empty, so what the entry does not name has no name here.
    const sort = sorts.get(variety ?? '');
    const plant = sort === undefined ? cropName.get(crop ?? '') : sortWords(sort);
    const weight = kg === null ? undefined : `${kgWords(kg)}${NBSP}кг`;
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
