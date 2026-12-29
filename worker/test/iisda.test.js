// Внасяне на основните услуги в каталога и връзката с Административния регистър (ИИСДА) с подставен регистър.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp, SESSION_COOKIE } from '../src/app.js';
import { signToken } from '../src/crypto.js';
import { CATALOG } from '../src/catalog.js';
import { parseDetails, requesterHeaders, rfc8187, suggestion, termDays, toCents } from '../src/iisda.js';
import { MemoryStore } from '../src/store.js';

const ORIGIN = 'https://portal.test';
const env = { PORTAL_ORIGIN: ORIGIN, SESSION_SECRET: 'test-secret', MAIL_ENABLED: 'true', MAIL_NOREPLY: 'no-reply@portal.test' };
const SHELL = '<!DOCTYPE html><html lang="bg"><head><title>Каталог</title><meta name="description" content="x"><link rel="canonical" href="https://portal.test/"></head><body><main id="main"><!--seo--></main></body></html>';

// Отговорите са съкратени копия на истинските от iisda.government.bg (v3).
const envelope = (op, inner) => `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><${op}Response xmlns="http://iisda.government.bg/AdmServices/IntegrationServices/v3">${inner}</${op}Response></s:Body></s:Envelope>`;
const mainData = envelope('SearchAdmServiceMainData', '<SearchAdmServiceMainDataResult><AdmServiceMainDataType ServiceNumber="360" SectionName="Услуги, предоставяни от централни администрации" Name="Издаване на скица на поземлен имот в урбанизирана територия" Description="Скица" IsFromEU="false" IsInternalAdminService="false" IsRegime="false"/></SearchAdmServiceMainDataResult>');
const batches = envelope('SearchBatchesForAdmService', '<SearchBatchesForAdmServiceResult ServiceNumber="360" ServiceStatus="Registered"><BatchIdentNumber xmlns="http://iisda.government.bg/AdmServices/">0000000587</BatchIdentNumber></SearchBatchesForAdmServiceResult>');
const ras = '<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><SearchBatchesIdentificationInfoResponse><SearchBatchesIdentificationInfoResult><BatchIdentificationInfoType BatchID="587" Type="AdmStructure" IdentificationNumber="0000000587" Name="Агенция по геодезия, картография и кадастър" UIC="130362903" Status="Active"/></SearchBatchesIdentificationInfoResult></SearchBatchesIdentificationInfoResponse></s:Body></s:Envelope>';
const details = (normal) => envelope('SearchAdmServices', `<SearchAdmServicesResult><AdmServiceBatchDataType>
<AdmServiceData ServiceNumber="360" Name="Издаване на скица на поземлен имот в урбанизирана територия" IsProvided="true" xmlns="http://iisda.government.bg/AdmServices/v3"><LegalBasis RegulatoryActName="Закон за кадастъра и имотния регистър" xmlns="http://iisda.government.bg/AdmServices/"><StructuredData Article="49б"/></LegalBasis><Description xmlns="http://iisda.government.bg/AdmServices/">Агенцията издава скица на поземлен имот.</Description></AdmServiceData>
<AdmServiceBatchInfo ServiceID="13587" BatchUIC="130362903" BatchName="Агенция по геодезия, картография и кадастър" ServiceNumber="360" Name="Издаване на скица на поземлен имот в урбанизирана територия" ProvisionEAddress="https://kais.cadastre.bg" PublicAdmServiceInfoPreviewUrl="http://iisda.government.bg/ras/adm_structures/organigram/587" RequiredSecurityLevel="Low" xmlns="http://iisda.government.bg/AdmServices/v3">
<PaymentInfo PaymentKind="Charge" PaymentGenerationKind="Fixed" NormalCost="${normal}" FastCost="40" Currency="BGN" xmlns="http://iisda.government.bg/AdmServices/v2"><PaymentMethods xmlns="http://iisda.government.bg/AdmServices/">Bank</PaymentMethods><Explanations xmlns="http://iisda.government.bg/AdmServices/"><![CDATA[<p>Таксата се предплаща.</p>]]></Explanations></PaymentInfo>
<GrantTerm xmlns="http://iisda.government.bg/AdmServices/v2">Обикновена услуга - 7 работни дни  Бърза услуга - 3 работни дни</GrantTerm>
<ServiceApplicationMethods xmlns="http://iisda.government.bg/AdmServices/v2"><Method xmlns="http://iisda.government.bg/AdmServices/">ApplicationByEPortal</Method></ServiceApplicationMethods>
<Stages xmlns="http://iisda.government.bg/AdmServices/v2"><Stage Name="Необходими документи" xmlns="http://iisda.government.bg/AdmServices/"><Description><![CDATA[<p>Заявление;</p><p>Документ за самоличност &ndash; при заявяване на място;</p>]]></Description></Stage></Stages>
<ModelDocuments xmlns="http://iisda.government.bg/AdmServices/v2"><Document Name="Заявление за извършване на услуги от КККР" DocumentDownloadUrl="https://iisda.government.bg/adm_services/service_sample_file/13587_150347" xmlns="http://iisda.government.bg/AdmServices/"/></ModelDocuments>
</AdmServiceBatchInfo></AdmServiceBatchDataType></SearchAdmServicesResult>`);

function setup() {
  const clock = { t: Date.parse('2026-12-01T09:00:00Z') };
  const store = new MemoryStore({
    operators: [
      { id: 'op@bulmail.eu', fullName: 'Оператор Едно', isActive: 'Да', role: 'Администратор', sessionVersion: '0' },
      { id: 'plain@bulmail.eu', fullName: 'Обикновен', isActive: 'Да', role: 'Оператор', sessionVersion: '0' },
    ],
  });
  const registry = { normal: '20', calls: [] };
  const fetchImpl = async (url, init = {}) => {
    const action = /action="([^"]+)"/.exec(init.headers?.['content-type'] || '')?.[1] || '';
    registry.calls.push({ url: String(url), action, headers: init.headers, body: init.body });
    const op = action.split('/').pop();
    const body = { SearchAdmServiceMainData: mainData, SearchBatchesForAdmService: batches, SearchBatchesIdentificationInfo: ras, SearchAdmServices: details(registry.normal) }[op];
    if (!body) return new Response('not found', { status: 404 });
    return new Response(body, { status: 200, headers: { 'content-type': 'application/soap+xml' } });
  };
  const app = createApp({ env, store, fetchImpl, now: () => new Date(clock.t), fetchShell: async () => SHELL });
  const api = async (method, path, { as, body } = {}) => {
    const users = {
      alice: { sub: 'google:alice', provider: 'google', email: 'alice@example.com' },
      op: { sub: 'operator:op@bulmail.eu', provider: 'operator', principalId: 'op@bulmail.eu', ver: '0' },
      plain: { sub: 'operator:plain@bulmail.eu', provider: 'operator', principalId: 'plain@bulmail.eu', ver: '0' },
    };
    const headers = {};
    if (as) headers.cookie = `${SESSION_COOKIE}=${await signToken(users[as], env.SESSION_SECRET, 3600, clock.t)}`;
    if (method !== 'GET') headers.origin = ORIGIN;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await app(new Request(`${ORIGIN}${path}`, { method, headers, body: body && JSON.stringify(body), redirect: 'manual' }));
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { status: res.status, data };
  };
  return { store, clock, api, app, registry };
}
const servicesOf = (meta) => meta.catalog.flatMap((c) => c.services.map((s) => `${c.name} / ${s}`)).sort();
const importAll = async (api) => {
  let r;
  let rounds = 0;
  do { r = await api('POST', '/api/admin/services/import-built-in', { as: 'op' }); rounds++; assert.equal(r.status, 200, JSON.stringify(r.data)); } while (r.data.remaining > 0 && rounds < 20);
  return rounds;
};

test('ИИСДА: разчитане на отговора, превръщане на лева в евро и предложение за услугата', () => {
  const d = parseDetails(details('20'));
  assert.equal(d.number, 360);
  assert.equal(d.batchName, 'Агенция по геодезия, картография и кадастър');
  assert.equal(d.url, 'https://iisda.government.bg/ras/adm_structures/organigram/587');
  assert.equal(d.payment.normalCents, 1023);
  assert.equal(d.payment.fastCents, 2045);
  assert.deepEqual(d.methods, ['през портал за електронни услуги']);
  assert.equal(d.documents[0].name, 'Заявление за извършване на услуги от КККР');
  assert.deepEqual(d.legalBasis, ['чл. 49б от Закон за кадастъра и имотния регистър']);
  const s = suggestion(d);
  assert.equal(s.stateFeeCents, 1023);
  assert.equal(s.legalDays, 7);
  assert.deepEqual(s.variants.map((v) => [v.label, v.stateFeeCents, v.days]), [['Обикновена', 1023, 7], ['Бърза', 2045, 3]]);
  assert.deepEqual(s.checklist, ['Заявление', 'Документ за самоличност – при заявяване на място']);
  assert.equal(s.stateFeeNote, '', 'без препратки към регистъра за клиента');
  assert.equal(s.stateFeeSource, undefined);
  assert.equal(toCents('28.12', 'EUR'), 2812);
  assert.equal(toCents('x', 'EUR'), null);
  assert.deepEqual(termDays('30 дни'), { normal: 30 });
  assert.equal(rfc8187('Администрация'), "UTF-8''%D0%90%D0%B4%D0%BC%D0%B8%D0%BD%D0%B8%D1%81%D1%82%D1%80%D0%B0%D1%86%D0%B8%D1%8F");
  assert.deepEqual(requesterHeaders({ eik: '123', name: 'БУЛАДМИН', email: '' }).missing.length, 3);
});

test('внасяне: основните услуги стават записи в каталога, без загуба и без двойни', async () => {
  const { api, store } = setup();
  const before = servicesOf((await api('GET', '/api/meta')).data);
  assert.equal((await api('POST', '/api/admin/services/import-built-in', { as: 'plain' })).status, 403);
  // Основна услуга, редактирана преди внасянето, пази промените си.
  const edited = await api('POST', '/api/admin/services', { as: 'op', body: { serviceName: 'Портали', serviceCategory: 'Електронни услуги', serviceStatus: 'Публикувана', description: 'Моето описание' } });
  assert.equal(edited.status, 201);
  const rounds = await importAll(api);
  assert.ok(rounds > 1, 'внася се на части');
  const total = CATALOG.reduce((n, c) => n + c.services.length, 0);
  assert.equal(store.tables.services.length, total);
  assert.deepEqual(servicesOf((await api('GET', '/api/meta')).data), before);
  const list = (await api('GET', '/api/admin/services', { as: 'op' })).data;
  assert.equal(list.builtIn.length, 0);
  assert.equal(list.imported, total);
  assert.equal(list.services.find((s) => s.serviceName === 'Портали').description, 'Моето описание');
  const ood = list.services.find((s) => s.serviceName === 'Регистрация на ООД или ЕООД');
  assert.ok(ood.form.sections.length >= 3, 'формулярът е внесен');
  assert.equal(ood.slug, 'registratsiya-na-ood-ili-eood');
  assert.equal(ood.stateFeeCents, 2812);
  // Отново: нищо не се променя.
  const again = await api('POST', '/api/admin/services/import-built-in', { as: 'op' });
  assert.deepEqual(again.data, { imported: 0, removed: 0, remaining: 0, total });

  // Преименувана услуга не оставя старото име; изтритата изчезва и не се връща от основния каталог.
  const renamed = await api('PATCH', `/api/admin/services/${ood.id}`, { as: 'op', body: { serviceName: 'Учредяване на ООД или ЕООД' } });
  assert.equal(renamed.status, 200);
  const portals = list.services.find((s) => s.serviceName === 'Портали');
  assert.equal((await api('DELETE', `/api/admin/services/${portals.id}`, { as: 'op' })).data.builtIn, false);
  const meta = (await api('GET', '/api/meta')).data;
  const names = meta.catalog.flatMap((c) => c.services);
  assert.ok(names.includes('Учредяване на ООД или ЕООД'));
  assert.ok(!names.includes('Регистрация на ООД или ЕООД'));
  assert.ok(!names.includes('Портали'));
  assert.equal(meta.serviceInfo['Учредяване на ООД или ЕООД'].slug, 'registratsiya-na-ood-ili-eood', 'адресът за търсачките не се сменя');

  // Заявка по внесената услуга с формуляр минава както преди.
  await api('POST', '/api/register', { as: 'alice', body: { kind: 'individual', firstName: 'Алис', lastName: 'Иванова', phone: '+359 888 123 456', contactEmail: 'alice@example.com', city: 'София', address: 'ул. Първа 1', consent: true } });
  const req = await api('POST', '/api/requests', { as: 'alice', body: { serviceCategory: 'Електронни услуги', service: 'Регистри', details: 'Справка в регистър.' } });
  assert.equal(req.status, 201, JSON.stringify(req.data));
});

test('ИИСДА: търсене, администрации, свързване, нощна проверка и приемане на промяната', async () => {
  const { api, store, registry, app } = setup();
  // Без данни на БУЛАДМИН заявката минава без заглавията (преходен период) и админът вижда какво липсва.
  const s1 = await api('GET', '/api/admin/iisda/search?q=360', { as: 'plain' });
  assert.equal(s1.status, 200, JSON.stringify(s1.data));
  assert.equal(s1.data.results[0].number, 360);
  assert.equal(s1.data.requesterMissing.length, 3);
  assert.equal(registry.calls.at(-1).headers['x-requester-eik'], undefined);
  assert.equal((await api('GET', '/api/admin/iisda/search?q=360')).status, 401);

  await api('PATCH', '/api/admin/settings/org', { as: 'op', body: { company: { name: 'БУЛАДМИН ЕООД', eik: '123456786', email: 'office@buladmin.test' } } });
  const svc = await api('GET', '/api/admin/iisda/services/360', { as: 'op' });
  assert.equal(svc.status, 200);
  assert.deepEqual(svc.data.providers, [{ batch: '0000000587', name: 'Агенция по геодезия, картография и кадастър', uic: '130362903' }]);
  const sent = registry.calls.find((c) => c.action.endsWith('SearchBatchesForAdmService')).headers;
  assert.equal(sent['x-requester-eik'], '123456786');
  assert.equal(sent['x-requester-name'], rfc8187('БУЛАДМИН ЕООД'));
  assert.equal(sent['x-requester-email'], 'office@buladmin.test');
  assert.doesNotMatch(registry.calls.map((c) => c.body).join(''), /alice|ЕГН/);

  const det = await api('GET', '/api/admin/iisda/services/360/587', { as: 'op' });
  assert.equal(det.status, 200);
  assert.equal(det.data.suggestion.stateFeeCents, 1023);

  // Свързване при запис на услугата; клиентът вижда образците и връзката към регистъра.
  const created = await api('POST', '/api/admin/services', { as: 'op', body: { serviceName: 'Скица на имот', serviceCategory: 'Кадастър', serviceStatus: 'Публикувана', stateFee: '10,23', variants: [{ label: 'Обикновена', fee: '20,00', stateFee: '10,23' }, { label: 'Бърза', fee: '30,00', stateFee: '20,45' }], iisda: { number: 360, batch: '587' } } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const id = created.data.service.id;
  assert.equal(created.data.service.iisdaLink.batch, '0000000587');
  const meta = (await api('GET', '/api/meta')).data;
  // Връзката с регистъра и образците са само за служителите: каталогът и страниците за търсачките не ги показват.
  assert.equal(meta.serviceInfo['Скица на имот'].iisda, undefined);
  assert.doesNotMatch(JSON.stringify(meta), /iisda\.government\.bg/);
  const page = await app(new Request(`${ORIGIN}/uslugi/kadastar/skitsa-na-imot`));
  assert.equal(page.status, 200);
  assert.doesNotMatch(await page.text(), /iisda|Административния регистър/i);

  // Нощна проверка без промяна, после с нова такса: отбелязва се и администраторите получават писмо.
  assert.equal((await app.iisdaDaily()).iisdaChanged, 0);
  registry.normal = '25';
  const mailsBefore = store.sentMail.length;
  const run = await app.iisdaDaily();
  assert.equal(run.iisdaChanged, 1);
  assert.equal(run.iisdaChecked, 1);
  const mail = store.sentMail.slice(mailsBefore);
  assert.deepEqual(mail.map((m) => m.to), ['op@bulmail.eu']);
  assert.match(mail[0].text, /20 лв\. → 25 лв\./);
  assert.equal((await app.iisdaDaily()).iisdaChanged, 0, 'същата промяна не се праща отново');
  let row = (await api('GET', '/api/admin/services', { as: 'op' })).data.services.find((s) => s.id === id);
  assert.equal(row.iisdaLink.change.changes[0].label, 'Такса (обикновена)');

  assert.equal((await api('POST', `/api/admin/services/${id}/iisda`, { as: 'plain', body: { apply: true } })).status, 403);
  const accepted = await api('POST', `/api/admin/services/${id}/iisda`, { as: 'op', body: { apply: true } });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
  row = accepted.data.service;
  assert.equal(row.iisdaLink.change, null);
  assert.equal(row.stateFeeCents, 1278);
  assert.deepEqual(row.variants.map((v) => [v.label, v.feeCents, v.stateFeeCents]), [['Обикновена', 2000, 1278], ['Бърза', 3000, 2045]]);

  // Махане на връзката.
  const unlinked = await api('PATCH', `/api/admin/services/${id}`, { as: 'op', body: { iisda: null } });
  assert.equal(unlinked.data.service.iisdaLink, null);
  assert.equal((await api('POST', '/api/admin/services', { as: 'op', body: { serviceName: 'Друга', serviceCategory: 'Кадастър', iisda: { number: 360, batch: 'abc' } } })).status, 422);
});

test('внасяне: двойни записи се почистват (остава последно промененият), едновременното внасяне не оставя двойни', async () => {
  const { api, store } = setup();
  const total = CATALOG.reduce((n, c) => n + c.services.length, 0);
  // Две внасяния едновременно (два раздела), докрай.
  await Promise.all([importAll(api), importAll(api)]);
  const names = store.tables.services.map((s) => s.serviceName);
  assert.equal(names.length, total, 'без двойни');
  assert.equal(new Set(names).size, total);

  // Двойник, останал от преди поправката: каталогът ползва променения, а почистването маха другия.
  const ood = store.tables.services.find((s) => s.serviceName === 'Регистрация на ООД или ЕООД');
  store.tables.services.push({ ...ood, id: 'SV-old-copy', updatedAt: '2026-11-01T00:00:00Z' });
  assert.equal((await api('PATCH', `/api/admin/services/${ood.id}`, { as: 'op', body: { availability: 'Временно спряна' } })).status, 200);
  assert.equal((await api('GET', '/api/meta')).data.serviceInfo['Регистрация на ООД или ЕООД'].availability, 'Временно спряна');
  await api('POST', '/api/register', { as: 'alice', body: { kind: 'company', companyName: 'Алфа ООД', eik: '123456786', representative: 'Алис Иванова', phone: '+359 888 123 456', contactEmail: 'alice@example.com', city: 'София', address: 'ул. Първа 1', consent: true } });
  const blocked = await api('POST', '/api/requests', { as: 'alice', body: { serviceCategory: 'Търговски регистър', service: 'Регистрация на ООД или ЕООД', details: 'Нова фирма.' } });
  assert.equal(blocked.status, 422);
  assert.match(blocked.data.error.message, /временно не се предлага/);
  assert.equal((await api('GET', '/api/admin/services', { as: 'op' })).data.duplicates, 1);
  const clean = await api('POST', '/api/admin/services/import-built-in', { as: 'op' });
  assert.equal(clean.data.removed, 1);
  const left = store.tables.services.filter((s) => s.serviceName === 'Регистрация на ООД или ЕООД');
  assert.deepEqual(left.map((s) => [s.id, s.availability]), [[ood.id, 'Временно спряна']]);
  assert.equal((await api('GET', '/api/admin/services', { as: 'op' })).data.duplicates, 0);
});

test('ИИСДА: имейл за известия от „Настройки“ и страницата със състоянието', async () => {
  const { api, store, registry, app } = setup();
  assert.equal((await api('PATCH', '/api/admin/settings/org', { as: 'op', body: { company: { name: 'БУЛАДМИН ЕООД', notifyEmail: 'не-е-имейл' } } })).status, 422);
  assert.equal((await api('PATCH', '/api/admin/settings/org', { as: 'op', body: { company: { name: 'БУЛАДМИН ЕООД', notifyEmail: 'Office@Buladmin.test; iisda@buladmin.test' } } })).status, 200);
  const created = await api('POST', '/api/admin/services', { as: 'op', body: { serviceName: 'Скица', serviceCategory: 'Кадастър', serviceStatus: 'Публикувана', iisda: { number: 360, batch: '587' } } });
  assert.equal(created.status, 201);
  registry.normal = '30';
  const before = store.sentMail.length;
  assert.equal((await app.iisdaDaily()).iisdaChanged, 1);
  assert.deepEqual(store.sentMail.slice(before).map((m) => m.to), ['office@buladmin.test', 'iisda@buladmin.test']);
  const status = await api('GET', '/api/admin/iisda/status', { as: 'plain' });
  assert.equal(status.status, 200);
  assert.equal(status.data.notifyEmail, 'office@buladmin.test, iisda@buladmin.test');
  assert.deepEqual(status.data.linked.map((x) => [x.serviceName, x.number, !!x.change]), [['Скица', 360, true]]);
});

test('ИИСДА: няколко администрации, всяка със своята такса като избор за клиента; промяна само при една', async () => {
  const { store } = setup();
  const fees = { '0000000587': '20', '0000000600': '30' };
  const names = { '0000000587': 'Община Плевен', '0000000600': 'Община Долни Дъбник' };
  const fetchImpl = async (url, init = {}) => {
    const op = (/action="([^"]+)"/.exec(init.headers?.['content-type'] || '')?.[1] || '').split('/').pop();
    if (op === 'SearchBatchesForAdmService') return new Response(envelope(op, '<SearchBatchesForAdmServiceResult ServiceNumber="360" ServiceStatus="Registered"><BatchIdentNumber>0000000587</BatchIdentNumber><BatchIdentNumber>0000000600</BatchIdentNumber></SearchBatchesForAdmServiceResult>'));
    if (op === 'SearchBatchesIdentificationInfo') return new Response(`<r>${Object.entries(names).map(([k, v]) => `<BatchIdentificationInfoType IdentificationNumber="${k}" Name="${v}" Status="Active"/>`).join('')}</r>`);
    if (op === 'SearchAdmServiceMainData') return new Response(mainData);
    if (op === 'SearchAdmServices') {
      const b = /<batchIdentificationNumber>(\d+)</.exec(init.body)[1];
      return new Response(details(fees[b]).replace(/BatchName="[^"]*"/, `BatchName="${names[b]}"`));
    }
    return new Response('', { status: 404 });
  };
  const clock = { t: Date.parse('2026-12-01T09:00:00Z') };
  const app = createApp({ env, store, fetchImpl, now: () => new Date(clock.t), fetchShell: async () => SHELL });
  const call = async (method, path, body) => {
    const headers = { cookie: `${SESSION_COOKIE}=${await signToken({ sub: 'operator:op@bulmail.eu', provider: 'operator', principalId: 'op@bulmail.eu', ver: '0' }, env.SESSION_SECRET, 3600, clock.t)}` };
    if (method !== 'GET') headers.origin = ORIGIN;
    if (body) headers['content-type'] = 'application/json';
    const res = await app(new Request(`${ORIGIN}${path}`, { method, headers, body: body && JSON.stringify(body) }));
    return { status: res.status, data: await res.json() };
  };
  const prov = await call('GET', '/api/admin/iisda/services/360');
  assert.equal(prov.data.providers.length, 2);
  const cmp = await call('GET', '/api/admin/iisda/services/360/compare?batches=587,600');
  assert.equal(cmp.status, 200, JSON.stringify(cmp.data));
  assert.deepEqual(cmp.data.suggestion.variants.map((v) => [v.label, v.stateFeeCents, v.days]), [
    ['Община Плевен', 1023, 7], ['Община Плевен, бърза', 2045, 3], ['Община Долни Дъбник', 1534, 7], ['Община Долни Дъбник, бърза', 2045, 3],
  ]);
  assert.equal(cmp.data.suggestion.stateFeeNote, 'според избраната администрация');
  const variants = cmp.data.suggestion.variants.map((v) => ({ label: v.label, fee: '25,00', stateFee: (v.stateFeeCents / 100).toFixed(2).replace('.', ','), days: v.days, batch: v.batch, tier: v.tier }));
  const created = await call('POST', '/api/admin/services', { serviceName: 'Удостоверение от общината', serviceCategory: 'Имоти', serviceStatus: 'Публикувана', variants, iisda: { number: 360, batches: ['587', '600'] } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const id = created.data.service.id;
  assert.deepEqual(created.data.service.iisdaLink.offices.map((o) => o.batchName), ['Община Плевен', 'Община Долни Дъбник']);
  assert.equal(created.data.service.variants[2].batch, '0000000600');

  fees['0000000600'] = '40';
  const run = await app.iisdaDaily();
  assert.equal(run.iisdaChanged, 1);
  const row = (await call('GET', '/api/admin/services')).data.services.find((s) => s.id === id);
  assert.deepEqual(row.iisdaLink.change.changes.map((c) => c.label), ['Община Долни Дъбник: Такса (обикновена)']);
  const ok = await call('POST', `/api/admin/services/${id}/iisda`, { apply: true });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.data.service.variants.map((v) => [v.label, v.feeCents, v.stateFeeCents]), [
    ['Община Плевен', 2500, 1023], ['Община Плевен, бърза', 2500, 2045], ['Община Долни Дъбник', 2500, 2045], ['Община Долни Дъбник, бърза', 2500, 2045],
  ]);
  // Клиентът избира администрацията като вариант.
  await app(new Request(`${ORIGIN}/api/meta`));
  const meta = await (await app(new Request(`${ORIGIN}/api/meta`))).json();
  assert.equal(meta.serviceInfo['Удостоверение от общината'].variants.length, 4);
  assert.ok(!JSON.stringify(meta.serviceInfo['Удостоверение от общината']).includes('0000000600'));
});

test('ИИСДА: всички администрации (над 10) — таблица в KV, клиентът избира от списък, нощна проверка на части', async () => {
  const { store } = setup();
  const all = Array.from({ length: 12 }, (_, i) => String(601 + i).padStart(10, '0'));
  const fees = Object.fromEntries(all.map((b, i) => [b, String(10 + i)]));
  const nameOf = (b) => `Община ${Number(b)}`;
  const fetchImpl = async (url, init = {}) => {
    const op = (/action="([^"]+)"/.exec(init.headers?.['content-type'] || '')?.[1] || '').split('/').pop();
    if (op === 'SearchBatchesForAdmService') return new Response(envelope(op, `<SearchBatchesForAdmServiceResult ServiceNumber="2016" ServiceStatus="Registered">${all.map((b) => `<BatchIdentNumber>${b}</BatchIdentNumber>`).join('')}</SearchBatchesForAdmServiceResult>`));
    if (op === 'SearchBatchesIdentificationInfo') return new Response(`<r>${all.map((b) => `<BatchIdentificationInfoType IdentificationNumber="${b}" Name="${nameOf(b)}" Status="Active"/>`).join('')}</r>`);
    if (op === 'SearchAdmServiceMainData') return new Response(mainData);
    if (op === 'SearchAdmServices') {
      const b = /<batchIdentificationNumber>(\d+)</.exec(init.body)[1];
      return new Response(details(fees[b]).replace(/BatchName="[^"]*"/, `BatchName="${nameOf(b)}"`));
    }
    return new Response('', { status: 404 });
  };
  const clock = { t: Date.parse('2026-12-01T09:00:00Z') };
  const app = createApp({ env, store, fetchImpl, now: () => new Date(clock.t), fetchShell: async () => SHELL });
  const users = {
    op: { sub: 'operator:op@bulmail.eu', provider: 'operator', principalId: 'op@bulmail.eu', ver: '0' },
    alice: { sub: 'google:alice', provider: 'google', email: 'alice@example.com' },
  };
  const call = async (method, path, body, as = 'op') => {
    const headers = as ? { cookie: `${SESSION_COOKIE}=${await signToken(users[as], env.SESSION_SECRET, 3600, clock.t)}` } : {};
    if (method !== 'GET') headers.origin = ORIGIN;
    if (body) headers['content-type'] = 'application/json';
    const res = await app(new Request(`${ORIGIN}${path}`, { method, headers, body: body && JSON.stringify(body) }));
    return { status: res.status, data: await res.json() };
  };
  // Зареждане на части: до 20 наведнъж.
  assert.equal((await call('GET', `/api/admin/iisda/services/2016/compare?rows=1&batches=${Array(21).fill('601').join(',')}`)).status, 422);
  const chunk = await call('GET', `/api/admin/iisda/services/2016/compare?rows=1&batches=${all.map(Number).join(',')}`);
  assert.equal(chunk.status, 200, JSON.stringify(chunk.data));
  assert.equal(chunk.data.rows.length, 12);
  assert.deepEqual(chunk.data.rows[0].f, [511, 2045, null]);
  assert.match(chunk.data.stage, /^[0-9a-f]{8}$/);

  const created = await call('POST', '/api/admin/services', { serviceName: 'Удостоверение за наследници', serviceCategory: 'Имоти', serviceStatus: 'Публикувана', fee: '30,00', variants: [], iisda: { number: 2016, batches: all, stages: [chunk.data.stage, '../x'] } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const link = created.data.service.iisdaLink;
  assert.equal(link.mode, 'table');
  assert.equal(link.count, 12);
  assert.ok(JSON.stringify(link).length < 600);

  const meta = await (await app(new Request(`${ORIGIN}/api/meta`))).json();
  const info = meta.serviceInfo['Удостоверение за наследници'];
  assert.equal(info.officeCount, 12);
  assert.ok(!JSON.stringify(info).includes(link.table));
  const offices = await call('GET', `/api/catalog/offices?service=${encodeURIComponent('Удостоверение за наследници')}`, null, null);
  assert.equal(offices.status, 200);
  assert.equal(offices.data.offices.length, 12);
  const o605 = offices.data.offices.find((o) => o.name === 'Община 605');
  assert.deepEqual(o605.tiers.map((t) => [t.tier, t.stateFeeCents, t.days]), [['normal', 716, 7], ['fast', 2045, 3]]);

  await call('POST', '/api/register', { kind: 'individual', firstName: 'Алис', lastName: 'Иванова', phone: '+359 888 123 456', contactEmail: 'alice@example.com', city: 'София', address: 'ул. Първа 1', consent: true }, 'alice');
  const none = await call('POST', '/api/requests', { serviceCategory: 'Имоти', service: 'Удостоверение за наследници', details: 'За баба ми.' }, 'alice');
  assert.equal(none.status, 422);
  assert.ok(none.data.error.fields.office);
  const ok = await call('POST', '/api/requests', { serviceCategory: 'Имоти', service: 'Удостоверение за наследници', details: 'За баба ми.', office: o605.batch, tier: 'fast' }, 'alice');
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  assert.match(ok.data.request.details, /^Администрация: Община 605, бърза — държавна такса 20,45 €, срок 3 дни\nЗа баба ми\.$/);

  // Нощна проверка: промяна при една община; таблицата се проверява изцяло (12 < 120 на нощ).
  fees['0000000607'] = '50';
  const run = await app.iisdaDaily();
  assert.equal(run.iisdaChanged, 1);
  const row = (await call('GET', '/api/admin/services')).data.services.find((s) => s.serviceName === 'Удостоверение за наследници');
  assert.deepEqual(row.iisdaLink.change.changes.map((c) => c.label), ['Община 607: Такса (обикновена)']);
  const again = await app.iisdaDaily();
  assert.equal(again.iisdaChanged, 0); // същата промяна не се съобщава втори път
  const accepted = await call('POST', `/api/admin/services/${row.id}/iisda`, { apply: true });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
  assert.equal(accepted.data.service.iisdaLink.change, null);
  const after = await call('GET', `/api/catalog/offices?service=${encodeURIComponent('Удостоверение за наследници')}`, null, null);
  assert.equal(after.data.offices.find((o) => o.name === 'Община 607').tiers[0].stateFeeCents, 2556);
});
