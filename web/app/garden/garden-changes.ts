import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import { catchError, concatMap, map, of, Subject, timeout, type Observable } from 'rxjs';
import { ANSWER_WITHIN_MS, GardenData, remove, set } from './garden-data';

const NOT_SAVED = 'Не се записа. Опитай пак.';
const NOT_UNDONE = 'Не се върна. Опитай пак.';

// How much is wanted of a crop, as its row shows it while a write waits for its answer.
interface Waiting {
  crop: string;
  kg: number | null;
}

interface FailedWish {
  wanted: number | null;
  // The number of the change that is no longer the last one if this wish was written after all. Null
  // when there is none, or when it is known that the wish was not written.
  changeBefore: number | null;
}

// The last change that was saved on this page.
interface LastChange {
  crop: string;
  number: number;
}

// An undo that was not done.
interface VainUndo {
  words: string;
  // The wish that stays on the row, or null when the row shows the saved one.
  stays: { kg: number | null } | null;
}

interface Refused {
  // Why, as the server says it, or null when nobody knows.
  text: string | null;
}

// The changes of the garden that are made on the site. They go to the server one after the other.
@Injectable({ providedIn: 'root' })
export class GardenChanges {
  private readonly http = inject(HttpClient);
  private readonly data = inject(GardenData);

  // Each one begins with its turn and never fails, so that the next one follows.
  private readonly writes = new Subject<() => Observable<void>>();
  // The last write of each crop that has one without an answer.
  private readonly waiting = signal<ReadonlyMap<string, Waiting>>(new Map());
  // The wishes that the server has kept and that the garden here may not have yet, each with the number
  // of its change. A garden of that number or a later one tells more than they do.
  private readonly kept = signal<ReadonlyMap<string, { kg: number | null; number: number }>>(
    new Map(),
  );
  private readonly failures = signal<ReadonlyMap<string, FailedWish>>(new Map());
  private readonly last = signal<LastChange | null>(null);
  // By crop and not with the last change: a wish of another crop may take „Върни“ away before the reader
  // has seen that the undo was in vain.
  private readonly vainUndos = signal<ReadonlyMap<string, VainUndo>>(new Map());

  private readonly wishesRead = computed(
    () => new Map(this.data.garden()?.crops.map(({ id, wishKg }) => [id, wishKg ?? null])),
  );

  // The crop whose change can be undone now, or null.
  readonly undoable = computed(() =>
    this.waiting().size === 0 ? (this.last()?.crop ?? null) : null,
  );

  constructor() {
    this.writes.pipe(concatMap((write) => write())).subscribe();
    this.data.readings.subscribe(() => this.take());
  }

  // How much is wanted of a crop, with the changes that the garden here does not have yet.
  wishOf(crop: string): number | null {
    const shown = this.waiting().get(crop) ?? this.vainUndos().get(crop)?.stays ?? null;
    return shown === null ? this.savedWishOf(crop) : shown.kg;
  }

  // What the row of a crop has to say about its last change, or null.
  wordsOf(crop: string): string | null {
    const failure = this.failures().get(crop);
    if (failure !== undefined && failure.wanted !== this.savedWishOf(crop)) {
      return NOT_SAVED;
    }
    return this.vainUndos().get(crop)?.words ?? null;
  }

  // Shown at once.
  setWish(crop: string, kg: number | null): void {
    const wish = { crop, kg };
    this.begin(wish);
    this.writes.next(() => this.write(wish));
  }

  undo(): void {
    const change = this.last();
    if (change === null || this.undoable() === null) {
      return;
    }
    const waiting = { crop: change.crop, kg: this.wishOf(change.crop) };
    this.begin(waiting);
    this.writes.next(() => this.takeBack(change, waiting));
  }

  // What the row says of an older write would hide what comes of this one.
  private begin(waiting: Waiting): void {
    remove(this.failures, waiting.crop);
    remove(this.vainUndos, waiting.crop);
    set(this.waiting, waiting.crop, waiting);
  }

  private write(wish: Waiting): Observable<void> {
    const { crop, kg } = wish;
    const versionBefore = this.data.version();
    const address = `/api/crops/${encodeURIComponent(crop)}/wish`;
    return this.answerTo(this.http.put<{ number: number } | null>(address, { kg })).pipe(
      map((answer) => {
        const isFailed = answer !== null && 'text' in answer;
        // An undo may have been in vain while this wish waited for its turn. The row tells the newer
        // answer, but it does not tell a failure with one more wish behind it.
        if (!isFailed || this.isLast(wish)) {
          remove(this.vainUndos, crop);
        }
        if (isFailed) {
          if (this.isLast(wish)) {
            this.fail(wish, versionBefore);
          }
          this.data.readAfterWrite();
        } else if (answer === null) {
          // The next reading is asked for after this answer, so any number will do.
          set(this.kept, crop, { kg, number: 0 });
          this.data.readAfterWrite();
        } else {
          this.keep(crop, kg, answer.number);
          this.last.set({ crop, number: answer.number });
        }
        this.end(wish);
      }),
    );
  }

  // The answer to a wish can be lost on its way back although the wish is written.
  private fail({ crop, kg }: Waiting, versionBefore: number): void {
    const failure = { wanted: kg, changeBefore: this.last()?.number ?? null };
    // Only a reading since the request tells this. An older one may be of before the last failure.
    if (this.data.version() > versionBefore && this.savedWishOf(crop) === kg) {
      this.forgetChangeBefore(failure);
    } else {
      set(this.failures, crop, failure);
    }
  }

  private takeBack(change: LastChange, waiting: Waiting): Observable<void> {
    const { crop, number } = change;
    const address = `/api/changes/${number}/undo`;
    const request = this.http.post<{ number: number; wishKg: number | null }>(address, { crop });
    return this.answerTo(request).pipe(
      map((answer) => {
        if (!('text' in answer)) {
          this.last.set(null);
          this.keep(crop, answer.wishKg, answer.number);
        } else if (answer.text === null) {
          // A wish that was written on the row meanwhile stands over the saved one. The change is still
          // the last one, unless a reading has told otherwise meanwhile.
          const stays = this.isLast(waiting) ? { kg: waiting.kg } : null;
          set(this.vainUndos, crop, { words: NOT_UNDONE, stays });
        } else {
          set(this.vainUndos, crop, { words: answer.text, stays: null });
          this.last.set(null);
        }
        this.end(waiting);
      }),
    );
  }

  private answerTo<Answer>(request: Observable<Answer>): Observable<Answer | Refused> {
    return request.pipe(
      timeout(ANSWER_WITHIN_MS),
      catchError((error: unknown) => of({ text: refusalOf(error) })),
    );
  }

  private end(waiting: Waiting): void {
    if (this.isLast(waiting)) {
      remove(this.waiting, waiting.crop);
    }
  }

  private isLast(waiting: Waiting): boolean {
    return this.waiting().get(waiting.crop) === waiting;
  }

  private savedWishOf(crop: string): number | null {
    const kept = this.kept().get(crop);
    return kept === undefined ? (this.wishesRead().get(crop) ?? null) : kept.kg;
  }

  private keep(crop: string, kg: number | null, number: number): void {
    if (this.data.version() < number) {
      set(this.kept, crop, { kg, number });
    }
  }

  // Forgets what the garden that was just read knows better.
  private take(): void {
    if (this.data.garden() === null) {
      this.kept.set(new Map());
      this.failures.set(new Map());
      this.last.set(null);
      this.vainUndos.set(new Map());
      return;
    }
    const version = this.data.version();
    this.kept.update((kept) => new Map([...kept].filter(([, { number }]) => number > version)));
    for (const [crop, failure] of this.failures()) {
      if (this.savedWishOf(crop) === failure.wanted) {
        remove(this.failures, crop);
        this.forgetChangeBefore(failure);
      } else {
        // This reading was asked for after the failure, so whoever writes the wish later is somebody
        // else.
        set(this.failures, crop, { ...failure, changeBefore: null });
      }
    }
    for (const [crop, { stays }] of this.vainUndos()) {
      if (stays !== null && this.savedWishOf(crop) !== stays.kg) {
        remove(this.vainUndos, crop);
      }
    }
  }

  // A failed wish was written after all. The change before it is not the last one then, and the number
  // of this one is not known.
  private forgetChangeBefore({ changeBefore }: FailedWish): void {
    const version = this.data.version();
    this.last.update((last) =>
      last !== null && last.number === changeBefore && last.number < version ? null : last,
    );
  }
}

// The text of the server when it refuses an undo for good.
function refusalOf(error: unknown): string | null {
  if (!(error instanceof HttpErrorResponse) || error.status !== 409) {
    return null;
  }
  const text = (error.error as { text?: unknown } | null)?.text;
  return typeof text === 'string' ? text : null;
}
