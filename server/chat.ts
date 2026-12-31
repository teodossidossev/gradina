import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { QUESTIONS_TOLD, type Assistant, type ChatQuestion } from '../shared/chat.ts';
import type { JournalEntry } from '../shared/garden.ts';
import { CLAUDE } from './claude.ts';
import { CODEX } from './codex.ts';
import { askProgram, type Program, type ProgramCall, type ProgramFailure } from './program.ts';
import type { KeptQuestion, QuestionChange, Store } from './store.ts';

export interface ChatOptions {
  // The folder of the data.
  folder: string;
  // The program that is asked, or Codex when it is left out.
  assistant?: Assistant;
  // What is started in the place of that program. Only the tests set this and the next one.
  command?: readonly string[];
  // How long an answer may take.
  withinMs?: number;
}

export type ChatRefusal = 'closing' | 'no_garden' | 'no_entry' | 'busy';

export interface GardenChat {
  // The last questions, the oldest first.
  questions(): ChatQuestion[];
  // Keeps the question and starts the assistant, without waiting for its answer. The question may be
  // about the entry of the journal with this id. The port is the one of this site.
  ask(question: string, entryId: string | undefined, port: number): ChatQuestion | ChatRefusal;
  // The number of the question that waits for its answer from this server, or null. The file alone
  // cannot tell it from one that was interrupted.
  waiting(): number | null;
  // Ends the assistant. From then on nothing is started and nothing is written.
  close(): void;
}

const ANSWER_WITHIN_MS = 3 * 60 * 1000;
const PROGRAMS: Readonly<Record<Assistant, Program>> = { codex: CODEX, claude: CLAUDE };

export function gardenChat(store: Store, options: ChatOptions): GardenChat {
  const { folder, assistant = 'codex', withinMs = ANSWER_WITHIN_MS } = options;
  // Each program is called as its assistant.
  const { command = [assistant] } = options;
  const program = PROGRAMS[assistant];
  const place = join(folder, 'assistant');
  // The number of the question that this server is asking now. The file does not have it, so whatever
  // ends the server, no question seems to wait after that.
  let waiting: number | null = null;
  // Settled once the program of the last question has ended, which may be after its answer.
  let lastProgram = Promise.resolve();
  const closing = new AbortController();

  const told = (kept: KeptQuestion, firstAnswered: number | null): ChatQuestion => {
    const { number, at, question, entry, answer, isNew } = kept;
    const state = stateOf(kept, waiting === number);
    return {
      number,
      at,
      question,
      ...(entry === undefined ? {} : { entry }),
      assistant: kept.assistant,
      state,
      answer,
      newConversation: isNew && firstAnswered !== null && firstAnswered < number,
      changes: store
        .changesNumbered(kept.changes)
        .map(({ undone, ...change }) => ({ ...change, undone: undone !== null })),
      reason: state === 'failed' ? (kept.reason ?? 'other') : null,
    };
  };

  // Nobody waits for these writes, so their errors would end the server.
  const write = (number: number, fields: QuestionChange): void => {
    if (closing.signal.aborted) {
      return;
    }
    try {
      store.changeQuestion(number, fields);
    } catch (error) {
      console.error(error);
    }
  };

  // Settled once every program of the question has ended: with null when one has told an answer.
  async function run(call: ProgramCall): Promise<ProgramFailure | null> {
    try {
      mkdirSync(place, { recursive: true, mode: 0o700 });
      const failure = await askProgram(program, call);
      if (failure === null || !failure.isLost) {
        return failure;
      }
      console.error(
        `Question ${call.number} of the chat has lost its conversation: ${failure.details}`,
      );
      if (performance.now() >= call.deadline) {
        return failure;
      }
      return await askProgram(program, { ...call, conversation: null });
    } catch (error) {
      return { reason: 'other', details: String(error), isLost: false };
    }
  }

  // Never rejects, because the next question waits for it.
  async function answer(
    { number, question }: KeptQuestion,
    entry: JournalEntry | null,
    conversation: string | null,
    port: number,
    deadline: number,
  ): Promise<void> {
    // Written whole each time, because an earlier write may have failed.
    let known: QuestionChange = {};
    const learn = (fields: QuestionChange): void => {
      known = { ...known, ...fields };
      write(number, known);
    };
    const call: ProgramCall = {
      number,
      question,
      entry,
      photos: (entry?.photos ?? []).map((name) => join(folder, 'photos', name)),
      conversation,
      port,
      folder: place,
      command,
      deadline,
      signal: closing.signal,
      // Not known before, because the program may be missing or the time may pass before its start.
      onNewStart: () => learn({ isNew: true }),
      onConversation: (id) => learn({ conversation: id }),
      onAnswer: (text) => {
        learn({ answer: text });
        waiting = null;
      },
    };
    const failure = await run(call);
    // After an answer another question may be the one that waits.
    if (failure === null || closing.signal.aborted) {
      return;
    }
    console.error(`Question ${number} of the chat has no answer: ${failure.details}`);
    learn({ failed: true, reason: failure.reason });
    waiting = null;
  }

  return {
    questions(): ChatQuestion[] {
      const firstAnswered = store.firstAnswered();
      return store.questions(QUESTIONS_TOLD).map((kept) => told(kept, firstAnswered));
    },

    ask(question, entryId, port): ChatQuestion | ChatRefusal {
      if (closing.signal.aborted) {
        return 'closing';
      }
      const { garden } = store.read();
      if (garden === null) {
        return 'no_garden';
      }
      const entry = garden.journal.find(({ id }) => id === entryId) ?? null;
      if (entry === null && entryId !== undefined) {
        return 'no_entry';
      }
      if (waiting !== null) {
        return 'busy';
      }
      // Read before the question is kept, because nothing may fail between that and the start.
      const last = store.lastConversation();
      // Neither program knows the conversations of the other one.
      const conversation = last?.assistant === assistant ? last.id : null;
      const firstAnswered = store.firstAnswered();
      const kept = store.addQuestion({ question, entry: entryId, assistant });
      waiting = kept.number;
      const deadline = performance.now() + withinMs;
      // Two programs at once could write into the same conversation.
      lastProgram = lastProgram.then(() => answer(kept, entry, conversation, port, deadline));
      return told(kept, firstAnswered);
    },

    waiting: () => waiting,

    close(): void {
      closing.abort();
      waiting = null;
    },
  };
}

function stateOf({ answer, failed }: KeptQuestion, isWaiting: boolean): ChatQuestion['state'] {
  if (answer !== null) {
    return 'answered';
  }
  if (failed) {
    return 'failed';
  }
  return isWaiting ? 'waiting' : 'interrupted';
}
