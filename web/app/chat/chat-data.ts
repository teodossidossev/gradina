import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { computed, DestroyRef, DOCUMENT, inject, Injectable, signal } from '@angular/core';
import { timeout, type Subscription } from 'rxjs';
import { QUESTIONS_TOLD, type ChatQuestion, type Conversation } from '../../../shared/chat.ts';
import { ANSWER_WITHIN_MS, GardenData } from '../garden/garden-data';

const READ_AGAIN_MS = 2000;

// The answers after which it is sure that the question was not kept.
const REFUSALS = ['forbidden', 'too_large', 'bad_request', 'closing', 'no_garden', 'busy'];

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

  // `onKept` is called when the server has the question, and never when it has not.
  ask(question: string, onKept: () => void): void {
    if (this.isBusy()) {
      return;
    }
    const newestBefore = this.latest()?.at(-1)?.number ?? 0;
    const sending = { question, newestBefore, onKept };
    this.isUnsent.set(false);
    this.isSending.set(true);
    this.http
      .post<Partial<ChatQuestion> | null>('/api/chat', { question })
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

// Null when the answer does not tell whether the question was kept, or when none has come.
function refusalOf(error: unknown): string | null {
  const answer: unknown = error instanceof HttpErrorResponse ? error.error : null;
  const code = (answer as { error?: unknown } | null)?.error;
  return REFUSALS.find((one) => one === code) ?? null;
}
