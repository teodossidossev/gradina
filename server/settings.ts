import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import type { Assistant } from '../shared/chat.ts';

// In degrees, negative to the south and to the west.
export interface Coordinates {
  latitude: number;
  longitude: number;
}

export interface Settings {
  // The port on 127.0.0.1.
  port: number;
  // The folder of the data, as an absolute path.
  data: string;
  // The folder of the nightly copies, as an absolute path.
  copies: string;
  // Further host names under which the site is opened.
  hosts: string[];
  // The Tailscale logins that may change the garden.
  owners: string[];
  // The program that answers in the chat.
  assistant: Assistant;
  // The nearest town, for the forecast, or null when the site has none.
  place: Coordinates | null;
  // The commit of the installed release, or null when the site runs from a checkout.
  commit: string | null;
}

type Environment = Readonly<Record<string, string | undefined>>;

export function readSettings(env: Environment): Settings {
  const data = readDataFolder(env);
  return {
    port: readPort(env),
    data,
    copies: readFolder(env, 'GRADINA_COPIES', join(data, 'copies')),
    hosts: listOf(env['GRADINA_HOSTS']),
    owners: listOf(env['GRADINA_OWNERS']),
    assistant: readAssistant(env),
    place: readPlace(env),
    commit: env['GRADINA_COMMIT'] || null,
  };
}

// Apart from the others, because the command needs this one alone.
export function readDataFolder(env: Environment): string {
  return readFolder(env, 'GRADINA_DATA', '~/.local/share/gradina');
}

function readFolder(env: Environment, name: string, usual: string): string {
  const text = env[name] || usual;
  const folder = text === '~' || text.startsWith('~/') ? join(homedir(), text.slice(1)) : text;
  if (!isAbsolute(folder)) {
    throw new Error(`${name} has to be an absolute path, but it is "${text}".`);
  }
  // `join` drops the detours too, and behind a link the system would take another way than it.
  return resolve(folder);
}

function readPort(env: Environment): number {
  const text = env['GRADINA_PORT'] || '8791';
  const port = /^\d+$/.test(text) ? Number(text) : 0;
  if (port < 1 || port > 65535) {
    throw new Error(`GRADINA_PORT has to be a whole number from 1 to 65535, but it is "${text}".`);
  }
  return port;
}

function readAssistant(env: Environment): Assistant {
  const text = env['GRADINA_ASSISTANT'] || 'codex';
  if (text !== 'codex' && text !== 'claude') {
    throw new Error(`GRADINA_ASSISTANT has to be codex or claude, but it is "${text}".`);
  }
  return text;
}

function readPlace(env: Environment): Coordinates | null {
  const text = env['GRADINA_PLACE'];
  if (!text) {
    return null;
  }
  const [, latitude, longitude] = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(text) ?? [];
  const place = { latitude: Number(latitude), longitude: Number(longitude) };
  // Without a match both are NaN, which is within no limit.
  if (!(Math.abs(place.latitude) <= 90 && Math.abs(place.longitude) <= 180)) {
    throw new Error(
      `GRADINA_PLACE has to be a latitude from -90 to 90 and a longitude from -180 to 180 with a comma and no space, such as 42.5,25.5, but it is "${text}".`,
    );
  }
  return place;
}

function listOf(text = ''): string[] {
  return text
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
}
