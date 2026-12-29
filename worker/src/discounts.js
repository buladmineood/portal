// Кодове за отстъпка: администраторът ги създава; клиентът въвежда код при заявката.
// Отстъпката важи само за цената на БУЛАДМИН: държавните такси и доставката не се намаляват.
import { HttpError } from './errors.js';
import { parseAmount } from './blanki.js';
import { clean } from './validate.js';

const KINDS = ['Процент', 'Сума'];
const STATUSES = ['Активен', 'Спрян'];
const CODE = /^[A-Z0-9][A-Z0-9-]{2,29}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const normalizeCode = (value) => clean(String(value || ''), 30).toUpperCase().replace(/\s+/g, '');

const eur = (cents) => `${(cents / 100).toFixed(2).replace('.', ',')} €`;
export function discountLabel(d) {
  return d.discountKind === 'Процент' ? `−${String(d.discountValue).replace('.', ',')}% от цената на БУЛАДМИН` : `−${eur(Number(d.discountValue))} от цената на БУЛАДМИН`;
}
// Колко се отстъпва от сумата на редовете на БУЛАДМИН (в евроценти, никога повече от тях).
export function discountCents(d, serviceCents) {
  const base = Math.max(0, serviceCents);
  const value = d.discountKind === 'Процент' ? Math.round((base * Number(d.discountValue)) / 100) : Number(d.discountValue);
  return Math.min(base, Math.max(0, value || 0));
}

export function createDiscounts(deps) {
  const { store, nowIso, now, json, readBody, requireSession, requireAdmin, requireOperator, requireClient, failIfErrors } = deps;

  const publicDiscount = (d) => ({
    id: d.id, code: d.code, discountKind: d.discountKind, discountValue: d.discountValue, validFrom: (d.validFrom || '').slice(0, 10), validUntil: (d.validUntil || '').slice(0, 10),
    maxUses: d.maxUses ? Number(d.maxUses) : null, usedCount: Number(d.usedCount || 0), services: (() => { try { return JSON.parse(d.services || '[]'); } catch { return []; } })(),
    discountStatus: d.discountStatus, note: d.note || '', label: discountLabel(d), updatedAt: d.updatedAt, updatedBy: d.updatedBy,
  });

  function read(body, current = {}) {
    const errors = {};
    const out = {};
    if (body.code !== undefined || !current.code) {
      const code = normalizeCode(body.code);
      if (!CODE.test(code)) errors.code = 'От 3 до 30 знака: латински букви, цифри и тире, например PROLET10.';
      out.code = code;
    }
    const kind = body.discountKind ?? current.discountKind;
    if (!KINDS.includes(kind)) errors.discountKind = 'Изберете процент или сума.';
    out.discountKind = kind;
    if (body.discountValue !== undefined || body.discountKind !== undefined) {
      const raw = String(body.discountValue ?? '').trim().replace(',', '.');
      if (kind === 'Процент') {
        const n = Number(raw);
        if (!/^\d{1,3}(\.\d)?$/.test(raw) || n <= 0 || n > 100) errors.discountValue = 'Процент от 0,1 до 100.';
        out.discountValue = String(n);
      } else {
        const c = parseAmount(String(body.discountValue ?? ''));
        if (!c) errors.discountValue = 'Напишете сума, например 10,00.';
        out.discountValue = String(c || '');
      }
    }
    for (const key of ['validFrom', 'validUntil']) {
      if (body[key] === undefined) continue;
      const v = clean(String(body[key] || ''), 10);
      if (v && !DATE.test(v)) errors[key] = 'Изберете дата.';
      out[key] = v ? `${v}T00:00:00Z` : '';
    }
    if (out.validFrom && out.validUntil && out.validUntil < out.validFrom) errors.validUntil = 'Крайната дата е преди началната.';
    if (body.maxUses !== undefined) {
      const n = body.maxUses === '' || body.maxUses === null ? '' : Number(body.maxUses);
      if (n !== '' && !(Number.isInteger(n) && n >= 1 && n <= 100000)) errors.maxUses = 'Цяло число от 1 нагоре или празно.';
      out.maxUses = n === '' ? '' : String(n);
    }
    if (body.services !== undefined) {
      const list = Array.isArray(body.services) ? body.services.map((s) => clean(String(s), 100)).filter(Boolean).slice(0, 100) : [];
      out.services = JSON.stringify([...new Set(list)]);
    }
    if (body.discountStatus !== undefined) {
      if (!STATUSES.includes(body.discountStatus)) errors.discountStatus = 'Изберете състояние.';
      out.discountStatus = body.discountStatus;
    }
    if (body.note !== undefined) out.note = clean(body.note, 200);
    failIfErrors(errors);
    return out;
  }

  async function find(code) {
    const [d] = await store.find('discounts', 'code', normalizeCode(code));
    return d || null;
  }

  // Проверка при заявка: връща кода или хвърля грешка за полето discountCode.
  async function check(code, service) {
    const fail = (message) => { throw new HttpError(422, message, { discountCode: message }); };
    const d = await find(code);
    if (!d || d.discountStatus !== 'Активен') fail('Няма активен код за отстъпка с това име.');
    const today = now().toISOString().slice(0, 10);
    if (d.validFrom && d.validFrom.slice(0, 10) > today) fail(`Кодът важи от ${d.validFrom.slice(0, 10).split('-').reverse().join('.')}.`);
    if (d.validUntil && d.validUntil.slice(0, 10) < today) fail('Срокът на кода е изтекъл.');
    if (d.maxUses && Number(d.usedCount || 0) >= Number(d.maxUses)) fail('Кодът вече е използван максималния брой пъти.');
    const services = publicDiscount(d).services;
    if (services.length && !services.includes(service)) fail('Кодът не важи за тази услуга.');
    return d;
  }

  async function use(d) {
    await store.update('discounts', d.id, { usedCount: String(Number(d.usedCount || 0) + 1), updatedAt: nowIso() });
  }

  // Ред с отстъпка към оферта по заявка с код. Основата са редовете на БУЛАДМИН (без такси и доставка).
  async function offerLine(code, lines) {
    if (!code) return null;
    const d = await find(code);
    if (!d) return null;
    const base = lines.filter((l) => l.kind === 'line').reduce((sum, l) => sum + l.amountCents, 0);
    const cents = discountCents(d, base);
    return cents > 0 ? { kind: 'discount', label: `Отстъпка с код ${d.code} (${discountLabel(d).replace(' от цената на БУЛАДМИН', '')})`, amountCents: -cents } : null;
  }

  async function list(request) {
    requireOperator(await requireSession(request));
    const rows = await store.list('discounts');
    return json({ discounts: rows.map(publicDiscount).sort((a, b) => a.code.localeCompare(b.code)), kinds: KINDS, statuses: STATUSES });
  }
  async function create(request) {
    const operator = requireAdmin(await requireSession(request));
    const fields = read(await readBody(request));
    if (await find(fields.code)) throw new HttpError(409, 'Вече има такъв код.', { code: 'Кодът е зает.' });
    const at = nowIso();
    const d = { id: `DC-${crypto.randomUUID()}`, createdAt: at, updatedAt: at, usedCount: '0', discountStatus: 'Активен', services: '[]', ...fields, updatedBy: operator.fullName || operator.id };
    await store.create('discounts', d);
    return json({ discount: publicDiscount(d) }, 201);
  }
  async function update(request, id) {
    const operator = requireAdmin(await requireSession(request));
    const [d] = await store.find('discounts', 'id', id);
    if (!d) throw new HttpError(404, 'Кодът не е намерен.');
    const fields = read(await readBody(request), d);
    if (fields.code && fields.code !== d.code && await find(fields.code)) throw new HttpError(409, 'Вече има такъв код.', { code: 'Кодът е зает.' });
    const patch = { ...fields, updatedAt: nowIso(), updatedBy: operator.fullName || operator.id };
    await store.update('discounts', id, patch);
    return json({ discount: publicDiscount({ ...d, ...patch }) });
  }
  async function remove(request, id) {
    requireAdmin(await requireSession(request));
    const [d] = await store.find('discounts', 'id', id);
    if (!d) throw new HttpError(404, 'Кодът не е намерен.');
    if (Number(d.usedCount || 0) > 0) throw new HttpError(409, 'Използван код не се изтрива, за да остане в историята. Спрете го.');
    await store.remove('discounts', id);
    return json({ ok: true });
  }
  // Клиентът проверява кода преди да изпрати заявката.
  async function preview(request) {
    requireClient(await requireSession(request));
    const body = await readBody(request);
    const d = await check(body.code, clean(body.service, 100));
    return json({ code: d.code, label: discountLabel(d) });
  }

  const routes = [
    ['POST', /^\/api\/discounts\/check$/, preview],
    ['GET', /^\/api\/admin\/discounts$/, list],
    ['POST', /^\/api\/admin\/discounts$/, create],
    ['PATCH', /^\/api\/admin\/discounts\/([\w-]{1,60})$/, update],
    ['DELETE', /^\/api\/admin\/discounts\/([\w-]{1,60})$/, remove],
  ];
  return {
    check, use, offerLine,
    route(request, path) {
      for (const [method, pattern, fn] of routes) {
        if (request.method !== method) continue;
        const m = path.match(pattern);
        if (m) return fn(request, ...m.slice(1));
      }
      return null;
    },
  };
}
