// Връзка с Административния регистър (ИИСДА, iisda.government.bg): търсене на услуга, данните за нея при избрана
// администрация (такси, срок, образци, описание) и нощна проверка за промени по свързаните с каталога услуги.
// Регистърът е публичен (SOAP 1.2 по HTTPS, без ключ). Представяме се с ЕИК, наименование и имейл на БУЛАДМИН
// от „Настройки“ (т. 2.2 от ръководството, задължително от 01.06.2027). Лични данни не се изпращат.
import { HttpError } from './errors.js';
import { clean, isValidEik } from './validate.js';

const ROOT = 'https://iisda.government.bg/Services';
const SVC = {
  url: `${ROOT}/AdmServices/AdministrativeServices.IntegrationServices/v3/AdmServicesService.svc`,
  ns: 'http://iisda.government.bg/AdmServices/IntegrationServices/v3',
  iface: 'IAdmServicesService',
};
const RAS = {
  url: `${ROOT}/RAS/RAS.Integration.Host/BatchInfoService.svc`,
  ns: 'http://iisda.government.bg/RAS/IntegrationServices',
  iface: 'IBatchInfoService',
};
export const BGN_PER_EUR = 1.95583;
const INDEX_KEY = 'iisda:index';
const BATCHES_KEY = 'iisda:batches';
const INDEX_MAX_AGE = 7 * 24 * 3600 * 1000;
const BATCHES_MAX_AGE = 24 * 3600 * 1000;
const MAX_RESULTS = 25;
export const DAILY_CHECKS = 40; // проверки на администрация за една нощ (под 50 заявки навън за едно изпълнение)
export const VARIANT_OFFICES = 10; // до толкова администрации всяка е вариант с цена на БУЛАДМИН; над това клиентът избира от списък
export const MAX_OFFICES = 500; // администрации към една услуга (общинските услуги са около 265)
export const CHUNK_OFFICES = 20; // администрации в едно зареждане на таксите

export const METHODS = {
  VerballyAtDesk: 'устно на гише', ApplicationAtDesk: 'със заявление на гише', ApplicationByMail: 'по пощата',
  ApplicationByEmail: 'по електронна поща', ApplicationByEPortal: 'през портал за електронни услуги',
};
export const PAYMENT_METHODS = { DeskCash: 'в брой на гише', DeskCart: 'с карта на гише', Bank: 'по банков път', Electronic: 'по електронен път' };
const SECURITY = { Low: 'ниско', Substantial: 'значително', High: 'високо' };

// --- XML без DOMParser (няма го в Workers): регистърът връща плоски и предвидими структури ---

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', bdquo: '„', ldquo: '“', rdquo: '”',
  laquo: '«', raquo: '»', hellip: '…', euro: '€', sect: '§', deg: '°', bull: '•', rsquo: '’', lsquo: '‘', shy: '',
};
export const decode = (s) => String(s || '').replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
  if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  return ENTITIES[e.toLowerCase()] ?? m;
});
export function attrs(tag) {
  const out = {};
  String(tag || '').replace(/([\w:]+)="([^"]*)"/g, (_, k, v) => { out[k.replace(/^\w+:/, '')] = decode(v); return ''; });
  return out;
}
// Всички елементи с това локално име: [{ a: атрибути, body: съдържание }]. Елементите с еднакво име не са вложени.
export function elements(xml, name) {
  const re = new RegExp(`<(?:[\\w]+:)?${name}((?:\\s[^>]*?)?)(?:\\/>|>([\\s\\S]*?)<\\/(?:[\\w]+:)?${name}>)`, 'g');
  const out = [];
  let m;
  while ((m = re.exec(xml))) out.push({ a: attrs(m[1]), body: m[2] || '' });
  return out;
}
const first = (xml, name) => elements(xml, name)[0] || null;
// Текст от поле с HTML (CDATA): абзаците стават редове, таговете и празните места се махат.
export function htmlText(body) {
  const src = String(body || '');
  // В CDATA е готов HTML; иначе HTML-ът е екраниран като XML и първо се разкодира.
  const raw = src.includes('<![CDATA[') ? src.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1') : decode(src);
  const text = decode(raw.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|li|div|h\d|tr)>/gi, '\n').replace(/<li[^>]*>/gi, '• ').replace(/<[^>]+>/g, ''));
  return text.split('\n').map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim()).filter(Boolean).join('\n');
}

// RFC 8187: стойност на заглавие с кирилица.
const ATTR_CHAR = /[A-Za-z0-9!#$&+\-.^_`|~]/;
export function rfc8187(value) {
  const bytes = new TextEncoder().encode(value);
  let out = "UTF-8''";
  for (const b of bytes) {
    const c = String.fromCharCode(b);
    out += b < 128 && ATTR_CHAR.test(c) ? c : `%${b.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

// Кой се представя пред регистъра. Връща заглавията или списък какво липсва.
export function requesterHeaders(company = {}) {
  const missing = [];
  const eik = String(company.eik || '').trim();
  const name = String(company.name || '').trim();
  const email = String(company.email || '').trim();
  if (!isValidEik(eik)) missing.push('ЕИК');
  if (name.length < 10 || name.length > 255) missing.push('пълно наименование (поне 10 знака)');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 255) missing.push('имейл за контакт');
  if (missing.length) return { headers: {}, missing };
  return {
    headers: { 'x-requester-eik': eik, 'x-requester-name': /^[\x20-\x7e]*$/.test(name) ? name : rfc8187(name), 'x-requester-email': email },
    missing,
  };
}

// --- Превръщане на отговорите ---

// Сума от регистъра в евроценти. Таксите, вписани в лева, се превръщат по фиксирания курс.
export function toCents(value, currency) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(String(value).replace(',', '.'));
  if (!Number.isFinite(n) || n < 0) return null;
  const cur = String(currency || 'EUR').toUpperCase();
  if (cur === 'BGN' || cur === 'ЛВ') return Math.round((n * 100) / BGN_PER_EUR);
  if (cur === 'EUR') return Math.round(n * 100);
  return null;
}

const legalBasis = (xml) => elements(xml, 'LegalBasis').map(({ a, body }) => {
  const parts = elements(body, 'StructuredData').map(({ a: s }) => [s.Article && `чл. ${s.Article}`, s.Paragraph && `пар. ${s.Paragraph}`, s.SubParagraph && `ал. ${s.SubParagraph}`, s.Point && `т. ${s.Point}`, s.Letter && `б. ${s.Letter}`].filter(Boolean).join(', '));
  return [parts.filter(Boolean).join('; '), a.RegulatoryActName].filter(Boolean).join(' от ');
}).filter(Boolean);

export function parseMainData(xml) {
  return elements(xml, 'AdmServiceMainDataType').map(({ a, body }) => ({
    number: Number(a.ServiceNumber), name: a.Name || '', section: a.SectionName || '', description: a.Description || '',
    isRegime: a.IsRegime === 'true', legalBasis: legalBasis(body),
  }));
}

export function parseDetails(xml) {
  const item = first(xml, 'AdmServiceBatchDataType');
  if (!item) return null;
  const data = first(item.body, 'AdmServiceData');
  const info = first(item.body, 'AdmServiceBatchInfo');
  if (!info) return null;
  const a = info.a;
  const pay = first(info.body, 'PaymentInfo');
  const currency = pay?.a.Currency || 'BGN';
  const docs = (block) => (block ? elements(block.body, 'Document').map(({ a: d }) => ({ name: d.Name || '', url: /^https:\/\//.test(d.DocumentDownloadUrl || '') ? d.DocumentDownloadUrl : '' })).filter((d) => d.name) : []);
  const stagesBlock = first(info.body, 'Stages');
  const stages = stagesBlock ? elements(stagesBlock.body, 'Stage').map(({ a: s, body }) => ({
    name: s.Name || '', text: htmlText(first(body, 'Description')?.body || ''), documents: docs({ body }),
  })) : [];
  const https = (u) => String(u || '').replace(/^http:\/\//, 'https://');
  const pageUrl = https(a.PublicAdmServiceInfoPreviewUrl || a.PublicBatchPreviewUrl);
  return {
    number: Number(a.ServiceNumber || data?.a.ServiceNumber),
    name: a.Name || data?.a.Name || '',
    batchName: a.BatchName || '',
    uic: a.BatchUIC || '',
    refNumber: a.RefNumber || '',
    url: /^https:\/\/[\w.-]*government\.bg\//.test(pageUrl) ? pageUrl : '',
    eAddress: /^https:\/\//.test(a.ProvisionEAddress || '') ? a.ProvisionEAddress : '',
    level: a.ServiceProvisionLevel || '',
    security: SECURITY[a.RequiredSecurityLevel] || '',
    provided: data ? data.a.IsProvided !== 'false' : true,
    description: htmlText(data ? first(data.body, 'Description')?.body : ''),
    legalBasis: data ? legalBasis(data.body) : [],
    payment: pay ? {
      kind: pay.a.PaymentKind || '',
      computed: pay.a.PaymentGenerationKind === 'Computed',
      currency,
      normal: pay.a.NormalCost ?? null, fast: pay.a.FastCost ?? null, express: pay.a.ExpressCost ?? null,
      normalCents: toCents(pay.a.NormalCost, currency), fastCents: toCents(pay.a.FastCost, currency), expressCents: toCents(pay.a.ExpressCost, currency),
      methods: elements(pay.body, 'PaymentMethods').map((m) => PAYMENT_METHODS[m.body.trim()]).filter(Boolean),
      note: htmlText(first(pay.body, 'Explanations')?.body || ''),
    } : null,
    grantTerm: htmlText(first(info.body, 'GrantTerm')?.body || ''),
    methods: elements(first(info.body, 'ServiceApplicationMethods')?.body || '', 'Method').map((m) => METHODS[m.body.trim()]).filter(Boolean),
    stages,
    documents: docs(first(info.body, 'ModelDocuments')),
  };
}

// Срокът е свободен текст („Обикновена услуга - 7 работни дни  Бърза услуга - 3 работни дни“).
export function termDays(text) {
  const out = {};
  const t = String(text || '').toLowerCase();
  const pick = (re) => { const m = t.match(re); return m ? Number(m[1]) : null; };
  out.normal = pick(/обикновена[^0-9]{0,40}?(\d{1,3})\s*(?:работни\s*)?(?:дни|ден)/) ?? pick(/(\d{1,3})\s*(?:работни\s*)?(?:дни|ден)/);
  out.fast = pick(/бърза[^0-9]{0,40}?(\d{1,3})\s*(?:работни\s*)?(?:дни|ден)/);
  out.express = pick(/експресна[^0-9]{0,40}?(\d{1,3})\s*(?:работни\s*)?(?:дни|ден)/);
  for (const k of Object.keys(out)) if (out[k] === null || out[k] > 365) delete out[k];
  return out;
}

const fmtOriginal = (v, cur) => (v === null || v === undefined || v === '' ? '' : `${String(v).replace('.', ',')} ${cur === 'BGN' ? 'лв.' : cur === 'EUR' ? '€' : cur}`);

// Предложение за полетата на услугата в каталога от данните в регистъра.
export function suggestion(d) {
  const days = termDays(d.grantTerm);
  const p = d.payment || {};
  const free = p.kind === 'Free';
  const variants = [];
  const add = (label, cents, day, tier) => { if (cents !== null && cents !== undefined) variants.push({ label, stateFeeCents: cents, days: day ?? null, batch: d.batch || '', tier }); };
  if (!free && !p.computed) {
    add('Обикновена', p.normalCents, days.normal, 'normal');
    if (p.fastCents !== null) add('Бърза', p.fastCents, days.fast, 'fast');
    if (p.expressCents !== null) add('Експресна', p.expressCents, days.express, 'express');
  }
  const needed = d.stages.find((s) => /необходими документи/i.test(s.name));
  const checklist = needed ? needed.text.split('\n').map((l) => l.replace(/^[•\-–\d.)\s]+/, '').replace(/[;,.\s]+$/, '').trim()).filter((l) => l.length > 3 && l.length <= 200).slice(0, 12) : [];
  return {
    description: d.description.slice(0, 2000),
    stateFeeCents: free ? 0 : p.computed ? null : p.normalCents ?? null,
    // Пояснението и връзката се виждат от клиента: без препратки към регистъра (те са само за служителите).
    stateFeeNote: free ? 'не се дължи държавна такса' : p.computed ? 'изчислява се според случая' : '',
    legalDays: days.normal ?? null,
    variants: variants.length > 1 ? variants : [],
    checklist,
  };
}

// Няколко администрации (например общини): всяка става избор за клиента със собствената си такса и срок.
export const TIERS = { normal: '', fast: 'бърза', express: 'експресна' };
const officeLabel = (name) => String(name || 'Администрация').replace(/\s+/g, ' ').trim().slice(0, 66);
export function combined(list) {
  if (list.length === 1) return suggestion(list[0]);
  const base = suggestion(list[0]);
  const variants = [];
  for (const d of list) {
    const p = d.payment || {};
    const days = termDays(d.grantTerm);
    const name = officeLabel(d.batchName);
    const push = (tier, cents) => variants.push({ label: TIERS[tier] ? `${name}, ${TIERS[tier]}` : name, stateFeeCents: cents, days: days[tier] ?? null, batch: d.batch, tier });
    if (p.kind === 'Free') push('normal', 0);
    else if (p.computed || !p.kind) push('normal', null);
    else {
      push('normal', p.normalCents);
      if (p.fastCents !== null) push('fast', p.fastCents);
      if (p.expressCents !== null) push('express', p.expressCents);
    }
  }
  return { ...base, stateFeeCents: null, stateFeeNote: 'според избраната администрация', legalDays: null, variants: variants.slice(0, 30) };
}

// Много администрации: таблицата с таксите е в KV (не се побира в записа), записът пази само ключа.
export const isTable = (link) => link?.mode === 'table';
// Ред от таблицата: f — такси обикновена/бърза/експресна в евроцентове, d — срокове в дни, s — какво следим за промени.
export function officeRow(d) {
  const p = d.payment || {};
  const days = termDays(d.grantTerm);
  const k = p.kind === 'Free' ? 'free' : p.computed || !p.kind ? 'computed' : '';
  const f = k === 'free' ? [0, null, null] : k === 'computed' ? [null, null, null] : [p.normalCents ?? null, p.fastCents ?? null, p.expressCents ?? null];
  return { b: d.batch, n: officeLabel(d.batchName), url: d.url || '', k, cur: p.currency || '', f, d: [days.normal ?? null, days.fast ?? null, days.express ?? null], s: snapshot(d) };
}
// Изборите за клиента: администрацията и скоростите, които тя предлага.
const TIER_KEYS = ['normal', 'fast', 'express'];
export function officeChoices(rows) {
  return rows.map((r) => ({
    batch: r.b, name: r.n,
    tiers: TIER_KEYS.map((tier, i) => ({ tier, stateFeeCents: r.f[i], days: r.d[i] }))
      .filter((t, i) => i === 0 || t.stateFeeCents !== null),
  })).sort((a, b) => a.name.localeCompare(b.name, 'bg'));
}
// Предложение за услуга със списък от администрации: таксата и срокът са според избора на клиента.
export function tableSuggestion(first, count) {
  const base = suggestion(first);
  return { ...base, stateFeeCents: null, stateFeeNote: 'според избраната администрация', legalDays: null, variants: [], offices: count };
}

// Свързаните администрации от записа (и от стария вид с една администрация).
export function officesOf(link) {
  if (!link || isTable(link)) return [];
  if (Array.isArray(link.offices)) return link.offices;
  return link.batch ? [{ batch: link.batch, batchName: link.batchName, uic: link.uic, url: link.url, eAddress: link.eAddress, documents: link.documents || [], snapshot: link.snapshot }] : [];
}

// Какво се следи за промени: таксите, срокът, образците и дали услугата още се предоставя.
export function snapshot(d) {
  const p = d.payment || {};
  return {
    name: d.name, provided: d.provided, kind: p.kind || '', currency: p.currency || '',
    normal: p.normal ?? null, fast: p.fast ?? null, express: p.express ?? null,
    grantTerm: d.grantTerm, documents: d.documents.map((x) => x.name).sort(),
  };
}
export function diff(before, after) {
  if (!before) return [];
  if (!after) return [{ label: 'Услугата', from: 'вписана', to: 'няма я в регистъра (заличена или вече не се предоставя от администрацията)' }];
  const out = [];
  const cur = after.currency || before.currency;
  if (before.name !== after.name) out.push({ label: 'Наименование', from: before.name, to: after.name });
  if (before.provided !== after.provided) out.push({ label: 'Предоставя се', from: before.provided ? 'да' : 'не', to: after.provided ? 'да' : 'не' });
  if (before.kind !== after.kind) out.push({ label: 'Вид на таксата', from: before.kind, to: after.kind });
  for (const [k, label] of [['normal', 'Такса (обикновена)'], ['fast', 'Такса (бърза)'], ['express', 'Такса (експресна)']]) {
    if (String(before[k] ?? '') !== String(after[k] ?? '') || (before[k] !== null && before.currency !== after.currency)) {
      out.push({ label, from: fmtOriginal(before[k], before.currency) || 'няма', to: fmtOriginal(after[k], cur) || 'няма' });
    }
  }
  if (before.grantTerm !== after.grantTerm) out.push({ label: 'Срок', from: before.grantTerm || 'няма', to: after.grantTerm || 'няма' });
  const added = after.documents.filter((x) => !before.documents.includes(x));
  const removed = before.documents.filter((x) => !after.documents.includes(x));
  if (added.length || removed.length) out.push({ label: 'Образци', from: removed.join('; ') || '—', to: added.join('; ') || '—' });
  return out;
}

// --- Клиент към регистъра ---

export function createIisda({ env = {}, fetchImpl = (...a) => fetch(...a), now = () => new Date(), company = async () => ({}) }) {
  const kv = env.IISDA || null;
  const memory = new Map();
  const kvGet = async (key) => {
    if (memory.has(key)) return memory.get(key);
    if (!kv) return null;
    const v = await kv.get(key, 'json').catch(() => null);
    if (v) memory.set(key, v);
    return v;
  };
  const kvPut = async (key, value, opts) => { memory.set(key, value); if (kv) await kv.put(key, JSON.stringify(value), opts); };

  async function call(target, op, inner, { timeout = 25000, raw = false } = {}) {
    const action = `${target.ns}/${target.iface}/${op}`;
    const envelope = `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:a="http://www.w3.org/2005/08/addressing" xmlns:i="http://www.w3.org/2001/XMLSchema-instance"><s:Header><a:Action s:mustUnderstand="1">${action}</a:Action><a:To s:mustUnderstand="1">${target.url}</a:To></s:Header><s:Body><${op} xmlns="${target.ns}">${inner}</${op}></s:Body></s:Envelope>`;
    const { headers } = requesterHeaders(await company());
    let res;
    try {
      res = await fetchImpl(target.url, {
        method: 'POST',
        headers: { 'content-type': `application/soap+xml; charset=utf-8; action="${action}"`, ...headers },
        body: envelope,
        signal: AbortSignal.timeout(timeout),
      });
    } catch (err) {
      console.error('iisda unreachable', op, err.message);
      throw new HttpError(502, 'Административният регистър не отговаря. Опитайте отново след малко.');
    }
    if (raw && res.ok) return res;
    const text = await res.text();
    if (!res.ok) {
      const reason = htmlText(first(text, 'Text')?.body || '').slice(0, 300);
      console.error('iisda fault', op, res.status, reason);
      throw new HttpError(502, `Административният регистър отказа заявката${reason ? `: ${reason}` : '.'}`);
    }
    return text;
  }

  const num = (n) => {
    const v = Number(n);
    if (!Number.isSafeInteger(v) || v <= 0) throw new HttpError(422, 'Номерът на услугата в регистъра е цяло число.');
    return v;
  };
  const ident = (b) => {
    const v = String(b || '').trim();
    if (!/^\d{1,10}$/.test(v)) throw new HttpError(422, 'Изберете администрация.');
    return v.padStart(10, '0');
  };

  async function mainData(number) {
    return parseMainData(await call(SVC, 'SearchAdmServiceMainData', `<serviceNumber>${num(number)}</serviceNumber><DateAt i:nil="true"/>`));
  }
  async function providers(number) {
    const xml = await call(SVC, 'SearchBatchesForAdmService', `<serviceNumber>${num(number)}</serviceNumber>`);
    const result = first(xml, 'SearchBatchesForAdmServiceResult');
    return { status: result?.a.ServiceStatus || '', batches: elements(result?.body || '', 'BatchIdentNumber').map((b) => b.body.trim()).filter(Boolean) };
  }
  async function details(batch, number) {
    const xml = await call(SVC, 'SearchAdmServices', `<batchIdentificationNumber>${ident(batch)}</batchIdentificationNumber><DateAt i:nil="true"/><serviceNumber>${num(number)}</serviceNumber>`);
    const d = parseDetails(xml);
    return d ? { ...d, batch: ident(batch) } : null;
  }

  // Редовете за много администрации. Зареждат се на части (CHUNK_OFFICES) и се пазят за час,
  // за да не се питат отново при запазването на услугата.
  const rowCache = globalThis.caches?.default || null;
  const rowKey = (number, batch) => `https://iisda.cache/row/${num(number)}/${ident(batch)}`;
  async function officeRows(number, list, { fresh = false } = {}) {
    const out = new Array(list.length).fill(null);
    const todo = [];
    for (let i = 0; i < list.length; i++) {
      const key = rowKey(number, list[i]);
      const m = fresh ? null : memory.get(key);
      let hit = m && now().getTime() - m.at < 3600000 ? m.row : null;
      if (!hit && !fresh && rowCache) {
        const res = await rowCache.match(key).catch(() => null);
        if (res) hit = await res.json().catch(() => null);
      }
      if (hit) out[i] = hit; else todo.push(i);
    }
    // По няколко едновременно, за да не претоварим регистъра.
    for (let k = 0; k < todo.length; k += 6) {
      await Promise.all(todo.slice(k, k + 6).map(async (i) => {
        const d = await details(list[i], number);
        const row = d ? officeRow(d) : { b: ident(list[i]), missing: true };
        out[i] = row;
        const key = rowKey(number, list[i]);
        memory.set(key, { at: now().getTime(), row });
        if (rowCache) await rowCache.put(key, new Response(JSON.stringify(row), { headers: { 'cache-control': 'max-age=3600', 'content-type': 'application/json' } })).catch(() => {});
      }));
    }
    return out;
  }
  // Заредената част се пази за час под кратък ключ: при запазването се събира от тях, без нови заявки към регистъра.
  const stageKey = (number, id) => `iisda:stage:${num(number)}:${id}`;
  async function stageRows(number, rows) {
    const id = crypto.randomUUID().slice(0, 8);
    await kvPut(stageKey(number, id), { rows }, { expirationTtl: 3600 });
    return id;
  }
  const tableKey = (id) => `iisda:table:${id}`;
  const readTable = async (id) => (id ? (await kvGet(tableKey(id)))?.rows || [] : []);
  const saveTable = async (id, rows) => kvPut(tableKey(id), { at: now().getTime(), rows });

  // Имената на администрациите (около 1100, бързо): кешират се за денонощие.
  async function batches() {
    const cached = await kvGet(BATCHES_KEY);
    if (cached && now().getTime() - cached.at < BATCHES_MAX_AGE) return cached.items;
    const day = now().toISOString().slice(0, 10);
    try {
      const xml = await call(RAS, 'SearchBatchesIdentificationInfo', `<admStructureKind i:nil="true"/><batchType i:nil="true"/><status i:nil="true"/><dateAt>${day}T00:00:00</dateAt><versionIDAt i:nil="true"/>`);
      const items = {};
      for (const { a } of elements(xml, 'BatchIdentificationInfoType')) {
        if (a.IdentificationNumber) items[a.IdentificationNumber] = [a.Name || '', a.UIC || '', a.Status === 'Active' ? 1 : 0];
      }
      await kvPut(BATCHES_KEY, { at: now().getTime(), items });
      return items;
    } catch (err) {
      if (cached) return cached.items;
      throw err;
    }
  }

  // Списъкът с всички услуги е голям (около 4 MB, отговорът идва за около минута): обновява се по график
  // и се пази в KV. Чете се на части, за да не се държи целият текст в паметта.
  async function refreshIndex() {
    const res = await call(SVC, 'SearchAdmServiceMainData', '<serviceNumber i:nil="true"/><DateAt i:nil="true"/>', { timeout: 240000, raw: true });
    const items = [];
    const decoder = new TextDecoder();
    const reader = res.body.getReader();
    let buffer = '';
    const tag = /<AdmServiceMainDataType ([^>]*)>/g;
    for (;;) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
      tag.lastIndex = 0;
      let m;
      let used = 0;
      while ((m = tag.exec(buffer))) {
        const a = attrs(m[1]);
        if (a.ServiceNumber) items.push([Number(a.ServiceNumber), a.Name || '', shortSection(a.SectionName), a.IsRegime === 'true' ? 1 : 0]);
        used = tag.lastIndex;
      }
      buffer = buffer.slice(Math.max(used, buffer.lastIndexOf('<')));
      if (done) break;
    }
    if (items.length < 100) throw new Error(`iisda index too small: ${items.length}`);
    const value = { at: now().getTime(), items };
    await kvPut(INDEX_KEY, value);
    return { count: items.length };
  }

  async function index() {
    return kvGet(INDEX_KEY);
  }

  const norm = (s) => String(s || '').toLocaleLowerCase('bg').replace(/[„“"'.,;:()]/g, ' ').replace(/\s+/g, ' ').trim();
  async function search(q) {
    const query = norm(clean(q, 120));
    if (!query) return { results: [], indexAt: null };
    const idx = await index();
    if (/^\d{1,7}$/.test(query)) {
      const hit = idx?.items.find((i) => i[0] === Number(query));
      if (hit) return { results: [row(hit)], indexAt: idx.at };
      const live = await mainData(query);
      return { results: live.map((s) => ({ number: s.number, name: s.name, section: shortSection(s.section), isRegime: s.isRegime })), indexAt: idx?.at || null };
    }
    if (!idx) return { results: [], indexAt: null, noIndex: true };
    const words = query.split(' ').filter((w) => w.length > 1);
    const scored = [];
    for (const i of idx.items) {
      const name = norm(i[1]);
      if (!words.every((w) => name.includes(w))) continue;
      scored.push([name.startsWith(words[0]) ? 0 : 1, name.length, i]);
    }
    scored.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    return { results: scored.slice(0, MAX_RESULTS).map((s) => row(s[2])), total: scored.length, indexAt: idx.at };
  }
  const row = (i) => ({ number: i[0], name: i[1], section: i[2], isRegime: !!i[3] });

  // Данни за услуга: основните и кои администрации я предоставят, с имената им.
  async function service(number) {
    const [main, prov] = await Promise.all([mainData(number), providers(number)]);
    if (!main.length && !prov.batches.length) throw new HttpError(404, 'Няма такава услуга в регистъра или е заличена.');
    let names = {};
    try { names = await batches(); } catch { /* без имена: показват се номерата */ }
    return {
      service: main[0] || { number: Number(number), name: '', section: '', description: '', legalBasis: [] },
      status: prov.status,
      providers: prov.batches.map((b) => ({ batch: b, name: names[b]?.[0] || `Администрация № ${Number(b)}`, uic: names[b]?.[1] || '' }))
        .sort((x, y) => x.name.localeCompare(y.name, 'bg')),
    };
  }

  // Запис за свързване на услуга от каталога: какво сме видели в регистъра и кога.
  // Една или няколко администрации: batches е номер или списък от номера.
  async function link(number, batches, { stages = [] } = {}) {
    const list = [...new Set((Array.isArray(batches) ? batches : [batches]).map(ident))];
    if (!list.length) throw new HttpError(422, 'Изберете поне една администрация.');
    if (list.length > MAX_OFFICES) throw new HttpError(422, `Изберете до ${MAX_OFFICES} администрации.`);
    if (list.length > VARIANT_OFFICES) return linkTable(number, list, stages);
    const found = await Promise.all(list.map((b) => details(b, number)));
    const missing = list.filter((b, i) => !found[i]);
    if (missing.length) throw new HttpError(404, missing.length === list.length ? 'Тази администрация не предоставя услугата или данните не са публикувани.' : `Няма данни за ${missing.length} от избраните администрации.`);
    return { record: linkRecord(found), details: found[0], offices: found.map((d) => ({ details: d, suggestion: suggestion(d) })), suggestion: combined(found) };
  }
  // Много администрации: таблицата отива в KV, записът в каталога е кратък.
  async function linkTable(number, list, stages = []) {
    const staged = new Map();
    for (const id of stages.filter((x) => /^[0-9a-f]{8}$/.test(x)).slice(0, 40)) {
      for (const r of (await kvGet(stageKey(number, id)))?.rows || []) staged.set(r.b, r);
    }
    // Каквото липсва (изтекло или от друго място), се пита отново.
    const rest = list.filter((b) => !staged.has(b));
    const fetched = rest.length ? await officeRows(number, rest) : [];
    const rows = [...list.filter((b) => staged.has(b)).map((b) => staged.get(b)), ...fetched].filter((r) => r && !r.missing);
    if (!rows.length) throw new HttpError(404, 'Избраните администрации не предоставят услугата или данните не са публикувани.');
    const id = `${num(number)}-${crypto.randomUUID().slice(0, 8)}`;
    await saveTable(id, rows);
    const record = { number: Number(number), mode: 'table', table: id, count: rows.length, batchName: `${rows.length} администрации`, snapshot: { name: rows[0].s.name }, checkedAt: now().toISOString(), cursor: 0, change: null };
    return { record, rows };
  }
  // Първата администрация е и отгоре в записа (за кратките справки), а всички са в offices.
  const linkRecord = (input) => {
    const list = Array.isArray(input) ? input : [input];
    const offices = list.map((d) => ({
      batch: d.batch, batchName: d.batchName, uic: d.uic, url: d.url, eAddress: d.eAddress,
      documents: d.documents.filter((x) => x.url).slice(0, 12), snapshot: snapshot(d),
    }));
    return { number: list[0].number, ...offices[0], offices, checkedAt: now().toISOString(), change: null };
  };

  return { call, mainData, providers, details, batches, refreshIndex, index, search, service, link, linkRecord, officeRows, stageRows, readTable, saveTable, kv: !!kv, INDEX_MAX_AGE };
}

export const shortSection = (s) => String(s || '').replace(/^Услуги, предоставяни от\s*/i, '');
