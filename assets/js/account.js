import {
  api, canRefreshNow, CATEGORY_ICONS, confirmDialog, contactFields, copyButton, crescents, emptyState, fatal, field, formatDate, formatSize, formatTime, formValues, formView, h,
  fillField, icon, identityFields, initials, isShown, registerLookup, thread, TRACK, uploadFile,
  loginLabel, markClean, mount, mountShell, pageHead, profileCard, progress, showError, showFieldErrors, showUpdateBar, startLive, statusPill, timeAgo,
  toast, tracker,
} from './core.js?v=ed135d9db3';
import {
  pickFromVault, viewCompanies, viewCompany, viewDocuments, viewInvite,
} from './moi.js?v=ed135d9db3';
import { clientCards, eur } from './request-extras.js?v=ed135d9db3';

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
    const types = { email: 'email', date: 'date' };
    const inputmode = { egn: 'numeric', eik: 'numeric', amount: 'decimal', percent: 'decimal' }[f.kind];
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

const PERSON_SIDE = { 'Физическо лице': 'Физически лица', 'Юридическо лице': 'Фирми' };
const BOTH = ['Физическо лице', 'Юридическо лице'];
let catalogView = { q: '', category: '' };
let applyFor = ''; // id на фирма от „Моите фирми“, от чието име се заявява; празно е за самия клиент
let myCompanies = null;
let draft = null;

const serviceHref = (category, service) => `#/new/${encodeURIComponent(category)}/${encodeURIComponent(service)}`;
const priceLine = (service) => {
  const fee = state.meta.serviceInfo?.[service]?.feeCents;
  return fee ? `от ${eur(fee)}` : '';
};

async function usableCompanies() {
  if (!myCompanies) {
    myCompanies = await api('/companies').then(({ companies }) => companies.filter((x) => x.role !== 'Само преглед')).catch(() => []);
  }
  return myCompanies;
}

// Кой е заявителят: самият клиент или избраната фирма. От това зависят видимите услуги.
function applicantFor(companies) {
  const c = state.client;
  const company = companies.find((x) => x.id === applyFor);
  if (company) return { personType: 'Юридическо лице', companyName: company.companyName, eik: company.eik, company };
  return { personType: isCompany(c) ? 'Юридическо лице' : (c.personType || 'Физическо лице'), companyName: c.companyName, eik: c.eik };
}

function catalogFor(applicant) {
  const info = state.meta.serviceInfo || {};
  return state.meta.catalog.map((category) => ({
    name: category.name,
    category,
    services: category.services.map((service) => {
      const types = info[service]?.personTypes || (category.companyOnly ? ['Юридическо лице'] : BOTH);
      const available = types.includes(applicant.personType) && (!category.companyOnly || !!applicant.companyName);
      return { name: service, category, info: info[service], types, available };
    }),
  })).filter((group) => group.services.length);
}

function serviceMeta(item) {
  const { forms = {}, serviceForms = {} } = state.meta;
  const definition = forms[serviceForms[item.name]];
  const parts = [];
  if (definition) parts.push(`Формуляр · ${definition.sections.length} ${definition.sections.length === 1 ? 'раздел' : 'раздела'}`);
  else if (item.info?.fields?.length) parts.push(`Формуляр · ${item.info.fields.length} ${item.info.fields.length === 1 ? 'поле' : 'полета'}`);
  else parts.push('Кратко описание');
  const price = priceLine(item.name);
  if (price) parts.push(price);
  return parts.join(' · ');
}

// Кратко описание за услугите без собствено описание от конструктора.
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
  const { forms = {}, serviceForms = {} } = state.meta;
  if (forms[serviceForms[item.name]]) return 'Попълвате данните по официалния образец онлайн, а ние проверяваме и подаваме.';
  return CATEGORY_TEXT[item.category.name] || 'Опишете накратко какво е нужно. Ние подготвяме и подаваме документите.';
}

const serviceCard = (item) => h('article', { class: `service-card ${item.available ? '' : 'is-unavailable'}` },
  h('div', { class: 'service-card__top' },
    h('span', { class: 'service-card__icon' }, icon(CATEGORY_ICONS[item.category.name] || 'doc', 22)),
    h('span', { class: 'eyebrow' }, item.category.name)),
  h('h3', {}, item.name),
  h('p', { class: 'service-card__text' }, serviceText(item)),
  h('div', { class: 'who' }, item.types.map((t) => h('span', { class: 'who__tag' }, PERSON_SIDE[t] || t))),
  h('div', { class: 'service-card__foot' },
    h('span', { class: 'small muted' }, serviceMeta(item)),
    item.available
      ? h('a', { class: 'btn btn--small', href: serviceHref(item.category.name, item.name), 'aria-label': `Заявете: ${item.name}` }, 'Заявете')
      : h('span', { class: 'service-card__only' }, item.types.includes('Юридическо лице') ? 'Само за фирми' : 'Само за физически лица')));

async function viewCatalog() {
  loading();
  const companies = await usableCompanies();
  if (applyFor && !companies.some((x) => x.id === applyFor)) applyFor = '';
  const c = state.client;
  const applicant = applicantFor(companies);
  const groups = catalogFor(applicant);
  const all = groups.flatMap((g) => g.services);
  const firstName = c.firstName || c.companyName || '';

  const grid = h('div', { class: 'service-grid' });
  const heading = h('h2', {});
  const count = h('span', { class: 'small muted' });
  const cats = h('ul', { class: 'cat-list' });

  const render = () => {
    const q = norm(catalogView.q.trim());
    const pool = catalogView.category ? all.filter((s) => s.category.name === catalogView.category) : all;
    const found = pool.filter((s) => !q || norm(`${s.name} ${s.category.name} ${s.info?.description || ''}`).includes(q))
      .sort((a, b) => Number(b.available) - Number(a.available));
    heading.textContent = q ? `Резултати за „${catalogView.q.trim()}“` : catalogView.category || 'Всички услуги';
    const unavailable = found.filter((s) => !s.available).length;
    count.textContent = `${found.length} ${found.length === 1 ? 'услуга' : 'услуги'}${unavailable ? ` · ${unavailable} не са за ${applicant.personType === 'Юридическо лице' ? 'фирми' : 'физически лица'}` : ''}`;
    grid.replaceChildren(...(found.length
      ? found.map(serviceCard)
      : [h('div', { class: 'empty service-grid__empty' },
        h('span', { class: 'empty__icon' }, icon('search', 26)),
        h('h3', {}, 'Не намерихме такава услуга'),
        h('p', { class: 'muted' }, 'Опитайте с друга дума или изберете категория. Ако услугата я няма, изберете най-близката и я опишете.'))]));
    cats.replaceChildren(...[{ name: '', label: 'Всички услуги', n: all.length }, ...groups.map((g) => ({ name: g.name, label: g.name, n: g.services.length }))].map((x) =>
      h('li', {}, h('button', {
        type: 'button', class: 'cat-list__item', 'aria-pressed': String(catalogView.category === x.name),
        onclick: () => {
          catalogView.category = x.name;
          render();
        },
      }, h('span', {}, x.label), h('span', { class: 'cat-list__count' }, String(x.n))))));
  };

  const search = h('input', {
    id: 'f-search', type: 'search', value: catalogView.q, autocomplete: 'off',
    placeholder: 'Потърсете услуга, например „удостоверение за наследници“',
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
      grid.querySelector('a, h3')?.closest('article')?.querySelector('a')?.focus();
    },
  },
    h('label', { for: 'f-search', class: 'sr-only' }, 'Търсене на услуга'),
    icon('search', 22), search,
    h('button', { class: 'btn', type: 'submit' }, 'Търсете'));

  const selfLabel = isCompany(c) ? `Фирма: ${c.companyName}` : (c.personType || 'Физическо лице');
  const pick = (id) => {
    applyFor = id;
    viewCatalog();
  };
  const pills = h('div', { class: 'for-pills', role: 'group', 'aria-label': 'Показваме услугите за' },
    h('span', { class: 'muted' }, 'Показваме услугите за:'),
    h('button', { class: 'pill-btn', type: 'button', 'aria-pressed': String(!applyFor), onclick: () => pick('') }, selfLabel),
    companies.map((x) => h('button', { class: 'pill-btn', type: 'button', 'aria-pressed': String(applyFor === x.id), onclick: () => pick(x.id) }, `Фирма: ${x.companyName}`)),
    h('a', { class: 'link-strong', href: '#/companies' }, '+ Добавете фирма'));

  screen(
    h('section', { class: 'hero' },
      crescents('hero__crescents'),
      h('div', { class: 'hero__inner' },
        h('p', { class: 'eyebrow' }, firstName ? `Добре дошли отново, ${firstName}` : 'Добре дошли'),
        h('h1', { class: 'display' }, 'С какво да Ви помогнем?'),
        h('p', { class: 'hero__lead' }, 'Изберете услуга и попълнете кратък формуляр. Ние подготвяме и подаваме документите, а Вие следите заявката онлайн.'),
        searchForm,
        pills)),
    h('div', { class: 'catalog' },
      h('aside', { class: 'catalog__side' }, h('h2', { class: 'side-title' }, 'Категории'), h('nav', { 'aria-label': 'Категории' }, cats)),
      h('section', { class: 'catalog__main', 'aria-live': 'polite' },
        h('div', { class: 'catalog__head' }, heading, count),
        grid)),
  );
  render();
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
  loading();
  const companies = await usableCompanies();
  const c = state.client;
  const category = state.meta.catalog.find((x) => x.name === categoryName);
  if (!category || !category.services.includes(service)) {
    location.replace('#/');
    return;
  }
  const { forms = {}, serviceForms = {} } = state.meta;
  const info = state.meta.serviceInfo?.[service];
  const definition = forms[serviceForms[service]];
  if (draft?.service !== service) {
    draft = { category, service, details: '', identityNumber: '', form: null, peopleInformed: false, fields: {}, companyId: applyFor };
  }
  const alert = h('div', { 'aria-live': 'polite' });
  const submit = h('button', { class: 'btn btn--large', type: 'submit' }, icon('send', 18), 'Изпратете заявката');
  const applicantName = clientName(c);
  const asideRows = () => {
    const company = companies.find((x) => x.id === draft.companyId);
    return [
      ['Заявител', applicantName],
      ['Като', company ? 'представител на фирма' : (isCompany(c) ? 'Юридическо лице' : c.personType || 'Физическо лице')],
      ['Фирма', company ? `${company.companyName}, ЕИК ${company.eik}` : (isCompany(c) ? `ЕИК ${c.eik}` : '')],
      ['Цена', priceLine(service)],
      ['Срок', info?.legalDays ? `до ${info.legalDays} дни в институцията` : ''],
    ];
  };
  const aside = h('div', {});
  const paintAside = () => aside.replaceChildren(summaryCard('Вашата заявка', asideRows()));
  paintAside();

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
        h('div', { class: 'field' },
          h('label', { for: 'f-details' }, 'Бележка към БУЛАДМИН', h('span', { class: 'field__hint' }, ' (по желание)')),
          h('textarea', { id: 'f-details', name: 'details', maxlength: 4000, value: draft.details, oninput: (e) => { draft.details = e.target.value; } })),
        definition.thirdParties && h('div', { class: 'field' }, h('label', { class: 'check' },
          h('input', { type: 'checkbox', name: 'peopleInformed', checked: draft.peopleInformed, onchange: (e) => { draft.peopleInformed = e.target.checked; } }),
          h('span', {}, 'Потвърждавам, че лицата, чиито данни посочвам, знаят, че ги предоставям на БУЛАДМИН за изпълнението на услугата. ',
            h('a', { href: '/privacy.html#declarations', target: '_blank' }, 'Политика за лични данни')))),
        h('p', { class: 'small muted' }, 'След като подготвим документите, ще Ви ги изпратим през портала за проверка и подпис.')),
    ];
    onSubmit = () => ({
      serviceCategory: category.name, service, details: draft.details, form: draft.form, peopleInformed: draft.peopleInformed,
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
          h('p', { class: 'muted' }, customFields.length ? 'Попълнете полетата. Задължителните са със звездичка.' : 'Опишете накратко какво трябва да се свърши.')),
        info?.description && h('p', {}, info.description),
        info?.checklist?.length > 0 && h('div', { class: 'alert alert--info' }, h('strong', {}, 'Подгответе: '), info.checklist.join(', ')),
        h('div', { class: 'form__grid' },
          companySelect,
          customFields,
          needsIdentity && field({
            name: 'identityNumber', wrapClass: 'full',
            label: isCompany(c) ? 'ЕГН или ЛНЧ на представляващия' : 'ЕГН или ЛНЧ',
            hint: 'тази услуга го изисква',
            value: draft.identityNumber, inputmode: 'numeric', autocomplete: 'off', maxlength: 10, placeholder: '10 цифри',
          }),
          h('div', { class: 'field full' },
            h('label', { for: 'f-details' }, customFields.length ? 'Бележка към БУЛАДМИН' : 'Какво трябва да се свърши?',
              customFields.length ? h('span', { class: 'field__hint' }, ' (по желание)') : h('span', { class: 'req', 'aria-hidden': 'true' }, ' *')),
            h('textarea', { id: 'f-details', name: 'details', maxlength: 4000, value: draft.details, placeholder: 'Например: нужна ми е актуална скица на апартамент в София.' }),
            h('p', { class: 'small muted' }, 'Не пишете ЕГН или данни за здраве в описанието.')))),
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
      if (info?.fields?.length) out.fields = fields;
      return out;
    };
  }

  const form = h('form', { class: 'form service-form', novalidate: true },
    body,
    alert,
    h('div', { class: 'form-actions' },
      h('a', { class: 'btn btn--ghost', href: '#/' }, icon('back', 18), 'Назад'),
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
      toast('Заявката е изпратена.');
      location.hash = `#/r/${request.id}`;
    } catch (err) {
      showFieldErrors(form, err.fields);
      showError(alert, err.message);
      submit.disabled = false;
    }
  });

  const next = (info?.checklist?.length ? ['Преглеждаме данните и Ви пишем, ако нещо липсва.', `Подготвяме документите. Ще Ви трябват: ${info.checklist.join(', ')}.`]
    : ['Преглеждаме данните и Ви пишем, ако нещо липсва.', 'Подготвяме документите и Ви ги изпращаме за проверка, ако е нужно.'])
    .concat('Подаваме в институцията и следим докрай. Всичко виждате тук.');
  page(
    h('a', { class: 'back', href: '#/' }, icon('back', 16), 'Към всички услуги'),
    h('header', { class: 'title-block' }, h('p', { class: 'eyebrow' }, category.name), h('h1', { class: 'display display--page' }, service)),
    stepBar(1),
    h('div', { class: 'with-aside' },
      form,
      h('aside', { class: 'aside-stack' },
        aside,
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
        r.form && state.meta.forms?.[r.formKey]
          ? h('details', { class: 'panel' }, h('summary', { class: 'panel__summary' }, 'Данни в декларацията'), formView(state.meta.forms[r.formKey], r.form))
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
    else if ((m2 = hash.match(/^\/new\/([^/]+)\/([^/]+)$/))) await viewService(decodeURIComponent(m2[1]), decodeURIComponent(m2[2]));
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
    if (err.status === 401) return location.replace('/');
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

async function init() {
  const me = await api('/me');
  if (!me.authenticated) return location.replace('/');
  if (me.operator && !me.client) return location.replace('/admin.html');
  if (!me.client) return location.replace('/register.html');
  const meta = await api('/meta');
  state = { me, meta, client: me.client };
  shell = mountShell({
    layout: 'top',
    user: clientName(me.client),
    detail: isCompany(me.client) ? 'Юридическо лице' : (me.client.personType || 'Физическо лице'),
    nav: () => [
      { key: 'services', href: '#/', label: 'Услуги', icon: 'grid', match: /^\/(new(\/.*)?)?$/ },
      { key: 'requests', href: '#/requests', label: 'Моите заявки', icon: 'inbox', match: /^\/(requests|r\/.*)$/ },
      { key: 'documents', href: '#/documents', label: 'Документи', icon: 'doc', match: /^\/documents$/ },
      { key: 'companies', href: '#/companies', label: 'Моите фирми', icon: 'building', match: /^\/(companies|invite)(\/.*)?$/ },
    ],
    menu: () => [
      { href: '#/profile', label: 'Моите данни', icon: 'user', match: /^\/profile$/ },
      { href: '#/privacy', label: 'Лични данни', icon: 'shield', match: /^\/privacy$/ },
    ],
  });
  main = shell.main;
  api('/requests').then(({ requests }) => shell.setBadges({ requests: waitingCount(requests) })).catch(() => {});
  window.addEventListener('hashchange', () => route());
  await route();
  startLive({ intervalMs: LIVE_INTERVAL_MS, tick: liveTick, onOnline: shell.setOnline, loginUrl: '/' });
}

init().catch((err) => fatal(mount({}), err));
