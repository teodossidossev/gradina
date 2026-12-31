import {
  afterRenderEffect,
  Component,
  computed,
  ElementRef,
  inject,
  Injectable,
  input,
  linkedSignal,
  model,
  output,
  viewChildren,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { Day } from '../../../shared/day.ts';
import type { Garden } from '../../../shared/garden.ts';
import { weekAround, type Tick, type Week, type Work } from '../../../shared/works.ts';
import { PageDay } from '../garden/day-bar';
import { GardenData } from '../garden/garden-data';
import { aboutWords, doneWords, EVENT_WORDS, sortsOf, workDaysWords } from '../garden/words';

export interface TickChange {
  // The id of the work.
  work: string;
  done: boolean;
}

export interface WorkBed {
  day: Day;
  // The id of the bed, or null for the garden without a chosen one.
  bed: string | null;
}

// The ticks of a page with works, which provides one of these of its own.
@Injectable()
export class PageTicks {
  private readonly data = inject(GardenData);

  readonly all = this.data.ticks;
  readonly refused = this.data.refused;
  // What was ticked on the page since its day moved last.
  private readonly justTicked = linkedSignal<Day, ReadonlySet<string>>({
    source: inject(PageDay).day,
    computation: () => new Set(),
  });
  // Those that may take a work out of a list. A row that has just been pressed stays where it is, so
  // that nothing moves under the finger and a wrong press can be taken back.
  readonly settled = computed(() => this.all().filter(({ work }) => !this.justTicked().has(work)));

  change({ work, done }: TickChange): void {
    if (done) {
      this.justTicked.update((works) => new Set([...works, work]));
    }
    this.data.setTick(work, done);
  }
}

// Works with their boxes to tick. The same rows stand in the calendar and beside the map.
@Component({
  selector: 'app-work-list',
  imports: [RouterLink],
  templateUrl: './work-list.html',
  styleUrl: './work-list.css',
})
export class WorkList {
  readonly garden = input.required<Garden>();
  readonly works = input.required<Work[]>();
  readonly ticks = input.required<Tick[]>();
  readonly refused = input.required<ReadonlySet<string>>();
  // The year of the page.
  readonly year = input.required<string>();
  // The week in which the works stand, or null when each stands for the week of its own first day.
  readonly week = input<Week | null>(null);
  // Whether the page itself shows the beds, so that nobody has to leave it for one.
  readonly bedsOnPage = input(false);
  // The works whose note is open. A page with many lists has one set for them all, so that a note stays
  // open when its work goes from one to another.
  readonly open = model<ReadonlySet<string>>(new Set());
  readonly tickChange = output<TickChange>();
  readonly bedChosen = output<WorkBed>();

  private readonly router = inject(Router);
  private readonly boxes = viewChildren<ElementRef<HTMLInputElement>>('box');

  private readonly sorts = computed(() => sortsOf(this.garden()));

  protected readonly rows = computed(() => {
    const [refused, open] = [this.refused(), this.open()];
    const tickOf = new Map(this.ticks().map((tick) => [tick.work, tick]));
    return this.works().map((work, index, all) => {
      const { id, day, event, chore } = work;
      const tick = tickOf.get(id);
      const when = this.daysOf(work);
      const before = all[index - 1];
      return {
        id,
        when,
        dayIsAbove: before !== undefined && this.daysOf(before) === when,
        what: event === null ? chore.title : EVENT_WORDS[event.kind],
        about: event === null ? '' : aboutWords(event, this.sorts().get(event.planting.variety)),
        done: tick === undefined ? null : doneWords(tick, this.year()),
        isRefused: refused.has(id),
        places: bedsOf(this.garden(), work).map(({ bed, name }, place) => ({
          name,
          // Seedlings are sown elsewhere, for a bed.
          before: place > 0 ? ', ' : event?.kind === 'sow_seedlings' ? 'за ' : '',
          at: { day, bed },
          address: this.addressOf({ day, bed }),
        })),
        note: event === null ? chore.note : event.planting.note,
        isOpen: open.has(id),
      };
    });
  });

  constructor() {
    // Not a binding: the browser turns a pressed box by itself, and when a refusal comes before the page
    // is drawn, the binding would see no change and leave a tick that was never kept.
    afterRenderEffect(() => {
      const rows = this.rows();
      this.boxes().forEach((box, index) => {
        box.nativeElement.checked = Boolean(rows[index]?.done);
      });
    });
  }

  protected toggle(work: string, event: Event): void {
    this.tickChange.emit({ work, done: (event.target as HTMLInputElement).checked });
  }

  protected toggleNote(work: string): void {
    this.open.update((open) =>
      open.has(work) ? new Set([...open].filter((one) => one !== work)) : new Set([...open, work]),
    );
  }

  // Leaves another tab or window to the browser.
  protected choose(event: MouseEvent, bed: WorkBed): void {
    if (event.button === 0 && !(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)) {
      event.preventDefault();
      this.bedChosen.emit(bed);
    }
  }

  private daysOf(work: Work): string {
    return workDaysWords(work, this.week() ?? weekAround(work.day));
  }

  private addressOf(queryParams: WorkBed): string {
    return this.router.serializeUrl(this.router.createUrlTree(['/'], { queryParams }));
  }
}

interface NamedBed {
  // Null for all beds of a structure.
  bed: string | null;
  name: string;
}

// The beds of a work. When a chore names all beds of a structure, this one stands in the place of the
// first of them.
function bedsOf({ beds, structures }: Garden, { event, chore }: Work): NamedBed[] {
  if (event !== null) {
    return beds
      .filter(({ id }) => id === event.planting.bed)
      .map(({ id, name }) => ({ bed: id, name }));
  }
  const named = chore.beds.flatMap((id) => beds.find((bed) => bed.id === id) ?? []);
  const whole = structures.filter(({ id }) => {
    const inside = beds.filter(({ structure }) => structure === id);
    return inside.length > 0 && inside.every((bed) => named.includes(bed));
  });
  return named.flatMap((bed): NamedBed[] => {
    const structure = whole.find(({ id }) => id === bed.structure);
    if (structure === undefined) {
      return [{ bed: bed.id, name: bed.name }];
    }
    const isFirst = named.find((one) => one.structure === structure.id) === bed;
    return isFirst ? [{ bed: null, name: structure.name }] : [];
  });
}
