// Общият вход (id.buladmin.eu): кой профил отваря и какво не може да отвори.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp, SESSION_COOKIE } from '../src/app.js';
import { signToken } from '../src/crypto.js';
import { MemoryStore } from '../src/store.js';

const ORIGIN = 'https://portal.test', ID = 'https://id.test';
const base = { PORTAL_ORIGIN: ORIGIN, SESSION_SECRET: 'test-secret', PASSWORD_PEPPER: 'test-pepper' };
const env = { ...base, BULADMIN_ID_ORIGIN: ID, BULADMIN_ID_SECRET: 'tayna' };
const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const google = { sub: 'google:alice', provider: 'google', email: 'a@example.com', name: 'Алис' };
const operator = { sub: 'operator:op@example.com', provider: 'operator', principalId: 'op@example.com', ver: '0', email: 'op@example.com', name: 'Оп' };

function setup(tables = {}, claims = {}) {
  const seen = {};
  const store = new MemoryStore({ operators: [{ id: 'op@example.com', isActive: 'Да', role: 'Оператор', sessionVersion: '0' }], ...tables });
  const app = createApp({ env, store, fetchImpl: async (url, init) => {
    Object.assign(seen, { url: String(url), body: Object.fromEntries(init.body) });
    const id = { iss: ID, aud: 'portal', exp: Date.now() / 1000 + 300, nonce: seen.nonce, sub: 'P-1', email: 'a@example.com', email_verified: true, name: 'Алис', ...claims };
    return Response.json({ id_token: `${part({})}.${part(id)}.x` });
  } });
  return { store, app, seen };
}
const cookieFor = async (user) => `${SESSION_COOKIE}=${await signToken(user, env.SESSION_SECRET, 3600)}`;
const first = (res) => res.headers.getSetCookie()[0].split(';')[0];
const sessionOf = (res) => res.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`))?.split(';')[0];
const back = (app, url, cookie) => app(new Request(`${ORIGIN}/api/auth/buladmin/callback?code=c&state=${url.searchParams.get('state')}`, { headers: { cookie } }));

async function login({ app, seen }, how = '') {
  const start = await app(new Request(`${ORIGIN}/api/auth/buladmin/start${how}`));
  const url = new URL(start.headers.get('location'));
  seen.nonce = url.searchParams.get('nonce');
  return { url, res: await back(app, url, first(start)) };
}
async function link({ app, seen }, user) {
  const cookie = await cookieFor(user);
  const start = await app(new Request(`${ORIGIN}/api/account/link/buladmin`, { method: 'POST', headers: { cookie, origin: ORIGIN } }));
  if (start.status !== 200) return start;
  const url = new URL((await start.json()).url);
  seen.nonce = url.searchParams.get('nonce');
  return back(app, url, `${cookie}; ${first(start)}`);
}

test('без настройка общият вход го няма', async () => {
  const app = createApp({ env: base, store: new MemoryStore({}) });
  assert.equal((await app(new Request(`${ORIGIN}/api/auth/buladmin/start`))).status, 404);
});

test('нов човек отива на регистрация, а кодът се сменя с тайна и PKCE', async () => {
  const s = setup();
  const { url, res } = await login(s);
  assert.equal(url.origin + url.pathname, `${ID}/oauth/authorize`);
  assert.equal(url.searchParams.get('client_id'), 'portal');
  assert.equal(res.headers.get('location'), '/register.html');
  assert.equal(s.seen.url, `${ID}/oauth/token`);
  assert.equal(s.seen.body.client_secret, 'tayna');
  assert.ok(s.seen.body.code_verifier);
});

test('същият имейл не отваря съществуващ клиент без свързване', async () => {
  const { res } = await login(setup({ clients: [{ id: 'C-1', identity: 'google:alice', provider: 'google', loginEmail: 'a@example.com' }] }));
  assert.equal(res.headers.get('location'), '/register.html');
});

test('клиент с Google свързва общия вход и после влиза в същите данни', async () => {
  const s = setup({ clients: [{ id: 'C-1', identity: 'google:alice', provider: 'google', loginEmail: 'a@example.com' }] });
  assert.equal((await link(s, google)).headers.get('location'), '/account.html?linked=ok#/profile');
  assert.equal(s.store.tables.clients[0].buladminId, 'buladmin:P-1');
  const { res } = await login(s);
  assert.equal(res.headers.get('location'), '/account.html');
  const me = await (await s.app(new Request(`${ORIGIN}/api/me`, { headers: { cookie: sessionOf(res) } }))).json();
  assert.equal(me.client.id, 'C-1');
  // Един общ профил не се закача за втори клиент.
  s.store.tables.clients.push({ id: 'C-2', identity: 'google:bob', provider: 'google' });
  assert.equal((await link(s, { ...google, sub: 'google:bob' })).headers.get('location'), '/account.html?linked=used#/profile');
});

test('оператор не влиза през общия вход и не може да го свърже', async () => {
  const s = setup({}, { email: 'op@example.com' });
  s.store.tables.operators[0].buladminId = 'buladmin:P-1';
  assert.equal((await login(s)).res.headers.get('location'), '/register.html');
  assert.equal((await link(s, operator)).status, 403);
});

test('потвърждение от друг издател, за друга услуга или изтекло се отказва', async () => {
  for (const bad of [{ iss: 'https://evil.test' }, { aud: 'cloud' }, { exp: 1 }, { nonce: 'друг' }]) {
    const { res } = await login(setup({}, bad));
    assert.equal(res.headers.get('location'), '/?error=login');
    assert.equal(sessionOf(res), undefined);
  }
});

test('тихият вход отваря познатия клиент, а на непознат не отваря нов профил', async () => {
  const s = setup();
  const nov = await login(s, '?silent=1');
  assert.equal(nov.url.searchParams.get('prompt'), 'none');
  assert.equal(nov.res.headers.get('location'), '/?sso=new');
  assert.equal(sessionOf(nov.res), undefined);
  s.store.tables.clients.push({ id: 'C-1', identity: 'buladmin:P-1', provider: 'buladmin' });
  const { res } = await login(s, '?silent=1');
  assert.equal(res.headers.get('location'), '/account.html');
  assert.ok(sessionOf(res));
});

test('тих вход без сесия в id се връща към формата, без грешка', async () => {
  const { app } = setup();
  const start = await app(new Request(`${ORIGIN}/api/auth/buladmin/start?silent=1`));
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const res = await app(new Request(`${ORIGIN}/api/auth/buladmin/callback?error=login_required&state=${state}`, { headers: { cookie: first(start) } }));
  assert.equal(res.headers.get('location'), '/?sso=none');
  assert.equal(sessionOf(res), undefined);
});

test('свързването иска човекът да потвърди с кой общ профил', async () => {
  const s = setup({ clients: [{ id: 'C-1', identity: 'google:alice', provider: 'google' }] });
  const res = await s.app(new Request(`${ORIGIN}/api/account/link/buladmin`, { method: 'POST', headers: { cookie: await cookieFor(google), origin: ORIGIN } }));
  assert.equal(new URL((await res.json()).url).searchParams.get('prompt'), 'consent');
});
