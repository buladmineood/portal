// Конструктор на услуги: администраторът добавя услуга, кой може да я заявява и какви полета попълва клиентът.
// Каталогът за клиента е основният от catalog.js плюс публикуваните услуги; „Скрита“ скрива и услуга от основния.
import { HttpError } from './errors.js';
import { parseAmount } from './blanki.js';
import { clean } from './validate.js';

export const PERSON_TYPES = ['Физическо лице', 'Юридическо лице'];
export const FIELD_TYPES = { text: 'Кратък текст', textarea: 'Дълъг текст', date: 'Дата', number: 'Число', select: 'Избор от списък' };
const STATUSES = ['Чернова', 'Публикувана', 'Скрита'];
const MAX_FIELDS = 20;
const MAX_VARIANTS = 6;
const CACHE_MS = 60 * 1000;
// Полета, които не се събират през конструктора: ЕГН се иска само през профила, с маскиране и запис в историята.
const FORBIDDEN_LABEL = /(егн|лнч|единен граждански|парола|pin|пин|cvv|карта)/i;

const parse = (text, fallback) => {
  try { return JSON.parse(text || '') ?? fallback; } catch { return fallback; }
};

const cents = (v) => (v === '' || v === null || v === undefined || !/^\d+$/.test(String(v)) ? null : Number(v));

export function serviceInfo(s) {
  return {
    description: s.description || '',
    outcome: s.outcome || '',
    personTypes: parse(s.personTypes, PERSON_TYPES),
    requiresIdentity: s.requiresIdentity === 'Да',
    fields: parse(s.formSchema, []),
    checklist: String(s.checklist || '').split('\n').map((l) => l.trim()).filter(Boolean),
    feeCents: cents(s.defaultFeeCents),
    stateFeeCents: cents(s.stateFeeCents),
    stateFeeNote: s.stateFeeNote || '',
    stateFeeSource: s.stateFeeSource || '',
    variants: parse(s.variants, []),
    keywords: s.keywords || '',
    featured: s.featured === 'Да',
    legalDays: s.legalDays ? Number(s.legalDays) : null,
  };
}

// Подробностите за основна услуга от catalog.js във вида, в който ги пази конструкторът.
export function baseInfo(entry, category) {
  if (!entry) return null;
  return serviceInfo({
    description: entry.description,
    outcome: entry.outcome,
    personTypes: JSON.stringify(category?.companyOnly ? ['Юридическо лице'] : PERSON_TYPES),
    requiresIdentity: category?.requiresIdentity ? 'Да' : 'Не',
    checklist: (entry.checklist || []).join('\n'),
    defaultFeeCents: entry.feeCents ?? '',
    stateFeeCents: entry.stateFeeCents ?? '',
    stateFeeNote: entry.stateFeeNote,
    stateFeeSource: entry.stateFeeSource,
    variants: JSON.stringify(entry.variants || []),
    keywords: entry.keywords,
    featured: entry.featured ? 'Да' : 'Не',
    legalDays: entry.legalDays ?? '',
  });
}

export function mergeCatalog(base, rows, defaults = {}) {
  const catalog = base.map((c) => ({ ...c, services: [...c.services] }));
  const info = {};
  for (const c of base) {
    for (const name of c.services) {
      const entry = baseInfo(defaults[name], c);
      if (entry) info[name] = entry;
    }
  }
  for (const s of rows) {
    if (s.serviceStatus === 'Скрита') {
      for (const c of catalog) c.services = c.services.filter((name) => name !== s.serviceName);
      delete info[s.serviceName];
      continue;
    }
    if (s.serviceStatus !== 'Публикувана') continue;
    let category = catalog.find((c) => c.name === s.serviceCategory);
    if (!category) {
      category = { name: s.serviceCategory, requiresIdentity: false, services: [] };
      catalog.push(category);
    }
    if (!category.services.includes(s.serviceName)) category.services.push(s.serviceName);
    info[s.serviceName] = serviceInfo(s);
  }
  return { catalog: catalog.filter((c) => c.services.length), info };
}

// Отговорите на клиента по полетата на услугата. Връща редове за описанието и грешките по полета.
export function validateFields(fields, answers) {
  const errors = {};
  const lines = [];
  const given = answers && typeof answers === 'object' ? answers : {};
  for (const f of fields) {
    const raw = given[f.name];
    const value = f.type === 'textarea' ? clean(raw, 2000, { multiline: true }) : clean(raw, 300);
    if (!value) {
      if (f.required) errors[`fields.${f.name}`] = 'Попълнете полето.';
      continue;
    }
    if (f.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(value)) errors[`fields.${f.name}`] = 'Изберете дата.';
    else if (f.type === 'number' && !/^-?\d+([.,]\d+)?$/.test(value)) errors[`fields.${f.name}`] = 'Напишете число.';
    else if (f.type === 'select' && !(f.options || []).includes(value)) errors[`fields.${f.name}`] = 'Изберете от списъка.';
    else lines.push(`${f.label}: ${value}`);
  }
  return { lines, errors };
}

export function createServices(deps) {
  const { store, now, nowIso, json, readBody, requireSession, requireOperator, requireAdmin, failIfErrors, baseCatalog, baseInfo: defaults = {} } = deps;
  let cache = null;

  async function catalog() {
    if (cache && now().getTime() - cache.at < CACHE_MS) return cache.value;
    let rows = [];
    try {
      rows = await store.list('services');
    } catch (err) {
      // Без таблицата (или при грешка в нея) клиентите пак виждат основния каталог.
      console.error('services unavailable', err.message);
    }
    const value = mergeCatalog(baseCatalog, rows, defaults);
    cache = { at: now().getTime(), value };
    return value;
  }

  const publicService = (s) => ({
    id: s.id, serviceName: s.serviceName, serviceCategory: s.serviceCategory, serviceStatus: s.serviceStatus,
    serviceVersion: Number(s.serviceVersion || 1), updatedAt: s.updatedAt, updatedBy: s.updatedBy, ...serviceInfo(s),
  });

  function readService(body, current = {}) {
    const errors = {};
    const fields = {
      serviceName: body.serviceName !== undefined ? clean(body.serviceName, 100) : current.serviceName,
      serviceCategory: body.serviceCategory !== undefined ? clean(body.serviceCategory, 100) : current.serviceCategory,
      description: body.description !== undefined ? clean(body.description, 2000, { multiline: true }) : current.description || '',
      serviceStatus: body.serviceStatus ?? current.serviceStatus ?? 'Чернова',
    };
    if (!fields.serviceName) errors.serviceName = 'Напишете име на услугата.';
    if (!fields.serviceCategory) errors.serviceCategory = 'Изберете или напишете категория.';
    if (!STATUSES.includes(fields.serviceStatus)) errors.serviceStatus = 'Изберете статус.';
    if (body.personTypes !== undefined) {
      const types = Array.isArray(body.personTypes) ? body.personTypes.filter((t) => PERSON_TYPES.includes(t)) : [];
      if (!types.length) errors.personTypes = 'Изберете поне един вид лице.';
      fields.personTypes = JSON.stringify([...new Set(types)]);
    } else fields.personTypes = current.personTypes || JSON.stringify(PERSON_TYPES);
    if (body.requiresIdentity !== undefined) fields.requiresIdentity = body.requiresIdentity ? 'Да' : 'Не';
    if (body.checklist !== undefined) {
      const items = (Array.isArray(body.checklist) ? body.checklist : String(body.checklist).split('\n')).map((l) => clean(String(l), 200)).filter(Boolean).slice(0, 20);
      fields.checklist = items.join('\n');
    }
    if (body.fee !== undefined) {
      const cents = body.fee === '' ? '' : parseAmount(body.fee);
      if (cents === null) errors.fee = 'Напишете цена, например 40,00.';
      fields.defaultFeeCents = cents === '' ? '' : String(cents);
    }
    if (body.stateFee !== undefined) {
      const c = body.stateFee === '' ? '' : parseAmount(body.stateFee);
      if (c === null) errors.stateFee = 'Напишете сума, например 28,12, или оставете празно.';
      fields.stateFeeCents = c === '' ? '' : String(c);
    }
    if (body.stateFeeNote !== undefined) fields.stateFeeNote = clean(body.stateFeeNote, 250);
    if (body.stateFeeSource !== undefined) {
      const url = clean(body.stateFeeSource, 400);
      if (url && !/^https:\/\/[^\s]+$/.test(url)) errors.stateFeeSource = 'Поставете връзка, която започва с https://';
      fields.stateFeeSource = url;
    }
    if (body.outcome !== undefined) fields.outcome = clean(body.outcome, 600, { multiline: true });
    if (body.keywords !== undefined) fields.keywords = clean(body.keywords, 300);
    if (body.featured !== undefined) fields.featured = body.featured ? 'Да' : 'Не';
    if (body.variants !== undefined) {
      const list = Array.isArray(body.variants) ? body.variants : [];
      if (list.length > MAX_VARIANTS) errors.variants = `До ${MAX_VARIANTS} варианта.`;
      const out = list.slice(0, MAX_VARIANTS).map((v, i) => {
        const label = clean(v?.label, 80);
        if (!label) errors[`variants.${i}.label`] = 'Напишете името на варианта.';
        const amount = (key, field) => {
          if (v?.[key] === undefined || v[key] === '' || v[key] === null) return null;
          const c = parseAmount(String(v[key]));
          if (c === null) errors[`variants.${i}.${field}`] = 'Напишете сума, например 20,00.';
          return c;
        };
        const days = v?.days === undefined || v.days === '' || v.days === null ? null : Number(v.days);
        if (days !== null && !(Number.isInteger(days) && days >= 0 && days <= 365)) errors[`variants.${i}.days`] = 'От 0 до 365 дни.';
        return { label, feeCents: amount('fee', 'fee'), stateFeeCents: amount('stateFee', 'stateFee'), days };
      });
      if (new Set(out.map((v) => v.label)).size !== out.length) errors.variants = 'Вариантите трябва да са с различни имена.';
      fields.variants = JSON.stringify(out);
    }
    if (body.legalDays !== undefined) {
      const n = body.legalDays === '' ? '' : Number(body.legalDays);
      if (n !== '' && !(Number.isInteger(n) && n >= 0 && n <= 365)) errors.legalDays = 'От 0 до 365 дни.';
      fields.legalDays = n === '' ? '' : String(n);
    }
    if (body.fields !== undefined) {
      const list = Array.isArray(body.fields) ? body.fields.slice(0, MAX_FIELDS + 1) : [];
      if (list.length > MAX_FIELDS) errors.fields = `До ${MAX_FIELDS} полета.`;
      const out = list.slice(0, MAX_FIELDS).map((f, i) => {
        const label = clean(f?.label, 100);
        const type = Object.hasOwn(FIELD_TYPES, f?.type) ? f.type : 'text';
        if (!label) errors[`fields.${i}.label`] = 'Напишете името на полето.';
        else if (FORBIDDEN_LABEL.test(label)) errors[`fields.${i}.label`] = 'ЕГН и данни за плащане не се събират през формуляра на услугата.';
        const options = type === 'select' ? (Array.isArray(f.options) ? f.options : String(f.options || '').split('\n')).map((o) => clean(String(o), 100)).filter(Boolean).slice(0, 20) : undefined;
        if (type === 'select' && !options.length) errors[`fields.${i}.options`] = 'Добавете възможностите, по една на ред.';
        return { name: `f${i + 1}`, label, type, required: f?.required === true, hint: clean(f?.hint, 150), ...(options ? { options } : {}) };
      });
      fields.formSchema = JSON.stringify(out);
    }
    failIfErrors(errors);
    return fields;
  }

  async function list(request) {
    requireOperator(await requireSession(request));
    const rows = await store.list('services');
    return json({
      services: rows.map(publicService).sort((a, b) => a.serviceCategory.localeCompare(b.serviceCategory, 'bg') || a.serviceName.localeCompare(b.serviceName, 'bg')),
      categories: baseCatalog.map((c) => c.name),
      builtIn: baseCatalog.flatMap((c) => c.services.map((name) => ({ category: c.name, name, info: baseInfo(defaults[name], c) }))),
      personTypes: PERSON_TYPES, fieldTypes: FIELD_TYPES, statuses: STATUSES,
    });
  }

  async function create(request) {
    const operator = requireAdmin(await requireSession(request));
    const fields = readService(await readBody(request, 64 * 1024));
    const rows = await store.list('services');
    if (rows.some((s) => s.serviceName === fields.serviceName)) throw new HttpError(409, 'Вече има услуга с това име.', { serviceName: 'Името е заето.' });
    const at = nowIso();
    const s = { id: `SV-${crypto.randomUUID()}`, createdAt: at, updatedAt: at, requiresIdentity: 'Не', ...fields, serviceVersion: '1', updatedBy: operator.fullName || operator.id };
    await store.create('services', s);
    cache = null;
    return json({ service: publicService(s) }, 201);
  }

  async function update(request, id) {
    const operator = requireAdmin(await requireSession(request));
    const [s] = await store.find('services', 'id', id);
    if (!s) throw new HttpError(404, 'Услугата не е намерена.');
    const body = await readBody(request, 64 * 1024);
    const fields = readService(body, s);
    if (fields.serviceName !== s.serviceName && (await store.list('services')).some((x) => x.id !== id && x.serviceName === fields.serviceName)) {
      throw new HttpError(409, 'Вече има услуга с това име.', { serviceName: 'Името е заето.' });
    }
    const patch = { ...fields, updatedAt: nowIso(), updatedBy: operator.fullName || operator.id, serviceVersion: String(Number(s.serviceVersion || 1) + 1) };
    await store.update('services', id, patch);
    cache = null;
    return json({ service: publicService({ ...s, ...patch }) });
  }

  const routes = [
    ['GET', /^\/api\/admin\/services$/, list],
    ['POST', /^\/api\/admin\/services$/, create],
    ['PATCH', /^\/api\/admin\/services\/([\w-]{1,60})$/, update],
  ];
  return {
    catalog,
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
