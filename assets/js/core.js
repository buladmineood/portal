// Целият текст влиза в страницата през textContent, никога като HTML,
// за да не може въведеното от клиент да се изпълни при оператор.
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else if (key === 'value') el.value = value;
    else if (key === 'checked' || key === 'selected' || key === 'disabled' || key === 'required' || key === 'hidden') el[key] = !!value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat(Infinity)) {
    if (child === undefined || child === null || child === false) continue;
    el.append(child);
  }
  return el;
}

export class ApiError extends Error {
  constructor(status, message, fields) {
    super(message);
    this.status = status;
    this.fields = fields || {};
  }
}

export async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'Няма връзка със сървъра. Проверете интернета и опитайте отново.');
  }
  const isJson = (res.headers.get('content-type') || '').includes('application/json');
  const data = isJson ? await res.json() : null;
  if (!res.ok) {
    throw new ApiError(res.status, data?.error?.message || 'Услугата временно не е достъпна. Опитайте отново след малко.', data?.error?.fields);
  }
  return data;
}

const dateFormat = new Intl.DateTimeFormat('bg-BG', { day: '2-digit', month: '2-digit', year: 'numeric' });
const timeFormat = new Intl.DateTimeFormat('bg-BG', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const parse = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? null : d; };
export const formatDate = (iso) => { const d = parse(iso); return d ? dateFormat.format(d) : ''; };
export const formatTime = (iso) => { const d = parse(iso); return d ? timeFormat.format(d) : ''; };

export const statusPill = (status) => h('span', { class: 'pill', 'data-status': status }, status);

export const TRACK = ['Нова', 'Уточняване', 'Подготвена', 'Подадена', 'Проследява се', 'Получена'];
export function tracker(status) {
  if (status === 'Отказана') return statusPill(status);
  const current = TRACK.indexOf(status);
  return h('ol', { class: 'stages', 'aria-label': `Етап ${current + 1} от ${TRACK.length}: ${status}` }, TRACK.map((stage, i) => {
    const done = i < current;
    return h('li', { class: done ? 'is-done' : i === current ? 'is-current' : '', 'aria-current': i === current ? 'step' : null },
      h('span', { class: 'stages__bar', 'aria-hidden': 'true' }),
      h('span', { class: 'stages__label' }, h('span', { class: 'stages__dot', 'aria-hidden': 'true' }, done ? icon('tick', 14) : String(i + 1)), stage));
  }));
}

// Инициали за кръгчето до името: първите букви на първите две думи, без кавички и знаци.
export const initials = (name) => String(name || '').split(/\s+/)
  .map((w) => w.match(/[\p{L}\p{N}]/u)?.[0]).filter(Boolean).slice(0, 2).join('').toLocaleUpperCase('bg') || '·';

// Двата полумесеца от марката. Маските имат свои имена, защото на една страница може да има няколко.
let crescentCount = 0;
export function crescents(className) {
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs, ...kids) => {
    const node = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    node.append(...kids);
    return node;
  };
  const id = `cr${++crescentCount}`;
  const mask = (suffix, cx, cy, r) => el('mask', { id: id + suffix }, el('rect', { width: 660, height: 600, fill: 'white' }), el('circle', { cx, cy, r, fill: 'black' }));
  return el('svg', { class: `crescents ${className || ''}`, viewBox: '0 0 660 600', 'aria-hidden': 'true', focusable: 'false' },
    el('defs', {}, mask('g', 370, 210, 290), mask('n', 348, 222, 340)),
    el('circle', { class: 'crescents__navy', cx: 330, cy: 250, r: 350, mask: `url(#${id}n)` }),
    el('circle', { class: 'crescents__gold', cx: 330, cy: 250, r: 300, mask: `url(#${id}g)` }));
}

// Логото на портала. На светъл фон е тъмносиньо, а при тъмна тема се сменя с бялото.
export const portalLogo = ({ onDark = false, className = '' } = {}) => (onDark
  ? h('img', { class: `portal-logo ${className}`, src: '/assets/img/portal-logo-light.svg', alt: 'Портал БУЛАДМИН', width: 233, height: 32 })
  : [h('img', { class: `portal-logo portal-logo--light ${className}`, src: '/assets/img/portal-logo.svg', alt: 'Портал БУЛАДМИН', width: 262, height: 36 }),
    h('img', { class: `portal-logo portal-logo--dark ${className}`, src: '/assets/img/portal-logo-light.svg', alt: 'Портал БУЛАДМИН', width: 262, height: 36 })]);

// --- Кореспонденция по заявката ---

const dayFormat = new Intl.DateTimeFormat('bg-BG', { day: 'numeric', month: 'long', year: 'numeric' });
const clockFormat = new Intl.DateTimeFormat('bg-BG', { hour: '2-digit', minute: '2-digit' });
const EVENT_ICON = { ok: 'tick', warn: 'alert', doc: 'doc', info: 'dot' };

function eventKind(action) {
  if (/^(Приет|Приета|Потвърден|Подписан|Получено плащане|Заявката е създадена|Оценка)/.test(action)) return 'ok';
  if (/^(Нужна корекция|Отказана|Срокът|Отменен|Отменена)/.test(action)) return 'warn';
  if (/документ/i.test(action)) return 'doc';
  return 'info';
}
const eventText = (e) => (e.fromStatus || e.toStatus ? `${e.action}: ${[e.fromStatus, e.toStatus].filter(Boolean).join(' → ')}` : e.action);

// Съобщенията са балончета, а събитията (статус, документи, плащане) са кратки редове между тях.
// Своите съобщения са вдясно: за клиента това са неговите, за служителя тези на БУЛАДМИН.
export function thread(events, { viewer = 'client', selfName = '' } = {}) {
  const items = [];
  let day = '';
  for (const e of events) {
    const at = parse(e.occurredAt);
    const dayLabel = at ? dayFormat.format(at) : '';
    if (dayLabel && dayLabel !== day) {
      day = dayLabel;
      items.push(h('li', { class: 'thread__day' }, h('span', {}, dayLabel)));
    }
    const time = () => h('time', { datetime: e.occurredAt, title: formatTime(e.occurredAt) }, at ? clockFormat.format(at) : '');
    if (e.visibility === 'Вътрешно') {
      items.push(h('li', { class: 'thread__note' },
        h('div', { class: 'thread__note-head' }, icon('lock', 16), h('span', {}, e.action === 'Вътрешна бележка' ? 'Вътрешна бележка · клиентът не я вижда' : `${eventText(e)} · само за служители`),
          h('span', { class: 'thread__note-meta' }, `${e.actorName} · `, time())),
        e.message && h('p', {}, e.message)));
      continue;
    }
    const kind = eventKind(e.action || '');
    const line = () => h('li', { class: `thread__event thread__event--${kind}` }, icon(EVENT_ICON[kind], 18), h('span', {}, eventText(e)), time());
    if (!e.message || e.actorType === 'Система') {
      items.push(line());
      continue;
    }
    if (e.action && e.action !== 'Съобщение') items.push(line());
    const fromClient = e.actorType === 'Клиент';
    const right = viewer === 'client' ? fromClient : !fromClient;
    const self = viewer === 'client' ? fromClient : e.actorName === selfName;
    const role = viewer === 'client' ? (fromClient || e.actorName === 'БУЛАДМИН' ? '' : 'БУЛАДМИН') : (fromClient ? 'клиент' : 'до клиента');
    items.push(h('li', { class: `thread__msg ${right ? 'is-right' : 'is-left'} ${fromClient ? 'is-client' : 'is-staff'}` },
      !right && h('span', { class: 'thread__avatar', 'aria-hidden': 'true' }, initials(e.actorName)),
      h('div', { class: 'thread__body' },
        h('div', { class: 'thread__meta' }, h('strong', {}, self ? 'Вие' : e.actorName), role ? ` · ${role} · ` : ' · ', time()),
        h('p', { class: 'thread__bubble' }, e.message))));
  }
  return h('ol', { class: 'thread' }, items);
}

// Излиза от услугата и отива в id.buladmin.eu, където човекът избира дали да излезе и от общия профил.
async function logout() {
  const { next } = await api('/auth/logout', { method: 'POST' }).catch(() => ({ next: '/' }));
  location.href = next;
}

export function brandHeader({ tag, user } = {}) {
  const right = h('div', { class: 'user' },
    user && h('span', { class: 'user__name' }, user),
    window.baTheme?.button('icon-btn'),
    user && h('button', {
      class: 'btn btn--ghost btn--small', type: 'button',
      onclick: logout,
    }, 'Изход'));
  return h('header', { class: 'site-header' },
    h('div', { class: 'wrap site-header__inner' },
      h('a', { class: 'brand', href: '/' }, portalLogo(), tag && h('span', { class: 'brand__tag' }, tag)),
      right));
}

export function showError(container, message) {
  container.replaceChildren(h('div', { class: 'alert alert--error', role: 'alert' }, message));
}

// Изписва грешките под съответните полета; връща false, ако някое поле няма къде да покаже грешката си.
export function showFieldErrors(form, fields) {
  form.querySelectorAll('.field__error').forEach((el) => el.remove());
  form.querySelectorAll('[aria-invalid]').forEach((el) => el.removeAttribute('aria-invalid'));
  let first = null;
  for (const [name, message] of Object.entries(fields || {})) {
    const input = form.elements[name];
    const target = input instanceof RadioNodeList ? input[0] : input;
    if (!target) continue;
    const id = `err-${name}`;
    target.setAttribute('aria-invalid', 'true');
    target.setAttribute('aria-describedby', id);
    (target.closest('.field') || target.parentElement).append(h('div', { class: 'field__error', id }, message));
    first ??= target;
  }
  first?.focus();
}

export function field({ name, label, hint, type = 'text', value = '', required = false, autocomplete, inputmode, maxlength, placeholder, wrapClass }) {
  const id = `f-${name}`;
  return h('div', { class: `field ${wrapClass || ''}` },
    h('label', { for: id }, label, hint && h('span', { class: 'field__hint' }, ` (${hint})`)),
    h('input', { id, name, type, value, required, autocomplete, inputmode, maxlength, placeholder }));
}

// Телефон, имейл и адрес. Третият елемент е блокът с адреса; заглавието му се сменя за фирми.
export function contactFields(values = {}) {
  return [
    field({ name: 'phone', label: 'Телефон', type: 'tel', value: values.phone, required: true, autocomplete: 'tel', placeholder: '+359 888 123 456', maxlength: 30 }),
    field({ name: 'contactEmail', label: 'Имейл за контакт', type: 'email', value: values.contactEmail, required: true, autocomplete: 'email', maxlength: 200 }),
    addressFields(values),
  ];
}

// --- Адрес: области, общини, населени места и пощенски кодове ---

let placesPromise;
const lower = (s) => String(s || '').toLocaleLowerCase('bg');

// Справочникът се зарежда веднъж, при първото поле за адрес (около 45 KB).
export function loadPlaces() {
  placesPromise ??= fetch('/assets/data/places.json')
    .then((res) => res.json())
    .then((raw) => {
      const municipalities = raw.municipalities.map(([name, r]) => ({ name, region: raw.regions[r] }));
      const places = raw.places.map(([name, m, codes]) => ({
        name, key: lower(name), municipality: municipalities[m].name, region: municipalities[m].region, codes,
      }));
      const collator = new Intl.Collator('bg');
      return {
        regions: [...raw.regions].sort(collator.compare),
        municipalitiesOf: (region) => municipalities.filter((m) => m.region === region).map((m) => m.name).sort(collator.compare),
        places,
      };
    })
    .catch(() => null);
  return placesPromise;
}

// Достъпно падащо меню с предложения (роля combobox), управляемо и с клавиатура.
function combobox(input, { search, render, onPick }) {
  const list = h('ul', { class: 'combo__list', role: 'listbox', id: `${input.id}-list`, hidden: true });
  let items = [];
  let active = -1;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', list.id);
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('autocomplete', 'off');

  const close = () => {
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    active = -1;
  };
  const highlight = (index) => {
    active = index;
    [...list.children].forEach((li, i) => li.setAttribute('aria-selected', String(i === index)));
    if (index >= 0) {
      input.setAttribute('aria-activedescendant', list.children[index].id);
      list.children[index].scrollIntoView({ block: 'nearest' });
    }
  };
  const pick = (item) => {
    onPick(item);
    close();
  };
  let latest = 0;
  const update = async () => {
    // При бързо писане по-старо търсене може да завърши след по-новото; показва се само последното.
    const mine = ++latest;
    const found = await search(input.value.trim());
    if (mine !== latest) return;
    items = found;
    if (!items.length) return close();
    list.replaceChildren(...items.map((item, i) => {
      const li = h('li', { role: 'option', id: `${list.id}-${i}`, 'aria-selected': 'false' }, render(item));
      li.addEventListener('mousedown', (event) => {
        event.preventDefault();
        pick(item);
      });
      return li;
    }));
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    active = -1;
  };
  input.addEventListener('input', update);
  input.addEventListener('focus', () => { if (input.value.trim()) update(); });
  input.addEventListener('blur', () => setTimeout(close, 120));
  input.addEventListener('keydown', (event) => {
    if (list.hidden) {
      if (event.key === 'ArrowDown') update();
      return;
    }
    if (event.key === 'ArrowDown') { event.preventDefault(); highlight(Math.min(active + 1, items.length - 1)); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); highlight(Math.max(active - 1, 0)); }
    else if (event.key === 'Enter' && active >= 0) { event.preventDefault(); pick(items[active]); }
    else if (event.key === 'Escape') close();
  });
  return list;
}

const placeLine = (p) => [p.municipality !== p.name ? `общ. ${p.municipality}` : '', `обл. ${p.region}`].filter(Boolean).join(', ');

export function addressFields(values = {}, { legend = 'Адрес' } = {}) {
  const option = (value, label = value) => h('option', { value }, label);
  const region = h('select', { id: 'f-region', name: 'region' }, option('', 'Изберете област'), values.region && option(values.region));
  const municipality = h('select', { id: 'f-municipality', name: 'municipality' }, option('', 'Изберете община'), values.municipality && option(values.municipality));
  region.value = values.region || '';
  municipality.value = values.municipality || '';
  const city = h('input', { id: 'f-city', name: 'city', type: 'text', value: values.city, maxlength: 100, placeholder: 'Започнете да пишете, например Пловдив' });
  const postal = h('input', { id: 'f-postalCode', name: 'postalCode', type: 'text', inputmode: 'numeric', maxlength: 4, value: values.postalCode, placeholder: '4 цифри' });
  const street = h('input', { id: 'f-address', name: 'address', type: 'text', value: values.address, maxlength: 200, autocomplete: 'street-address', placeholder: 'Улица, номер, вход, етаж, апартамент' });
  let data = null;

  function fillMunicipalities(keep) {
    const names = data && region.value ? data.municipalitiesOf(region.value) : [];
    municipality.replaceChildren(option('', region.value ? 'Изберете община' : 'Първо изберете област'), ...names.map((n) => option(n)));
    municipality.value = names.includes(keep) ? keep : '';
  }
  function choosePlace(place, code) {
    city.value = place.name;
    region.value = place.region;
    fillMunicipalities(place.municipality);
    postal.value = code || (place.codes.includes(postal.value) ? postal.value : place.codes[0]);
    city.dispatchEvent(new Event('input', { bubbles: true }));
  }

  loadPlaces().then((loaded) => {
    data = loaded;
    if (!data) return; // без справочника полетата остават обикновени текстови полета
    const current = region.value;
    region.replaceChildren(option('', 'Изберете област'), ...data.regions.map((r) => option(r)));
    region.value = data.regions.includes(current) ? current : '';
    fillMunicipalities(values.municipality);
  });
  region.addEventListener('change', () => fillMunicipalities(municipality.value));

  const cityList = combobox(city, {
    search: async (q) => {
      const loaded = data || await loadPlaces();
      if (!loaded || q.length < 2) return [];
      const key = lower(q);
      // Търси се в цялата страна; местата в избраната община и област излизат първи.
      const rank = (p) => (p.key.startsWith(key) ? 0 : 4)
        + (municipality.value && p.municipality === municipality.value ? 0 : 1)
        + (region.value && p.region === region.value ? 0 : 1);
      return loaded.places
        .filter((p) => p.key.includes(key))
        .map((p, i) => ({ p, score: rank(p), i }))
        .sort((a, b) => a.score - b.score || a.i - b.i)
        .slice(0, 8)
        .map(({ p }) => p);
    },
    render: (p) => [h('strong', {}, p.name), h('span', { class: 'combo__sub' }, `${placeLine(p)} · ПК ${p.codes[0]}`)],
    onPick: (p) => choosePlace(p),
  });
  const postalList = combobox(postal, {
    search: async (q) => {
      const loaded = data || await loadPlaces();
      if (!loaded || !/^\d{1,4}$/.test(q)) return [];
      return loaded.places.filter((p) => p.codes.some((c) => c.startsWith(q))).slice(0, 8);
    },
    render: (p) => [h('strong', {}, `${p.codes.find((c) => c.startsWith(postal.value.trim())) || p.codes[0]} ${p.name}`), h('span', { class: 'combo__sub' }, placeLine(p))],
    onPick: (p) => choosePlace(p, p.codes.find((c) => c.startsWith(postal.value.trim()))),
  });
  postal.addEventListener('input', () => { postal.value = postal.value.replace(/\D/g, '').slice(0, 4); });

  const wrap = (id, label, control, extra, cls = '') => h('div', { class: `field ${cls}` },
    h('label', { for: id }, label), h('div', { class: 'combo' }, control, extra));
  return h('fieldset', { class: 'field full address' },
    h('legend', {}, legend),
    h('div', { class: 'form__grid' },
      wrap('f-city', 'Населено място', city, cityList, 'full'),
      wrap('f-region', 'Област', region),
      wrap('f-municipality', 'Община', municipality),
      wrap('f-postalCode', 'Пощенски код', postal, postalList),
      wrap('f-address', 'Улица и номер', street, null, 'full')),
    h('p', { class: 'small muted' }, 'Изберете населеното място от списъка: областта, общината и пощенският код се попълват сами.'));
}

// Качване на файл като суров поток; името се подава отделно, защото може да е на кирилица.
export async function uploadFile(path, file) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': file.type || 'application/octet-stream', 'x-file-name': encodeURIComponent(file.name) },
      body: file,
    });
  } catch {
    throw new ApiError(0, 'Няма връзка със сървъра. Проверете интернета и опитайте отново.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.error?.message || 'Файлът не беше качен. Опитайте отново.');
  return data;
}

export const formatSize = (bytes) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

// --- Търговски регистър и БУЛСТАТ ---

// Същата проверка на контролните цифри като в сървъра, за да не се правят справки с грешен ЕИК.
export function isValidEik(eik) {
  if (!/^(\d{9}|\d{13})$/.test(eik)) return false;
  const d = [...eik].map(Number);
  const check = (weights, offset = 0) => weights.reduce((sum, w, i) => sum + w * d[i + offset], 0) % 11;
  let ninth = check([1, 2, 3, 4, 5, 6, 7, 8]);
  if (ninth === 10) ninth = check([3, 4, 5, 6, 7, 8, 9, 10]) % 10;
  if (ninth !== d[8]) return false;
  if (eik.length === 9) return true;
  let last = check([2, 7, 3, 5], 8);
  if (last === 10) last = check([4, 9, 5, 7], 8) % 10;
  return last === d[12];
}

const registerResults = new Map();
export function lookupRegisters(eik) {
  if (!registerResults.has(eik)) {
    registerResults.set(eik, api(`/registers/${eik}`).catch((err) => {
      registerResults.delete(eik);
      throw err;
    }));
  }
  return registerResults.get(eik);
}

// „ИВАН ПЕТРОВ ИВАНОВ“ -> „Иван Петров Иванов“; смесено изписване остава както е.
const titleCase = (s) => (s === s.toLocaleUpperCase('bg')
  ? s.toLocaleLowerCase('bg').replace(/(^|[\s-])(\p{L})/gu, (_, sep, ch) => sep + ch.toLocaleUpperCase('bg'))
  : s);

const FILL_LABELS = {
  companyName: 'наименование', representative: 'представляващ', representativeRole: 'длъжност', city: 'населено място',
  region: 'област', municipality: 'община', postalCode: 'пощенски код', address: 'улица и номер', legalForm: 'правна форма',
};

// Вписва стойност в поле. Без overwrite попълва само празно поле; вече въведено различно остава в kept.
export function fillField(el, value, { overwrite = false, filled, kept }) {
  if (!el || el.disabled || !value || el.value === value) return;
  if (el.value.trim() && !overwrite) {
    kept.push(FILL_LABELS[el.name.split('.').pop()] || el.name);
    return;
  }
  el.value = value;
  el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  filled.push(FILL_LABELS[el.name.split('.').pop()] || el.name);
}

// Попълва полетата на фирмата и адреса на седалището. Областта и общината се вземат от справочника по населено място и п.к.
// Връща { filled, kept }: попълнените полета и онези, които потребителят вече е въвел различно.
export async function fillFromRegister(form, summary, { overwrite = false } = {}) {
  const result = { filled: [], kept: [] };
  const set = (name, value) => fillField(form.elements[name], value, { overwrite, ...result });
  set('companyName', summary.name);
  const rep = summary.representatives[0];
  if (rep) {
    const keptBefore = result.kept.length;
    set('representative', titleCase(rep.name));
    // Длъжността е на човека от регистъра: не се вписва до име, което потребителят е въвел различно.
    if (result.kept.length === keptBefore) set('representativeRole', rep.role);
  }
  const a = summary.address;
  if (!a) return result;
  set('city', a.city);
  set('address', a.street);
  const places = await loadPlaces();
  const key = lower(a.city);
  const place = places?.places.find((p) => p.key === key && a.postalCode && p.codes.includes(a.postalCode))
    || places?.places.find((p) => p.key === key && (!a.region || p.region === a.region));
  set('postalCode', a.postalCode || place?.codes[0]);
  const { region, municipality } = form.elements;
  if (place && region && !region.disabled && (overwrite || !region.value || region.value === place.region)) {
    if (region.value !== place.region) {
      region.value = place.region;
      region.dispatchEvent(new Event('change')); // зарежда общините на областта
      result.filled.push(FILL_LABELS.region);
    }
    set('municipality', place.municipality);
  } else if (place && region?.value) {
    result.kept.push(FILL_LABELS.region);
  }
  return result;
}

const joinLabels = (labels) => [...new Set(labels)].join(', ');

// Справка под полето за ЕИК. Щом ЕИК е валиден, данните от регистрите се извличат и autoFill попълва празните полета.
// autoFill(summary, { overwrite }) връща { filled, kept }; при kept се предлага замяна и на въведеното от потребителя.
export function registerLookup(input, { autoFill } = {}) {
  const box = h('div', { class: 'register-hint', 'aria-live': 'polite' });
  const note = (text) => box.replaceChildren(h('p', { class: 'small muted' }, text));
  let current = input.value.trim(); // вече запазен ЕИК не се проверява при всяко отваряне
  let timer;

  function fillStatus(filled, kept, summary) {
    const parts = [];
    if (filled.length) parts.push(h('span', { class: 'small' }, `Попълнено от регистъра: ${joinLabels(filled)}. Проверете данните, преди да запазите.`));
    if (kept.length) {
      const replace = h('button', {
        type: 'button', class: 'link-btn small',
        onclick: async () => {
          const again = await autoFill(summary, { overwrite: true });
          replace.parentElement.replaceWith(fillStatus([...filled, ...again.filled], [], summary));
        },
      }, 'Заменете с данните от регистъра');
      parts.push(h('span', { class: 'small' }, `Различно от регистъра, оставено както сте го въвели: ${joinLabels(kept)}. `, replace));
    }
    return h('div', { class: 'register-hint__fill' }, parts);
  }

  async function check() {
    const eik = input.value.trim();
    if (eik === current) return;
    current = eik;
    box.replaceChildren();
    if (!isValidEik(eik)) return;
    note('Извличаме данните от Търговския регистър и БУЛСТАТ…');
    try {
      const { summary, complete } = await lookupRegisters(eik);
      if (current !== eik) return;
      if (!summary) {
        note(complete ? 'Няма партида с този ЕИК в Търговския регистър и няма субект с този код в регистър БУЛСТАТ. Проверете цифрите.' : 'Регистрите не отговарят в момента. Попълнете данните ръчно.');
        return;
      }
      const warn = summary.active === false;
      const { filled, kept } = autoFill ? await autoFill(summary, { overwrite: false }) : { filled: [], kept: [] };
      if (current !== eik) return;
      box.replaceChildren(h('div', { class: `register-hint__card${warn ? ' is-warn' : ''}` },
        icon(warn ? 'alert' : 'check', 18),
        h('div', { class: 'register-hint__text' },
          h('strong', {}, summary.name),
          h('span', { class: 'small muted' }, `${summary.status} · ${summary.source}`),
          (filled.length || kept.length) && fillStatus(filled, kept, summary))));
    } catch (err) {
      if (current === eik) note(err.message);
    }
  }
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(check, 500);
  });
  input.addEventListener('blur', check);
  return box;
}

const nameSearches = new Map();
export function searchRegisters(name) {
  const key = name.toLocaleLowerCase('bg');
  if (!nameSearches.has(key)) {
    nameSearches.set(key, api(`/registers/search?name=${encodeURIComponent(name)}`).catch((err) => {
      nameSearches.delete(key);
      throw err;
    }));
  }
  return nameSearches.get(key);
}

// Без ЕИК: по въведеното наименование се предлагат съвпаденията от Търговския регистър и БУЛСТАТ.
// Изборът вписва наименованието и ЕИК, а справката по ЕИК попълва останалото.
const NAME_SUGGESTIONS = 6;
export function registerNameSearch(nameInput, eikInput) {
  const box = h('div', { class: 'register-hint', 'aria-live': 'polite' });
  let current = '';
  let timer;
  async function search() {
    const name = nameInput.value.trim();
    if (name === current) return;
    current = name;
    box.replaceChildren();
    if (eikInput.value.trim() || name.replace(/[^\p{L}\p{N}]/gu, '').length < 3) return;
    try {
      const { tradeRegister, bulstat } = await searchRegisters(name);
      if (current !== name || eikInput.value.trim()) return;
      const seen = new Set();
      const items = [
        ...(tradeRegister.items || []).map((x) => ({ ...x, code: 'ЕИК' })),
        ...(bulstat.items || []).map((x) => ({ ...x, code: 'код по БУЛСТАТ' })),
      ]
        .filter((x) => x.eik && !seen.has(x.eik) && seen.add(x.eik)).slice(0, NAME_SUGGESTIONS);
      if (!items.length) return;
      const total = (tradeRegister.total || 0) + (bulstat.total || 0);
      box.replaceChildren(h('div', { class: 'register-suggest' },
        h('p', { class: 'small muted' }, 'Намерени в регистрите: изберете, за да попълним ЕИК/код по БУЛСТАТ и данните.'),
        h('ul', { class: 'register-suggest__list' }, items.map((x) => h('li', {},
          h('button', {
            type: 'button', class: 'register-suggest__item',
            onclick: () => {
              nameInput.value = x.name;
              eikInput.value = x.eik;
              current = x.name;
              box.replaceChildren();
              eikInput.dispatchEvent(new Event('input', { bubbles: true }));
              eikInput.dispatchEvent(new Event('blur'));
            },
          }, h('span', {}, x.name), h('span', { class: 'small muted' }, `${x.code} ${x.eik}`))))),
        total > items.length && h('p', { class: 'small muted' }, `Показани са първите ${items.length} от ${total}. Уточнете наименованието.`)));
    } catch {
      box.replaceChildren(); // търсенето е помощ: при грешка формата остава за ръчно попълване
    }
  }
  nameInput.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(search, 700);
  });
  eikInput.addEventListener('input', () => {
    if (eikInput.value.trim()) box.replaceChildren();
  });
  return box;
}

// Полетата за самоличност, общи за регистрация, профил и редакция от оператор.
export function identityFields(kind, c = {}) {
  const identityHint = (masked) => (masked ? 'празно: без промяна' : 'за някои услуги е задължително');
  if (kind === 'company') {
    const eik = field({ name: 'eik', label: 'ЕИК/БУЛСТАТ', value: c.eik, inputmode: 'numeric', maxlength: 13, placeholder: '9 или 13 цифри' });
    const eikInput = eik.querySelector('input');
    eik.append(registerLookup(eikInput, { autoFill: (summary, options) => fillFromRegister(eikInput.form, summary, options) }));
    const companyName = field({
      name: 'companyName', label: 'Наименование на фирмата', hint: 'без ЕИК: потърсете по наименование',
      value: c.companyName, autocomplete: 'organization', maxlength: 200, wrapClass: 'full',
    });
    companyName.append(registerNameSearch(companyName.querySelector('input'), eikInput));
    return h('div', { class: 'form__grid', 'data-kind': 'company' },
      companyName,
      eik,
      field({ name: 'vatNumber', label: 'ДДС номер', hint: 'ако има', value: c.vatNumber, maxlength: 12, placeholder: 'BG123456789' }),
      field({ name: 'representative', label: 'Представляващ', value: c.representative, maxlength: 160 }),
      field({ name: 'representativeRole', label: 'Длъжност', hint: 'например управител', value: c.representativeRole, maxlength: 100 }),
      field({
        name: 'representativeEgn', label: 'ЕГН или ЛНЧ на представляващия', hint: identityHint(c.representativeEgnMasked),
        inputmode: 'numeric', autocomplete: 'off', maxlength: 10, placeholder: c.representativeEgnMasked || '10 цифри', wrapClass: 'full',
      }),
      field({ name: 'correspondenceAddress', label: 'Адрес за кореспонденция', hint: 'ако е различен', value: c.correspondenceAddress, maxlength: 200, wrapClass: 'full' }),
      field({ name: 'contactPerson', label: 'Лице за контакт', hint: 'ако е различно', value: c.contactPerson, maxlength: 160, wrapClass: 'full' }));
  }
  return h('div', { class: 'form__grid', 'data-kind': 'individual' },
    field({ name: 'firstName', label: 'Име', value: c.firstName, autocomplete: 'given-name', maxlength: 80 }),
    field({ name: 'middleName', label: 'Презиме', hint: 'по желание', value: c.middleName, autocomplete: 'additional-name', maxlength: 80 }),
    field({ name: 'lastName', label: 'Фамилия', value: c.lastName, autocomplete: 'family-name', maxlength: 80 }),
    field({
      name: 'egn', label: 'ЕГН или ЛНЧ', hint: identityHint(c.egnMasked),
      inputmode: 'numeric', autocomplete: 'off', maxlength: 10, placeholder: c.egnMasked || '10 цифри',
    }));
}

export const loginLabel = (c) => {
  return `профила в БУЛАДМИН (${c.loginEmail})`;
};

// Имейлът, паролата и защитата на входа се управляват на едно място за всички услуги.
export const profileCard = () => h('div', { class: 'card stack-tight' },
  h('h2', { class: 'card__title' }, 'Вход и сигурност'),
  h('p', { class: 'small' }, 'Влизате с профила си в БУЛАДМИН. Имейлът, паролата, начините за вход и кодът от телефона се управляват там.'),
  h('div', {}, h('a', { class: 'btn btn--ghost btn--small', href: 'https://id.buladmin.eu/profil/' }, 'Отворете профила си в БУЛАДМИН')));

export const formValues = (form) => Object.fromEntries(new FormData(form).entries());

export function footer() {
  return h('footer', { class: 'site-footer' },
    h('div', { class: 'wrap' },
      h('span', {}, '© 2026 БУЛАДМИН'),
      h('span', {},
        h('a', { href: 'mailto:call@buladmin.eu' }, 'call@buladmin.eu'), ' · ',
        h('a', { href: '/privacy.html' }, 'Лични данни'), ' · ',
        h('a', { href: 'https://booking.buladmin.eu/' }, 'Запазете час'), ' · ',
        h('a', { href: 'https://www.buladmin.eu/' }, 'buladmin.eu'))));
}

// Монтира обща рамка на страницата и връща контейнера за съдържание.
export function mount({ tag, user }) {
  const main = h('main', { id: 'main' });
  document.body.replaceChildren(brandHeader({ tag, user }), main, footer());
  return main;
}

// --- Икони ---

const ICONS = {
  home: 'M3 11l9-8 9 8M5 9.5V21h5v-6h4v6h5V9.5',
  inbox: 'M3 13l3-9h12l3 9M3 13v7h18v-7M3 13h5l2 3h4l2-3h5',
  users: 'M16 20v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 20v-1a4 4 0 0 0-3-3.8M16 3.2a4 4 0 0 1 0 7.6',
  check: 'M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10M9 12l2 2 4-4',
  team: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 21a8 8 0 0 1 16 0M18 8h4M20 6v4',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 21a8 8 0 0 1 16 0',
  plus: 'M12 5v14M5 12h14',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  doc: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h6',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16M21 21l-4.3-4.3',
  phone: 'M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3 19.5 19.5 0 0 1-6-6 19.8 19.8 0 0 1-3-8.7A2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2',
  mail: 'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2M22 6l-10 7L2 6',
  clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20M12 6v6l4 2',
  alert: 'M12 9v4M12 17h.01M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  menu: 'M4 7h16M4 12h16M4 17h16',
  close: 'M18 6L6 18M6 6l12 12',
  refresh: 'M21 12a9 9 0 1 1-2.6-6.4L21 8M21 3v5h-5',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  lock: 'M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2M7 11V7a5 5 0 0 1 10 0v4',
  back: 'M19 12H5M11 18l-6-6 6-6',
  copy: 'M9 9h11a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2zM5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1',
  send: 'M22 2L11 13M22 2l-7 20-4-9-9-4z',
  building: 'M3 21h18M5 21V7l7-4 7 4v14M9 9h1M14 9h1M9 13h1M14 13h1M9 17h1M14 17h1',
  scale: 'M12 3v18M7 21h10M5 7h14M5 7l-3 7a3.5 3.5 0 0 0 6 0zM19 7l-3 7a3.5 3.5 0 0 0 6 0z',
  handshake: 'M3 7l5-3 4 3 4-3 5 3v8l-9 6-9-6zM12 7l-4 4 2 2 3-2 4 4',
  car: 'M5 17h14M5 17a2 2 0 1 0 4 0M15 17a2 2 0 1 0 4 0M3 17v-5l2-6h14l2 6v5M3 12h18',
  monitor: 'M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2M8 21h8M12 17v4',
  stamp: 'M5 21h14M5 17h14v-3a2 2 0 0 0-2-2h-2l-1-3a3 3 0 1 0-4 0l-1 3H7a2 2 0 0 0-2 2z',
  briefcase: 'M4 7h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2M2 13h20',
  tick: 'M20 6L9 17l-5-5',
  dot: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6',
  upload: 'M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3',
  download: 'M12 4v12M7 11l5 5 5-5M4 20h16',
  chat: 'M4 5h16v11H8l-4 4z',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  tag: 'M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9zM7.5 7.5h.01',
  chevron: 'M6 9l6 6 6-6',
};

export function icon(name, size = 20) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICONS[name] || '');
  svg.append(path);
  return svg;
}

export const CATEGORY_ICONS = {
  'Документи': 'doc',
  'Имоти': 'building',
  'Наследства': 'scale',
  'Представителство': 'handshake',
  'Превозни средства': 'car',
  'Електронни услуги': 'monitor',
  'Регистрации и разрешения': 'stamp',
  'Обслужване на фирми': 'briefcase',
  'Фирмени декларации': 'stamp',
  'Търговски регистър': 'building',
};

// --- Кратки известия и потвърждения ---

let toastRegion;
export function toast(message, kind = 'ok') {
  if (!toastRegion?.isConnected) {
    toastRegion = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
    document.body.append(toastRegion);
  }
  const item = h('div', { class: `toast toast--${kind}` }, icon(kind === 'error' ? 'alert' : 'check', 18), h('span', {}, message));
  toastRegion.append(item);
  setTimeout(() => item.remove(), kind === 'error' ? 7000 : 4000);
}

export function confirmDialog({ title, text, confirmLabel = 'Потвърдете', danger = false }) {
  return new Promise((resolve) => {
    const finish = (value) => {
      dialog.close();
      dialog.remove();
      resolve(value);
    };
    const dialog = h('dialog', { class: 'dialog', 'aria-labelledby': 'dialog-title' },
      h('h2', { id: 'dialog-title' }, title),
      h('p', { class: 'muted' }, text),
      h('div', { class: 'row dialog__actions' },
        h('button', { class: 'btn btn--ghost', type: 'button', onclick: () => finish(false) }, 'Отказ'),
        h('button', { class: `btn ${danger ? 'btn--danger' : ''}`, type: 'button', onclick: () => finish(true) }, confirmLabel)));
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      finish(false);
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}

// Диалог с формуляр. Връща въведените стойности или null при отказ.
export function formDialog({ title, fields, submitLabel = 'Запазете', onSubmit }) {
  return new Promise((resolve) => {
    const alert = h('div', { 'aria-live': 'polite' });
    const close = (value) => {
      dialog.close();
      dialog.remove();
      resolve(value);
    };
    const form = h('form', { class: 'form', novalidate: true },
      h('h2', { id: 'dialog-title' }, title),
      fields,
      alert,
      h('div', { class: 'row dialog__actions' },
        h('button', { class: 'btn btn--ghost', type: 'button', onclick: () => close(null) }, 'Отказ'),
        h('button', { class: 'btn', type: 'submit' }, submitLabel)));
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const values = formValues(form);
      try {
        const result = onSubmit ? await onSubmit(values, form) : values;
        close(result ?? values);
      } catch (err) {
        showFieldErrors(form, err.fields);
        showError(alert, err.message);
      }
    });
    const dialog = h('dialog', { class: 'dialog', 'aria-labelledby': 'dialog-title' }, form);
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      close(null);
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}

export function copyButton(value, label = 'Копирайте') {
  return h('button', {
    class: 'icon-btn', type: 'button', title: label, 'aria-label': `${label}: ${value}`,
    onclick: async () => {
      try {
        await navigator.clipboard.writeText(value);
        toast('Копирано.');
      } catch {
        toast('Не успяхме да копираме. Маркирайте текста ръчно.', 'error');
      }
    },
  }, icon('copy', 16));
}

// --- Време и напредък ---

const relative = new Intl.RelativeTimeFormat('bg', { numeric: 'auto' });
export function timeAgo(iso) {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const minutes = Math.round((then - Date.now()) / 60000);
  if (Math.abs(minutes) < 60) return relative.format(minutes, 'minute');
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return relative.format(hours, 'hour');
  const days = Math.round(hours / 24);
  if (Math.abs(days) < 30) return relative.format(days, 'day');
  return formatDate(iso);
}

export function progress(status) {
  if (status === 'Отказана') return h('div', { class: 'progress progress--stopped', 'aria-hidden': 'true' }, h('span', { style: 'width:100%' }));
  const step = TRACK.indexOf(status) + 1;
  return h('div', { class: 'progress', 'aria-hidden': 'true' }, h('span', { style: `width:${Math.round((step / TRACK.length) * 100)}%` }));
}

export const emptyState = (iconName, title, text, action) => h('div', { class: 'empty' },
  h('span', { class: 'empty__icon' }, icon(iconName, 26)),
  h('h3', {}, title),
  text && h('p', { class: 'muted' }, text),
  action);

export const pageHead = (title, subtitle, ...actions) => h('header', { class: 'page-head' },
  h('div', { class: 'page-head__text' }, h('h1', {}, title), subtitle && h('p', { class: 'muted' }, subtitle)),
  actions.length > 0 && h('div', { class: 'row' }, actions));

// --- Рамка на приложението ---

export function mountShell({ tag, user, detail, nav, layout, menu, guest }) {
  if (layout === 'top') return mountTopShell({ user, detail, nav, menu, guest });
  const main = h('main', { class: 'app__main', id: 'main', tabindex: '-1' });
  main.addEventListener('input', markDirty);
  const navList = h('ul', { class: 'app__nav-list' });
  const liveText = h('span', {}, 'Обновява се автоматично');
  const live = h('div', { class: 'app__live', role: 'status' }, h('span', { class: 'live-dot', 'aria-hidden': 'true' }), liveText);
  const brand = () => h('a', { class: 'brand brand--light', href: '#/' }, portalLogo({ onDark: true }));
  const shell = h('div', { class: 'app' },
    h('header', { class: 'app__top' },
      brand(),
      h('div', { class: 'app__top-actions' },
        window.baTheme?.button('icon-btn icon-btn--light'),
        h('button', { class: 'icon-btn icon-btn--light', type: 'button', 'aria-label': 'Изход', title: 'Изход', onclick: logout }, icon('logout', 20)))),
    h('aside', { class: 'app__side' },
      h('div', { class: 'app__brand' }, brand(), tag && h('span', { class: 'app__tag' }, tag)),
      h('nav', { class: 'app__nav', 'aria-label': 'Основно меню' }, navList),
      crescents('app__crescents'),
      live,
      h('div', { class: 'app__user' },
        h('div', { class: 'app__user-text' }, h('strong', {}, user), detail && h('span', {}, detail)),
        h('div', { class: 'app__user-actions' },
          window.baTheme?.button('icon-btn icon-btn--light'),
          h('button', { class: 'icon-btn icon-btn--light', type: 'button', 'aria-label': 'Изход', title: 'Изход', onclick: logout }, icon('logout', 20))))),
    main);
  document.body.replaceChildren(shell);

  let badges = {};
  const currentPath = () => location.hash.replace(/^#/, '').split('?')[0] || '/';
  const countBadge = (count) => count > 0 && h('span', { class: 'badge', 'aria-label': `${count} чакащи` }, String(count));

  // На телефон се виждат до 5 бутона; останалите раздели са в „Още“.
  function openMore(items) {
    const close = () => {
      sheet.close();
      sheet.remove();
    };
    const sheet = h('dialog', { class: 'sheet', 'aria-label': 'Още раздели' },
      h('div', { class: 'sheet__head' },
        h('span', {}, 'Още'),
        h('button', { class: 'icon-btn icon-btn--light', type: 'button', 'aria-label': 'Затвори', onclick: close }, icon('close', 20))),
      h('ul', {}, items.map((item) => {
        const active = item.match.test(currentPath());
        return h('li', {}, h('a', { href: item.href, class: active ? 'is-active' : '', 'aria-current': active ? 'page' : null, onclick: close },
          icon(item.icon), h('span', {}, item.label), countBadge(badges[item.key])));
      })));
    sheet.addEventListener('click', (event) => {
      if (event.target === sheet) close();
    });
    sheet.addEventListener('cancel', (event) => {
      event.preventDefault();
      close();
    });
    document.body.append(sheet);
    sheet.showModal();
  }

  const render = () => {
    const path = currentPath();
    const items = nav();
    const secondary = items.length > 5 ? items.slice(4) : [];
    const rows = items.map((item) => {
      const active = item.match.test(path);
      return h('li', { class: secondary.includes(item) ? 'is-secondary' : '' }, h('a', { href: item.href, class: active ? 'is-active' : '', 'aria-current': active ? 'page' : null },
        icon(item.icon),
        h('span', { class: 'app__nav-label' }, item.label),
        countBadge(badges[item.key])));
    });
    if (secondary.length) {
      const waiting = secondary.reduce((sum, item) => sum + (badges[item.key] || 0), 0);
      rows.push(h('li', { class: 'app__nav-more' }, h('button', {
        type: 'button', class: secondary.some((item) => item.match.test(path)) ? 'is-active' : '', 'aria-haspopup': 'dialog',
        onclick: () => openMore(secondary),
      }, icon('menu'), h('span', {}, 'Още'), countBadge(waiting))));
    }
    navList.replaceChildren(...rows);
  };
  render();
  window.addEventListener('hashchange', render);
  return {
    main,
    render,
    setBadges: (next) => {
      badges = next;
      render();
    },
    setOnline: (online) => {
      live.classList.toggle('is-offline', !online);
      liveText.textContent = online ? 'Обновява се автоматично' : 'Няма връзка. Опитваме отново';
    },
  };
}

function mountTopShell({ user, detail, nav, menu = () => [], guest = false }) {
  const main = h('main', { class: 'top-main', id: 'main', tabindex: '-1' });
  main.addEventListener('input', markDirty);
  const navList = h('ul', { class: 'topbar__list' });
  const menuList = h('ul', { class: 'usermenu__list' });
  const liveText = h('span', {}, 'Обновява се автоматично');
  const live = h('p', { class: 'usermenu__live', role: 'status' }, h('span', { class: 'live-dot', 'aria-hidden': 'true' }), liveText);
  const userMenu = guest ? h('div', { class: 'usermenu usermenu--guest' }, window.baTheme?.button('icon-btn'), h('a', { class: 'btn btn--small', href: '/vhod.html' }, 'Вход')) : h('details', { class: 'usermenu' },
    h('summary', { 'aria-label': `Меню на профила: ${user}` },
      h('span', { class: 'usermenu__text' }, h('strong', {}, user), detail && h('span', {}, detail)),
      h('span', { class: 'avatar', 'aria-hidden': 'true' }, initials(user)),
      icon('chevron', 18)),
    h('div', { class: 'usermenu__panel' },
      menuList,
      h('div', { class: 'usermenu__row' },
        window.baTheme?.button('icon-btn'),
        h('button', { class: 'btn btn--ghost btn--small', type: 'button', onclick: logout }, icon('logout', 18), 'Изход')),
      live));
  document.addEventListener('click', (event) => {
    if (!guest && userMenu.open && !userMenu.contains(event.target)) userMenu.open = false;
  });
  userMenu.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && userMenu.open) {
      userMenu.open = false;
      userMenu.querySelector('summary').focus();
    }
  });
  const shell = h('div', { class: 'top-app' },
    h('a', { class: 'skip-link', href: '#main' }, 'Към съдържанието'),
    h('header', { class: 'topbar' },
      h('div', { class: 'topbar__inner' },
        h('a', { class: 'topbar__brand', href: '#/' }, portalLogo()),
        h('nav', { class: 'topbar__nav', 'aria-label': 'Основно меню' }, navList),
        userMenu)),
    main,
    footer());
  document.body.replaceChildren(shell);

  let badges = {};
  const currentPath = () => location.hash.replace(/^#/, '').split('?')[0] || '/';
  const render = () => {
    const path = currentPath();
    navList.replaceChildren(...nav().map((item) => {
      const active = item.match.test(path);
      const count = badges[item.key];
      return h('li', {}, h('a', { href: item.href, class: active ? 'is-active' : '', 'aria-current': active ? 'page' : null },
        icon(item.icon), h('span', { class: 'topbar__label' }, item.label),
        count > 0 && h('span', { class: 'badge', 'aria-label': `${count} чакат Вас` }, String(count))));
    }));
    menuList.replaceChildren(...menu().map((item) => {
      const active = item.match.test(path);
      return h('li', {}, h('a', { href: item.href, class: active ? 'is-active' : '', 'aria-current': active ? 'page' : null, onclick: () => { userMenu.open = false; } },
        icon(item.icon, 18), item.label));
    }));
  };
  render();
  window.addEventListener('hashchange', render);
  return {
    main,
    render,
    setBadges: (next) => {
      badges = next;
      render();
    },
    setOnline: (online) => {
      live.classList.toggle('is-offline', !online);
      liveText.textContent = online ? 'Обновява се автоматично' : 'Няма връзка. Опитваме отново';
    },
  };
}

// --- Автоматично опресняване ---

let dirty = false;
let updateBar;

// Въведен текст или показано пълно ЕГН не бива да изчезват при опресняване.
export function markDirty() {
  dirty = true;
}
export function hideUpdateBar() {
  updateBar?.remove();
  updateBar = null;
}
export function markClean() {
  dirty = false;
  hideUpdateBar();
}
export function canRefreshNow() {
  return !dirty
    && !document.querySelector('dialog[open], .link-box')
    && !document.activeElement?.matches?.('input, textarea, select');
}
export function showUpdateBar(onRefresh) {
  hideUpdateBar();
  updateBar = h('button', {
    class: 'update-bar', type: 'button',
    onclick: async () => {
      markClean();
      await onRefresh();
    },
  }, icon('refresh', 16), 'Има нови данни. Обновете');
  document.body.append(updateBar);
}

// Проверява през интервал само докато разделът е видим, за да не товари излишно.
export function startLive({ intervalMs, tick, onOnline, loginUrl }) {
  let running = false;
  let failures = 0;
  const run = async () => {
    if (document.hidden || running) return;
    running = true;
    try {
      await tick();
      failures = 0;
      onOnline(true);
    } catch (err) {
      if (err.status === 401) {
        location.replace(loginUrl);
        return;
      }
      failures += 1;
      if (failures >= 2) onOnline(false);
    } finally {
      running = false;
    }
  };
  setInterval(run, intervalMs);
  document.addEventListener('visibilitychange', run);
  window.addEventListener('online', run);
}

export function fatal(main, err) {
  main.replaceChildren(h('div', { class: 'wrap wrap--narrow section' },
    h('div', { class: 'alert alert--error', role: 'alert' }, err.message || 'Възникна грешка.'),
    h('p', { style: 'margin-top:12px' }, h('a', { href: '/' }, 'Към началната страница'))));
}

// --- Декларации: формите идват от /api/meta (FORMS в worker/src/catalog.js) ---

export const isShown = (field, row) => {
  if (!field.showIf) return true;
  const value = row[field.showIf.field];
  return field.showIf.is !== undefined ? value === field.showIf.is : !!value && value !== field.showIf.not;
};

const shownValue = (field, value) => (['date', 'day'].includes(field.kind) && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.split('-').reverse().join('.') : value);

function formRows(fields, row) {
  return fields.filter((f) => isShown(f, row) && row[f.name]).flatMap((f) => [
    h('dt', {}, f.label),
    h('dd', { class: f.kind === 'egn' ? 'mono' : null }, shownValue(f, row[f.name])),
  ]);
}

// Данните от подадена декларация само за четене. ЕГН идват скрити, освен ако операторът ги е поискал изрично.
export function formView(definition, data) {
  return h('div', { class: 'form-view stack' },
    data.company?.companyName && h('p', { class: 'small muted' }, `${data.company.companyName}, ЕИК ${data.company.eik}`),
    definition.sections.map((s) => {
      const value = data[s.name];
      if (!value) return null;
      if (!s.list) return h('section', {}, h('h3', {}, s.label), h('dl', { class: 'details' }, formRows(s.fields, value)));
      return h('section', {}, h('h3', {}, s.label),
        value.none
          ? h('p', { class: 'small muted' }, s.optional)
          : value.rows.map((row, i) => h('div', { class: 'form-view__row' },
            value.rows.length > 1 && h('p', { class: 'small muted' }, `${i + 1}.`),
            h('dl', { class: 'details' }, formRows(s.fields, row)))));
    }));
}
