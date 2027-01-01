import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readDataFolder, readSettings } from './settings.ts';

test('without settings the site has its usual port and folder, and nobody else has access', () => {
  const usual = {
    port: 8791,
    data: join(homedir(), '.local/share/gradina'),
    copies: join(homedir(), '.local/share/gradina/copies'),
    hosts: [],
    owners: [],
    assistant: 'codex',
    place: null,
    topic: null,
    address: null,
    commit: null,
  };
  assert.deepEqual(readSettings({}), usual);
  assert.deepEqual(
    readSettings({
      GRADINA_PORT: '',
      GRADINA_DATA: '',
      GRADINA_COPIES: '',
      GRADINA_HOSTS: '',
      GRADINA_OWNERS: '',
      GRADINA_ASSISTANT: '',
      GRADINA_PLACE: '',
      GRADINA_NTFY_TOPIC: '',
      GRADINA_ADDRESS: '',
      GRADINA_COMMIT: '',
    }),
    usual,
  );
});

test('the copies are beside the data until they get a folder of their own', () => {
  const data = '/srv/garden';
  assert.equal(readSettings({ GRADINA_DATA: data }).copies, '/srv/garden/copies');
  const copiesIn = (folder: string) =>
    readSettings({ GRADINA_DATA: data, GRADINA_COPIES: folder }).copies;
  assert.equal(copiesIn('/mnt/other disk/garden'), '/mnt/other disk/garden');
  assert.equal(copiesIn('~/copies'), join(homedir(), 'copies'));
  assert.throws(() => copiesIn('copies'), /^Error: GRADINA_COPIES .+\.$/);
});

test('a folder is told without detours', () => {
  const { data, copies } = readSettings({
    GRADINA_DATA: '/srv/other/../garden/',
    GRADINA_COPIES: '~/./copies//garden',
  });
  assert.equal(data, '/srv/garden');
  assert.equal(copies, join(homedir(), 'copies/garden'));
});

test('the commit of the installation is known when it was given', () => {
  assert.equal(readSettings({ GRADINA_COMMIT: '0a1b2c3' }).commit, '0a1b2c3');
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

test('the assistant is one of the two, and any other word is refused by the name of the setting', () => {
  for (const assistant of ['codex', 'claude']) {
    assert.equal(readSettings({ GRADINA_ASSISTANT: assistant }).assistant, assistant);
  }
  for (const word of ['gemini', 'Claude', 'claude ', ' ', 'codex,claude', 'toString']) {
    assert.throws(
      () => readSettings({ GRADINA_ASSISTANT: word }),
      /^Error: GRADINA_ASSISTANT .+\.$/,
      word,
    );
  }
});

test('the place is a latitude and a longitude, and anything else is refused by the name of the setting', () => {
  assert.deepEqual(readSettings({ GRADINA_PLACE: '42.5,25.5' }).place, {
    latitude: 42.5,
    longitude: 25.5,
  });
  for (const place of [
    '42.5',
    '42.5,east',
    '91,25.5',
    '42.5,181',
    '42.5,',
    ',25.5',
    '42.5,25.5,25.5',
    '42.5,Infinity',
    'NaN,25.5',
    ' ',
  ]) {
    assert.throws(
      () => readSettings({ GRADINA_PLACE: place }),
      /^Error: GRADINA_PLACE .+\.$/,
      place,
    );
  }
});

test('a topic that ntfy would not take is refused by the name of the setting, without telling it', () => {
  for (const topic of ['a', 'Made-up_Topic-07', 'x'.repeat(64)]) {
    assert.equal(readSettings({ GRADINA_NTFY_TOPIC: topic }).topic, topic);
  }
  for (const topic of [
    'x'.repeat(65),
    'made up',
    'made-up ',
    'made-up\n',
    'made/up',
    'made.up',
    'градина',
    ' ',
  ]) {
    // The same words for each of them, so none of them is in the log.
    assert.throws(
      () => readSettings({ GRADINA_NTFY_TOPIC: topic }),
      { message: 'GRADINA_NTFY_TOPIC has to be 1 to 64 of the characters a-z, A-Z, 0-9, - and _.' },
      topic,
    );
  }
});

test('the address of the site keeps its port, and a slash at its end says nothing', () => {
  for (const [text, address] of [
    ['https://garden.example.ts.net:8443', 'https://garden.example.ts.net:8443'],
    ['https://garden.example.ts.net', 'https://garden.example.ts.net'],
    ['https://garden.example.ts.net:8443/', 'https://garden.example.ts.net:8443'],
    ['http://[::1]:8791', 'http://[::1]:8791'],
    ['http://127.0.0.1:1', 'http://127.0.0.1:1'],
    ['http://127.0.0.1:65535', 'http://127.0.0.1:65535'],
  ] as const) {
    assert.equal(readSettings({ GRADINA_ADDRESS: text }).address, address);
  }
});

test('what is not the whole address of a site is refused by the name of the setting', () => {
  for (const address of [
    'garden.example.ts.net',
    'garden.example.ts.net:8443',
    '//garden.example.ts.net',
    'ftp://garden.example.ts.net',
    'https://',
    'https:garden.example.ts.net',
    'https://garden.example.ts.net:0',
    'https://garden.example.ts.net:65536',
    'https://garden.example.ts.net:port',
    'https://garden.example.ts.net/calendar',
    'https://garden.example.ts.net?day=2027-04-08',
    'https://garden.example.ts.net#day',
    'https://somebody@garden.example.ts.net',
    'https://garden.example.ts.net ',
    'https://garden.example.ts.net,https://other.example.ts.net',
    'https://garden.example.ts.net,other.example.ts.net',
    'https://*.example.ts.net',
    ' ',
  ]) {
    assert.throws(
      () => readSettings({ GRADINA_ADDRESS: address }),
      /^Error: GRADINA_ADDRESS .+\.$/,
      address,
    );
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
