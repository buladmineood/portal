// Справка за длъжностното лице по защита на данните в id.buladmin.eu: какво пази порталът за един човек
// и кой какво е правил с данните му. Само чете. Достъпна е единствено през вътрешната връзка от id (виж index.js).
import schema from './schema.json' with { type: 'json' };
import { displayName, maskEgn } from './validate.js';

const LABELS = Object.fromEntries(schema.clients.columns.map((c) => [c.name, c.label]));
const HIDDEN = ['identity', 'buladminId'];
const EGN = ['egn', 'representativeEgn'];
const PARALLEL = 5; // SharePoint ограничава едновременните заявки

async function inBatches(items, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += PARALLEL) out.push(...await Promise.all(items.slice(i, i + PARALLEL).map(fn)));
  return out;
}
const same = (a, b) => String(a || '').trim().toLowerCase() === b;
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

const PRAVILA = {
  zashto: 'За профила, заявените услуги и връзката с клиента. ЕГН или ЛНЧ само за услугите, при които институциите го изискват.',
  koy: 'Операторите на БУЛАДМИН и институцията, до която се подават документите. Съхранява се в Microsoft 365.',
  srok: 'В политиката на портала няма записан срок.',
};

export async function obrabotvane(store, { profil, imeyl }) {
  const sub = `buladmin:${profil}`;
  const email = String(imeyl || '').trim().toLowerCase();
  const [clients, [operator], accounts] = await Promise.all([
    store.list('clients'), store.find('operators', 'id', email), store.find('accounts', 'email', email),
  ]);
  const accountSubs = accounts.map((a) => `local:${a.id}`);
  // Клиент, свързан с друг човек от id, не е негов, дори имейлът да съвпада.
  const taken = (c) => Boolean(c.buladminId) || String(c.identity).startsWith('buladmin:');
  const isOwn = (c) => c.identity === sub || c.buladminId === sub || (!taken(c) && (accountSubs.includes(c.identity) || same(c.loginEmail, email)));
  const own = clients.filter(isOwn);
  // Имейлът за контакт не е доказан: такъв клиент само се споменава, а данните му не излизат тук.
  const byContact = clients.filter((c) => !isOwn(c) && same(c.contactEmail, email));

  const danni = [];
  const zapisi = [];
  const addEvents = (events, kade) => {
    for (const e of events) {
      zapisi.push({
        koga: e.occurredAt, kade, koy: e.actorName || e.actorType, ekip: e.actorType === 'Оператор',
        kakvo: e.toStatus && e.fromStatus ? `${e.action}: от „${e.fromStatus}“ на „${e.toStatus}“` : e.action,
      });
    }
  };

  for (const client of own) {
    const [requests, documents, files, changes, privacy, events] = await Promise.all([
      ...['requests', 'documents', 'files', 'changes', 'privacy'].map((t) => store.find(t, 'clientId', client.id)),
      store.find('events', 'requestId', client.id),
    ]);
    danni.push({
      ime: `Клиент ${displayName(client) || client.id}`,
      redove: Object.entries(client).filter(([k, v]) => LABELS[k] && !HIDDEN.includes(k) && v !== '')
        .map(([k, v]) => [LABELS[k], EGN.includes(k) ? maskEgn(v) : String(v)]),
    });
    const kept = files.filter((f) => f.fileStatus !== 'Изтрит');
    danni.push({
      ime: 'Заявки и документи',
      redove: [
        ...requests.map((r) => [`Заявка ${r.id}`, [r.service, r.requestStatus, r.formData && 'с данни от декларация'].filter(Boolean).join(', ')]),
        ['Изискани документи', String(documents.length)],
        ['Качени файлове', String(kept.length)],
        ['Искания за лични данни в портала', String(privacy.length)],
      ],
    });
    addEvents(events, 'Профил на клиента');
    for (const c of changes) if (c.decidedAt) zapisi.push({ koga: c.decidedAt, kade: 'Профил на клиента', koy: c.decidedBy, ekip: true, kakvo: `${c.changeStatus} промяна: ${c.changedFields}` });
    const related = [...requests.map((r) => [r.id, `Заявка ${r.id}`]), ...privacy.map((p) => [p.id, `Искане ${p.id}`])];
    (await inBatches(related, ([id]) => store.find('events', 'requestId', id))).forEach((list, i) => addEvents(list, related[i][1]));
  }
  if (operator) danni.push({ ime: 'Служител в портала', redove: [['Име', operator.fullName], ['Роля', operator.role], ['Активен', operator.isActive]].filter(([, v]) => v) });

  return {
    nameren: danni.length > 0,
    danni,
    zapisi,
    pravila: PRAVILA,
    belezhki: [
      byContact.length && `Същият имейл е посочен за контакт при още ${count(byContact.length, 'клиент', 'клиенти')} (${byContact.map((c) => c.id).join(', ')}). Имейлът там не е доказан, затова данните не са показани.`,
      'Отварянето на клиент и заявка и изтеглянето на файл от служител се записват от 26 декември 2026 г. Общият списък с клиенти не оставя запис за всеки човек.',
      'Ако друг клиент е вписал човека в своя декларация, това не се търси по имейл.',
    ].filter(Boolean),
  };
}
