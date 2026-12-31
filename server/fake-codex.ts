// Stands in the place of Codex in the tests: `node fake-codex.ts <journal> <arguments of codex>`. It
// writes each of its starts, and each process that it leaves behind, into the journal and prints the
// events of Codex. How it ends is told by a word in brackets in the question, such as `[hang]`. Without
// one it answers.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, readFileSync, writeSync } from 'node:fs';

export interface Start {
  pid: number;
  args: string[];
  input: string;
  folder: string;
  path: string | undefined;
  // The names of the variables with a key.
  keys: string[];
}

export interface LeftBehind {
  child: number | undefined;
}

const LOST = 'thread/resume failed: No Rollout Found for thread id';

const [journal = '', ...args] = process.argv.slice(2);
const isResumed = args[1] === 'resume';
const text = args.at(-1) ?? '';
const question = text.slice(text.indexOf('\n\n') + 2);
const play = /\[([\w-]+)\]/.exec(question)?.[1];

const note = (entry: Start | LeftBehind): void =>
  appendFileSync(journal, `${JSON.stringify(entry)}\n`);
const print = (event: object): void => console.log(JSON.stringify(event));
const say = (words: string): void =>
  print({ type: 'item.completed', item: { id: 'item', type: 'agent_message', text: words } });
const begin = (): void =>
  print({ type: 'thread.started', thread_id: isResumed ? args.at(-2) : randomUUID() });
const complete = (): void => print({ type: 'turn.completed', usage: { output_tokens: 1 } });

// A process that would live on and holds the output of this one open.
function leaveChild(): void {
  const { pid } = spawn(process.execPath, ['-e', 'setInterval(() => undefined, 1000)'], {
    stdio: 'inherit',
  });
  note({ child: pid });
}

const hang = (): unknown => setInterval(() => undefined, 1000);

function fail(words: string): void {
  console.error(words);
  process.exitCode = 1;
}

note({
  pid: process.pid,
  args,
  input: readFileSync(0, 'utf8'),
  folder: process.cwd(),
  path: process.env['PATH'],
  keys: ['OPENAI_API_KEY', 'CODEX_API_KEY'].filter((name) => name in process.env),
});

switch (play) {
  case 'turn-failed':
    begin();
    say('Ще проверя…');
    print({ type: 'turn.failed', error: { message: 'The model is overloaded.' } });
    process.exitCode = 1;
    break;
  case 'no-turn':
    begin();
    say('Ще проверя…');
    break;
  case 'no-message':
    begin();
    complete();
    break;
  case 'hang':
    begin();
    leaveChild();
    hang();
    break;
  case 'hang-complete':
    begin();
    say('Отговор.');
    complete();
    hang();
    break;
  case 'at-once':
    // In one write, so that the site has the answer before it can do anything else.
    writeSync(
      1,
      [
        { type: 'thread.started', thread_id: randomUUID() },
        { type: 'item.completed', item: { type: 'agent_message', text: 'Отговор.' } },
        { type: 'turn.completed' },
      ]
        .map((event) => `${JSON.stringify(event)}\n`)
        .join(''),
    );
    break;
  case 'leave-child':
    begin();
    leaveChild();
    say('Отговор.');
    complete();
    // Not by itself, because a child would keep it.
    process.exit();
    break;
  case 'login':
    fail('Not logged in. Run codex login.');
    break;
  case 'lost':
  case 'lost-hang':
    if (isResumed) {
      fail(`Error: ${LOST}`);
    } else if (play === 'lost-hang') {
      begin();
      hang();
    } else {
      begin();
      say('Отговор.');
      complete();
    }
    break;
  case 'lost-event':
  case 'lost-turn':
    if (isResumed) {
      print(
        play === 'lost-event'
          ? { type: 'error', message: LOST }
          : { type: 'turn.failed', error: { message: LOST } },
      );
      process.exitCode = 1;
    } else {
      begin();
      say('Отговор.');
      complete();
    }
    break;
  case 'lost-always':
    fail(LOST);
    break;
  case 'lost-late':
    begin();
    print({ type: 'turn.failed', error: { message: LOST } });
    process.exitCode = 1;
    break;
  default:
    begin();
    console.log('not an event');
    print({ type: 'turn.started' });
    print({ type: 'something.new', item: null });
    say('Ще проверя…');
    print({ type: 'item.completed', item: { id: 'tool', type: 'mcp_tool_call' } });
    // The line separator U+2028, which JSON may have as it is.
    say(`Отговор на:${String.fromCodePoint(0x2028)}${question}`);
    complete();
}
