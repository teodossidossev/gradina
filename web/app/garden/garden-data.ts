import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import {
  computed,
  DestroyRef,
  inject,
  Injectable,
  InjectionToken,
  signal,
  type WritableSignal,
} from '@angular/core';
import {
  catchError,
  concatMap,
  map,
  of,
  Subject,
  timeout,
  type Observable,
  type Subscription,
} from 'rxjs';
import type { Garden } from '../../../shared/garden.ts';
import type { Tick } from '../../../shared/works.ts';
import { TODAY } from './words';

export const EVENT_SOURCE = new InjectionToken<(url: string) => EventSource>('EVENT_SOURCE', {
  providedIn: 'root',
  factory: () => (url) => new EventSource(url),
});

// `failed` says nothing about the garden: one that was read before is still there.
export type GardenState = 'loading' | 'ready' | 'absent' | 'failed';

// Who has ticked until the server says it. The name of a visitor may be a login, which a tick never
// shows, and only the server can tell the two apart.
const YOU = 'ти';

const ANSWER_WITHIN_MS = 15_000;

// What a press asks for one work: its tick, or null for none.
interface Wish {
  work: string;
  tick: Tick | null;
}

@Injectable({ providedIn: 'root' })
export class GardenData {
  private readonly http = inject(HttpClient);
  private readonly today = inject(TODAY);
  private readonly latest = signal<Garden | null>(null);
  private readonly present = signal<GardenState>('loading');
  private reading?: Subscription;
  // Whether nobody but a tick has asked for that reading.
  private isOnlyAfterTick = false;

  // The ticks as the server told them last. The last wish of a work stands over them until it is
  // answered, whatever is read in the meantime.
  private readonly kept = signal<Tick[]>([]);
  private readonly wishes = signal<ReadonlyMap<string, Tick | null>>(new Map());
  // The writes that the server has kept since it was asked for the garden last. The answer to that may
  // be older than they are.
  private readonly keptSinceAsked = new Map<string, Tick | null>();
  // Whether a work was to be done, when the server has not kept it.
  private readonly failures = signal<ReadonlyMap<string, boolean>>(new Map());
  // The writes of each work that have no answer yet, in the order of the presses.
  private readonly queues = new Map<string, { wishes: Subject<Wish>; left: number }>();

  readonly garden = this.latest.asReadonly();
  readonly state = this.present.asReadonly();
  readonly ticks = computed<Tick[]>(() => withChanges(this.kept(), this.wishes()));
  // The works whose last press was not kept.
  readonly refused = computed<ReadonlySet<string>>(() => new Set(this.failures().keys()));

  constructor() {
    this.listen();
    // Without waiting for the line, which may never open.
    this.read();
  }

  read(): void {
    this.ask(false);
  }

  // A reading that only follows a tick fails without a word: the row says itself whether the tick was
  // kept, and more words above the rows would push them away from under the finger.
  private ask(onlyAfterTick: boolean): void {
    this.isOnlyAfterTick = onlyAfterTick;
    // An older answer that comes late must not cover a newer one.
    this.reading?.unsubscribe();
    this.keptSinceAsked.clear();
    if (this.present() === 'failed' && this.latest() === null) {
      this.present.set('loading');
    }
    this.reading = this.http.get<{ garden: Garden; ticks?: Tick[] }>('/api/garden').subscribe({
      next: ({ garden, ticks = [] }) => {
        this.latest.set(garden);
        this.present.set('ready');
        this.take(ticks);
      },
      error: (error: unknown) => {
        if (isAbsent(error)) {
          this.latest.set(null);
          this.take([]);
          this.present.set('absent');
        } else if (!onlyAfterTick) {
          this.present.set('failed');
        }
      },
    });
  }

  // Says that a work is done today, or that it is not done after all. Shown at once.
  setTick(work: string, done: boolean): void {
    const tick = done ? { work, day: this.today(), who: YOU } : null;
    set(this.wishes, work, tick);
    remove(this.failures, work);
    const queue = this.queues.get(work) ?? this.openQueue(work);
    queue.left++;
    queue.wishes.next({ work, tick });
  }

  private openQueue(work: string) {
    const queue = { wishes: new Subject<Wish>(), left: 0 };
    this.queues.set(work, queue);
    queue.wishes.pipe(concatMap((wish) => this.write(wish))).subscribe((isKept) => {
      queue.left--;
      if (queue.left === 0) {
        this.queues.delete(work);
        this.endWish(work, isKept);
      }
    });
    return queue;
  }

  // Answers once whether the wish was kept, so that the queue goes on to the next one after a refusal.
  private write({ work, tick }: Wish): Observable<boolean> {
    const address = `/api/ticks/${encodeURIComponent(work)}`;
    const answer: Observable<Tick | null> =
      tick === null ? this.http.delete<null>(address) : this.http.put<Tick>(address, {});
    return answer.pipe(
      timeout(ANSWER_WITHIN_MS),
      map((kept) => {
        this.keptSinceAsked.set(work, kept);
        this.kept.update((ticks) => withChanges(ticks, new Map([[work, kept]])));
        return true;
      }),
      catchError(() => of(false)),
    );
  }

  private endWish(work: string, isKept: boolean): void {
    if (!isKept) {
      set(this.failures, work, this.wishes().get(work) !== null);
    }
    remove(this.wishes, work);
    // A reading that is on its way may have been answered before the tick was written. When somebody
    // else has asked for it, the new one stands for both.
    this.ask(this.reading?.closed !== false || this.isOnlyAfterTick);
  }

  // Takes over what was read, and forgets the failures that are none: the server has what was wanted.
  // An answer can be lost on its way back although the tick is written. Only a reading tells this,
  // because the ticks from before the failure may be old.
  private take(read: Tick[]): void {
    const ticks = withChanges(read, this.keptSinceAsked);
    const done = new Set(ticks.map(({ work }) => work));
    this.kept.set(ticks);
    this.failures.update(
      (failures) => new Map([...failures].filter(([work, wanted]) => done.has(work) !== wanted)),
    );
  }

  private listen(): void {
    const line = inject(EVENT_SOURCE)('/api/events');
    line.addEventListener('change', () => this.read());
    // The server tells only of changes made while the line is open, so whatever was read before it
    // opened, for the first time or again, may be old.
    line.addEventListener('open', () => this.read());
    inject(DestroyRef).onDestroy(() => {
      line.close();
      this.reading?.unsubscribe();
    });
  }
}

// The ticks with those of some works in the place of their own, or with none where it is null.
function withChanges(ticks: Tick[], changes: ReadonlyMap<string, Tick | null>): Tick[] {
  return [
    ...ticks.filter(({ work }) => !changes.has(work)),
    ...[...changes.values()].filter((tick) => tick !== null),
  ];
}

function set<Value>(
  map: WritableSignal<ReadonlyMap<string, Value>>,
  key: string,
  value: Value,
): void {
  map.update((entries) => new Map([...entries, [key, value]]));
}

function remove<Value>(map: WritableSignal<ReadonlyMap<string, Value>>, key: string): void {
  map.update((entries) => new Map([...entries].filter(([one]) => one !== key)));
}

function isAbsent(error: unknown): boolean {
  return (
    error instanceof HttpErrorResponse &&
    error.status === 404 &&
    (error.error as { error?: unknown } | null)?.error === 'no_garden'
  );
}
