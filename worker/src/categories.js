// Категории на услугите: администраторът дава описание, икона, подредба, адрес и SEO,
// скрива категория или добавя нова. Основните категории идват от catalog.js и не се изтриват.
import { HttpError } from './errors.js';
import { clean } from './validate.js';
import { SLUG, slugify } from './services.js';

export const CATEGORY_ICONS = ['doc', 'building', 'scale', 'handshake', 'car', 'monitor', 'stamp', 'briefcase', 'shield', 'users', 'inbox', 'grid'];
const STATUSES = ['Видима', 'Скрита'];
const CACHE_MS = 60 * 1000;

export function createCategories(deps) {
  const { store, now, nowIso, json, readBody, requireSession, requireOperator, requireAdmin, failIfErrors, baseCatalog } = deps;
  let cache = null;
  let onChange = () => {};

  async function rows() {
    if (cache && now().getTime() - cache.at < CACHE_MS) return cache.value;
    let value = [];
    try {
      value = await store.list('categories');
    } catch (err) {
      console.error('categories unavailable', err.message);
    }
    cache = { at: now().getTime(), value };
    return value;
  }
  const changed = () => { cache = null; onChange(); };

  function read(body, current = {}) {
    const errors = {};
    const out = {};
    const name = body.categoryName !== undefined ? clean(body.categoryName, 100) : current.categoryName;
    if (!name) errors.categoryName = 'Напишете име на категорията.';
    out.categoryName = name;
    if (body.description !== undefined) out.description = clean(body.description, 600, { multiline: true });
    if (body.icon !== undefined) {
      if (body.icon && !CATEGORY_ICONS.includes(body.icon)) errors.icon = 'Изберете икона.';
      out.icon = CATEGORY_ICONS.includes(body.icon) ? body.icon : '';
    }
    if (body.sortOrder !== undefined) {
      const n = body.sortOrder === '' ? '' : Number(body.sortOrder);
      if (n !== '' && !(Number.isInteger(n) && n >= 0 && n <= 999)) errors.sortOrder = 'Число от 0 до 999.';
      out.sortOrder = n === '' ? '' : String(n);
    }
    if (body.slug !== undefined) {
      const slug = clean(body.slug, 80).toLowerCase();
      if (slug && !SLUG.test(slug)) errors.slug = 'Само малки латински букви, цифри и тирета.';
      out.slug = slug;
    }
    if (body.seoTitle !== undefined) out.seoTitle = clean(body.seoTitle, 120);
    if (body.seoDescription !== undefined) out.seoDescription = clean(body.seoDescription, 320);
    if (body.categoryStatus !== undefined) {
      if (!STATUSES.includes(body.categoryStatus)) errors.categoryStatus = 'Изберете състояние.';
      out.categoryStatus = body.categoryStatus;
    }
    failIfErrors(errors);
    return out;
  }

  // Всички категории: основните (с или без запис) и новите от таблицата.
  async function list(request) {
    requireOperator(await requireSession(request));
    const all = await rows();
    const byOriginal = new Map(all.filter((r) => r.originalName).map((r) => [r.originalName, r]));
    const items = baseCatalog.map((c, i) => {
      const r = byOriginal.get(c.name);
      return { builtIn: true, originalName: c.name, services: c.services.length, ...(r || {}), categoryName: r?.categoryName || c.name, defaultSlug: slugify(c.name), defaultOrder: 100 + i };
    });
    for (const r of all.filter((x) => !x.originalName)) items.push({ builtIn: false, ...r, defaultSlug: slugify(r.categoryName), defaultOrder: 200 });
    return json({ categories: items, icons: CATEGORY_ICONS, statuses: STATUSES });
  }

  async function create(request) {
    const operator = requireAdmin(await requireSession(request));
    const body = await readBody(request);
    const originalName = clean(body.originalName, 100);
    if (originalName && !baseCatalog.some((c) => c.name === originalName)) throw new HttpError(422, 'Няма такава основна категория.');
    const all = await rows();
    if (originalName && all.some((r) => r.originalName === originalName)) throw new HttpError(409, 'Категорията вече има запис.');
    const fields = read(body);
    if (!originalName && (baseCatalog.some((c) => c.name === fields.categoryName) || all.some((r) => (r.originalName || r.categoryName) === fields.categoryName))) {
      throw new HttpError(409, 'Вече има категория с това име.', { categoryName: 'Името е заето.' });
    }
    const at = nowIso();
    const record = { id: `CT-${crypto.randomUUID()}`, createdAt: at, updatedAt: at, originalName, categoryStatus: 'Видима', ...fields, updatedBy: operator.fullName || operator.id };
    await store.create('categories', record);
    changed();
    return json({ category: record }, 201);
  }

  async function update(request, id) {
    const operator = requireAdmin(await requireSession(request));
    const [row] = await store.find('categories', 'id', id);
    if (!row) throw new HttpError(404, 'Категорията не е намерена.');
    const fields = read(await readBody(request), row);
    // Името на нова категория е и вътрешното ѝ име: при смяна услугите ѝ трябва да се преместят ръчно.
    if (!row.originalName && fields.categoryName !== row.categoryName) throw new HttpError(422, 'Името на нова категория не се сменя. Създайте нова и преместете услугите.', { categoryName: 'Не се сменя.' });
    const patch = { ...fields, updatedAt: nowIso(), updatedBy: operator.fullName || operator.id };
    await store.update('categories', id, patch);
    changed();
    return json({ category: { ...row, ...patch } });
  }

  async function remove(request, id) {
    requireAdmin(await requireSession(request));
    const [row] = await store.find('categories', 'id', id);
    if (!row) throw new HttpError(404, 'Категорията не е намерена.');
    await store.remove('categories', id);
    changed();
    return json({ ok: true });
  }

  const routes = [
    ['GET', /^\/api\/admin\/categories$/, list],
    ['POST', /^\/api\/admin\/categories$/, create],
    ['PATCH', /^\/api\/admin\/categories\/([\w-]{1,60})$/, update],
    ['DELETE', /^\/api\/admin\/categories\/([\w-]{1,60})$/, remove],
  ];
  return {
    rows,
    setOnChange(fn) { onChange = fn; },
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
