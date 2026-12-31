import { z } from 'zod';
import { addressFor, promptFor, type Program, type ProgramCall, type Turn } from './program.ts';

// Of all the tools that Codex has, only those of `/mcp` and the search on the web stay.
// `code_mode_host` is not among these, because without it the tools of `/mcp` do not work.
const SWITCHED_OFF = [
  'shell_tool',
  'unified_exec',
  'apps',
  'plugins',
  'remote_plugin',
  'browser_use',
  'browser_use_external',
  'in_app_browser',
  'computer_use',
  'image_generation',
  'multi_agent',
  'goals',
  'hooks',
  'fast_mode',
  'ultrafast_mode',
  'sleep_tool',
  'tool_suggest',
  'workspace_dependencies',
];

const codexEvent = z.union([
  z.object({ type: z.literal('thread.started'), thread_id: z.string().min(1) }),
  z.object({
    type: z.literal('item.completed'),
    item: z.object({ type: z.literal('agent_message'), text: z.string() }),
  }),
  z.object({ type: z.literal('turn.completed') }),
  z.object({
    type: z.literal('turn.failed'),
    error: z.object({ message: z.string() }).nullish().catch(null),
  }),
  z.object({ type: z.literal('error'), message: z.string() }),
]);

export const CODEX: Program = {
  argumentsOf,
  // With a key each question would be paid for apart from the plan of the login.
  environment: { remove: ['OPENAI_API_KEY', 'CODEX_API_KEY'], set: {} },
  eventsOf,
  phrases: {
    lost: /no rollout found/i,
    login: /not logged in|log in again|sign in again|401 unauthorized/i,
    limit: /usage limit/i,
  },
};

function argumentsOf(call: ProgramCall): string[] {
  const { conversation, photos } = call;
  return [
    'exec',
    ...(conversation === null ? [] : ['resume']),
    '--ignore-user-config',
    '--ignore-rules',
    '--skip-git-repo-check',
    ...['--web-search', 'live'],
    ...['--effort', 'low'],
    ...['-m', 'gpt-6.2-sol'],
    '--json',
    // Codex reads a value as TOML, so the quotes belong to it.
    ...['-c', `mcp_servers.gradina.url="${addressFor(call)}"`],
    ...['-c', 'mcp_servers.gradina.required=true'],
    ...['-c', 'mcp_servers.gradina.default_tools_approval_mode="approve"'],
    ...['-c', 'approval_policy="never"'],
    ...['-c', 'sandbox_mode="read-only"'],
    ...SWITCHED_OFF.flatMap((name) => ['--disable', name]),
    ...photos.flatMap((file) => ['-i', file]),
    // `-i` takes every word that follows it, so without this the question would be a photo too.
    ...(photos.length === 0 ? [] : ['--']),
    ...(conversation === null ? [] : [conversation]),
    promptFor(call),
  ];
}

function eventsOf(turn: Turn): (event: unknown) => void {
  // The last one is the answer.
  let message = '';
  return (given) => {
    const event = codexEvent.safeParse(given).data;
    switch (event?.type) {
      case 'thread.started':
        turn.begin(event.thread_id);
        break;
      case 'item.completed':
        message = event.item.text;
        break;
      case 'turn.completed':
        turn.complete(message);
        break;
      case 'turn.failed':
        turn.fail(event.error?.message ?? '');
        break;
      case 'error':
        turn.complain(event.message);
        break;
    }
  };
}
