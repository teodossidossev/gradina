// `interrupted`: the server that asked is gone, so no answer will come.
export type QuestionState = 'waiting' | 'answered' | 'failed' | 'interrupted';

export interface ChatQuestion {
  // Grows with every question.
  number: number;
  // When it was asked, as ISO 8601 in UTC.
  at: string;
  question: string;
  state: QuestionState;
  // Markdown, or null while there is none.
  answer: string | null;
  // Whether the assistant has begun a new conversation with it and does not know the answers before.
  newConversation: boolean;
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
