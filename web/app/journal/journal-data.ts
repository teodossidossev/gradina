import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, inject, Injectable, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { merge, take, timeout, type Observable } from 'rxjs';
import type { JournalEntry } from '../../../shared/garden.ts';
import { ANSWER_WITHIN_MS, GardenData } from '../garden/garden-data';

const NOT_UNDONE = 'Не се върна. Опитай пак.';

// What a correction may change.
export type EntryFields = Omit<JournalEntry, 'id'>;

// Gets the id of the entry once the write is over, or null when it was not kept.
export type OnOver = (id: string | null) => void;

interface Removed {
  entry: JournalEntry;
  // The ids of those that were added before it. The garden no longer tells its place among those of
  // its day. They are of every day, because one may be moved to its day later.
  older: ReadonlySet<string>;
}

// The last change of this page, which can be taken back.
interface LastChange {
  number: number;
  id: string;
  // What it took away, or null.
  removed: Removed | null;
  // Why it was not taken back, or null.
  words: string | null;
}

// The writes in the journal, one at a time. A write is over when the garden is read again after its
// answer, or could not be. One that is asked for before that does nothing.
@Injectable()
export class JournalData {
  private readonly http = inject(HttpClient);
  private readonly data = inject(GardenData);
  private readonly left = inject(DestroyRef);

  private readonly isWriting = signal(false);
  private readonly lastChange = signal<LastChange | null>(null);
  private readonly isReadingLate = signal(false);

  readonly isBusy = this.isWriting.asReadonly();
  readonly last = this.lastChange.asReadonly();
  // Whether the garden did not come in time after a write, and has not come since. `GardenData` sets
  // no time for an answer, so its state does not tell of that.
  readonly isLate = this.isReadingLate.asReadonly();

  constructor() {
    this.data.readings.pipe(takeUntilDestroyed()).subscribe(() => this.isReadingLate.set(false));
  }

  add(fields: Omit<EntryFields, 'treatment'>, onOver: OnOver): void {
    const request = this.http.post<{ number: number; id: string }>('/api/journal', fields);
    this.send(request, onOver, ({ number, id }) => {
      this.lastChange.set({ number, id, removed: null, words: null });
      return id;
    });
  }

  correct(id: string, fields: Partial<EntryFields>, onOver: OnOver): void {
    const request = this.http.patch<{ number: number } | null>(addressOf(id), fields);
    this.send(request, onOver, (change) => {
      // Null when the server had the same already.
      if (change !== null) {
        this.lastChange.set({ number: change.number, id, removed: null, words: null });
      }
      return id;
    });
  }

  remove(entry: JournalEntry, onOver: OnOver): void {
    const { id } = entry;
    const removed = { entry, older: this.olderThan(entry) };
    // The server takes no change of the garden without this type.
    const headers = { 'Content-Type': 'application/json' };
    const request = this.http.delete<{ number: number }>(addressOf(id), { headers });
    this.send(request, onOver, ({ number }) => {
      this.lastChange.set({ number, id, removed, words: null });
      return id;
    });
  }

  undo(onOver: OnOver): void {
    const last = this.lastChange();
    if (last === null) {
      return;
    }
    const tell = (words: string | null): void => this.lastChange.set({ ...last, words });
    tell(null);
    this.send(
      this.http.post(`/api/changes/${last.number}/undo`, {}),
      onOver,
      () => {
        this.lastChange.set(null);
        return last.id;
      },
      (error) => tell(textOf(error) ?? NOT_UNDONE),
    );
  }

  // `onKept` gives the id of the entry.
  private send<Answer>(
    request: Observable<Answer>,
    onOver: OnOver,
    onKept: (answer: Answer) => string,
    onRefused?: (error: unknown) => void,
  ): void {
    if (this.isWriting()) {
      return;
    }
    this.isWriting.set(true);
    const end = (id: string | null): void => {
      this.isWriting.set(false);
      if (!this.left.destroyed) {
        onOver(id);
      }
    };
    request.pipe(timeout(ANSWER_WITHIN_MS)).subscribe({
      next: (answer) => this.readThen(() => end(onKept(answer))),
      error: (error: unknown) => {
        const refuse = (): void => {
          onRefused?.(error);
          end(null);
        };
        // Where no answer comes, a reading would only wait too.
        if (error instanceof HttpErrorResponse && error.status > 0) {
          this.readThen(refuse);
        } else {
          refuse();
        }
      },
    });
  }

  // Tells once the garden is read or could not be. No answer in time is a failure too.
  private readThen(tell: () => void): void {
    merge(this.data.readings, this.data.failedReadings)
      .pipe(take(1), timeout(ANSWER_WITHIN_MS))
      .subscribe({
        next: tell,
        error: () => {
          this.isReadingLate.set(true);
          tell();
        },
      });
    this.data.read();
  }

  private olderThan(entry: JournalEntry): ReadonlySet<string> {
    const ids = (this.data.garden()?.journal ?? []).map(({ id }) => id);
    return new Set(ids.slice(0, ids.indexOf(entry.id)));
  }
}

const addressOf = (entry: string): string => `/api/journal/${encodeURIComponent(entry)}`;

// Why the server refuses, in its words for the page, or null when it has none.
function textOf(error: unknown): string | null {
  const answer: unknown = error instanceof HttpErrorResponse ? error.error : null;
  const text = (answer as { text?: unknown } | null)?.text;
  return typeof text === 'string' ? text : null;
}
