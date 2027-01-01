// The programs that can answer. The setting of the site chooses one of them.
export type Assistant = 'codex' | 'claude';

// `interrupted`: the server that asked is gone, so no answer will come.
export type QuestionState = 'waiting' | 'answered' | 'failed' | 'interrupted';

// `missing`: the program is not on the computer of the site. `login` and `limit`: what it has of either
// has ended.
export type FailureReason = 'missing' | 'login' | 'limit' | 'other';

// A change of the garden that the assistant has made for a question.
export interface ChatChange {
  number: number;
  summary: string;
  // Whether another change has taken it back.
  undone: boolean;
}

export interface ChatQuestion {
  // Grows with every question.
  number: number;
  // When it was asked, as ISO 8601 in UTC.
  at: string;
  question: string;
  // The id of the entry of the journal that the question is about. Left out when it is about none. The
  // garden may not have the entry any more.
  entry?: string;
  // The one that was asked, which need not be the one that the site asks now.
  assistant: Assistant;
  state: QuestionState;
  // Markdown, or null while there is none.
  answer: string | null;
  // Whether the assistant has begun a new conversation with it and does not know the answers before.
  newConversation: boolean;
  // In the order in which they were made, also when there is no answer.
  changes: ChatChange[];
  // Why there is no answer, or null when it has not failed.
  reason: FailureReason | null;
}

// What `GET /api/chat` answers.
export interface Conversation {
  // The last ones, the oldest first.
  questions: ChatQuestion[];
  // Whether this visitor may ask.
  owner: boolean;
}

export const QUESTIONS_TOLD = 50;
export const LONGEST_QUESTION = 2000;

export type CheckedQuestion =
  { question: string; problem: null } | { question: null; problem: 'empty' | 'too_long' };

// The words as they are sent and kept, or why they cannot be.
export function checkQuestion(text: string): CheckedQuestion {
  const question = text.trim();
  if (question.length === 0) {
    return { question: null, problem: 'empty' };
  }
  return question.length > LONGEST_QUESTION
    ? { question: null, problem: 'too_long' }
    : { question, problem: null };
}
