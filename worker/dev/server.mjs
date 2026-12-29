// Локален преглед БЕЗ Microsoft и Google: данните са в паметта, а входът е симулиран.
// Симулираният вход съществува само в този файл и не се качва в Cloudflare.
//   npm run dev  ->  http://localhost:8788
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp, SESSION_COOKIE } from '../src/app.js';
import { signToken } from '../src/crypto.js';
import { MemoryStore } from '../src/store.js';

const PORT = 8788;
const ORIGIN = `http://localhost:${PORT}`;
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
// DEV_MAIL=1 включва имейлите: те не се изпращат, а се виждат на /dev/mail.
const env = {
  PORTAL_ORIGIN: ORIGIN,
  SESSION_SECRET: 'dev-only',
  MAIL_ENABLED: process.env.DEV_MAIL ? 'true' : 'false',
  // Общият вход, когато е пуснат локално (хранилище buladmineood/id).
  BULADMIN_ID_ORIGIN: process.env.BULADMIN_ID_ORIGIN,
  BULADMIN_ID_SECRET: process.env.BULADMIN_ID_SECRET,
  MAIL_ACCOUNTS: 'accounts@portal.buladmin.eu',
  MAIL_NOREPLY: 'no-reply@portal.buladmin.eu',
  MAIL_DPO: 'dpo@buladmin.eu',
  // Примерни данни за превод и за бланките; истинските се задават в wrangler.toml.
  BANK_IBAN: 'BG80BNBG96611020345678',
  BULADMIN_NAME: 'БУЛАДМИН ЕООД',
  // Административният регистър: истинският (публичен), а списъкът му се пази в паметта вместо в KV.
  IISDA: (() => {
    const m = new Map();
    return { get: async (k, type) => (m.has(k) ? (type === 'json' ? JSON.parse(m.get(k)) : m.get(k)) : null), put: async (k, v) => { m.set(k, v); } };
  })(),
};

const at = (daysAgo) => new Date(Date.now() - daysAgo * 864e5).toISOString().replace(/\.\d+Z$/, 'Z');
const seedClient = {
  id: 'C-demo-1', createdAt: at(9), updatedAt: at(9), identity: 'buladmin:client', provider: 'buladmin',
  loginEmail: 'maria@example.com', personType: 'Физическо лице', firstName: 'Мария', middleName: '', lastName: 'Петрова', egn: '7501020018',
  companyName: '', eik: '', vatNumber: '', representative: '', phone: '+359 888 123 456', contactEmail: 'maria@example.com',
  region: 'София (столица)', municipality: 'Столична', city: 'София', postalCode: '1000', address: 'ул. Примерна 1', consentAt: at(9), consentVersion: '2026-11-07',
};
const seedCompany = {
  ...seedClient, id: 'C-demo-2', identity: 'google:company', loginEmail: 'office@example.com', personType: 'Юридическо лице',
  firstName: '', lastName: '', egn: '', companyName: 'Пример ЕООД', eik: '123456786', vatNumber: 'BG123456786',
  representative: 'Иван Иванов', contactEmail: 'office@example.com', region: 'Варна', municipality: 'Варна', city: 'Варна', postalCode: '9000', address: 'бул. Примерен 2',
};
const DEMO_DEPARTMENTS = { 'Имоти': 'D-DEMO1', 'Наследства': 'D-DEMO1', 'Регистрации и разрешения': 'D-DEMO2', 'Обслужване на фирми': 'D-DEMO2' };
const req = (id, client, serviceCategory, service, details, requestStatus, assignedTo, days) => ({
  id, createdAt: at(days), updatedAt: at(days), clientId: client.id, clientName: client.companyName || `${client.firstName} ${client.lastName}`,
  personType: client.personType, serviceCategory, service, details, requestStatus, assignedTo, department: DEMO_DEPARTMENTS[serviceCategory] || '',
});
const store = new MemoryStore({
  operators: [
    { id: 'operator@buladmin.eu', fullName: 'Демо Оператор', isActive: 'Да', role: 'Администратор', sessionVersion: '0', department: 'D-DEMO1', jobTitle: 'Управител' },
    { id: 'kolega@buladmin.eu', fullName: 'Демо Колега', isActive: 'Да', role: 'Оператор', sessionVersion: '0', department: 'D-DEMO2', jobTitle: 'Експерт' },
  ],
  departments: [
    { id: 'D-DEMO1', createdAt: at(30), name: 'Имоти и наследства', categories: '["Имоти","Наследства"]', isActive: 'Да' },
    { id: 'D-DEMO2', createdAt: at(30), name: 'Фирми и регистрации', categories: '["Регистрации и разрешения","Обслужване на фирми"]', isActive: 'Да' },
  ],
  clients: [seedClient, seedCompany],
  requests: [
    req('BA-2611-7K2F9M', seedClient, 'Имоти', 'Кадастрални данни', 'Нужна ми е актуална скица на апартамент в София.', 'Подадена', 'operator@buladmin.eu', 6),
    req('BA-2611-3QH8TX', seedClient, 'Превозни средства', 'Промяна на данни', 'Смяна на адрес в талона на лек автомобил.', 'Нова', '', 1),
    req('BA-2611-9PZ4NR', seedCompany, 'Регистрации и разрешения', 'Разрешения', 'Разрешително за търговски обект във Варна.', 'Уточняване', 'kolega@buladmin.eu', 3),
  ],
  events: [
    { id: 'E1', requestId: 'BA-2611-7K2F9M', occurredAt: at(6), actorType: 'Клиент', actorName: 'Мария Петрова', action: 'Заявката е създадена', fromStatus: '', toStatus: 'Нова', message: '', visibility: 'Клиент' },
    { id: 'E2', requestId: 'BA-2611-7K2F9M', occurredAt: at(4), actorType: 'Оператор', actorName: 'Демо Оператор', action: 'Промяна на статуса', fromStatus: 'Нова', toStatus: 'Подадена', message: '', visibility: 'Клиент' },
    { id: 'E3', requestId: 'BA-2611-7K2F9M', occurredAt: at(3), actorType: 'Оператор', actorName: 'Демо Оператор', action: 'Съобщение', fromStatus: '', toStatus: '', message: 'Заявлението е подадено в АГКК. Очакваме отговор до 5 работни дни.', visibility: 'Клиент' },
    { id: 'E4', requestId: 'BA-2611-7K2F9M', occurredAt: at(2), actorType: 'Оператор', actorName: 'Демо Оператор', action: 'Вътрешна бележка', fromStatus: '', toStatus: '', message: 'Да се провери в четвъртък.', visibility: 'Вътрешно' },
    { id: 'E5', requestId: 'BA-2611-3QH8TX', occurredAt: at(1), actorType: 'Клиент', actorName: 'Мария Петрова', action: 'Заявката е създадена', fromStatus: '', toStatus: 'Нова', message: '', visibility: 'Клиент' },
    { id: 'E6', requestId: 'BA-2611-9PZ4NR', occurredAt: at(3), actorType: 'Клиент', actorName: 'Пример ЕООД', action: 'Заявката е създадена', fromStatus: '', toStatus: 'Нова', message: '', visibility: 'Клиент' },
  ],
});
const app = createApp({ env, store, fetchShell: () => readFile(join(ROOT, 'index.html'), 'utf8') });
// DEV_IISDA=1 тегли списъка с услугите на регистъра при старт (около минута), за да работи търсенето по име.
if (process.env.DEV_IISDA) app.iisdaDaily().then((s) => console.log('iisda', JSON.stringify(s)));

const devUsers = {
  client: { sub: 'buladmin:client', provider: 'buladmin', email: 'maria@example.com', name: 'Мария Петрова' },
  fresh: { sub: `buladmin:new-${Date.now()}`, provider: 'buladmin', email: 'nov@example.com', name: 'Нов Потребител' },
  operator: { sub: 'operator:operator@buladmin.eu', provider: 'operator', principalId: 'operator@buladmin.eu', ver: '0', email: 'operator@buladmin.eu', name: 'Демо Оператор' },
};
const destinations = { client: '/account.html', fresh: '/register.html', operator: '/admin.html' };
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.webp': 'image/webp',
  '.png': 'image/png', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.json': 'application/json', '.txt': 'text/plain',
};

createServer(async (req_, res) => {
  const url = new URL(req_.url, ORIGIN);
  if (url.pathname === '/api/auth/buladmin/start' && !env.BULADMIN_ID_ORIGIN) {
    // Без локално пуснат id входът води към регистрация като нов клиент.
    url.pathname = '/dev/login';
    url.searchParams.set('as', 'fresh');
  }
  if (url.pathname === '/dev/mail') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify(store.sentMail, null, 2));
  }
  if (url.pathname === '/dev/login') {
    const as = url.searchParams.get('as');
    // Всеки вход като "fresh" е различен човек, за да се вижда регистрацията всеки път.
    const user = as === 'fresh' ? { ...devUsers.fresh, sub: `buladmin:new-${crypto.randomUUID()}` } : devUsers[as];
    const token = await signToken(user, env.SESSION_SECRET, 3600);
    // next=/admin.html#/r/... отваря направо определен екран (удобно за снимки на екрана).
    const next = url.searchParams.get('next');
    const location = next && /^\/[^/\\]/.test(next) ? encodeURI(next) : destinations[as];
    res.writeHead(302, { location, 'set-cookie': `${SESSION_COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Lax` });
    return res.end();
  }
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/uslugi/') || url.pathname === '/sitemap.xml') {
    const chunks = [];
    for await (const chunk of req_) chunks.push(chunk);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const response = await app(new Request(url, { method: req_.method, headers: req_.headers, body }));
    res.writeHead(response.status, Object.fromEntries(response.headers));
    return res.end(await response.text());
  }
  const rel = normalize(url.pathname === '/' ? 'index.html' : url.pathname.slice(1));
  if (rel.startsWith('..')) { res.writeHead(403); return res.end(); }
  try {
    const data = await readFile(join(ROOT, rel));
    res.writeHead(200, { 'content-type': MIME[extname(rel)] || 'application/octet-stream' });
    res.end(data);
  } catch {
    // Както GitHub Pages: непознат адрес получава 404 страницата.
    res.writeHead(404, { 'content-type': MIME['.html'] });
    res.end(await readFile(join(ROOT, '404.html')));
  }
}).listen(PORT, () => console.log(`${ORIGIN}\n  /dev/login?as=client | fresh | operator`));
