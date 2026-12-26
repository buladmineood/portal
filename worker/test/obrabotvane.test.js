import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp, SESSION_COOKIE } from '../src/app.js';
import { signToken } from '../src/crypto.js';
import { obrabotvane } from '../src/obrabotvane.js';
import { MemoryStore } from '../src/store.js';

const ORIGIN = 'https://portal.test';
const env = { PORTAL_ORIGIN: ORIGIN, SESSION_SECRET: 'test-secret' };
const seed = () => ({
  operators: [{ id: 'op@x.bg', fullName: 'Оператор Едно', isActive: 'Да', role: 'Оператор', sessionVersion: '0' }],
  clients: [
    { id: 'C-1', identity: 'buladmin:p1', loginEmail: 'a@x.bg', personType: 'Физическо лице', firstName: 'Алис', lastName: 'Иванова', egn: '7501020018', contactEmail: 'a@x.bg' },
    { id: 'C-2', identity: 'buladmin:p2', loginEmail: 'b@x.bg', personType: 'Физическо лице', firstName: 'Боб', lastName: 'Петров', egn: '7501020018', contactEmail: 'a@x.bg' },
    { id: 'C-3', identity: 'google:3', loginEmail: 'A@x.bg', personType: 'Физическо лице', firstName: 'Стар', lastName: 'Профил' },
    { id: 'C-4', identity: 'google:4', buladminId: 'buladmin:p9', loginEmail: 'a@x.bg', firstName: 'Чужд', lastName: 'Човек' },
  ],
  requests: [{ id: 'BA-1', clientId: 'C-1', service: 'Скица', requestStatus: 'Нова', formKey: '', formData: '' }, { id: 'BA-2', clientId: 'C-2', service: 'Друго', requestStatus: 'Нова' }],
  files: [{ id: 'F1', requestId: 'BA-1', clientId: 'C-1', fileName: 'скица.pdf', mimeType: 'application/pdf', driveItemId: 'item-1', fileStatus: 'Изпратен' }],
});

test('отварянето от оператор се записва веднъж на час и излиза само в справката', async () => {
  let at = new Date('2026-12-26T10:00:00Z');
  const store = new MemoryStore(seed());
  await store.uploadFile('x', new Uint8Array([1]));
  const app = createApp({ env, store, now: () => at });
  const cookie = `${SESSION_COOKIE}=${await signToken({ sub: 'operator:op@x.bg', provider: 'operator', principalId: 'op@x.bg', ver: '0' }, env.SESSION_SECRET, 86400, at.getTime())}`;
  const get = async (path) => (await app(new Request(`${ORIGIN}${path}`, { headers: { cookie } })));
  for (let i = 0; i < 2; i++) for (const path of ['clients/C-1', 'requests/BA-1']) assert.deepEqual((await (await get(`/api/admin/${path}`)).json()).events, []);
  assert.equal((await get('/api/admin/files/F1')).status, 200);
  assert.equal(store.tables.events.length, 3);
  at = new Date('2026-12-26T11:30:00Z');
  await get('/api/admin/clients/C-1');
  assert.equal(store.tables.events.length, 4);

  const r = await obrabotvane(store, { profil: 'p1', imeyl: 'a@x.bg' });
  assert.deepEqual(r.zapisi.map((z) => [z.kakvo, z.koy, z.ekip, z.kade]).sort().at(-1), ['Отворена заявка', 'Оператор Едно', true, 'Заявка BA-1']);
  assert.ok(r.zapisi.some((z) => z.kakvo === 'Изтеглен файл „скица.pdf“'));
  const text = JSON.stringify(r);
  assert.ok(text.includes('••••••••18') && !text.includes('7501020018'), 'ЕГН е скрито');
  assert.ok(text.includes('Стар Профил'), 'стар профил със същия имейл за вход');
  assert.ok(!text.includes('Боб') && !text.includes('Чужд') && !text.includes('buladmin:'), 'чужди данни не излизат');
  assert.ok(r.belezhki.some((b) => b.includes('C-2')), 'имейл за контакт само се споменава');
  assert.equal((await obrabotvane(store, { profil: 'няма', imeyl: 'n@x.bg' })).nameren, false);
});
