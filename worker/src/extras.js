// Оферта, плащане, бланки за подпис, доставка, подаване в институция, оценка, табло и напомняния.
// Свързва се с app.js през общите помощни функции; маршрутите са в route() по-долу.
import {
  DEFAULT_TEMPLATES, DOCUMENT_CSP, documentPage, FIELDS, fieldValues, formatDate, formatEur, parseAmount, renderContent, safeLines, unknownFields,
} from './blanki.js';
import { b64url, sha256 } from './crypto.js';
import { HttpError } from './errors.js';
import schema from './schema.json' with { type: 'json' };
import { clean, displayName } from './validate.js';

const DAY_MS = 24 * 3600 * 1000;
const choices = (table, column) => schema[table].columns.find((c) => c.name === column).choices;
export const DELIVERY = choices('offers', 'deliveryMethod');
const COURIER_DELIVERY = ['До офис на куриер', 'До адрес'];
const COURIERS = ['Еконт', 'Спиди'];
const SHIPMENT_STATUSES = choices('shipments', 'shipmentStatus');
const SIGN_METHODS = choices('templates', 'signMethod');
const TEMPLATE_CATEGORIES = choices('templates', 'templateCategory');
const PAY_METHODS = choices('payments', 'payMethod');
const BEFORE_SUBMIT = ['Нова', 'Уточняване', 'Подготвена'];
const AT_INSTITUTION = ['Подадена', 'Проследява се'];
const OPEN_DOC = ['Изискан', 'Нужна корекция'];
const MAX_LINES = 15;
const MAX_REMINDERS_PER_DOC = 3;
const PHONE = /^\+?[\d\s()-]{6,20}$/;
const TRACKING = /^[\w-]{4,40}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const byOldest = (field) => (a, b) => String(a[field]).localeCompare(String(b[field]));
const byNewest = (field) => (a, b) => String(b[field]).localeCompare(String(a[field]));
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
const ms = (value) => (value ? Date.parse(value) : NaN);
const bool = (v) => v === true || v === 'Да';

export const trackingUrl = (courier, number) => {
  if (!number) return '';
  if (courier === 'Еконт') return `https://www.econt.com/services/track-shipment/${encodeURIComponent(number)}`;
  if (courier === 'Спиди') return `https://www.speedy.bg/bg/track-shipment?shipmentNumber=${encodeURIComponent(number)}`;
  return '';
};

// Дата „ГГГГ-ММ-ДД“ от формуляр. Връща ISO или null.
function readDay(value) {
  if (typeof value !== 'string' || !DAY.test(value)) return null;
  const t = Date.parse(`${value}T00:00:00Z`);
  return Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== value ? null : iso(t);
}

function readInt(value, min, max) {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').trim());
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

export function createExtras(deps) {
  const {
    env, store, now, nowIso, json, readBody, requireSession, requireClient, requireOperator, requireAdmin,
    ownRequest, addEvent, notifyClient, sendMail, requestUrl, requestDetails, failIfErrors, settings, discounts,
  } = deps;

  let company = {
    name: env.BULADMIN_NAME || 'БУЛАДМИН',
    eik: env.BULADMIN_EIK || '',
    address: env.BULADMIN_ADDRESS || '',
    manager: env.BULADMIN_MANAGER || '',
  };
  // Данни за превод; без IBAN клиентът вижда, че служител ще ги изпрати.
  let bank = env.BANK_IBAN ? { iban: env.BANK_IBAN, holder: env.BANK_HOLDER || company.name, bank: env.BANK_NAME || '' } : null;
  // Данните на БУЛАДМИН и сметката се въвеждат в портала (Настройки); обновяват се преди всяка заявка.
  const refreshOrg = async () => { if (settings) ({ company, bank } = await settings.get()); };
  // Плащането с карта минава изцяло през доставчик; портала не вижда и не пази данни от карти.
  // Докато доставчикът не е избран и свързан, плащането с карта е изключено.
  const cardEnabled = false;

  const actorOf = (operator) => ({ actorType: 'Оператор', actorName: operator.fullName || operator.id });
  const nowMs = () => now().getTime();

  async function adminRecord(id) {
    const [record] = await store.find('requests', 'id', id);
    if (!record) throw new HttpError(404, 'Заявката не е намерена.');
    return record;
  }
  async function one(table, id, missing) {
    const [row] = await store.find(table, 'id', id);
    if (!row) throw new HttpError(404, missing);
    return row;
  }

  // Писмо до отговорния служител. Без него никой не се известява: работата се вижда в таблото.
  async function notifyOperator(record, subject, paragraphs) {
    if (!record.assignedTo) return;
    await sendMail(env.MAIL_NOREPLY, record.assignedTo, subject, {
      title: subject,
      paragraphs,
      details: requestDetails(record),
      action: { label: 'Отворете заявката', url: `${env.PORTAL_ORIGIN}/admin.html#/r/${record.id}` },
    });
  }

  // --- Как изглеждат записите навън ---

  const offerIsExpired = (o) => o.offerStatus === 'Изпратена' && o.validUntil && ms(o.validUntil) < nowMs();
  const publicOffer = (o) => ({
    id: o.id, offerStatus: offerIsExpired(o) ? 'Изтекла' : o.offerStatus, lines: safeLines(o.offerLines),
    totalCents: Number(o.totalCents || 0), currency: o.currency || 'EUR', deliveryMethod: o.deliveryMethod,
    validUntil: o.validUntil, sentAt: o.sentAt, acceptedAt: o.acceptedAt, declineReason: o.declineReason, createdAt: o.createdAt,
  });
  const publicPayment = (p) => ({
    id: p.id, offerId: p.offerId, payMethod: p.payMethod, paymentStatus: p.paymentStatus, amountCents: Number(p.amountCents || 0),
    currency: p.currency || 'EUR', paidAt: p.paidAt, bankReference: p.bankReference, invoiceNumber: p.invoiceNumber, createdAt: p.createdAt,
  });
  const publicGenerated = (g) => ({
    id: g.id, docTitle: g.docTitle, templateId: g.templateId, templateVersion: g.templateVersion, genStatus: g.genStatus,
    signMethod: g.signMethod, signStatus: g.signStatus, signedAt: g.signedAt, signedBy: g.signedBy, createdAt: g.createdAt, updatedAt: g.updatedAt,
  });
  const publicShipment = (s, { forClient = false } = {}) => ({
    id: s.id, direction: s.direction, deliveryMethod: s.deliveryMethod, courier: s.courier, officeName: s.officeName,
    address: s.address, recipientName: s.recipientName, recipientPhone: forClient ? undefined : s.recipientPhone,
    trackingNumber: s.trackingNumber, trackingUrl: trackingUrl(s.courier, s.trackingNumber),
    shipmentStatus: s.shipmentStatus, statusAt: s.statusAt, createdAt: s.createdAt,
  });
  const submissionOf = (r) => ({
    institution: r.institution, incomingNumber: r.incomingNumber, submittedAt: r.submittedAt,
    legalDays: r.legalDays ? Number(r.legalDays) : null, expectedBy: r.expectedBy, nextCheckAt: r.nextCheckAt,
  });

  async function requestExtras(id) {
    const [offers, payments, generated, shipments] = await Promise.all([
      store.find('offers', 'requestId', id),
      store.find('payments', 'requestId', id),
      store.find('generated', 'requestId', id),
      store.find('shipments', 'requestId', id),
    ]);
    return { offers, payments, generated, shipments };
  }

  // --- Клиент ---

  async function clientExtras(request, id) {
    const session = await requireSession(request);
    const { record } = await ownRequest(session, id);
    const x = await requestExtras(id);
    return json({
      offers: x.offers.filter((o) => o.offerStatus !== 'Чернова').sort(byNewest('createdAt')).map(publicOffer),
      payments: x.payments.sort(byNewest('createdAt')).map(publicPayment),
      generated: x.generated.filter((g) => !['Чернова', 'Отменен'].includes(g.genStatus)).sort(byOldest('createdAt')).map(publicGenerated),
      shipments: x.shipments.sort(byOldest('createdAt')).map((s) => publicShipment(s, { forClient: true })),
      submission: submissionOf(record),
      rating: record.rating ? { rating: Number(record.rating), comment: record.ratingComment, ratedAt: record.ratedAt } : null,
      canRate: record.requestStatus === 'Получена' && !record.rating,
      bank,
      cardEnabled,
      deliveryMethods: DELIVERY,
      couriers: COURIERS,
    });
  }

  async function ownOffer(session, id, offerId) {
    const { client, record } = await ownRequest(session, id);
    const [offer] = await store.find('offers', 'id', offerId);
    if (!offer || offer.requestId !== id) throw new HttpError(404, 'Офертата не е намерена.');
    if (offer.offerStatus !== 'Изпратена') throw new HttpError(409, 'Офертата вече не е активна.');
    if (offerIsExpired(offer)) throw new HttpError(409, 'Срокът на офертата е изтекъл. Напишете ни, за да Ви изпратим нова.');
    return { client, record, offer };
  }

  function readDelivery(body, method) {
    const errors = {};
    const d = body.delivery && typeof body.delivery === 'object' ? body.delivery : {};
    if (!COURIER_DELIVERY.includes(method)) return { shipment: null };
    const shipment = {
      courier: d.courier,
      officeName: clean(d.officeName, 150),
      address: clean(d.address, 300, { multiline: true }),
      recipientName: clean(d.recipientName, 120),
      recipientPhone: clean(d.recipientPhone, 20),
    };
    if (!COURIERS.includes(shipment.courier)) errors.courier = 'Изберете куриер.';
    if (method === 'До офис на куриер' && !shipment.officeName) errors.officeName = 'Напишете кой офис на куриера.';
    if (method === 'До адрес' && !shipment.address) errors.address = 'Напишете адрес за доставка.';
    if (!shipment.recipientName) errors.recipientName = 'Напишете името на получателя.';
    if (!PHONE.test(shipment.recipientPhone)) errors.recipientPhone = 'Напишете телефон на получателя.';
    failIfErrors(errors);
    if (method === 'До офис на куриер') shipment.address = '';
    else shipment.officeName = '';
    return { shipment };
  }

  async function acceptOffer(request, id, offerId) {
    const session = await requireSession(request);
    const { client, record, offer } = await ownOffer(session, id, offerId);
    const body = await readBody(request);
    const lines = safeLines(offer.offerLines);
    const fees = lines.filter((l) => l.kind !== 'delivery');
    const options = lines.filter((l) => l.kind === 'delivery');
    const chosen = options.find((l) => l.method === body.deliveryMethod);
    if (!chosen) throw new HttpError(422, 'Изберете начин на получаване.', { deliveryMethod: 'Изберете начин на получаване.' });
    const { shipment } = readDelivery(body, chosen.method);
    const payMethod = body.payMethod || 'Банков превод';
    if (!PAY_METHODS.includes(payMethod)) throw new HttpError(422, 'Изберете начин на плащане.', { payMethod: 'Изберете начин на плащане.' });
    if (payMethod === 'Карта' && !cardEnabled) {
      throw new HttpError(409, 'Плащането с карта ще бъде достъпно скоро. Изберете банков превод.', { payMethod: 'Плащането с карта още не е включено.' });
    }
    if (payMethod === 'В брой' && chosen.method !== 'От офиса на БУЛАДМИН') {
      throw new HttpError(422, 'В брой може да платите само при вземане от офиса.', { payMethod: 'В брой е само при вземане от офиса.' });
    }

    const total = [...fees, chosen].reduce((sum, l) => sum + Number(l.amountCents || 0), 0);
    const at = nowIso();
    await store.update('offers', offer.id, {
      offerStatus: 'Приета', acceptedAt: at, updatedAt: at, deliveryMethod: chosen.method, totalCents: String(total),
    });
    let payment = null;
    if (total > 0) {
      payment = {
        id: `P-${crypto.randomUUID()}`, createdAt: at, updatedAt: at, requestId: id, clientId: client.id, offerId: offer.id,
        payMethod, provider: payMethod === 'Карта' ? 'card' : '', paymentStatus: 'Чака плащане', amountCents: String(total),
        currency: 'EUR', bankReference: payMethod === 'Банков превод' ? id : '',
      };
      await store.create('payments', payment);
    }
    if (shipment) {
      await store.create('shipments', {
        id: `S-${crypto.randomUUID()}`, createdAt: at, updatedAt: at, requestId: id, clientId: client.id, direction: 'До клиента',
        deliveryMethod: chosen.method, ...shipment, shipmentStatus: 'Чака', statusAt: at,
      });
    }
    await store.update('requests', id, {
      offerId: offer.id, deliveryMethod: chosen.method, paymentStatus: payment ? 'Чака плащане' : 'Няма', updatedAt: at,
    });
    await addEvent({
      requestId: id, actorType: 'Клиент', actorName: displayName(client), visibility: 'Клиент',
      action: `Приета оферта: ${formatEur(total)}, ${chosen.method.toLowerCase()}${payment ? `, ${payMethod.toLowerCase()}` : ''}`,
    });
    const transfer = payment && payMethod === 'Банков превод';
    await notifyClient(client.id, `Заявка ${id}: приехте офертата`, {
      title: 'Благодарим, офертата е приета',
      paragraphs: [
        transfer
          ? 'Започваме работа след като получим плащането. Посочете номера на заявката като основание за превода.'
          : 'Ще Ви пишем в портала, когато има напредък по заявката.',
      ],
      status: record.requestStatus,
      details: [
        ['Номер', id],
        ['Сума', formatEur(total)],
        ['Получаване', chosen.method],
        ...(transfer && bank ? [['IBAN', bank.iban], ['Получател', bank.holder], ['Основание', id]] : []),
      ],
      action: { label: 'Вижте заявката', url: requestUrl(id) },
      note: transfer && !bank ? 'Данните за превода ще Ви изпратим в портала.' : undefined,
    });
    await notifyOperator(record, `Заявка ${id}: клиентът прие офертата`, [`Сума ${formatEur(total)}, ${chosen.method}.`]);
    return json({ ok: true, paymentId: payment?.id || null });
  }

  async function declineOffer(request, id, offerId) {
    const session = await requireSession(request);
    const { client, record, offer } = await ownOffer(session, id, offerId);
    const reason = clean((await readBody(request)).reason, 1000, { multiline: true });
    const at = nowIso();
    await store.update('offers', offer.id, { offerStatus: 'Отказана', declineReason: reason, updatedAt: at });
    await store.update('requests', id, { updatedAt: at });
    await addEvent({
      requestId: id, actorType: 'Клиент', actorName: displayName(client), visibility: 'Клиент', action: 'Отказана оферта', message: reason,
    });
    await notifyOperator(record, `Заявка ${id}: клиентът отказа офертата`, [reason || 'Без посочена причина.']);
    return json({ ok: true });
  }

  async function rate(request, id) {
    const session = await requireSession(request);
    const { client, record } = await ownRequest(session, id);
    if (record.requestStatus !== 'Получена') throw new HttpError(409, 'Може да оцените заявката, след като е изпълнена.');
    if (record.rating) throw new HttpError(409, 'Вече сте оценили тази заявка.');
    const body = await readBody(request);
    const rating = readInt(body.rating, 1, 5);
    if (!rating) throw new HttpError(422, 'Изберете оценка от 1 до 5.', { rating: 'Изберете оценка от 1 до 5.' });
    const comment = clean(body.comment, 1000, { multiline: true });
    const at = nowIso();
    await store.update('requests', id, { rating: String(rating), ratingComment: comment, ratedAt: at });
    await addEvent({
      requestId: id, actorType: 'Клиент', actorName: displayName(client), visibility: 'Вътрешно', action: `Оценка от клиента: ${rating} от 5`, message: comment,
    });
    return json({ rating: { rating, comment, ratedAt: at } }, 201);
  }

  // Документ от бланка: клиентът го вижда като страница за печат, а при „Потвърждение в портала“ го потвърждава с бутон.
  async function serveGenerated(g) {
    if (!g.driveItemId) throw new HttpError(404, 'Документът не е намерен.');
    const bodyHtml = await new Response(await store.downloadFile(g.driveItemId)).text();
    const signedNote = g.signStatus === 'Подписан'
      ? `Подписан: ${g.signedBy || ''}, ${g.signedAt ? formatDate(g.signedAt) : ''}, начин: ${g.signMethod}.`
      : '';
    const html = documentPage({
      origin: env.PORTAL_ORIGIN, title: g.docTitle, bodyHtml, signedNote,
      footer: `Създадено в Портал БУЛАДМИН · заявка ${g.requestId} · бланка „${g.docTitle}“, версия ${g.templateVersion}`,
    });
    return new Response(html, {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
        'content-security-policy': DOCUMENT_CSP(env.PORTAL_ORIGIN),
        'x-robots-tag': 'noindex, nofollow',
        'referrer-policy': 'no-referrer',
      },
    });
  }

  async function ownGenerated(session, id, gid) {
    const { client, record } = await ownRequest(session, id);
    const [g] = await store.find('generated', 'id', gid);
    if (!g || g.requestId !== id || ['Чернова', 'Отменен'].includes(g.genStatus)) throw new HttpError(404, 'Документът не е намерен.');
    return { client, record, g };
  }

  async function clientDocument(request, id, gid) {
    const { g } = await ownGenerated(await requireSession(request), id, gid);
    return serveGenerated(g);
  }

  async function confirmGenerated(request, id, gid) {
    const session = await requireSession(request);
    const { client, record, g } = await ownGenerated(session, id, gid);
    const body = await readBody(request);
    if (g.signMethod !== 'Потвърждение в портала') throw new HttpError(409, 'Този документ се подписва по друг начин.');
    if (g.signStatus !== 'Чака') throw new HttpError(409, 'Документът вече е потвърден или не чака подпис.');
    if (body.agree !== true) throw new HttpError(422, 'Потвърдете, че сте прочели документа.', { agree: 'Потвърдете, че сте прочели документа.' });
    const at = nowIso();
    const signedBy = displayName(client);
    // Доказателство без лични данни: кой профил (като отпечатък), кога и по кой начин.
    const evidence = { method: g.signMethod, at, account: b64url(await sha256(session.sub)).slice(0, 22), version: g.templateVersion };
    await store.update('generated', gid, {
      genStatus: 'Подписан', signStatus: 'Подписан', signedAt: at, signedBy, signEvidence: JSON.stringify(evidence), updatedAt: at,
    });
    await addEvent({ requestId: id, actorType: 'Клиент', actorName: signedBy, visibility: 'Клиент', action: `Потвърден документ: ${g.docTitle}` });
    await store.update('requests', id, { updatedAt: at });
    await notifyOperator(record, `Заявка ${id}: клиентът потвърди „${g.docTitle}“`, ['Документът е потвърден в портала.']);
    return json({ generated: publicGenerated({ ...g, genStatus: 'Подписан', signStatus: 'Подписан', signedAt: at, signedBy }) });
  }

  // --- Оператор: по заявка ---

  async function adminExtras(request, id) {
    requireOperator(await requireSession(request));
    const record = await adminRecord(id);
    const [x, templates, replies] = await Promise.all([requestExtras(id), store.list('templates'), store.list('replies')]);
    return json({
      offers: x.offers.sort(byNewest('createdAt')).map(publicOffer),
      payments: x.payments.sort(byNewest('createdAt')).map(publicPayment),
      generated: x.generated.sort(byOldest('createdAt')).map(publicGenerated),
      shipments: x.shipments.sort(byOldest('createdAt')).map((s) => publicShipment(s)),
      submission: submissionOf(record),
      rating: record.rating ? { rating: Number(record.rating), comment: record.ratingComment, ratedAt: record.ratedAt } : null,
      templates: templates
        .filter((t) => t.templateStatus === 'Публикувана' && t.publishedVersion)
        .map((t) => ({ id: t.id, templateName: t.templateName, templateCategory: t.templateCategory, signMethod: t.signMethod, version: Number(t.publishedVersion) }))
        .sort((a, b) => a.templateName.localeCompare(b.templateName, 'bg')),
      replies: replies
        .filter((r) => r.isActive !== 'Не' && (!r.service || r.service === record.service))
        .map(publicReply)
        .sort((a, b) => a.replyName.localeCompare(b.replyName, 'bg')),
      deliveryMethods: DELIVERY, couriers: COURIERS, shipmentStatuses: SHIPMENT_STATUSES, signMethods: SIGN_METHODS, bank, cardEnabled,
    });
  }

  function readOfferLines(body) {
    const errors = {};
    const lines = [];
    const fees = Array.isArray(body.lines) ? body.lines : [];
    fees.slice(0, MAX_LINES).forEach((l, i) => {
      const label = clean(l?.label, 150);
      const amountCents = parseAmount(l?.amount);
      if (!label && (l?.amount === '' || l?.amount === undefined)) return;
      if (!label) errors[`lines.${i}.label`] = 'Напишете за какво е сумата.';
      if (amountCents === null) errors[`lines.${i}.amount`] = 'Напишете сума, например 25,00.';
      // Държавни и други такси се плащат от името на клиента: без надценка и без отстъпка.
      lines.push({ kind: l?.passThrough ? 'fee' : 'line', label, amountCents });
    });
    if (fees.length > MAX_LINES) errors.lines = `До ${MAX_LINES} реда.`;
    if (!lines.length) errors.lines = 'Добавете поне един ред с цена.';
    const delivery = Array.isArray(body.delivery) && body.delivery.length ? body.delivery : [{ method: 'Изтегляне от портала', amount: '0' }];
    const seen = new Set();
    delivery.slice(0, DELIVERY.length).forEach((d, i) => {
      const amountCents = parseAmount(d?.amount ?? '0');
      if (!DELIVERY.includes(d?.method) || seen.has(d.method)) errors[`delivery.${i}.method`] = 'Изберете начин на получаване.';
      if (amountCents === null) errors[`delivery.${i}.amount`] = 'Напишете цена, например 4,50.';
      seen.add(d?.method);
      lines.push({ kind: 'delivery', method: d?.method, label: `Получаване: ${d?.method}`, amountCents });
    });
    failIfErrors(errors);
    return lines;
  }

  async function createOffer(request, id) {
    const operator = requireOperator(await requireSession(request));
    const record = await adminRecord(id);
    const body = await readBody(request);
    const lines = readOfferLines(body);
    const discountLine = discounts && record.discountCode ? await discounts.offerLine(record.discountCode, lines) : null;
    if (discountLine) lines.splice(lines.findIndex((l) => l.kind === 'delivery'), 0, discountLine);
    const validDays = readInt(body.validDays ?? 14, 1, 90);
    if (!validDays) throw new HttpError(422, 'Срокът на офертата е от 1 до 90 дни.', { validDays: 'От 1 до 90 дни.' });
    const note = clean(body.note, 2000, { multiline: true });
    const base = lines.filter((l) => l.kind !== 'delivery').reduce((sum, l) => sum + l.amountCents, 0);
    const at = nowIso();
    // Новата оферта заменя предишната, която още чака отговор.
    for (const old of await store.find('offers', 'requestId', id)) {
      if (['Изпратена', 'Чернова'].includes(old.offerStatus)) await store.update('offers', old.id, { offerStatus: 'Отменена', updatedAt: at });
    }
    const offer = {
      id: `O-${crypto.randomUUID()}`, createdAt: at, updatedAt: at, requestId: id, clientId: record.clientId, offerStatus: 'Изпратена',
      offerLines: JSON.stringify(lines), totalCents: String(base), currency: 'EUR', validUntil: iso(nowMs() + validDays * DAY_MS),
      sentBy: operator.fullName || operator.id, sentAt: at,
    };
    await store.create('offers', offer);
    await store.update('requests', id, { offerId: offer.id, updatedAt: at });
    await addEvent({ requestId: id, ...actorOf(operator), visibility: 'Клиент', action: `Изпратена оферта: ${formatEur(base)}`, message: note });
    await notifyClient(record.clientId, `Заявка ${id}: оферта от БУЛАДМИН`, {
      title: 'Имате оферта по заявката',
      paragraphs: ['Подготвихме оферта по заявката Ви. Прегледайте я в портала, изберете как да получите документите и я приемете.'],
      status: record.requestStatus,
      details: [...requestDetails(record), ['Сума', `от ${formatEur(base)}`], ['Валидна до', formatDate(offer.validUntil)]],
      action: { label: 'Вижте офертата', url: requestUrl(id) },
    });
    return json({ offer: publicOffer(offer) }, 201);
  }

  async function cancelOffer(request, offerId) {
    const operator = requireOperator(await requireSession(request));
    const offer = await one('offers', offerId, 'Офертата не е намерена.');
    if (!['Изпратена', 'Чернова'].includes(offer.offerStatus)) throw new HttpError(409, 'Може да отмените само оферта, която чака отговор.');
    await store.update('offers', offerId, { offerStatus: 'Отменена', updatedAt: nowIso() });
    await addEvent({ requestId: offer.requestId, ...actorOf(operator), visibility: 'Клиент', action: 'Отменена оферта' });
    return json({ ok: true });
  }

  async function confirmPayment(request, paymentId) {
    const operator = requireOperator(await requireSession(request));
    const payment = await one('payments', paymentId, 'Плащането не е намерено.');
    if (!['Чака плащане', 'Създадено'].includes(payment.paymentStatus)) throw new HttpError(409, 'Плащането вече е обработено.');
    if (payment.payMethod === 'Карта') throw new HttpError(409, 'Плащане с карта се потвърждава само от доставчика.');
    const body = await readBody(request);
    const at = nowIso();
    const patch = {
      paymentStatus: 'Платено', paidAt: at, updatedAt: at, confirmedBy: operator.fullName || operator.id,
      bankReference: clean(body.bankReference, 100) || payment.bankReference, invoiceNumber: clean(body.invoiceNumber, 40),
    };
    await store.update('payments', paymentId, patch);
    const record = await adminRecord(payment.requestId);
    await store.update('requests', record.id, { paymentStatus: 'Платено', updatedAt: at });
    await addEvent({ requestId: record.id, ...actorOf(operator), visibility: 'Клиент', action: `Получено плащане: ${formatEur(payment.amountCents)}` });
    await notifyClient(record.clientId, `Заявка ${record.id}: получихме плащането`, {
      title: 'Получихме плащането',
      paragraphs: ['Благодарим. Продължаваме работата по заявката.'],
      status: record.requestStatus,
      details: [...requestDetails(record), ['Сума', formatEur(payment.amountCents)], ...(patch.invoiceNumber ? [['Фактура', patch.invoiceNumber]] : [])],
      action: { label: 'Вижте заявката', url: requestUrl(record.id) },
    });
    return json({ payment: publicPayment({ ...payment, ...patch }) });
  }

  function readShipmentFields(body, current = {}) {
    const errors = {};
    const patch = {};
    if (body.courier !== undefined) {
      if (![...COURIERS, 'Друг'].includes(body.courier)) errors.courier = 'Изберете куриер.';
      patch.courier = body.courier;
    }
    if (body.shipmentStatus !== undefined) {
      if (!SHIPMENT_STATUSES.includes(body.shipmentStatus)) errors.shipmentStatus = 'Изберете статус.';
      patch.shipmentStatus = body.shipmentStatus;
    }
    if (body.trackingNumber !== undefined) {
      const n = clean(body.trackingNumber, 40);
      if (n && !TRACKING.test(n)) errors.trackingNumber = 'Номерът на товарителницата е само от цифри, букви и тирета.';
      patch.trackingNumber = n;
    }
    for (const [key, max] of [['officeName', 150], ['recipientName', 120]]) if (body[key] !== undefined) patch[key] = clean(body[key], max);
    if (body.address !== undefined) patch.address = clean(body.address, 300, { multiline: true });
    if (body.recipientPhone !== undefined) {
      patch.recipientPhone = clean(body.recipientPhone, 20);
      if (patch.recipientPhone && !PHONE.test(patch.recipientPhone)) errors.recipientPhone = 'Невалиден телефон.';
    }
    if (body.costAmount !== undefined && body.costAmount !== '') {
      const cents = parseAmount(body.costAmount);
      if (cents === null) errors.costAmount = 'Невалидна сума.';
      patch.costCents = String(cents);
    }
    failIfErrors(errors);
    return { ...current, ...patch, _changed: patch };
  }

  async function shipmentChanged(operator, record, before, after) {
    if (after.shipmentStatus === before.shipmentStatus && after.trackingNumber === before.trackingNumber) return;
    const tracking = after.trackingNumber ? `, товарителница ${after.trackingNumber}` : '';
    await addEvent({
      requestId: record.id, ...actorOf(operator), visibility: 'Клиент',
      action: `Пратка (${after.courier || after.deliveryMethod}): ${after.shipmentStatus}${tracking}`,
    });
    if (after.shipmentStatus === 'Изпратена' && before.shipmentStatus !== 'Изпратена' && after.direction === 'До клиента') {
      const url = trackingUrl(after.courier, after.trackingNumber);
      await notifyClient(record.clientId, `Заявка ${record.id}: изпратихме документите`, {
        title: 'Документите са на път',
        paragraphs: [`Изпратихме документите с ${after.courier || 'куриер'}.`],
        status: record.requestStatus,
        details: [...requestDetails(record), ...(after.trackingNumber ? [['Товарителница', after.trackingNumber]] : [])],
        action: url ? { label: 'Проследете пратката', url } : { label: 'Вижте заявката', url: requestUrl(record.id) },
      });
    }
  }

  async function createShipment(request, id) {
    const operator = requireOperator(await requireSession(request));
    const record = await adminRecord(id);
    const body = await readBody(request);
    const direction = body.direction === 'От клиента' ? 'От клиента' : 'До клиента';
    const deliveryMethod = schema.shipments.columns.find((c) => c.name === 'deliveryMethod').choices.includes(body.deliveryMethod) ? body.deliveryMethod : 'До офис на куриер';
    const fields = readShipmentFields({ shipmentStatus: 'Чака', ...body });
    delete fields._changed;
    const at = nowIso();
    const shipment = { id: `S-${crypto.randomUUID()}`, createdAt: at, updatedAt: at, requestId: id, clientId: record.clientId, direction, deliveryMethod, ...fields, statusAt: at };
    await store.create('shipments', shipment);
    await shipmentChanged(operator, record, {}, shipment);
    return json({ shipment: publicShipment(shipment) }, 201);
  }

  // Докато няма връзка с API на Еконт и Спиди, служителят въвежда товарителницата и статуса ръчно.
  async function updateShipment(request, shipmentId) {
    const operator = requireOperator(await requireSession(request));
    const shipment = await one('shipments', shipmentId, 'Пратката не е намерена.');
    const next = readShipmentFields(await readBody(request), shipment);
    const patch = next._changed;
    if (!Object.keys(patch).length) return json({ shipment: publicShipment(shipment) });
    const at = nowIso();
    patch.updatedAt = at;
    if (patch.shipmentStatus && patch.shipmentStatus !== shipment.shipmentStatus) patch.statusAt = at;
    await store.update('shipments', shipmentId, patch);
    const after = { ...shipment, ...patch };
    await shipmentChanged(operator, await adminRecord(shipment.requestId), shipment, after);
    return json({ shipment: publicShipment(after) });
  }

  async function recordSubmission(request, id) {
    const operator = requireOperator(await requireSession(request));
    const record = await adminRecord(id);
    const body = await readBody(request);
    const errors = {};
    const institution = clean(body.institution, 150);
    const incomingNumber = clean(body.incomingNumber, 60);
    const submittedAt = body.submittedAt ? readDay(body.submittedAt) : iso(Date.parse(`${now().toISOString().slice(0, 10)}T00:00:00Z`));
    const legalDays = body.legalDays === '' || body.legalDays === undefined ? 0 : readInt(body.legalDays, 0, 365);
    if (!institution) errors.institution = 'Напишете в коя институция е подадено.';
    if (!submittedAt || ms(submittedAt) > nowMs()) errors.submittedAt = 'Изберете дата, която не е в бъдещето.';
    if (legalDays === null) errors.legalDays = 'Срокът е от 0 до 365 дни.';
    failIfErrors(errors);
    const start = ms(submittedAt);
    const patch = {
      institution, incomingNumber, submittedAt, legalDays: legalDays ? String(legalDays) : '',
      expectedBy: legalDays ? iso(start + legalDays * DAY_MS) : '',
      nextCheckAt: iso(Math.max(nowMs(), start) + Math.min(legalDays || 7, 7) * DAY_MS),
      updatedAt: nowIso(),
    };
    const moves = BEFORE_SUBMIT.includes(record.requestStatus);
    if (moves) patch.requestStatus = 'Подадена';
    await store.update('requests', id, patch);
    if (moves) {
      await addEvent({ requestId: id, ...actorOf(operator), visibility: 'Клиент', action: 'Промяна на статуса', fromStatus: record.requestStatus, toStatus: 'Подадена' });
    }
    const message = [
      incomingNumber && `Входящ номер: ${incomingNumber}`,
      `Дата на подаване: ${formatDate(submittedAt)}`,
      patch.expectedBy && `Срок по закон: ${legalDays} дни, до ${formatDate(patch.expectedBy)}`,
    ].filter(Boolean).join('\n');
    await addEvent({ requestId: id, ...actorOf(operator), visibility: 'Клиент', action: `Подадена в ${institution}`, message });
    await notifyClient(record.clientId, `Заявка ${id}: подадохме документите`, {
      title: 'Подадохме документите в институцията',
      paragraphs: [`Документите са подадени в ${institution}. Ще проверяваме редовно и ще Ви пишем, когато има отговор.`],
      status: patch.requestStatus || record.requestStatus,
      details: [
        ...requestDetails(record),
        ...(incomingNumber ? [['Входящ номер', incomingNumber]] : []),
        ...(patch.expectedBy ? [['Очакван отговор до', formatDate(patch.expectedBy)]] : []),
      ],
      action: { label: 'Вижте заявката', url: requestUrl(id) },
      note: 'Срокът се определя от институцията. Ние не можем да го съкратим или да гарантираме решението.',
    });
    return json({ submission: submissionOf({ ...record, ...patch }), requestStatus: patch.requestStatus || record.requestStatus });
  }

  async function recordCheck(request, id) {
    const operator = requireOperator(await requireSession(request));
    const record = await adminRecord(id);
    const body = await readBody(request);
    const days = readInt(body.nextInDays ?? 7, 1, 60);
    if (!days) throw new HttpError(422, 'Следващата проверка е след 1 до 60 дни.', { nextInDays: 'От 1 до 60 дни.' });
    const note = clean(body.note, 1000, { multiline: true });
    const nextCheckAt = iso(nowMs() + days * DAY_MS);
    await store.update('requests', id, { nextCheckAt, updatedAt: nowIso() });
    await addEvent({ requestId: id, ...actorOf(operator), visibility: 'Вътрешно', action: `Проверка в ${record.institution || 'институцията'}`, message: note });
    return json({ submission: submissionOf({ ...record, nextCheckAt }) });
  }

  // --- Документи от бланки ---

  async function generate(request, id) {
    const operator = requireOperator(await requireSession(request));
    const record = await adminRecord(id);
    const body = await readBody(request);
    const template = await one('templates', String(body.templateId || ''), 'Бланката не е намерена.');
    if (template.templateStatus !== 'Публикувана' || !template.publishedVersion) throw new HttpError(409, 'Бланката не е публикувана.');
    const [version] = (await store.find('templateVersions', 'templateId', template.id)).filter((v) => v.templateVersion === template.publishedVersion);
    if (!version) throw new HttpError(409, 'Публикуваната версия на бланката липсва.');
    const signMethod = SIGN_METHODS.includes(body.signMethod) ? body.signMethod : template.signMethod || 'Без подпис';
    const [[client], offers] = await Promise.all([store.find('clients', 'id', record.clientId), store.find('offers', 'requestId', id)]);
    const offer = offers.find((o) => o.id === record.offerId) || offers.sort(byNewest('createdAt'))[0];
    const at = nowIso();
    const bodyHtml = renderContent(version.content, fieldValues({ client, record, offer, operator, company, at }));
    const gid = `G-${crypto.randomUUID()}`;
    const driveItemId = await store.uploadFile(`Портал/Документи/${id}/${gid}.html`, new TextEncoder().encode(bodyHtml));
    const send = body.send === true;
    const g = {
      id: gid, createdAt: at, updatedAt: at, requestId: id, clientId: record.clientId, templateId: template.id,
      templateVersion: template.publishedVersion, docTitle: clean(body.docTitle, 150) || template.templateName, driveItemId,
      genStatus: send ? 'Изпратен' : 'Чернова', signMethod, signStatus: signMethod === 'Без подпис' ? 'Не е нужен' : 'Чака',
    };
    await store.create('generated', g);
    await addEvent({ requestId: id, ...actorOf(operator), visibility: 'Вътрешно', action: `Създаден документ от бланка: ${g.docTitle} (версия ${g.templateVersion})` });
    if (send) await announceGenerated(operator, record, g);
    return json({ generated: publicGenerated(g) }, 201);
  }

  const SIGN_HINT = {
    'Потвърждение в портала': 'Прочетете документа и го потвърдете с бутона в портала.',
    'Нотариална заверка': 'Документът трябва да се подпише пред нотариус. Ще Ви кажем къде и как.',
    'На хартия': 'Отпечатайте документа, подпишете го и ни го изпратете или донесете.',
    КЕП: 'Подпишете файла с квалифициран електронен подпис и го качете в портала.',
    'Евротръст': 'Ще получите покана за подпис от Евротръст.',
    'B-Trust': 'Ще получите покана за подпис от B-Trust.',
    'Без подпис': 'Документът е за Ваша информация.',
  };

  async function announceGenerated(operator, record, g) {
    await addEvent({ requestId: record.id, ...actorOf(operator), visibility: 'Клиент', action: `Изпратен документ: ${g.docTitle}`, message: SIGN_HINT[g.signMethod] });
    await store.update('requests', record.id, { updatedAt: nowIso() });
    await notifyClient(record.clientId, `Заявка ${record.id}: документ „${g.docTitle}“`, {
      title: g.signStatus === 'Чака' ? 'Имате документ за подпис' : 'Имате нов документ',
      paragraphs: [`Подготвихме документа „${g.docTitle}“. ${SIGN_HINT[g.signMethod] || ''}`.trim()],
      status: record.requestStatus,
      details: [...requestDetails(record), ['Документ', g.docTitle], ['Подпис', g.signMethod]],
      action: { label: 'Отворете документа', url: requestUrl(record.id) },
    });
  }

  async function sendGenerated(request, gid) {
    const operator = requireOperator(await requireSession(request));
    const g = await one('generated', gid, 'Документът не е намерен.');
    if (g.genStatus !== 'Чернова') throw new HttpError(409, 'Документът вече е изпратен.');
    await store.update('generated', gid, { genStatus: 'Изпратен', updatedAt: nowIso() });
    await announceGenerated(operator, await adminRecord(g.requestId), g);
    return json({ generated: publicGenerated({ ...g, genStatus: 'Изпратен' }) });
  }

  async function markSigned(request, gid) {
    const operator = requireOperator(await requireSession(request));
    const g = await one('generated', gid, 'Документът не е намерен.');
    if (g.genStatus !== 'Изпратен' || g.signStatus === 'Подписан') throw new HttpError(409, 'Документът не чака подпис.');
    const body = await readBody(request);
    const at = nowIso();
    const patch = {
      genStatus: 'Подписан', signStatus: 'Подписан', signedAt: at, updatedAt: at,
      signedBy: clean(body.signedBy, 120) || 'Клиентът',
      signEvidence: JSON.stringify({ method: g.signMethod, at, confirmedBy: operator.fullName || operator.id, note: clean(body.note, 500) }),
    };
    await store.update('generated', gid, patch);
    await addEvent({ requestId: g.requestId, ...actorOf(operator), visibility: 'Клиент', action: `Подписан документ: ${g.docTitle}` });
    return json({ generated: publicGenerated({ ...g, ...patch }) });
  }

  async function cancelGenerated(request, gid) {
    const operator = requireOperator(await requireSession(request));
    const g = await one('generated', gid, 'Документът не е намерен.');
    if (!['Чернова', 'Изпратен'].includes(g.genStatus)) throw new HttpError(409, 'Подписан документ не може да се отмени.');
    await store.update('generated', gid, { genStatus: 'Отменен', updatedAt: nowIso() });
    await addEvent({ requestId: g.requestId, ...actorOf(operator), visibility: g.genStatus === 'Изпратен' ? 'Клиент' : 'Вътрешно', action: `Отменен документ: ${g.docTitle}` });
    return json({ ok: true });
  }

  async function adminDocument(request, gid) {
    requireOperator(await requireSession(request));
    return serveGenerated(await one('generated', gid, 'Документът не е намерен.'));
  }

  // --- Бланки (редактира администратор) ---

  const publicTemplate = (t) => ({
    id: t.id, templateName: t.templateName, templateCategory: t.templateCategory, content: t.content, signMethod: t.signMethod,
    services: t.services ? t.services.split('\n').filter(Boolean) : [], templateStatus: t.templateStatus,
    publishedVersion: t.publishedVersion ? Number(t.publishedVersion) : 0, updatedAt: t.updatedAt, updatedBy: t.updatedBy,
  });

  function readTemplate(body, current = {}) {
    const errors = {};
    const fields = {
      templateName: body.templateName !== undefined ? clean(body.templateName, 150) : current.templateName,
      templateCategory: body.templateCategory ?? current.templateCategory,
      signMethod: body.signMethod ?? current.signMethod ?? 'Без подпис',
      content: body.content !== undefined ? clean(body.content, 30000, { multiline: true }) : current.content,
      services: Array.isArray(body.services) ? body.services.map((s) => clean(s, 150)).filter(Boolean).slice(0, 50).join('\n') : current.services || '',
    };
    if (!fields.templateName) errors.templateName = 'Напишете име на бланката.';
    if (!TEMPLATE_CATEGORIES.includes(fields.templateCategory)) errors.templateCategory = 'Изберете вид.';
    if (!SIGN_METHODS.includes(fields.signMethod)) errors.signMethod = 'Изберете начин на подпис.';
    if (!fields.content) errors.content = 'Напишете текста на бланката.';
    failIfErrors(errors);
    return fields;
  }

  async function listTemplates(request) {
    requireOperator(await requireSession(request));
    const templates = await store.list('templates');
    return json({
      templates: templates.filter((t) => t.templateStatus !== 'Архивирана').map(publicTemplate).sort((a, b) => a.templateName.localeCompare(b.templateName, 'bg')),
      archived: templates.filter((t) => t.templateStatus === 'Архивирана').length,
      fields: FIELDS, categories: TEMPLATE_CATEGORIES, signMethods: SIGN_METHODS,
    });
  }

  async function createTemplate(request) {
    const operator = requireAdmin(await requireSession(request));
    const fields = readTemplate(await readBody(request, 64 * 1024));
    const at = nowIso();
    const t = { id: `T-${crypto.randomUUID()}`, createdAt: at, updatedAt: at, ...fields, templateStatus: 'Чернова', publishedVersion: '', updatedBy: operator.fullName || operator.id };
    await store.create('templates', t);
    return json({ template: publicTemplate(t), unknown: unknownFields(t.content) }, 201);
  }

  async function addDefaultTemplates(request) {
    const operator = requireAdmin(await requireSession(request));
    const existing = new Set((await store.list('templates')).map((t) => t.templateName));
    const at = nowIso();
    let added = 0;
    for (const d of DEFAULT_TEMPLATES.filter((t) => !existing.has(t.templateName))) {
      await store.create('templates', {
        id: `T-${crypto.randomUUID()}`, createdAt: at, updatedAt: at, ...d, services: '', templateStatus: 'Чернова', publishedVersion: '', updatedBy: operator.fullName || operator.id,
      });
      added++;
    }
    return json({ added }, 201);
  }

  async function updateTemplate(request, tid) {
    const operator = requireAdmin(await requireSession(request));
    const t = await one('templates', tid, 'Бланката не е намерена.');
    const body = await readBody(request, 64 * 1024);
    const patch = { ...readTemplate(body, t), updatedAt: nowIso(), updatedBy: operator.fullName || operator.id };
    if (body.templateStatus === 'Архивирана') patch.templateStatus = 'Архивирана';
    else if (body.templateStatus === 'Чернова' && t.templateStatus === 'Архивирана') patch.templateStatus = t.publishedVersion ? 'Публикувана' : 'Чернова';
    await store.update('templates', tid, patch);
    const next = { ...t, ...patch };
    return json({ template: publicTemplate(next), unknown: unknownFields(next.content) });
  }

  // Публикуването записва неизменяема версия. Вече създадените документи сочат версията, от която са направени.
  async function publishTemplate(request, tid) {
    const operator = requireAdmin(await requireSession(request));
    const t = await one('templates', tid, 'Бланката не е намерена.');
    const unknown = unknownFields(t.content);
    if (unknown.length) throw new HttpError(422, `Непознати полета: ${unknown.join(', ')}.`, { content: 'Поправете полетата в {{ }}.' });
    const versions = await store.find('templateVersions', 'templateId', tid);
    const latest = versions.sort((a, b) => Number(b.templateVersion) - Number(a.templateVersion))[0];
    if (latest && latest.content === t.content && t.templateStatus === 'Публикувана') return json({ template: publicTemplate(t) });
    const version = String(Math.max(Number(t.publishedVersion || 0), Number(latest?.templateVersion || 0)) + 1);
    const at = nowIso();
    await store.create('templateVersions', {
      id: `TV-${crypto.randomUUID()}`, templateId: tid, templateVersion: version, content: t.content, publishedAt: at, publishedBy: operator.fullName || operator.id,
    });
    const patch = { publishedVersion: version, templateStatus: 'Публикувана', updatedAt: at, updatedBy: operator.fullName || operator.id };
    await store.update('templates', tid, patch);
    return json({ template: publicTemplate({ ...t, ...patch }) });
  }

  // Преглед: попълва бланката с примерни данни или с данните на избрана заявка.
  async function previewTemplate(request) {
    const operator = requireOperator(await requireSession(request));
    const body = await readBody(request, 64 * 1024);
    const content = clean(body.content, 30000, { multiline: true });
    let client = {
      personType: 'Физическо лице', firstName: 'Мария', middleName: 'Иванова', lastName: 'Петрова', city: 'Плевен', address: 'ул. „Примерна“ 1',
      phone: '0888 000 000', contactEmail: 'primer@example.com',
    };
    let record = { id: 'BA-0000-ПРИМЕР', service: 'Удостоверение за наследници', serviceCategory: 'Наследство', institution: 'Община Плевен' };
    let offer = { offerLines: JSON.stringify([{ kind: 'line', label: 'Възнаграждение', amountCents: 4000 }, { kind: 'line', label: 'Такса на институцията', amountCents: 500 }]), totalCents: '4500' };
    if (body.requestId) {
      record = await adminRecord(String(body.requestId));
      const [[c], offers] = await Promise.all([store.find('clients', 'id', record.clientId), store.find('offers', 'requestId', record.id)]);
      client = c || {};
      offer = offers.find((o) => o.id === record.offerId);
    }
    const bodyHtml = renderContent(content, fieldValues({ client, record, offer, operator, company, at: nowIso() }));
    return json({
      html: documentPage({ origin: env.PORTAL_ORIGIN, title: 'Преглед', bodyHtml, footer: 'Преглед на бланката' }),
      unknown: unknownFields(content),
    });
  }

  // --- Готови отговори ---

  const publicReply = (r) => ({ id: r.id, replyName: r.replyName, service: r.service, content: r.content, isActive: r.isActive !== 'Не', updatedAt: r.updatedAt });

  function readReply(body, current = {}) {
    const fields = {
      replyName: body.replyName !== undefined ? clean(body.replyName, 100) : current.replyName,
      service: body.service !== undefined ? clean(body.service, 150) : current.service || '',
      content: body.content !== undefined ? clean(body.content, 2000, { multiline: true }) : current.content,
      isActive: body.isActive !== undefined ? (bool(body.isActive) ? 'Да' : 'Не') : current.isActive || 'Да',
    };
    const errors = {};
    if (!fields.replyName) errors.replyName = 'Напишете кратко име.';
    if (!fields.content) errors.content = 'Напишете текста.';
    failIfErrors(errors);
    return fields;
  }

  async function listReplies(request) {
    requireOperator(await requireSession(request));
    return json({ replies: (await store.list('replies')).map(publicReply).sort((a, b) => a.replyName.localeCompare(b.replyName, 'bg')) });
  }

  async function createReply(request) {
    const operator = requireAdmin(await requireSession(request));
    const at = nowIso();
    const r = { id: `RP-${crypto.randomUUID()}`, createdAt: at, updatedAt: at, ...readReply(await readBody(request)), updatedBy: operator.fullName || operator.id };
    await store.create('replies', r);
    return json({ reply: publicReply(r) }, 201);
  }

  async function updateReply(request, rid) {
    const operator = requireAdmin(await requireSession(request));
    const r = await one('replies', rid, 'Отговорът не е намерен.');
    const patch = { ...readReply(await readBody(request), r), updatedAt: nowIso(), updatedBy: operator.fullName || operator.id };
    await store.update('replies', rid, patch);
    return json({ reply: publicReply({ ...r, ...patch }) });
  }

  // --- Табло ---

  async function dashboard(request) {
    requireOperator(await requireSession(request));
    const [requests, asked, corrections, offers, payments, sent] = await Promise.all([
      store.list('requests'),
      store.find('documents', 'docStatus', 'Изискан'),
      store.find('documents', 'docStatus', 'Нужна корекция'),
      store.find('offers', 'offerStatus', 'Изпратена'),
      store.find('payments', 'paymentStatus', 'Чака плащане'),
      store.find('generated', 'genStatus', 'Изпратен'),
    ]);
    const t = nowMs();
    const open = requests.filter((r) => !['Получена', 'Отказана'].includes(r.requestStatus));
    const byStatus = {};
    for (const r of open) byStatus[r.requestStatus] = (byStatus[r.requestStatus] || 0) + 1;
    const docs = [...asked, ...corrections];
    const signatures = sent.filter((g) => g.signStatus === 'Чака');
    const activeOffers = offers.filter((o) => !offerIsExpired(o));

    const overdue = [];
    for (const r of open) {
      if (AT_INSTITUTION.includes(r.requestStatus) && ms(r.expectedBy) < t) overdue.push({ requestId: r.id, kind: 'Срок на институцията', label: r.institution, dueAt: r.expectedBy });
      else if (AT_INSTITUTION.includes(r.requestStatus) && ms(r.nextCheckAt) <= t) overdue.push({ requestId: r.id, kind: 'Проверка', label: r.institution, dueAt: r.nextCheckAt });
    }
    for (const d of docs) if (ms(d.dueAt) < t) overdue.push({ requestId: d.requestId, kind: 'Документ от клиента', label: d.docTitle, dueAt: d.dueAt });
    for (const p of payments) if (t - ms(p.createdAt) > 7 * DAY_MS) overdue.push({ requestId: p.requestId, kind: 'Плащане', label: formatEur(p.amountCents), dueAt: iso(ms(p.createdAt) + 7 * DAY_MS) });
    overdue.sort(byOldest('dueAt'));

    const since = t - 180 * DAY_MS;
    const services = new Map();
    for (const r of requests) {
      if (r.requestStatus !== 'Получена' || ms(r.updatedAt) < since) continue;
      const s = services.get(r.service) || { service: r.service, done: 0, days: 0 };
      s.done++;
      s.days += Math.max(0, (ms(r.updatedAt) - ms(r.createdAt)) / DAY_MS);
      services.set(r.service, s);
    }
    const rated = requests.filter((r) => r.rating).sort(byNewest('ratedAt'));
    return json({
      open: open.length,
      byStatus,
      waitingClient: { documents: docs.length, offers: activeOffers.length, payments: payments.length, signatures: signatures.length },
      atInstitution: open.filter((r) => AT_INSTITUTION.includes(r.requestStatus)).length,
      unassigned: open.filter((r) => !r.assignedTo).length,
      overdue: overdue.slice(0, 50),
      services: [...services.values()].map((s) => ({ service: s.service, done: s.done, avgDays: Math.round((s.days / s.done) * 10) / 10 })).sort((a, b) => b.done - a.done).slice(0, 15),
      ratings: {
        count: rated.length,
        average: rated.length ? Math.round((rated.reduce((sum, r) => sum + Number(r.rating), 0) / rated.length) * 10) / 10 : null,
        recent: rated.slice(0, 5).map((r) => ({ requestId: r.id, service: r.service, rating: Number(r.rating), comment: r.ratingComment, ratedAt: r.ratedAt })),
      },
    });
  }

  // --- Напомняния (всеки ден по график) ---

  async function remindOnce(id, fields) {
    const [done] = await store.find('reminders', 'id', id);
    if (done) return false;
    await store.create('reminders', { id, createdAt: nowIso(), sentAt: nowIso(), channel: 'Имейл', ...fields });
    return true;
  }

  async function daily() {
    await refreshOrg();
    const t = nowMs();
    const summary = { documents: 0, offers: 0, expired: 0, payments: 0, signatures: 0, checks: 0, errors: 0 };
    const safely = async (fn) => {
      try { await fn(); } catch (err) { summary.errors++; console.error('reminder failed', err.message); }
    };
    const requests = new Map();
    const requestOf = async (id) => {
      if (!requests.has(id)) requests.set(id, (await store.find('requests', 'id', id))[0]);
      return requests.get(id);
    };
    const clientDays = new Map();
    const intervalFor = async (clientId) => {
      if (!clientDays.has(clientId)) {
        const [c] = await store.find('clients', 'id', clientId);
        clientDays.set(clientId, readInt(c?.reminderDays, 1, 30) || 3);
      }
      return clientDays.get(clientId);
    };

    // Изискани документи: първо след няколко дни (по избора на клиента, иначе 3), после през същия интервал, до 3 пъти,
    // и ден преди крайния срок. Едно писмо на заявка.
    const docs = (await Promise.all(OPEN_DOC.map((s) => store.find('documents', 'docStatus', s)))).flat();
    const due = new Map();
    for (const d of docs) {
      await safely(async () => {
        const count = Number(d.reminderCount || 0);
        const days = await intervalFor(d.clientId);
        const last = ms(d.remindedAt || d.updatedAt || d.createdAt);
        const nearDue = d.dueAt && ms(d.dueAt) - t <= DAY_MS && (!d.remindedAt || ms(d.remindedAt) < ms(d.dueAt) - DAY_MS);
        if (!nearDue && (count >= MAX_REMINDERS_PER_DOC || t - last < days * DAY_MS)) return;
        if (!due.has(d.requestId)) due.set(d.requestId, []);
        due.get(d.requestId).push(d);
      });
    }
    for (const [requestId, list] of due) {
      await safely(async () => {
        const record = await requestOf(requestId);
        if (!record || ['Получена', 'Отказана'].includes(record.requestStatus)) return;
        const at = nowIso();
        await notifyClient(record.clientId, `Заявка ${requestId}: чакаме документи`, {
          title: 'Напомняне: нужни са документи',
          paragraphs: ['Още не сме получили някои от документите по заявката Ви. Качете ги в портала, за да продължим.'],
          status: record.requestStatus,
          details: list.map((d) => [d.docTitle, d.dueAt ? `до ${formatDate(d.dueAt)}` : d.docStatus]),
          action: { label: 'Качете документите', url: requestUrl(requestId) },
          note: 'Ако документът не е при Вас, напишете ни в портала.',
        });
        for (const d of list) {
          const n = Number(d.reminderCount || 0) + 1;
          await store.update('documents', d.id, { remindedAt: at, reminderCount: String(n) });
          await store.create('reminders', { id: `REM-doc-${d.id}-${n}`, createdAt: at, reminderKind: 'Изискан документ', targetId: d.id, clientId: d.clientId, dueAt: d.dueAt || '', sentAt: at, channel: 'Имейл' });
          summary.documents++;
        }
      });
    }

    // Оферти: изтеклите се затварят, а 2 дни преди края клиентът получава напомняне.
    for (const o of await store.find('offers', 'offerStatus', 'Изпратена')) {
      await safely(async () => {
        const left = ms(o.validUntil) - t;
        if (left < 0) {
          await store.update('offers', o.id, { offerStatus: 'Изтекла', updatedAt: nowIso() });
          await addEvent({ requestId: o.requestId, actorType: 'Система', actorName: 'Портал', visibility: 'Клиент', action: 'Срокът на офертата изтече' });
          summary.expired++;
          return;
        }
        if (left > 2 * DAY_MS) return;
        if (!(await remindOnce(`REM-offer-${o.id}`, { reminderKind: 'Оферта', targetId: o.id, clientId: o.clientId, dueAt: o.validUntil }))) return;
        const record = await requestOf(o.requestId);
        await notifyClient(o.clientId, `Заявка ${o.requestId}: офертата изтича скоро`, {
          title: 'Офертата изтича скоро',
          paragraphs: ['Офертата по заявката Ви още чака отговор. След срока ще трябва да поискате нова.'],
          status: record?.requestStatus,
          details: [['Номер', o.requestId], ['Валидна до', formatDate(o.validUntil)]],
          action: { label: 'Вижте офертата', url: requestUrl(o.requestId) },
        });
        summary.offers++;
      });
    }

    // Плащания по банков път: напомняне на 3-тия и на 7-ия ден.
    for (const p of await store.find('payments', 'paymentStatus', 'Чака плащане')) {
      await safely(async () => {
        const age = t - ms(p.createdAt);
        const stage = age >= 7 * DAY_MS ? 2 : age >= 3 * DAY_MS ? 1 : 0;
        if (!stage || !(await remindOnce(`REM-pay-${p.id}-${stage}`, { reminderKind: 'Плащане', targetId: p.id, clientId: p.clientId }))) return;
        const record = await requestOf(p.requestId);
        await notifyClient(p.clientId, `Заявка ${p.requestId}: чакаме плащането`, {
          title: 'Напомняне за плащане',
          paragraphs: ['Още не сме получили плащането по заявката. Ако вече сте платили, не правете нищо: преводът може да се забави до 2 работни дни.'],
          status: record?.requestStatus,
          details: [['Номер', p.requestId], ['Сума', formatEur(p.amountCents)], ...(bank ? [['IBAN', bank.iban], ['Основание', p.requestId]] : [])],
          action: { label: 'Вижте заявката', url: requestUrl(p.requestId) },
        });
        summary.payments++;
      });
    }

    // Документи, които чакат потвърждение в портала повече от 3 дни.
    for (const g of await store.find('generated', 'genStatus', 'Изпратен')) {
      await safely(async () => {
        if (g.signStatus !== 'Чака' || g.signMethod !== 'Потвърждение в портала' || t - ms(g.updatedAt || g.createdAt) < 3 * DAY_MS) return;
        if (!(await remindOnce(`REM-sign-${g.id}`, { reminderKind: 'Подпис', targetId: g.id, clientId: g.clientId }))) return;
        const record = await requestOf(g.requestId);
        await notifyClient(g.clientId, `Заявка ${g.requestId}: документ чака потвърждение`, {
          title: 'Документ чака потвърждение',
          paragraphs: [`Документът „${g.docTitle}“ още чака Вашето потвърждение в портала.`],
          status: record?.requestStatus,
          details: [['Номер', g.requestId], ['Документ', g.docTitle]],
          action: { label: 'Отворете документа', url: requestUrl(g.requestId) },
        });
        summary.signatures++;
      });
    }

    // Заявки в институция: на датата за проверка отговорният служител получава напомняне.
    for (const status of AT_INSTITUTION) {
      for (const r of await store.find('requests', 'requestStatus', status)) {
        await safely(async () => {
          if (!r.nextCheckAt || ms(r.nextCheckAt) > t) return;
          if (!(await remindOnce(`REM-check-${r.id}-${r.nextCheckAt.slice(0, 10)}`, { reminderKind: 'Проверка в институция', targetId: r.id, clientId: r.clientId, dueAt: r.nextCheckAt, channel: 'В портала' }))) return;
          const late = r.expectedBy && ms(r.expectedBy) < t;
          await addEvent({ requestId: r.id, actorType: 'Система', actorName: 'Портал', visibility: 'Вътрешно', action: late ? `Срокът в ${r.institution} е изтекъл: проверете` : `Време е за проверка в ${r.institution || 'институцията'}` });
          await notifyOperator(r, `Заявка ${r.id}: проверка в ${r.institution || 'институцията'}`, [late ? 'Законовият срок е изтекъл.' : 'Днес е датата за проверка.']);
          summary.checks++;
        });
      }
    }
    return summary;
  }

  // --- Маршрути ---

  const R = '([\\w-]{1,40})';
  const ID = '([\\w-]{1,60})';
  const routes = [
    ['GET', `^/api/requests/${R}/extras$`, clientExtras],
    ['POST', `^/api/requests/${R}/offers/${ID}/accept$`, acceptOffer],
    ['POST', `^/api/requests/${R}/offers/${ID}/decline$`, declineOffer],
    ['POST', `^/api/requests/${R}/rating$`, rate],
    ['GET', `^/api/requests/${R}/generated/${ID}$`, clientDocument],
    ['POST', `^/api/requests/${R}/generated/${ID}/confirm$`, confirmGenerated],
    ['GET', `^/api/admin/requests/${R}/extras$`, adminExtras],
    ['POST', `^/api/admin/requests/${R}/offers$`, createOffer],
    ['POST', `^/api/admin/offers/${ID}/cancel$`, cancelOffer],
    ['POST', `^/api/admin/payments/${ID}/confirm$`, confirmPayment],
    ['POST', `^/api/admin/requests/${R}/shipments$`, createShipment],
    ['PATCH', `^/api/admin/shipments/${ID}$`, updateShipment],
    ['POST', `^/api/admin/requests/${R}/submission$`, recordSubmission],
    ['POST', `^/api/admin/requests/${R}/check$`, recordCheck],
    ['POST', `^/api/admin/requests/${R}/generated$`, generate],
    ['GET', `^/api/admin/generated/${ID}$`, adminDocument],
    ['POST', `^/api/admin/generated/${ID}/send$`, sendGenerated],
    ['POST', `^/api/admin/generated/${ID}/signed$`, markSigned],
    ['POST', `^/api/admin/generated/${ID}/cancel$`, cancelGenerated],
    ['GET', '^/api/admin/templates$', listTemplates],
    ['POST', '^/api/admin/templates$', createTemplate],
    ['POST', '^/api/admin/templates/defaults$', addDefaultTemplates],
    ['POST', '^/api/admin/templates/preview$', previewTemplate],
    ['PATCH', `^/api/admin/templates/${ID}$`, updateTemplate],
    ['POST', `^/api/admin/templates/${ID}/publish$`, publishTemplate],
    ['GET', '^/api/admin/replies$', listReplies],
    ['POST', '^/api/admin/replies$', createReply],
    ['PATCH', `^/api/admin/replies/${ID}$`, updateReply],
    ['GET', '^/api/admin/dashboard$', dashboard],
  ].map(([method, pattern, fn]) => [method, new RegExp(pattern), fn]);

  function route(request, path) {
    for (const [method, pattern, fn] of routes) {
      if (request.method !== method) continue;
      const m = path.match(pattern);
      if (m) return refreshOrg().then(() => fn(request, ...m.slice(1)));
    }
    return null;
  }

  return { route, daily };
}
