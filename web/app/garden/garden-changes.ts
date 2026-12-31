import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import { catchError, concatMap, map, of, Subject, timeout, type Observable } from 'rxjs';
import { ANSWER_WITHIN_MS, GardenData, remove, set } from './garden-data';

const NOT_SAVED = 'Не се записа. Опитай пак.';
const NOT_UNDONE = 'Не се върна. Опитай пак.';

// What has a number on the page that can be changed: a crop has its wish, and a planting its roots. An
// undo is sent with it, and the answer tells its number.
type Place = { crop: string } | { planting: string };

// The wish of a crop, or null when nothing is wanted. The roots of a planting, or null when it is not
// there.
type Amount = number | null;

// What a place shows while a write waits for its answer.
interface Waiting {
  place: Place;
  amount: Amount;
  // Where „Върни“ and the words of an undo stand after it. Only for a planting that is taken away this
  // is another place, its crop.
  undoAt: Place;
}

interface Failure {
  words: string;
  wanted: Amount;
  // The number of the change that is no longer the last one if this one was written after all. Null
  // when there is none, or when it is known that this one was not written.
  changeBefore: number | null;
}

// The last change that was saved on this page.
interface LastChange {
  place: Place;
  undoAt: Place;
  number: number;
}

// An undo that was not done.
interface VainUndo {
  words: string;
  // What the changed place goes on to show, or null when it shows what is saved.
  stays: { place: Place; amount: Amount } | null;
}

interface Refused {
  // Why, as the server says it, or null when nobody knows.
  text: string | null;
}

// Null when the server had the same already.
type Saved = { number: number } | null;

// With the number of the place that was sent.
interface Undone {
  number: number;
  wishKg?: number | null;
  count?: number | null;
}

// The changes of the garden that are made on the site. They go to the server one after the other.
@Injectable({ providedIn: 'root' })
export class GardenChanges {
  private readonly http = inject(HttpClient);
  private readonly data = inject(GardenData);

  // Each one begins with its turn and never fails, so that the next one follows.
  private readonly writes = new Subject<() => Observable<void>>();
  // The last write of each place that has one without an answer. This map and the next three are by the
  // key of the place.
  private readonly waiting = signal<ReadonlyMap<string, Waiting>>(new Map());
  // What the server has kept and the garden here may not have yet, each with the number of its change.
  // A garden of that number or a later one tells more than they do.
  private readonly kept = signal<ReadonlyMap<string, { amount: Amount; number: number }>>(
    new Map(),
  );
  private readonly failures = signal<ReadonlyMap<string, Failure>>(new Map());
  // By place and not with the last change: a change of another place may take „Върни“ away before the
  // reader has seen that the undo was in vain.
  private readonly vainUndos = signal<ReadonlyMap<string, VainUndo>>(new Map());
  private readonly last = signal<LastChange | null>(null);
  // How many roots each planting showed when it was taken away, by its id. The garden here may have an
  // older number. They are asked for only while the planting has none, so nobody has to forget them.
  private readonly rootsBefore = signal<ReadonlyMap<string, number>>(new Map());

  private readonly amountsRead = computed(() => {
    const garden = this.data.garden();
    return new Map<string, Amount>([
      ...(garden?.crops ?? []).map(
        ({ id, wishKg }) => [keyOf({ crop: id }), wishKg ?? null] as const,
      ),
      ...(garden?.plantings ?? []).map(
        ({ id, count }) => [keyOf({ planting: id }), count] as const,
      ),
    ]);
  });

  private readonly undoAt = computed(() =>
    this.waiting().size === 0 ? (this.last()?.undoAt ?? null) : null,
  );
  // The crop at which the last change can be undone now, its wish or a planting taken away, or null.
  readonly undoable = computed(() => {
    const place = this.undoAt();
    return place !== null && 'crop' in place ? place.crop : null;
  });
  // The planting whose roots can be undone now, or null.
  readonly undoablePlanting = computed(() => {
    const place = this.undoAt();
    return place !== null && 'planting' in place ? place.planting : null;
  });

  constructor() {
    this.writes.pipe(concatMap((write) => write())).subscribe();
    this.data.readings.subscribe(() => this.take());
  }

  // How much is wanted of a crop, with the changes that the garden here does not have yet.
  wishOf(crop: string): number | null {
    return this.amountOf({ crop });
  }

  // How many roots a planting has, in the same way. Null when it is taken away.
  rootsOf(planting: string): number | null {
    return this.amountOf({ planting });
  }

  // How many it had last on this page, for a planting that is taken away. Null when nobody knows.
  rootsBeforeRemoval(planting: string): number | null {
    return this.rootsBefore().get(planting) ?? null;
  }

  // What the row of a crop has to say about its last change, or null.
  wordsOf(crop: string): string | null {
    return this.wordsAt({ crop });
  }

  wordsOfPlanting(planting: string): string | null {
    return this.wordsAt({ planting });
  }

  // Shown at once.
  setWish(crop: string, kg: number | null): void {
    const address = `/api/crops/${encodeURIComponent(crop)}/wish`;
    const place = { crop };
    this.change({ place, amount: kg, undoAt: place }, this.http.put<Saved>(address, { kg }));
  }

  // The number shows at once, and what follows from it with the next reading.
  setRoots(planting: string, count: number): void {
    const address = `/api/plantings/${encodeURIComponent(planting)}/count`;
    const place = { planting };
    this.change({ place, amount: count, undoAt: place }, this.http.put<Saved>(address, { count }));
  }

  removePlanting(planting: string, crop: string): void {
    const address = `/api/plantings/${encodeURIComponent(planting)}`;
    // The server takes no change of the garden without this type.
    const headers = { 'Content-Type': 'application/json' };
    const roots = this.rootsOf(planting);
    if (roots !== null) {
      set(this.rootsBefore, planting, roots);
    }
    this.change(
      { place: { planting }, amount: null, undoAt: { crop } },
      this.http.delete<Saved>(address, { headers }),
    );
  }

  undo(): void {
    const change = this.last();
    if (change === null || this.undoAt() === null) {
      return;
    }
    const { place, undoAt } = change;
    const waiting = { place, amount: this.amountOf(place), undoAt };
    // It would hide what comes of the undo.
    remove(this.failures, keyOf(undoAt));
    this.begin(waiting);
    this.writes.next(() => this.takeBack(change, waiting));
  }

  private amountOf(place: Place): Amount {
    const key = keyOf(place);
    const shown = this.waiting().get(key) ?? this.staysAt(key);
    return shown === null ? this.savedAt(key) : shown.amount;
  }

  private staysAt(key: string): VainUndo['stays'] {
    const all = [...this.vainUndos().values()].map(({ stays }) => stays);
    return all.find((stays) => stays !== null && keyOf(stays.place) === key) ?? null;
  }

  private wordsAt(place: Place): string | null {
    const key = keyOf(place);
    const failure = this.failures().get(key);
    if (failure !== undefined && failure.wanted !== this.savedAt(key)) {
      return failure.words;
    }
    return this.vainUndos().get(key)?.words ?? null;
  }

  private change(waiting: Waiting, request: Observable<Saved>): void {
    this.begin(waiting);
    this.writes.next(() => this.write(waiting, request));
  }

  // What the place says of an older write would hide what comes of this one, and the words of an older
  // undo would stand beside its „Върни“.
  private begin(waiting: Waiting): void {
    const key = keyOf(waiting.place);
    remove(this.failures, key);
    this.forgetVainUndos(waiting);
    set(this.waiting, key, waiting);
  }

  private write(waiting: Waiting, request: Observable<Saved>): Observable<void> {
    const { place, amount, undoAt } = waiting;
    const versionBefore = this.data.version();
    return this.answerTo(request).pipe(
      map((answer) => {
        // An undo may have been in vain while this write waited for its turn. The place tells the newer
        // answer, but it does not tell a failure with one more write behind it.
        if (answer !== null && 'text' in answer) {
          if (this.isLast(waiting)) {
            remove(this.vainUndos, keyOf(place));
            this.fail(waiting, answer, versionBefore);
          }
          this.data.readAfterWrite();
        } else if (answer === null) {
          this.forgetVainUndos(waiting);
          // The next reading is asked for after this answer, so any number will do.
          set(this.kept, keyOf(place), { amount, number: 0 });
          this.data.readAfterWrite();
        } else {
          this.forgetVainUndos(waiting);
          this.keep(place, amount, answer.number);
          this.last.set({ place, undoAt, number: answer.number });
        }
        this.end(waiting);
      }),
    );
  }

  // The answer to a write can be lost on its way back although it is written. A refusal with a text
  // tells that it is not.
  private fail({ place, amount }: Waiting, { text }: Refused, versionBefore: number): void {
    const key = keyOf(place);
    const failure = {
      words: text ?? NOT_SAVED,
      wanted: amount,
      changeBefore: text === null ? (this.last()?.number ?? null) : null,
    };
    // Only a reading since the request tells this. An older one may be of before the last failure.
    if (this.data.version() > versionBefore && this.savedAt(key) === amount) {
      this.forgetChangeBefore(failure);
    } else {
      set(this.failures, key, failure);
    }
  }

  private takeBack(change: LastChange, waiting: Waiting): Observable<void> {
    const { place, undoAt, number } = change;
    const address = `/api/changes/${number}/undo`;
    return this.answerTo(this.http.post<Undone>(address, undoAt)).pipe(
      map((answer) => {
        if (!('text' in answer)) {
          this.last.set(null);
          this.keep(undoAt, answer.wishKg ?? answer.count ?? null, answer.number);
        } else if (answer.text === null) {
          // What was written at the place meanwhile stands over what is saved. The change is still the
          // last one, unless a reading has told otherwise meanwhile.
          const stays = this.isLast(waiting) ? { place, amount: waiting.amount } : null;
          set(this.vainUndos, keyOf(undoAt), { words: NOT_UNDONE, stays });
        } else {
          set(this.vainUndos, keyOf(undoAt), { words: answer.text, stays: null });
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
      remove(this.waiting, keyOf(waiting.place));
    }
  }

  private isLast(waiting: Waiting): boolean {
    return this.waiting().get(keyOf(waiting.place)) === waiting;
  }

  private forgetVainUndos({ place, undoAt }: Waiting): void {
    remove(this.vainUndos, keyOf(place));
    remove(this.vainUndos, keyOf(undoAt));
  }

  private savedAt(key: string): Amount {
    const kept = this.kept().get(key);
    return kept === undefined ? (this.amountsRead().get(key) ?? null) : kept.amount;
  }

  private keep(place: Place, amount: Amount, number: number): void {
    if (this.data.version() < number) {
      set(this.kept, keyOf(place), { amount, number });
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
    for (const [key, failure] of this.failures()) {
      if (this.savedAt(key) === failure.wanted) {
        remove(this.failures, key);
        this.forgetChangeBefore(failure);
      } else {
        // This reading was asked for after the failure, so whoever writes the same later is somebody
        // else.
        set(this.failures, key, { ...failure, changeBefore: null });
      }
    }
    for (const [key, { stays }] of this.vainUndos()) {
      if (stays !== null && this.savedAt(keyOf(stays.place)) !== stays.amount) {
        remove(this.vainUndos, key);
      }
    }
  }

  // A failed change was written after all. The change before it is not the last one then, and the number
  // of this one is not known.
  private forgetChangeBefore({ changeBefore }: Failure): void {
    const version = this.data.version();
    this.last.update((last) =>
      last !== null && last.number === changeBefore && last.number < version ? null : last,
    );
  }
}

// By the kind too, because a crop and a planting may have one id.
const keyOf = (place: Place): string =>
  'crop' in place ? `crop/${place.crop}` : `planting/${place.planting}`;

// The text of the server when it refuses a change or an undo for good. A bad request has one when there
// can be no more roots than the planting has.
function refusalOf(error: unknown): string | null {
  if (!(error instanceof HttpErrorResponse) || ![400, 409].includes(error.status)) {
    return null;
  }
  const text = (error.error as { text?: unknown } | null)?.text;
  return typeof text === 'string' ? text : null;
}
