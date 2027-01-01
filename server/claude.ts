import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { addressFor, promptFor, type Program, type ProgramCall, type Turn } from './program.ts';

const claudeEvent = z.union([
  z.object({
    type: z.literal('system'),
    subtype: z.literal('init'),
    session_id: z.string().min(1),
  }),
  z.object({
    type: z.literal('result'),
    is_error: z.boolean().nullish(),
    result: z.string().nullish().catch(null),
  }),
]);

export const CLAUDE: Program = {
  argumentsOf,
  inputOf,
  environment: {
    // With a key each question would be paid for apart from the plan of the login.
    remove: ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'],
    // Otherwise it also writes a file beside this folder, where the service may not write.
    set: { CLAUDE_CONFIG_DIR: join(homedir(), '.claude') },
  },
  eventsOf,
  phrases: {
    lost: /no conversation found/i,
    login: /not logged in|\/login|401/i,
    limit: /usage limit|hit your limit|limit reached/i,
  },
};

function argumentsOf(call: ProgramCall): string[] {
  const { conversation, photos } = call;
  const servers = { gradina: { type: 'http', url: addressFor(call) } };
  return [
    '-p',
    ...['--mcp-config', JSON.stringify({ mcpServers: servers })],
    '--strict-mcp-config',
    '--restricted',
    // None of the settings of the user or of a folder.
    ...['--setting-sources', ''],
    '--disable-slash-commands',
    ...['--tools', 'WebSearch'],
    ...['--allowedTools', 'mcp__gradina,WebSearch'],
    ...['--output-format', 'stream-json'],
    // Without it the program refuses this format.
    '--verbose',
    ...(conversation === null ? [] : ['--resume', conversation]),
    // No argument can carry a photo, so then the whole question comes with the input.
    ...(photos.length === 0 ? [promptFor(call)] : ['--input-format', 'stream-json']),
  ];
}

// All of it in one line, because Claude takes each line of this format for a message of its own.
function inputOf(call: ProgramCall): string | null {
  if (call.photos.length === 0) {
    return null;
  }
  const images = call.photos.map((file) => ({
    type: 'image',
    source: { type: 'base64', media_type: 'image/jpeg', data: readFileSync(file, 'base64') },
  }));
  const content = [...images, { type: 'text', text: promptFor(call) }];
  return `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`;
}

function eventsOf(turn: Turn): (event: unknown) => void {
  return (given) => {
    const event = claudeEvent.safeParse(given).data;
    switch (event?.type) {
      case 'system':
        turn.begin(event.session_id);
        break;
      case 'result':
        if (event.is_error) {
          turn.fail(event.result ?? '');
        } else {
          turn.complete(event.result ?? '');
        }
        break;
    }
  };
}
