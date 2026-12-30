import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';

export interface SiteOptions {
  // The folder with the built site.
  web: string;
}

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

export function siteServer({ web }: SiteOptions): Server {
  return createServer((request, response) => {
    answer(request, response, web).catch((error: unknown) => {
      console.error(error);
      if (!response.headersSent) {
        sendJson(response, 500, { error: 'internal' });
      } else {
        response.destroy();
      }
    });
  });
}

async function answer(
  request: IncomingMessage,
  response: ServerResponse,
  web: string,
): Promise<void> {
  const target = URL.parse(request.url ?? '/', 'http://localhost');
  if (target === null) {
    sendJson(response, 400, { error: 'bad_request' });
    return;
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    sendJson(response, 405, { error: 'method_not_allowed' });
    return;
  }
  if (target.pathname === '/api/health') {
    sendJson(response, 200, { ok: true });
    return;
  }
  if (target.pathname.startsWith('/api/')) {
    sendJson(response, 404, { error: 'not_found' });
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
    'x-content-type-options': 'nosniff',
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

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  response.end(JSON.stringify(body));
}
