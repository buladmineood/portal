import {
  api, canRefreshNow, confirmDialog, contactFields, copyButton, emptyState, fatal, formatDate, formatSize, formatTime, formDialog, formValues, formView, h, icon,
  field, identityFields,
  loginLabel, markClean, markDirty, mount, mountShell, pageHead, thread, profileCard, progress, showError, showFieldErrors, showUpdateBar, startLive, statusPill,
  timeAgo, toast, uploadFile,
} from './core.js?v=bb6536b89c';
import {
  dashboardExtras, replyPicker, requestPanels, viewReplies, viewServices, viewTemplates,
} from './admin-extras.js?v=bb6536b89c';
import { orgSettingsCard, viewCategories, viewDiscounts } from './admin-catalog.js?v=bb6536b89c';
import { viewIisda } from './admin-iisda.js?v=bb6536b89c';

let shell;
let main;
let meta;
let me;
let data;
let silent = false; // опресняване на заден план: без индикатор за зареждане и без местене на екрана
let lastOverview = '';
let lastDetail = { key: '', sig: '' };
const LIVE_INTERVAL_MS = 20_000;

const PAGE_SIZE = 25;
const PRIVACY_CLOSED = ['Изпълнено', 'Отказано'];
const ACTIVE_STATUSES = ['Нова', 'Уточняване', 'Подготвена', 'Подадена', 'Проследява се'];
const FLOW = ['Нова', 'Уточняване', 'Подготвена', 'Подадена', 'Проследява се', 'Получена'];
const DUE_SOON_DAYS = 7;
const filters = { status: '', category: '', owner: '', department: '', docs: false, q: '', page: 1, sort: 'createdAt', dir: -1 };

const isAdmin = () => me.operator.role === 'Администратор';
const departmentName = (id) => data?.departments?.find((d) => d.id === id)?.name || '';
function departmentSelect(name, selected, id) {
  return h('select', { id, name },
    h('option', { value: '' }, 'Без отдел'),
    (data.departments || []).filter((d) => d.isActive === 'Да' || d.id === selected)
      .map((d) => h('option', { value: d.id, selected: d.id === selected }, d.isActive === 'Да' ? d.name : `${d.name} (неактивен)`)));
}
const operatorName = (email) => data.operators.find((o) => o.email === email)?.name || email;
const norm = (s) => String(s || '').toLocaleLowerCase('bg');
const fullName = (c) => c.companyName || [c.firstName, c.middleName, c.lastName].filter(Boolean).join(' ');
const openPrivacy = () => (data?.privacy || []).filter((p) => !PRIVACY_CLOSED.includes(p.privacyStatus));
const isOverdue = (p) => !PRIVACY_CLOSED.includes(p.privacyStatus) && Date.parse(p.dueAt) < Date.now();
const daysLeft = (iso) => Math.ceil((Date.parse(iso) - Date.now()) / 864e5);

function page(...children) {
  main.replaceChildren(h('div', { class: 'page page--wide' }, children));
  markClean();
  if (!silent) main.focus({ preventScroll: true });
}
function loading() {
  if (!silent) main.replaceChildren(h('div', { class: 'loading' }, 'Зареждане…'));
}

function syncBadges() {
  shell.setBadges({
    requests: data.requests.filter((r) => r.requestStatus === 'Нова').length,
    changes: data.changes.length,
    privacy: openPrivacy().length,
  });
}
async function refresh() {
  data = await api('/admin/overview');
  syncBadges();
}

// --- Табло ---

function kpi(iconName, label, value, href, tone = '') {
  return h('a', { class: `kpi ${tone}`, href },
    h('span', { class: 'kpi__icon' }, icon(iconName, 20)),
    h('span', { class: 'kpi__value' }, String(value)),
    h('span', { class: 'kpi__label' }, label));
}

const compactRow = (r) => h('a', { class: 'compact-row', href: `#/r/${r.id}` },
  h('span', { class: 'compact-row__main' },
    h('strong', {}, r.service),
    h('span', { class: 'small muted' }, `${r.clientName} · ${timeAgo(r.createdAt)}`)),
  statusPill(r.requestStatus));

function viewDashboard() {
  const mine = data.requests.filter((r) => r.assignedTo === me.operator.email && ACTIVE_STATUSES.includes(r.requestStatus));
  const fresh = data.requests.filter((r) => r.requestStatus === 'Нова');
  const unassigned = data.requests.filter((r) => !r.assignedTo && ACTIVE_STATUSES.includes(r.requestStatus));
  const privacy = openPrivacy();
  const overdue = privacy.filter(isOverdue);
  const dueSoon = privacy.filter((p) => !isOverdue(p) && daysLeft(p.dueAt) <= DUE_SOON_DAYS);
  const myDepartment = me.operator.department;
  const departmentActive = myDepartment
    ? data.requests.filter((r) => r.department === myDepartment && ACTIVE_STATUSES.includes(r.requestStatus))
    : [];

  const panel = (title, href, rows, emptyText) => h('section', { class: 'card card--list' },
    h('div', { class: 'card__head' }, h('h2', {}, title), h('a', { class: 'small', href }, 'Всички')),
    rows.length ? h('div', { class: 'compact-list' }, rows.slice(0, 6).map(compactRow)) : h('p', { class: 'muted small card__empty' }, emptyText));

  page(
    pageHead(`Здравейте, ${me.operator.name}`, myDepartment ? `Отдел „${departmentName(myDepartment)}“ · какво чака действие днес.` : 'Какво чака действие от Вас днес.'),
    overdue.length > 0 && h('a', { class: 'alert alert--error banner banner--link', href: '#/privacy' }, icon('alert'),
      h('div', { class: 'banner__text' },
        h('strong', {}, `Просрочени искания за лични данни: ${overdue.length}`),
        h('p', {}, 'Законовият срок е изтекъл. Обработете ги с предимство.'))),
    h('div', { class: 'kpis' },
      kpi('inbox', 'Нови заявки', fresh.length, '#/requests?status=Нова', fresh.length ? 'kpi--accent' : ''),
      kpi('alert', 'Без отговорник', unassigned.length, '#/requests?owner=none', unassigned.length ? 'kpi--warn' : ''),
      kpi('user', 'Възложени на мен', mine.length, '#/requests?owner=me'),
      myDepartment && kpi('building', 'Активни в моя отдел', departmentActive.length, '#/requests?dept=mine'),
      kpi('check', 'Чакат одобрение', data.changes.length, '#/changes', data.changes.length ? 'kpi--warn' : ''),
      kpi('doc', 'Документи за преглед', (data.documentsToReview || []).length, '#/requests?docs=1', (data.documentsToReview || []).length ? 'kpi--accent' : ''),
      data.privacy && kpi('shield', 'Искания за лични данни', privacy.length, '#/privacy', overdue.length ? 'kpi--danger' : dueSoon.length ? 'kpi--warn' : '')),
    h('div', { class: 'grid-2' },
      panel('Нови заявки', '#/requests?status=Нова', fresh, 'Няма нови заявки.'),
      panel('Моите заявки', '#/requests?owner=me', mine, 'Няма възложени на Вас активни заявки.')),
  );
  const target = main.querySelector('.page');
  dashboardExtras(kpi).then((el) => { if (el && target.isConnected) target.append(el); });
}

// --- Заявки ---

function matches(r) {
  if (filters.status && r.requestStatus !== filters.status) return false;
  if (filters.category && r.serviceCategory !== filters.category) return false;
  if (filters.department === 'mine' && r.department !== me.operator.department) return false;
  if (filters.department === 'none' && r.department) return false;
  if (filters.department && !['mine', 'none'].includes(filters.department) && r.department !== filters.department) return false;
  if (filters.docs && !(data.documentsToReview || []).some((d) => d.requestId === r.id)) return false;
  if (filters.owner === 'none' && r.assignedTo) return false;
  if (filters.owner === 'me' && r.assignedTo !== me.operator.email) return false;
  if (filters.owner && !['none', 'me'].includes(filters.owner) && r.assignedTo !== filters.owner) return false;
  if (filters.q && !norm(`${r.id} ${r.clientName} ${r.service} ${r.serviceCategory} ${r.details}`).includes(norm(filters.q))) return false;
  return true;
}

function sortedRows(rows) {
  const key = filters.sort;
  return [...rows].sort((a, b) => String(a[key] || '').localeCompare(String(b[key] || ''), 'bg') * filters.dir);
}

function viewRequests(query) {
  if (query) {
    filters.status = query.get('status') || '';
    filters.owner = query.get('owner') || '';
    filters.department = query.get('dept') || '';
    filters.docs = query.get('docs') === '1';
    filters.category = '';
    filters.q = '';
    filters.page = 1;
  }
  const results = h('div', {});
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Филтър по статус' });

  const header = (label, key) => h('th', { scope: 'col', 'aria-sort': filters.sort === key ? (filters.dir > 0 ? 'ascending' : 'descending') : null },
    h('button', {
      class: 'th-btn', type: 'button',
      onclick: () => {
        if (filters.sort === key) filters.dir *= -1;
        else {
          filters.sort = key;
          filters.dir = key === 'createdAt' ? -1 : 1;
        }
        render();
      },
    }, label, filters.sort === key && h('span', { 'aria-hidden': 'true' }, filters.dir > 0 ? ' ↑' : ' ↓')));

  function render() {
    const rows = sortedRows(data.requests.filter(matches));
    const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
    filters.page = Math.min(filters.page, pages);
    const visible = rows.slice((filters.page - 1) * PAGE_SIZE, filters.page * PAGE_SIZE);

    chips.replaceChildren(
      ...[['', 'Всички', data.requests.length], ...meta.statuses.map((s) => [s, s, data.requests.filter((r) => r.requestStatus === s).length])].map(([value, label, count]) =>
        h('button', {
          class: 'chip', type: 'button', 'aria-pressed': String(filters.status === value),
          onclick: () => {
            filters.status = value;
            filters.page = 1;
            render();
          },
        }, label, h('span', { class: 'chip__count' }, String(count)))));

    if (!rows.length) {
      results.replaceChildren(data.requests.length
        ? emptyState('search', 'Няма заявки по тези филтри', 'Променете филтрите или изчистете търсенето.')
        : emptyState('inbox', 'Още няма подадени заявки', 'Новите заявки ще се появяват тук.'));
      return;
    }
    results.replaceChildren(
      h('div', { class: 'table-wrap' }, h('table', {},
        h('thead', {}, h('tr', {},
          h('th', { scope: 'col' }, 'Номер'),
          header('Клиент', 'clientName'),
          header('Услуга', 'service'),
          header('Статус', 'requestStatus'),
          header('Отговорен', 'assignedTo'),
          header('Подадена', 'createdAt'))),
        h('tbody', {}, visible.map((r) => h('tr', {
          'data-href': `#/r/${r.id}`,
          onclick: (event) => {
            if (event.target.closest('a,button')) return;
            location.hash = `#/r/${r.id}`;
          },
        },
          h('td', {}, h('a', { href: `#/r/${r.id}` }, r.id)),
          h('td', { 'data-label': 'Клиент' }, r.clientName, h('div', { class: 'small muted' }, r.personType)),
          h('td', { 'data-label': 'Услуга' }, r.service, h('div', { class: 'small muted' }, r.serviceCategory),
            (data.documentsToReview || []).some((d) => d.requestId === r.id) && h('span', { class: 'req-card__alert' }, icon('doc', 14), 'Документи за преглед')),
          h('td', {}, statusPill(r.requestStatus)),
          h('td', { 'data-label': 'Отговорен' }, r.assignedTo ? operatorName(r.assignedTo) : h('span', { class: 'muted' }, 'няма'),
            r.department && h('div', { class: 'small muted' }, departmentName(r.department))),
          h('td', { 'data-label': 'Подадена', title: formatTime(r.createdAt) }, timeAgo(r.createdAt))))))),
      pages <= 1 ? '' : h('nav', { class: 'pager', 'aria-label': 'Страници' },
        h('button', { class: 'btn btn--ghost btn--small', type: 'button', disabled: filters.page === 1, onclick: () => { filters.page -= 1; render(); window.scrollTo(0, 0); } }, 'Предишна'),
        h('span', { class: 'small muted' }, `Страница ${filters.page} от ${pages} · ${rows.length} заявки`),
        h('button', { class: 'btn btn--ghost btn--small', type: 'button', disabled: filters.page === pages, onclick: () => { filters.page += 1; render(); window.scrollTo(0, 0); } }, 'Следваща')),
    );
  }

  const search = h('input', {
    type: 'search', value: filters.q, placeholder: 'Търсене по номер, клиент или услуга', 'aria-label': 'Търсене',
    oninput: () => {
      filters.q = search.value;
      filters.page = 1;
      render();
    },
  });
  const category = h('select', {
    'aria-label': 'Категория',
    onchange: () => {
      filters.category = category.value;
      filters.page = 1;
      render();
    },
  }, h('option', { value: '' }, 'Всички категории'), meta.catalog.map((c) => h('option', { value: c.name, selected: filters.category === c.name }, c.name)));
  const owner = h('select', {
    'aria-label': 'Отговорен',
    onchange: () => {
      filters.owner = owner.value;
      filters.page = 1;
      render();
    },
  },
    h('option', { value: '' }, 'Всички оператори'),
    h('option', { value: 'me', selected: filters.owner === 'me' }, 'Възложени на мен'),
    h('option', { value: 'none', selected: filters.owner === 'none' }, 'Без отговорник'),
    data.operators.filter((o) => o.email !== me.operator.email).map((o) => h('option', { value: o.email, selected: filters.owner === o.email }, o.name)));
  const department = data.departments.length > 0 && h('select', {
    'aria-label': 'Отдел',
    onchange: (event) => {
      filters.department = event.target.value;
      filters.page = 1;
      render();
    },
  },
    h('option', { value: '' }, 'Всички отдели'),
    me.operator.department && h('option', { value: 'mine', selected: filters.department === 'mine' }, 'Моят отдел'),
    h('option', { value: 'none', selected: filters.department === 'none' }, 'Без отдел'),
    data.departments.map((d) => h('option', { value: d.id, selected: filters.department === d.id }, d.name)));

  page(
    pageHead('Заявки', `${data.requests.length} общо`),
    chips,
    h('div', { class: `filters ${department ? 'filters--4' : ''}` }, h('div', { class: 'search' }, icon('search', 18), search), category, department, owner),
    results,
  );
  render();
}

function clientCard(c) {
  if (!c) return h('p', { class: 'muted' }, 'Няма данни за клиента.');
  const company = !!c.companyName;
  return h('dl', { class: 'details details--stacked' },
    h('dt', {}, c.personType), h('dd', {}, h('a', { href: `#/c/${c.id}` }, fullName(c))),
    !company && c.egnMasked && [h('dt', {}, 'ЕГН/ЛНЧ'), h('dd', {}, c.egnMasked)],
    company && c.representativeEgnMasked && [h('dt', {}, 'ЕГН/ЛНЧ на представляващия'), h('dd', {}, c.representativeEgnMasked)],
    company && [h('dt', {}, 'ЕИК'), h('dd', { class: 'row-tight' }, c.eik, copyButton(c.eik, 'Копирайте ЕИК'))],
    company && c.vatNumber && [h('dt', {}, 'ДДС'), h('dd', {}, c.vatNumber)],
    company && [h('dt', {}, 'Представляващ'), h('dd', {}, [c.representative, c.representativeRole].filter(Boolean).join(', '))],
    company && c.contactPerson && [h('dt', {}, 'Лице за контакт'), h('dd', {}, c.contactPerson)],
    h('dt', {}, 'Телефон'), h('dd', { class: 'row-tight' }, h('a', { href: `tel:${c.phone.replace(/[^+\d]/g, '')}` }, c.phone), copyButton(c.phone, 'Копирайте телефона')),
    h('dt', {}, 'Имейл'), h('dd', { class: 'row-tight' }, h('a', { href: `mailto:${c.contactEmail}` }, c.contactEmail), copyButton(c.contactEmail, 'Копирайте имейла')),
    h('dt', {}, 'Адрес'), h('dd', {}, `${c.city}, ${c.address}`),
    company && c.correspondenceAddress && [h('dt', {}, 'За кореспонденция'), h('dd', {}, c.correspondenceAddress)]);
}

// --- Документи по заявката ---

const COMMON_DOCUMENTS = ['Лична карта', 'Нотариален акт', 'Скица', 'Удостоверение за наследници', 'Пълномощно', 'Талон на МПС', 'Удостоверение за актуално състояние'];

async function askForDocuments(requestId) {
  const rows = h('div', { class: 'stack-tight' });
  const addRow = (title = '') => {
    const row = h('div', { class: 'doc-ask' },
      h('input', { type: 'text', name: 'docTitle', maxlength: 150, value: title, placeholder: 'Документ, например Нотариален акт', 'aria-label': 'Документ' }),
      h('input', { type: 'text', name: 'note', maxlength: 1000, placeholder: 'Указания (по желание)', 'aria-label': 'Указания' }),
      h('input', { type: 'date', name: 'dueAt', min: new Date(Date.now() + 864e5).toISOString().slice(0, 10), title: 'Срок (по желание)', 'aria-label': 'Срок (по желание)' }),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Премахнете реда', onclick: () => row.remove() }, icon('close', 16)));
    rows.append(row);
    row.querySelector('input').focus();
  };
  addRow();
  const saved = await formDialog({
    title: 'Поискайте документи',
    submitLabel: 'Поискайте',
    fields: [
      h('p', { class: 'small muted' }, 'Клиентът получава имейл и качва файловете в портала. Документите се заключват след изпращане.'),
      h('div', { class: 'tags' }, COMMON_DOCUMENTS.map((title) => h('button', { class: 'tag tag--button', type: 'button', onclick: () => addRow(title) }, `+ ${title}`))),
      rows,
      h('button', { class: 'link-btn small', type: 'button', onclick: () => addRow() }, '+ Добавете още един документ'),
    ],
    onSubmit: (values, form) => {
      const items = [...form.querySelectorAll('.doc-ask')].map((row) => ({
        docTitle: row.querySelector('[name=docTitle]').value.trim(),
        note: row.querySelector('[name=note]').value.trim(),
        dueAt: row.querySelector('[name=dueAt]').value,
      })).filter((item) => item.docTitle);
      return api(`/admin/requests/${encodeURIComponent(requestId)}/documents`, { method: 'POST', body: { items } });
    },
  });
  return !!saved;
}

const OUTGOING_ACCEPT = '.pdf,.jpg,.jpeg,.png,.heic,.heif,.docx,application/pdf,image/jpeg,image/png,image/heic';
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

// Файловете се качват като чернова, видима само за операторите, и се изпращат наведнъж:
// клиентът получава едно известие и ги изтегля от заявката.
function outgoingDocuments(requestId, files) {
  const reload = async () => {
    const y = window.scrollY;
    await viewRequest(requestId);
    window.scrollTo(0, y);
  };
  const outgoing = files.filter((f) => f.source === 'Оператор');
  const drafts = outgoing.filter((f) => f.fileStatus === 'Чернова');
  const sent = outgoing.filter((f) => f.fileStatus === 'Изпратен').reverse();
  const alert = h('div', { 'aria-live': 'polite' });

  const picker = h('input', {
    type: 'file', multiple: true, accept: OUTGOING_ACCEPT, class: 'sr-only', id: `out-${requestId}`,
    onchange: async () => {
      const chosen = [...picker.files];
      picker.value = '';
      for (const file of chosen) {
        if (file.size > MAX_UPLOAD_BYTES) {
          toast(`„${file.name}“ е над 10 MB.`, 'error');
          continue;
        }
        try {
          await uploadFile(`/admin/requests/${encodeURIComponent(requestId)}/outgoing`, file);
        } catch (err) {
          toast(`„${file.name}“: ${err.message}`, 'error');
        }
      }
      await reload();
    },
  });
  const remove = (f) => async () => {
    try {
      await api(`/admin/requests/${encodeURIComponent(requestId)}/outgoing/${encodeURIComponent(f.id)}`, { method: 'DELETE' });
      await reload();
    } catch (err) {
      toast(err.message, 'error');
    }
  };
  const fileRow = (f, removable) => h('li', { class: 'file-row' }, icon('doc', 18),
    h('span', { class: 'file-row__name' },
      h('a', { href: `/api/admin/files/${f.id}`, download: f.fileName }, f.fileName),
      h('span', { class: 'small muted' }, ` · ${formatSize(f.size)}${removable ? '' : ` · ${formatTime(f.uploadedAt)}`}`)),
    removable && h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Премахнете ${f.fileName}`, onclick: remove(f) }, icon('close', 16)));

  const send = h('button', { class: 'btn btn--small', type: 'submit', disabled: !drafts.length }, icon('send', 16), 'Изпратете на клиента');
  const form = h('form', { class: 'form', novalidate: true },
    drafts.length > 0 && h('ul', { class: 'file-list' }, drafts.map((f) => fileRow(f, true))),
    h('div', {}, picker, h('label', { class: 'btn btn--ghost btn--small', for: picker.id }, icon('plus', 16), drafts.length ? 'Добавете още файлове' : 'Изберете файлове')),
    drafts.length > 0 && h('div', { class: 'field' },
      h('label', { for: `f-out-message-${requestId}` }, 'Съобщение към клиента', h('span', { class: 'field__hint' }, ' (по желание)')),
      h('textarea', { id: `f-out-message-${requestId}`, name: 'message', maxlength: 2000, placeholder: 'Например: изпращаме попълнената декларация за проверка и подпис.' })),
    alert,
    drafts.length > 0 && h('div', { class: 'row' }, send, h('span', { class: 'small muted' }, 'Клиентът ще получи имейл и ще ги изтегли от портала.')));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    send.disabled = true;
    try {
      await api(`/admin/requests/${encodeURIComponent(requestId)}/outgoing/send`, { method: 'POST', body: formValues(form) });
      toast('Документите са изпратени на клиента.');
      await reload();
    } catch (err) {
      showError(alert, err.message);
      send.disabled = false;
    }
  });

  return h('section', { class: 'card stack', 'aria-labelledby': `out-title-${requestId}` },
    h('h2', { id: `out-title-${requestId}`, class: 'card__title' }, 'Изпратете документи на клиента'),
    h('p', { class: 'small muted' }, `${ALLOWED_TYPES}, до 10 MB на файл. Докато не ги изпратите, клиентът не ги вижда.`),
    form,
    sent.length > 0 && h('details', { class: 'small' }, h('summary', {}, `Изпратени до клиента (${sent.length})`),
      h('ul', { class: 'file-list' }, sent.map((f) => fileRow(f, false)))));
}
const ALLOWED_TYPES = 'PDF, JPG, PNG, HEIC или DOCX';

function operatorDocuments(requestId, documents, files) {
  const reload = async () => {
    const y = window.scrollY;
    await refresh();
    await viewRequest(requestId);
    window.scrollTo(0, y);
  };
  const review = (doc, decision) => async () => {
    let reason = '';
    if (decision === 'correction') {
      const result = await formDialog({
        title: `Корекция: ${doc.docTitle}`,
        submitLabel: 'Поискайте корекция',
        fields: [h('div', { class: 'field' }, h('label', { for: 'f-reason' }, 'Какво трябва да поправи клиентът?'),
          h('textarea', { id: 'f-reason', name: 'reason', maxlength: 1000, placeholder: 'Например: снимката е неясна, качете и двете страни.' }))],
      });
      if (!result) return;
      reason = result.reason;
    }
    if (decision === 'cancel' && !(await confirmDialog({ title: 'Отказ от документа', text: `Клиентът вече няма да трябва да качва „${doc.docTitle}“.`, confirmLabel: 'Откажете', danger: true }))) return;
    try {
      await api(`/admin/documents/${encodeURIComponent(doc.id)}/review`, { method: 'POST', body: { decision, reason } });
      toast({ accept: 'Документът е приет.', correction: 'Клиентът ще получи имейл за корекцията.', cancel: 'Документът е отменен.' }[decision]);
      await reload();
    } catch (err) {
      toast(err.message, 'error');
    }
  };
  const fileLink = (f) => h('li', { class: 'file-row' }, icon('doc', 18),
    h('span', { class: 'file-row__name' },
      h('a', { href: `/api/admin/files/${f.id}`, download: f.fileName }, f.fileName),
      h('span', { class: 'small muted' }, ` · ${formatSize(f.size)} · ${timeAgo(f.uploadedAt)}${f.fileStatus === 'Чернова' ? ' · още не е изпратен' : ''}`)));

  const ask = h('button', {
    class: 'btn btn--ghost btn--small', type: 'button',
    onclick: async () => {
      if (await askForDocuments(requestId)) {
        toast('Клиентът ще получи имейл с поисканите документи.');
        await reload();
      }
    },
  }, icon('plus', 16), 'Поискайте документи');

  return h('section', { class: 'card stack', 'aria-labelledby': 'docs-title' },
    h('div', { class: 'card__head card__head--plain' }, h('h2', { id: 'docs-title' }, 'Документи'), ask),
    documents.length
      ? h('ol', { class: 'doc-list' }, documents.map((doc) => {
        const current = files.filter((f) => f.docId === doc.id && f.fileStatus !== 'Заменен');
        const older = files.filter((f) => f.docId === doc.id && f.fileStatus === 'Заменен');
        return h('li', { class: 'doc' },
          h('div', { class: 'doc__head' }, h('strong', {}, doc.docTitle), h('span', { class: 'pill', 'data-doc': doc.docStatus }, doc.docStatus)),
          doc.note && h('p', { class: 'small muted' }, doc.note),
          doc.docStatus === 'Нужна корекция' && h('p', { class: 'small' }, h('strong', {}, 'Поискана корекция: '), doc.reason),
          current.length ? h('ul', { class: 'file-list' }, current.map(fileLink)) : h('p', { class: 'small muted' }, 'Още няма качени файлове.'),
          older.length > 0 && h('details', { class: 'small' }, h('summary', {}, `Предишни версии (${older.length})`), h('ul', { class: 'file-list' }, older.map(fileLink))),
          h('div', { class: 'row' },
            doc.docStatus === 'Изпратен' && h('button', { class: 'btn btn--small', type: 'button', onclick: review(doc, 'accept') }, icon('check', 16), 'Приемете'),
            ['Изпратен', 'Приет'].includes(doc.docStatus) && h('button', { class: 'btn btn--ghost btn--small', type: 'button', onclick: review(doc, 'correction') }, 'Поискайте корекция'),
            ['Изискан', 'Нужна корекция'].includes(doc.docStatus) && h('button', { class: 'link-btn small', type: 'button', onclick: review(doc, 'cancel') }, 'Отменете')));
      }))
      : h('p', { class: 'small muted' }, 'Не са изисквани документи по тази заявка.'));
}

async function viewRequest(id) {
  loading();
  const url = `/admin/requests/${encodeURIComponent(id)}`;
  const [detail, extras] = await Promise.all([api(url), api(`${url}/extras`).catch(() => null)]);
  const r = detail.request;
  const reload = async () => {
    const y = window.scrollY;
    await refresh();
    await viewRequest(id);
    window.scrollTo(0, y);
  };
  const panels = extras ? requestPanels(id, extras, reload, { info: meta?.serviceInfo?.[r.service], details: r.details, discountCode: r.discountCode }) : { main: [], side: [] };

  const save = async (patch, message) => {
    try {
      await api(url, { method: 'PATCH', body: patch });
      toast(message);
      await refresh();
      await viewRequest(id);
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const nextStatus = FLOW[FLOW.indexOf(r.requestStatus) + 1];
  const status = h('select', {
    id: 'f-status',
    onchange: async () => {
      if (status.value === 'Отказана') {
        const yes = await confirmDialog({
          title: 'Отказ на заявката', text: 'Клиентът ще получи известие, че заявката е отказана. Обяснете причината със съобщение.', confirmLabel: 'Откажете заявката', danger: true,
        });
        if (!yes) {
          status.value = r.requestStatus;
          return;
        }
      }
      await save({ requestStatus: status.value }, `Статусът е променен на „${status.value}“.`);
    },
  }, meta.statuses.map((s) => h('option', { value: s, selected: s === r.requestStatus }, s)));
  const assigned = h('select', {
    id: 'f-assigned',
    onchange: () => save({ assignedTo: assigned.value }, assigned.value ? `Възложена на ${operatorName(assigned.value)}.` : 'Отговорникът е премахнат.'),
  },
    h('option', { value: '' }, 'Без отговорник'),
    data.operators.map((o) => h('option', { value: o.email, selected: o.email === r.assignedTo }, departmentName(o.department) ? `${o.name} · ${departmentName(o.department)}` : o.name)));
  const departmentPicker = data.departments.length > 0 && departmentSelect('department', r.department || '', 'f-department');
  departmentPicker?.addEventListener?.('change', () => save(
    { department: departmentPicker.value },
    departmentPicker.value ? `Прехвърлена към „${departmentName(departmentPicker.value)}“.` : 'Отделът е премахнат.',
  ));

  const msgAlert = h('div', { 'aria-live': 'polite' });
  const send = h('button', { class: 'btn', type: 'submit' }, 'Добавете бележката');
  const textarea = h('textarea', { id: 'f-message', name: 'message', maxlength: 2000, placeholder: 'Вижда се само от оператори' });
  const setAudience = (client) => {
    send.textContent = client ? 'Изпратете на клиента' : 'Добавете бележката';
    textarea.placeholder = client ? 'Клиентът ще го види в портала и ще получи известие' : 'Вижда се само от оператори';
    form.classList.toggle('composer--client', client);
  };
  const form = h('form', { class: 'composer', novalidate: true },
    h('fieldset', { class: 'segmented-field' },
      h('legend', { class: 'sr-only' }, 'Вид съобщение'),
      h('div', { class: 'segmented' },
        h('label', {}, h('input', { type: 'radio', name: 'audience', value: 'internal', checked: true, onchange: () => setAudience(false) }), h('span', {}, 'Вътрешна бележка')),
        h('label', {}, h('input', { type: 'radio', name: 'audience', value: 'client', onchange: () => setAudience(true) }), h('span', {}, 'До клиента')))),
    h('div', { class: 'field' }, h('label', { for: 'f-message', class: 'sr-only' }, 'Текст'), textarea),
    msgAlert,
    h('div', { class: 'composer__actions' }, h('span', { class: 'row-tight' }, replyPicker(textarea, extras?.replies), h('span', { class: 'small muted' }, 'Ctrl + Enter за изпращане')), send));
  textarea.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) form.requestSubmit();
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    send.disabled = true;
    const { message, audience } = formValues(form);
    try {
      await api(`${url}/messages`, { method: 'POST', body: { message, internal: audience !== 'client' } });
      toast(audience === 'client' ? 'Съобщението е изпратено на клиента.' : 'Бележката е добавена.');
      await viewRequest(id);
    } catch (err) {
      showFieldErrors(form, err.fields);
      showError(msgAlert, err.message);
      send.disabled = false;
    }
  });

  // Кореспонденцията: всичко или само съобщенията и бележките.
  let onlyMessages = false;
  const history = h('div', {});
  const showHistory = () => history.replaceChildren(thread(
    onlyMessages ? detail.events.filter((e) => e.message) : detail.events,
    { viewer: 'operator', selfName: me.operator?.name || '' },
  ));
  showHistory();
  const historyFilter = h('div', { class: 'chips', role: 'group', 'aria-label': 'Покажете' },
    [[false, 'Всичко'], [true, 'Само съобщения']].map(([value, label]) => h('button', {
      class: 'chip', type: 'button', 'aria-pressed': String(onlyMessages === value),
      onclick: (event) => {
        onlyMessages = value;
        historyFilter.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === event.currentTarget)));
        showHistory();
      },
    }, label)));
  const clientLabel = detail.client ? [detail.client.companyName || [detail.client.firstName, detail.client.lastName].filter(Boolean).join(' '), (detail.client.personType || '').toLocaleLowerCase('bg')].filter(Boolean).join(' · ') : r.clientName;

  page(
    h('nav', { class: 'crumbs', 'aria-label': 'Път' }, h('a', { href: '#/requests' }, 'Заявки'), h('span', { 'aria-hidden': 'true' }, ' / '), r.id),
    h('header', { class: 'title-block title-block--row' },
      h('div', { class: 'title-block__text' },
        h('p', { class: 'eyebrow' }, r.serviceCategory),
        h('h1', { class: 'display display--page' }, r.service),
        h('p', { class: 'muted' }, [clientLabel, `подадена на ${formatDate(r.createdAt)}`, r.assignedTo && `води я ${operatorName(r.assignedTo)}`].filter(Boolean).join(' · '))),
      h('span', { class: 'status-badge', 'data-status': r.requestStatus }, h('span', { class: 'status-badge__dot', 'aria-hidden': 'true' }), r.requestStatus)),
    h('div', { class: 'split' },
      h('div', { class: 'stack' },
        h('div', { class: 'card stack' },
          progress(r.requestStatus),
          h('h2', { class: 'card__title' }, 'Описание от клиента'),
          h('p', { class: 'pre' }, r.details)),
        r.form && (r.formDefinition || meta.forms?.[r.formKey]) && declarationCard(id, r.formDefinition || meta.forms[r.formKey], r.form),
        panels.main,
        operatorDocuments(id, detail.documents || [], detail.files || []),
        outgoingDocuments(id, detail.files || []),
        h('section', { class: 'panel stack', 'aria-labelledby': 'history-title' },
          h('div', { class: 'panel__head panel__head--row' }, h('h2', { id: 'history-title' }, 'Кореспонденция'), historyFilter),
          history,
          form)),
      h('aside', { class: 'stack side-sticky' },
        h('div', { class: 'card form' },
          h('h2', { class: 'card__title' }, 'Обработка'),
          nextStatus && h('button', { class: 'btn btn--wide', type: 'button', onclick: () => save({ requestStatus: nextStatus }, `Статусът е променен на „${nextStatus}“.`) }, 'Следващ етап: ', nextStatus, icon('arrow', 18)),
          !r.assignedTo && h('button', { class: 'btn btn--ghost btn--wide', type: 'button', onclick: () => save({ assignedTo: me.operator.email }, 'Поехте заявката.') }, 'Поемам я'),
          h('div', { class: 'field' }, h('label', { for: 'f-status' }, 'Статус'), status),
          departmentPicker && h('div', { class: 'field' }, h('label', { for: 'f-department' }, 'Отдел'), departmentPicker),
          h('div', { class: 'field' }, h('label', { for: 'f-assigned' }, 'Отговорен оператор'), assigned),
          h('p', { class: 'small muted row-tight' }, `№ ${r.id}`, copyButton(r.id, 'Копирайте номера'))),
        panels.side,
        h('div', { class: 'card' }, h('h2', { class: 'card__title' }, 'Клиент'), clientCard(detail.client)))),
  );
}

// Данните от декларацията идват с ЕГН, скрито до 2 цифри. Пълните се зареждат при изрично действие, което остава в историята.
function declarationCard(id, definition, masked) {
  const body = h('div', {}, formView(definition, masked));
  const hasEgn = definition.sections.some((s) => s.fields.some((f) => f.kind === 'egn'));
  const reveal = hasEgn && h('button', {
    class: 'btn btn--ghost btn--small', type: 'button',
    onclick: async () => {
      try {
        const { form } = await api(`/admin/requests/${encodeURIComponent(id)}/form`, { method: 'POST' });
        body.replaceChildren(formView(definition, form));
        reveal.remove();
      } catch (err) {
        toast(err.message, 'error');
      }
    },
  }, icon('lock', 16), 'Покажи пълните ЕГН');
  return h('div', { class: 'card stack' },
    h('div', { class: 'row row--between' }, h('h2', { class: 'card__title' }, definition.title), reveal),
    body);
}

// --- Клиенти ---

function viewClients() {
  const results = h('div', {});
  let query = '';
  const counts = Object.create(null);
  for (const r of data.requests) counts[r.clientId] = (counts[r.clientId] || 0) + 1;
  const render = () => {
    const q = norm(query);
    const rows = data.clients.filter((c) => !q || norm(`${c.companyName} ${c.firstName} ${c.lastName} ${c.eik} ${c.phone} ${c.contactEmail} ${c.city}`).includes(q));
    results.replaceChildren(rows.length
      ? h('div', { class: 'table-wrap' }, h('table', {},
          h('thead', {}, h('tr', {}, ['Клиент', 'Вид', 'ЕИК', 'Контакт', 'Заявки', 'Регистриран'].map((t) => h('th', { scope: 'col' }, t)))),
          h('tbody', {}, rows.map((c) => h('tr', {
            'data-href': `#/c/${c.id}`,
            onclick: (event) => {
              if (event.target.closest('a,button')) return;
              location.hash = `#/c/${c.id}`;
            },
          },
            h('td', {}, h('a', { href: `#/c/${c.id}` }, fullName(c)), h('div', { class: 'small muted' }, c.city)),
            h('td', { 'data-label': 'Вид' }, c.personType),
            h('td', { 'data-label': 'ЕИК' }, c.eik || '–'),
            h('td', { 'data-label': 'Контакт' }, c.phone, h('div', { class: 'small' }, h('a', { href: `mailto:${c.contactEmail}` }, c.contactEmail))),
            h('td', { 'data-label': 'Заявки' }, String(counts[c.id] || 0)),
            h('td', { 'data-label': 'Регистриран', title: formatTime(c.createdAt) }, formatDate(c.createdAt)))))))
      : data.clients.length
        ? emptyState('search', 'Няма клиенти по това търсене', 'Търсете по име, ЕИК, телефон или имейл.')
        : emptyState('users', 'Още няма регистрирани клиенти', 'Новите клиенти ще се появяват тук.'));
  };
  const search = h('input', {
    type: 'search', placeholder: 'Търсене по име, ЕИК, телефон или имейл', 'aria-label': 'Търсене',
    oninput: () => {
      query = search.value;
      render();
    },
  });
  page(pageHead('Клиенти', `${data.clients.length} регистрирани`), h('div', { class: 'search search--full' }, icon('search', 18), search), results);
  render();
}

// --- Проверка на фирмата в Търговския регистър и БУЛСТАТ ---

const MATCH_LABEL = { true: 'Съвпада', false: 'Различно', null: 'Няма за сравнение' };

function registerSource(title, source, rows, missing) {
  if (source.error) return h('p', { class: 'small register-source' }, h('strong', {}, `${title}: `), `няма отговор (${source.error}).`);
  if (!source.found) return h('p', { class: 'small muted register-source' }, `${title}: ${missing}`);
  const d = source.data;
  return h('section', { class: 'register-source stack-tight' },
    h('h3', { class: 'small' }, title, ' · ', h('a', { href: d.url, target: '_blank', rel: 'noopener noreferrer' }, 'официална справка')),
    h('dl', { class: 'details details--stacked small' },
      rows(d).filter(([, value]) => value).map(([label, value]) => [h('dt', {}, label), h('dd', {}, value)])));
}

const addressLine = (a) => a && [a.postalCode, a.city, a.street].filter(Boolean).join(', ');
const peopleLine = (people) => people.map((p) => `${p.name} (${p.role})`).join('; ');

// Данните от регистрите се зареждат сами при отваряне на клиента. Пазят се за страницата, за да не се
// питат регистрите при всяко опресняване на заден план; ключът включва ЕИК, за да се сменят при редакция.
const registerResults = new Map();

function registersCard(url, eik) {
  const key = `${url}:${eik}`;
  const body = h('div', { class: 'stack-tight', 'aria-live': 'polite' }, h('p', { class: 'small muted' }, 'Извличаме данните от регистрите…'));
  const show = (result) => body.replaceChildren(...registersResult(result));
  const button = h('button', {
    class: 'btn btn--ghost btn--small', type: 'button',
    onclick: async () => {
      button.disabled = true;
      button.textContent = 'Проверяваме…';
      try {
        const result = await api(`${url}/registers`, { method: 'POST', body: { fresh: true } });
        registerResults.set(key, result);
        markDirty(); // записът в историята не бива да изтрива резултата при опресняване на заден план
        show(result);
        toast('Проверката е записана в историята.');
      } catch (err) {
        toast(err.message, 'error');
      }
      button.textContent = 'Проверете наново и запишете';
      button.disabled = false;
    },
  }, 'Проверете наново и запишете');

  if (registerResults.has(key)) show(registerResults.get(key));
  else {
    api(`${url}/registers`)
      .then((result) => {
        registerResults.set(key, result);
        show(result);
      })
      .catch((err) => body.replaceChildren(h('p', { class: 'small muted' }, `Данните от регистрите не се заредиха: ${err.message}`)));
  }
  return h('div', { class: 'card stack-tight' },
    h('h2', { class: 'card__title' }, 'Търговски регистър и БУЛСТАТ'),
    body,
    button,
    h('p', { class: 'small muted' }, 'Бутонът изтегля данните наново и записва проверката в историята на клиента.'));
}

function registersResult(result) {
  const s = result.summary;
  const head = !s
    ? h('div', { class: `alert ${result.complete ? 'alert--error' : 'alert--warn'}` },
      result.complete ? 'Няма партида с този ЕИК в Търговския регистър и няма субект с този код в регистър БУЛСТАТ.' : 'Регистрите не отговориха. Опитайте отново след малко.')
    : h('div', { class: `alert ${s.active === false ? 'alert--error' : 'alert--ok'}` }, h('strong', {}, s.name), h('div', { class: 'small' }, s.status));
  const comparison = result.comparison?.length && h('table', { class: 'register-compare small' },
    h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, 'Профил'), h('th', {}, 'Регистър'))),
    h('tbody', {}, result.comparison.map((row) => h('tr', { 'data-match': String(row.match) },
      h('th', { scope: 'row' }, row.label, h('span', { class: 'register-compare__mark', title: MATCH_LABEL[row.match] }, row.match === false ? ' ✗' : row.match ? ' ✓' : '')),
      h('td', {}, row.profile || '—'),
      h('td', {}, row.register || '—')))));
  return [
    head,
    comparison,
    registerSource('Търговски регистър', result.tradeRegister, (d) => [
      ['Правна форма', d.legalForm], ['Седалище', addressLine(d.address)], ['Представители', peopleLine(d.representatives)],
      ['Начин на представляване', d.representation], ['Собственик', d.owners.join('; ')], ['Капитал', d.capital], ['Предмет на дейност', d.subject],
      ['Имейл', d.address?.email], ['Телефон', d.address?.phone],
    ], 'няма партида с този ЕИК.'),
    registerSource('Регистър БУЛСТАТ', result.bulstat, (d) => [
      ['Вид', [d.kind, d.legalForm].filter(Boolean).join(', ')], ['Състояние', d.state], ['Адрес', addressLine(d.address)],
      ['Управление', peopleLine(d.representatives)], ['Дейност', d.activity], ['Имейл', d.address?.email], ['Телефон', d.address?.phone],
    ], 'няма субект с този код по БУЛСТАТ.'),
    participationSection(result.participation),
    h('p', { class: 'small muted' }, `Справка от ${formatTime(result.checkedAt)}. Данните се пазят до 12 часа.`),
  ];
}

const externalLink = (url, text) => (url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, text) : text);

// Организации от Търговския регистър: наименование, роли на лицето/фирмата, особено състояние.
const orgItems = (items) => h('ul', { class: 'register-list small' }, items.map((o) => h('li', {},
  h('span', { class: 'register-list__main' },
    externalLink(o.url, o.name || o.eik),
    h('span', { class: 'muted' }, [o.roles.join(', '), o.flag].filter(Boolean).join(' · '))),
  h('span', { class: 'muted' }, `ЕИК ${o.eik}`))));

function participationSection(p) {
  if (!p) return null;
  if (p.error) return h('p', { class: 'small register-source' }, h('strong', {}, 'Участие в други организации: '), `няма отговор (${p.error}).`);
  if (!p.items.length) return null;
  return h('section', { class: 'register-source stack-tight' },
    h('h3', { class: 'small' }, `Участва в други организации (${p.items.length})`),
    h('p', { class: 'small muted' }, 'Като собственик, съдружник, член на органи и др., по Търговския регистър и регистъра на ЮЛНЦ.'),
    orgItems(p.items));
}

// --- Проверки в регистрите: по ЕИК, по наименование и участие на физическо лице ---

const REGISTER_MODES = [['eik', 'По ЕИК/БУЛСТАТ'], ['name', 'По наименование'], ['person', 'Физическо лице']];
let registerMode = 'eik';

const sourceError = (title, source) => source.error && h('div', { class: 'alert alert--warn' }, `${title}: няма отговор (${source.error}).`);
const moreNote = (source) => source.total > source.items.length && h('p', { class: 'small muted' }, `Показани са ${source.items.length} от ${source.total}. Уточнете търсенето.`);

function viewRegisters() {
  const results = h('div', { class: 'stack', 'aria-live': 'polite' });
  const formBox = h('div', {});
  const tabs = h('div', { class: 'register-tabs', role: 'tablist' });

  async function run(form, button, task) {
    const label = button.textContent;
    button.disabled = true;
    button.textContent = 'Проверяваме…';
    showFieldErrors(form, {});
    results.replaceChildren(h('p', { class: 'small muted' }, 'Извличаме данните от регистрите…'));
    try {
      results.replaceChildren(...[await task()].flat().filter(Boolean));
    } catch (err) {
      if (err.fields) showFieldErrors(form, err.fields);
      showError(results, err.message);
    }
    button.textContent = label;
    button.disabled = false;
  }

  async function checkEik(eik) {
    const result = await api(`/registers/${encodeURIComponent(eik)}`);
    return h('div', { class: 'card stack-tight' }, registersResult(result));
  }

  function eikForm(value = '') {
    const button = h('button', { class: 'btn', type: 'submit' }, icon('search', 16), 'Проверете');
    const form = h('form', {
      class: 'form card stack-tight', novalidate: true,
      onsubmit: (e) => {
        e.preventDefault();
        const eik = form.elements.eik.value.replace(/\D/g, '');
        if (!/^(\d{9}|\d{13})$/.test(eik)) return showFieldErrors(form, { eik: 'Въведете ЕИК/БУЛСТАТ от 9 или 13 цифри.' });
        run(form, button, () => checkEik(eik));
      },
    },
    h('div', { class: 'form__grid' },
      field({ name: 'eik', label: 'ЕИК/БУЛСТАТ', value, inputmode: 'numeric', maxlength: 13, placeholder: '9 или 13 цифри' })),
    h('p', { class: 'small muted' }, 'Търговски регистър, регистър на ЮЛНЦ и регистър БУЛСТАТ: наименование, състояние, седалище, представители, собственици и участие в други организации.'),
    h('div', {}, button));
    return form;
  }

  function nameResults(r) {
    const pick = (eik) => h('button', {
      type: 'button', class: 'btn btn--ghost btn--small',
      onclick: () => select('eik', eik),
    }, 'Проверете');
    // В Търговския регистър номерът е ЕИК, в регистър БУЛСТАТ – код по БУЛСТАТ.
    const list = (items, code) => h('ul', { class: 'register-list small' }, items.map((x) => h('li', {},
      h('span', { class: 'register-list__main' }, externalLink(x.url, x.name), h('span', { class: 'muted' }, [x.eik ? `${code} ${x.eik}` : `без ${code.toLocaleLowerCase('bg')}`, x.oldCodes && `стари кодове: ${x.oldCodes}`].filter(Boolean).join(' · '))),
      x.eik && pick(x.eik))));
    const section = (title, source, empty, code) => h('div', { class: 'card stack-tight' },
      h('h2', { class: 'card__title' }, title),
      sourceError(title, source) || (source.items.length ? [list(source.items, code), moreNote(source)] : h('p', { class: 'small muted' }, empty)));
    return [
      section('Търговски регистър и регистър на ЮЛНЦ', r.tradeRegister, 'Няма съвпадения.', 'ЕИК'),
      section('Регистър БУЛСТАТ', r.bulstat, 'Няма съвпадения. Търговците от Търговския регистър обикновено ги няма тук: търси се по пълното наименование.', 'Код по БУЛСТАТ'),
      h('p', { class: 'small muted' }, `Справка от ${formatTime(r.checkedAt)}. Резултатите се пазят до 12 часа.`),
    ];
  }

  function nameForm() {
    const button = h('button', { class: 'btn', type: 'submit' }, icon('search', 16), 'Търсете');
    const form = h('form', {
      class: 'form card stack-tight', novalidate: true,
      onsubmit: (e) => {
        e.preventDefault();
        const name = form.elements.name.value.trim();
        if (name.replace(/[^\p{L}\p{N}]/gu, '').length < 3) return showFieldErrors(form, { name: 'Въведете поне 3 букви или цифри.' });
        run(form, button, async () => nameResults(await api(`/registers/search?name=${encodeURIComponent(name)}`)));
      },
    },
    h('div', { class: 'form__grid' }, field({ name: 'name', label: 'Наименование или част от него', maxlength: 120, wrapClass: 'full' })),
    h('div', {}, button));
    return form;
  }

  function personResults(r) {
    const tr = r.tradeRegister;
    const bs = r.bulstat;
    const trCard = h('div', { class: 'card stack-tight' },
      h('h2', { class: 'card__title' }, 'Търговски регистър и регистър на ЮЛНЦ'),
      sourceError('Търговски регистър', tr) || (tr.items.length
        ? [
          ...tr.items.map((p) => h('section', { class: 'register-source stack-tight' },
            h('h3', { class: 'small' }, p.name),
            p.error ? h('p', { class: 'small' }, `Няма отговор (${p.error}).`)
              : p.orgs.length ? orgItems(p.orgs) : h('p', { class: 'small muted' }, 'Не е вписан в партиди.'))),
          tr.total > tr.items.length && h('p', { class: 'small muted' }, `Показани са ${tr.items.length} от ${tr.total} съвпадения. Уточнете с ЕГН.`),
        ]
        : h('p', { class: 'small muted' }, 'Няма вписано лице с тези данни.')));
    const relation = (x) => h('li', { class: x.active ? '' : 'is-past' },
      h('span', { class: 'register-list__main' },
        x.eik ? externalLink(`https://reports.bulstat.bg/bulstat-ireports/preview?__report=${encodeURIComponent('https://reports.bulstat.bg/bulstat-ireports/v_rpt1.rptdesign')}&__format=html&__locale=bg&uic=${x.eik}`, x.name) : x.name,
        h('span', { class: 'muted' }, [x.position, x.role, x.body, x.represents && `представлява: ${x.represents}`].filter(Boolean).join(' · '))),
      h('span', { class: 'muted' }, [x.eik && `код по БУЛСТАТ ${x.eik}`, `${x.from || '…'} – ${x.to || 'досега'}`].filter(Boolean).join(' · ')));
    const bsCard = h('div', { class: 'card stack-tight' },
      h('h2', { class: 'card__title' }, 'Регистър БУЛСТАТ'),
      sourceError('Регистър БУЛСТАТ', bs) || (bs.items.length
        ? [
          ...bs.items.map((p) => h('section', { class: 'register-source stack-tight' },
            h('h3', { class: 'small' }, externalLink(p.url, p.name), p.birthDate && h('span', { class: 'muted' }, ` · роден(а) ${p.birthDate}`)),
            p.error ? h('p', { class: 'small' }, `Няма отговор (${p.error}).`)
              : p.groups.length ? p.groups.map((g) => [h('p', { class: 'small muted' }, g.title), h('ul', { class: 'register-list small' }, g.rows.map(relation))])
                : h('p', { class: 'small muted' }, 'Не участва в управлението на субекти.'))),
          moreNote(bs),
        ]
        : h('p', { class: 'small muted' }, 'Няма лице с тези данни.')));
    return [trCard, bsCard,
      h('p', { class: 'small muted' }, `Справка от ${formatTime(r.checkedAt)}. ${r.egnGiven ? 'ЕГН/ЛНЧ е използван само за справката и не е записан. ' : ''}Проверката не се записва.`)];
  }

  function personForm() {
    const button = h('button', { class: 'btn', type: 'submit' }, icon('search', 16), 'Проверете');
    const form = h('form', {
      class: 'form card stack-tight', novalidate: true, autocomplete: 'off',
      onsubmit: (e) => {
        e.preventDefault();
        const { name, egn, birthDate, history } = form.elements;
        const body = { name: name.value.trim(), egn: egn.value.replace(/\D/g, ''), birthDate: birthDate.value, history: history.checked };
        if (!body.name && !body.egn) return showFieldErrors(form, { name: 'Въведете име или ЕГН/ЛНЧ.' });
        run(form, button, async () => personResults(await api('/admin/registers/person', { method: 'POST', body })));
      },
    },
    h('div', { class: 'form__grid' },
      field({ name: 'name', label: 'Име и фамилия', hint: 'на кирилица, поне две имена', maxlength: 120, wrapClass: 'full' }),
      field({ name: 'egn', label: 'ЕГН или ЛНЧ', hint: 'по желание, за точно съвпадение', inputmode: 'numeric', autocomplete: 'off', maxlength: 10 }),
      field({ name: 'birthDate', label: 'Дата на раждане', hint: 'по желание, за БУЛСТАТ', type: 'date' })),
    h('label', { class: 'check small' }, h('input', { type: 'checkbox', name: 'history' }), h('span', {}, 'Включително минали участия (Търговски регистър)')),
    h('p', { class: 'small muted' }, 'В кои дружества и организации лицето е управител, представител, съдружник, собственик или член на органи. ЕГН се изпраща само към регистрите и не се записва.'),
    h('div', {}, button));
    return form;
  }

  function select(mode, eik) {
    registerMode = mode;
    tabs.replaceChildren(...REGISTER_MODES.map(([key, label]) => h('button', {
      type: 'button', role: 'tab', class: 'btn btn--ghost btn--small', 'aria-selected': String(key === mode),
      onclick: () => select(key),
    }, label)));
    const form = mode === 'name' ? nameForm() : mode === 'person' ? personForm() : eikForm(eik);
    formBox.replaceChildren(form);
    results.replaceChildren();
    if (eik) form.requestSubmit();
  }

  page(pageHead('Проверки в регистрите', 'Търговски регистър, регистър на ЮЛНЦ и регистър БУЛСТАТ'), tabs, formBox, results);
  select(registerMode);
}

async function viewClient(id) {
  loading();
  const url = `/admin/clients/${encodeURIComponent(id)}`;
  const detail = await api(url);
  const c = detail.client;
  const notice = h('div', { 'aria-live': 'polite' });

  // Пълното ЕГН се зарежда само при изрично действие, което остава в историята.
  const maskedIdentity = c.egnMasked || c.representativeEgnMasked;
  const egnValue = h('span', { class: 'mono' }, maskedIdentity);
  const reveal = maskedIdentity && h('button', {
    class: 'link-btn small', type: 'button',
    onclick: async () => {
      try {
        const { egn, representativeEgn } = await api(`${url}/egn`, { method: 'POST' });
        egnValue.textContent = egn || representativeEgn;
        reveal.remove();
        markDirty();
      } catch (err) {
        toast(err.message, 'error');
      }
    },
  }, 'Покажи');

  const individual = identityFields('individual', c);
  const company = identityFields('company', c);
  const groups = { individual, company };
  const applyKind = (kind) => {
    for (const [key, group] of Object.entries(groups)) {
      group.hidden = key !== kind;
      group.querySelectorAll('input').forEach((input) => { input.disabled = key !== kind; });
    }
  };
  const isCompany = !!c.companyName;
  const kindOption = (value, label, checked) => h('label', {},
    h('input', { type: 'radio', name: 'kind', value, checked, onchange: () => applyKind(value) }), h('b', {}, label));

  const formAlert = h('div', { 'aria-live': 'polite' });
  const save = h('button', { class: 'btn', type: 'submit' }, 'Запазете промените');
  const form = h('form', { class: 'form', novalidate: true },
    h('fieldset', { class: 'field' },
      h('legend', {}, 'Вид лице'),
      h('div', { class: 'kind' },
        kindOption('individual', 'Физическо лице', !isCompany),
        kindOption('company', 'Юридическо лице', isCompany))),
    individual,
    company,
    h('div', { class: 'form__grid' }, contactFields(c)),
    formAlert,
    h('div', {}, save));
  applyKind(isCompany ? 'company' : 'individual');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    formAlert.replaceChildren();
    save.disabled = true;
    try {
      await api(url, { method: 'PATCH', body: formValues(form) });
      toast('Данните са запазени.');
      await refresh();
      await viewClient(id);
      window.scrollTo(0, 0);
    } catch (err) {
      showFieldErrors(form, err.fields);
      showError(formAlert, err.message);
      save.disabled = false;
    }
  });

  page(
    h('a', { class: 'back', href: '#/clients' }, icon('back', 16), 'Всички клиенти'),
    pageHead(fullName(c), `${c.personType} · регистриран на ${formatDate(c.createdAt)}`),
    notice,
    h('div', { class: 'split' },
      h('div', { class: 'stack' },
        h('div', { class: 'card' }, h('h2', { class: 'card__title' }, 'Редакция на данните'), form),
        h('section', { class: 'stack' },
          h('h2', {}, 'История на промените'),
          detail.events.length
            ? h('ol', { class: 'timeline' }, detail.events.map((e) => h('li', { class: 'is-internal' },
                h('div', { class: 'timeline__head' }, h('span', {}, `${e.actorName} · ${e.action}`), h('time', { datetime: e.occurredAt, title: formatTime(e.occurredAt) }, timeAgo(e.occurredAt))))))
            : h('p', { class: 'muted small' }, 'Няма записани промени.'))),
      h('aside', { class: 'stack side-sticky' },
        maskedIdentity && h('div', { class: 'card' },
          h('h2', { class: 'card__title' }, c.egnMasked ? 'ЕГН/ЛНЧ' : 'ЕГН/ЛНЧ на представляващия'),
          h('p', { class: 'row' }, egnValue, reveal),
          h('p', { class: 'small muted', style: 'margin-top:8px' }, 'Всеки преглед на пълното ЕГН се записва в историята.')),
        isCompany && c.eik && registersCard(url, c.eik),
        h('div', { class: 'card stack-tight' },
          h('h2', { class: 'card__title' }, 'Вход в портала'),
          h('p', { class: 'small' }, `Чрез ${loginLabel(c)}`)),
        h('div', { class: 'card card--list' },
          h('div', { class: 'card__head' }, h('h2', {}, `Заявки (${detail.requests.length})`)),
          detail.requests.length
            ? h('div', { class: 'compact-list' }, detail.requests.map((r) => h('a', { class: 'compact-row', href: `#/r/${r.id}` },
                h('span', { class: 'compact-row__main' }, h('strong', {}, r.service), h('span', { class: 'small muted' }, `№ ${r.id} · ${formatDate(r.createdAt)}`)),
                statusPill(r.requestStatus))))
            : h('p', { class: 'muted small card__empty' }, 'Няма заявки.')),
        data?.team && h('div', { class: 'card stack-tight' },
          h('h2', { class: 'card__title' }, 'Искане за достъп'),
          h('p', { class: 'small muted' }, 'Изтегля всички данни на лицето, за отговор на искане за достъп или преносимост. Действието се записва.'),
          h('button', {
            class: 'btn btn--ghost btn--small', type: 'button',
            onclick: async () => {
              try {
                const payload = await api(`${url}/export`, { method: 'POST' });
                const link = h('a', {
                  href: URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })),
                  download: `lichni-danni-${c.id}.json`,
                });
                link.click();
                URL.revokeObjectURL(link.href);
              } catch (err) {
                toast(err.message, 'error');
              }
            },
          }, 'Изтеглете данните')))),
  );
}

// --- Промени за одобрение ---

function viewChanges() {
  const card = (change) => {
    const toCells = new Map();
    const reason = h('textarea', { 'aria-label': 'Причина за отказ', maxlength: 1000, placeholder: 'Причина за отказ. Клиентът ще я види.' });
    const decide = (decision) => async () => {
      if (decision === 'reject' && !reason.value.trim()) {
        toast('Напишете причина за отказа.', 'error');
        reason.focus();
        return;
      }
      try {
        await api(`/admin/changes/${encodeURIComponent(change.id)}`, { method: 'POST', body: { decision, reason: reason.value } });
        toast(decision === 'approve' ? 'Промяната е одобрена.' : 'Промяната е отказана.');
        await refresh();
        viewChanges();
      } catch (err) {
        toast(err.message, 'error');
      }
    };
    const reveal = change.hasSensitive && h('button', {
      class: 'link-btn small', type: 'button',
      onclick: async () => {
        try {
          const { values } = await api(`/admin/changes/${encodeURIComponent(change.id)}/reveal`, { method: 'POST' });
          for (const [key, value] of Object.entries(values)) toCells.get(key).textContent = value;
          reveal.remove();
          markDirty();
        } catch (err) {
          toast(err.message, 'error');
        }
      },
    }, 'Покажи предложеното ЕГН');
    return h('article', { class: 'card stack' },
      h('div', { class: 'card__head card__head--plain' },
        h('h2', {}, h('a', { href: `#/c/${change.clientId}` }, change.clientName)),
        h('span', { class: 'small muted', title: formatTime(change.createdAt) }, timeAgo(change.createdAt))),
      h('div', { class: 'table-wrap' }, h('table', {},
        h('thead', {}, h('tr', {}, ['Поле', 'Сега', 'Предложено'].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, change.rows.map((row) => {
          const cell = h('td', { 'data-label': 'Предложено' }, h('strong', {}, row.to || '(празно)'));
          toCells.set(row.key, cell);
          return h('tr', {}, h('td', {}, row.label), h('td', { 'data-label': 'Сега' }, row.from), cell);
        })))),
      reveal,
      h('div', { class: 'field' }, reason),
      h('div', { class: 'row' },
        h('button', { class: 'btn', type: 'button', onclick: decide('approve') }, icon('check', 18), 'Одобрете'),
        h('button', { class: 'btn btn--ghost', type: 'button', onclick: decide('reject') }, 'Откажете')));
  };
  page(
    pageHead('Промени за одобрение', 'Клиентите не могат да променят вече въведени данни без Ваше решение.'),
    data.changes.length
      ? h('div', { class: 'stack' }, data.changes.map(card))
      : emptyState('check', 'Няма чакащи промени', 'Всичко е обработено.'),
  );
}

// --- Искания за лични данни ---

function viewPrivacyRequests() {
  const card = (p) => {
    const closed = PRIVACY_CLOSED.includes(p.privacyStatus);
    const overdue = isOverdue(p);
    const left = daysLeft(p.dueAt);
    const url = `/admin/privacy-requests/${encodeURIComponent(p.id)}`;
    const response = h('textarea', { 'aria-label': 'Отговор към лицето', value: p.response, maxlength: 4000, placeholder: 'Отговор, който лицето вижда в профила си' });
    const status = h('select', { 'aria-label': 'Статус' }, meta.privacyStatuses.map((s) => h('option', { value: s, selected: s === p.privacyStatus }, s)));
    const send = async (body, message) => {
      try {
        await api(url, { method: 'PATCH', body });
        toast(message);
        await refresh();
        viewPrivacyRequests();
      } catch (err) {
        toast(err.message, 'error');
      }
    };
    return h('article', { class: `card stack ${overdue ? 'card--danger' : ''}` },
      h('div', { class: 'card__head card__head--plain' },
        h('h2', {}, p.rightType),
        h('span', { class: 'pill', 'data-privacy': p.privacyStatus }, p.privacyStatus)),
      !closed && h('p', { class: `deadline ${overdue ? 'deadline--over' : left <= DUE_SOON_DAYS ? 'deadline--soon' : ''}` },
        icon('clock', 16),
        overdue ? `Срокът изтече на ${formatDate(p.dueAt)}` : `Остават ${left} дни, до ${formatDate(p.dueAt)}`),
      h('p', { class: 'small muted' }, `№ ${p.id} · подадено на ${formatDate(p.createdAt)}`),
      h('p', {}, h('a', { href: `#/c/${p.clientId}` }, p.clientName), ` · ${p.contactEmail}`),
      p.details && h('p', { class: 'pre' }, p.details),
      h('div', { class: 'field' }, response),
      h('div', { class: 'row' },
        status,
        h('button', { class: 'btn btn--small', type: 'button', onclick: () => send({ privacyStatus: status.value, response: response.value }, 'Искането е обновено.') }, 'Запазете'),
        !closed && p.privacyStatus !== 'Удължен срок' && h('button', {
          class: 'btn btn--ghost btn--small', type: 'button',
          onclick: async () => {
            const yes = await confirmDialog({
              title: 'Удължаване на срока', text: 'Срокът става три месеца от подаването. Позволено е само при сложни или многобройни искания, а лицето ще получи известие.', confirmLabel: 'Удължете',
            });
            if (yes) await send({ extend: true, response: response.value }, 'Срокът е удължен.');
          },
        }, 'Удължете срока')));
  };
  const active = openPrivacy();
  const done = data.privacy.filter((p) => PRIVACY_CLOSED.includes(p.privacyStatus));
  page(
    pageHead('Искания за лични данни', 'По Регламент (ЕС) 2016/679 и Закона за защита на личните данни. Подредени по срок.'),
    data.privacy.length
      ? h('div', { class: 'stack' }, active.map(card), done.length > 0 && h('h2', {}, 'Приключени'), done.map(card))
      : emptyState('shield', 'Няма подадени искания', 'Исканията от клиентските профили ще се появяват тук.'),
  );
}

// --- Оператори и личен акаунт ---

function viewMe() {
  const op = me.operator;
  page(
    pageHead('Моят акаунт', [op.jobTitle, departmentName(op.department), op.role].filter(Boolean).join(' · ')),
    h('div', { class: 'stack narrow' },
      h('div', { class: `alert ${op.mfa ? 'alert--ok' : 'alert--warn'} banner` }, icon('lock'),
        h('div', { class: 'banner__text' },
          h('strong', {}, op.mfa ? 'Входът е защитен с код' : 'Входът не е защитен с код'),
          h('p', {}, op.mfa
            ? `Ако сте включили код от телефона в профила си в БУЛАДМИН, важи той. Иначе при всеки вход изпращаме 6-цифрен код на ${op.email}.`
            : 'Помолете администратор да включи кода за Вашия акаунт.'))),
      profileCard()),
  );
}

// --- Настройки: отдели ---

function departmentFields(d = {}) {
  return [
    h('div', { class: 'field' }, h('label', { for: 'f-dept-name' }, 'Име на отдела'),
      h('input', { id: 'f-dept-name', name: 'name', type: 'text', maxlength: 100, value: d.name })),
    h('fieldset', { class: 'field' },
      h('legend', {}, 'Кои категории услуги обработва'),
      h('p', { class: 'small muted', style: 'margin-bottom:8px' }, 'Новите заявки от тези категории отиват автоматично в отдела.'),
      h('div', { class: 'check-grid' }, meta.catalog.map((c) => h('label', { class: 'check' },
        h('input', { type: 'checkbox', name: 'categories', value: c.name, checked: (d.categories || []).includes(c.name) }),
        h('span', {}, c.name))))),
  ];
}
const checkedCategories = (form) => [...form.querySelectorAll('input[name=categories]:checked')].map((i) => i.value);

function viewSettings() {
  const taken = (category, except) => data.departments.find((d) => d.id !== except && d.isActive === 'Да' && d.categories.includes(category));
  const uncovered = meta.catalog.filter((c) => !taken(c.name)).map((c) => c.name);
  const orgBox = h('div', { class: 'stack' }, h('p', { class: 'small muted' }, 'Зареждаме данните на БУЛАДМИН…'));

  const card = (d) => h('article', { class: `card stack-tight ${d.isActive === 'Да' ? '' : 'card--muted'}` },
    h('div', { class: 'card__head card__head--plain' },
      h('h2', {}, d.name),
      h('span', { class: 'small muted' }, `${data.team.filter((o) => o.department === d.id && o.isActive === 'Да').length} оператори`)),
    d.categories.length
      ? h('div', { class: 'tags' }, d.categories.map((c) => h('span', { class: 'tag' }, c)))
      : h('p', { class: 'small muted' }, 'Не получава заявки автоматично.'),
    d.isActive !== 'Да' && h('p', { class: 'small muted' }, 'Неактивен: не получава нови заявки.'),
    h('div', { class: 'row' },
      h('button', {
        class: 'link-btn small', type: 'button',
        onclick: async () => {
          const saved = await formDialog({
            title: 'Редакция на отдел', fields: departmentFields(d),
            onSubmit: (values, form) => api(`/admin/departments/${encodeURIComponent(d.id)}`, { method: 'PATCH', body: { name: values.name, categories: checkedCategories(form) } }),
          });
          if (!saved) return;
          toast('Отделът е запазен.');
          await refresh();
          viewSettings();
        },
      }, 'Редактирайте'),
      h('button', {
        class: 'link-btn small', type: 'button',
        onclick: async () => {
          const deactivate = d.isActive === 'Да';
          if (deactivate && !(await confirmDialog({
            title: 'Деактивиране на отдел', text: 'Отделът няма да получава нови заявки. Досегашните заявки и операторите му остават непроменени.', confirmLabel: 'Деактивирайте', danger: true,
          }))) return;
          await api(`/admin/departments/${encodeURIComponent(d.id)}`, { method: 'PATCH', body: { isActive: deactivate ? 'Не' : 'Да' } });
          toast(deactivate ? 'Отделът е деактивиран.' : 'Отделът е активиран.');
          await refresh();
          viewSettings();
        },
      }, d.isActive === 'Да' ? 'Деактивирайте' : 'Активирайте')));

  page(
    pageHead('Настройки', 'Отдели, насочване на заявките, данните на БУЛАДМИН и банковата сметка.',
      h('button', {
        class: 'btn', type: 'button',
        onclick: async () => {
          const saved = await formDialog({
            title: 'Нов отдел', fields: departmentFields(), submitLabel: 'Създайте',
            onSubmit: (values, form) => api('/admin/departments', { method: 'POST', body: { name: values.name, categories: checkedCategories(form) } }),
          });
          if (!saved) return;
          toast('Отделът е създаден.');
          await refresh();
          viewSettings();
        },
      }, icon('plus', 18), 'Нов отдел')),
    uncovered.length > 0 && data.departments.length > 0 && h('div', { class: 'alert alert--warn banner' }, icon('alert'),
      h('div', { class: 'banner__text' }, h('strong', {}, 'Категории без отдел'), h('p', {}, `${uncovered.join(', ')}. Заявките от тях остават без отдел, докато някой не ги прехвърли.`))),
    data.departments.length
      ? h('div', { class: 'grid-2' }, data.departments.map(card))
      : emptyState('building', 'Още няма отдели', 'Създайте отдели, за да насочвате заявките автоматично и да разпределяте операторите.'),
    orgBox,
  );
  orgSettingsCard({ isAdmin: isAdmin() }).then((card) => orgBox.replaceChildren(card)).catch((err) => orgBox.replaceChildren(h('div', { class: 'alert alert--error' }, err.message)));
}

function viewOperators() {
  const notice = h('div', { 'aria-live': 'polite' });
  const tableBox = h('div', {});

  function renderTable() {
    tableBox.replaceChildren(h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, ['Оператор', 'Отдел', 'Роля', 'Състояние', 'Код при вход', 'Действия'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, data.team.map((o) => {
        const isMe = o.email === me.operator.email;
        const act = (label, fn) => h('button', {
          class: 'link-btn small', type: 'button',
          onclick: async () => {
            notice.replaceChildren();
            try {
              await fn();
            } catch (err) {
              toast(err.message, 'error');
            }
          },
        }, label);
        const url = `/admin/operators/${encodeURIComponent(o.email)}`;
        const state = o.isActive !== 'Да' ? 'Деактивиран' : 'Активен';
        const edit = act('Редактирайте', async () => {
          const saved = await formDialog({
            title: `Редакция: ${o.name}`,
            fields: [
              h('div', { class: 'field' }, h('label', { for: 'f-op-dept' }, 'Отдел'), departmentSelect('department', o.department, 'f-op-dept')),
              h('div', { class: 'field' }, h('label', { for: 'f-op-title' }, 'Длъжност'), h('input', { id: 'f-op-title', name: 'jobTitle', type: 'text', maxlength: 100, value: o.jobTitle })),
              !isMe && h('div', { class: 'field' }, h('label', { for: 'f-op-role' }, 'Роля'), h('select', { id: 'f-op-role', name: 'role' },
                ['Оператор', 'Администратор'].map((r) => h('option', { value: r, selected: o.role === r }, r)))),
              !isMe && h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'mfa', checked: o.mfa }),
                h('span', {}, 'Код при всеки вход: от телефона или по имейл (препоръчително)')),
              isMe && h('p', { class: 'small muted' }, 'Ролята и защитата на собствения си акаунт може да промени само друг администратор.'),
            ],
            onSubmit: (values, form) => {
              const body = { department: values.department, jobTitle: values.jobTitle };
              if (!isMe) {
                body.role = values.role;
                body.mfaEnabled = form.elements.mfa.checked ? 'Да' : 'Не';
              }
              return api(url, { method: 'PATCH', body });
            },
          });
          if (!saved) return;
          toast('Операторът е запазен.');
          await refresh();
          if (isMe) me = await api('/me');
          renderTable();
        });
        return h('tr', {},
          h('td', {}, h('strong', {}, o.name), h('div', { class: 'small muted' }, [o.jobTitle, o.email].filter(Boolean).join(' · '))),
          h('td', { 'data-label': 'Отдел' }, departmentName(o.department) || h('span', { class: 'muted' }, '–')),
          h('td', { 'data-label': 'Роля' }, o.role),
          h('td', { 'data-label': 'Състояние' }, h('span', { class: `dot dot--${o.isActive !== 'Да' ? 'off' : 'on'}` }), state),
          h('td', { 'data-label': 'Код при вход' }, o.mfa ? h('span', { class: 'row-tight' }, icon('lock', 16), 'Включен') : h('span', { class: 'text-error' }, 'Изключен')),
          h('td', {}, isMe ? h('div', { class: 'row' }, edit) : h('div', { class: 'row' },
            edit,
            act(o.isActive === 'Да' ? 'Деактивирайте' : 'Активирайте', async () => {
              const deactivate = o.isActive === 'Да';
              if (deactivate) {
                const yes = await confirmDialog({
                  title: 'Деактивиране на оператор', text: `${o.name} ще загуби достъп веднага, включително в отворени сесии.`, confirmLabel: 'Деактивирайте', danger: true,
                });
                if (!yes) return;
              }
              await api(url, { method: 'PATCH', body: { isActive: deactivate ? 'Не' : 'Да' } });
              toast(deactivate ? 'Операторът е деактивиран.' : 'Операторът е активиран.');
              await refresh();
              renderTable();
            }))));
      })))));
  }

  const submit = h('button', { class: 'btn', type: 'submit' }, 'Изпратете покана');
  const form = h('form', { class: 'form', novalidate: true },
    h('div', { class: 'form__grid' },
      h('div', { class: 'field' }, h('label', { for: 'f-fullName' }, 'Име'), h('input', { id: 'f-fullName', name: 'fullName', type: 'text', maxlength: 160 })),
      h('div', { class: 'field' }, h('label', { for: 'f-email' }, 'Имейл за вход'), h('input', { id: 'f-email', name: 'email', type: 'email', maxlength: 200 })),
      h('div', { class: 'field' }, h('label', { for: 'f-role' }, 'Роля'), h('select', { id: 'f-role', name: 'role' },
        h('option', { value: 'Оператор' }, 'Оператор'), h('option', { value: 'Администратор' }, 'Администратор'))),
      h('div', { class: 'field' }, h('label', { for: 'f-department' }, 'Отдел'), departmentSelect('department', '', 'f-department')),
      h('div', { class: 'field full' }, h('label', { for: 'f-jobTitle' }, 'Длъжност'), h('input', { id: 'f-jobTitle', name: 'jobTitle', type: 'text', maxlength: 100 }))),
    h('p', { class: 'small muted' }, 'Операторът влиза с профила си в БУЛАДМИН, който е с този имейл. Поканата се изпраща на същия адрес.'),
    h('div', {}, submit));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    notice.replaceChildren();
    submit.disabled = true;
    try {
      const values = formValues(form);
      const result = await api('/admin/operators', { method: 'POST', body: values });
      showFieldErrors(form, {});
      form.reset();
      await refresh();
      renderTable();
      if (result.emailed) toast(`Изпратихме покана до ${result.to}.`);
      else notice.replaceChildren(h('div', { class: 'alert alert--warn', role: 'status' }, `Операторът е добавен, но поканата не е изпратена. Кажете му да влезе на portal.buladmin.eu с профил в БУЛАДМИН с имейл ${result.to}.`));
    } catch (err) {
      showFieldErrors(form, err.fields);
      toast(err.message, 'error');
    }
    submit.disabled = false;
  });

  page(
    pageHead('Оператори', 'Акаунтите се създават само с покана.'),
    notice,
    tableBox,
    h('div', { class: 'card' }, h('h2', { class: 'card__title' }, 'Нов оператор'), form),
  );
  renderTable();
}

// --- Маршрути ---

async function route() {
  const hash = location.hash.replace(/^#/, '') || '/';
  const [path, queryText] = hash.split('?');
  const requestMatch = path.match(/^\/r\/([\w-]+)$/);
  const clientMatch = path.match(/^\/c\/([\w-]+)$/);
  if (!silent) window.scrollTo(0, 0);
  try {
    if (requestMatch) return await viewRequest(requestMatch[1]);
    if (clientMatch) return await viewClient(clientMatch[1]);
    loading();
    if (!silent) await refresh();
    if (path === '/requests') viewRequests(!silent && queryText !== undefined ? new URLSearchParams(queryText) : null);
    else if (path === '/clients') viewClients();
    else if (path === '/changes') viewChanges();
    else if (path === '/registers') viewRegisters();
    else if (path === '/privacy' && data.privacy) viewPrivacyRequests();
    else if (path === '/operators' && data.team) viewOperators();
    else if (path === '/settings' && data.team) viewSettings();
    else if (path === '/templates') await viewTemplates(page, { isAdmin: isAdmin() });
    else if (path === '/replies') await viewReplies(page, { isAdmin: isAdmin() });
    else if (path === '/services') await viewServices(page, { isAdmin: isAdmin() });
    else if (path === '/iisda') await viewIisda(page);
    else if (path === '/categories') await viewCategories(page, { isAdmin: isAdmin() });
    else if (path === '/discounts') await viewDiscounts(page, { isAdmin: isAdmin() });
    else if (path === '/me') viewMe();
    else viewDashboard();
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

function detailUrl(path) {
  const requestMatch = path.match(/^\/r\/([\w-]+)$/);
  if (requestMatch) return `/admin/requests/${encodeURIComponent(requestMatch[1])}`;
  const clientMatch = path.match(/^\/c\/([\w-]+)$/);
  return clientMatch ? `/admin/clients/${encodeURIComponent(clientMatch[1])}` : null;
}

async function liveTick() {
  const path = location.hash.replace(/^#/, '').split('?')[0] || '/';
  const next = await api('/admin/overview');
  const sig = JSON.stringify(next);
  const known = new Set(data.requests.map((r) => r.id));
  const arrivals = next.requests.filter((r) => !known.has(r.id));
  const overviewChanged = sig !== lastOverview;

  const url = detailUrl(path);
  let detailChanged = false;
  if (url) {
    const detailSig = JSON.stringify(await api(url));
    detailChanged = lastDetail.key === path && lastDetail.sig !== detailSig;
    lastDetail = { key: path, sig: detailSig };
  }

  lastOverview = sig;
  data = next;
  syncBadges();
  if (arrivals.length) toast(arrivals.length === 1 ? `Нова заявка: ${arrivals[0].service}` : `Нови заявки: ${arrivals.length}`);

  const changed = url ? detailChanged : overviewChanged;
  if (!changed || ['/me', '/registers', '/templates', '/replies', '/services', '/iisda'].includes(path)) return; // не изтрива въведеното и резултатите от справката
  if (canRefreshNow()) await rerender();
  else showUpdateBar(rerender);
}

async function init() {
  me = await api('/me');
  if (!me.authenticated) return location.replace('/vhod.html');
  if (!me.operator) {
    const denied = mount({ tag: 'Оператори', user: me.identity.email });
    denied.append(h('div', { class: 'wrap wrap--narrow section stack' },
      h('h1', {}, 'Нямате достъп'),
      h('p', {}, 'Тази част е само за оператори на БУЛАДМИН. Помолете администратор да Ви изпрати покана.'),
      h('p', {}, h('a', { href: '/account.html' }, 'Клиентски портал'))));
    return;
  }
  [meta, data] = await Promise.all([api('/meta'), api('/admin/overview')]);
  shell = mountShell({
    tag: 'Оператори',
    user: me.operator.name || me.operator.email,
    detail: me.operator.role,
    nav: () => [
      { key: 'home', href: '#/', label: 'Табло', icon: 'home', match: /^\/$/ },
      { key: 'requests', href: '#/requests?all=1', label: 'Заявки', icon: 'inbox', match: /^\/(requests|r\/.*)$/ },
      { key: 'clients', href: '#/clients', label: 'Клиенти', icon: 'users', match: /^\/(clients|c\/.*)$/ },
      { key: 'registers', href: '#/registers', label: 'Регистри', icon: 'search', match: /^\/registers$/ },
      { key: 'changes', href: '#/changes', label: 'Промени', icon: 'check', match: /^\/changes$/ },
      { key: 'services', href: '#/services', label: 'Услуги', icon: 'briefcase', match: /^\/services$/ },
      { key: 'iisda', href: '#/iisda', label: 'Адм. регистър', icon: 'building', match: /^\/iisda$/ },
      { key: 'categories', href: '#/categories', label: 'Категории', icon: 'grid', match: /^\/categories$/ },
      { key: 'discounts', href: '#/discounts', label: 'Отстъпки', icon: 'tag', match: /^\/discounts$/ },
      { key: 'templates', href: '#/templates', label: 'Бланки', icon: 'doc', match: /^\/templates$/ },
      { key: 'replies', href: '#/replies', label: 'Готови отговори', icon: 'send', match: /^\/replies$/ },
      ...(isAdmin() ? [
        { key: 'privacy', href: '#/privacy', label: 'Лични данни', icon: 'shield', match: /^\/privacy$/ },
        { key: 'operators', href: '#/operators', label: 'Оператори', icon: 'team', match: /^\/operators$/ },
        { key: 'settings', href: '#/settings', label: 'Настройки', icon: 'settings', match: /^\/settings$/ },
      ] : []),
      { key: 'me', href: '#/me', label: 'Моят акаунт', icon: 'user', match: /^\/me$/ },
    ],
  });
  main = shell.main;
  syncBadges();
  window.addEventListener('hashchange', () => route());
  await route();
  lastOverview = JSON.stringify(data);
  startLive({ intervalMs: LIVE_INTERVAL_MS, tick: liveTick, onOnline: shell.setOnline, loginUrl: '/vhod.html' });
}

init().catch((err) => fatal(mount({ tag: 'Оператори' }), err));
