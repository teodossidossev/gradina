// Stands in the place of Claude Code in the tests: `node fake-claude.ts <journal> <arguments of claude>`.
// It writes each of its starts and each tool that it has called into the journal and prints the events
// of Claude. The question is its last argument, or stands in its input when it gets `--input-format`.
// How it ends is told by a word in brackets in the question, such as `[login]`, and what it says then
// may stand after the brackets. Without one it answers. Only `[change]` calls a tool of the garden, at
// the address that the site has given.
import { randomUUID } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import type { Called, Start } from './fake-codex.ts';

export interface ClaudeStart extends Start {
  configDir: string | undefined;
}

// The line that it reads when it is started with `--input-format`.
export interface ClaudeInput {
  message: { content: { type: string; text?: string }[] };
}

interface McpConfig {
  mcpServers: { gradina: { url: string } };
}

const LOST = 'No conversation found with session ID: made-up';
// More than the log keeps of what a program says.
const DIAGNOSTICS = '\n    at made-up (made-up.js)'.repeat(100);

const [journal = '', ...args] = process.argv.slice(2);
const isResumed = args.includes('--resume');
const session = isResumed ? args[args.indexOf('--resume') + 1] : randomUUID();
const input = readFileSync(0, 'utf8');
const text = args.includes('--input-format') ? textOf(input) : (args.at(-1) ?? '');
const question = text.slice(text.indexOf('\n\n') + 2);
const [, play = '', words = ''] = /\[([\w-]+)\]\s*(.*)/s.exec(question) ?? [];

const note = (entry: ClaudeStart | Called): void =>
  appendFileSync(journal, `${JSON.stringify(entry)}\n`);
const print = (event: object): void => console.log(JSON.stringify(event));
const begin = (): void =>
  print({ type: 'system', subtype: 'init', session_id: session, tools: ['WebSearch'] });
const say = (words: string): void =>
  print({ type: 'assistant', message: { content: [{ type: 'text', text: words }] } });
const complete = (result?: string): void =>
  print({ type: 'result', subtype: 'success', is_error: false, result });

function textOf(line: string): string {
  const { content } = (JSON.parse(line) as ClaudeInput).message;
  return content.find(({ type }) => type === 'text')?.text ?? '';
}

function fail(result?: string): void {
  print({ type: 'result', subtype: 'error_during_execution', is_error: true, result });
  process.exitCode = 1;
}

function complain(complaint: string): void {
  console.error(complaint);
  process.exitCode = 1;
}

async function changeGarden(): Promise<void> {
  // Only here, because it takes a while and most plays do not need it.
  const { Client, StreamableHTTPClientTransport } = await import('@modelcontextprotocol/client');
  const config = JSON.parse(args[args.indexOf('--mcp-config') + 1] ?? '') as McpConfig;
  const client = new Client({ name: 'fake-claude', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(config.mcpServers.gradina.url)));
  const operations = [{ do: 'garden', fields: { name: 'Нова градина' } }];
  const { isError = false } = await client.callTool({
    name: 'change_garden',
    arguments: { summary: 'Ново име.', operations },
  });
  note({ tool: 'change_garden', isRefused: isError });
  await client.close();
}

note({
  pid: process.pid,
  args,
  input,
  folder: process.cwd(),
  path: process.env['PATH'],
  keys: ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'].filter((name) => name in process.env),
  configDir: process.env['CLAUDE_CONFIG_DIR'],
});

switch (play) {
  case 'change':
    begin();
    await changeGarden();
    complete('Готово.');
    break;
  case 'no-flag':
    begin();
    print({ type: 'result', subtype: 'success', result: 'Отговор.' });
    break;
  case 'error':
    begin();
    fail(words || 'API Error: Overloaded');
    break;
  case 'error-long':
    begin();
    fail(words + DIAGNOSTICS);
    break;
  case 'error-silent':
    begin();
    fail();
    break;
  case 'login':
    // It begins also without a login.
    begin();
    say('Not logged in · Please run /login');
    fail('Not logged in · Please run /login');
    break;
  case 'limit':
    begin();
    fail("You've hit your limit · resets 3pm");
    break;
  case 'complain':
    complain(words);
    break;
  case 'complain-long':
    complain(words + DIAGNOSTICS);
    break;
  case 'no-result':
    begin();
    say(words);
    break;
  case 'empty':
    begin();
    say('Ще проверя…');
    complete(' \n');
    break;
  case 'no-text':
    begin();
    say('Ще проверя…');
    complete();
    break;
  case 'lost':
  case 'lost-result':
    if (!isResumed) {
      begin();
      complete('Отговор.');
    } else if (play === 'lost') {
      // The real one says it only beside its events.
      fail();
      complain(LOST);
    } else {
      fail(LOST.toUpperCase());
    }
    break;
  case 'lost-always':
    complain(LOST);
    break;
  case 'lost-late':
    begin();
    fail(LOST);
    break;
  default:
    print({ type: 'system', subtype: 'hook_started', session_id: 'not-this-one' });
    begin();
    console.log('not an event');
    say('Ще проверя…');
    print({ type: 'something.new', result: 'Не това.' });
    // The line separator U+2028, which JSON may have as it is.
    complete(`Отговор на:${String.fromCodePoint(0x2028)}${question}`);
}
