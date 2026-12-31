import {
  api, canRefreshNow, CATEGORY_ICONS, confirmDialog, contactFields, copyButton, crescents, emptyState, fatal, field, formatDate, formatSize, formatTime, formValues, formView, h,
  fillField, icon, identityFields, isShown, registerLookup, thread, TRACK, uploadFile,
  loginLabel, markClean, mount, mountShell, pageHead, profileCard, progress, showError, showFieldErrors, showUpdateBar, startLive, statusPill, timeAgo,
  toast, tracker,
} from './core.js?v=bb6536b89c';
import {
  pickFromVault, viewCompanies, viewCompany, viewDocuments, viewInvite,
} from './moi.js?v=bb6536b89c';
import { clientCards, eur } from './request-extras.js?v=bb6536b89c';

let main;
let shell;
let state;
let listFilter = { q: '', group: 'active' };
let silent = false; // опресняване на заден план: без индикатор за зареждане и без местене на екрана
let lastLive = { key: '', sig: '' };
const LIVE_INTERVAL_MS = 30_000;

const clientName = (c) => c.companyName || [c.firstName, c.lastName].filter(Boolean).join(' ');
const isCompany = (c) => !!c.companyName;
const hasIdentity = (c) => !!(isCompany(c) ? c.representativeEgnMasked : c.egnMasked);
const CLOSED = ['Получена', 'Отказана'];
const norm = (s) => String(s || '').toLocaleLowerCase('bg');

// Каталогът е на цялата ширина (с голямото заглавие), останалите екрани са в колона.
function screen(...children) {
  main.replaceChildren(...children.flat().filter(Boolean));
  markClean();
  if (silent) return;
  window.scrollTo(0, 0);
  main.focus({ preventScroll: true });
}
function page(...children) {
  main.replaceChildren(h('div', { class: 'page' }, children));
  markClean();
  if (silent) return;
  window.scrollTo(0, 0);
  main.focus({ preventScroll: true });
}
function loading() {
  if (!silent) main.replaceChildren(h('div', { class: 'loading' }, 'Зареждане…'));
}

const requestCard = (r) => h('a', { class: 'req-card', href: `#/r/${r.id}` },
  h('span', { class: 'req-card__icon' }, icon(CATEGORY_ICONS[r.serviceCategory] || 'doc')),
  h('span', { class: 'req-card__body' },
    h('span', { class: 'req-card__top' },
      h('span', { class: 'req-card__title' }, r.service),
      statusPill(r.requestStatus)),
    h('span', { class: 'req-card__meta' }, `${r.serviceCategory} · № ${r.id} · ${timeAgo(r.updatedAt || r.createdAt)}`),
    r.documentsWaiting > 0 && h('span', { class: 'req-card__alert' }, icon('doc', 16), r.documentsWaiting === 1 ? 'Очаква се 1 документ от Вас' : `Очакват се ${r.documentsWaiting} документа от Вас`),
    progress(r.requestStatus)));

const waitingCount = (requests) => requests.filter((r) => r.documentsWaiting > 0 && !CLOSED.includes(r.requestStatus)).length;

async function viewRequests() {
  loading();
  const { requests } = await api('/requests');
  shell.setBadges({ requests: waitingCount(requests) });
  const active = requests.filter((r) => !CLOSED.includes(r.requestStatus));
  const closed = requests.filter((r) => CLOSED.includes(r.requestStatus));
  const results = h('div', {});

  const render = () => {
    const pool = listFilter.group === 'active' ? active : listFilter.group === 'closed' ? closed : requests;
    const q = norm(listFilter.q);
    const rows = pool.filter((r) => !q || norm(`${r.id} ${r.service} ${r.serviceCategory} ${r.details}`).includes(q));
    results.replaceChildren(rows.length
      ? h('div', { class: 'req-cards' }, rows.map(requestCard))
      : emptyState('search', 'Няма заявки по тези критерии', 'Опитайте с друго търсене или вижте всички заявки.'));
    chips.replaceChildren(...[['active', 'Активни', active.length], ['closed', 'Приключени', closed.length], ['all', 'Всички', requests.length]].map(([key, label, count]) =>
      h('button', {
        class: 'chip', type: 'button', 'aria-pressed': String(listFilter.group === key),
        onclick: () => {
          listFilter.group = key;
          render();
        },
      }, label, h('span', { class: 'chip__count' }, String(count)))));
  };
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Филтър по състояние' });
  const search = h('input', {
    type: 'search', value: listFilter.q, placeholder: 'Търсене по номер или услуга', 'aria-label': 'Търсене',
    oninput: () => {
      listFilter.q = search.value;
      render();
    },
  });

  const firstName = state.client.firstName || state.client.companyName;
  if (!requests.length) {
    page(
      pageHead('Моите заявки', `Здравейте, ${firstName}. Оттук следите докъде са стигнали заявките Ви.`),
      emptyState('doc', 'Още нямате заявки', 'Изберете услуга и опишете какво трябва да се свърши. Останалото оставете на нас.',
        h('a', { class: 'btn', href: '#/' }, icon('grid', 18), 'Към услугите')),
    );
    return;
  }
  page(
    pageHead('Моите заявки', active.length ? `Здравейте, ${firstName}. Имате ${active.length === 1 ? '1 активна заявка' : `${active.length} активни заявки`}.` : `Здравейте, ${firstName}. Нямате активни заявки.`,
      h('a', { class: 'btn', href: '#/' }, icon('plus', 18), 'Нова заявка')),
    h('div', { class: 'toolbar' }, chips, h('div', { class: 'search' }, icon('search', 18), search)),
    results,
  );
  render();
}

// --- Декларации: попълване по полетата от официалния образец ---

const MAX_FORM_ROWS = 20;

function blankRow(fields, client) {
  return Object.fromEntries(fields.map((f) => [f.name, f.initial ?? (f.prefill ? client[f.prefill] || '' : '')]));
}

function blankForm(definition, client) {
  return Object.fromEntries(definition.sections.map((s) => [
    s.name,
    s.list ? { none: false, rows: [blankRow(s.fields, client)] } : blankRow(s.fields, client),
  ]));
}

// Изгражда полетата от определението и пази въведеното в data. Избор „Да/Не“ или от списък
// пренарежда формата, защото от него зависи кои полета се показват.
function declarationEditor(definition, client, data) {
  const root = h('div', { class: 'stack' });

  const control = (f, row, name, fields) => {
    const id = `f-${name}`;
    const hint = f.hint || (!f.required ? 'по желание' : '');
    const label = [f.label, hint && h('span', { class: 'field__hint' }, ` (${hint})`)];
    const wrap = `field${f.wide ? ' full' : ''}`;
    const choose = (value) => {
      row[f.name] = value;
      render(id);
    };
    if (f.kind === 'yesno') {
      return h('fieldset', { class: wrap },
        h('legend', {}, label),
        h('div', { class: 'segmented yesno' }, ['Да', 'Не'].map((v) =>
          h('label', {}, h('input', { type: 'radio', name, value: v, checked: row[f.name] === v, id: v === 'Да' ? id : null, onchange: () => choose(v) }), h('span', {}, v)))));
    }
    if (f.kind === 'choice') {
      return h('div', { class: wrap },
        h('label', { for: id }, label),
        h('select', { id, name, onchange: (e) => choose(e.target.value) },
          h('option', { value: '' }, '– Изберете –'),
          f.options.map((o) => h('option', { value: o, selected: row[f.name] === o }, o))));
    }
    if (f.kind === 'longtext') {
      return h('div', { class: `${wrap} full` },
        h('label', { for: id }, label),
        h('textarea', { id, name, rows: 4, maxlength: f.max || 2000, placeholder: f.placeholder || null, oninput: (e) => { row[f.name] = e.target.value; } }, row[f.name] || ''));
    }
    const types = { email: 'email', date: 'date', day: 'date', phone: 'tel' };
    const inputmode = { egn: 'numeric', eik: 'numeric', amount: 'decimal', percent: 'decimal', number: 'decimal', phone: 'tel' }[f.kind];
    const input = h('input', {
      id, name, type: types[f.kind] || 'text', value: row[f.name] || '', inputmode,
      maxlength: { egn: 10, eik: 13, currency: 3 }[f.kind] || f.max || 200,
      autocomplete: f.kind === 'egn' ? 'off' : null,
      placeholder: f.placeholder || (f.kind === 'egn' ? '10 цифри' : null),
      oninput: (e) => { row[f.name] = e.target.value; },
    });
    // До ЕИК: наименованието и правната форма в същия ред се попълват автоматично от регистрите.
    // Полетата се сменят на място, без да се прерисува формата, за да остане съобщението под ЕИК.
    const legalForm = fields.find((x) => x.name === 'legalForm' && x.kind === 'choice');
    const sibling = (fieldName) => document.getElementById(id.replace(/[^.]+$/, fieldName));
    const lookup = f.kind === 'eik' && registerLookup(input, {
      autoFill: (summary, { overwrite }) => {
        const result = { filled: [], kept: [] };
        fillField(sibling('companyName'), summary.name, { overwrite, ...result });
        // Изборът от списък прерисува формата при change, затова правната форма се записва без събитие.
        const select = sibling('legalForm');
        const short = summary.legalFormShort;
        if (select && legalForm.options.includes(short) && select.value !== short) {
          if (select.value && !overwrite) result.kept.push('правна форма');
          else {
            select.value = short;
            row.legalForm = short;
            result.filled.push('правна форма');
          }
        }
        return result;
      },
    });
    return h('div', { class: wrap }, h('label', { for: id }, label), input, lookup);
  };

  const grid = (fields, row, prefix) => h('div', { class: 'form__grid' },
    fields.filter((f) => isShown(f, row)).map((f) => control(f, row, `${prefix}.${f.name}`, fields)));

  const section = (s) => {
    const key = `form.${s.name}`;
    const head = [h('legend', {}, s.label), s.hint && h('p', { class: 'small muted' }, s.hint)];
    if (!s.list) return h('fieldset', { class: 'form-section field', name: key }, head, grid(s.fields, data[s.name], key));
    const value = data[s.name];
    const none = s.optional && h('label', { class: 'check' },
      h('input', {
        type: 'checkbox', checked: value.none,
        onchange: (e) => {
          value.none = e.target.checked;
          value.rows = value.none ? [] : [blankRow(s.fields, client)];
          render();
        },
      }),
      h('span', {}, s.optional));
    const rows = value.rows.map((row, i) => h('div', { class: 'form-row' },
      h('div', { class: 'form-row__head' },
        h('span', {}, `${s.item[0].toLocaleUpperCase('bg')}${s.item.slice(1)} ${i + 1}`),
        (value.rows.length > 1 || s.optional) && h('button', {
          class: 'link-btn small', type: 'button',
          onclick: () => {
            value.rows.splice(i, 1);
            if (!value.rows.length && s.optional) value.none = true;
            render();
          },
        }, 'Премахнете')),
      grid(s.fields, row, `${key}.${i}`)));
    const add = !value.none && value.rows.length < MAX_FORM_ROWS && h('button', {
      class: 'btn btn--ghost btn--small', type: 'button',
      onclick: () => {
        value.rows.push(blankRow(s.fields, client));
        render();
      },
    }, icon('plus', 16), `Добавете ${s.item}`);
    return h('fieldset', { class: 'form-section field', name: key }, head, none, rows, h('div', {}, add));
  };

  function render(focusId) {
    root.replaceChildren(...definition.sections.map(section));
    if (focusId) document.getElementById(focusId)?.focus();
  }
  render();
  return root;
}

// --- Каталог с услуги ---
// Каталогът и подробностите се виждат и без профил. Заявява се след вход.

const PERSON_SIDE = { 'Физическо лице': 'Физически лица', 'Юридическо лице': 'Фирми' };
const BOTH = ['Физическо лице', 'Юридическо лице'];
const SORTS = { recommended: 'Препоръчани', name: 'По азбучен ред', price: 'По цена' };
const FILTERS = {
  featured: 'Често заявявани',
  price: 'С посочена цена',
  nofee: 'Без държавна такса',
  form: 'С онлайн формуляр',
  favorites: 'Любими',
};
const FAV_KEY = 'ba_favorites';
let catalogView = { q: '', category: '', sort: 'recommended', filters: [] };
let applyFor = ''; // id на фирма от „Моите фирми“, от чието име се заявява; празно е за самия клиент
let myCompanies = null;
let myRequests = null;
let draft = null;

const isGuest = () => !state.client;
const enc = encodeURIComponent;
const serviceHash = (category, service) => `#/new/${enc(category)}/${enc(service)}`;
const serviceHref = (category, service) => `/${serviceHash(category, service)}`;
const catOf = (name) => state.meta.catalog.find((x) => x.name === name);
const catLabel = (name) => catOf(name)?.label || name;
const catIcon = (name) => catOf(name)?.icon || CATEGORY_ICONS[name] || 'doc';
// Адресът на услугата за търсачките: /uslugi/<категория>/<услуга>. Без него остава старият с #.
const detailsHref = (category, service) => {
  const c = catOf(category);
  const slug = state.meta.serviceInfo?.[service]?.slug;
  return c?.slug && slug ? `/uslugi/${c.slug}/${slug}` : `/#/usluga/${enc(category)}/${enc(service)}`;
};
const categoryHref = (category) => (catOf(category)?.slug ? `/uslugi/${catOf(category).slug}` : `/#/?cat=${enc(category)}`);
// Категория и услуга от адрес /uslugi/... (страниците за търсачките).
function fromPath() {
  const m = location.pathname.match(/^\/uslugi\/([a-z0-9-]+)(?:\/([a-z0-9-]+))?\/?$/);
  if (!m) return null;
  const c = state.meta.catalog.find((x) => x.slug === m[1]);
  if (!c) return { missing: true };
  if (!m[2]) return { category: c.name };
  const name = c.services.find((n) => state.meta.serviceInfo?.[n]?.slug === m[2]);
  return name ? { category: c.name, service: name } : { missing: true };
}
const loginHref = (next) => `/api/auth/buladmin/start?next=${enc(next)}`;

function favorites() {
  try { return new Set(JSON.parse(localStorage.getItem(FAV_KEY) || '[]')); } catch { return new Set(); }
}
function toggleFavorite(name) {
  const set = favorites();
  if (set.has(name)) set.delete(name); else set.add(name);
  try { localStorage.setItem(FAV_KEY, JSON.stringify([...set].slice(0, 100))); } catch { /* важи до затваряне */ }
  return set.has(name);
}

// Състоянието на каталога влиза в адреса, за да работят „Назад“ и споделената връзка.
function readCatalogQuery() {
  const query = new URLSearchParams(location.hash.split('?')[1] || '');
  catalogView = {
    q: query.get('q') || '',
    category: query.get('cat') || fromPath()?.category || '',
    sort: SORTS[query.get('sort')] ? query.get('sort') : 'recommended',
    filters: (query.get('f') || '').split(',').filter((x) => FILTERS[x]),
  };
}
function writeCatalogQuery() {
  const query = new URLSearchParams();
  if (catalogView.q) query.set('q', catalogView.q);
  if (catalogView.category) query.set('cat', catalogView.category);
  if (catalogView.sort !== 'recommended') query.set('sort', catalogView.sort);
  if (catalogView.filters.length) query.set('f', catalogView.filters.join(','));
  const text = query.toString();
  // На страница на категория адресът остава, докато изборът е само тази категория.
  const pathCategory = fromPath()?.category;
  if (pathCategory) {
    if (text === new URLSearchParams({ cat: pathCategory }).toString()) return;
    history.replaceState(null, '', catalogView.category && text === new URLSearchParams({ cat: catalogView.category }).toString() ? categoryHref(catalogView.category) : `/#/${text ? `?${text}` : ''}`);
    return;
  }
  history.replaceState(null, '', `${location.pathname}#/${text ? `?${text}` : ''}`);
}

async function usableCompanies() {
  if (isGuest()) return [];
  if (!myCompanies) {
    myCompanies = await api('/companies').then(({ companies }) => companies.filter((x) => x.role !== 'Само преглед')).catch(() => []);
  }
  return myCompanies;
}
async function pastRequests() {
  if (isGuest()) return [];
  if (!myRequests) myRequests = await api('/requests').then(({ requests }) => requests).catch(() => []);
  return myRequests;
}

// Кой е заявителят: самият клиент, избраната фирма или гост (тогава се виждат всички услуги).
function applicantFor(companies) {
  const c = state.client;
  if (!c) return null;
  const company = companies.find((x) => x.id === applyFor);
  if (company) return { personType: 'Юридическо лице', companyName: company.companyName, eik: company.eik, company };
  return { personType: isCompany(c) ? 'Юридическо лице' : (c.personType || 'Физическо лице'), companyName: c.companyName, eik: c.eik };
}

function serviceItem(category, name, applicant) {
  const info = state.meta.serviceInfo?.[name] || null;
  const { forms = {}, serviceForms = {} } = state.meta;
  const types = info?.personTypes || (category.companyOnly ? ['Юридическо лице'] : BOTH);
  const available = !applicant || (types.includes(applicant.personType) && (!category.companyOnly || !!applicant.companyName));
  const availability = info?.availability || '';
  return {
    name, category, info, types, available: available && !availability, eligible: available, availability,
    definition: info?.form || forms[serviceForms[name]] || null,
  };
}

function catalogFor(applicant) {
  return state.meta.catalog.map((category) => ({
    name: category.name,
    category,
    services: category.services.map((name) => serviceItem(category, name, applicant)).filter((s) => s.availability !== 'Не се предлага'),
  })).filter((group) => group.services.length);
}

function findItem(categoryName, name, applicant) {
  const category = state.meta.catalog.find((x) => x.name === categoryName);
  if (!category || !category.services.includes(name)) return null;
  return serviceItem(category, name, applicant);
}

// --- Цени ---

// Цената на избрания вариант замества основната, ако е посочена.
// need: избраните от пакета (при услуга-пакет); цената е сборът им плюс цената за целия пакет, ако има.
const packageOf = (item) => item.info?.packageItems || [];
const sumOrNull = (list) => (list.some((x) => x === null || x === undefined) ? null : list.reduce((a, b) => a + b, 0));
function pricesOf(item, variant, need) {
  const info = item.info || {};
  let fee = variant?.feeCents ?? info.feeCents ?? null;
  let stateFee = variant?.stateFeeCents ?? info.stateFeeCents ?? null;
  let days = variant?.days ?? info.legalDays ?? null;
  if (packageOf(item).length && need?.length) {
    const items = sumOrNull(need.map((x) => x.feeCents));
    fee = items === null ? null : items + (fee ?? 0);
    const state = sumOrNull(need.map((x) => x.stateFeeCents));
    stateFee = state === null ? null : state + (stateFee ?? 0);
    const all = [days, ...need.map((x) => x.days)].filter((x) => x !== null && x !== undefined);
    days = all.length ? Math.max(...all) : null;
  }
  return { fee, stateFee, days, total: fee !== null && stateFee !== null ? fee + stateFee : null };
}
const lowestFee = (item) => {
  const pack = packageOf(item).map((x) => x.feeCents).filter((x) => x !== null && x !== undefined);
  if (pack.length) return (item.info?.feeCents ?? 0) + Math.min(...pack);
  const list = [item.info?.feeCents, ...(item.info?.variants || []).map((v) => v.feeCents)].filter((x) => x !== null && x !== undefined);
  return list.length ? Math.min(...list) : null;
};
const stateFeeText = (item, variant, need) => {
  if (packageOf(item).length && !need?.length) return 'според избраното';
  const { stateFee } = pricesOf(item, variant, need);
  if (stateFee === 0) return 'не се дължи';
  if (stateFee !== null) return eur(stateFee);
  return item.info?.stateFeeNote ? 'по тарифа' : 'посочва се в офертата';
};
const feeText = (item, variant, need) => {
  if (variant || need?.length) return pricesOf(item, variant, need).fee !== null ? eur(pricesOf(item, variant, need).fee) : 'по оферта';
  const low = lowestFee(item);
  if (low !== null && packageOf(item).length) return `от ${eur(low)}`;
  if (low === null) return 'по оферта';
  return item.info?.variants?.length > 1 ? `от ${eur(low)}` : eur(low);
};

const daysText = (d) => (d === 0 ? 'в деня на подаване' : `до ${d} ${d === 1 ? 'ден' : 'дни'}`);

function priceTable(item, variant) {
  const p = pricesOf(item, variant);
  const info = item.info || {};
  return h('table', { class: 'price-table' },
    h('tbody', {},
      h('tr', {}, h('th', { scope: 'row' }, 'Услугата на БУЛАДМИН'), h('td', {}, feeText(item, variant))),
      h('tr', {}, h('th', { scope: 'row' }, 'Държавна такса', h('span', { class: 'small muted' }, ' (плаща се на институцията)')), h('td', {}, stateFeeText(item, variant))),
      p.total !== null && h('tr', { class: 'price-table__total' }, h('th', { scope: 'row' }, 'Общо ориентировъчно'), h('td', {}, eur(p.total))),
      p.days !== null && h('tr', {}, h('th', { scope: 'row' }, 'Срок в институцията'), h('td', {}, daysText(p.days)))),
    (info.stateFeeNote || info.stateFeeSource) && h('caption', { class: 'price-table__note' },
      info.stateFeeNote && `Държавна такса: ${info.stateFeeNote}. `,
      info.stateFeeSource && h('a', { href: info.stateFeeSource, target: '_blank', rel: 'noopener' }, 'Вижте тарифата')));
}

function variantsTable(item) {
  const variants = item.info?.variants || [];
  if (!variants.length) return null;
  return h('div', { class: 'table-wrap' }, h('table', { class: 'variants-table' },
    h('thead', {}, h('tr', {}, ['Вариант', 'Срок', 'БУЛАДМИН', 'Държавна такса', 'Общо'].map((t) => h('th', { scope: 'col' }, t)))),
    h('tbody', {}, variants.map((v) => {
      const p = pricesOf(item, v);
      return h('tr', {},
        h('td', { 'data-label': 'Вариант' }, h('strong', {}, v.label)),
        h('td', { 'data-label': 'Срок' }, p.days !== null ? daysText(p.days) : '–'),
        h('td', { 'data-label': 'БУЛАДМИН' }, p.fee !== null ? eur(p.fee) : 'по оферта'),
        h('td', { 'data-label': 'Държавна такса' }, stateFeeText(item, v)),
        h('td', { 'data-label': 'Общо' }, p.total !== null ? h('strong', {}, eur(p.total)) : '–'));
    }))));
}

// Много администрации (например всички общини): списъкът се зарежда при нужда.
const TIER_LABEL = { normal: '', fast: ', бърза', express: ', експресна' };
const TIER_NAME = { normal: 'Обикновена', fast: 'Бърза', express: 'Експресна' };
const officeCache = new Map();
function loadOffices(service) {
  if (!officeCache.has(service)) officeCache.set(service, api(`/catalog/offices?service=${encodeURIComponent(service)}`).then((r) => r.offices).catch((err) => { officeCache.delete(service); throw err; }));
  return officeCache.get(service);
}
const tierText = (t) => [t.stateFeeCents === 0 ? 'без държавна такса' : t.stateFeeCents === null ? 'такса според случая' : `държавна такса ${eur(t.stateFeeCents)}`, t.days !== null && t.days !== undefined && daysText(t.days)].filter(Boolean).join(' · ');

// На страницата на услугата: изберете администрацията, за да видите таксата и срока ѝ.
function officeLookup(item, name) {
  if (!item.info?.officeCount) return null;
  const out = h('div', { class: 'stack-tight', 'aria-live': 'polite' });
  const select = h('select', { id: 'lookup-office', disabled: true }, h('option', { value: '' }, 'Зарежда се…'));
  const paint = (offices) => {
    const o = offices.find((x) => x.batch === select.value);
    out.replaceChildren(o ? h('table', { class: 'variants-table' },
      h('tbody', {}, o.tiers.map((t) => h('tr', {}, h('th', { scope: 'row' }, TIER_NAME[t.tier]), h('td', {}, tierText(t)))))) : '');
  };
  loadOffices(name).then((offices) => {
    select.replaceChildren(h('option', { value: '' }, `Изберете (${offices.length})`), ...offices.map((o) => h('option', { value: o.batch }, o.name)));
    select.disabled = false;
    select.addEventListener('change', () => paint(offices));
  }).catch(() => { select.replaceChildren(h('option', { value: '' }, 'Списъкът не се зареди')); });
  return h('div', { class: 'field office-lookup' },
    h('label', { for: 'lookup-office' }, `Държавната такса и срокът зависят от администрацията (${item.info.officeCount}). Вижте за Вашата:`),
    select, out);
}

// Пакет: какво включва и колко струва всяко; клиентът плаща само нужните.
function packageTable(item) {
  const list = packageOf(item);
  if (!list.length) return null;
  const base = item.info?.feeCents;
  return h('div', { class: 'stack-tight' },
    h('h3', { class: 'small-title' }, 'Какво включва пакетът'),
    h('p', { class: 'small muted' }, `Във формуляра отбелязвате кое от тях вече имате. Плащате само за нужните${base ? `, плюс ${eur(base)} за целия пакет` : ''}.`),
    h('div', { class: 'table-wrap' }, h('table', { class: 'variants-table' },
      h('thead', {}, h('tr', {}, ['Включва', 'Срок', 'БУЛАДМИН', 'Държавна такса'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, list.map((x) => h('tr', {},
        h('td', { 'data-label': 'Включва' }, h('strong', {}, x.label), x.note && h('div', { class: 'small muted' }, x.note)),
        h('td', { 'data-label': 'Срок' }, x.days !== null && x.days !== undefined ? daysText(x.days) : '–'),
        h('td', { 'data-label': 'БУЛАДМИН' }, x.feeCents !== null && x.feeCents !== undefined ? eur(x.feeCents) : 'по оферта'),
        h('td', { 'data-label': 'Държавна такса' }, x.stateFeeCents === 0 ? 'не се дължи' : x.stateFeeCents !== null && x.stateFeeCents !== undefined ? eur(x.stateFeeCents) : 'по тарифа')))))));
}

// --- Описание на услугата ---

const CATEGORY_TEXT = {
  'Документи': 'Искаме и получаваме документа от институцията вместо Вас.',
  'Имоти': 'Справки, скици и документи за имоти от кадастъра и общината.',
  'Наследства': 'Удостоверения и справки, които са нужни при наследяване.',
  'Представителство': 'Представляваме Ви пред институциите с пълномощно.',
  'Превозни средства': 'Промени по регистрацията и документите на автомобила.',
  'Електронни услуги': 'Подаваме по електронен път, без да ходите до гише.',
  'Регистрации и разрешения': 'Регистрации, лицензи и разрешения от общината и агенциите.',
  'Обслужване на фирми': 'Текущите задачи на фирмата пред институциите.',
  'Фирмени декларации': 'Попълваме и подаваме декларацията от името на фирмата.',
  'Търговски регистър': 'Подготвяме и подаваме заявленията в Търговския регистър.',
};
function serviceText(item) {
  if (item.info?.description) return item.info.description;
  if (item.definition) return 'Попълвате данните по официалния образец онлайн, а ние проверяваме и подаваме.';
  return item.category.description || CATEGORY_TEXT[item.category.name] || 'Опишете накратко какво е нужно. Ние подготвяме и подаваме документите.';
}
function formLabel(item) {
  if (item.definition) return `Онлайн формуляр · ${item.definition.sections.length} ${item.definition.sections.length === 1 ? 'раздел' : 'раздела'}`;
  if (item.info?.fields?.length) return `Онлайн формуляр · ${item.info.fields.length} ${item.info.fields.length === 1 ? 'поле' : 'полета'}`;
  return 'Кратко описание';
}
const hasForm = (item) => !!item.definition || !!item.info?.fields?.length;
const onlyFor = (item) => (item.availability === 'Временно спряна' ? 'Временно не се предлага' : item.availability ? 'Не се предлага' : item.types.includes('Юридическо лице') ? 'Само за фирми' : 'Само за физически лица');

// Прозорец при „Заявете“ без вход. Входът е общият, след него човекът се връща на услугата.
function askLogin(item) {
  const next = serviceHash(item.category.name, item.name);
  const close = () => {
    dialog.close();
    dialog.remove();
  };
  const dialog = h('dialog', { class: 'dialog login-dialog', 'aria-labelledby': 'login-title' },
    h('span', { class: 'login-dialog__icon', 'aria-hidden': 'true' }, icon('lock', 24)),
    h('h2', { id: 'login-title' }, 'Влезте, за да заявите'),
    h('p', { class: 'muted' }, `За „${item.name}“ е нужен профил в БУЛАДМИН, за да Ви пишем по заявката и да пазим документите Ви. След входа продължавате от тази услуга.`),
    h('p', { class: 'small muted' }, 'Профилът е един за всички услуги на БУЛАДМИН. Ако нямате, ще го създадете на следващата страница.'),
    h('div', { class: 'row dialog__actions' },
      h('button', { class: 'btn btn--ghost', type: 'button', onclick: close }, 'Отказ'),
      h('a', { class: 'btn', href: loginHref(next) }, 'Влезте или се регистрирайте')));
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) close();
  });
  document.body.append(dialog);
  dialog.showModal();
}

const orderButton = (item, { large = false, label = 'Заявете' } = {}) => {
  const cls = `btn ${large ? 'btn--large' : 'btn--small'}`;
  if (!item.available) return h('span', { class: 'service-card__only' }, onlyFor(item));
  if (isGuest()) return h('button', { class: cls, type: 'button', 'aria-label': `${label}: ${item.name}`, onclick: () => askLogin(item) }, label);
  return h('a', { class: cls, href: serviceHref(item.category.name, item.name), 'aria-label': `${label}: ${item.name}` }, label);
};

function favButton(item, onChange) {
  const btn = h('button', {
    class: 'fav-btn', type: 'button', 'aria-pressed': String(favorites().has(item.name)),
    'aria-label': `Любима услуга: ${item.name}`, title: 'Добавете в любими',
    onclick: () => {
      const on = toggleFavorite(item.name);
      btn.setAttribute('aria-pressed', String(on));
      toast(on ? 'Добавена в любими.' : 'Махната от любими.');
      onChange?.();
    },
  }, h('span', { 'aria-hidden': 'true' }, '★'));
  return btn;
}

const serviceCard = (item, rerender) => h('article', { class: `service-card ${item.available ? '' : 'is-unavailable'}` },
  h('div', { class: 'service-card__top' },
    h('span', { class: 'service-card__icon' }, icon(catIcon(item.category.name), 22)),
    h('span', { class: 'eyebrow' }, catLabel(item.category.name)),
    favButton(item, rerender)),
  h('h3', {}, h('a', { class: 'service-card__link', href: detailsHref(item.category.name, item.name) }, item.name)),
  item.availability === 'Временно спряна' ? h('span', { class: 'flag flag--paused' }, 'Временно не се предлага')
    : item.info?.featured && h('span', { class: 'flag' }, 'Често заявявана'),
  h('p', { class: 'service-card__text' }, serviceText(item)),
  h('dl', { class: 'service-card__prices' },
    h('div', {}, h('dt', {}, 'БУЛАДМИН'), h('dd', {}, feeText(item))),
    h('div', {}, h('dt', {}, 'Държавна такса'), h('dd', {}, stateFeeText(item))),
    item.info?.legalDays !== null && item.info?.legalDays !== undefined && h('div', {}, h('dt', {}, 'Срок'), h('dd', {}, daysText(item.info.legalDays)))),
  h('div', { class: 'who' }, item.types.map((t) => h('span', { class: 'who__tag' }, PERSON_SIDE[t] || t))),
  h('div', { class: 'service-card__foot' },
    h('a', { class: 'link-strong', href: detailsHref(item.category.name, item.name) }, 'Подробности'),
    orderButton(item)));

const matches = (item, q) => !q || norm([item.name, item.category.name, item.category.label, item.info?.description, item.info?.outcome, item.info?.keywords, ...(item.info?.checklist || [])].join(' ')).includes(q);

function applyFilters(list) {
  const fav = favorites();
  const f = catalogView.filters;
  return list.filter((s) => (!f.includes('featured') || s.info?.featured)
    && (!f.includes('price') || lowestFee(s) !== null)
    && (!f.includes('nofee') || pricesOf(s).stateFee === 0)
    && (!f.includes('form') || hasForm(s))
    && (!f.includes('favorites') || fav.has(s.name)));
}

function sortItems(list) {
  const byName = (a, b) => a.name.localeCompare(b.name, 'bg');
  if (catalogView.sort === 'name') return list.sort(byName);
  if (catalogView.sort === 'price') {
    return list.sort((a, b) => (lowestFee(a) ?? Infinity) - (lowestFee(b) ?? Infinity) || byName(a, b));
  }
  return list.sort((a, b) => Number(b.available) - Number(a.available) || Number(!!b.info?.featured) - Number(!!a.info?.featured));
}
// Подредбата на категориите идва от сървъра (поле order); описанието и иконата се задават в „Категории“.
function categoryIntro(name) {
  const c = catOf(name);
  return c?.description || CATEGORY_TEXT[name] || '';
}

async function viewCatalog() {
  loading();
  readCatalogQuery();
  const [companies, requests] = await Promise.all([usableCompanies(), pastRequests()]);
  if (applyFor && !companies.some((x) => x.id === applyFor)) applyFor = '';
  const c = state.client;
  const applicant = applicantFor(companies);
  const groups = catalogFor(applicant);
  const all = groups.flatMap((g) => g.services);
  const firstName = c ? (c.firstName || c.companyName || '') : '';

  const grid = h('div', { class: 'service-grid' });
  const heading = h('h2', {});
  const intro = h('p', { class: 'muted catalog__intro', hidden: true });
  const count = h('span', { class: 'small muted', role: 'status' });
  const cats = h('ul', { class: 'cat-list' });
  const filterBar = h('div', { class: 'chips', role: 'group', 'aria-label': 'Филтри' });
  const sortSelect = h('select', {
    id: 'f-sort', class: 'select--small',
    onchange: () => {
      catalogView.sort = sortSelect.value;
      render();
    },
  }, Object.entries(SORTS).map(([key, label]) => h('option', { value: key, selected: catalogView.sort === key }, label)));
  const extras = h('div', { class: 'catalog-extras' });

  // „Заявявали сте“: последните различни услуги на клиента с бутон за нова заявка.
  const seen = new Set();
  const recent = requests.filter((r) => !seen.has(r.service) && seen.add(r.service))
    .map((r) => findItem(r.serviceCategory, r.service, applicant)).filter(Boolean).slice(0, 4);
  const featured = all.filter((s) => s.info?.featured && s.available).slice(0, 6);

  const render = () => {
    writeCatalogQuery();
    const q = norm(catalogView.q.trim());
    const pool = catalogView.category ? all.filter((s) => s.category.name === catalogView.category) : all;
    const found = sortItems(applyFilters(pool.filter((s) => matches(s, q))));
    const plain = !q && !catalogView.category && !catalogView.filters.length;
    heading.textContent = q ? `Резултати за „${catalogView.q.trim()}“` : catalogView.category ? catLabel(catalogView.category) : 'Всички услуги';
    intro.textContent = !q && catalogView.category ? categoryIntro(catalogView.category) : '';
    intro.hidden = !intro.textContent;
    const unavailable = applicant ? found.filter((s) => !s.available).length : 0;
    count.textContent = `${found.length} ${found.length === 1 ? 'услуга' : 'услуги'}${unavailable ? ` · ${unavailable} не са за ${applicant.personType === 'Юридическо лице' ? 'фирми' : 'физически лица'}` : ''}`;
    grid.replaceChildren(...(found.length
      ? found.map((s) => serviceCard(s, render))
      : [h('div', { class: 'empty service-grid__empty' },
        h('span', { class: 'empty__icon' }, icon('search', 26)),
        h('h3', {}, 'Не намерихме такава услуга'),
        h('p', { class: 'muted' }, 'Опитайте с друга дума, махнете филтрите или изберете категория. Ако услугата я няма, изберете най-близката и я опишете.'),
        (catalogView.filters.length || catalogView.category || q) && h('button', {
          class: 'btn btn--ghost', type: 'button',
          onclick: () => {
            catalogView = { ...catalogView, q: '', category: '', filters: [] };
            search.value = '';
            render();
          },
        }, 'Изчистете търсенето и филтрите'))]));
    cats.replaceChildren(...[{ name: '', label: 'Всички услуги', n: all.length }, ...groups.map((g) => ({ name: g.name, label: catLabel(g.name), n: g.services.length }))].map((x) =>
      h('li', {}, h('a', {
        class: 'cat-list__item', href: x.name ? categoryHref(x.name) : '/', 'aria-current': catalogView.category === x.name ? 'true' : null,
        onclick: (event) => {
          event.preventDefault();
          catalogView.category = x.name;
          render();
        },
      }, h('span', { class: 'cat-list__icon', 'aria-hidden': 'true' }, icon(x.name ? catIcon(x.name) : 'grid', 16)), h('span', { class: 'cat-list__name' }, x.label), h('span', { class: 'cat-list__count' }, String(x.n))))));
    const favCount = favorites().size;
    filterBar.replaceChildren(...Object.entries(FILTERS).filter(([key]) => key !== 'favorites' || favCount || catalogView.filters.includes('favorites')).map(([key, label]) =>
      h('button', {
        class: 'chip', type: 'button', 'aria-pressed': String(catalogView.filters.includes(key)),
        onclick: () => {
          catalogView.filters = catalogView.filters.includes(key) ? catalogView.filters.filter((x) => x !== key) : [...catalogView.filters, key];
          render();
        },
      }, key === 'favorites' && h('span', { 'aria-hidden': 'true' }, '★'), label, key === 'favorites' && h('span', { class: 'chip__count' }, String(favCount)))));
    extras.replaceChildren(...(plain ? [
      recent.length > 0 && h('section', { class: 'strip', 'aria-labelledby': 'recent-title' },
        h('h2', { id: 'recent-title', class: 'strip__title' }, 'Заявявали сте'),
        h('ul', { class: 'strip__list' }, recent.map((s) => h('li', { class: 'mini-card' },
          h('span', { class: 'mini-card__icon' }, icon(catIcon(s.category.name), 20)),
          h('a', { class: 'mini-card__title', href: detailsHref(s.category.name, s.name) }, s.name),
          orderButton(s, { label: 'Заявете отново' }))))),
      featured.length > 0 && h('section', { class: 'strip', 'aria-labelledby': 'featured-title' },
        h('h2', { id: 'featured-title', class: 'strip__title' }, 'Често заявявани'),
        h('ul', { class: 'strip__list' }, featured.map((s) => h('li', { class: 'mini-card' },
          h('span', { class: 'mini-card__icon' }, icon(catIcon(s.category.name), 20)),
          h('a', { class: 'mini-card__title', href: detailsHref(s.category.name, s.name) }, s.name),
          h('span', { class: 'small muted' }, `${feeText(s)} · държавна такса ${stateFeeText(s)}`))))),
    ] : []).filter(Boolean));
  };

  const search = h('input', {
    id: 'f-search', type: 'search', value: catalogView.q, autocomplete: 'off',
    placeholder: 'Потърсете услуга, например „скица“ или „смяна на управител“',
    oninput: () => {
      catalogView.q = search.value;
      if (catalogView.q) catalogView.category = '';
      render();
    },
  });
  const searchForm = h('form', {
    class: 'hero-search', role: 'search',
    onsubmit: (event) => {
      event.preventDefault();
      grid.querySelector('.service-card__link')?.focus();
    },
  },
    h('label', { for: 'f-search', class: 'sr-only' }, 'Търсене на услуга'),
    icon('search', 22), search,
    h('button', { class: 'btn', type: 'submit' }, 'Търсете'));

  let pills;
  if (c) {
    const selfLabel = isCompany(c) ? `Фирма: ${c.companyName}` : (c.personType || 'Физическо лице');
    const pick = (id) => {
      applyFor = id;
      viewCatalog();
    };
    pills = h('div', { class: 'for-pills', role: 'group', 'aria-label': 'Показваме услугите за' },
      h('span', { class: 'muted' }, 'Показваме услугите за:'),
      h('button', { class: 'pill-btn', type: 'button', 'aria-pressed': String(!applyFor), onclick: () => pick('') }, selfLabel),
      companies.map((x) => h('button', { class: 'pill-btn', type: 'button', 'aria-pressed': String(applyFor === x.id), onclick: () => pick(x.id) }, `Фирма: ${x.companyName}`)),
      h('a', { class: 'link-strong', href: '#/companies' }, '+ Добавете фирма'));
  } else {
    pills = h('p', { class: 'guest-note' }, icon('user', 18),
      h('span', {}, 'Разглеждате без вход. За да заявите услуга, ще влезете с профила си в БУЛАДМИН. '),
      h('a', { class: 'link-strong', href: loginHref(location.hash || '') }, 'Вход'));
  }

  screen(
    h('section', { class: 'hero' },
      crescents('hero__crescents'),
      h('div', { class: 'hero__inner' },
        h('p', { class: 'eyebrow' }, c ? (firstName ? `Добре дошли отново, ${firstName}` : 'Добре дошли') : 'Каталог с услуги на БУЛАДМИН'),
        h('h1', { class: 'display' }, 'С какво да Ви помогнем?'),
        h('p', { class: 'hero__lead' }, 'Изберете услуга и попълнете кратък формуляр. Ние подготвяме и подаваме документите, а Вие следите заявката онлайн.'),
        searchForm,
        pills)),
    h('div', { class: 'catalog' },
      h('aside', { class: 'catalog__side' }, h('h2', { class: 'side-title' }, 'Категории'), h('nav', { 'aria-label': 'Категории' }, cats)),
      h('section', { class: 'catalog__main' },
        extras,
        h('div', { class: 'catalog__head' }, heading, count),
        intro,
        h('div', { class: 'catalog__tools' }, filterBar,
          h('div', { class: 'catalog__sort' }, h('label', { for: 'f-sort', class: 'small muted' }, 'Подредба'), sortSelect)),
        grid,
        h('p', { class: 'small muted catalog__foot' }, 'Цените на БУЛАДМИН са без държавните такси. Държавната такса се плаща на институцията; ако не е посочена, я пишем в офертата, преди да платите.'))),
  );
  render();
}

// --- Подробности за услуга ---

async function viewServiceDetails(categoryName, name) {
  loading();
  const companies = await usableCompanies();
  const applicant = applicantFor(companies);
  const item = findItem(categoryName, name, applicant);
  if (!item) {
    toast('Тази услуга вече не се предлага.', 'error');
    location.replace('/');
    return;
  }
  if (item.availability === 'Не се предлага') {
    page(h('div', { class: 'empty' },
      h('span', { class: 'empty__icon' }, icon('alert', 26)),
      h('h1', { class: 'display display--page' }, name),
      h('p', { class: 'muted' }, `Услугата вече не се предлага.${item.info?.availabilityNote ? ` ${item.info.availabilityNote}` : ''}`),
      h('a', { class: 'btn', href: categoryHref(categoryName) }, `Към „${catLabel(categoryName)}“`)));
    return;
  }
  const info = item.info || {};
  const related = state.meta.catalog.find((x) => x.name === categoryName).services.filter((x) => x !== name)
    .map((x) => findItem(categoryName, x, applicant)).filter((x) => x && x.availability !== 'Не се предлага').slice(0, 4);
  const copy = h('button', {
    class: 'btn btn--ghost btn--small', type: 'button',
    onclick: async () => {
      try {
        await navigator.clipboard.writeText(`${location.origin}${detailsHref(categoryName, name)}`);
        toast('Връзката е копирана.');
      } catch {
        toast('Не успяхме да копираме връзката.', 'error');
      }
    },
  }, icon('copy', 16), 'Копирайте връзката');

  page(
    h('nav', { class: 'crumbs', 'aria-label': 'Път' }, h('a', { href: '/' }, 'Услуги'), h('span', { 'aria-hidden': 'true' }, ' / '),
      h('a', { href: categoryHref(categoryName) }, catLabel(categoryName))),
    h('header', { class: 'title-block title-block--row' },
      h('div', { class: 'title-block__text' },
        h('p', { class: 'eyebrow' }, catLabel(categoryName)),
        h('h1', { class: 'display display--page' }, name),
        h('p', { class: 'hero__lead' }, serviceText(item))),
      h('div', { class: 'row' }, favButton(item), copy)),
    h('div', { class: 'with-aside' },
      h('div', { class: 'main-stack' },
        item.availability && h('div', { class: 'alert alert--warn', role: 'status' }, h('strong', {}, 'Временно не приемаме заявки за тази услуга. '), info.availabilityNote || 'Пишете ни, ако е спешно.'),
        info.outcome && h('section', { class: 'panel panel--small' }, h('h2', {}, 'Какво получавате'), h('p', {}, info.outcome)),
        h('section', { class: 'panel stack' },
          h('div', { class: 'panel__head' }, h('h2', {}, 'Цена и срок'),
            h('p', { class: 'muted' }, 'Цената на БУЛАДМИН е за нашата работа. Държавната такса се плаща на институцията.')),
          priceTable(item),
          variantsTable(item),
          officeLookup(item, name),
          packageTable(item)),
        info.checklist?.length > 0 && h('section', { class: 'panel panel--small' }, h('h2', {}, 'Какво да подготвите'),
          h('ul', { class: 'checklist' }, info.checklist.map((x) => h('li', {}, icon('tick', 18), h('span', {}, x))))),
        h('section', { class: 'panel panel--small' }, h('h2', {}, 'Как протича'),
          h('ol', { class: 'numbered muted' },
            h('li', {}, hasForm(item) ? 'Попълвате онлайн формуляра. Отнема няколко минути.' : 'Описвате накратко какво е нужно.'),
            h('li', {}, 'Преглеждаме данните и Ви пишем в портала, ако нещо липсва.'),
            h('li', {}, 'Получавате оферта с точната цена и държавната такса и плащате по банков път.'),
            h('li', {}, 'Подаваме документите и следим докрай. Готовия документ получавате в портала или с куриер.'))),
        related.length > 0 && h('section', { class: 'stack-tight' }, h('h2', { class: 'strip__title' }, `Още в „${catLabel(categoryName)}“`),
          h('div', { class: 'service-grid service-grid--compact' }, related.map((s) => serviceCard(s))))),
      h('aside', { class: 'aside-stack' },
        h('section', { class: 'navy-card' },
          crescents('navy-card__crescents'),
          h('h2', {}, item.available ? 'Заявете услугата' : onlyFor(item)),
          h('dl', {},
            h('dt', {}, 'Кой може'), h('dd', {}, item.types.map((t) => PERSON_SIDE[t] || t).join(' и ')),
            h('dt', {}, 'Заявяване'), h('dd', {}, formLabel(item)),
            h('dt', {}, 'БУЛАДМИН'), h('dd', {}, feeText(item)),
            h('dt', {}, 'Държавна такса'), h('dd', {}, stateFeeText(item))),
          h('div', { class: 'navy-card__action' }, item.available
            ? orderButton(item, { large: true })
            : h('p', { class: 'small' }, item.availability ? (info.availabilityNote || 'Временно не приемаме заявки.') : item.types.includes('Юридическо лице') ? 'Изберете фирма от „Моите фирми“ в каталога или влезте с фирмен профил.' : 'Услугата е за физически лица.')),
          isGuest() && h('p', { class: 'navy-card__note' }, 'Ще Ви помолим да влезете с профила си в БУЛАДМИН.')),
        h('section', { class: 'panel panel--tint panel--small' }, h('h2', {}, 'Имате въпрос?'),
          h('p', { class: 'muted' }, 'Пишете ни на ', h('a', { href: 'mailto:call@buladmin.eu' }, 'call@buladmin.eu'), ' или ', h('a', { href: 'https://booking.buladmin.eu/' }, 'запазете час'), '.')))),
  );
}

// --- Формуляр на избраната услуга ---

const STEPS = ['Изберете услуга', 'Попълнете данните', 'Следете заявката'];
const stepBar = (current) => h('ol', { class: 'stages stages--steps', 'aria-label': `Стъпка ${current + 1} от ${STEPS.length}` }, STEPS.map((label, i) =>
  h('li', { class: i < current ? 'is-done' : i === current ? 'is-current' : '', 'aria-current': i === current ? 'step' : null },
    h('span', { class: 'stages__bar', 'aria-hidden': 'true' }),
    h('span', { class: 'stages__label' }, h('span', { class: 'stages__dot', 'aria-hidden': 'true' }, i < current ? icon('tick', 14) : String(i + 1)), label))));

function summaryCard(title, rows) {
  return h('section', { class: 'navy-card' },
    crescents('navy-card__crescents'),
    h('h2', {}, title),
    h('dl', {}, rows.filter(([, value]) => value).map(([label, value]) => [h('dt', {}, label), h('dd', {}, value)])));
}

async function viewService(categoryName, service) {
  if (isGuest()) {
    location.replace(detailsHref(categoryName, service));
    return;
  }
  loading();
  const companies = await usableCompanies();
  const c = state.client;
  const item = findItem(categoryName, service, null);
  if (!item || item.availability) {
    if (item) toast(item.availability === 'Временно спряна' ? 'Услугата временно не се предлага.' : 'Услугата вече не се предлага.', 'error');
    location.replace(item ? detailsHref(categoryName, service) : '/');
    return;
  }
  const { category, info, definition } = item;
  if (draft?.service !== service) {
    draft = { category, service, details: '', identityNumber: '', form: null, peopleInformed: false, fields: {}, companyId: applyFor, variant: '', discount: null, have: [] };
  }
  const pack = packageOf(item);
  // Много администрации: клиентът избира администрацията и скоростта; таксата е от регистъра.
  const officeMode = (info?.officeCount || 0) > 0;
  let offices = null;
  const officeVariant = () => {
    const o = offices?.find((x) => x.batch === draft.office);
    const t = o?.tiers.find((x) => x.tier === draft.tier) || o?.tiers[0];
    return o && t ? { label: `${o.name}${TIER_LABEL[t.tier]}`, stateFeeCents: t.stateFeeCents, days: t.days } : null;
  };
  const chosenNeed = () => pack.filter((x) => !(draft.have || []).includes(x.label));
  const variants = info?.variants || [];
  if (variants.length && !variants.some((v) => v.label === draft.variant)) draft.variant = variants[0].label;
  const chosenVariant = () => (officeMode ? officeVariant() : variants.find((v) => v.label === draft.variant) || null);
  const alert = h('div', { 'aria-live': 'polite' });
  const submit = h('button', { class: 'btn btn--large', type: 'submit' }, icon('send', 18), 'Изпратете заявката');
  const applicantName = clientName(c);
  const asideRows = () => {
    const company = companies.find((x) => x.id === draft.companyId);
    const p = pricesOf(item, chosenVariant(), chosenNeed());
    return [
      ['Заявител', applicantName],
      ['Като', company ? 'представител на фирма' : (isCompany(c) ? 'Юридическо лице' : c.personType || 'Физическо лице')],
      ['Фирма', company ? `${company.companyName}, ЕИК ${company.eik}` : (isCompany(c) ? `ЕИК ${c.eik}` : '')],
      [officeMode ? 'Администрация' : 'Вариант', officeMode ? officeVariant()?.label || 'изберете' : draft.variant],
      ['Пакет', pack.length ? `нужни ${chosenNeed().length} от ${pack.length}` : ''],
      ['БУЛАДМИН', pack.length && !chosenNeed().length ? '—' : feeText(item, chosenVariant(), chosenNeed())],
      ['Държавна такса', (pack.length && !chosenNeed().length) || (officeMode && !officeVariant()) ? '—' : stateFeeText(item, chosenVariant(), chosenNeed())],
      ['Отстъпка', draft.discount ? `${draft.discount.code}: ${draft.discount.label}` : ''],
      ['Общо', p.total !== null ? `${eur(p.total)} ориентировъчно${draft.discount ? ', преди отстъпката' : ''}` : ''],
      ['Срок', p.days !== null ? `${daysText(p.days)} в институцията` : ''],
    ];
  };
  const aside = h('div', {});
  const paintAside = () => aside.replaceChildren(summaryCard('Вашата заявка', asideRows()));
  paintAside();

  // Много избори (например общини): падащ списък вместо карти.
  const variantLine = (v) => { const p = pricesOf(item, v); return [p.days !== null && daysText(p.days), p.fee !== null && `БУЛАДМИН ${eur(p.fee)}`, `държавна такса ${stateFeeText(item, v)}`].filter(Boolean).join(' · '); };
  const variantNote = h('p', { class: 'small muted' });
  const variantSelect = variants.length > 6 && h('div', { class: 'field full' },
    h('label', { for: 'f-variant' }, 'Изберете вариант', h('span', { class: 'req', 'aria-hidden': 'true' }, ' *')),
    h('select', {
      id: 'f-variant', name: 'variant',
      onchange: (e) => { draft.variant = e.target.value; variantNote.textContent = variantLine(chosenVariant()); paintAside(); },
    }, variants.map((v) => h('option', { value: v.label, selected: draft.variant === v.label }, v.label))),
    variantNote);
  if (variantSelect) variantNote.textContent = variantLine(chosenVariant() || variants[0]);
  const variantPicker = variantSelect || (variants.length > 0 && h('fieldset', { class: 'field full variant-picker' },
    h('legend', {}, 'Изберете вариант', h('span', { class: 'req', 'aria-hidden': 'true' }, ' *')),
    h('div', { class: 'variant-picker__list' }, variants.map((v) => {
      const p = pricesOf(item, v);
      return h('label', { class: 'choice' },
        h('input', {
          type: 'radio', name: 'variant', value: v.label, checked: draft.variant === v.label,
          onchange: () => {
            draft.variant = v.label;
            paintAside();
          },
        }),
        h('span', { class: 'choice__body' }, h('strong', {}, v.label),
          h('span', { class: 'small muted' }, [p.days !== null && daysText(p.days), p.fee !== null && `БУЛАДМИН ${eur(p.fee)}`, `държавна такса ${stateFeeText(item, v)}`].filter(Boolean).join(' · '))));
    }))));

  const tierBox = h('div', { class: 'variant-picker__list' });
  const officeSelect = h('select', { id: 'f-office', name: 'office', disabled: true }, h('option', { value: '' }, 'Зарежда се списъкът…'));
  const paintTiers = () => {
    const o = offices?.find((x) => x.batch === draft.office);
    if (o && !o.tiers.some((t) => t.tier === draft.tier)) draft.tier = 'normal';
    tierBox.replaceChildren(...(o && o.tiers.length > 1 ? o.tiers.map((t) => h('label', { class: 'choice' },
      h('input', { type: 'radio', name: 'tier', value: t.tier, checked: draft.tier === t.tier, onchange: () => { draft.tier = t.tier; paintAside(); } }),
      h('span', { class: 'choice__body' }, h('strong', {}, TIER_NAME[t.tier]), h('span', { class: 'small muted' }, tierText(t))))) : o ? [h('p', { class: 'small muted' }, tierText(o.tiers[0]))] : []));
  };
  const officePicker = officeMode && h('div', { class: 'field full office-picker' },
    h('label', { for: 'f-office' }, 'Администрация', h('span', { class: 'req', 'aria-hidden': 'true' }, ' *'), h('span', { class: 'field__hint' }, ' (например общината, от която е нужен документът)')),
    officeSelect, tierBox);
  if (officeMode) {
    draft.tier ||= 'normal';
    officeSelect.addEventListener('change', () => { draft.office = officeSelect.value; paintTiers(); paintAside(); });
    loadOffices(service).then((list) => {
      offices = list;
      officeSelect.replaceChildren(h('option', { value: '' }, `Изберете (${list.length})`), ...list.map((o) => h('option', { value: o.batch, selected: draft.office === o.batch }, o.name)));
      officeSelect.disabled = false;
      paintTiers();
      paintAside();
    }).catch(() => { officeSelect.replaceChildren(h('option', { value: '' }, 'Списъкът не се зареди. Опреснете страницата.')); });
  }

  // Пакет: за всяко „Нужно е“ или „Имам го“; по подразбиране всичко е нужно.
  const packagePicker = pack.length > 0 && h('fieldset', { class: 'field full package-picker' },
    h('legend', {}, 'Какво Ви трябва от пакета?', h('span', { class: 'req', 'aria-hidden': 'true' }, ' *')),
    h('p', { class: 'small muted' }, 'Отбележете „Имам го“ за документите, които вече имате. Плащате само за нужните.'),
    h('div', { class: 'package-picker__list', 'data-field': 'packageNeed' }, pack.map((x, i) => {
      const have = (draft.have || []).includes(x.label);
      const facts = [x.days !== null && x.days !== undefined && daysText(x.days), x.feeCents !== null && x.feeCents !== undefined && `БУЛАДМИН ${eur(x.feeCents)}`, x.stateFeeCents === 0 ? 'без държавна такса' : x.stateFeeCents !== null && x.stateFeeCents !== undefined && `държавна такса ${eur(x.stateFeeCents)}`].filter(Boolean).join(' · ');
      const row = h('div', { class: `package-item${have ? ' package-item--have' : ''}` },
        h('div', {}, h('div', { class: 'package-item__name', id: `pk-${i}` }, x.label),
          x.note && h('div', { class: 'small muted' }, x.note),
          facts && h('div', { class: 'small muted' }, facts)),
        h('div', { class: 'package-item__choice', role: 'radiogroup', 'aria-labelledby': `pk-${i}` },
          [['need', 'Нужно е'], ['have', 'Имам го']].map(([value, text]) => h('label', {},
            h('input', {
              type: 'radio', name: `pk-${i}`, value, checked: (value === 'have') === have,
              onchange: () => {
                draft.have = (draft.have || []).filter((l) => l !== x.label);
                if (value === 'have') draft.have.push(x.label);
                row.classList.toggle('package-item--have', value === 'have');
                paintAside();
              },
            }), text))));
      return row;
    })));

  // Код за отстъпка: проверява се веднага; отстъпката влиза в офертата върху цената на БУЛАДМИН.
  const discountMsg = h('p', { class: 'small', 'aria-live': 'polite' });
  const discountInput = h('input', { id: 'f-discountCode', name: 'discountCode', value: draft.discount?.code || '', maxlength: 30, autocomplete: 'off', style: 'text-transform:uppercase' });
  const checkDiscount = async () => {
    const code = discountInput.value.trim();
    if (!code) { draft.discount = null; discountMsg.textContent = ''; paintAside(); return; }
    try {
      draft.discount = await api('/discounts/check', { method: 'POST', body: { code, service } });
      discountMsg.className = 'small discount-ok';
      discountMsg.textContent = `Кодът важи: ${draft.discount.label}.`;
    } catch (err) {
      draft.discount = null;
      discountMsg.className = 'small field__error';
      discountMsg.textContent = err.message;
    }
    paintAside();
  };
  const discountField = h('div', { class: 'field full discount-field' },
    h('label', { for: 'f-discountCode' }, 'Код за отстъпка', h('span', { class: 'field__hint' }, ' (ако имате)')),
    h('div', { class: 'row discount-field__row' }, discountInput, h('button', { class: 'btn btn--ghost btn--small', type: 'button', onclick: checkDiscount }, 'Приложете')),
    discountMsg);
  if (draft.discount) discountMsg.textContent = `Кодът важи: ${draft.discount.label}.`;
  const needsIdentityAny = (info ? info.requiresIdentity : category.requiresIdentity) && !hasIdentity(c);

  let body;
  let onSubmit;
  if (definition) {
    draft.form ??= blankForm(definition, c);
    body = [
      h('section', { class: 'panel stack' },
        h('div', { class: 'panel__head' }, h('h2', {}, definition.title),
          h('p', { class: 'muted' }, c.companyName ? `${c.companyName}, ЕИК ${c.eik}` : applicantName)),
        definition.intro && h('div', { class: 'alert alert--warn' }, definition.intro),
        declarationEditor(definition, c, draft.form)),
      h('section', { class: 'panel stack' },
        h('div', { class: 'form__grid' },
          variantPicker,
          officePicker,
          packagePicker,
          needsIdentityAny && field({
            name: 'identityNumber', wrapClass: 'full',
            label: isCompany(c) ? 'ЕГН или ЛНЧ на представляващия' : 'ЕГН или ЛНЧ',
            hint: 'тази услуга го изисква',
            value: draft.identityNumber, inputmode: 'numeric', autocomplete: 'off', maxlength: 10, placeholder: '10 цифри',
          }),
          discountField),
        h('div', { class: 'field' },
          h('label', { for: 'f-details' }, 'Бележка към БУЛАДМИН', h('span', { class: 'field__hint' }, ' (по желание)')),
          h('textarea', { id: 'f-details', name: 'details', maxlength: 4000, value: draft.details, oninput: (e) => { draft.details = e.target.value; } })),
        definition.thirdParties && h('div', { class: 'field' }, h('label', { class: 'check' },
          h('input', { type: 'checkbox', name: 'peopleInformed', checked: draft.peopleInformed, onchange: (e) => { draft.peopleInformed = e.target.checked; } }),
          h('span', {}, 'Потвърждавам, че лицата, чиито данни посочвам, знаят, че ги предоставям на БУЛАДМИН за изпълнението на услугата. ',
            h('a', { href: '/privacy.html#declarations', target: '_blank' }, 'Политика за лични данни')))),
        h('p', { class: 'small muted' }, 'След като подготвим документите, ще Ви ги изпратим през портала за проверка и подпис.')),
    ];
    onSubmit = (values) => ({
      serviceCategory: category.name, service, details: draft.details, form: draft.form, peopleInformed: draft.peopleInformed,
      ...(variants.length ? { variant: draft.variant } : {}),
      ...(pack.length ? { packageNeed: chosenNeed().map((x) => x.label) } : {}),
      ...(officeMode ? { office: draft.office || '', tier: draft.tier || 'normal' } : {}),
      ...(values.identityNumber ? { identityNumber: values.identityNumber } : {}),
      ...(values.discountCode ? { discountCode: values.discountCode } : {}),
    });
  } else {
    const needsIdentity = (info ? info.requiresIdentity : category.requiresIdentity) && !hasIdentity(c);
    const customFields = (info?.fields || []).map((f) => {
      const id = `f-fields.${f.name}`;
      const common = { id, name: `fields.${f.name}`, required: f.required };
      let control;
      if (f.type === 'textarea') control = h('textarea', { ...common, maxlength: 2000 }, draft.fields[f.name] || '');
      else if (f.type === 'select') control = h('select', common, h('option', { value: '' }, 'Изберете'), f.options.map((o) => h('option', { value: o, selected: draft.fields[f.name] === o }, o)));
      else control = h('input', { ...common, type: f.type === 'date' ? 'date' : 'text', inputmode: f.type === 'number' ? 'decimal' : undefined, value: draft.fields[f.name] || '', maxlength: 300 });
      return h('div', { class: `field ${f.type === 'textarea' ? 'full' : ''}` },
        h('label', { for: id }, f.label, f.required ? h('span', { class: 'req', 'aria-hidden': 'true' }, ' *') : h('span', { class: 'field__hint' }, ' (по желание)')),
        control,
        f.hint && h('p', { class: 'small muted' }, f.hint));
    });
    const companySelect = companies.length > 0 && h('div', { class: 'field full' },
      h('label', { for: 'f-companyId' }, 'От чие име заявявате?'),
      h('select', {
        id: 'f-companyId', name: 'companyId',
        onchange: (e) => {
          draft.companyId = e.target.value;
          paintAside();
        },
      }, h('option', { value: '' }, isCompany(c) ? c.companyName : 'За мен'),
        companies.map((x) => h('option', { value: x.id, selected: draft.companyId === x.id }, `${x.companyName}, ЕИК ${x.eik}`))));
    body = [
      h('section', { class: 'panel stack' },
        h('div', { class: 'panel__head' }, h('h2', {}, 'Данни за заявката'),
          h('p', { class: 'muted' }, customFields.length ? 'Попълнете полетата. Задължителните са със звездичка.' : pack.length ? 'Отбележете какво Ви трябва от пакета.' : 'Опишете накратко какво трябва да се свърши.')),
        info?.description && h('p', {}, info.description),
        info?.checklist?.length > 0 && h('div', { class: 'alert alert--info' }, h('strong', {}, 'Подгответе: '), info.checklist.join(', ')),
        h('div', { class: 'form__grid' },
          variantPicker,
          officePicker,
          packagePicker,
          companySelect,
          customFields,
          needsIdentity && field({
            name: 'identityNumber', wrapClass: 'full',
            label: isCompany(c) ? 'ЕГН или ЛНЧ на представляващия' : 'ЕГН или ЛНЧ',
            hint: 'тази услуга го изисква',
            value: draft.identityNumber, inputmode: 'numeric', autocomplete: 'off', maxlength: 10, placeholder: '10 цифри',
          }),
          h('div', { class: 'field full' },
            h('label', { for: 'f-details' }, customFields.length || pack.length ? 'Бележка към БУЛАДМИН' : 'Какво трябва да се свърши?',
              customFields.length || pack.length ? h('span', { class: 'field__hint' }, ' (по желание)') : h('span', { class: 'req', 'aria-hidden': 'true' }, ' *')),
            h('textarea', { id: 'f-details', name: 'details', maxlength: 4000, value: draft.details, placeholder: pack.length ? 'Например: име и последен адрес на починалия, какво знаете за имотите.' : 'Например: нужна ми е актуална скица на апартамент в София.' }),
            h('p', { class: 'small muted' }, 'Не пишете ЕГН или данни за здраве в описанието.')),
          discountField)),
    ];
    onSubmit = (values) => {
      draft.details = values.details;
      draft.identityNumber = values.identityNumber || '';
      draft.companyId = values.companyId || '';
      const fields = {};
      for (const [key, value] of Object.entries(values)) if (key.startsWith('fields.')) fields[key.slice(7)] = value;
      draft.fields = fields;
      const out = Object.fromEntries(Object.entries(values).filter(([key]) => !key.startsWith('fields.')));
      out.serviceCategory = category.name;
      out.service = service;
      if (variants.length) out.variant = draft.variant;
      if (pack.length) out.packageNeed = chosenNeed().map((x) => x.label);
      if (officeMode) { out.office = draft.office || ''; out.tier = draft.tier || 'normal'; }
      for (const key of Object.keys(out)) if (/^pk-\d+$/.test(key)) delete out[key];
      if (info?.fields?.length) out.fields = fields;
      if (!out.discountCode) delete out.discountCode;
      return out;
    };
  }

  const form = h('form', { class: 'form service-form', novalidate: true },
    body,
    alert,
    h('div', { class: 'form-actions' },
      h('a', { class: 'btn btn--ghost', href: detailsHref(category.name, service) }, icon('back', 18), 'Назад'),
      submit));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    alert.replaceChildren();
    submit.disabled = true;
    try {
      const { request } = await api('/requests', { method: 'POST', body: onSubmit(formValues(form)) });
      state.me = await api('/me');
      state.client = state.me.client;
      draft = null;
      myRequests = null;
      toast('Заявката е изпратена.');
      location.hash = `#/r/${request.id}`;
    } catch (err) {
      showFieldErrors(form, err.fields);
      showError(alert, err.message);
      submit.disabled = false;
    }
  });

  const next = (info?.checklist?.length ? ['Преглеждаме данните и Ви пишем, ако нещо липсва.', `Подготвяме документите. Ще Ви трябват: ${info.checklist.join(', ')}.`]
    : ['Преглеждаме данните и Ви пишем, ако нещо липсва.', 'Изпращаме Ви оферта с точната цена и държавната такса.'])
    .concat('Подаваме в институцията и следим докрай. Всичко виждате тук.');
  page(
    h('a', { class: 'back', href: detailsHref(category.name, service) }, icon('back', 16), 'Към описанието на услугата'),
    h('header', { class: 'title-block' }, h('p', { class: 'eyebrow' }, catLabel(category.name)), h('h1', { class: 'display display--page' }, service)),
    stepBar(1),
    h('div', { class: 'with-aside' },
      form,
      h('aside', { class: 'aside-stack' },
        aside,
        info?.stateFeeNote && h('p', { class: 'small muted' }, `Държавна такса: ${info.stateFeeNote}.`),
        h('section', { class: 'panel panel--small' }, h('h2', {}, 'Какво следва'), h('ol', { class: 'numbered muted' }, next.map((t) => h('li', {}, t)))),
        h('section', { class: 'panel panel--tint panel--small' }, h('h2', {}, 'Имате въпрос?'),
          h('p', { class: 'muted' }, 'Напишете ни в заявката след изпращането или на ', h('a', { href: 'mailto:call@buladmin.eu' }, 'call@buladmin.eu'), '. Отговаряме в работно време.')))),
  );
}

// --- Документи, поискани от оператора ---

const OPEN_DOC = ['Изискан', 'Нужна корекция'];
const ACCEPT = '.pdf,.jpg,.jpeg,.png,.heic,.heif,.docx,application/pdf,image/jpeg,image/png,image/heic';
const MAX_BYTES = 10 * 1024 * 1024;

const DOC_ICON = { 'Приет': 'tick', 'Нужна корекция': 'alert', 'Изискан': 'clock', 'Изпратен': 'upload' };
const maskEmail = (email) => {
  const [user, domain] = String(email || '').split('@');
  return domain ? `${user.slice(0, 1)}•••@${domain}` : '';
};
const longDate = new Intl.DateTimeFormat('bg-BG', { day: 'numeric', month: 'long', year: 'numeric' });
const longDay = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : longDate.format(d);
};

// Документите, които БУЛАДМИН е изпратил по заявката. Изтеглят се само оттук, не идват по имейл.
function receivedSection(files) {
  const received = files.filter((f) => f.source === 'Оператор').reverse();
  return h('section', { class: 'panel panel--small', 'aria-labelledby': 'received-title' },
    h('h2', { id: 'received-title' }, 'Документи от БУЛАДМИН'),
    received.length
      ? h('ul', { class: 'download-list' }, received.map((f) => h('li', {},
        h('a', { href: `/api/files/${f.id}`, download: f.fileName }, icon('download', 20),
          h('span', {}, f.fileName, h('span', { class: 'muted' }, ` · ${formatSize(f.size)} · ${formatDate(f.uploadedAt)}`))))))
      : h('p', { class: 'small muted' }, 'Готовите документи ще се появят тук.'));
}

function documentsSection(requestId, documents, files) {
  if (!documents.length) return null;
  const reload = async () => {
    const y = window.scrollY;
    await viewRequest(requestId);
    window.scrollTo(0, y);
  };
  const current = (doc, status) => files.filter((f) => f.docId === doc.id && f.round === doc.round && f.fileStatus === status && f.source !== 'Оператор');
  const open = documents.filter((d) => OPEN_DOC.includes(d.docStatus));
  const accepted = documents.filter((d) => d.docStatus === 'Приет').length;
  const ready = open.every((d) => current(d, 'Чернова').length > 0);

  const fileRow = (f, removable) => h('li', { class: 'file-row' },
    icon('doc', 18),
    h('span', { class: 'file-row__name' },
      h('a', { href: `/api/files/${f.id}`, download: f.fileName }, f.fileName),
      h('span', { class: 'small muted' }, ` · ${formatSize(f.size)}${removable ? ' · готов за изпращане' : ''}`)),
    removable && h('button', {
      class: 'link-btn link-btn--strong', type: 'button', 'aria-label': `Премахнете ${f.fileName}`,
      onclick: async () => {
        try {
          await api(`/requests/${encodeURIComponent(requestId)}/files/${encodeURIComponent(f.id)}`, { method: 'DELETE' });
          await reload();
        } catch (err) {
          toast(err.message, 'error');
        }
      },
    }, 'Премахнете'));

  const uploader = (doc) => {
    const status = h('div', { class: 'small', 'aria-live': 'polite' });
    const input = h('input', { type: 'file', multiple: true, accept: ACCEPT, id: `file-${doc.id}`, class: 'sr-only' });
    const send = async (list) => {
      const chosen = [...list];
      for (const [i, file] of chosen.entries()) {
        if (file.size > MAX_BYTES) {
          toast(`${file.name}: файлът е над 10 MB.`, 'error');
          continue;
        }
        status.textContent = `Качва се ${i + 1} от ${chosen.length}: ${file.name}…`;
        try {
          await uploadFile(`/requests/${encodeURIComponent(requestId)}/documents/${encodeURIComponent(doc.id)}/files`, file);
        } catch (err) {
          toast(`${file.name}: ${err.message}`, 'error');
        }
      }
      await reload();
    };
    input.addEventListener('change', () => send(input.files));
    const zone = h('label', { class: 'dropzone', for: input.id },
      icon('upload', 28),
      h('strong', {}, 'Изберете файл или го пуснете тук'),
      h('span', { class: 'small muted' }, 'PDF, JPG, PNG, HEIC или DOCX, до 10 MB'));
    zone.addEventListener('dragover', (event) => { event.preventDefault(); zone.classList.add('is-over'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('is-over'));
    zone.addEventListener('drop', (event) => {
      event.preventDefault();
      zone.classList.remove('is-over');
      send(event.dataTransfer.files);
    });
    const fromVault = h('button', {
      class: 'link-btn link-btn--strong small', type: 'button',
      onclick: async () => { if (await pickFromVault(requestId, doc.id)) { toast('Документът е приложен.'); await reload(); } },
    }, 'Изберете от „Моите документи“');
    return h('div', { class: 'stack-tight' }, input, zone, fromVault, status);
  };

  const submit = h('button', {
    class: 'btn btn--large', type: 'button', disabled: !ready,
    onclick: async () => {
      const yes = await confirmDialog({
        title: 'Изпращане на документите',
        text: 'След изпращане не можете да променяте файловете. Ще можете да качите отново само ако служител поиска корекция или нов документ.',
        confirmLabel: 'Изпратете',
      });
      if (!yes) return;
      try {
        await api(`/requests/${encodeURIComponent(requestId)}/documents/submit`, { method: 'POST' });
        toast('Документите са изпратени.');
        await reload();
      } catch (err) {
        toast(err.message, 'error');
      }
    },
  }, 'Изпратете документите');

  return h('section', { class: `panel stack ${open.length ? 'panel--attention' : ''}`, id: 'documents', 'aria-labelledby': 'docs-title' },
    h('div', { class: 'panel__head panel__head--row' },
      h('h2', { id: 'docs-title' }, open.length ? 'Нужни са документи' : 'Документи'),
      h('span', { class: 'muted' }, `${accepted} от ${documents.length} приети`)),
    h('ul', { class: 'doc-list' }, documents.map((doc) => {
      const isOpen = OPEN_DOC.includes(doc.docStatus);
      const drafts = current(doc, 'Чернова');
      const sent = files.filter((f) => f.docId === doc.id && f.fileStatus === 'Изпратен');
      const older = files.filter((f) => f.docId === doc.id && f.fileStatus === 'Заменен');
      const latest = sent[sent.length - 1];
      const sub = doc.docStatus === 'Нужна корекция' ? (doc.round > 1 ? `Опит ${doc.round}` : 'Нужен е нов вариант')
        : latest && !isOpen ? `${latest.fileName} · ${formatSize(latest.size)} · изпратен на ${formatDate(latest.uploadedAt)}`
          : doc.note;
      return h('li', { class: `doc doc--${DOC_ICON[doc.docStatus] || 'clock'} ${doc.docStatus === 'Нужна корекция' ? 'doc--fix' : ''}` },
        h('div', { class: 'doc__head' },
          icon(DOC_ICON[doc.docStatus] || 'clock', 24),
          h('div', { class: 'doc__title' }, h('strong', {}, doc.docTitle), sub && h('span', { class: 'small muted' }, sub)),
          h('span', { class: 'pill', 'data-doc': doc.docStatus }, doc.docStatus)),
        doc.note && doc.docStatus === 'Нужна корекция' && h('p', { class: 'small muted' }, doc.note),
        isOpen && doc.dueAt && h('p', { class: 'small deadline' }, icon('clock', 14), `Срок: до ${formatDate(doc.dueAt)}`),
        doc.docStatus === 'Нужна корекция' && h('p', { class: 'doc__fix' }, h('strong', {}, 'Какво да поправите: '), doc.reason),
        isOpen && sent.length > 0 && h('ul', { class: 'file-list' }, sent.map((f) => fileRow(f, false))),
        isOpen && drafts.length > 0 && h('ul', { class: 'file-list file-list--draft' }, drafts.map((f) => fileRow(f, true))),
        isOpen && uploader(doc),
        (older.length > 0 || (!isOpen && sent.length > 1)) && h('details', { class: 'small' }, h('summary', {}, `Всички файлове (${sent.length + older.length})`),
          h('ul', { class: 'file-list' }, [...sent, ...older].map((f) => fileRow(f, false)))));
    })),
    h('div', { class: 'doc-actions' },
      h('p', { class: 'small muted' }, 'Не изпращайте документи по имейл. Тук те стигат само до служителя по заявката.'),
      open.length > 0 && submit),
    open.length > 0 && !ready && h('p', { class: 'small muted' }, 'Качете поне един файл за всеки документ, за да изпратите.'));
}

function stageSentence(r, waiting) {
  if (r.requestStatus === 'Отказана') return h('p', {}, 'Заявката е отказана. Причината е в кореспонденцията по-долу.');
  const step = TRACK.indexOf(r.requestStatus) + 1;
  if (r.requestStatus === 'Получена') return h('p', {}, `Етап ${step} от ${TRACK.length}. `, h('strong', {}, 'Заявката е изпълнена.'), ' Документите от БУЛАДМИН са вдясно.');
  if (waiting) return h('p', {}, `Етап ${step} от ${TRACK.length}. `, h('strong', {}, waiting === 1 ? 'Чакаме от Вас 1 документ.' : `Чакаме от Вас ${waiting} документа.`), ' Качете ги по-долу.');
  return h('p', {}, `Етап ${step} от ${TRACK.length}. Работим по заявката и ще Ви пишем тук, ако нещо е нужно.`);
}

async function viewRequest(id) {
  loading();
  const [{ request: r, events, documents = [], files = [] }, extras] = await Promise.all([
    api(`/requests/${encodeURIComponent(id)}`),
    api(`/requests/${encodeURIComponent(id)}/extras`).catch(() => null),
  ]);
  const reload = async () => {
    const y = window.scrollY;
    await viewRequest(id);
    window.scrollTo(0, y);
  };
  const c = state.client;
  const cards = extras ? clientCards(id, extras, reload, { name: clientName(c), phone: c.phone || '' }) : { main: [], side: [] };
  const waiting = documents.filter((d) => OPEN_DOC.includes(d.docStatus)).length;

  const alert = h('div', { 'aria-live': 'polite' });
  const send = h('button', { class: 'btn', type: 'submit' }, 'Изпратете съобщението');
  const counter = h('span', {}, '0 от 2000 знака');
  const textarea = h('textarea', {
    id: 'f-message', name: 'message', maxlength: 2000, rows: 3, placeholder: 'Напишете въпрос или уточнение',
    oninput: () => { counter.textContent = `${textarea.value.length} от 2000 знака`; },
  });
  const form = h('form', { class: 'composer', novalidate: true },
    h('div', { class: 'field' }, h('label', { for: 'f-message' }, 'Съобщение до БУЛАДМИН'), textarea),
    alert,
    h('div', { class: 'composer__actions' },
      h('span', { class: 'small muted' }, documents.length ? 'Документите качвайте горе, в „Документи“. ' : 'Ctrl + Enter за изпращане. ', counter),
      send));
  textarea.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) form.requestSubmit();
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    send.disabled = true;
    try {
      await api(`/requests/${encodeURIComponent(id)}/messages`, { method: 'POST', body: formValues(form) });
      toast('Съобщението е изпратено.');
      await viewRequest(id);
    } catch (err) {
      showFieldErrors(form, err.fields);
      showError(alert, err.message);
      send.disabled = false;
    }
  });

  page(
    h('nav', { class: 'crumbs', 'aria-label': 'Път' }, h('a', { href: '#/requests' }, 'Моите заявки'), h('span', { 'aria-hidden': 'true' }, ' / '), r.id),
    h('header', { class: 'title-block title-block--row' },
      h('div', { class: 'title-block__text' },
        h('p', { class: 'eyebrow' }, r.serviceCategory),
        h('h1', { class: 'display display--page' }, r.service),
        h('p', { class: 'muted' }, `Заявка ${r.id} · подадена на ${longDay(r.createdAt)}`)),
      h('span', { class: 'status-badge', 'data-status': r.requestStatus }, h('span', { class: 'status-badge__dot', 'aria-hidden': 'true' }), r.requestStatus)),
    h('section', { class: 'panel stage-panel', 'aria-label': 'Етап на заявката' }, tracker(r.requestStatus), stageSentence(r, waiting)),
    h('div', { class: 'with-aside' },
      h('div', { class: 'main-stack' },
        cards.main,
        documentsSection(id, documents, files),
        r.form && (r.formDefinition || state.meta.forms?.[r.formKey])
          ? h('details', { class: 'panel' }, h('summary', { class: 'panel__summary' }, 'Данни във формуляра'), formView(r.formDefinition || state.meta.forms[r.formKey], r.form))
          : r.details && h('section', { class: 'panel panel--small' }, h('h2', {}, 'Какво поискахте'), h('p', { class: 'pre' }, r.details)),
        h('section', { class: 'panel stack', 'aria-labelledby': 'history-title' },
          h('div', { class: 'panel__head panel__head--row' },
            h('h2', { id: 'history-title' }, 'Кореспонденция'),
            h('span', { class: 'muted' }, 'Всичко по заявката на едно място')),
          thread(events, { viewer: 'client' }),
          form)),
      h('aside', { class: 'aside-stack' },
        summaryCard('Заявката', [
          ['Номер', h('span', { class: 'row-tight' }, r.id, copyButton(r.id, 'Копирайте номера'))],
          ['Услуга', r.service],
          ['Заявител', `${clientName(c)}, ${(isCompany(c) ? 'юридическо лице' : (c.personType || 'физическо лице')).toLocaleLowerCase('bg')}`],
          ['Подадена', formatDate(r.createdAt)],
          ['Промяна', formatTime(r.updatedAt || r.createdAt)],
        ]),
        h('section', { class: 'panel panel--small person-card' },
          h('span', { class: 'avatar avatar--mark avatar--large', 'aria-hidden': 'true' }, h('img', { src: '/assets/img/buladmin-mark.svg', alt: '', width: 30, height: 30 })),
          h('div', {}, h('span', { class: 'small muted' }, 'По заявката работи'), h('strong', {}, 'Екипът на БУЛАДМИН'), h('span', { class: 'small muted' }, 'Отговаря тук, в работно време'))),
        cards.side,
        receivedSection(files),
        h('section', { class: 'panel panel--tint panel--small' },
          h('h2', {}, 'Известия по имейл'),
          h('p', { class: 'muted' }, `При ново съобщение или искане за документ Ви пишем на ${maskEmail(c.contactEmail) || 'имейла от профила'}. Самият текст се вижда само тук, в портала.`),
          h('a', { class: 'link-strong', href: '#/profile' }, 'Променете имейла в профила')))),
  );
}

async function viewProfile() {
  loading();
  const { changes } = await api('/profile/changes');
  const c = state.client;
  const pending = changes.find((x) => x.changeStatus === 'Чака');
  const lastRejected = !pending && changes[0]?.changeStatus === 'Отказана' ? changes[0] : null;

  const alert = h('div', { 'aria-live': 'polite' });
  const submit = h('button', { class: 'btn', type: 'submit' }, 'Запазете');
  const contact = contactFields(c);
  if (isCompany(c)) contact[2].querySelector('legend').textContent = 'Седалище и адрес на управление';
  const form = h('form', { class: 'form', novalidate: true },
    identityFields(isCompany(c) ? 'company' : 'individual', c),
    h('div', { class: 'form__grid' }, contact),
    h('p', { class: 'small muted' }, 'Празни полета можете да попълните веднага. Промените по вече въведени данни влизат в сила след одобрение от оператор.'),
    alert,
    h('div', {}, submit));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    alert.replaceChildren();
    submit.disabled = true;
    try {
      const { client, pendingApproval } = await api('/profile', { method: 'PATCH', body: formValues(form) });
      state.client = client;
      showFieldErrors(form, {});
      toast(pendingApproval ? 'Изпратихме промяната за одобрение.' : 'Данните са запазени.');
      await viewProfile();
      return;
    } catch (err) {
      showFieldErrors(form, err.fields);
      showError(alert, err.message);
    }
    submit.disabled = false;
  });

  page(
    pageHead('Моите данни', `${c.personType} · вход чрез ${loginLabel(c)}`),
    pending && h('div', { class: 'alert alert--warn banner', role: 'status' }, icon('clock'),
      h('div', { class: 'banner__text' }, h('strong', {}, 'Чака одобрение от оператор'), h('p', {}, `${pending.changedFields}. Дотогава важат старите данни.`))),
    lastRejected && h('div', { class: 'alert alert--error banner' }, icon('alert'),
      h('div', { class: 'banner__text' }, h('strong', {}, 'Промяната е отказана'), h('p', {}, `${lastRejected.changedFields}. Причина: ${lastRejected.reason}`))),
    h('div', { class: 'stack narrow' },
      h('div', { class: 'card' }, h('h2', { class: 'card__title' }, 'Лични данни и контакт'), form),
      profileCard()),
  );
}

async function viewPrivacy() {
  loading();
  const { requests } = await api('/privacy-requests');
  const { privacyRights, dpoEmail } = state.meta;
  const alert = h('div', { 'aria-live': 'polite' });
  const submit = h('button', { class: 'btn', type: 'submit' }, 'Изпратете искането');
  const form = h('form', { class: 'form', novalidate: true },
    h('div', { class: 'field' },
      h('label', { for: 'f-rightType' }, 'Какво искате да упражните?'),
      h('select', { id: 'f-rightType', name: 'rightType' },
        h('option', { value: '' }, 'Изберете право'),
        privacyRights.map((r) => h('option', { value: r }, r)))),
    h('div', { class: 'field' },
      h('label', { for: 'f-details' }, 'Описание', h('span', { class: 'field__hint' }, ' (не пишете ЕГН тук)')),
      h('textarea', { id: 'f-details', name: 'details', maxlength: 4000 })),
    alert,
    h('div', {}, submit));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    alert.replaceChildren();
    submit.disabled = true;
    try {
      await api('/privacy-requests', { method: 'POST', body: formValues(form) });
      toast('Искането е изпратено.');
      await viewPrivacy();
    } catch (err) {
      showFieldErrors(form, err.fields);
      showError(alert, err.message);
      submit.disabled = false;
    }
  });
  page(
    pageHead('Лични данни', 'Упражнете правата си по Регламент (ЕС) 2016/679 и Закона за защита на личните данни.'),
    h('div', { class: 'split' },
      h('div', { class: 'stack' },
        requests.length > 0
          ? h('div', { class: 'stack-tight' }, requests.map((p) =>
              h('article', { class: 'card card--compact' },
                h('div', { class: 'req-card__top' },
                  h('strong', {}, p.rightType),
                  h('span', { class: 'pill', 'data-privacy': p.privacyStatus }, p.privacyStatus)),
                h('p', { class: 'small muted' }, `№ ${p.id} · подадено на ${formatDate(p.createdAt)} · срок до ${formatDate(p.dueAt)}`),
                p.details && h('p', { class: 'pre small', style: 'margin-top:8px' }, p.details),
                p.response && h('div', { class: 'alert alert--ok', style: 'margin-top:10px' }, h('strong', {}, 'Отговор: '), p.response))))
          : emptyState('shield', 'Нямате подадени искания', 'Можете да поискате достъп до данните си, поправка, изтриване и други.'),
        h('div', { class: 'card' }, h('h2', { class: 'card__title' }, 'Ново искане'), form)),
      h('aside', { class: 'stack side-sticky' },
        h('div', { class: 'card card--tint' },
          h('h2', { class: 'card__title' }, 'Как работи'),
          h('ul', { class: 'bullets small' },
            h('li', {}, 'Отговаряме до един месец.'),
            h('li', {}, 'При сложни искания срокът може да се удължи с два месеца и ще Ви уведомим.'),
            h('li', {}, 'Отговорът се вижда тук и получавате известие по имейл.')),
          h('p', { class: 'small', style: 'margin-top:12px' }, 'Длъжностно лице по защита на данните: ', h('a', { href: `mailto:${dpoEmail}` }, dpoEmail), '.'),
          h('p', { class: 'small', style: 'margin-top:6px' }, h('a', { href: '/privacy.html' }, 'Политика за лични данни'))))),
  );
}

async function route() {
  const hash = location.hash.replace(/^#/, '') || '/';
  try {
    const m = hash.match(/^\/r\/([\w-]+)$/);
    let m2;
    if (m) await viewRequest(m[1]);
    else if ((m2 = hash.match(/^\/new\/([^/?]+)\/([^/?]+)$/))) await viewService(decodeURIComponent(m2[1]), decodeURIComponent(m2[2]));
    else if ((m2 = hash.match(/^\/usluga\/([^/?]+)\/([^/?]+)$/))) await viewServiceDetails(decodeURIComponent(m2[1]), decodeURIComponent(m2[2]));
    else if (/^\/(\?.*)?$/.test(hash) && fromPath()?.service) await viewServiceDetails(fromPath().category, fromPath().service);
    else if (/^\/(\?.*)?$/.test(hash) && fromPath()?.missing) {
      page(h('div', { class: 'empty' }, h('span', { class: 'empty__icon' }, icon('search', 26)), h('h1', {}, 'Няма такава услуга'),
        h('p', { class: 'muted' }, 'Може адресът да е сменен. Потърсете услугата в каталога.'), h('a', { class: 'btn', href: '/' }, 'Към каталога')));
    }
    else if (isGuest() && !/^\/(\?.*)?$/.test(hash)) location.replace('/vhod.html');
    else if (hash === '/requests') await viewRequests();
    else if ((m2 = hash.match(/^\/for\/([\w-]+)$/))) {
      // Заявка за фирма от „Моите фирми“: каталогът се отваря с избрана фирма.
      applyFor = m2[1];
      location.replace('#/');
    }
    else if (hash === '/profile') await viewProfile();
    else if (hash === '/privacy') await viewPrivacy();
    else if (hash === '/documents') await viewDocuments(page);
    else if (hash === '/companies') await viewCompanies(page);
    else if ((m2 = hash.match(/^\/companies\/([\w-]+)$/))) await viewCompany(page, m2[1]);
    else if ((m2 = hash.match(/^\/invite\/([\w-]+)$/))) viewInvite(page, m2[1]);
    else await viewCatalog();
  } catch (err) {
    if (err.status === 401) return location.replace('/vhod.html');
    fatal(main, err);
  }
}

async function rerender() {
  const y = window.scrollY;
  silent = true;
  try {
    await route();
  } finally {
    silent = false;
  }
  window.scrollTo(0, y);
}

// Какво се следи зависи от отворения екран. Каталогът и формулярът на услуга не се опресняват.
function liveSource(path) {
  const m = path.match(/^\/r\/([\w-]+)$/);
  if (m) return `/requests/${encodeURIComponent(m[1])}`;
  if (path === '/requests') return '/requests';
  if (path === '/profile') return '/profile/changes';
  if (path === '/privacy') return '/privacy-requests';
  return null;
}

async function liveTick() {
  const path = location.hash.replace(/^#/, '') || '/';
  const source = liveSource(path);
  if (!source) return;
  const sig = JSON.stringify(await api(source));
  const changed = lastLive.key === path && lastLive.sig !== sig;
  lastLive = { key: path, sig };
  if (!changed) return;
  if (path === '/profile') {
    state.me = await api('/me');
    state.client = state.me.client;
  }
  if (canRefreshNow()) await rerender();
  else showUpdateBar(rerender);
}

// Без вход се вижда само каталогът; останалото води към входа.
async function initGuest(me) {
  const meta = await api('/meta');
  state = { me, meta, client: null };
  shell = mountShell({
    layout: 'top',
    guest: true,
    nav: () => [{ key: 'services', href: '/', label: 'Услуги', icon: 'grid', match: /^\/(\?.*|(new|usluga)\/.*)?$/ }],
  });
  main = shell.main;
  window.addEventListener('hashchange', () => route());
  await route();
}

async function init() {
  const me = await api('/me');
  if (!me.authenticated) return initGuest(me);
  if (me.operator && !me.client) return location.replace('/admin.html');
  if (!me.client) return location.replace('/register.html');
  const meta = await api('/meta');
  state = { me, meta, client: me.client };
  shell = mountShell({
    layout: 'top',
    user: clientName(me.client),
    detail: isCompany(me.client) ? 'Юридическо лице' : (me.client.personType || 'Физическо лице'),
    nav: () => [
      { key: 'services', href: '/', label: 'Услуги', icon: 'grid', match: /^\/(\?.*|(new|usluga)\/.*)?$/ },
      { key: 'requests', href: '/#/requests', label: 'Моите заявки', icon: 'inbox', match: /^\/(requests|r\/.*)$/ },
      { key: 'documents', href: '/#/documents', label: 'Документи', icon: 'doc', match: /^\/documents$/ },
      { key: 'companies', href: '/#/companies', label: 'Моите фирми', icon: 'building', match: /^\/(companies|invite)(\/.*)?$/ },
    ],
    menu: () => [
      { href: '/#/profile', label: 'Моите данни', icon: 'user', match: /^\/profile$/ },
      { href: '/#/privacy', label: 'Лични данни', icon: 'shield', match: /^\/privacy$/ },
    ],
  });
  main = shell.main;
  api('/requests').then(({ requests }) => shell.setBadges({ requests: waitingCount(requests) })).catch(() => {});
  window.addEventListener('hashchange', () => route());
  await route();
  startLive({ intervalMs: LIVE_INTERVAL_MS, tick: liveTick, onOnline: shell.setOnline, loginUrl: '/' });
}

init().catch((err) => fatal(mount({}), err));
