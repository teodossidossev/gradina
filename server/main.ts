import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { nightlyCopies } from './copies.ts';
import { siteServer } from './http.ts';
import { dailyReminder } from './reminder.ts';
import { readSettings, type Settings } from './settings.ts';
import { openStore, type Store } from './store.ts';
import { weatherOf } from './weather.ts';

const web = fileURLToPath(new URL('../dist/web/', import.meta.url));
const LAST_ANSWERS_MS = 1000;

let settings: Settings;
let store: Store;
try {
  settings = readSettings(process.env);
  // The program of the chat inherits the environment, and the topic is a secret.
  delete process.env['GRADINA_NTFY_TOPIC'];
  store = openStore(settings.data);
} catch (error) {
  // Whoever starts the site has to read what to put right, not where the code found it.
  console.error((error as Error).message);
  process.exit(1);
}

const { port, data, hosts, owners, assistant, place, topic, address, commit } = settings;
const copies = nightlyCopies({ data, folder: settings.copies, now: () => new Date() });
const weather = weatherOf({ place });
const reminder = dailyReminder({ topic, address, store, weather });
const health = () => ({ commit, copy: copies.newest() });
const chat = { folder: data, assistant };
const photos = join(data, 'photos');
const server = siteServer({ web, store, hosts, owners, health, chat, photos, weather, topic });

// Only this machine reaches the port. Everybody else comes through `tailscale serve`.
server.listen(port, '127.0.0.1', () => {
  console.log(`gradina: http://127.0.0.1:${port}`);
  copies.start();
  reminder.start();
});

server.on('close', () => {
  copies.stop();
  reminder.stop();
  // Only now, because the answers that are still on their way need it.
  store.close();
});
// Once each, so that the same signal a second time ends a server that hangs.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    server.close();
    // A browser opens connections ahead of its requests, and `close` waits for those for ever.
    setTimeout(() => server.closeAllConnections(), LAST_ANSWERS_MS).unref();
  });
}
