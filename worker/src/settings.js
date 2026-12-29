// Настройки, които администраторът въвежда в портала: данни на БУЛАДМИН и банковата сметка.
// Докато нещо не е въведено, се взима от wrangler.toml (BULADMIN_*, BANK_*).
import { HttpError } from './errors.js';
import { clean, isValidEik } from './validate.js';

const CACHE_MS = 30 * 1000;

// IBAN: проверка по ISO 13616 (mod 97). Връща нормализирания вид без интервали или null.
export function normalizeIban(value) {
  const iban = String(value || '').replace(/[\s-]/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return null;
  if (iban.startsWith('BG') && iban.length !== 22) return null;
  const digits = (iban.slice(4) + iban.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let rest = 0;
  for (const d of digits) rest = (rest * 10 + Number(d)) % 97;
  return rest === 1 ? iban : null;
}
export const formatIban = (iban) => iban.replace(/(.{4})/g, '$1 ').trim();

export function createSettings(deps) {
  const { env, store, now, nowIso, json, readBody, requireSession, requireAdmin, requireOperator, failIfErrors } = deps;
  let cache = null;

  async function rows() {
    try {
      return await store.list('settings');
    } catch (err) {
      console.error('settings unavailable', err.message);
      return [];
    }
  }
  const parse = (row) => { try { return JSON.parse(row?.settingValue || '{}'); } catch { return {}; } };

  async function get() {
    if (cache && now().getTime() - cache.at < CACHE_MS) return cache.value;
    const all = await rows();
    const saved = (key) => parse(all.find((r) => r.id === key));
    const c = saved('company');
    const b = saved('bank');
    const company = {
      name: c.name || env.BULADMIN_NAME || 'БУЛАДМИН',
      eik: c.eik || env.BULADMIN_EIK || '',
      vatNumber: c.vatNumber || '',
      address: c.address || env.BULADMIN_ADDRESS || '',
      manager: c.manager || env.BULADMIN_MANAGER || '',
      email: c.email || env.BULADMIN_EMAIL || '',
    };
    const iban = b.iban || env.BANK_IBAN || '';
    const bank = iban ? { iban, holder: b.holder || env.BANK_HOLDER || company.name, bank: b.bank || env.BANK_NAME || '', bic: b.bic || '' } : null;
    const value = { company, bank };
    cache = { at: now().getTime(), value };
    return value;
  }

  function readCompany(body) {
    const errors = {};
    const out = {
      name: clean(body.name, 150),
      eik: clean(body.eik, 13),
      vatNumber: clean(body.vatNumber, 20).toUpperCase(),
      address: clean(body.address, 250),
      manager: clean(body.manager, 150),
      email: clean(body.email, 120).toLowerCase(),
    };
    if (!out.name) errors.name = 'Напишете наименованието.';
    if (out.eik && !isValidEik(out.eik)) errors.eik = 'Този ЕИК не е валиден. Проверете цифрите.';
    if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) errors.email = 'Напишете имейл, например office@buladmin.eu.';
    if (out.vatNumber && !/^BG\d{9,10}$/.test(out.vatNumber)) errors.vatNumber = 'ДДС номерът е BG и 9 или 10 цифри.';
    return { out, errors };
  }
  function readBank(body) {
    const errors = {};
    const raw = clean(body.iban, 40);
    const iban = raw ? normalizeIban(raw) : '';
    if (raw && !iban) errors.iban = 'IBAN не е валиден. Проверете буквите и цифрите.';
    const bic = clean(body.bic, 11).toUpperCase();
    if (bic && !/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(bic)) errors.bic = 'BIC е 8 или 11 знака, например UNCRBGSF.';
    const out = { iban: iban || '', holder: clean(body.holder, 150), bank: clean(body.bank, 100), bic };
    if (iban && !out.holder) errors.holder = 'Напишете титуляря на сметката.';
    return { out, errors };
  }

  async function save(key, value, operator) {
    const at = nowIso();
    const [row] = await store.find('settings', 'id', key);
    const record = { settingValue: JSON.stringify(value), updatedAt: at, updatedBy: operator.fullName || operator.id };
    if (row) await store.update('settings', key, record);
    else await store.create('settings', { id: key, ...record });
    cache = null;
  }

  // Какво е записано в портала (без стойностите от wrangler.toml), за да се вижда кое е въведено.
  async function show(request) {
    requireOperator(await requireSession(request));
    const all = await rows();
    const meta = (key) => { const r = all.find((x) => x.id === key); return r ? { updatedAt: r.updatedAt, updatedBy: r.updatedBy } : null; };
    return json({
      company: parse(all.find((r) => r.id === 'company')), bank: parse(all.find((r) => r.id === 'bank')),
      saved: { company: meta('company'), bank: meta('bank') },
      effective: await get(),
    });
  }

  async function update(request) {
    const operator = requireAdmin(await requireSession(request));
    const body = await readBody(request);
    const errors = {};
    let company;
    let bank;
    if (body.company !== undefined) {
      const r = readCompany(body.company || {});
      company = r.out;
      for (const [k, v] of Object.entries(r.errors)) errors[`company.${k}`] = v;
    }
    if (body.bank !== undefined) {
      const r = readBank(body.bank || {});
      bank = r.out;
      for (const [k, v] of Object.entries(r.errors)) errors[`bank.${k}`] = v;
    }
    failIfErrors(errors);
    if (!company && !bank) throw new HttpError(422, 'Няма какво да се запази.');
    if (company) await save('company', company, operator);
    if (bank) await save('bank', bank, operator);
    return show(request);
  }

  const routes = [
    ['GET', /^\/api\/admin\/settings\/org$/, show],
    ['PATCH', /^\/api\/admin\/settings\/org$/, update],
  ];
  // Служебни стойности на други модули (например докъде е внесен основният каталог).
  async function read(key) {
    return parse((await rows()).find((r) => r.id === key));
  }

  return {
    get,
    read,
    save,
    route(request, path) {
      for (const [method, pattern, fn] of routes) {
        if (request.method === method && pattern.test(path)) return fn(request);
      }
      return null;
    },
  };
}
