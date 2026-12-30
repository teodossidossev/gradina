import {
  afterRenderEffect,
  Component,
  computed,
  DestroyRef,
  DOCUMENT,
  effect,
  ElementRef,
  inject,
  Renderer2,
  signal,
  untracked,
  viewChild,
  ViewEncapsulation,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import {
  ActivatedRoute,
  NavigationEnd,
  NavigationSkipped,
  Router,
  RouterLink,
} from '@angular/router';
import type { GardenNote } from '../../../shared/garden.ts';
import { GardenData } from '../garden/garden-data';
import { SiteNav } from '../site-nav';
import { partsOf } from './markdown';

const LEAST_LISTED_PARTS = 3;

@Component({
  selector: 'app-notes-page',
  imports: [RouterLink, SiteNav],
  templateUrl: './notes-page.html',
  styleUrl: './notes-page.css',
  // What comes through `[innerHTML]` has none of the attributes that Angular's own scopes need.
  encapsulation: ViewEncapsulation.None,
})
export class NotesPage {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly data = inject(GardenData);
  private readonly renderer = inject(Renderer2);

  protected readonly garden = this.data.garden;
  protected readonly state = this.data.state;

  private readonly params = toSignal(this.route.paramMap, { requireSync: true });
  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });
  protected readonly id = computed(() => this.params().get('id'));
  // Where the reader stood on the map.
  protected readonly position = computed(() => ({
    day: this.query().get('day'),
    bed: this.query().get('bed'),
  }));

  private readonly newestFirst = computed(() => newestFirst(this.garden()?.notes ?? []));
  protected readonly years = computed(() => {
    const notes = this.newestFirst();
    return [...new Set(notes.map(({ year }) => year))].map((year) => ({
      year,
      notes: notes.filter((note) => note.year === year),
    }));
  });
  protected readonly open = computed(() => {
    const [notes, id] = [this.newestFirst(), this.id()];
    return id === null ? notes[0] : notes.find((note) => note.id === id);
  });

  // The address without its fragment.
  private readonly address = signal(addressOf(this.router.url));
  // Apart from the note, which is a new object after each change of the garden, so that the page does
  // its work again only for another text.
  private readonly openId = computed(() => this.open()?.id);
  private readonly source = computed(() => this.open()?.text ?? '');
  protected readonly parts = computed(() => partsOf(this.source(), this.address()));
  // The key of a link stays when a part comes before it, unlike the id, so the link keeps the focus.
  protected readonly listedParts = computed(() => {
    const titled = this.parts().filter(({ title }) => title !== null);
    const listed = titled.length < LEAST_LISTED_PARTS ? [] : titled;
    return listed.map(({ id, title }, index) => {
      const before = listed.slice(0, index).filter((part) => part.title === title).length;
      return { id, title, key: `${before} ${title}` };
    });
  });

  private readonly text = viewChild<ElementRef<HTMLElement>>('text');
  // The part that the reader asked for and that the page has not moved to yet.
  private readonly wanted = signal<string | null>(null);

  constructor() {
    this.router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
      // The router skips the address that is open already, but its link still leads to the part.
      if (event instanceof NavigationEnd || event instanceof NavigationSkipped) {
        this.address.set(addressOf(this.router.url));
        this.wanted.set(this.route.snapshot.fragment);
      }
    });
    // Runs before the template puts the new parts in the place of the old ones.
    let shown: string | undefined;
    let putBack: (() => void) | undefined;
    effect(() => {
      this.parts();
      const id = this.openId();
      const text = untracked(this.text)?.nativeElement;
      putBack = id === shown && text !== undefined ? placeIn(text) : undefined;
      shown = id;
    });
    afterRenderEffect(() => {
      this.parts();
      const [wanted, text] = [this.wanted(), this.text()?.nativeElement];
      putBack?.();
      putBack = undefined;
      if (wanted !== null && text !== undefined) {
        this.wanted.set(null);
        [...text.querySelectorAll('[id]')].find(({ id }) => id === wanted)?.scrollIntoView();
      }
    });
    // The text is there only while a note is open.
    effect((onCleanup) => {
      const text = this.text()?.nativeElement;
      if (text !== undefined) {
        onCleanup(this.renderer.listen(text, 'click', (event: MouseEvent) => this.follow(event)));
      }
    });
    // Nothing covers the beginning of this page while it scrolls.
    const { style } = inject(DOCUMENT).documentElement;
    style.setProperty('--top-reserve', '0px');
    inject(DestroyRef).onDestroy(() => style.removeProperty('--top-reserve'));
  }

  protected readAgain(): void {
    this.data.read();
  }

  // Follows a link of the text to a part of the same note, which would load the page anew otherwise.
  private follow(event: MouseEvent): void {
    const href = (event.target as Element).closest('a[href]')?.getAttribute('href');
    const isPlain =
      event.button === 0 && !(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey);
    if (isPlain && href?.startsWith(`${this.address()}#`)) {
      event.preventDefault();
      void this.router.navigateByUrl(href);
    }
  }
}

const addressOf = (url: string): string => url.split('#', 1)[0] ?? '';

// Where the reader is in a text: the lines in view, how far each table is scrolled and what has the
// focus. The answer finds the same things in the text that has come, whose elements are new. The
// anchoring of the browser cannot do this, because it holds on to an element that is gone.
function placeIn(text: HTMLElement): () => void {
  const oldLines = linesOf(text);
  const inView = (window.scrollY > 0 ? oldLines : [])
    .map((line) => ({ ...line, box: line.element.getBoundingClientRect() }))
    .filter(({ box }) => box.bottom > 0 && box.top < window.innerHeight);
  const oldTables = [...tablesOf(text)];
  const lefts = new Map(oldTables.map(([key, { scrollLeft }]) => [key, scrollLeft]));
  const focusedTable = oldTables.find(([, frame]) => frame === document.activeElement)?.[0];
  const focusedLine = oldLines.find(({ element }) => element === document.activeElement);

  return () => {
    const newLines = linesOf(text);
    const newTables = tablesOf(text);
    for (const [key, frame] of newTables) {
      frame.scrollLeft = lefts.get(key) ?? 0;
    }
    const byWords = new Map(newLines.map(({ words, element }) => [words, element]));
    const byPlace = new Map(newLines.map(({ place, element }) => [place, element]));
    const newLineOf = ({ words, place }: Line) =>
      (words === null ? undefined : byWords.get(words)) ?? byPlace.get(place);
    if (!text.contains(document.activeElement)) {
      const target =
        focusedTable === undefined
          ? focusedLine && newLineOf(focusedLine)
          : newTables.get(focusedTable);
      target?.focus({ preventScroll: true });
    }
    // Only words that stand there once are sure to be the same line, so those are asked first.
    const read =
      inView.find(({ words }) => words !== null && byWords.has(words)) ??
      inView.find(({ place }) => byPlace.has(place));
    const line = read && newLineOf(read);
    if (line) {
      const moved = line.getBoundingClientRect().top - read.box.top;
      window.scrollBy({ top: moved, behavior: 'instant' });
    }
  };
}

// An element of the text and what it can be found by in another text.
interface Line {
  element: HTMLElement;
  // Its words and where it leads, or null when others in the text have the same.
  words: string | null;
  // The nearest heading above it, its words and how many with the same ones stand there up to it.
  place: string;
}

const contentOf = (element: Element): string => `${element.tagName} ${element.textContent}`;

// How many times the key has come, with this one.
function count(counts: Map<string, number>, key: string): number {
  const times = (counts.get(key) ?? 0) + 1;
  counts.set(key, times);
  return times;
}

function linesOf(text: HTMLElement): Line[] {
  const counts = new Map<string, number>();
  let heading = '';
  const lines = [...text.querySelectorAll<HTMLElement>('*')].map((element) => {
    const content = contentOf(element);
    if (element.matches('h2, h3, h4, h5, h6')) {
      heading = content;
    }
    const words = JSON.stringify([content, element.getAttribute('href')]);
    count(counts, words);
    const place = JSON.stringify([heading, content]);
    return { element, words, place: `${place} ${count(counts, place)}` };
  });
  return lines.map((line) => ({
    ...line,
    words: counts.get(line.words) === 1 ? line.words : null,
  }));
}

// The frames by the title of their part, their column headings and their order among those that have
// both the same. The rows are no part of the key, because a table stays the same one with others.
function tablesOf(text: HTMLElement): Map<string, HTMLElement> {
  const counts = new Map<string, number>();
  return new Map(
    [...text.querySelectorAll<HTMLElement>('.table')].map((frame) => {
      const title = frame.closest('.text > div')?.previousElementSibling?.textContent;
      const key = JSON.stringify([title, frame.querySelector('thead')?.textContent]);
      return [`${key} ${count(counts, key)}`, frame];
    }),
  );
}

// By year, and within a year the last one of the list first.
const newestFirst = (notes: GardenNote[]): GardenNote[] =>
  [...notes].reverse().sort((one, other) => other.year - one.year);
