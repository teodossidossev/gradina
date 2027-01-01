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

// A write without an answer after this long counts as failed.
export const ANSWER_WITHIN_MS = 15_000;

interface Answer {
  garden: Garden;
  version: number;
  ticks?: Tick[];
  visitor?: { owner: boolean; reminders?: string };
}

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
  // The number of the last change that `latest` has.
  private readonly latestVersion = signal(0);
  private readonly visitorIsOwner = signal(false);
  private readonly visitorReminders = signal<string | null>(null);
  private readonly readingTaken = new Subject<void>();
  private readonly readingFailed = new Subject<void>();
  private reading?: Subscription;
  // Whether nobody but a write has asked for that reading.
  private isOnlyAfterWrite = false;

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
  readonly version = this.latestVersion.asReadonly();
  readonly isOwner = this.visitorIsOwner.asReadonly();
  // The link that subscribes a phone to the reminders, or null for a visitor who gets none.
  readonly reminders = this.visitorReminders.asReadonly();
  // Tells of every answer about the garden, once it is taken over, also when there is no garden.
  readonly readings = this.readingTaken.asObservable();
  // Tells of every reading that failed. The state alone does not: it stays as it is when one fails
  // right after another, or only follows a write of a tick.
  readonly failedReadings = this.readingFailed.asObservable();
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

  // For what has just been written. A reading that is on its way may have been answered before that.
  // When somebody else has asked for it, the new one stands for both.
  readAfterWrite(): void {
    this.ask(this.reading?.closed !== false || this.isOnlyAfterWrite);
  }

  // A reading that only follows a write fails without a word: the row says itself whether the write was
  // kept, and more words above the rows would push them away from under the finger.
  private ask(onlyAfterWrite: boolean): void {
    this.isOnlyAfterWrite = onlyAfterWrite;
    // An older answer that comes late must not cover a newer one.
    this.reading?.unsubscribe();
    this.keptSinceAsked.clear();
    if (this.present() === 'failed' && this.latest() === null) {
      this.present.set('loading');
    }
    this.reading = this.http.get<Answer>('/api/garden').subscribe({
      next: ({ garden, version, ticks = [], visitor }) => {
        this.latest.set(garden);
        this.latestVersion.set(version);
        this.visitorIsOwner.set(visitor?.owner ?? false);
        this.visitorReminders.set(visitor?.reminders ?? null);
        this.present.set('ready');
        this.take(ticks);
        this.readingTaken.next();
      },
      error: (error: unknown) => {
        if (isAbsent(error)) {
          this.latest.set(null);
          this.latestVersion.set(0);
          this.visitorIsOwner.set(false);
          this.visitorReminders.set(null);
          this.take([]);
          this.present.set('absent');
          this.readingTaken.next();
        } else {
          if (!onlyAfterWrite) {
            this.present.set('failed');
          }
          this.readingFailed.next();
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
    this.readAfterWrite();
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

export function set<Value>(
  map: WritableSignal<ReadonlyMap<string, Value>>,
  key: string,
  value: Value,
): void {
  map.update((entries) => new Map([...entries, [key, value]]));
}

export function remove<Value>(map: WritableSignal<ReadonlyMap<string, Value>>, key: string): void {
  map.update((entries) => new Map([...entries].filter(([one]) => one !== key)));
}

function isAbsent(error: unknown): boolean {
  return (
    error instanceof HttpErrorResponse &&
    error.status === 404 &&
    (error.error as { error?: unknown } | null)?.error === 'no_garden'
  );
}
