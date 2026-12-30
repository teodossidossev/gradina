import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readDataFolder, readSettings } from './settings.ts';

test('without settings the site has its usual port and folder, and nobody else has access', () => {
  const usual = {
    port: 8791,
    data: join(homedir(), '.local/share/gradina'),
    hosts: [],
    owners: [],
  };
  assert.deepEqual(readSettings({}), usual);
  assert.deepEqual(
    readSettings({ GRADINA_PORT: '', GRADINA_DATA: '', GRADINA_HOSTS: '', GRADINA_OWNERS: '' }),
    usual,
  );
});

test('hosts and owners are lists with commas', () => {
  const { hosts, owners } = readSettings({
    GRADINA_HOSTS: 'garden.example.ts.net, other.example.ts.net,',
    GRADINA_OWNERS: 'one@example.com,two@example.com',
  });
  assert.deepEqual(hosts, ['garden.example.ts.net', 'other.example.ts.net']);
  assert.deepEqual(owners, ['one@example.com', 'two@example.com']);
});

test('a port that cannot be used is refused by its name', () => {
  assert.equal(readSettings({ GRADINA_PORT: '65535' }).port, 65535);
  for (const port of ['0', '65536', '80.5', '-1', '1e3', 'http', ' ']) {
    assert.throws(() => readSettings({ GRADINA_PORT: port }), /^Error: GRADINA_PORT .+\.$/, port);
  }
});

test('the folder may begin with the home folder and has to be absolute', () => {
  assert.equal(readDataFolder({ GRADINA_DATA: '~/garden' }), join(homedir(), 'garden'));
  assert.equal(readDataFolder({ GRADINA_DATA: '~' }), homedir());
  assert.equal(readDataFolder({ GRADINA_DATA: '/srv/garden' }), '/srv/garden');
  for (const folder of ['data', './data', '~somebody/data']) {
    assert.throws(() => readDataFolder({ GRADINA_DATA: folder }), /^Error: GRADINA_DATA .+\.$/);
  }
});
