import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp, SESSION_COOKIE } from '../src/app.js';
import { signToken } from '../src/crypto.js';
import {
  bulstatReportUrl, checkPerson, compareWithClient, CR_ORIGIN, groupParticipation, htmlToLines, lookupEik, normalizeName, parseBulstat,
  parseBulstatList, parseBulstatPeople, parseBulstatRelations, parseDeed, searchByName,
} from '../src/registers.js';
import { MemoryStore } from '../src/store.js';

// Примерните отговори повтарят структурата на истинските (CR/api/Deeds и отчета v_rpt1 на БУЛСТАТ), с измислени данни.
const record = (inner) => `<div class='record-container record-container--preview'><p class='field-text'>${inner}</p></div>`;
const erased = "<div class='record-container record-container--preview'><div class='erasure-text-inline'><i class='ui-icon ui-icon-erased mr-1'></i>Заличено обстоятелство.</div></div>";
const field = (nameCode, htmlData) => ({ nameCode, htmlData, fieldEntryDate: '2020-01-01T00:00:00' });

function deed({ deedStatus = 2, extraSections = [] } = {}) {
  return {
    deedStatus,
    companyName: 'ПРИМЕР',
    fullName: '"ПРИМЕР" ЕООД',
    uic: '123456786',
    sections: [
      {
        nameCode: 'CR_GL_GENERAL_STATUS_L',
        subDeeds: [{
          groups: [{
            nameCode: 'CR_GL_MAIN_CIRCUMSTANCES_L',
            fields: [
              field('CR_F_2_L', record('ПРИМЕР')),
              field('CR_F_3_L', record('Еднолично дружество с ограничена отговорност')),
              field('CR_F_5_L', record('Държава: БЪЛГАРИЯ<br/>Област: Варна, Община: Варна<br />Населено място: гр. Варна, п.к. 9000<br/>бул./ул. бул. ПРИМЕРЕН № 2 Телефон: 052123456<br/>Адрес на електронна поща: <a href="mailto:office@primer.test">office@primer.test</a>, Интернет страница: <a href="http://www.primer.test" target="_blank">www.primer.test</a>')),
              field('CR_F_7_L', `${record('Иван Петров Иванов, Държава: БЪЛГАРИЯ')}<hr class='hr--report' />${erased}`),
              field('CR_F_11_L', erased),
              field('CR_F_23_L', record('Иван Петров Иванов, Държава: БЪЛГАРИЯ')),
            ],
          }],
        }],
      },
      ...extraSections,
    ],
  };
}

const bulstatRow = (label, value) =>
  `<tr valign="top"><td><div id="AUTOGENBOOKMARK_1">${label}</div></td><td><div>${value}</div></td>`
  + '<td><div><a href="#">История</a></div></td><td><div><a href="#">Документи</a></div></td></tr>';
const bulstatPage = [
  '<html><body><table>',
  bulstatRow('Код по БУЛСТАТ', '000696327'),
  bulstatRow('Нефизическо лице', 'ОБЩИНА ПРИМЕРНА, OBSHTINA PRIMERNA, държава: БЪЛГАРИЯ, правна форма: Община'),
  '<tr><td><div>Адрес</div></td><td></td><td><a>История</a></td><td><a>Документи</a></td></tr>',
  '<tr><td colspan="4"><table><tr><td><div>седалище и адрес на управление: БЪЛГАРИЯ, пощенски код 9000, гр.Варна, ул. ПРИМЕРНА №1</div></td></tr></table></td></tr>',
  bulstatRow('Комуникации', 'електронна поща: info@obshtina.test<br/>телефон: 052000000'),
  bulstatRow('Състояние', 'развиващ дейност'),
  '<tr id="__TOC_11"><td><div>Управление</div></td><td></td><td><a>История</a></td><td><a>Документи</a></td></tr>',
  '<tr><td><div>ПЕТЪР ИВАНОВ ПЕТРОВ - Кмет</div><div>представлява Община ОБЩИНА ПРИМЕРНА от 01.01.2024;</div></td></tr>',
  bulstatRow('Действителни собственици', ''),
  '<div>Генерирана на 01.01.2026 10:00:00</div></table></body></html>',
].join('\n');
const bulstatMissing = '<html><body><div>Справка за субект на БУЛСТАТ</div><div>org.eclipse.birt.report.service.api.ReportServiceException:&#32;Error</div></body></html>';

test('регистри: HTML към редове, с декодирани знаци', () => {
  assert.deepEqual(htmlToLines('<p>А&#32;Б&nbsp;В<br/>Г &amp; Д</p><script>x()</script>'), ['А Б В', 'Г & Д']);
  assert.equal(normalizeName('„Пример“ ЕООД'), normalizeName('"ПРИМЕР" ЕООД'));
});

test('Търговски регистър: наименование, седалище, представители; заличените вписвания се пропускат', () => {
  const d = parseDeed(deed());
  assert.equal(d.name, '"ПРИМЕР" ЕООД');
  assert.equal(d.legalFormShort, 'ЕООД');
  assert.equal(d.legalForm, 'Еднолично дружество с ограничена отговорност');
  assert.equal(d.active, true);
  assert.deepEqual(d.address, {
    country: 'БЪЛГАРИЯ', region: 'Варна', municipality: 'Варна', city: 'Варна', postalCode: '9000',
    street: 'бул. ПРИМЕРЕН № 2', phone: '052123456', email: 'office@primer.test', website: 'www.primer.test',
  });
  assert.deepEqual(d.representatives, [{ name: 'Иван Петров Иванов', role: 'Управител' }]);
  assert.equal(d.representation, ''); // поле 11 е заличено
  assert.deepEqual(d.owners, ['Иван Петров Иванов']);
  assert.equal(d.url, `${CR_ORIGIN}/CR/Reports/ActiveConditionTabResult?uic=123456786`);
  assert.equal(parseDeed(null), null);
});

test('Търговски регистър: закрита партида и ликвидация не са активни', () => {
  assert.equal(parseDeed(deed({ deedStatus: 3 })).active, false);
  const liquidation = parseDeed(deed({
    extraSections: [{ nameCode: 'CR_GL_LIQUIDATION_L', subDeeds: [{ groups: [{ fields: [field('CR_F_X', record('Ликвидатор'))] }] }] }],
  }));
  assert.equal(liquidation.active, false);
  assert.equal(liquidation.status, 'В ликвидация');
});

test('БУЛСТАТ: разчита отчета; несъществуващ код е null, непознат отговор е грешка', () => {
  const b = parseBulstat(bulstatPage, '000696327');
  assert.equal(b.name, 'ОБЩИНА ПРИМЕРНА');
  assert.equal(b.legalForm, 'Община');
  assert.equal(b.state, 'развиващ дейност');
  assert.equal(b.active, true);
  assert.equal(b.address.city, 'Варна');
  assert.equal(b.address.postalCode, '9000');
  assert.equal(b.address.street, 'ул. ПРИМЕРНА №1');
  assert.equal(b.address.email, 'info@obshtina.test');
  assert.deepEqual(b.representatives, [{ name: 'ПЕТЪР ИВАНОВ ПЕТРОВ', role: 'Кмет' }]);
  assert.equal(parseBulstat(bulstatMissing, '123456786'), null);
  assert.throws(() => parseBulstat('<html>поддръжка</html>', '123456786'));
});

// Фалшив интернет: отговаря според адреса и записва всяка заявка.
function fakeRegisters({
  deedBody = JSON.stringify(deed()), bulstatBody = bulstatMissing, crStatus = 200, inFields = '[]', labels = '{}',
  summary = '[]', summaryCount = '', subjects = '[]', rpt2 = '', rpt3 = '', vrpt3 = {},
} = {}) {
  const calls = [];
  const fetchImpl = async (input) => {
    const url = String(input);
    calls.push(url);
    const u = new URL(url);
    if (u.pathname.startsWith('/Api/nomenclatures/labels')) return new Response(labels);
    if (u.pathname === '/CR/api/Deeds/SubjectInFields') return new Response(inFields, { status: crStatus });
    if (u.pathname === '/CR/api/Deeds/Summary') return new Response(summary, { status: crStatus, headers: summaryCount ? { count: summaryCount } : {} });
    if (u.pathname === '/CR/api/Deeds/Subjects') return new Response(subjects, { status: crStatus });
    if (url.startsWith(`${CR_ORIGIN}/CR/api/Deeds/`)) return new Response(deedBody, { status: crStatus });
    if (url.startsWith('https://reports.bulstat.bg/')) {
      const report = u.searchParams.get('__report') || '';
      if (report.endsWith('/rpt2.rptdesign')) return new Response(rpt2);
      if (report.endsWith('/rpt3.rptdesign')) return new Response(rpt3);
      if (report.endsWith('/v_rpt3.rptdesign')) return new Response(vrpt3[u.searchParams.get('subjectId')] || '');
      return new Response(bulstatBody);
    }
    throw new Error(`unexpected ${url}`);
  };
  return { fetchImpl, calls };
}
const inFieldsUrl = (uid) => `${CR_ORIGIN}/CR/api/Deeds/SubjectInFields?uid=${uid}&searchInHistory=false&type=0`;
const labelsUrl = `${CR_ORIGIN}/Api/nomenclatures/labels/bg?prefixes=CR_F_,CR_APP_IN`;

test('справка по ЕИК: Търговският регистър има предимство, БУЛСТАТ допълва', async () => {
  const { fetchImpl, calls } = fakeRegisters();
  const r = await lookupEik('123456786', { fetchImpl });
  assert.equal(r.complete, true);
  assert.equal(r.summary.source, 'Търговски регистър');
  assert.equal(r.summary.name, '"ПРИМЕР" ЕООД');
  assert.equal(r.bulstat.found, false);
  assert.deepEqual(calls.sort(), [`${CR_ORIGIN}/CR/api/Deeds/123456786`, labelsUrl, inFieldsUrl('123456786'), bulstatReportUrl('123456786')].sort());
  assert.deepEqual(r.participation, { items: [] });

  const onlyBulstat = await lookupEik('123456786', { fetchImpl: fakeRegisters({ deedBody: '', bulstatBody: bulstatPage }).fetchImpl });
  assert.equal(onlyBulstat.summary.source, 'Регистър БУЛСТАТ');
  assert.equal(onlyBulstat.summary.representatives[0].role, 'Кмет');

  const down = await lookupEik('123456786', { fetchImpl: fakeRegisters({ crStatus: 503 }).fetchImpl });
  assert.equal(down.complete, false);
  assert.match(down.tradeRegister.error, /503/);
  assert.equal(down.summary, null);

  // 13-цифрен ЕИК (клон) се търси само в БУЛСТАТ.
  const branch = fakeRegisters();
  await lookupEik('1234567860001', { fetchImpl: branch.fetchImpl });
  assert.deepEqual(branch.calls, [bulstatReportUrl('1234567860001')]);
  await assert.rejects(() => lookupEik('7501020018', { fetchImpl }), TypeError);
});

test('сравнение с профила: разлики в наименование, представляващ и седалище', async () => {
  const r = await lookupEik('123456786', { fetchImpl: fakeRegisters().fetchImpl });
  const same = compareWithClient({ companyName: 'Пример ЕООД', representative: 'Иван Иванов', city: 'Варна', postalCode: '9000', address: 'бул. Примерен 2' }, r);
  assert.deepEqual(same.map((row) => row.match), [true, true, true, true]);
  const other = compareWithClient({ companyName: 'Друго ООД', representative: 'Мария Иванова', city: 'София', postalCode: '1000' }, r);
  assert.deepEqual(other.map((row) => [row.label, row.match]), [['Наименование', false], ['Състояние', true], ['Представляващ', false], ['Седалище', false]]);
});

// --- През API на портала ---

const ORIGIN = 'https://portal.test';
const env = { PORTAL_ORIGIN: ORIGIN, SESSION_SECRET: 'test-secret', PASSWORD_PEPPER: 'pepper' };
const users = {
  alice: { sub: 'google:alice', provider: 'google', email: 'alice@example.com' },
  op: { sub: 'operator:op@bulmail.eu', provider: 'operator', principalId: 'op@bulmail.eu', ver: '0' },
};

function setup(options) {
  const { fetchImpl, calls } = fakeRegisters(options);
  const store = new MemoryStore({
    operators: [{ id: 'op@bulmail.eu', fullName: 'Оператор', isActive: 'Да', role: 'Оператор', sessionVersion: '0' }],
    clients: [
      { id: 'C-1', identity: 'google:firm', companyName: 'Пример ЕООД', eik: '123456786', representative: 'Иван Иванов', city: 'Варна', postalCode: '9000' },
      { id: 'C-2', identity: 'google:person', firstName: 'Мария', lastName: 'Петрова', eik: '' },
    ],
  });
  return { store, calls, app: createApp({ env, store, fetchImpl }) };
}

async function call(app, method, path, { as, body } = {}) {
  const headers = { origin: ORIGIN };
  if (as) headers.cookie = `${SESSION_COOKIE}=${await signToken(users[as], env.SESSION_SECRET, 3600)}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await app(new Request(`${ORIGIN}${path}`, { method, headers, body: body && JSON.stringify(body) }));
  return { status: res.status, data: await res.json() };
}

test('API: справката е само за влезли, с валиден ЕИК; ЕГН не стига до регистрите', async () => {
  const { app, calls } = setup();
  assert.equal((await call(app, 'GET', '/api/registers/123456786')).status, 401);
  assert.equal((await call(app, 'GET', '/api/registers/123456787', { as: 'alice' })).status, 422);
  assert.equal((await call(app, 'GET', '/api/registers/7501020018', { as: 'alice' })).status, 404);
  assert.deepEqual(calls, []);

  const client = await call(app, 'GET', '/api/registers/123456786', { as: 'alice' });
  assert.equal(client.status, 200);
  assert.equal(client.data.summary.name, '"ПРИМЕР" ЕООД');
  assert.equal(client.data.tradeRegister, undefined); // клиентът получава само обобщението

  const operator = await call(app, 'GET', '/api/registers/123456786', { as: 'op' });
  assert.equal(operator.data.tradeRegister.data.capital, '');
  assert.equal(operator.data.bulstat.found, false);
});

test('API: операторът сверява клиента с регистрите и проверката остава в историята', async () => {
  const { app, store } = setup();
  assert.equal((await call(app, 'POST', '/api/admin/clients/C-1/registers', { as: 'alice', body: {} })).status, 403);
  assert.equal((await call(app, 'POST', '/api/admin/clients/C-2/registers', { as: 'op', body: {} })).status, 422);

  const { status, data } = await call(app, 'POST', '/api/admin/clients/C-1/registers', { as: 'op', body: { fresh: true } });
  assert.equal(status, 200);
  assert.deepEqual(data.comparison.map((row) => row.match), [true, true, true, true]);
  const [event] = await store.find('events', 'requestId', 'C-1');
  assert.equal(event.action, 'Проверка в Търговския регистър и БУЛСТАТ: данните съвпадат');
  assert.equal(event.visibility, 'Вътрешно');

  // Автоматичното зареждане при отваряне на клиента (GET) показва същото сравнение, без запис в историята.
  const auto = setup();
  const viewed = await call(auto.app, 'GET', '/api/admin/clients/C-1/registers', { as: 'op' });
  assert.equal(viewed.status, 200);
  assert.equal(viewed.data.comparison.length, 4);
  assert.deepEqual(await auto.store.find('events', 'requestId', 'C-1'), []);
  assert.equal((await call(auto.app, 'GET', '/api/admin/clients/C-1/registers', { as: 'alice' })).status, 403);

  const down = setup({ crStatus: 500 });
  await call(down.app, 'POST', '/api/admin/clients/C-1/registers', { as: 'op', body: {} });
  const [failed] = await down.store.find('events', 'requestId', 'C-1');
  assert.equal(failed.action, 'Проверка в Търговския регистър и БУЛСТАТ: регистрите не отговориха');
});

// --- Участие, търсене по наименование и проверка на физическо лице ---

const IN_FIELDS = JSON.stringify([
  { companyFullName: '"ПРИМЕР" ЕООД', uic: '123456786', fieldName: 'CR_F_2_L' },
  { companyFullName: '"ГАМА" ЕАД', uic: '333333333', fieldName: 'CR_F_23_L' },
  { companyFullName: '"ГАМА" ЕАД', uic: '333333333', fieldName: 'CR_F_19_L' },
  { companyFullName: 'Сдружение "Бета"', uic: '222222222', fieldName: 'CR_F_10_L', companyNameSuffixFlag: 'CR_APP_IN_LIQUIDATION_L' },
]);
const RPT2 = `<table>
<tr valign="top" id="__TOC_0"><td><div><a href="https://reports.bulstat.bg/bulstat-ireports/preview?__report=x%2Fv_rpt2.rptdesign&amp;subjectId=42900" target="_blank">ОБЩИНА ПРИМЕРНА</a></div></td><td><div>000696327</div></td><td><div><div style="visibility:hidden">&#xa0;</div></div></td></tr>
<tr valign="top" id="__TOC_1"><td><div><a href="https://x/?subjectId=1">СДРУЖЕНИЕ &quot;ПРИМЕР&quot;</a></div></td><td><div></div></td><td><div>123</div></td></tr>
</table><table><tr><td><div>Общо:</div></td><td><div class="style_23">2</div></td></tr></table>`;
const RPT3 = `<table><tr><th>Субект</th><th>Дата на раждане</th><th>Гражданство</th></tr>
<tr valign="top"><td><div><a href="https://reports.bulstat.bg/bulstat-ireports/preview?__report=x%2Fv_rpt3.rptdesign&amp;__format=html&amp;subjectId=111&amp;__locale=bg">ИВАН ПЕТРОВ ИВАНОВ</a></div></td><td></td><td><div>БЪЛГАРИЯ</div></td></tr>
</table>`;
const VRPT3 = `<table><tr><th colspan="2"><div>Основни данни</div></th></tr>
<tr><td><div>Имена на кирилица</div></td><td><div>ИВАН ПЕТРОВ ИВАНОВ</div></td></tr>
<tr><td><div>Дата на раждане</div></td><td><div>01.01.1975</div></td></tr>
<tr><th colspan="9"><div>Участие в управлението на субекти</div></th></tr>
<tr><th>Код по БУЛСТАТ</th><th>Пълно наименование</th><th>Длъжност</th><th>Роля</th><th>Вид на колективен орган</th><th>От</th><th>До</th><th>Представлява в управлението</th></tr>
<tr><td><div>000696327</div></td><td><div>ОБЩИНА ПРИМЕРНА, правна форма: Община</div></td><td><div>Кмет</div></td><td><div>Представител</div></td><td></td><td><div>01.01.2024</div></td><td></td><td><div>Да</div></td></tr>
<tr><td><div>176652928</div></td><td><div>СДРУЖЕНИЕ "ПРИМЕР"</div></td><td><div>Председател</div></td><td><div>Член</div></td><td><div>Управителен съвет</div></td><td><div>01.01.2015</div></td><td><div>31.12.2019</div></td><td></td></tr>
</table>`;

test('участие на фирмата в други организации: групирано по ЕИК, без самата нея, с надписите на ролите', async () => {
  const grouped = groupParticipation(JSON.parse(IN_FIELDS), { CR_F_23_L: '23. Едноличен собственик на капитала', CR_APP_IN_LIQUIDATION_L: 'в ликвидация' });
  assert.deepEqual(grouped.find((o) => o.eik === '333333333').roles, ['Едноличен собственик на капитала', 'Съдружник']);
  assert.equal(grouped.find((o) => o.eik === '222222222').flag, 'в ликвидация');

  const r = await lookupEik('123456786', { fetchImpl: fakeRegisters({ inFields: IN_FIELDS }).fetchImpl });
  assert.deepEqual(r.participation.items.map((o) => o.eik), ['333333333', '222222222']);
  assert.equal(r.complete, true);
});

test('търсене по наименование: Търговски регистър (общ брой от заглавката) и БУЛСТАТ rpt2', async () => {
  const list = parseBulstatList(RPT2);
  assert.equal(list.total, 2);
  assert.deepEqual(list.items.map((x) => [x.eik, x.name, x.oldCodes]), [['000696327', 'ОБЩИНА ПРИМЕРНА', ''], ['', 'СДРУЖЕНИЕ "ПРИМЕР"', '123']]);

  const { fetchImpl, calls } = fakeRegisters({
    summary: JSON.stringify([{ isPhysical: false, ident: '123456786', name: 'ПРИМЕР', companyFullName: '"ПРИМЕР" ЕООД' }, { isPhysical: true, ident: 'TOKEN', name: 'ЛИЦЕ' }]),
    summaryCount: '29', rpt2: RPT2,
  });
  const r = await searchByName('  Пример  ', { fetchImpl });
  assert.equal(r.name, 'Пример');
  assert.deepEqual(r.tradeRegister, { total: 29, items: [{ eik: '123456786', name: '"ПРИМЕР" ЕООД', url: 'https://portal.registryagency.bg/CR/Reports/ActiveConditionTabResult?uic=123456786' }] });
  assert.equal(r.bulstat.total, 2);
  assert.ok(calls.some((u) => /Summary\?page=1&pageSize=25&name=%D0%9F/.test(u)));
  assert.ok(calls.some((u) => /rpt2\.rptdesign.*fullName=%D0%9F/.test(u)));
  await assert.rejects(() => searchByName('a.', { fetchImpl }), TypeError);
});

test('физическо лице: участия от Търговския регистър и БУЛСТАТ (настоящи и минали)', async () => {
  assert.deepEqual(parseBulstatPeople(RPT3).items, [{ subjectId: '111', name: 'ИВАН ПЕТРОВ ИВАНОВ', birthDate: '', citizenship: 'БЪЛГАРИЯ' }]);
  const rel = parseBulstatRelations(VRPT3, '2026-01-01');
  assert.equal(rel.birthDate, '01.01.1975');
  assert.deepEqual(rel.groups[0].rows.map((x) => [x.eik, x.name, x.legalForm, x.position, x.active]),
    [['000696327', 'ОБЩИНА ПРИМЕРНА', 'Община', 'Кмет', true], ['176652928', 'СДРУЖЕНИЕ "ПРИМЕР"', '', 'Председател', false]]);

  const { fetchImpl, calls } = fakeRegisters({
    subjects: JSON.stringify([{ isPhysical: true, ident: 'TOKEN1', name: 'ИВАН ПЕТРОВ ИВАНОВ' }]),
    inFields: IN_FIELDS, rpt3: RPT3, vrpt3: { 111: VRPT3 },
  });
  const r = await checkPerson({ name: 'Иван Петров Иванов', birthDate: '1975-01-01' }, { fetchImpl, now: () => new Date('2026-01-01T00:00:00Z') });
  assert.equal(r.complete, true);
  assert.equal(r.tradeRegister.items[0].orgs.length, 3);
  assert.equal(r.bulstat.items[0].groups[0].rows.length, 2);
  assert.ok(calls.some((u) => u.includes('SubjectInFields?uid=TOKEN1&name=') && u.includes('type=1')));
  assert.ok(calls.some((u) => /rpt3\.rptdesign.*cyrNames=%D0%98%D0%92%D0%90%D0%9D.*birthDate=1975-01-01/.test(u)));
});

test('API: търсене по наименование за влезли; проверката на лице е само за оператори и ЕГН не остава', async () => {
  const { app, calls, store } = setup({ summary: '[]', rpt2: RPT2, subjects: '[]', rpt3: '<table></table>' });
  assert.equal((await call(app, 'GET', '/api/registers/search?name=Пример')).status, 401);
  assert.equal((await call(app, 'GET', '/api/registers/search?name=аб', { as: 'alice' })).status, 422);
  const found = await call(app, 'GET', `/api/registers/search?name=${encodeURIComponent('Община Примерна')}`, { as: 'alice' });
  assert.equal(found.status, 200);
  assert.equal(found.data.bulstat.items[0].eik, '000696327');

  assert.equal((await call(app, 'POST', '/api/admin/registers/person', { as: 'alice', body: { name: 'Иван Иванов' } })).status, 403);
  assert.equal((await call(app, 'POST', '/api/admin/registers/person', { as: 'op', body: {} })).status, 422);
  assert.equal((await call(app, 'POST', '/api/admin/registers/person', { as: 'op', body: { name: 'Иван' } })).status, 422);
  assert.equal((await call(app, 'POST', '/api/admin/registers/person', { as: 'op', body: { egn: '7501020019' } })).status, 422);
  const before = calls.length;
  const ok = await call(app, 'POST', '/api/admin/registers/person', { as: 'op', body: { name: 'Иван Иванов', egn: '7501020018' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.egnGiven, true);
  assert.ok(!JSON.stringify(ok.data).includes('7501020018')); // ЕГН не се връща
  assert.ok(calls.slice(before).length > 0);
  assert.deepEqual(await store.find('events', 'actorType', 'Оператор'), []); // нищо не се записва
});
