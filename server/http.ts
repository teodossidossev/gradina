import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { gardenApi, sendJson, type ApiOptions, type GardenApi } from './api.ts';
import { gardenMcp, type GardenMcp } from './mcp.ts';
import { isKnownHost, visitorOf } from './visitor.ts';

export interface SiteOptions extends ApiOptions {
  // The folder with the built site.
  web: string;
  // Further host names under which the site is opened.
  hosts: string[];
  // The Tailscale logins that may change the garden.
  owners: string[];
}

const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
  'content-security-policy': [
    "default-src 'self'",
    "script-src 'self'",
    // The build switches on its stylesheet from inside the page, and these are the hashes of its two
    // ways: a script (the present one) and `onload="this.media='all'"`.
    "script-src-elem 'self' 'sha256-LMY6wYoFV9I4wWzxaq1N/dTpl4iurQktw706UCHK3vM='",
    "script-src-attr 'unsafe-hashes' 'sha256-MhtPZXr7+LpJUY5qtMutB+qWfQtMaPccfe7QXtCcEYc='",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
};

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
};

// `main-K3J2H1G4.js`: the name changes with the content, so a browser may keep the file.
const HASHED = /-[A-Z0-9]{8}\.[a-z0-9]+$/;

export function siteServer(options: SiteOptions): Server {
  const api = gardenApi(options);
  const mcp = gardenMcp({
    store: options.store,
    waitingQuestion: () => api.waitingQuestion(),
    weather: options.weather,
  });
  // Without a `Host` Node would answer by itself, before the headers and the check of the host.
  const server = createServer({ requireHostHeader: false }, (request, response) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      response.setHeader(name, value);
    }
    answer(request, response, options, api, mcp).catch((error: unknown) => {
      console.error(error);
      if (!response.headersSent) {
        sendJson(response, 500, { error: 'internal' });
      } else {
        response.destroy();
      }
    });
  });
  const close = server.close.bind(server);
  // The `close` event comes only after every connection has ended, and an open line of the API never
  // ends by itself.
  server.close = (callback) => {
    api.close();
    return close(callback);
  };
  return server;
}

async function answer(
  request: IncomingMessage,
  response: ServerResponse,
  { web, hosts, owners }: SiteOptions,
  api: GardenApi,
  mcp: GardenMcp,
): Promise<void> {
  const visitor = isKnownHost(request.headers.host, hosts)
    ? visitorOf(request.headers, owners)
    : null;
  if (visitor === null) {
    sendJson(response, 403, { error: 'forbidden' });
    return;
  }
  const target = URL.parse(request.url ?? '/', 'http://localhost');
  if (target === null) {
    sendJson(response, 400, { error: 'bad_request' });
    return;
  }
  if (target.pathname.startsWith('/api/')) {
    await api.handle(request, response, visitor);
    return;
  }
  if (target.pathname === '/mcp') {
    await mcp.handle(request, response, visitor);
    return;
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    sendJson(response, 405, { error: 'method_not_allowed' });
    return;
  }
  await sendPage(response, web, target.pathname);
}

// A path without a file ending is a page of the application, which routes it itself.
async function sendPage(response: ServerResponse, web: string, pathname: string): Promise<void> {
  const file = extname(pathname) === '' ? 'index.html' : fileOf(pathname);
  const body = file === null ? null : await readOrNull(join(web, file));
  if (file === null || body === null) {
    sendJson(response, 404, { error: 'not_found' });
    return;
  }
  response.writeHead(200, {
    'content-type': CONTENT_TYPES[extname(file)] ?? 'application/octet-stream',
    'cache-control': HASHED.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  response.end(body);
}

// The file's path inside the site, or null when the address leads outside it.
function fileOf(pathname: string): string | null {
  let name: string;
  try {
    name = normalize(decodeURIComponent(pathname)).replace(/^[/\\]+/, '');
  } catch {
    return null;
  }
  return name.includes('\0') || name.split(sep).includes('..') ? null : name;
}

async function readOrNull(path: string): Promise<Buffer | null> {
  try {
    return await readFile(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'EISDIR' || code === 'ENOTDIR') {
      return null;
    }
    throw error;
  }
}
