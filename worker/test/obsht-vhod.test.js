// Общият вход (id.buladmin.eu): кой профил отваря и какво не може да отвори.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp, SESSION_COOKIE } from '../src/app.js';
import { MemoryStore } from '../src/store.js';

const ORIGIN = 'https://portal.test', ID = 'https://id.test';
const base = { PORTAL_ORIGIN: ORIGIN, SESSION_SECRET: 'test-secret' };
const env = { ...base, BULADMIN_ID_ORIGIN: ID, BULADMIN_ID_SECRET: 'tayna' };
const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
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
const first = (res) => res.headers.getSetCookie()[0].split(';')[0];
const sessionOf = (res) => res.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`))?.split(';')[0];
const back = (app, url, cookie) => app(new Request(`${ORIGIN}/api/auth/buladmin/callback?code=c&state=${url.searchParams.get('state')}`, { headers: { cookie } }));

async function login({ app, seen }, how = '') {
  const start = await app(new Request(`${ORIGIN}/api/auth/buladmin/start${how}`));
  const url = new URL(start.headers.get('location'));
  seen.nonce = url.searchParams.get('nonce');
  return { url, res: await back(app, url, first(start)) };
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

const klient = (fields) => ({ id: 'C-1', identity: 'google:alice', provider: 'google', loginEmail: 'A@Example.com', ...fields });
const myClient = async (s, res) => (await (await s.app(new Request(`${ORIGIN}/api/me`, { headers: { cookie: sessionOf(res) } }))).json()).client;

test('клиент отпреди общия вход си получава данните по доказания имейл', async () => {
  for (const fields of [{}, { identity: 'microsoft:t:1', provider: 'microsoft' }, { identity: 'local:A-1', provider: 'local' }]) {
    const s = setup({ clients: [klient(fields)] });
    const { res } = await login(s);
    assert.equal(res.headers.get('location'), '/account.html');
    assert.equal(s.store.tables.clients[0].buladminId, 'buladmin:P-1');
    assert.equal((await myClient(s, res)).id, 'C-1');
    // Следващия път се познава по номера на профила, дори имейлът да е сменен.
    s.store.tables.clients[0].loginEmail = 'drug@example.com';
    assert.equal((await myClient(s, (await login(s)).res)).id, 'C-1');
  }
});

test('недоказан или друг имейл не отваря чужди данни', async () => {
  for (const claims of [{ email_verified: false }, { email: 'b@example.com' }, { email: '' }]) {
    const s = setup({ clients: [klient()] }, claims);
    assert.equal((await login(s)).res.headers.get('location'), '/register.html');
    assert.equal(s.store.tables.clients[0].buladminId, undefined);
  }
});

test('клиент, вече свързан с друг профил, или два със същия имейл: порталът спира', async () => {
  for (const clients of [[klient({ buladminId: 'buladmin:P-9' })], [klient(), klient({ id: 'C-2', identity: 'microsoft:t:1' })]]) {
    const { res } = await login(setup({ clients }));
    assert.equal(res.headers.get('location'), '/?error=exists');
    assert.equal(sessionOf(res), undefined);
  }
});

test('профил с парола, свързан преди с общия вход, важи и при друг имейл', async () => {
  const s = setup({
    accounts: [{ id: 'A-1', email: 'star@example.com', buladminId: 'buladmin:P-1' }],
    clients: [klient({ identity: 'local:A-1', provider: 'local', loginEmail: 'star@example.com' })],
  });
  assert.equal((await myClient(s, (await login(s)).res)).id, 'C-1');
});

test('оператор влиза в администрацията, а спрян или с недоказан имейл не', async () => {
  const s = setup({}, { email: 'Op@example.com' });
  assert.equal((await login(s)).res.headers.get('location'), '/admin.html');
  s.store.tables.operators[0].isActive = 'Не';
  assert.equal((await login(s)).res.headers.get('location'), '/?error=inactive');
  assert.equal((await login(setup({}, { email: 'op@example.com', email_verified: false }))).res.headers.get('location'), '/register.html');
});

test('потвърждение от друг издател, за друга услуга или изтекло се отказва', async () => {
  for (const bad of [{ iss: 'https://evil.test' }, { aud: 'cloud' }, { exp: 1 }, { nonce: 'друг' }]) {
    const { res } = await login(setup({}, bad));
    assert.equal(res.headers.get('location'), '/?error=login');
    assert.equal(sessionOf(res), undefined);
  }
});

test('тихият вход отваря познатия клиент, а новия праща на регистрация', async () => {
  const s = setup();
  const nov = await login(s, '?silent=1');
  assert.equal(nov.url.searchParams.get('prompt'), 'none');
  assert.equal(nov.res.headers.get('location'), '/register.html');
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


test('след вход от каталога клиентът се връща на услугата, но никога на чужд адрес', async () => {
  const next = '#/new/%D0%98%D0%BC%D0%BE%D1%82%D0%B8/%D0%9A%D0%B0%D0%B4%D0%B0%D1%81%D1%82%D1%80%D0%B0%D0%BB%D0%BD%D0%B8';
  const s = setup();
  assert.equal((await login(s, `?next=${encodeURIComponent(next)}`)).res.headers.get('location'), `/register.html?next=${encodeURIComponent(next)}`);
  const known = setup({ clients: [klient({})] });
  assert.equal((await login(known, `?next=${encodeURIComponent(next)}`)).res.headers.get('location'), `/account.html${next}`);
  for (const bad of ['https://zlo.example/', '//zlo.example', '#/requests', '#/new/<script>', 'javascript:alert(1)']) {
    assert.equal((await login(setup({ clients: [klient({})] }), `?next=${encodeURIComponent(bad)}`)).res.headers.get('location'), '/account.html');
  }
});
