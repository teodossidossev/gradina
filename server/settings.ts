import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

export interface Settings {
  // The port on 127.0.0.1.
  port: number;
  // The folder of the data, as an absolute path.
  data: string;
  // Further host names under which the site is opened.
  hosts: string[];
  // The Tailscale logins that may change the garden.
  owners: string[];
}

type Environment = Readonly<Record<string, string | undefined>>;

export function readSettings(env: Environment): Settings {
  return {
    port: readPort(env),
    data: readDataFolder(env),
    hosts: listOf(env['GRADINA_HOSTS']),
    owners: listOf(env['GRADINA_OWNERS']),
  };
}

// Apart from the others, because the command needs this one alone.
export function readDataFolder(env: Environment): string {
  const text = env['GRADINA_DATA'] || '~/.local/share/gradina';
  const folder = text === '~' || text.startsWith('~/') ? join(homedir(), text.slice(1)) : text;
  if (!isAbsolute(folder)) {
    throw new Error(`GRADINA_DATA has to be an absolute path, but it is "${text}".`);
  }
  return folder;
}

function readPort(env: Environment): number {
  const text = env['GRADINA_PORT'] || '8791';
  const port = /^\d+$/.test(text) ? Number(text) : 0;
  if (port < 1 || port > 65535) {
    throw new Error(`GRADINA_PORT has to be a whole number from 1 to 65535, but it is "${text}".`);
  }
  return port;
}

function listOf(text = ''): string[] {
  return text
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
}
