import { NgTemplateOutlet } from '@angular/common';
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
  NavigationStart,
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
  imports: [NgTemplateOutlet, RouterLink, SiteNav],
  templateUrl: './notes-page.html',
  styleUrls: ['./markdown.css', './notes-page.css'],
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
  protected readonly address = signal(addressOf(this.router.url));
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
  private readonly titlesColumn = viewChild<ElementRef<HTMLElement>>('titlesColumn');
  private readonly partsInColumn = viewChild<ElementRef<HTMLElement>>('partsInColumn');
  private readonly partsList = viewChild<ElementRef<HTMLElement>>('partsList');
  // The part that the reader asked for and that the page has not moved to yet.
  private readonly wanted = signal<string | null>(null);
  protected readonly readPartKey = signal<string | null>(null);
  // Stays the same number while the parts do, so that a change of their text does not move the column.
  private readonly readPartPlace = computed(() =>
    this.listedParts().findIndex(({ key }) => key === this.readPartKey()),
  );

  constructor() {
    let isBackOrForward = false;
    this.router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
      if (event instanceof NavigationStart) {
        isBackOrForward = event.navigationTrigger === 'popstate';
      }
      // The router skips the address that is open already, but its link still leads to the part.
      if (event instanceof NavigationEnd || event instanceof NavigationSkipped) {
        this.address.set(addressOf(this.router.url));
        this.wanted.set(this.route.snapshot.fragment);
      }
    });
    let shown: string | undefined;
    let putBack: (() => void) | undefined;
    let isOtherNote = false;
    // What scrolling asks for, so that it searches nothing in the text.
    let partTitles: PartTitle[] = [];
    const mark = (): void => this.readPartKey.set(partReadOf(partTitles));
    // Runs before the template puts the new parts in the place of the old ones.
    effect(() => {
      this.parts();
      const id = this.openId();
      const text = untracked(this.text)?.nativeElement;
      putBack = id === shown && text !== undefined ? placeIn(text) : undefined;
      if (id !== shown) {
        isOtherNote = shown !== undefined;
      }
      shown = id;
    });
    afterRenderEffect(() => {
      const listed = this.listedParts();
      const [wanted, text] = [this.wanted(), this.text()?.nativeElement];
      const byId = new Map([...(text?.querySelectorAll('[id]') ?? [])].map((one) => [one.id, one]));
      partTitles = listed.flatMap(({ id, key }) => {
        const element = byId.get(id);
        return element === undefined ? [] : [{ key, element }];
      });
      if (putBack !== undefined) {
        putBack();
        putBack = undefined;
      }
      if (isOtherNote) {
        isOtherNote = false;
        // Its title may be pressed far down in the note before it. The browser itself knows where the
        // reader was in a note that comes back.
        if (!isBackOrForward && window.scrollY > 0) {
          window.scrollTo({ top: 0, behavior: 'instant' });
        }
      }
      if (wanted !== null && text !== undefined) {
        this.wanted.set(null);
        // The way back to the list, opened in a tab of its own. The list is no part of the text.
        if (wanted === this.partsList()?.nativeElement.id) {
          untracked(() => this.showParts());
        } else {
          byId.get(wanted)?.scrollIntoView();
        }
      }
      mark();
    });
    afterRenderEffect(() => {
      // Another note has another list, also when the same place in it is marked.
      this.openId();
      this.keepReadPartInView();
    });
    const stopListening = [
      this.renderer.listen('window', 'scroll', mark, { passive: true }),
      this.renderer.listen('window', 'resize', () => {
        mark();
        this.keepFocusInParts(document.activeElement);
        // The column may have become lower, or have come only now.
        this.keepReadPartInView();
      }),
      // The browser may take the focus from the hidden list before it tells of the new width.
      this.renderer.listen('window', 'focusout', ({ target }: FocusEvent) =>
        this.keepFocusInParts(target),
      ),
    ];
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
    inject(DestroyRef).onDestroy(() => {
      stopListening.forEach((stop) => stop());
      style.removeProperty('--top-reserve');
    });
  }

  protected readAgain(): void {
    this.data.read();
  }

  // The next press of Tab goes to the first part, and the address stays.
  protected leadToParts(event: MouseEvent): void {
    if (isPlain(event)) {
      event.preventDefault();
      this.showParts();
    }
  }

  private showParts(): void {
    const aboveText = this.partsList()?.nativeElement;
    if (aboveText && isShown(aboveText)) {
      aboveText.focus({ preventScroll: true });
      aboveText.scrollIntoView();
    } else {
      this.partsInColumn()?.nativeElement.focus({ preventScroll: true });
      this.keepReadPartInView();
    }
  }

  // Follows a link of the text to a part of the same note, which would load the page anew otherwise.
  private follow(event: MouseEvent): void {
    const href = (event.target as Element).closest('a[href]')?.getAttribute('href');
    if (!event.defaultPrevented && isPlain(event) && href?.startsWith(`${this.address()}#`)) {
      event.preventDefault();
      void this.router.navigateByUrl(href);
    }
  }

  // Scrolls the column by itself, which `scrollIntoView` would not: it moves the page too.
  private keepReadPartInView(): void {
    const column = this.titlesColumn()?.nativeElement;
    // By its place, because its mark may come only with the next rendering.
    const link = partLinksIn(this.partsInColumn())[this.readPartPlace()];
    if (column && link) {
      const [frame, box] = [column.getBoundingClientRect(), link.getBoundingClientRect()];
      // The one before it and the one after it stay in view too.
      const above = Math.min(0, box.top - box.height - frame.top);
      const below = Math.max(0, box.bottom + box.height - frame.bottom);
      column.scrollTop += above + below;
    }
  }

  // Gives the focus to the other list, or to the same link of it, when the width has hidden the one
  // that has it.
  private keepFocusInParts(focused: EventTarget | null): void {
    const lists = [this.partsInColumn(), this.partsList()].filter((list) => list !== undefined);
    const stopsOf = (list: ElementRef<HTMLElement>) => [list.nativeElement, ...partLinksIn(list)];
    const hidden = lists.filter((list) => !isShown(list.nativeElement)).flatMap(stopsOf);
    const place = hidden.findIndex((stop) => stop === focused);
    const other = lists.find((list) => isShown(list.nativeElement));
    if (place >= 0 && other) {
      stopsOf(other)[place]?.focus({ preventScroll: true });
    }
  }
}

const isShown = (list: HTMLElement): boolean => getComputedStyle(list).display !== 'none';

const partLinksIn = (list: ElementRef<HTMLElement> | undefined): HTMLElement[] => [
  ...(list?.nativeElement.querySelectorAll('a') ?? []),
];

// Whether a press on a link asks for this tab.
const isPlain = (event: MouseEvent): boolean =>
  event.button === 0 && !(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey);

const addressOf = (url: string): string => url.split('#', 1)[0] ?? '';

interface PartTitle {
  key: string;
  element: Element;
}

const topOf = ({ element }: PartTitle): number => element.getBoundingClientRect().top;

// Runs at each step of scrolling, so it only asks where the titles stand.
function partReadOf(titles: PartTitle[]): string | null {
  // The browser rounds the height of the page, but not how far it is scrolled.
  const isAtEnd =
    window.scrollY > 0 &&
    window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1;
  const line = window.innerHeight / 3;
  const read = isAtEnd ? titles.at(-1) : titles.filter((title) => topOf(title) <= line).at(-1);
  return (read ?? titles[0])?.key ?? null;
}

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
