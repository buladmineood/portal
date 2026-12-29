// Конструктор на услуги: администраторът добавя услуга, кой може да я заявява и какви полета попълва клиентът.
// Каталогът за клиента е основният от catalog.js плюс публикуваните услуги; „Скрита“ скрива и услуга от основния.
// Основните услуги се внасят в таблицата като обикновени записи (importBuiltIn); внесените не идват повече от catalog.js.
import { HttpError } from './errors.js';
import { parseAmount } from './blanki.js';
import { clean } from './validate.js';
import { FORM_KINDS, PREFILL, readFormDefinition } from './formdef.js';
import { CHUNK_OFFICES, combined, DAILY_CHECKS, diff, isTable, officeChoices, officesOf, requesterHeaders, snapshot } from './iisda.js';

const IMPORT_KEY = 'catalog';
const IMPORT_CHUNK = 10;

// Адрес за търсачките: латиница по Закона за транслитерацията, малки букви и тирета.
const TRANSLIT = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p',
  р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sht', ъ: 'a', ь: 'y', ю: 'yu', я: 'ya',
};
export function slugify(text) {
  return String(text || '').toLowerCase().replace(/[а-яѝ]/g, (c) => TRANSLIT[c] ?? (c === 'ѝ' ? 'i' : ''))
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/, '');
}
export const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
// Наличност: „Временно спряна“ се вижда, но не се заявява; „Не се предлага“ не излиза в каталога,
// а пряката връзка към нея казва, че услугата вече не се предлага.
export const AVAILABILITY = ['', 'Временно спряна', 'Не се предлага'];

export const PERSON_TYPES = ['Физическо лице', 'Юридическо лице'];
export const FIELD_TYPES = { text: 'Кратък текст', textarea: 'Дълъг текст', date: 'Дата', number: 'Число', select: 'Избор от списък' };
const STATUSES = ['Чернова', 'Публикувана', 'Скрита'];
const MAX_FIELDS = 20;
const MAX_VARIANTS = 30; // с няколко администрации всяка има свои варианти
const MAX_PACKAGE = 20; // услуги в един пакет (например издирване на наследство)
const CACHE_MS = 60 * 1000;
// Полета, които не се събират през конструктора: ЕГН се иска само през профила, с маскиране и запис в историята.
const FORBIDDEN_LABEL = /(егн|лнч|единен граждански|парола|pin|пин|cvv|карта)/i; // старият вид полета; ЕГН има свой вид във формуляра

const parse = (text, fallback) => {
  try { return JSON.parse(text || '') ?? fallback; } catch { return fallback; }
};

const cents = (v) => (v === '' || v === null || v === undefined || !/^\d+$/.test(String(v)) ? null : Number(v));

// formSchema пази или стария списък от полета (масив), или формуляр със секции ({ sections }).
function readSchema(text) {
  const value = parse(text, []);
  if (Array.isArray(value)) return { fields: value, form: null };
  return value && Array.isArray(value.sections) ? { fields: [], form: value } : { fields: [], form: null };
}

export function serviceInfo(s) {
  const schemaValue = readSchema(s.formSchema);
  return {
    description: s.description || '',
    outcome: s.outcome || '',
    personTypes: parse(s.personTypes, PERSON_TYPES),
    requiresIdentity: s.requiresIdentity === 'Да',
    fields: schemaValue.fields,
    form: schemaValue.form,
    availability: AVAILABILITY.includes(s.availability) ? s.availability : '',
    availabilityNote: s.availabilityNote || '',
    slug: s.slug || '',
    seoTitle: s.seoTitle || '',
    seoDescription: s.seoDescription || '',
    checklist: String(s.checklist || '').split('\n').map((l) => l.trim()).filter(Boolean),
    feeCents: cents(s.defaultFeeCents),
    stateFeeCents: cents(s.stateFeeCents),
    stateFeeNote: s.stateFeeNote || '',
    stateFeeSource: s.stateFeeSource || '',
    variants: parse(s.variants, []),
    packageItems: parse(s.packageItems, []),
    // Услуга с много администрации: клиентът избира от списъка (GET /api/catalog/offices).
    officeCount: (() => { const l = parse(s.iisda, null); return isTable(l) ? l.count || 0 : 0; })(),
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

// imported: основните услуги, вече внесени в таблицата. Те идват само от записите (изтрита = изтрита).
export function mergeCatalog(base, rows, defaults = {}, imported = []) {
  const done = new Set(imported);
  const catalog = base.map((c) => ({ ...c, services: c.services.filter((name) => !done.has(name)) }));
  const info = {};
  const tables = {};
  for (const c of catalog) {
    for (const name of c.services) {
      const entry = baseInfo(defaults[name], c);
      if (entry) info[name] = entry;
    }
  }
  // При две копия с едно име важи последно промененото: обработва се последно.
  const ordered = [...rows].sort((a, b) => Number(a.serviceVersion || 1) - Number(b.serviceVersion || 1) || String(a.updatedAt || '').localeCompare(String(b.updatedAt || '')));
  for (const s of ordered) {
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
    const entry = serviceInfo(s);
    // Връзката с регистъра (номер на администрация, вид услуга) е само за служителите.
    entry.variants = entry.variants.map(({ batch, tier, ...v }) => v);
    info[s.serviceName] = entry;
    const link = parse(s.iisda, null);
    if (isTable(link)) tables[s.serviceName] = link.table;
  }
  return { catalog: catalog.filter((c) => c.services.length), info, tables };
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
  const {
    store, now, nowIso, json, readBody, requireSession, requireOperator, requireAdmin, failIfErrors, baseCatalog, baseInfo: defaults = {},
    baseForms = {}, serviceForms = {}, presets = {}, categories: categoryStore, settings, iisda, notifyAdmins,
  } = deps;
  let cache = null;

  // Кои основни услуги вече са внесени като записи.
  const importedNames = async () => {
    if (!settings) return [];
    const v = await settings.read(IMPORT_KEY).catch(() => ({}));
    return Array.isArray(v.imported) ? v.imported : [];
  };

  async function catalog() {
    if (cache && now().getTime() - cache.at < CACHE_MS) return cache.value;
    let rows = [];
    let imported = [];
    try {
      rows = await store.list('services');
      imported = await importedNames();
    } catch (err) {
      // Без таблицата (или при грешка в нея) клиентите пак виждат основния каталог.
      console.error('services unavailable', err.message);
      imported = [];
    }
    const categoryRows = categoryStore ? await categoryStore.rows() : [];
    const value = decorate(mergeCatalog(baseCatalog, rows, defaults, imported), categoryRows);
    cache = { at: now().getTime(), value };
    return value;
  }

  const publicService = (s) => ({
    id: s.id, serviceName: s.serviceName, serviceCategory: s.serviceCategory, serviceStatus: s.serviceStatus,
    serviceVersion: Number(s.serviceVersion || 1), updatedAt: s.updatedAt, updatedBy: s.updatedBy, ...serviceInfo(s),
    iisdaLink: parse(s.iisda, null),
  });

  // Категориите от таблицата „Категории“ дават описание, икона, подредба и адрес; скритата изчезва с услугите си.
  // Името на категорията не се сменя (по него се проверяват заявките), а се показва label.
  function decorate({ catalog: list, info, tables = {} }, categoryRows) {
    const byName = new Map(categoryRows.map((c) => [c.originalName || c.categoryName, c]));
    const out = [];
    list.forEach((c, i) => {
      const row = byName.get(c.name);
      if (row?.categoryStatus === 'Скрита') return;
      out.push({
        ...c,
        label: row?.categoryName || c.name,
        description: row?.description || c.description || '',
        icon: row?.icon || '',
        slug: row?.slug || slugify(c.name),
        seoTitle: row?.seoTitle || '',
        seoDescription: row?.seoDescription || '',
        order: row?.sortOrder !== undefined && row?.sortOrder !== '' ? Number(row.sortOrder) : 100 + i,
      });
    });
    // Нови категории без услуги не се показват; с услуги идват от mergeCatalog.
    out.sort((a, b) => a.order - b.order);
    for (const c of out) {
      const used = new Set();
      for (const name of c.services) {
        const entry = info[name] || (info[name] = baseInfo({}, c));
        let slug = entry.slug || slugify(name);
        while (used.has(slug)) slug = `${slug}-2`;
        used.add(slug);
        entry.slug = slug;
      }
    }
    return { catalog: out, info, tables };
  }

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
        // От Административния регистър: коя администрация и коя скорост, за да се обновява при промяна.
        const batch = /^\d{10}$/.test(String(v?.batch || '')) ? String(v.batch) : '';
        const tier = batch && ['normal', 'fast', 'express'].includes(v?.tier) ? v.tier : '';
        return { label, feeCents: amount('fee', 'fee'), stateFeeCents: amount('stateFee', 'stateFee'), days, ...(batch ? { batch, tier } : {}) };
      });
      if (new Set(out.map((v) => v.label)).size !== out.length) errors.variants = 'Вариантите трябва да са с различни имена.';
      fields.variants = JSON.stringify(out);
    }
    if (body.packageItems !== undefined) {
      // Пакет: клиентът отбелязва кои от тези услуги му трябват и кои документи вече има.
      const list = Array.isArray(body.packageItems) ? body.packageItems : [];
      if (list.length > MAX_PACKAGE) errors.packageItems = `До ${MAX_PACKAGE} услуги в пакет.`;
      const out = list.slice(0, MAX_PACKAGE).map((v, i) => {
        const label = clean(v?.label, 120);
        if (!label) errors[`packageItems.${i}.label`] = 'Напишете какво включва.';
        const amount = (key) => {
          if (v?.[key] === undefined || v[key] === '' || v[key] === null) return null;
          const c = parseAmount(String(v[key]));
          if (c === null) errors[`packageItems.${i}.${key}`] = 'Напишете сума, например 20,00.';
          return c;
        };
        const days = v?.days === undefined || v.days === '' || v.days === null ? null : Number(v.days);
        if (days !== null && !(Number.isInteger(days) && days >= 0 && days <= 365)) errors[`packageItems.${i}.days`] = 'От 0 до 365 дни.';
        return { label, note: clean(v?.note, 200), feeCents: amount('fee'), stateFeeCents: amount('stateFee'), days };
      });
      if (new Set(out.map((v) => v.label.toLowerCase())).size !== out.length) errors.packageItems = 'Услугите в пакета трябва да са с различни имена.';
      fields.packageItems = out.length ? JSON.stringify(out) : '';
    }
    if (body.legalDays !== undefined) {
      const n = body.legalDays === '' ? '' : Number(body.legalDays);
      if (n !== '' && !(Number.isInteger(n) && n >= 0 && n <= 365)) errors.legalDays = 'От 0 до 365 дни.';
      fields.legalDays = n === '' ? '' : String(n);
    }
    if (body.availability !== undefined) {
      if (!AVAILABILITY.includes(body.availability)) errors.availability = 'Изберете наличност.';
      fields.availability = AVAILABILITY.includes(body.availability) ? body.availability : '';
    }
    if (body.availabilityNote !== undefined) fields.availabilityNote = clean(body.availabilityNote, 250);
    if (body.slug !== undefined) {
      const slug = clean(body.slug, 80).toLowerCase();
      if (slug && !SLUG.test(slug)) errors.slug = 'Само малки латински букви, цифри и тирета, например skitsa-na-imot.';
      fields.slug = slug;
    }
    if (body.seoTitle !== undefined) fields.seoTitle = clean(body.seoTitle, 120);
    if (body.seoDescription !== undefined) fields.seoDescription = clean(body.seoDescription, 320);
    if (body.form !== undefined) {
      if (body.form === null) fields.formSchema = '[]';
      else {
        const { definition, errors: formErrors } = readFormDefinition(body.form, fields.serviceName);
        Object.assign(errors, formErrors);
        fields.formSchema = JSON.stringify(definition);
        if (fields.formSchema.length > 60000) errors.form = 'Формулярът е твърде голям.';
      }
    }
    if (body.fields !== undefined && body.form === undefined) {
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
    const done = new Set(await importedNames());
    const requester = settings ? requesterHeaders((await settings.get()).company).missing : [];
    return json({
      services: rows.map(publicService).sort((a, b) => a.serviceCategory.localeCompare(b.serviceCategory, 'bg') || a.serviceName.localeCompare(b.serviceName, 'bg')),
      categories: baseCatalog.map((c) => c.name),
      // Основните услуги, които още не са внесени в таблицата.
      builtIn: baseCatalog.flatMap((c) => c.services.filter((name) => !done.has(name)).map((name) => ({
        category: c.name, name, info: baseInfo(defaults[name], c), form: baseForms[serviceForms[name]] || null, slug: slugify(name),
      }))),
      imported: done.size,
      duplicates: duplicates(rows).length,
      personTypes: PERSON_TYPES, fieldTypes: FIELD_TYPES, statuses: STATUSES,
      formKinds: FORM_KINDS, prefill: PREFILL, presets, availability: AVAILABILITY,
      iisda: iisda ? { requesterMissing: requester } : null,
    });
  }

  // Връзка с Административния регистър: { number, batch } свързва, null я маха.
  async function readLink(body, current) {
    if (body.iisda === undefined) return {};
    if (body.iisda === null || body.iisda === '') return { iisda: '' };
    if (!iisda) throw new HttpError(503, 'Връзката с Административния регистър не е настроена.');
    const old = parse(current?.iisda, null);
    const number = Number(body.iisda.number);
    const wanted = (Array.isArray(body.iisda.batches) ? body.iisda.batches : [body.iisda.batch]).map((b) => String(b || '').padStart(10, '0'));
    const had = isTable(old) ? (await iisda.readTable(old.table)).map((r) => r.b) : officesOf(old).map((o) => o.batch);
    if (old && old.number === number && wanted.length === had.length && wanted.every((b) => had.includes(b))) return {};
    const stages = Array.isArray(body.iisda.stages) ? body.iisda.stages.map((x) => String(x)) : [];
    const { record } = await iisda.link(number, wanted, { stages });
    return { iisda: JSON.stringify(record) };
  }

  // Изборът на клиента при услуга с много администрации: администрацията и скоростта, с таксата и срока от таблицата.
  async function officeList(serviceName) {
    const { tables } = await catalog();
    if (!iisda || !tables[serviceName]) return null;
    return officeChoices(await iisda.readTable(tables[serviceName]));
  }
  async function officeChoice(serviceName, batch, tier) {
    const list = await officeList(serviceName);
    const office = list?.find((o) => o.batch === String(batch || ''));
    const t = office?.tiers.find((x) => x.tier === (tier || 'normal'));
    return office && t ? { name: office.name, tier: t.tier, stateFeeCents: t.stateFeeCents, days: t.days } : null;
  }
  async function catalogOffices(request) {
    const name = clean(new URL(request.url).searchParams.get('service'), 100);
    const offices = await officeList(name);
    if (!offices) throw new HttpError(404, 'Услугата няма списък с администрации.');
    return json({ offices }, 200, { 'cache-control': 'public, max-age=300' });
  }

  async function create(request) {
    const operator = requireAdmin(await requireSession(request));
    const body = await readBody(request, 64 * 1024);
    const fields = readService(body);
    const rows = await store.list('services');
    if (rows.some((s) => s.serviceName === fields.serviceName)) throw new HttpError(409, 'Вече има услуга с това име.', { serviceName: 'Името е заето.' });
    const at = nowIso();
    const s = { id: `SV-${crypto.randomUUID()}`, createdAt: at, updatedAt: at, requiresIdentity: 'Не', ...fields, ...(await readLink(body)), serviceVersion: '1', updatedBy: operator.fullName || operator.id };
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
    const patch = { ...fields, ...(await readLink(body, s)), updatedAt: nowIso(), updatedBy: operator.fullName || operator.id, serviceVersion: String(Number(s.serviceVersion || 1) + 1) };
    await store.update('services', id, patch);
    cache = null;
    return json({ service: publicService({ ...s, ...patch }) });
  }

  // Изтриване на запис. За основна услуга, която още не е внесена, това я връща към вида от основния каталог.
  async function remove(request, id) {
    requireAdmin(await requireSession(request));
    const [s] = await store.find('services', 'id', id);
    if (!s) throw new HttpError(404, 'Услугата не е намерена.');
    await store.remove('services', id);
    cache = null;
    const done = new Set(await importedNames());
    return json({ ok: true, builtIn: !done.has(s.serviceName) && baseCatalog.some((c) => c.services.includes(s.serviceName)) });
  }

  // Внасяне на основните услуги от catalog.js като обикновени записи: на части, за да се побере в една заявка.
  // Запис, който вече е редактиран в портала, се пази, като само получава формуляра и адреса си.
  // Две услуги с едно име не са допустими (create го отказва), а при едновременно внасяне можеха да се появят.
  // Остава записът с най-новата промяна (по версия и дата); заявките сочат услугата по име, не по запис.
  function duplicates(rows) {
    const byName = new Map();
    for (const r of rows) byName.set(r.serviceName, [...(byName.get(r.serviceName) || []), r]);
    const extra = [];
    for (const group of byName.values()) {
      if (group.length < 2) continue;
      group.sort((a, b) => Number(b.serviceVersion || 1) - Number(a.serviceVersion || 1) || String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
      extra.push(...group.slice(1));
    }
    return extra;
  }

  async function importBuiltIn(request) {
    const operator = requireAdmin(await requireSession(request));
    if (!settings) throw new HttpError(503, 'Настройките не са налични.');
    let rows = await store.list('services');
    const extra = duplicates(rows);
    if (extra.length) {
      const batch = extra.slice(0, IMPORT_CHUNK * 2);
      for (const r of batch) await store.remove('services', r.id);
      cache = null;
      return json({ imported: 0, removed: batch.length, remaining: extra.length - batch.length + 1 });
    }
    const state = await settings.read(IMPORT_KEY).catch(() => ({}));
    const imported = Array.isArray(state.imported) ? state.imported : [];
    const done = new Set(imported);
    const all = baseCatalog.flatMap((c) => c.services.map((name) => ({ c, name })));
    const pending = all.filter((x) => !done.has(x.name));
    if (!pending.length) return json({ imported: 0, removed: 0, remaining: 0, total: all.length });
    // Друго внасяне тече в момента (друг раздел или администратор): изчакваме го.
    if (state.lockUntil && Date.parse(state.lockUntil) > now().getTime()) return json({ imported: 0, busy: true, remaining: pending.length, total: all.length });
    await settings.save(IMPORT_KEY, { ...state, imported, lockUntil: new Date(now().getTime() + 60 * 1000).toISOString() }, operator);
    const at = nowIso();
    const by = operator.fullName || operator.id;
    const chunk = pending.slice(0, IMPORT_CHUNK);
    const str = (v) => (v === undefined || v === null ? '' : String(v));
    for (const { c, name } of chunk) {
      const baseForm = baseForms[serviceForms[name]];
      const formSchema = baseForm ? JSON.stringify(readFormDefinition(baseForm, name).definition) : '[]';
      // Постоянен номер на записа: при второ внасяне същата услуга се намира, а не се създава отново.
      const fixedId = `SV-base-${slugify(name)}`;
      const row = rows.find((r) => r.serviceName === name) || (await store.find('services', 'id', fixedId))[0];
      if (row) {
        const patch = {};
        const current = readSchema(row.formSchema);
        if (!current.form && !current.fields.length && baseForm) patch.formSchema = formSchema;
        if (!row.slug) patch.slug = slugify(name);
        if (Object.keys(patch).length) await store.update('services', row.id, { ...patch, updatedAt: at, updatedBy: by });
      } else {
        const e = defaults[name] || {};
        await store.create('services', {
          id: fixedId, createdAt: at, updatedAt: at, serviceName: name, serviceCategory: c.name,
          description: e.description || '', outcome: e.outcome || '',
          personTypes: JSON.stringify(c.companyOnly ? ['Юридическо лице'] : PERSON_TYPES), requiresIdentity: c.requiresIdentity ? 'Да' : 'Не',
          formSchema, checklist: (e.checklist || []).join('\n'), defaultFeeCents: str(e.feeCents), legalDays: str(e.legalDays),
          stateFeeCents: str(e.stateFeeCents), stateFeeNote: e.stateFeeNote || '', stateFeeSource: e.stateFeeSource || '',
          variants: JSON.stringify(e.variants || []), keywords: e.keywords || '', featured: e.featured ? 'Да' : 'Не',
          availability: '', availabilityNote: '', slug: slugify(name), seoTitle: '', seoDescription: '',
          serviceVersion: '1', serviceStatus: 'Публикувана', updatedBy: by,
        });
      }
      imported.push(name);
    }
    await settings.save(IMPORT_KEY, { imported, importedAt: at, lockUntil: '' }, operator);
    cache = null;
    return json({ imported: chunk.length, removed: 0, remaining: pending.length - chunk.length, total: all.length });
  }

  // --- Административен регистър ---

  const needIisda = () => { if (!iisda) throw new HttpError(503, 'Връзката с Административния регистър не е настроена.'); };
  async function iisdaSearch(request) {
    requireOperator(await requireSession(request));
    needIisda();
    const q = new URL(request.url).searchParams.get('q') || '';
    const requester = settings ? requesterHeaders((await settings.get()).company).missing : [];
    return json({ ...(await iisda.search(q)), requesterMissing: requester });
  }
  // Страницата „Адм. регистър“: състоянието на връзката и всички свързани услуги.
  async function iisdaStatus(request) {
    requireOperator(await requireSession(request));
    needIisda();
    const company = settings ? (await settings.get()).company : {};
    const idx = await iisda.index().catch(() => null);
    const rows = await store.list('services');
    return json({
      index: idx ? { at: idx.at, count: idx.items.length } : null,
      requesterMissing: requesterHeaders(company).missing,
      notifyEmail: company.notifyEmail || '',
      linked: rows.map((s) => ({ s, link: parse(s.iisda, null) })).filter((x) => x.link?.number).map(({ s, link }) => ({
        id: s.id, serviceName: s.serviceName, serviceCategory: s.serviceCategory, number: link.number, batchName: isTable(link) ? link.batchName : officesOf(link).map((o) => o.batchName).join(', '),
        name: link.snapshot?.name || '', checkedAt: link.checkedAt, change: link.change, url: link.url,
      })).sort((a, b) => (b.change ? 1 : 0) - (a.change ? 1 : 0) || a.serviceName.localeCompare(b.serviceName, 'bg')),
    });
  }

  async function iisdaService(request, number) {
    requireOperator(await requireSession(request));
    needIisda();
    return json(await iisda.service(number));
  }
  async function iisdaDetails(request, number, batch) {
    requireOperator(await requireSession(request));
    needIisda();
    const { details, suggestion } = await iisda.link(number, batch);
    return json({ details, suggestion });
  }
  // Няколко администрации наведнъж: таксите на всяка и общото предложение (по един избор за всяка).
  async function iisdaCompare(request, number) {
    requireOperator(await requireSession(request));
    needIisda();
    const params = new URL(request.url).searchParams;
    const batches = String(params.get('batches') || '').split(',').filter(Boolean);
    // Много администрации: таксите се зареждат на части, само кратките редове.
    if (params.get('rows') === '1') {
      if (!batches.length || batches.length > CHUNK_OFFICES) throw new HttpError(422, `По 1 до ${CHUNK_OFFICES} администрации наведнъж.`);
      const rows = await iisda.officeRows(number, batches.map((b) => String(b).padStart(10, '0')));
      const found = rows.filter((r) => !r.missing);
      return json({ rows: found, missing: rows.filter((r) => r.missing).map((r) => r.b), stage: found.length ? await iisda.stageRows(number, found) : '' });
    }
    const { offices, suggestion } = await iisda.link(number, batches);
    return json({ offices, suggestion });
  }

  // Промяна, открита при нощната проверка: „приемете“ обновява таксите и срока по регистъра, „пренебрегнете“ само я отбелязва.
  async function iisdaResolve(request, id) {
    const operator = requireAdmin(await requireSession(request));
    needIisda();
    const [s] = await store.find('services', 'id', id);
    if (!s) throw new HttpError(404, 'Услугата не е намерена.');
    const link = parse(s.iisda, null);
    if (!link?.number) throw new HttpError(422, 'Услугата не е свързана с Административния регистър.');
    const body = await readBody(request);
    if (isTable(link)) return json({ service: await resolveTable(s, link, body.apply === true, operator) });
    const found = await Promise.all(officesOf(link).map((o) => iisda.details(o.batch, link.number).catch((err) => { if (err.status === 502) throw err; return null; })));
    const fresh = found.filter(Boolean);
    const patch = { updatedAt: nowIso(), updatedBy: operator.fullName || operator.id };
    if (!fresh.length) {
      // Заличена услуга: остава в каталога, но вече без връзка; администраторът решава дали да я спре.
      patch.iisda = '';
    } else {
      // Администрация, която вече не предоставя услугата, отпада от връзката.
      const record = iisda.linkRecord(fresh);
      patch.iisda = JSON.stringify(record);
      if (body.apply === true) {
        const suggestion = combined(fresh);
        if (suggestion.stateFeeCents !== null) patch.stateFeeCents = String(suggestion.stateFeeCents);
        if (suggestion.stateFeeNote) patch.stateFeeNote = suggestion.stateFeeNote;
        if (suggestion.legalDays !== null) patch.legalDays = String(suggestion.legalDays);
        const variants = parse(s.variants, []);
        if (variants.length) {
          for (const v of variants) {
            const match = suggestion.variants.find((x) => (v.batch && x.batch === v.batch && x.tier === v.tier) || (!v.batch && x.label.toLowerCase() === String(v.label).toLowerCase()));
            if (match) { v.stateFeeCents = match.stateFeeCents; if (match.days !== null) v.days = match.days; }
          }
          patch.variants = JSON.stringify(variants);
        } else if (suggestion.variants.length) {
          patch.variants = JSON.stringify(suggestion.variants.map((v) => ({ label: v.label, feeCents: null, stateFeeCents: v.stateFeeCents, days: v.days, batch: v.batch, tier: v.tier })));
        }
        patch.serviceVersion = String(Number(s.serviceVersion || 1) + 1);
      }
    }
    await store.update('services', id, patch);
    cache = null;
    return json({ service: publicService({ ...s, ...patch }) });
  }

  // Таблица с много администрации: „Приемете“ взима новите такси на променените, „Пренебрегнете“ запомня новото без да мени таксите.
  async function resolveTable(s, link, apply, operator) {
    const rows = await iisda.readTable(link.table);
    // До 40 наведнъж (ограничението на заявките навън); останалите — със следващото натискане.
    const changed = rows.filter((r) => r.c).slice(0, 40);
    const fresh = await iisda.officeRows(link.number, changed.map((r) => r.b), { fresh: true });
    const byBatch = new Map(fresh.map((r) => [r.b, r]));
    const next = [];
    for (const r of rows) {
      if (!r.c || !changed.includes(r)) { next.push(r); continue; }
      const now2 = byBatch.get(r.b);
      if (!now2 || now2.missing) continue; // вече не я предоставя
      next.push(apply ? now2 : { ...r, s: now2.s, c: undefined });
    }
    const patch = { updatedAt: nowIso(), updatedBy: operator.fullName || operator.id };
    if (!next.length) patch.iisda = '';
    else {
      await iisda.saveTable(link.table, next);
      const left = next.filter((r) => r.c).flatMap((r) => r.c.map((c) => ({ ...c, label: `${r.n}: ${c.label}` })));
      patch.iisda = JSON.stringify({ ...link, count: next.length, batchName: `${next.length} администрации`, change: left.length ? { at: link.change?.at || now().toISOString(), changes: left.slice(0, 30), total: left.length } : null, checkedAt: now().toISOString() });
      if (apply) patch.serviceVersion = String(Number(s.serviceVersion || 1) + 1);
    }
    await store.update('services', s.id, patch);
    cache = null;
    return publicService({ ...s, ...patch });
  }

  // Нощна проверка на част от таблицата: от мястото, до което стигнахме миналата нощ.
  async function checkTable(s, link, budget, changed) {
    const rows = await iisda.readTable(link.table);
    if (!rows.length) return 0;
    const count = Math.min(budget, rows.length);
    const start = (link.cursor || 0) % rows.length;
    const pick = Array.from({ length: count }, (_, i) => (start + i) % rows.length);
    const fresh = await iisda.officeRows(link.number, pick.map((i) => rows[i].b), { fresh: true });
    const found = [];
    pick.forEach((i, k) => {
      const r = rows[i];
      const now2 = fresh[k];
      const changes = diff(r.s, now2 && !now2.missing ? now2.s : null);
      const before = JSON.stringify(r.c || null);
      r.c = changes.length ? changes : undefined;
      if (changes.length && before !== JSON.stringify(changes)) found.push(...changes.map((c) => ({ ...c, label: `${r.n}: ${c.label}` })));
    });
    await iisda.saveTable(link.table, rows);
    const all = rows.filter((r) => r.c).flatMap((r) => r.c.map((c) => ({ ...c, label: `${r.n}: ${c.label}` })));
    const next = { ...link, cursor: (start + count) % rows.length, checkedAt: now().toISOString() };
    next.change = all.length ? { at: found.length ? now().toISOString() : link.change?.at || now().toISOString(), changes: all.slice(0, 30), total: all.length } : null;
    if (found.length) changed.push({ name: s.serviceName, changes: found });
    await store.update('services', s.id, { iisda: JSON.stringify(next) });
    return count;
  }

  // Всяка нощ: списъкът с услугите на регистъра (веднъж седмично) и проверка на свързаните услуги, по няколко на нощ.
  async function iisdaDaily() {
    const summary = { iisdaChecked: 0, iisdaChanged: 0, iisdaErrors: 0 };
    if (!iisda) return summary;
    try {
      const idx = await iisda.index();
      if (!idx || now().getTime() - idx.at > iisda.INDEX_MAX_AGE) summary.iisdaIndex = (await iisda.refreshIndex()).count;
    } catch (err) {
      summary.iisdaErrors++;
      console.error('iisda index failed', err.message);
    }
    const linked = (await store.list('services')).map((s) => ({ s, link: parse(s.iisda, null) })).filter((x) => x.link?.number && (isTable(x.link) || officesOf(x.link).length));
    linked.sort((a, b) => String(a.link.checkedAt || '').localeCompare(String(b.link.checkedAt || '')));
    const changed = [];
    let budget = DAILY_CHECKS;
    for (const { s, link } of linked) {
      if (isTable(link)) {
        // Голямата таблица взима остатъка от нощта (поне 10), останалото продължава утре.
        if (budget < 10) continue;
        try {
          budget -= await checkTable(s, link, budget, changed);
          summary.iisdaChecked++;
        } catch (err) {
          summary.iisdaErrors++;
          console.error('iisda table check failed', s.id, err.message);
        }
        continue;
      }
      const offices = officesOf(link);
      if (offices.length > budget) break;
      budget -= offices.length;
      try {
        const changes = [];
        for (const o of offices) {
          const d = await iisda.details(o.batch, link.number);
          // При няколко администрации се казва за коя е промяната.
          for (const c of diff(o.snapshot, d ? snapshot(d) : null)) changes.push(offices.length > 1 ? { ...c, label: `${o.batchName}: ${c.label}` } : c);
        }
        const next = { ...link, checkedAt: now().toISOString() };
        if (!changes.length) next.change = null;
        else if (JSON.stringify(link.change?.changes) !== JSON.stringify(changes)) {
          next.change = { at: now().toISOString(), changes };
          changed.push({ name: s.serviceName, changes });
        }
        await store.update('services', s.id, { iisda: JSON.stringify(next) });
        summary.iisdaChecked++;
      } catch (err) {
        summary.iisdaErrors++;
        console.error('iisda check failed', s.id, err.message);
      }
    }
    summary.iisdaChanged = changed.length;
    if (changed.length && notifyAdmins) {
      await notifyAdmins('Промени в Административния регистър', {
        title: 'Промени по услуги от каталога',
        paragraphs: ['При нощната проверка в Административния регистър (ИИСДА) открихме промени по свързани услуги. Прегледайте ги в портала и решете дали да обновите таксите и срока.'],
        details: changed.flatMap((c) => c.changes.map((x) => [`${c.name}: ${x.label}`, `${x.from} → ${x.to}`])).slice(0, 30),
        action: { label: 'Отворете услугите', path: '/admin.html#/services' },
      });
    }
    if (summary.iisdaChecked) cache = null;
    return summary;
  }

  const routes = [
    ['DELETE', /^\/api\/admin\/services\/([\w-]{1,60})$/, remove],
    ['GET', /^\/api\/admin\/services$/, list],
    ['POST', /^\/api\/admin\/services$/, create],
    ['POST', /^\/api\/admin\/services\/import-built-in$/, importBuiltIn],
    ['POST', /^\/api\/admin\/services\/([\w-]{1,60})\/iisda$/, iisdaResolve],
    ['PATCH', /^\/api\/admin\/services\/([\w-]{1,60})$/, update],
    ['GET', /^\/api\/admin\/iisda\/search$/, iisdaSearch],
    ['GET', /^\/api\/catalog\/offices$/, catalogOffices],
    ['GET', /^\/api\/admin\/iisda\/status$/, iisdaStatus],
    ['GET', /^\/api\/admin\/iisda\/services\/(\d{1,9})$/, iisdaService],
    ['GET', /^\/api\/admin\/iisda\/services\/(\d{1,9})\/compare$/, iisdaCompare],
    ['GET', /^\/api\/admin\/iisda\/services\/(\d{1,9})\/(\d{1,10})$/, iisdaDetails],
  ];
  return {
    catalog,
    iisdaDaily,
    clearCache: () => { cache = null; },
    officeChoice,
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
