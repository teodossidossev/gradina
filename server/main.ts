import { fileURLToPath } from 'node:url';
import { siteServer } from './http.ts';

const port = Number(process.env['GRADINA_PORT'] ?? 8791);
const web = fileURLToPath(new URL('../dist/web/', import.meta.url));

// Only this machine reaches the port. Everybody else comes through `tailscale serve`.
siteServer({ web }).listen(port, '127.0.0.1', () => {
  console.log(`gradina: http://127.0.0.1:${port}`);
});
