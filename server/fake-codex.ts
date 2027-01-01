// Stands in the place of Codex in the tests: `node fake-codex.ts <journal> <arguments of codex>`. It
// writes each of its starts, each process that it leaves behind and each tool that it has called into
// the journal and prints the events of Codex. How it ends is told by a word in brackets in the question,
// such as `[hang]`. Without one it answers. Only the plays of `CALLS` call the tools of the garden, at
// the address that the site has given, and then go on.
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

export interface Called {
  tool: string;
  isRefused: boolean;
}

const LOST = 'thread/resume failed: No Rollout Found for thread id';
const ADDRESS = 'mcp_servers.gradina.url=';

const [journal = '', ...args] = process.argv.slice(2);
const isResumed = args[1] === 'resume';
const text = args.at(-1) ?? '';
const question = text.slice(text.indexOf('\n\n') + 2);
const [, play = '', words = ''] = /\[([\w-]+)\]\s*(.*)/s.exec(question) ?? [];

const changeOf = (summary: string, operation: object, more: object = {}) => ({
  name: 'change_garden',
  arguments: { summary, operations: [operation], ...more },
});
const renamed = (name: string): object => ({ do: 'garden', fields: { name } });
const RENAMING = changeOf('Ново име.', renamed('Нова градина'));

const CALLS: Record<string, { name: string; arguments: Record<string, unknown> }[]> = {
  change: [RENAMING],
  'change-twice': [RENAMING, changeOf('Друго име.', renamed('Друга градина'))],
  'change-failed': [RENAMING],
  'change-hang': [RENAMING],
  // The number of the change stands after the brackets.
  undo: [{ name: 'undo_change', arguments: { number: Number(words) } }],
  try: [changeOf('Ново име.', renamed('Нова градина'), { try_only: true })],
  refused: [changeOf('Без леха.', { do: 'remove', list: 'beds', id: 'no-such-bed' })],
  tick: [{ name: 'tick_work', arguments: { work: 'thyme:plant', done: true } }],
};

const note = (entry: Start | LeftBehind | Called): void =>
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

function fail(complaint: string): void {
  console.error(complaint);
  process.exitCode = 1;
}

function failTurn(message: string): void {
  print({ type: 'turn.failed', error: { message } });
  process.exitCode = 1;
}

async function callTools(calls: (typeof CALLS)[string]): Promise<void> {
  // Only here, because it takes a while and most plays do not need it.
  const { Client, StreamableHTTPClientTransport } = await import('@modelcontextprotocol/client');
  const setting = args.find((arg) => arg.startsWith(ADDRESS)) ?? '';
  // A text of TOML without anything special in it is one of JSON too.
  const address = JSON.parse(setting.slice(ADDRESS.length)) as string;
  const client = new Client({ name: 'fake-codex', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(address)));
  for (const call of calls) {
    const { isError = false } = await client.callTool(call);
    note({ tool: call.name, isRefused: isError });
  }
  await client.close();
}

note({
  pid: process.pid,
  args,
  input: readFileSync(0, 'utf8'),
  folder: process.cwd(),
  path: process.env['PATH'],
  keys: ['OPENAI_API_KEY', 'CODEX_API_KEY'].filter((name) => name in process.env),
});

const calls = CALLS[play];
if (calls !== undefined) {
  await callTools(calls);
}

switch (play) {
  case 'turn-failed':
  case 'change-failed':
    begin();
    say('Ще проверя…');
    failTurn(words || 'The model is overloaded.');
    break;
  case 'change-hang':
    begin();
    hang();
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
  case 'limit':
    // Codex tells it twice.
    begin();
    print({ type: 'error', message: "You've hit your usage limit. Try again at 18:00." });
    failTurn("You've hit your usage limit. Try again at 18:00.");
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
