// Каталогът, управляван от портала: банкова сметка, формуляри със секции и ЕГН, наличност, изтриване,
// категории, кодове за отстъпка и страниците за търсачките.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp, SESSION_COOKIE } from '../src/app.js';
import { signToken } from '../src/crypto.js';
import { readFormDefinition } from '../src/formdef.js';
import { FORMS } from '../src/catalog.js';
import { MemoryStore } from '../src/store.js';

const ORIGIN = 'https://portal.test';
const env = { PORTAL_ORIGIN: ORIGIN, SESSION_SECRET: 'test-secret', MAIL_ENABLED: 'true', MAIL_NOREPLY: 'no-reply@portal.test' };
const SHELL = '<!DOCTYPE html><html lang="bg"><head><title>Каталог</title><meta name="description" content="x"><link rel="canonical" href="https://portal.test/"></head><body><main id="main"><!--seo--></main></body></html>';
const EGN = '7501011232';

function setup() {
  const clock = { t: Date.parse('2026-12-01T09:00:00Z') };
  const store = new MemoryStore({
    operators: [
      { id: 'op@bulmail.eu', fullName: 'Оператор Едно', isActive: 'Да', role: 'Администратор', sessionVersion: '0' },
      { id: 'plain@bulmail.eu', fullName: 'Обикновен', isActive: 'Да', role: 'Оператор', sessionVersion: '0' },
    ],
  });
  const app = createApp({ env, store, now: () => new Date(clock.t), fetchShell: async () => SHELL });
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
    return { status: res.status, data, res };
  };
  return { store, clock, api };
}
const register = (api) => api('POST', '/api/register', { as: 'alice', body: {
  kind: 'individual', firstName: 'Алис', lastName: 'Иванова', phone: '+359 888 123 456', contactEmail: 'alice@example.com', city: 'София', address: 'ул. Първа 1', consent: true,
} });
const offerBody = { lines: [{ label: 'Възнаграждение', amount: '40,00' }, { label: 'Държавна такса', amount: '10,00', passThrough: true }], delivery: [{ method: 'Изтегляне от портала', amount: '0' }], validDays: 14 };

test('банкова сметка: въвежда се в портала с проверка на IBAN и излиза при плащане', async () => {
  const { api } = setup();
  assert.equal((await api('PATCH', '/api/admin/settings/org', { as: 'plain', body: { bank: { iban: 'BG80BNBG96611020345678', holder: 'БУЛАДМИН' } } })).status, 403);
  const bad = await api('PATCH', '/api/admin/settings/org', { as: 'op', body: { bank: { iban: 'BG80BNBG96611020345679', holder: 'БУЛАДМИН' }, company: { eik: '123' } } });
  assert.equal(bad.status, 422);
  assert.ok(bad.data.error.fields['bank.iban']);
  assert.ok(bad.data.error.fields['company.eik']);
  const ok = await api('PATCH', '/api/admin/settings/org', { as: 'op', body: { bank: { iban: 'bg80 bnbg 9661 1020 3456 78', holder: 'БУЛАДМИН ЕООД', bank: 'БНБ' }, company: { name: 'БУЛАДМИН ЕООД', eik: '123456786' } } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.effective.bank.iban, 'BG80BNBG96611020345678');
  assert.equal(ok.data.saved.bank.updatedBy, 'Оператор Едно');

  await register(api);
  const id = (await api('POST', '/api/requests', { as: 'alice', body: { serviceCategory: 'Електронни услуги', service: 'Портали', details: 'Регистрация.' } })).data.request.id;
  assert.equal((await api('POST', `/api/admin/requests/${id}/offers`, { as: 'op', body: offerBody })).status, 201);
  const seen = await api('GET', `/api/requests/${id}/extras`, { as: 'alice' });
  assert.equal(seen.data.bank.iban, 'BG80BNBG96611020345678');
  assert.equal(seen.data.bank.holder, 'БУЛАДМИН ЕООД');
});

test('формуляр от конструктора: секция-списък с ЕГН се проверява и пази скрито', async () => {
  const { api, store } = setup();
  const form = {
    sections: [
      { label: 'Фирмата', fields: [{ label: 'Наименование', kind: 'text', required: true }, { label: 'ЕИК', kind: 'eik', required: true }] },
      { label: 'Съдружници', list: true, item: 'съдружник', min: 1, fields: [{ label: 'Три имена', required: true }, { label: 'ЕГН', kind: 'egn', required: true }, { label: 'Дял', kind: 'percent' }] },
    ],
  };
  const created = await api('POST', '/api/admin/services', { as: 'op', body: { serviceName: 'Смяна на съдружник', serviceCategory: 'Обслужване на фирми', serviceStatus: 'Публикувана', form } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const def = created.data.service.form;
  assert.equal(def.sections.length, 2);
  assert.equal(def.thirdParties, true);
  const [firm, partners] = def.sections.map((s) => s.name);

  await register(api);
  const base = { serviceCategory: 'Обслужване на фирми', service: 'Смяна на съдружник', peopleInformed: true };
  const wrong = await api('POST', '/api/requests', { as: 'alice', body: { ...base, form: { [firm]: { f1: 'Пример ЕООД', f2: '123456786' }, [partners]: { rows: [{ f1: 'Иван Иванов', f2: '7501011233' }] } } } });
  assert.equal(wrong.status, 422);
  assert.ok(wrong.data.error.fields[`form.${partners}.0.f2`]);
  const empty = await api('POST', '/api/requests', { as: 'alice', body: { ...base, form: { [firm]: { f1: 'Пример ЕООД', f2: '123456786' }, [partners]: { rows: [] } } } });
  assert.equal(empty.status, 422);

  const ok = await api('POST', '/api/requests', { as: 'alice', body: { ...base, form: { [firm]: { f1: 'Пример ЕООД', f2: '123456786' }, [partners]: { rows: [{ f1: 'Иван Иванов', f2: EGN, f3: '50' }] } } } });
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  const r = ok.data.request;
  assert.equal(r.formKey, 'custom');
  assert.equal(r.form[partners].rows[0].f2, '••••••••32');
  assert.equal(r.formDefinition.sections[1].label, 'Съдружници');
  assert.ok(!r.details.includes(EGN));
  // В базата е цялото, а служителят също вижда скрито.
  const [row] = await store.find('requests', 'id', r.id);
  assert.ok(row.formData.includes(EGN));
  const seen = await api('GET', `/api/admin/requests/${r.id}`, { as: 'op' });
  assert.ok(!JSON.stringify(seen.data).includes(EGN));
});

test('формуляр: забранени полета, ЕГН само като вид „ЕГН“, основните формуляри се запазват непроменени', () => {
  assert.ok(readFormDefinition({ sections: [{ label: 'Плащане', fields: [{ label: 'Номер на карта' }] }] }).errors['form.sections.0.fields.0.label']);
  assert.ok(readFormDefinition({ sections: [{ label: 'Лице', fields: [{ label: 'ЕГН на лицето', kind: 'text' }] }] }).errors['form.sections.0.fields.0.kind']);
  assert.ok(readFormDefinition({ sections: [] }).errors.form);
  for (const [key, f] of Object.entries(FORMS)) {
    const { definition, errors } = readFormDefinition(structuredClone(f), f.title);
    assert.deepEqual(errors, {}, key);
    assert.deepEqual(definition.sections.map((x) => [x.name, !!x.list, x.item || '', x.optional || '']), f.sections.map((x) => [x.name, !!x.list, x.item || '', x.optional || '']), key);
    // Полетата с ЕГН, проверките и условията остават.
    const flat = (d) => d.sections.flatMap((s) => s.fields.map((x) => [s.name, x.name, x.kind || 'text', x.pattern || '', JSON.stringify(x.showIf || null), x.required === true]));
    assert.deepEqual(flat(definition), flat(f), key);
  }
});

test('наличност: временно спряна се вижда, но не се заявява; „не се предлага“ изчезва; изтриването връща основния вид', async () => {
  const { api } = setup();
  await register(api);
  const paused = await api('POST', '/api/admin/services', { as: 'op', body: { serviceName: 'Портали', serviceCategory: 'Електронни услуги', serviceStatus: 'Публикувана', availability: 'Временно спряна', availabilityNote: 'до 10 януари' } });
  assert.equal(paused.status, 201);
  let meta = (await api('GET', '/api/meta')).data;
  assert.ok(meta.catalog.find((c) => c.name === 'Електронни услуги').services.includes('Портали'));
  assert.equal(meta.serviceInfo['Портали'].availability, 'Временно спряна');
  const denied = await api('POST', '/api/requests', { as: 'alice', body: { serviceCategory: 'Електронни услуги', service: 'Портали', details: 'Опит.' } });
  assert.equal(denied.status, 422);

  assert.equal((await api('PATCH', `/api/admin/services/${paused.data.service.id}`, { as: 'op', body: { availability: 'Не се предлага' } })).status, 200);
  assert.equal((await api('PATCH', `/api/admin/services/${paused.data.service.id}`, { as: 'op', body: { availability: 'Може би' } })).status, 422);
  assert.equal((await api('POST', '/api/requests', { as: 'alice', body: { serviceCategory: 'Електронни услуги', service: 'Портали', details: 'Опит.' } })).status, 422);

  assert.equal((await api('DELETE', `/api/admin/services/${paused.data.service.id}`, { as: 'plain' })).status, 403);
  const del = await api('DELETE', `/api/admin/services/${paused.data.service.id}`, { as: 'op' });
  assert.deepEqual(del.data, { ok: true, builtIn: true });
  meta = (await api('GET', '/api/meta')).data;
  assert.equal(meta.serviceInfo['Портали'].availability, '');
  assert.equal((await api('POST', '/api/requests', { as: 'alice', body: { serviceCategory: 'Електронни услуги', service: 'Портали', details: 'Сега може.' } })).status, 201);
});

test('категории: име, описание и подредба за клиентите, скрита категория изчезва', async () => {
  const { api } = setup();
  const list = (await api('GET', '/api/admin/categories', { as: 'op' })).data;
  const first = list.categories.find((c) => c.originalName === 'Електронни услуги');
  assert.ok(first.services > 0);
  assert.ok(list.icons.length > 3);
  const made = await api('POST', '/api/admin/categories', { as: 'op', body: { originalName: 'Електронни услуги', categoryName: 'Електронен подпис и портали', description: 'Всичко онлайн.', icon: list.icons[0], sortOrder: '1', slug: 'elektronni' } });
  assert.equal(made.status, 201, JSON.stringify(made.data));
  let meta = (await api('GET', '/api/meta')).data;
  const cat = meta.catalog.find((c) => c.name === 'Електронни услуги');
  assert.equal(cat.label, 'Електронен подпис и портали');
  assert.equal(cat.slug, 'elektronni');
  assert.equal(meta.catalog[0].name, 'Електронни услуги');

  assert.equal((await api('POST', '/api/admin/categories', { as: 'op', body: { categoryName: 'Нова', slug: 'Лоша Връзка' } })).status, 422);
  assert.equal((await api('PATCH', `/api/admin/categories/${made.data.category.id}`, { as: 'op', body: { categoryStatus: 'Скрита' } })).status, 200);
  meta = (await api('GET', '/api/meta')).data;
  assert.ok(!meta.catalog.some((c) => c.name === 'Електронни услуги'));
  assert.equal((await api('DELETE', `/api/admin/categories/${made.data.category.id}`, { as: 'op' })).status, 200);
  meta = (await api('GET', '/api/meta')).data;
  assert.ok(meta.catalog.some((c) => c.name === 'Електронни услуги'));
});

test('код за отстъпка: проверка, ограничения и ред в офертата само върху цената на БУЛАДМИН', async () => {
  const { api, clock } = setup();
  assert.equal((await api('POST', '/api/admin/discounts', { as: 'op', body: { code: 'x', discountKind: 'Процент', discountValue: '10' } })).status, 422);
  const made = await api('POST', '/api/admin/discounts', { as: 'op', body: { code: 'prolet10', discountKind: 'Процент', discountValue: '10', validUntil: '2026-12-31', maxUses: 1, services: ['Портали'], discountStatus: 'Активен' } });
  assert.equal(made.status, 201, JSON.stringify(made.data));
  assert.equal(made.data.discount.code, 'PROLET10');
  assert.equal((await api('POST', '/api/admin/discounts', { as: 'op', body: { code: 'PROLET10', discountKind: 'Сума', discountValue: '5' } })).status, 409);

  await register(api);
  assert.equal((await api('POST', '/api/discounts/check', { body: { code: 'PROLET10', service: 'Портали' } })).status, 401);
  assert.equal((await api('POST', '/api/discounts/check', { as: 'alice', body: { code: 'prolet10', service: 'Портали' } })).status, 200);
  assert.equal((await api('POST', '/api/discounts/check', { as: 'alice', body: { code: 'PROLET10', service: 'Скица на имот' } })).status, 422);
  assert.equal((await api('POST', '/api/discounts/check', { as: 'alice', body: { code: 'NIAMA', service: 'Портали' } })).status, 422);

  const bad = await api('POST', '/api/requests', { as: 'alice', body: { serviceCategory: 'Електронни услуги', service: 'Портали', details: 'Регистрация с код.', discountCode: 'NIAMA' } });
  assert.equal(bad.status, 422);
  assert.ok(bad.data.error.fields.discountCode);
  const r = await api('POST', '/api/requests', { as: 'alice', body: { serviceCategory: 'Електронни услуги', service: 'Портали', details: 'Регистрация с код.', discountCode: 'prolet10' } });
  assert.equal(r.status, 201);
  assert.equal(r.data.request.discountCode, 'PROLET10');
  // Използван веднъж от един разрешен: следващата заявка е отказана.
  assert.equal((await api('POST', '/api/discounts/check', { as: 'alice', body: { code: 'PROLET10', service: 'Портали' } })).status, 422);
  assert.equal((await api('DELETE', `/api/admin/discounts/${made.data.discount.id}`, { as: 'op' })).status, 409);

  const offer = await api('POST', `/api/admin/requests/${r.data.request.id}/offers`, { as: 'op', body: offerBody });
  assert.equal(offer.status, 201, JSON.stringify(offer.data));
  const lines = offer.data.offer.lines;
  const discount = lines.find((l) => l.kind === 'discount');
  assert.equal(discount.amountCents, -400);
  assert.equal(lines.find((l) => l.label === 'Държавна такса').kind, 'fee');
  assert.equal(offer.data.offer.totalCents, 4000 + 1000 - 400);

  // След изтичане кодът не важи.
  clock.t = Date.parse('2027-01-02T09:00:00Z');
  const other = await api('POST', '/api/admin/discounts', { as: 'op', body: { code: 'STAR', discountKind: 'Сума', discountValue: '5,00', validUntil: '2027-01-01' } });
  assert.equal(other.status, 201);
  assert.equal((await api('POST', '/api/discounts/check', { as: 'alice', body: { code: 'STAR', service: 'Портали' } })).status, 422);
});

test('страници за търсачките: категория, услуга, карта на сайта, 404 и 410', async () => {
  const { api } = setup();
  const meta = (await api('GET', '/api/meta')).data;
  const cat = meta.catalog.find((c) => c.name === 'Електронни услуги');
  const slug = meta.serviceInfo['Портали'].slug;
  await api('POST', '/api/admin/services', { as: 'op', body: { serviceName: 'Портали', serviceCategory: 'Електронни услуги', serviceStatus: 'Публикувана', seoTitle: 'Регистрация в портали онлайн', seoDescription: 'Регистрираме Ви бързо.' } });

  const page = await api('GET', `/uslugi/${cat.slug}/${slug}`);
  assert.equal(page.status, 200);
  assert.match(page.res.headers.get('content-type'), /text\/html/);
  assert.match(page.data, /<title>Регистрация в портали онлайн<\/title>/);
  assert.match(page.data, /content="Регистрираме Ви бързо\."/);
  assert.match(page.data, new RegExp(`<link rel="canonical" href="${ORIGIN}/uslugi/${cat.slug}/${slug}">`));
  assert.match(page.data, /application\/ld\+json/);
  assert.ok(!page.data.includes('<!--seo-->'));

  const catPage = await api('GET', `/uslugi/${cat.slug}`);
  assert.equal(catPage.status, 200);
  assert.match(catPage.data, /CollectionPage/);

  const map = await api('GET', '/sitemap.xml');
  assert.equal(map.status, 200);
  assert.match(map.data, new RegExp(`<loc>${ORIGIN}/uslugi/${cat.slug}/${slug}</loc>`));

  assert.equal((await api('GET', `/uslugi/${cat.slug}/niama-takava`)).status, 404);
  assert.equal((await api('GET', '/uslugi')).status, 301);

  const svc = (await api('GET', '/api/admin/services', { as: 'op' })).data.services.find((s) => s.serviceName === 'Портали');
  await api('PATCH', `/api/admin/services/${svc.id}`, { as: 'op', body: { availability: 'Не се предлага' } });
  const gone = await api('GET', `/uslugi/${cat.slug}/${slug}`);
  assert.equal(gone.status, 410);
  assert.match(gone.data, /noindex/);
  assert.ok(!(await api('GET', '/sitemap.xml')).data.includes(`/${slug}<`));
});

test('IBAN: кирилица, която изглежда като латиница, и невидими знаци от копиране се приемат; грешката е конкретна', async () => {
  const { normalizeIban, ibanProblem } = await import('../src/settings.js');
  assert.equal(normalizeIban('ВG80 ВNВG 9661 1020 3456 78'), 'BG80BNBG96611020345678');
  assert.equal(normalizeIban('BG80BNBG96611020345678\u200b'), 'BG80BNBG96611020345678');
  assert.equal(normalizeIban('BG80BNBG96611020345679'), null);
  assert.match(ibanProblem('BG80BNBG96611020345679'), /Контролните цифри/);
  assert.match(ibanProblem('BG80BNBG9661102034567'), /22 знака/);
});

test('пакет: клиентът отбелязва кое му трябва и кое има; в заявката е описано, празен избор не се приема', async () => {
  const { api } = setup();
  await register(api);
  const bad = await api('POST', '/api/admin/services', { as: 'op', body: { serviceName: 'Издирване на наследство', serviceCategory: 'Имоти', packageItems: [{ label: 'А', fee: 'abc' }, { label: 'а' }] } });
  assert.equal(bad.status, 422);
  assert.ok(bad.data.error.fields['packageItems.0.fee']);
  assert.ok(bad.data.error.fields.packageItems);
  const created = await api('POST', '/api/admin/services', { as: 'op', body: {
    serviceName: 'Издирване на наследство', serviceCategory: 'Имоти', serviceStatus: 'Публикувана', fee: '20,00',
    packageItems: [
      { label: 'Удостоверение за наследници', note: 'от общината', fee: '15,00', stateFee: '5,00', days: '7' },
      { label: 'Справка за имоти', fee: '25,00', stateFee: '0', days: '3' },
      { label: 'Справка за МПС', fee: '10,00', stateFee: '' },
    ],
  } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const info = (await api('GET', '/api/meta')).data.serviceInfo['Издирване на наследство'];
  assert.deepEqual(info.packageItems.map((x) => [x.label, x.feeCents, x.stateFeeCents, x.days]), [
    ['Удостоверение за наследници', 1500, 500, 7], ['Справка за имоти', 2500, 0, 3], ['Справка за МПС', 1000, null, null],
  ]);
  const none = await api('POST', '/api/requests', { as: 'alice', body: { serviceCategory: 'Имоти', service: 'Издирване на наследство', packageNeed: [] } });
  assert.equal(none.status, 422);
  assert.ok(none.data.error.fields.packageNeed);
  const ok = await api('POST', '/api/requests', { as: 'alice', body: { serviceCategory: 'Имоти', service: 'Издирване на наследство', packageNeed: ['Справка за имоти', 'Справка за МПС', 'Нещо чуждо'] } });
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  assert.equal(ok.data.request.details, 'Пакет: нужни 2 от 3\n— Нужно: Справка за имоти\n— Нужно: Справка за МПС\n— Има го: Удостоверение за наследници');
  // Махане на пакета.
  const cleared = await api('PATCH', `/api/admin/services/${created.data.service.id}`, { as: 'op', body: { packageItems: [] } });
  assert.deepEqual(cleared.data.service.packageItems, []);
});
