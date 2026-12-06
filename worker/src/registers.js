// Справки в Търговския регистър и регистъра на ЮЛНЦ (Агенция по вписванията) и в регистър БУЛСТАТ.
// Към регистрите излиза само ЕИК/код по БУЛСТАТ (9 или 13 цифри). ЕГН никога не се изпраща:
// валидацията на ЕИК отхвърля 10-цифрени номера, а търсене на физически лица няма.
import { isValidEik } from './validate.js';

export const CR_ORIGIN = 'https://portal.registryagency.bg';
export const BULSTAT_ORIGIN = 'https://reports.bulstat.bg/bulstat-ireports';
const USER_AGENT = 'BULADMIN-Portal/1.0 (+https://portal.buladmin.eu)';
const TIMEOUT_MS = 10_000;
const CACHE_TTL = 12 * 3600;
const CACHE_PREFIX = 'https://registers.cache.internal/eik/';

export const crReportUrl = (eik) => `${CR_ORIGIN}/CR/Reports/ActiveConditionTabResult?uic=${eik}`;
const bulstatReport = (name, params) => {
  const query = new URLSearchParams({ __report: `${BULSTAT_ORIGIN}/${name}.rptdesign`, __format: 'html', __locale: 'bg', ...params });
  return `${BULSTAT_ORIGIN}/preview?${query}`;
};
export const bulstatReportUrl = (eik) => bulstatReport('v_rpt1', { uic: eik });

class RegisterError extends Error {}

// --- Общи помощни функции ---

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, code) => {
    if (code[0] !== '#') return ENTITIES[code.toLowerCase()] ?? whole;
    const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return n === 0xa0 ? ' ' : String.fromCodePoint(n);
  });
}

// HTML към редове чист текст: <br> и затварящите блокови тагове стават нови редове.
export function htmlToLines(html) {
  const text = String(html || '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|td|th|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeEntities(text).split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

const upper = (s) => String(s || '').toLocaleUpperCase('bg');
// Само наименованието: без кавички, правна форма и излишни интервали, за сравнение.
const LEGAL_FORMS = ['ЕООД', 'ООД', 'ЕАД', 'АД', 'ЕТ', 'КД', 'КДА', 'СД', 'СДРУЖЕНИЕ', 'ФОНДАЦИЯ', 'ЧИТАЛИЩЕ', 'КООПЕРАЦИЯ', 'КЛОН', 'ЮЛНЦ'];
export function normalizeName(name) {
  const words = upper(name).replace(/[„“”"'«»`]/g, ' ').replace(/[.,]/g, ' ').split(/\s+/).filter(Boolean);
  return words.filter((w) => !LEGAL_FORMS.includes(w)).join(' ');
}

async function fetchText(fetchImpl, url, accept) {
  let res;
  try {
    res = await fetchImpl(url, {
      headers: { 'user-agent': USER_AGENT, accept, 'accept-language': 'bg' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new RegisterError(err.name === 'TimeoutError' ? 'регистърът не отговори навреме' : 'няма връзка с регистъра');
  }
  if (!res.ok) throw new RegisterError(`регистърът върна грешка ${res.status}`);
  return res.text();
}

// --- Търговски регистър и регистър на ЮЛНЦ ---

// Кодове на полетата в „Общ статус“ на партидата (номенклатура CR_F_*).
const PEOPLE_FIELDS = [
  ['CR_F_7_L', 'Управител'],
  ['CR_F_10_L', 'Представител'],
  ['CR_F_10a_L', 'Представляващ'],
  ['CR_F_7a_L', 'Лице, на което е възложено управлението'],
  ['CR_F_9_L', 'Председател'],
  ['CR_F_18_L', 'Физическо лице - търговец'],
];
const OWNER_FIELDS = ['CR_F_23_L', 'CR_F_23a_L'];
const CLOSED_DEED = [3, 4];
const PERSON_NAME = /^[\p{L}][\p{L}\p{M}' .-]+$/u;

const isErased = (html) => /erasure-text|ui-icon-erased/.test(html);

// Едно поле може да съдържа няколко вписвания (например членовете на съвет). Връща текста на всяко живо вписване.
function fieldRecords(html) {
  return String(html || '')
    .split(/(?=<div class=['"]record-container)/)
    .filter((part) => part.trim() && !isErased(part))
    .map((part) => ({ html: part, lines: htmlToLines(part) }))
    .filter((record) => record.lines.length);
}

// Адресът в поле 5 е на редове: държава, област и община, населено място и п.к., после улица, телефон, имейл.
export function parseCrAddress(record) {
  if (!record) return null;
  const address = { country: '', region: '', municipality: '', city: '', postalCode: '', street: '', phone: '', email: '', website: '' };
  const street = [];
  for (const line of record.lines) {
    let m;
    if ((m = line.match(/^Държава:\s*(.+)$/))) address.country = m[1];
    else if ((m = line.match(/^Област:\s*([^,]+)(?:,\s*Община:\s*(.+))?$/))) {
      address.region = m[1].trim();
      address.municipality = (m[2] || '').trim();
    } else if ((m = line.match(/^Населено място:\s*(?:(?:гр|с|к\.к|в\.з)\.\s*)?([^,]+?)(?:,\s*п\.к\.\s*(\d{4}))?$/))) {
      address.city = m[1].trim();
      address.postalCode = m[2] || '';
    } else if (/^Адрес на електронна поща:|^Интернет страница:/.test(line)) {
      // имейлът и сайтът се вземат от линковете по-долу
    } else {
      const phone = line.match(/Телефон:\s*([+\d][\d ()/-]{4,})/);
      if (phone) address.phone = phone[1].trim();
      const rest = line.replace(/\s*(Телефон|Факс):.*$/, '').replace(/^бул\.\/ул\.\s*/, '').trim();
      if (rest) street.push(rest);
    }
  }
  address.street = street.join(', ');
  address.email = decodeEntities(record.html.match(/mailto:([^"'?\s>]+)/)?.[1] || '');
  address.website = record.html.match(/href=["']https?:\/\/([^"'\s>]+)["']/)?.[1] || '';
  return address;
}

// Името на лицето е преди първата запетая: „Иван Иванов Иванов, Държава: БЪЛГАРИЯ“.
function personName(record) {
  const name = record.lines[0].split(',')[0].trim();
  return PERSON_NAME.test(name) ? name : '';
}

export function parseDeed(deed) {
  if (!deed || typeof deed !== 'object' || !deed.uic) return null;
  const sections = Array.isArray(deed.sections) ? deed.sections : [];
  const general = sections.find((s) => s.nameCode === 'CR_GL_GENERAL_STATUS_L');
  const fields = new Map();
  for (const field of general?.subDeeds?.[0]?.groups?.flatMap((g) => g.fields || []) || []) {
    const records = fieldRecords(field.htmlData);
    if (records.length) fields.set(field.nameCode, [...(fields.get(field.nameCode) || []), ...records]);
  }
  const text = (code) => (fields.get(code) || []).map((r) => r.lines.join(' ')).join('; ');

  const people = [];
  for (const [code, role] of PEOPLE_FIELDS) {
    for (const record of fields.get(code) || []) {
      const name = personName(record);
      if (name && !people.some((p) => upper(p.name) === upper(name))) people.push({ name, role });
    }
  }
  // Ликвидация и несъстоятелност се вписват в отделни раздели на партидата.
  const proceedings = sections
    .filter((s) => /LIQUIDATION|INSOLVENCY/.test(s.nameCode || ''))
    .filter((s) => s.subDeeds?.some((d) => d.groups?.some((g) => g.fields?.some((f) => !isErased(f.htmlData)))))
    .map((s) => (/LIQUIDATION/.test(s.nameCode) ? 'ликвидация' : 'несъстоятелност'));
  const closed = CLOSED_DEED.includes(Number(deed.deedStatus));
  const fullName = String(deed.fullName || deed.companyName || '').trim();
  const legalFormShort = (fullName.match(/["“”]\s*([^"“”]+)$/)?.[1] || '').trim();

  return {
    eik: String(deed.uic),
    name: fullName,
    companyName: String(deed.companyName || '').trim(),
    legalForm: text('CR_F_3_L'),
    legalFormShort,
    active: !closed && !proceedings.length,
    status: closed ? 'Партидата е закрита' : proceedings.length ? `В ${[...new Set(proceedings)].join(' и ')}` : 'Вписан, без производство по ликвидация или несъстоятелност',
    address: parseCrAddress(fields.get('CR_F_5_L')?.at(-1)),
    subject: text('CR_F_6_L') || text('CR_F_6b_L'),
    representation: text('CR_F_11_L'),
    representatives: people,
    owners: OWNER_FIELDS.flatMap((code) => (fields.get(code) || []).map(personName)).filter(Boolean),
    capital: text('CR_F_31_L'),
    url: crReportUrl(deed.uic),
  };
}

export async function fetchTradeRegister(eik, fetchImpl) {
  const body = await fetchText(fetchImpl, `${CR_ORIGIN}/CR/api/Deeds/${eik}`, 'application/json');
  if (!body.trim()) return null; // празен отговор: няма партида с този ЕИК
  let deed;
  try {
    deed = JSON.parse(body);
  } catch {
    throw new RegisterError('регистърът върна неочакван отговор');
  }
  return parseDeed(deed);
}

// --- Регистър БУЛСТАТ ---

const BULSTAT_LABELS = [
  'Код по БУЛСТАТ', 'Нефизическо лице', 'Физическо лице', 'Дело', 'Адрес', 'Комуникации',
  'Икономическа дейност (КИД 2008)', 'Икономическа дейност (КИД 2025)', 'Основна дейност по НКИД 2003',
  'Източници на финансиране', 'Форма на собственост', 'Форма на счетоводно записване', 'Състояние',
  'Управление', 'Участие в собствеността', 'Принадлежност', 'Действителни собственици', 'Подавани документи', 'Указания',
];
const LINKS = ['История', 'Документи', 'Няма намерен резултат!'];

// Отчетът е таблица „етикет | стойност | История | Документи“. При някои раздели стойността е след връзките.
function bulstatSections(lines) {
  const sections = {};
  let current = null;
  for (const line of lines) {
    if (BULSTAT_LABELS.includes(line)) {
      current = line;
      sections[current] ??= [];
    } else if (/^Генерирана на/.test(line)) {
      current = null;
    } else if (current && !LINKS.includes(line) && !/^[-*\s]+$/.test(line)) {
      sections[current].push(line);
    }
  }
  return sections;
}

export function parseBulstatAddress(line) {
  if (!line) return null;
  const value = line.replace(/^[^:]*адрес[^:]*:\s*/i, '');
  const postalCode = value.match(/пощенски код\s*(\d{4})/)?.[1] || '';
  const cityMatch = value.match(/(?:^|,\s*)(?:гр|с)\.\s*([^,]+)/);
  const city = cityMatch?.[1].trim() || '';
  const street = cityMatch ? value.slice(cityMatch.index + cityMatch[0].length).replace(/^,\s*/, '').trim() : '';
  return { country: value.split(',')[0].trim(), region: '', municipality: '', city, postalCode, street, phone: '', email: '', website: '' };
}

export function parseBulstat(html, eik) {
  const page = String(html || '');
  if (!page.includes('Код по БУЛСТАТ')) {
    // Несъществуващ код: отчетът връща страница с ReportServiceException вместо данни.
    if (/ReportServiceException/.test(page)) return null;
    throw new RegisterError('регистърът върна неочакван отговор');
  }
  const s = bulstatSections(htmlToLines(page));
  const kind = s['Нефизическо лице'] ? 'Нефизическо лице' : s['Физическо лице'] ? 'Физическо лице' : '';
  const identity = (s[kind] || [])[0] || '';
  // Името може да е последвано от изписване на латиница: „СТОЛИЧНА ОБЩИНА, STOLICHNA OBCHTINA“.
  const name = identity.split(/,\s*(?:държава|правна форма):/)[0].replace(/,\s*[A-Za-z0-9 .,&"'-]+$/, '').trim();
  const legalForm = identity.match(/правна форма:\s*([^,]+)/)?.[1].trim() || '';
  const comms = (s['Комуникации'] || []).join('\n');
  const address = parseBulstatAddress((s['Адрес'] || [])[0]);
  if (address) {
    address.email = comms.match(/електронна поща:\s*(\S+)/)?.[1] || '';
    address.website = comms.match(/интернет страница:\s*(\S+)/)?.[1] || '';
    address.phone = comms.match(/телефон:\s*([^\n]+)/)?.[1].trim() || '';
  }
  const state = (s['Състояние'] || [])[0] || '';
  const representatives = (s['Управление'] || [])
    .map((line) => line.match(/^(.+?)\s+-\s+(.+)$/))
    .filter((m) => m && PERSON_NAME.test(m[1]))
    .map((m) => ({ name: m[1].trim(), role: m[2].trim() }));
  return {
    eik: (s['Код по БУЛСТАТ'] || [])[0] || eik,
    kind,
    name,
    legalForm,
    state,
    // Субекти, пререгистрирани в Търговския регистър, често нямат попълнено състояние в БУЛСТАТ.
    active: state ? /развиващ дейност/i.test(state) : null,
    address,
    activity: (s['Икономическа дейност (КИД 2025)'] || s['Икономическа дейност (КИД 2008)'] || []).join('; '),
    representatives,
    url: bulstatReportUrl(eik),
  };
}

export async function fetchBulstat(eik, fetchImpl) {
  return parseBulstat(await fetchText(fetchImpl, bulstatReportUrl(eik), 'text/html'), eik);
}

// --- Обща справка ---

async function settle(promise) {
  try {
    const data = await promise;
    return data ? { found: true, data } : { found: false };
  } catch (err) {
    if (!(err instanceof RegisterError)) console.error('register lookup failed', err.message);
    return { error: err instanceof RegisterError ? err.message : 'неочаквана грешка при справката' };
  }
}

// Обобщение: данните от Търговския регистър имат предимство, БУЛСТАТ попълва липсващото.
function summarize(eik, tr, bs) {
  const a = tr.data;
  const b = bs.data;
  if (!a && !b) return null;
  return {
    eik,
    name: a?.name || b?.name || '',
    legalForm: a?.legalForm || b?.legalForm || '',
    legalFormShort: a?.legalFormShort || '',
    active: a ? a.active : b.active,
    status: a ? a.status : b.state || 'Няма данни за състоянието',
    source: a ? 'Търговски регистър' : 'Регистър БУЛСТАТ',
    address: a?.address || b?.address || null,
    representatives: a?.representatives.length ? a.representatives : b?.representatives || [],
  };
}

export async function lookupEik(eik, { fetchImpl = fetch, fresh = false, now = () => new Date() } = {}) {
  if (!isValidEik(eik)) throw new TypeError('invalid EIK');
  const cache = globalThis.caches?.default;
  const key = `${CACHE_PREFIX}${eik}`;
  if (cache && !fresh) {
    const hit = await cache.match(key).catch(() => null);
    if (hit) return hit.json();
  }
  // 13-цифрен ЕИК е на клон или поделение: такъв има само в БУЛСТАТ.
  const [tradeRegister, bulstat] = await Promise.all([
    eik.length === 9 ? settle(fetchTradeRegister(eik, fetchImpl)) : { found: false },
    settle(fetchBulstat(eik, fetchImpl)),
  ]);
  const result = {
    eik,
    checkedAt: now().toISOString().replace(/\.\d+Z$/, 'Z'),
    summary: summarize(eik, tradeRegister, bulstat),
    tradeRegister,
    bulstat,
    complete: !tradeRegister.error && !bulstat.error,
  };
  // Кешира се само пълна справка, за да не остане временна грешка за 12 часа.
  if (cache && result.complete) {
    const response = new Response(JSON.stringify(result), {
      headers: { 'content-type': 'application/json', 'cache-control': `max-age=${CACHE_TTL}` },
    });
    await cache.put(key, response).catch(() => {});
  }
  return result;
}

// --- Сравнение с данните на клиента ---

const sameWords = (a, b) => normalizeName(a) === normalizeName(b);
// Всички думи от въведеното име се срещат в името от регистъра (презимето може да липсва в профила).
function nameIncluded(profileName, registerName) {
  const words = upper(profileName).split(/\s+/).filter(Boolean);
  const target = upper(registerName).split(/\s+/);
  return words.length > 0 && words.every((w) => target.includes(w));
}

export function compareWithClient(client, result) {
  const summary = result.summary;
  if (!summary) return [];
  const rows = [];
  const add = (label, profile, register, match) => rows.push({ label, profile: profile || '', register: register || '', match });

  add('Наименование', client.companyName, summary.name, sameWords(client.companyName, summary.name));
  add('Състояние', '', summary.status, summary.active !== false);
  const people = summary.representatives;
  const rep = people.find((p) => nameIncluded(client.representative, p.name));
  add(
    'Представляващ',
    [client.representative, client.representativeRole].filter(Boolean).join(', '),
    people.map((p) => `${p.name} (${p.role})`).join('; ') || 'няма вписани',
    people.length ? !!rep : null,
  );
  const address = summary.address;
  if (address) {
    const registerAddress = [address.postalCode, address.city, address.street].filter(Boolean).join(', ');
    const profileAddress = [client.postalCode, client.city, client.address].filter(Boolean).join(', ');
    const cityMatch = upper(client.city) === upper(address.city);
    const postalMatch = !client.postalCode || !address.postalCode || client.postalCode === address.postalCode;
    add('Седалище', profileAddress, registerAddress, cityMatch && postalMatch);
  }
  return rows;
}
