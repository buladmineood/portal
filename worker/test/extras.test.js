import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp, SESSION_COOKIE } from '../src/app.js';
import { parseAmount, renderContent, unknownFields } from '../src/blanki.js';
import { signToken } from '../src/crypto.js';
import { MemoryStore } from '../src/store.js';

const ORIGIN = 'https://portal.test';
const DAY = 24 * 3600 * 1000;
const env = { PORTAL_ORIGIN: ORIGIN, SESSION_SECRET: 'test-secret', MAIL_ENABLED: 'true', MAIL_NOREPLY: 'no-reply@portal.test', BANK_IBAN: 'BG00TEST00000000000000' };

function setup() {
  const clock = { t: Date.parse('2026-12-01T09:00:00Z') };
  const store = new MemoryStore({
    operators: [
      { id: 'op@bulmail.eu', fullName: 'Оператор Едно', isActive: 'Да', role: 'Администратор', sessionVersion: '0' },
      { id: 'plain@bulmail.eu', fullName: 'Обикновен', isActive: 'Да', role: 'Оператор', sessionVersion: '0' },
    ],
  });
  const app = createApp({ env, store, now: () => new Date(clock.t) });
  return { store, app, clock };
}

const users = {
  alice: { sub: 'google:alice', provider: 'google', email: 'alice@example.com' },
  bob: { sub: 'google:bob', provider: 'google', email: 'bob@example.com' },
  op: { sub: 'operator:op@bulmail.eu', provider: 'operator', principalId: 'op@bulmail.eu', ver: '0' },
  plain: { sub: 'operator:plain@bulmail.eu', provider: 'operator', principalId: 'plain@bulmail.eu', ver: '0' },
};

async function call(app, clock, method, path, { as, body } = {}) {
  const headers = {};
  if (as) headers.cookie = `${SESSION_COOKIE}=${await signToken(users[as], env.SESSION_SECRET, 3600, clock.t)}`;
  if (method !== 'GET') headers.origin = ORIGIN;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await app(new Request(`${ORIGIN}${path}`, { method, headers, body: body && JSON.stringify(body) }));
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { res, status: res.status, data };
}

const individual = {
  kind: 'individual', firstName: 'Алис', lastName: 'Иванова', egn: '7501020018', phone: '+359 888 123 456',
  contactEmail: 'alice@example.com', city: 'София', address: 'ул. Първа 1', consent: true,
};

async function withRequest(ctx, as = 'alice') {
  const api = (method, path, opts) => call(ctx.app, ctx.clock, method, path, opts);
  assert.equal((await api('POST', '/api/register', { as, body: { ...individual, contactEmail: `${as}@example.com` } })).status, 201);
  const res = await api('POST', '/api/requests', { as, body: { serviceCategory: 'Имоти', service: 'Кадастрални данни', details: 'Скица на имот.' } });
  assert.equal(res.status, 201);
  return { api, id: res.data.request.id };
}

const offerBody = {
  lines: [{ label: 'Възнаграждение', amount: '40' }, { label: 'Такса', amount: '5,00' }],
  delivery: [{ method: 'Изтегляне от портала', amount: '0' }, { method: 'До офис на куриер', amount: '4.50' }],
  validDays: 10,
  note: 'Цената включва подаването.',
};

test('суми: евро към евроцентове без грешки от закръгляне', () => {
  assert.equal(parseAmount('40'), 4000);
  assert.equal(parseAmount('4,5'), 450);
  assert.equal(parseAmount('0.10'), 10);
  assert.equal(parseAmount('19.99 €'), 1999);
  assert.equal(parseAmount('-1'), null);
  assert.equal(parseAmount('1,234'), null);
  assert.equal(parseAmount('abc'), null);
});

test('бланка: полетата се попълват и екранират, празните остават за ръчно попълване', () => {
  const html = renderContent('# Заглавие\n\nИме: {{клиент.име}}, ЕИК {{клиент.еик}}\n\n- точка ____', { 'клиент.име': '<b>Х</b>' });
  assert.match(html, /<h1>Заглавие<\/h1>/);
  assert.match(html, /&lt;b&gt;Х&lt;\/b&gt;/);
  assert.doesNotMatch(html, /<b>Х/);
  assert.equal((html.match(/class="blank"/g) || []).length, 2);
  assert.deepEqual(unknownFields('{{клиент.име}} {{грешно.поле}}'), ['грешно.поле']);
});

test('оферта: служител изпраща, клиентът избира куриер и банков превод, служителят потвърждава плащането', async () => {
  const ctx = setup();
  const { api, id } = await withRequest(ctx);
  const sent = await api('POST', `/api/admin/requests/${id}/offers`, { as: 'op', body: offerBody });
  assert.equal(sent.status, 201);
  assert.equal(sent.data.offer.totalCents, 4500);
  assert.ok(ctx.store.sentMail.some((m) => m.subject.includes('оферта')));

  const seen = await api('GET', `/api/requests/${id}/extras`, { as: 'alice' });
  assert.equal(seen.status, 200);
  const [offer] = seen.data.offers;
  assert.equal(offer.offerStatus, 'Изпратена');
  assert.equal(seen.data.cardEnabled, false);
  assert.equal(seen.data.bank.iban, env.BANK_IBAN);

  // Друг клиент не вижда и не приема чужда оферта.
  await api('POST', '/api/register', { as: 'bob', body: { ...individual, contactEmail: 'bob@example.com' } });
  assert.equal((await api('GET', `/api/requests/${id}/extras`, { as: 'bob' })).status, 404);
  assert.equal((await api('POST', `/api/requests/${id}/offers/${offer.id}/accept`, { as: 'bob', body: { deliveryMethod: 'Изтегляне от портала' } })).status, 404);

  // Карта още не е включена; куриерът иска данни за получателя.
  const card = await api('POST', `/api/requests/${id}/offers/${offer.id}/accept`, { as: 'alice', body: { deliveryMethod: 'Изтегляне от портала', payMethod: 'Карта' } });
  assert.equal(card.status, 409);
  const missing = await api('POST', `/api/requests/${id}/offers/${offer.id}/accept`, { as: 'alice', body: { deliveryMethod: 'До офис на куриер' } });
  assert.equal(missing.status, 422);
  assert.ok(missing.data.error.fields.courier);
  assert.ok(missing.data.error.fields.recipientPhone);

  const accepted = await api('POST', `/api/requests/${id}/offers/${offer.id}/accept`, {
    as: 'alice',
    body: {
      deliveryMethod: 'До офис на куриер', payMethod: 'Банков превод',
      delivery: { courier: 'Еконт', officeName: 'София, Младост', recipientName: 'Алис Иванова', recipientPhone: '0888123456' },
    },
  });
  assert.equal(accepted.status, 200);
  assert.equal(ctx.store.tables.payments.length, 1);
  const [payment] = ctx.store.tables.payments;
  assert.equal(payment.amountCents, '4950');
  assert.equal(payment.paymentStatus, 'Чака плащане');
  assert.equal(payment.bankReference, id);
  assert.equal(ctx.store.tables.shipments[0].courier, 'Еконт');
  assert.equal(ctx.store.tables.requests[0].paymentStatus, 'Чака плащане');
  assert.ok(ctx.store.sentMail.some((m) => m.text.includes(env.BANK_IBAN)));
  // Втори път не се приема.
  assert.equal((await api('POST', `/api/requests/${id}/offers/${offer.id}/accept`, { as: 'alice', body: { deliveryMethod: 'Изтегляне от портала' } })).status, 409);

  assert.equal((await api('POST', `/api/admin/payments/${payment.id}/confirm`, { as: 'alice', body: {} })).status, 403);
  const paid = await api('POST', `/api/admin/payments/${payment.id}/confirm`, { as: 'plain', body: { invoiceNumber: '0000000123' } });
  assert.equal(paid.status, 200);
  assert.equal(paid.data.payment.paymentStatus, 'Платено');
  assert.equal(ctx.store.tables.requests[0].paymentStatus, 'Платено');
  assert.equal((await api('POST', `/api/admin/payments/${payment.id}/confirm`, { as: 'op', body: {} })).status, 409);
  // В таблиците за плащане няма данни от карти.
  for (const key of Object.keys(payment)) assert.doesNotMatch(key, /card|pan|cvv|cvc/i);
});

test('оферта: невалидни суми се отказват, новата заменя старата, изтеклата не се приема', async () => {
  const ctx = setup();
  const { api, id } = await withRequest(ctx);
  const bad = await api('POST', `/api/admin/requests/${id}/offers`, { as: 'op', body: { lines: [{ label: 'Такса', amount: 'много' }] } });
  assert.equal(bad.status, 422);
  assert.ok(bad.data.error.fields['lines.0.amount']);
  const first = (await api('POST', `/api/admin/requests/${id}/offers`, { as: 'op', body: offerBody })).data.offer;
  const second = (await api('POST', `/api/admin/requests/${id}/offers`, { as: 'op', body: { ...offerBody, validDays: 1 } })).data.offer;
  assert.equal(ctx.store.tables.offers.find((o) => o.id === first.id).offerStatus, 'Отменена');
  assert.equal((await api('POST', `/api/requests/${id}/offers/${first.id}/accept`, { as: 'alice', body: { deliveryMethod: 'Изтегляне от портала' } })).status, 409);

  ctx.clock.t += 2 * DAY;
  const late = await api('POST', `/api/requests/${id}/offers/${second.id}/accept`, { as: 'alice', body: { deliveryMethod: 'Изтегляне от портала' } });
  assert.equal(late.status, 409);
  const summary = await ctx.app.daily();
  assert.equal(summary.expired, 1);
  assert.equal(ctx.store.tables.offers.find((o) => o.id === second.id).offerStatus, 'Изтекла');
});

test('оферта: клиентът може да откаже с причина', async () => {
  const ctx = setup();
  const { api, id } = await withRequest(ctx);
  const offer = (await api('POST', `/api/admin/requests/${id}/offers`, { as: 'op', body: offerBody })).data.offer;
  assert.equal((await api('POST', `/api/requests/${id}/offers/${offer.id}/decline`, { as: 'alice', body: { reason: 'Скъпо е.' } })).status, 200);
  const stored = ctx.store.tables.offers[0];
  assert.equal(stored.offerStatus, 'Отказана');
  assert.equal(stored.declineReason, 'Скъпо е.');
});

test('бланки: само администратор редактира, публикуването иска познати полета и пази версии', async () => {
  const ctx = setup();
  const api = (method, path, opts) => call(ctx.app, ctx.clock, method, path, opts);
  assert.equal((await api('POST', '/api/admin/templates/defaults', { as: 'plain' })).status, 403);
  assert.equal((await api('POST', '/api/admin/templates/defaults', { as: 'op' })).data.added, 3);
  assert.equal((await api('POST', '/api/admin/templates/defaults', { as: 'op' })).data.added, 0);
  const list = await api('GET', '/api/admin/templates', { as: 'plain' });
  assert.equal(list.data.templates.length, 3);
  assert.ok(list.data.fields.length > 10);

  const created = await api('POST', '/api/admin/templates', {
    as: 'op', body: { templateName: 'Декларация', templateCategory: 'Декларация', signMethod: 'На хартия', content: 'Аз, {{клиент.име}}, {{непознато}}' },
  });
  assert.equal(created.status, 201);
  assert.deepEqual(created.data.unknown, ['непознато']);
  const tid = created.data.template.id;
  assert.equal((await api('POST', `/api/admin/templates/${tid}/publish`, { as: 'op' })).status, 422);
  await api('PATCH', `/api/admin/templates/${tid}`, { as: 'op', body: { content: 'Аз, {{клиент.име}}, декларирам.' } });
  const published = await api('POST', `/api/admin/templates/${tid}/publish`, { as: 'op' });
  assert.equal(published.data.template.publishedVersion, 1);
  await api('PATCH', `/api/admin/templates/${tid}`, { as: 'op', body: { content: 'Аз, {{клиент.име}}, декларирам отново.' } });
  assert.equal((await api('POST', `/api/admin/templates/${tid}/publish`, { as: 'op' })).data.template.publishedVersion, 2);
  assert.equal(ctx.store.tables.templateVersions.length, 2);
  assert.equal(ctx.store.tables.templateVersions[0].content, 'Аз, {{клиент.име}}, декларирам.');

  const preview = await api('POST', '/api/admin/templates/preview', { as: 'plain', body: { content: '# Проба {{клиент.име}}' } });
  assert.match(preview.data.html, /Проба <strong>Мария Иванова Петрова<\/strong>/);
});

test('документ от бланка: изпраща се, клиентът го отваря без скриптове и го потвърждава', async () => {
  const ctx = setup();
  const { api, id } = await withRequest(ctx);
  await api('POST', '/api/admin/templates/defaults', { as: 'op' });
  const protocol = ctx.store.tables.templates.find((t) => t.templateCategory === 'Протокол');
  await api('POST', `/api/admin/templates/${protocol.id}/publish`, { as: 'op' });

  const draft = await api('POST', `/api/admin/requests/${id}/generated`, { as: 'plain', body: { templateId: protocol.id } });
  assert.equal(draft.status, 201);
  const gid = draft.data.generated.id;
  // Черновата не се вижда от клиента.
  assert.equal((await api('GET', `/api/requests/${id}/extras`, { as: 'alice' })).data.generated.length, 0);
  assert.equal((await api('GET', `/api/requests/${id}/generated/${gid}`, { as: 'alice' })).status, 404);

  await api('POST', `/api/admin/generated/${gid}/send`, { as: 'plain' });
  assert.ok(ctx.store.sentMail.some((m) => m.subject.includes('Приемо-предавателен протокол')));
  const page = await api('GET', `/api/requests/${id}/generated/${gid}`, { as: 'alice' });
  assert.equal(page.status, 200);
  assert.match(page.res.headers.get('content-type'), /text\/html/);
  assert.match(page.res.headers.get('content-security-policy'), /default-src 'none'/);
  assert.doesNotMatch(page.res.headers.get('content-security-policy'), /script-src/);
  assert.match(page.data, /Алис Иванова/);
  assert.doesNotMatch(page.data, /<script>/);

  assert.equal((await api('POST', `/api/requests/${id}/generated/${gid}/confirm`, { as: 'alice', body: {} })).status, 422);
  const confirmed = await api('POST', `/api/requests/${id}/generated/${gid}/confirm`, { as: 'alice', body: { agree: true } });
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.data.generated.signStatus, 'Подписан');
  const evidence = JSON.parse(ctx.store.tables.generated[0].signEvidence);
  assert.equal(evidence.method, 'Потвърждение в портала');
  assert.doesNotMatch(JSON.stringify(evidence), /alice/);
  assert.equal((await api('POST', `/api/requests/${id}/generated/${gid}/confirm`, { as: 'alice', body: { agree: true } })).status, 409);
  assert.match((await api('GET', `/api/requests/${id}/generated/${gid}`, { as: 'alice' })).data, /Подписан:/);
});

test('подаване в институция: срок, статус и напомняне към отговорника веднъж', async () => {
  const ctx = setup();
  const { api, id } = await withRequest(ctx);
  await api('PATCH', `/api/admin/requests/${id}`, { as: 'op', body: { assignedTo: 'plain@bulmail.eu' } });
  assert.equal((await api('POST', `/api/admin/requests/${id}/submission`, { as: 'op', body: { institution: '' } })).status, 422);
  const res = await api('POST', `/api/admin/requests/${id}/submission`, {
    as: 'op', body: { institution: 'АГКК', incomingNumber: '01-123', submittedAt: '2026-12-01', legalDays: 14 },
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.requestStatus, 'Подадена');
  assert.equal(res.data.submission.expectedBy, '2026-12-15T00:00:00Z');
  const client = await api('GET', `/api/requests/${id}/extras`, { as: 'alice' });
  assert.equal(client.data.submission.incomingNumber, '01-123');

  ctx.clock.t += 8 * DAY;
  const before = ctx.store.sentMail.length;
  assert.equal((await ctx.app.daily()).checks, 1);
  assert.equal(ctx.store.sentMail.length, before + 1);
  assert.equal(ctx.store.sentMail.at(-1).to, 'plain@bulmail.eu');
  assert.equal((await ctx.app.daily()).checks, 0);
  const check = await api('POST', `/api/admin/requests/${id}/check`, { as: 'plain', body: { note: 'Още се обработва.', nextInDays: 3 } });
  assert.equal(check.status, 200);

  const board = await api('GET', '/api/admin/dashboard', { as: 'plain' });
  assert.equal(board.data.atInstitution, 1);
});

test('напомняния за документи: след 3 дни, без повторение в същия ден, до 3 пъти', async () => {
  const ctx = setup();
  const { api, id } = await withRequest(ctx);
  const past = await api('POST', `/api/admin/requests/${id}/documents`, { as: 'op', body: { items: [{ docTitle: 'Скица', dueAt: '2026-11-01' }] } });
  assert.equal(past.status, 422);
  await api('POST', `/api/admin/requests/${id}/documents`, { as: 'op', body: { items: [{ docTitle: 'Скица', dueAt: '2026-12-20' }, { docTitle: 'Нотариален акт' }] } });
  assert.equal(ctx.store.tables.documents[0].dueAt, '2026-12-20T21:00:00Z');
  assert.equal((await ctx.app.daily()).documents, 0);
  ctx.clock.t += 3 * DAY + 3600 * 1000;
  const mails = ctx.store.sentMail.length;
  assert.equal((await ctx.app.daily()).documents, 2);
  assert.equal(ctx.store.sentMail.length, mails + 1); // едно писмо за двата документа
  assert.equal((await ctx.app.daily()).documents, 0);
  for (let i = 0; i < 5; i++) { ctx.clock.t += 3 * DAY + 60000; await ctx.app.daily(); }
  assert.ok(Number(ctx.store.tables.documents[1].reminderCount) <= 3);
});

test('оценка: само за изпълнена заявка и само веднъж; таблото я брои', async () => {
  const ctx = setup();
  const { api, id } = await withRequest(ctx);
  assert.equal((await api('POST', `/api/requests/${id}/rating`, { as: 'alice', body: { rating: 5 } })).status, 409);
  await api('PATCH', `/api/admin/requests/${id}`, { as: 'op', body: { requestStatus: 'Получена' } });
  assert.equal((await api('GET', `/api/requests/${id}/extras`, { as: 'alice' })).data.canRate, true);
  assert.equal((await api('POST', `/api/requests/${id}/rating`, { as: 'alice', body: { rating: 9 } })).status, 422);
  assert.equal((await api('POST', `/api/requests/${id}/rating`, { as: 'alice', body: { rating: 4, comment: 'Бързо.' } })).status, 201);
  assert.equal((await api('POST', `/api/requests/${id}/rating`, { as: 'alice', body: { rating: 5 } })).status, 409);
  const board = await api('GET', '/api/admin/dashboard', { as: 'op' });
  assert.equal(board.data.ratings.average, 4);
  assert.equal(board.data.services[0].done, 1);
});

test('пратка: служителят въвежда товарителница, клиентът получава връзка за проследяване', async () => {
  const ctx = setup();
  const { api, id } = await withRequest(ctx);
  const created = await api('POST', `/api/admin/requests/${id}/shipments`, {
    as: 'op', body: { deliveryMethod: 'До адрес', courier: 'Спиди', address: 'ул. Първа 1', recipientName: 'Алис', recipientPhone: '0888123456' },
  });
  assert.equal(created.status, 201);
  const sid = created.data.shipment.id;
  assert.equal((await api('PATCH', `/api/admin/shipments/${sid}`, { as: 'op', body: { trackingNumber: 'bad number!' } })).status, 422);
  const sent = await api('PATCH', `/api/admin/shipments/${sid}`, { as: 'op', body: { trackingNumber: '61234567890', shipmentStatus: 'Изпратена' } });
  assert.equal(sent.status, 200);
  assert.match(sent.data.shipment.trackingUrl, /speedy\.bg.*61234567890/);
  assert.ok(ctx.store.sentMail.some((m) => m.subject.includes('изпратихме документите') && m.html.includes('speedy.bg')));
  const client = await api('GET', `/api/requests/${id}/extras`, { as: 'alice' });
  assert.equal(client.data.shipments[0].recipientPhone, undefined);
});

test('готови отговори: създава администратор, вижда всеки служител', async () => {
  const ctx = setup();
  const api = (method, path, opts) => call(ctx.app, ctx.clock, method, path, opts);
  assert.equal((await api('POST', '/api/admin/replies', { as: 'plain', body: { replyName: 'А', content: 'Б' } })).status, 403);
  const created = await api('POST', '/api/admin/replies', { as: 'op', body: { replyName: 'Нужна скица', content: 'Моля, качете скица.' } });
  assert.equal(created.status, 201);
  assert.equal((await api('GET', '/api/admin/replies', { as: 'plain' })).data.replies.length, 1);
  await api('PATCH', `/api/admin/replies/${created.data.reply.id}`, { as: 'op', body: { isActive: false } });
  assert.equal((await api('GET', '/api/admin/replies', { as: 'plain' })).data.replies[0].isActive, false);
});
