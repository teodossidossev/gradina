import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { computed, DestroyRef, DOCUMENT, inject, Injectable, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { timeout, type Subscription } from 'rxjs';
import { QUESTIONS_TOLD, type ChatQuestion, type Conversation } from '../../../shared/chat.ts';
import { ANSWER_WITHIN_MS, GardenData } from '../garden/garden-data';

const READ_AGAIN_MS = 2000;

// The answers after which it is sure that the question was not kept.
const REFUSALS = [
  'forbidden',
  'too_large',
  'bad_request',
  'closing',
  'no_garden',
  'no_entry',
  'busy',
];

const NOT_UNDONE = 'Не се върна. Опитай пак.';

// `failed` says nothing about the conversation: one that was read before is still there.
export type ChatState = 'loading' | 'ready' | 'failed';

interface Sending {
  question: string;
  // The number of the last question that the page had when it sent this one.
  newestBefore: number;
  onKept: () => void;
}

// The conversation for as long as its page is open.
@Injectable()
export class ChatData {
  private readonly http = inject(HttpClient);
  private readonly garden = inject(GardenData);

  // While a question waits, most readings bring nothing new, and then nothing on the page works.
  private readonly latest = signal<ChatQuestion[] | null>(null, {
    equal: (one, other) => JSON.stringify(one) === JSON.stringify(other),
  });
  private readonly present = signal<ChatState>('loading');
  private readonly visitorIsOwner = signal(false);
  private readonly isSending = signal(false);
  private readonly isUnsent = signal(false);
  // Whether a question may wait on the server that the page has not read yet: another one after the
  // refusal `busy`, or its own after a sending without an answer. A reading tells.
  private readonly mayWait = signal(false);
  // The sending without an answer.
  private unsure: Sending | null = null;
  // The undos from here by the number of their change: null while one waits for its answer, and then
  // why it was in vain. Not with the questions, because every reading brings those anew.
  private readonly undos = signal<ReadonlyMap<number, string | null>>(new Map());
  // The version of the garden after which the conversation was read last.
  private gardenVersion = this.garden.version();
  private reading?: Subscription;
  private nextReading?: ReturnType<typeof setTimeout>;
  private isLeft = false;

  // Null until it was read for the first time.
  readonly questions = this.latest.asReadonly();
  readonly state = this.present.asReadonly();
  readonly isOwner = this.visitorIsOwner.asReadonly();
  // Whether the last question from here has to be sent again, as far as the page knows.
  readonly unsent = this.isUnsent.asReadonly();
  private readonly isWaiting = computed(
    () => this.latest()?.some(({ state }) => state === 'waiting') ?? false,
  );
  // Whether no question can be sent now.
  readonly isBusy = computed(() => this.isSending() || this.isWaiting() || this.mayWait());

  constructor() {
    const document = inject(DOCUMENT);
    const readWhenVisible = (): void => {
      if (document.visibilityState === 'visible') {
        this.read();
      }
    };
    document.addEventListener('visibilitychange', readWhenVisible);
    // A question that is on its way is not taken back.
    inject(DestroyRef).onDestroy(() => {
      this.isLeft = true;
      document.removeEventListener('visibilitychange', readWhenVisible);
      this.stopReading();
    });
    // A change from elsewhere may have taken back one of the changes that stand here.
    this.garden.readings.pipe(takeUntilDestroyed()).subscribe(() => {
      const version = this.garden.version();
      if (version !== this.gardenVersion) {
        this.gardenVersion = version;
        this.read();
      }
    });
    this.read();
  }

  read(): void {
    // An older answer that comes late must not cover a newer one.
    this.stopReading();
    if (this.present() === 'failed' && this.latest() === null) {
      this.present.set('loading');
    }
    this.reading = this.http
      .get<Conversation>('/api/chat')
      .pipe(timeout(ANSWER_WITHIN_MS))
      .subscribe({
        next: ({ questions, owner }) => {
          this.latest.set(questions);
          this.visitorIsOwner.set(owner);
          this.present.set('ready');
          this.mayWait.set(false);
          this.forgetVainUndos(questions);
          this.becomeSure(questions);
          this.readLater();
        },
        error: () => {
          this.present.set('failed');
          if (this.unsure !== null) {
            // The next reading that succeeds may still find the question.
            this.isUnsent.set(true);
          }
          this.readLater();
        },
      });
  }

  // The entry is the id of the one that the question is about, or undefined, which is not sent. `onKept`
  // is called when the server has the question, and never when it has not.
  ask(question: string, entry: string | undefined, onKept: () => void): void {
    if (this.isBusy()) {
      return;
    }
    const newestBefore = this.latest()?.at(-1)?.number ?? 0;
    const sending = { question, newestBefore, onKept };
    this.isUnsent.set(false);
    this.isSending.set(true);
    this.http
      .post<Partial<ChatQuestion> | null>('/api/chat', { question, entry })
      .pipe(timeout(ANSWER_WITHIN_MS))
      .subscribe({
        next: (kept) => {
          if (this.isLeft) {
            return;
          }
          // An empty answer says as little about the question as none.
          if (isQuestion(kept)) {
            this.keep(kept, sending);
          } else {
            this.fail(null, sending);
          }
        },
        error: (error: unknown) => this.isLeft || this.fail(refusalOf(error), sending),
      });
  }

  isUndoing(change: number): boolean {
    return this.undos().get(change) === null;
  }

  // Why the last undo of this change from here was in vain, or null.
  wordsOfUndo(change: number): string | null {
    return this.undos().get(change) ?? null;
  }

  undo(change: number): void {
    if (this.isUndoing(change)) {
      return;
    }
    this.undos.update((undos) => new Map([...undos, [change, null]]));
    this.http
      .post(`/api/changes/${change}/undo`, {})
      .pipe(timeout(ANSWER_WITHIN_MS))
      .subscribe({
        next: () => {
          this.markUndone(change);
          this.endUndo(change, null);
        },
        error: (error: unknown) => this.endUndo(change, textOf(error) ?? NOT_UNDONE),
      });
  }

  // At once, because the reading that follows takes a while and may fail.
  private markUndone(number: number): void {
    this.latest.update(
      (questions) =>
        questions?.map((question) => ({
          ...question,
          changes: question.changes.map((change) =>
            change.number === number ? { ...change, undone: true } : change,
          ),
        })) ?? null,
    );
  }

  private endUndo(change: number, vain: string | null): void {
    this.undos.update((undos) => {
      const others = [...undos].filter(([number]) => number !== change);
      return new Map(vain === null ? others : [...others, [change, vain]]);
    });
    if (!this.isLeft) {
      this.read();
    }
  }

  // Of the changes that are taken back after all, by somebody else or by an undo whose answer was lost.
  private forgetVainUndos(questions: ChatQuestion[]): void {
    const undone = new Set(
      questions
        .flatMap(({ changes }) => changes.filter((one) => one.undone))
        .map((one) => one.number),
    );
    this.undos.update(
      (undos) =>
        new Map([...undos].filter(([change, vain]) => vain === null || !undone.has(change))),
    );
  }

  private keep(kept: ChatQuestion, { onKept }: Sending): void {
    // A reading that was asked for before may not have the question.
    this.stopReading();
    this.latest.update((questions) => {
      const known = questions ?? [];
      return known.some(({ number }) => number === kept.number)
        ? known
        : [...known, kept].slice(-QUESTIONS_TOLD);
    });
    this.isSending.set(false);
    onKept();
    this.readLater();
  }

  private fail(refusal: string | null, sending: Sending): void {
    this.isSending.set(false);
    if (refusal === null || refusal === 'busy') {
      this.unsure = refusal === null ? sending : null;
      this.mayWait.set(true);
      this.read();
    } else if (refusal === 'no_garden') {
      this.garden.read();
    } else {
      this.isUnsent.set(true);
    }
  }

  private becomeSure(questions: ChatQuestion[]): void {
    if (this.unsure === null) {
      return;
    }
    const { question, newestBefore, onKept } = this.unsure;
    const newest = questions.at(-1);
    const isKept =
      newest !== undefined && newest.number > newestBefore && newest.question === question;
    this.unsure = null;
    this.isUnsent.set(!isKept);
    if (isKept) {
      onKept();
    }
  }

  private readLater(): void {
    if (this.isWaiting() || this.mayWait()) {
      this.nextReading = setTimeout(() => this.read(), READ_AGAIN_MS);
    }
  }

  private stopReading(): void {
    clearTimeout(this.nextReading);
    this.reading?.unsubscribe();
  }
}

function isQuestion(kept: Partial<ChatQuestion> | null): kept is ChatQuestion {
  return typeof kept?.number === 'number';
}

// Why the server refuses an undo, in its words for the page, or null when it has none.
function textOf(error: unknown): string | null {
  const answer: unknown = error instanceof HttpErrorResponse ? error.error : null;
  const text = (answer as { text?: unknown } | null)?.text;
  return typeof text === 'string' ? text : null;
}

// Null when the answer does not tell whether the question was kept, or when none has come.
function refusalOf(error: unknown): string | null {
  const answer: unknown = error instanceof HttpErrorResponse ? error.error : null;
  const code = (answer as { error?: unknown } | null)?.error;
  return REFUSALS.find((one) => one === code) ?? null;
}
