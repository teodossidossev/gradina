import {
  afterRenderEffect,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  signal,
  viewChildren,
  ViewEncapsulation,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import {
  checkQuestion,
  LONGEST_QUESTION,
  QUESTIONS_TOLD,
  type Assistant,
  type ChatQuestion,
  type FailureReason,
  type QuestionState,
} from '../../../shared/chat.ts';
import { GardenData } from '../garden/garden-data';
import { dayInYear, MONTHS, TODAY } from '../garden/words';
import { partsOf } from '../notes/markdown';
import { SiteNav } from '../site-nav';
import { ChatData } from './chat-data';

const FAILED = 'Помощникът не успя да отговори.';
const FAILURES: Record<Assistant, Record<FailureReason, string>> = {
  codex: {
    missing: 'Програмата Codex липсва на компютъра, на който върви сайтът.',
    login:
      'Входът на Codex е изтекъл. На компютъра, на който върви сайтът, отвори терминал и напиши codex login.',
    limit: 'Лимитът на Codex свърши. Попитай пак, когато се поднови.',
    other: FAILED,
  },
  claude: {
    missing: 'Програмата Claude липсва на компютъра, на който върви сайтът.',
    login:
      'Входът на Claude е изтекъл. На компютъра, на който върви сайтът, отвори терминал, напиши claude и после /login.',
    limit: 'Лимитът на Claude свърши. Попитай пак, когато се поднови.',
    other: FAILED,
  },
};
const WORDS: Record<Exclude<QuestionState, 'answered' | 'failed'>, string> = {
  waiting: 'Мисли…',
  interrupted: 'Сайтът се рестартира, преди да дойде отговорът.',
};
const ANSWER_HAS_COME = 'Отговорът дойде.';

// The questions to the assistant with their answers, and for an owner the field of the next one.
@Component({
  selector: 'app-chat-page',
  imports: [SiteNav],
  providers: [ChatData],
  templateUrl: './chat-page.html',
  styleUrls: ['../notes/markdown.css', './chat-page.css'],
  // What comes through `[innerHTML]` has none of the attributes that Angular's own scopes need.
  encapsulation: ViewEncapsulation.None,
})
export class ChatPage {
  private readonly router = inject(Router);
  private readonly garden = inject(GardenData);
  private readonly data = inject(ChatData);
  private readonly askToday = inject(TODAY);

  private readonly query = toSignal(inject(ActivatedRoute).queryParamMap, { requireSync: true });
  // Where the reader stood on the map.
  protected readonly position = computed(() => ({
    day: this.query().get('day'),
    bed: this.query().get('bed'),
  }));
  private readonly address = computed(() => {
    this.query();
    return this.router.url.split('#', 1)[0] ?? '';
  });

  protected readonly state = this.data.state;
  protected readonly isOwner = this.data.isOwner;
  protected readonly isBusy = this.data.isBusy;
  protected readonly unsent = this.data.unsent;
  protected readonly hasNoGarden = computed(() => this.garden.state() === 'absent');
  protected readonly canAsk = computed(() => this.isOwner() && !this.hasNoGarden());
  protected readonly isEmpty = computed(() => this.data.questions()?.length === 0);

  protected readonly exchanges = computed(() => {
    const questions = this.data.questions() ?? [];
    const year = this.askToday().slice(0, 4);
    return questions.map((one, index) => ({
      number: one.number,
      question: one.question,
      at: one.at,
      asked: momentWords(new Date(one.at), year),
      newConversation: one.newConversation,
      words: wordsFor(one),
      parts: one.answer === null ? [] : partsBelow(one.answer, this.address()),
      changes: one.changes,
      isRepeatable:
        index === questions.length - 1 && (one.state === 'failed' || one.state === 'interrupted'),
    }));
  });

  protected readonly draft = signal('');
  protected readonly problem = computed(() => checkQuestion(this.draft()).problem);

  protected readonly longest = LONGEST_QUESTION;
  protected readonly mostTold = QUESTIONS_TOLD;

  // What a screen reader is told when a question that waited does so no more. With its number, because
  // the same words of the next question are news only in an element of their own.
  protected readonly news = signal<{ number: number; words: string }[]>([]);
  // The number of the question whose end is still to be told.
  private waited: number | null = null;
  private readonly rows = viewChildren<ElementRef<HTMLElement>>('row');
  // Whether a question from this page has just been kept.
  private readonly isJustAsked = signal(false);

  constructor() {
    effect(() => {
      const questions = this.data.questions() ?? [];
      const ended = questions.find(
        ({ number, state }) => number === this.waited && state !== 'waiting',
      );
      if (ended !== undefined) {
        this.news.set([{ number: ended.number, words: wordsFor(ended) ?? ANSWER_HAS_COME }]);
      }
      this.waited = questions.find(({ state }) => state === 'waiting')?.number ?? null;
    });
    let isOpened = false;
    const left = inject(DestroyRef);
    afterRenderEffect(() => {
      const isJustAsked = this.isJustAsked();
      if (this.data.questions() === null || (isOpened && !isJustAsked)) {
        return;
      }
      isOpened = true;
      this.isJustAsked.set(false);
      goToEnd();
      // The letters of the site may come only now, and be of another height than those before them.
      void document.fonts?.ready.then(() => left.destroyed || goToEnd());
      if (isJustAsked && isFocusLost()) {
        this.rows().at(-1)?.nativeElement.focus({ preventScroll: true });
      }
    });
  }

  protected write(event: Event): void {
    this.draft.set((event.target as HTMLTextAreaElement).value);
  }

  protected press(event: KeyboardEvent): void {
    // While a word is composed, Enter only chooses it.
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      this.send(event);
    }
  }

  protected send(event: Event): void {
    event.preventDefault();
    const text = this.draft();
    const { question } = checkQuestion(text);
    if (question !== null) {
      this.ask(question, () => this.draft.update((now) => (now === text ? '' : now)));
    }
  }

  protected askAgain(question: string): void {
    this.ask(question, () => undefined);
  }

  private ask(question: string, onKept: () => void): void {
    this.data.ask(question, () => {
      onKept();
      this.news.set([]);
      // After a sending without an answer the page may see the question only when it has its own.
      this.waited = this.data.questions()?.at(-1)?.number ?? null;
      this.isJustAsked.set(true);
    });
  }

  protected isUndoing(change: number): boolean {
    return this.data.isUndoing(change);
  }

  protected wordsOfUndo(change: number): string | null {
    return this.data.wordsOfUndo(change);
  }

  protected undo(change: number, event: Event): void {
    // The button goes away, and the keyboard has to stay at its change.
    (event.target as HTMLElement).closest('li')?.focus();
    this.data.undo(change);
  }

  protected readAgain(): void {
    this.data.read();
  }
}

// What stands in the place of an answer, or null when there is one.
function wordsFor({ state, assistant, reason }: ChatQuestion): string | null {
  if (state === 'answered') {
    return null;
  }
  return state === 'failed' ? FAILURES[assistant][reason ?? 'other'] : WORDS[state];
}

// The day and the hour of the reader's own clock: „28 юни, 14:20“.
function momentWords(moment: Date, year: string): string {
  const two = (number: number): string => String(number).padStart(2, '0');
  const day = `${moment.getFullYear()}-${two(moment.getMonth() + 1)}-${two(moment.getDate())}`;
  return `${dayInYear(day, year, MONTHS)}, ${two(moment.getHours())}:${two(moment.getMinutes())}`;
}

const goToEnd = (): void =>
  window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });

// Whether the button that had the focus is gone or cannot be pressed any more.
const isFocusLost = (): boolean =>
  document.activeElement === null || document.activeElement.matches('body, :disabled');

// The parts of an answer with their headings below the question, which is an `h2`, and below the title
// of the part, which is an `h3`.
function partsBelow(answer: string, address: string) {
  return partsOf(answer, address).map(({ id, title, html }) => ({
    id,
    title,
    html: lowered(html, title === null ? 3 : 4),
  }));
}

// `partsOf` writes no other `<` than those of its tags, so a text cannot be taken for a heading.
function lowered(html: string, highest: number): string {
  return html.replace(/(<\/?h)([2-6])>/g, (_, tag: string, level: string) => {
    const below = Math.min(Math.max(Number(level) + 1, highest), 6);
    return `${tag}${below}>`;
  });
}
