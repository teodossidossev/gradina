import type { IncomingHttpHeaders } from 'node:http';
import type { Who } from './store.ts';

export interface Visitor extends Who {
  // Whether the visitor may change the garden.
  owner: boolean;
}

export const THIS_COMPUTER = 'този компютър';

const LOCAL_HOSTS = ['localhost', '127.0.0.1'];
const PROXY_HEADERS = ['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'forwarded'];

// One word as in RFC 2047: `=?charset?encoding?text?=`.
const ENCODED_WORD = /=\?([^?\s]+)\?([bq])\?([^?\s]*)\?=/gi;
const SPACE_BETWEEN_WORDS = /(=\?[^?\s]+\?[bq]\?[^?\s]*\?=)\s+(?==\?[^?\s]+\?[bq]\?[^?\s]*\?=)/gi;

// Keeps a foreign page from reading the garden through a name that it points to this computer.
export function isKnownHost(host: string | undefined, hosts: string[]): boolean {
  const name = nameOf(host);
  return LOCAL_HOSTS.includes(name) || hosts.some((known) => known.toLowerCase() === name);
}

// Null when nobody can be named: a tagged device, or somebody who came through the public door.
export function visitorOf(headers: IncomingHttpHeaders, owners: string[]): Visitor | null {
  const login = textOf(headers['tailscale-user-login']);
  if (login !== '') {
    return {
      login,
      name: decoded(textOf(headers['tailscale-user-name'])) || login,
      owner: owners.some((owner) => owner.toLowerCase() === login.toLowerCase()),
    };
  }
  const throughProxy = Object.keys(headers).some(
    (header) => PROXY_HEADERS.includes(header) || header.startsWith('tailscale-'),
  );
  return LOCAL_HOSTS.includes(nameOf(headers.host)) && !throughProxy
    ? { login: null, name: THIS_COMPUTER, owner: true }
    : null;
}

export function mayChange(headers: IncomingHttpHeaders, visitor: Visitor): boolean {
  return visitor.owner && isJson(headers) && isOwnOrigin(headers);
}

// Whoever can be named may tick, not only an owner, so neither of these two asks who it is.
export function mayTick(headers: IncomingHttpHeaders): boolean {
  return isJson(headers) && isOwnOrigin(headers);
}

// This one has no body.
export function mayUntick(headers: IncomingHttpHeaders): boolean {
  return isOwnOrigin(headers);
}

// A form of a foreign page can send a body too, but not one of this type.
function isJson(headers: IncomingHttpHeaders): boolean {
  return /^application\/json\s*(;\s*charset=("?)[\w-]+\2\s*)?$/i.test(
    headers['content-type'] ?? '',
  );
}

// A browser names the page that a POST comes from. Other programs name none, and neither does a
// browser for some reads, whose answer it keeps from a foreign page by itself.
export function isOwnOrigin({ origin, host }: IncomingHttpHeaders): boolean {
  if (origin === undefined) {
    return true;
  }
  // The server speaks plain HTTP on this computer, and `tailscale serve` puts HTTPS before every
  // other name. Taken from the name, because no header tells the scheme in both cases.
  const scheme = LOCAL_HOSTS.includes(nameOf(host)) ? 'http' : 'https';
  // Parsed, so that the usual port may be written or left out on either side.
  const own = URL.parse(`${scheme}://${host}`);
  return own !== null && URL.parse(origin)?.origin === own.origin;
}

function nameOf(host = ''): string {
  return /^([^:]+)(:\d+)?$/.exec(host)?.[1]?.toLowerCase() ?? '';
}

function textOf(header: string | string[] | undefined): string {
  return String(header ?? '').trim();
}

function decoded(text: string): string {
  return text
    .replace(SPACE_BETWEEN_WORDS, '$1')
    .replace(ENCODED_WORD, (word, charset: string, encoding: string, content: string) => {
      const bytes =
        encoding.toLowerCase() === 'b' ? Buffer.from(content, 'base64') : quotedBytes(content);
      try {
        return new TextDecoder(charset).decode(bytes);
      } catch {
        // A charset that is not known: better the raw word than no name.
        return word;
      }
    })
    .trim();
}

function quotedBytes(content: string): Buffer {
  const text = content
    .replaceAll('_', ' ')
    .replace(/=([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  return Buffer.from(text, 'latin1');
}
