import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp, SESSION_COOKIE } from '../src/app.js';
import { diffSnapshots, snapshotOf } from '../src/companies.js';
import { signToken } from '../src/crypto.js';
import { MemoryStore } from '../src/store.js';

const ORIGIN = 'https://portal.test';
const DAY = 24 * 3600 * 1000;
const env = { PORTAL_ORIGIN: ORIGIN, SESSION_SECRET: 'test-secret', MAIL_ENABLED: 'true', MAIL_NOREPLY: 'no-reply@portal.test', MAIL_ACCOUNTS: 'accounts@portal.test' };
const PDF = new TextEncoder().encode('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');

function registerResult(eik, { name = 'Пример ЕООД', manager = 'Иван Иванов', complete = true } = {}) {
  return {
    eik, complete,
    summary: { eik, name, status: 'Вписан', source: 'Търговски регистър', address: { city: 'София', street: 'ул. Първа 1' }, representatives: [{ name: manager, role: 'Управител' }] },
    tradeRegister: { found: true, data: { owners: ['Иван Иванов'], capital: '2 лв.', subject: 'Търговия' } },
    bulstat: { found: false },
  };
}

function setup() {
  const clock = { t: Date.parse('2026-12-01T09:00:00Z') };
  const registry = { manager: 'Иван Иванов', calls: 0, complete: true };
  const store = new MemoryStore({
    operators: [
      { id: 'op@bulmail.eu', fullName: 'Оператор Едно', isActive: 'Да', role: 'Администратор', sessionVersion: '0' },
      { id: 'plain@bulmail.eu', fullName: 'Обикновен', isActive: 'Да', role: 'Оператор', sessionVersion: '0' },
    ],
  });
  const lookup = async (eik) => { registry.calls++; return registerResult(eik, registry); };
  const app = createApp({ env, store, now: () => new Date(clock.t), lookup });
  const api = async (method, path, { as, body, raw, headers: extra = {} } = {}) => {
    const users = {
      alice: { sub: 'google:alice', provider: 'google', email: 'alice@example.com' },
      bob: { sub: 'google:bob', provider: 'google', email: 'bob@example.com' },
      op: { sub: 'operator:op@bulmail.eu', provider: 'operator', principalId: 'op@bulmail.eu', ver: '0' },
      plain: { sub: 'operator:plain@bulmail.eu', provider: 'operator', principalId: 'plain@bulmail.eu', ver: '0' },
    };
    const headers = { ...extra };
    if (as) headers.cookie = `${SESSION_COOKIE}=${await signToken(users[as], env.SESSION_SECRET, 3600, clock.t)}`;
    if (method !== 'GET') headers.origin = ORIGIN;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await app(new Request(`${ORIGIN}${path}`, { method, headers, body: raw ?? (body && JSON.stringify(body)) }));
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { status: res.status, data, res };
  };
  return { store, app, clock, registry, api };
}

const person = (email) => ({
  kind: 'individual', firstName: 'Алис', lastName: 'Иванова', phone: '+359 888 123 456', contactEmail: email, city: 'София', address: 'ул. Първа 1', consent: true,
});
const register = async (api, as) => assert.equal((await api('POST', '/api/register', { as, body: person(`${as}@example.com`) })).status, 201);

test('промени в регистъра: сравняват се само следените полета', () => {
  const before = snapshotOf(registerResult('123456786'));
  const after = snapshotOf(registerResult('123456786', { manager: 'Петър Петров' }));
  const diffs = diffSnapshots(before, after);
  assert.deepEqual(diffs.map((d) => d.key), ['representatives']);
  assert.match(diffs[0].newValue, /Петър Петров – Управител/);
  assert.deepEqual(diffSnapshots(before, before), []);
});

test('моите документи: качване със срок, само собственикът ги вижда, служителят не', async () => {
  const { api, store } = setup();
  await register(api, 'alice');
  await register(api, 'bob');
  const up = await api('POST', '/api/vault', { as: 'alice', raw: PDF, headers: { 'x-file-name': 'karta.pdf', 'x-doc-type': encodeURIComponent('Лична карта'), 'x-expires-at': '2027-01-15' } });
  assert.equal(up.status, 201);
  assert.equal(up.data.file.docType, 'Лична карта');
  assert.equal(up.data.file.expiresAt, '2027-01-15T21:00:00Z');
  const id = up.data.file.id;
  assert.equal((await api('GET', '/api/vault', { as: 'alice' })).data.files.length, 1);
  assert.equal((await api('GET', '/api/vault', { as: 'bob' })).data.files.length, 0);
  assert.equal((await api('GET', `/api/files/${id}`, { as: 'alice' })).status, 200);
  assert.equal((await api('GET', `/api/files/${id}`, { as: 'bob' })).status, 404);
  assert.equal((await api('GET', `/api/admin/files/${id}`, { as: 'op' })).status, 404);
  assert.equal((await api('PATCH', `/api/vault/${id}`, { as: 'bob', body: { docType: 'Паспорт' } })).status, 404);
  const bad = await api('POST', '/api/vault', { as: 'alice', raw: PDF, headers: { 'x-file-name': 'a.pdf', 'x-doc-type': 'x' } });
  assert.equal(bad.status, 422);
  // Личните документи не се появяват в заявки.
  assert.equal(store.tables.files[0].requestId, '');
  assert.equal((await api('DELETE', `/api/vault/${id}`, { as: 'alice' })).status, 200);
  assert.equal((await api('GET', '/api/vault', { as: 'alice' })).data.files.length, 0);
});

test('моите документи: прилагане към изискан документ прави копие; напомняне за изтичане веднъж на праг', async () => {
  const { api, store, app, clock } = setup();
  await register(api, 'alice');
  const id = (await api('POST', '/api/requests', { as: 'alice', body: { serviceCategory: 'Електронни услуги', service: 'Портали', details: 'Регистрация в портал.' } })).data.request.id;
  await api('POST', `/api/admin/requests/${id}/documents`, { as: 'op', body: { items: [{ docTitle: 'Лична карта' }] } });
  const docId = store.tables.documents[0].id;
  const fileId = (await api('POST', '/api/vault', { as: 'alice', raw: PDF, headers: { 'x-file-name': 'karta.pdf', 'x-doc-type': encodeURIComponent('Лична карта'), 'x-expires-at': '2026-12-20' } })).data.file.id;
  const attached = await api('POST', `/api/requests/${id}/documents/${docId}/from-vault`, { as: 'alice', body: { fileId } });
  assert.equal(attached.status, 201);
  const copy = store.tables.files.find((f) => f.id === attached.data.fileId);
  assert.equal(copy.requestId, id);
  assert.equal(copy.fileStatus, 'Чернова');
  assert.notEqual(copy.driveItemId, store.tables.files.find((f) => f.id === fileId).driveItemId);

  const expiry = () => store.sentMail.filter((m) => m.subject === 'Документ изтича скоро').length;
  assert.equal((await app.daily()).vault, 1); // 19 дни преди изтичане: прагът от 30 дни
  assert.equal((await app.daily()).vault, 0);
  clock.t += 14 * DAY; // 5 дни преди: прагът от 7 дни
  assert.equal((await app.daily()).vault, 1);
  assert.equal(expiry(), 2);
  clock.t += 10 * DAY;
  assert.equal((await api('POST', `/api/requests/${id}/documents/${docId}/from-vault`, { as: 'alice', body: { fileId } })).status, 409);
});

test('моите фирми: добавяне, покана, приемане и права', async () => {
  const { api, store } = setup();
  await register(api, 'alice');
  await register(api, 'bob');
  assert.equal((await api('POST', '/api/companies', { as: 'alice', body: { eik: '123456787' } })).status, 422);
  const added = await api('POST', '/api/companies', { as: 'alice', body: { eik: '123456786' } });
  assert.equal(added.status, 201);
  const cid = added.data.company.id;
  assert.equal(added.data.company.snapshot.name, 'Пример ЕООД');
  assert.equal((await api('POST', '/api/companies', { as: 'alice', body: { eik: '123456786' } })).status, 409);
  assert.equal((await api('GET', `/api/companies/${cid}`, { as: 'bob' })).status, 404);

  const invited = await api('POST', `/api/companies/${cid}/members`, { as: 'alice', body: { email: 'bob@example.com', role: 'Заявява и плаща' } });
  assert.equal(invited.status, 201);
  const mail = store.sentMail.find((m) => m.to === 'bob@example.com');
  const token = mail.text.match(/#\/invite\/([\w-]+)/)[1];
  assert.equal(store.tables.members[0].inviteTokenHash.includes(token), false); // пази се само отпечатък
  assert.equal((await api('POST', '/api/invites/accept', { as: 'bob', body: { token: 'грешен' } })).status, 404);
  assert.equal((await api('POST', '/api/invites/accept', { as: 'bob', body: { token } })).status, 200);
  assert.equal((await api('POST', '/api/invites/accept', { as: 'bob', body: { token } })).status, 404);

  const seen = await api('GET', `/api/companies/${cid}`, { as: 'bob' });
  assert.equal(seen.status, 200);
  assert.equal(seen.data.company.role, 'Заявява и плаща');
  assert.equal(seen.data.members.length, 0); // членовете вижда само собственикът
  assert.equal((await api('POST', `/api/companies/${cid}/members`, { as: 'bob', body: { email: 'x@example.com' } })).status, 403);
  assert.equal((await api('GET', '/api/companies', { as: 'bob' })).data.companies.length, 1);

  // Заявка от името на фирмата.
  const r = await api('POST', '/api/requests', { as: 'bob', body: { serviceCategory: 'Електронни услуги', service: 'Портали', details: 'За фирмата.', companyId: cid } });
  assert.equal(r.status, 201);
  assert.equal(store.tables.requests[0].companyId, cid);
  assert.equal((await api('GET', `/api/companies/${cid}`, { as: 'alice' })).data.requests.length, 1);

  const memberId = store.tables.members[0].id;
  await api('PATCH', `/api/companies/${cid}/members/${memberId}`, { as: 'alice', body: { remove: true } });
  assert.equal((await api('GET', `/api/companies/${cid}`, { as: 'bob' })).status, 404);
  assert.equal((await api('POST', '/api/requests', { as: 'bob', body: { serviceCategory: 'Електронни услуги', service: 'Портали', details: 'За фирмата.', companyId: cid } })).status, 422);
});

test('моите фирми: ежедневна проверка записва промяна, известява и не греши при непълна справка', async () => {
  const { api, store, app, clock, registry } = setup();
  await register(api, 'alice');
  const cid = (await api('POST', '/api/companies', { as: 'alice', body: { eik: '123456786' } })).data.company.id;
  assert.equal((await app.daily()).companies, 0); // проверена днес
  clock.t += DAY;
  registry.manager = 'Петър Петров';
  registry.complete = false;
  assert.equal((await app.daily()).companyChanges, 0); // регистърът не отговори напълно: нищо не се записва
  registry.complete = true;
  const mails = store.sentMail.length;
  const summary = await app.daily();
  assert.equal(summary.companyChanges, 1);
  assert.equal(store.sentMail.length, mails + 1);
  const detail = await api('GET', `/api/companies/${cid}`, { as: 'alice' });
  assert.equal(detail.data.changes[0].changedField, 'Управление и представителство');
  assert.equal(detail.data.company.newChanges, 1);
  const ack = await api('POST', `/api/companies/${cid}/changes/ack`, { as: 'alice', body: { suspicious: true } });
  assert.equal(ack.data.updated, 1);
  assert.ok(store.sentMail.some((m) => m.to === 'accounts@portal.test'));
  await api('PATCH', `/api/companies/${cid}`, { as: 'alice', body: { stop: true } });
  assert.equal((await api('GET', '/api/companies', { as: 'alice' })).data.companies.length, 0);
});

test('конструктор на услуги: администратор създава, клиентът я вижда и попълва полетата', async () => {
  const { api, store } = setup();
  const body = {
    serviceName: 'Винетка за година', serviceCategory: 'Превозни средства', description: 'Купуваме винетка вместо Вас.',
    personTypes: ['Физическо лице'], requiresIdentity: false, fee: '15', legalDays: 1, checklist: 'Талон на МПС',
    fields: [{ label: 'Регистрационен номер', type: 'text', required: true }, { label: 'Категория', type: 'select', options: 'Лек\nТоварен', required: true }],
  };
  assert.equal((await api('POST', '/api/admin/services', { as: 'plain', body })).status, 403);
  const egn = await api('POST', '/api/admin/services', { as: 'op', body: { ...body, fields: [{ label: 'ЕГН на собственика' }] } });
  assert.equal(egn.status, 422);
  const created = await api('POST', '/api/admin/services', { as: 'op', body });
  assert.equal(created.status, 201);
  const sid = created.data.service.id;
  // Черновата не се вижда от клиентите.
  assert.ok(!(await api('GET', '/api/meta')).data.catalog.find((c) => c.name === 'Превозни средства').services.includes('Винетка за година'));
  await api('PATCH', `/api/admin/services/${sid}`, { as: 'op', body: { serviceStatus: 'Публикувана' } });
  const meta = (await api('GET', '/api/meta')).data;
  assert.ok(meta.catalog.find((c) => c.name === 'Превозни средства').services.includes('Винетка за година'));
  assert.equal(meta.serviceInfo['Винетка за година'].fields.length, 2);
  assert.equal(meta.serviceInfo['Винетка за година'].feeCents, 1500);

  await register(api, 'alice');
  const missing = await api('POST', '/api/requests', { as: 'alice', body: { serviceCategory: 'Превозни средства', service: 'Винетка за година', fields: { f2: 'Самолет' } } });
  assert.equal(missing.status, 422);
  assert.ok(missing.data.error.fields['fields.f1']);
  assert.ok(missing.data.error.fields['fields.f2']);
  const ok = await api('POST', '/api/requests', { as: 'alice', body: { serviceCategory: 'Превозни средства', service: 'Винетка за година', fields: { f1: 'СА1234ВВ', f2: 'Лек' } } });
  assert.equal(ok.status, 201);
  assert.match(store.tables.requests[0].details, /Регистрационен номер: СА1234ВВ\nКатегория: Лек/);

  // Скриване на услуга от основния каталог.
  await api('POST', '/api/admin/services', { as: 'op', body: { serviceName: 'Портали', serviceCategory: 'Електронни услуги', serviceStatus: 'Скрита' } });
  assert.ok(!(await api('GET', '/api/meta')).data.catalog.find((c) => c.name === 'Електронни услуги').services.includes('Портали'));
  assert.equal((await api('POST', '/api/requests', { as: 'alice', body: { serviceCategory: 'Електронни услуги', service: 'Портали', details: 'Опит за скрита услуга.' } })).status, 422);
});

test('конструктор: услуга само за фирми се отказва на физическо лице', async () => {
  const { api } = setup();
  await api('POST', '/api/admin/services', { as: 'op', body: { serviceName: 'Годишен отчет', serviceCategory: 'Обслужване на фирми', personTypes: ['Юридическо лице'], serviceStatus: 'Публикувана' } });
  await register(api, 'alice');
  const res = await api('POST', '/api/requests', { as: 'alice', body: { serviceCategory: 'Обслужване на фирми', service: 'Годишен отчет', details: 'Отчет за 2026 г.' } });
  assert.equal(res.status, 422);
  assert.match(res.data.error.message, /юридическо лице/);
});

test('конструктор: услуга само за фирми се заявява от името на фирма от „Моите фирми“', async () => {
  const { api, store } = setup();
  await api('POST', '/api/admin/services', { as: 'op', body: { serviceName: 'Годишен отчет', serviceCategory: 'Обслужване на фирми', personTypes: ['Юридическо лице'], serviceStatus: 'Публикувана' } });
  await register(api, 'alice');
  const cid = (await api('POST', '/api/companies', { as: 'alice', body: { eik: '123456786' } })).data.company.id;
  const res = await api('POST', '/api/requests', { as: 'alice', body: { serviceCategory: 'Обслужване на фирми', service: 'Годишен отчет', details: 'Отчет за 2026 г.', companyId: cid } });
  assert.equal(res.status, 201);
  assert.equal(store.tables.requests[0].companyId, cid);
  // Чужда фирма не дава това право.
  await register(api, 'bob');
  const denied = await api('POST', '/api/requests', { as: 'bob', body: { serviceCategory: 'Обслужване на фирми', service: 'Годишен отчет', details: 'Отчет за 2026 г.', companyId: cid } });
  assert.equal(denied.status, 422);
});

test('каталог: държавна такса, варианти и подробности за основните услуги', async () => {
  const { api, store } = setup();
  // Основните услуги идват с проверената държавна такса от тарифата.
  let meta = (await api('GET', '/api/meta')).data;
  const ood = meta.serviceInfo['Регистрация на ООД или ЕООД'];
  assert.equal(ood.stateFeeCents, 2812);
  assert.match(ood.stateFeeSource, /^https:\/\/www\.registryagency\.bg\//);
  assert.equal(ood.featured, true);
  assert.ok(ood.checklist.length > 0);
  assert.equal(meta.serviceInfo['Промени по партидата на ООД или ЕООД'].stateFeeCents, 767);

  // Списъкът за конструктора дава подробностите на основните услуги за попълване.
  const list = (await api('GET', '/api/admin/services', { as: 'op' })).data;
  assert.equal(list.builtIn.find((b) => b.name === 'Регистрация на ООД или ЕООД').info.stateFeeCents, 2812);

  // Проверка на сумите, връзката и вариантите.
  const base = { serviceName: 'Скица експрес', serviceCategory: 'Имоти', personTypes: ['Физическо лице'], serviceStatus: 'Публикувана', fee: '20', legalDays: 7 };
  const bad = await api('POST', '/api/admin/services', { as: 'op', body: {
    ...base, stateFee: 'десет', stateFeeSource: 'http://example.com',
    variants: [{ label: 'Бърза', fee: 'x', days: 400 }, { label: '' }],
  } });
  assert.equal(bad.status, 422);
  const errs = bad.data.error.fields;
  for (const k of ['stateFee', 'stateFeeSource', 'variants.0.fee', 'variants.0.days', 'variants.1.label']) assert.ok(errs[k], k);
  const dup = await api('POST', '/api/admin/services', { as: 'op', body: { ...base, variants: [{ label: 'Бърза' }, { label: 'Бърза' }] } });
  assert.equal(dup.status, 422);
  assert.ok(dup.data.error.fields.variants);
  const many = await api('POST', '/api/admin/services', { as: 'op', body: { ...base, variants: Array.from({ length: 31 }, (_, i) => ({ label: `В${i}` })) } });
  assert.equal(many.status, 422);

  const created = await api('POST', '/api/admin/services', { as: 'op', body: {
    ...base, stateFee: '10,00', stateFeeNote: 'по тарифата на АГКК', stateFeeSource: 'https://www.cadastre.bg/', outcome: 'Скица в PDF', keywords: 'скица, кадастър', featured: true,
    variants: [{ label: 'Обикновена', fee: '', stateFee: '', days: '' }, { label: 'Експресна', fee: '35', stateFee: '20', days: 1 }],
  } });
  assert.equal(created.status, 201);
  meta = (await api('GET', '/api/meta')).data;
  const info = meta.serviceInfo['Скица експрес'];
  assert.equal(info.stateFeeCents, 1000);
  assert.equal(info.feeCents, 2000);
  assert.equal(info.featured, true);
  assert.equal(info.outcome, 'Скица в PDF');
  assert.deepEqual(info.variants, [
    { label: 'Обикновена', feeCents: null, stateFeeCents: null, days: null },
    { label: 'Експресна', feeCents: 3500, stateFeeCents: 2000, days: 1 },
  ]);

  // Клиентът трябва да избере съществуващ вариант; изборът влиза в описанието.
  await register(api, 'alice');
  const req = { serviceCategory: 'Имоти', service: 'Скица експрес', details: 'Скица на апартамент в София.' };
  const none = await api('POST', '/api/requests', { as: 'alice', body: req });
  assert.equal(none.status, 422);
  assert.ok(none.data.error.fields.variant);
  assert.equal((await api('POST', '/api/requests', { as: 'alice', body: { ...req, variant: 'Светкавична' } })).status, 422);
  const ok = await api('POST', '/api/requests', { as: 'alice', body: { ...req, variant: 'Експресна' } });
  assert.equal(ok.status, 201);
  assert.match(store.tables.requests[0].details, /^Вариант: Експресна\nСкица на апартамент/);

  // Скрита основна услуга изчезва и от подробностите.
  await api('POST', '/api/admin/services', { as: 'op', body: { serviceName: 'Регистрация на ООД или ЕООД', serviceCategory: 'Търговски регистър', serviceStatus: 'Скрита' } });
  meta = (await api('GET', '/api/meta')).data;
  assert.equal(meta.serviceInfo['Регистрация на ООД или ЕООД'], undefined);
  assert.ok(!meta.catalog.some((c) => c.services.includes('Регистрация на ООД или ЕООД')));
});
