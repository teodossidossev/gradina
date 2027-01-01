import assert from 'node:assert/strict';
import type { IncomingHttpHeaders } from 'node:http';
import { test } from 'node:test';
import { isKnownHost, mayChange, mayTick, mayUntick, visitorOf } from './visitor.ts';

const OWNERS = ['Owner@Example.com'];
const TAILNET = 'garden.example.ts.net';
const LOCAL = { login: null, name: 'този компютър', owner: true };

const named = (name: string) =>
  visitorOf(
    { host: TAILNET, 'tailscale-user-login': 'a@example.com', 'tailscale-user-name': name },
    OWNERS,
  )?.name;

test('a login of the owners is an owner in any case of letters, another one is not', () => {
  const visitor = (login: string) =>
    visitorOf(
      { host: TAILNET, 'tailscale-user-login': login, 'tailscale-user-name': 'Name' },
      OWNERS,
    );
  assert.deepEqual(visitor('owner@example.COM'), {
    login: 'owner@example.COM',
    name: 'Name',
    owner: true,
  });
  assert.equal(visitor('guest@example.com')?.owner, false);
});

test('an encoded name is decoded, and without a name the login is the name', () => {
  assert.equal(named('=?utf-8?q?=D0=98=D0=BC=D0=B5_=D0=B8?='), 'Име и');
  assert.equal(named('=?UTF-8?B?0JjQvNC1?='), 'Име');
  // A long name comes in several words, and the space between them is not a part of it.
  assert.equal(named('=?utf-8?q?=D0=98?= =?utf-8?q?=D0=BC=D0=B5?='), 'Име');
  assert.equal(named('=?no-such-set?q?abc?='), '=?no-such-set?q?abc?=');
  assert.equal(named('Plain Name'), 'Plain Name');
  assert.equal(named(''), 'a@example.com');
});

test('this computer needs no login', () => {
  for (const host of ['localhost:8791', '127.0.0.1:8791', 'localhost']) {
    assert.deepEqual(visitorOf({ host }, OWNERS), LOCAL, host);
  }
});

test('a request without a login that came through a proxy or under another name has no visitor', () => {
  assert.equal(visitorOf({ host: TAILNET }, OWNERS), null);
  for (const header of [
    'x-forwarded-for',
    'x-forwarded-host',
    'x-forwarded-proto',
    'forwarded',
    'tailscale-headers-info',
    'tailscale-user-login',
  ]) {
    assert.equal(visitorOf({ host: 'localhost', [header]: '' }, OWNERS), null, header);
  }
});

test('only this computer and the hosts of the settings are known, whatever the port', () => {
  for (const host of ['localhost', '127.0.0.1:8791', TAILNET, `${TAILNET.toUpperCase()}:443`]) {
    assert.equal(isKnownHost(host, [TAILNET]), true, host);
  }
  for (const host of [undefined, '', 'evil.example', `${TAILNET}.evil.example`, 'localhost:x']) {
    assert.equal(isKnownHost(host, [TAILNET]), false, String(host));
  }
});

test('a tick needs no owner and no foreign origin, and a JSON body when it has one', () => {
  const page = { host: TAILNET, origin: `https://${TAILNET}` };
  const json = { 'content-type': 'application/json' };
  assert.equal(mayTick({ ...page, ...json }), true);
  assert.equal(mayTick({ host: TAILNET, ...json }), true);
  assert.equal(mayTick(page), false);
  assert.equal(mayTick({ ...page, 'content-type': 'text/plain' }), false);
  assert.equal(mayTick({ ...page, ...json, origin: 'https://evil.example' }), false);

  assert.equal(mayUntick(page), true);
  assert.equal(mayUntick({ host: TAILNET }), true);
  assert.equal(mayUntick({ ...page, origin: 'https://evil.example' }), false);
});

test('a change needs an owner, a JSON body and no foreign origin', () => {
  const headers = { host: `${TAILNET}`, 'content-type': 'application/json' };
  const guest = { login: 'guest@example.com', name: 'Guest', owner: false };
  const allowed = (more: IncomingHttpHeaders) => mayChange({ ...headers, ...more }, LOCAL);

  assert.equal(allowed({}), true);
  assert.equal(mayChange(headers, guest), false);

  assert.equal(allowed({ 'content-type': 'Application/JSON; charset=utf-8' }), true);
  for (const type of [undefined, 'text/plain', 'application/json-patch+json', 'text/json']) {
    assert.equal(allowed({ 'content-type': type }), false, type);
  }

  assert.equal(allowed({ origin: `https://${TAILNET}` }), true);
  assert.equal(allowed({ origin: `https://${TAILNET}`, host: `${TAILNET}:443` }), true);
  assert.equal(allowed({ origin: 'http://localhost:8791', host: 'localhost:8791' }), true);
  for (const origin of [
    'https://evil.example',
    `https://${TAILNET}:8443`,
    `http://${TAILNET}`,
    `http://${TAILNET}:443`,
    'null',
    '',
  ]) {
    assert.equal(allowed({ origin }), false, origin);
  }
  for (const origin of ['http://localhost:4000', 'https://localhost:8791']) {
    assert.equal(allowed({ origin, host: 'localhost:8791' }), false, origin);
  }
});
