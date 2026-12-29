// Клиент: „Моите документи“ (лични документи със срок) и „Моите фирми“ (следене на регистрите и покани).
import {
  api, confirmDialog, copyButton, emptyState, formatDate, formatSize, formatTime, formDialog, h, icon, pageHead, showError, showFieldErrors, timeAgo, toast,
} from './core.js?v=ed135d9db3';

const enc = encodeURIComponent;
const ACCEPT = '.pdf,.jpg,.jpeg,.png,.heic,.heif,.docx,application/pdf,image/jpeg,image/png,image/heic';
const MAX_BYTES = 10 * 1024 * 1024;

// Качване на личен документ: видът и срокът отиват в заглавки, а файлът е тялото.
async function uploadVault(file, docType, expiresAt) {
  const res = await fetch('/api/vault', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'content-type': 'application/octet-stream',
      'x-file-name': enc(file.name),
      'x-doc-type': enc(docType),
      ...(expiresAt ? { 'x-expires-at': expiresAt } : {}),
    },
    body: file,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error(data?.error?.message || 'Качването не успя.');
    err.fields = data?.error?.fields;
    throw err;
  }
  return data.file;
}

const expiryPill = (f) => {
  if (f.expired) return h('span', { class: 'pill', 'data-offer': 'Изтекла' }, 'Изтекъл');
  if (f.expiresSoon) return h('span', { class: 'pill', 'data-offer': 'Изпратена' }, `Изтича ${formatDate(f.expiresAt)}`);
  if (f.expiresAt) return h('span', { class: 'small muted' }, `валиден до ${formatDate(f.expiresAt)}`);
  return null;
};

export async function viewDocuments(page) {
  const { files, docTypes } = await api('/vault');
  const reload = () => viewDocuments(page);
  const alert = h('div', { 'aria-live': 'polite' });
  const input = h('input', { type: 'file', id: 'vault-file', accept: ACCEPT, class: 'sr-only' });
  const chosen = h('span', { class: 'small muted' }, 'Няма избран файл');
  input.addEventListener('change', () => { chosen.textContent = input.files[0] ? `${input.files[0].name} · ${formatSize(input.files[0].size)}` : 'Няма избран файл'; });
  const form = h('form', { class: 'stack', novalidate: true },
    h('div', { class: 'grid-2' },
      h('div', { class: 'field' }, h('label', { for: 'f-docType' }, 'Вид'), h('select', { id: 'f-docType', name: 'docType' }, docTypes.map((t) => h('option', { value: t }, t)))),
      h('div', { class: 'field' }, h('label', { for: 'f-expiresAt' }, 'Валиден до', h('span', { class: 'field__hint' }, ' (по желание)')), h('input', { id: 'f-expiresAt', name: 'expiresAt', type: 'date' }))),
    h('div', { class: 'row' },
      h('label', { class: 'btn btn--ghost', for: 'vault-file' }, icon('plus', 18), 'Изберете файл'), input, chosen),
    alert,
    h('div', { class: 'row' }, h('button', { class: 'btn', type: 'submit' }, 'Запазете документа')));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    alert.replaceChildren();
    const file = input.files[0];
    if (!file) return showError(alert, 'Изберете файл.');
    if (file.size > MAX_BYTES) return showError(alert, 'Файлът е над 10 MB.');
    try {
      await uploadVault(file, form.elements.docType.value, form.elements.expiresAt.value);
      toast('Документът е запазен.');
      await reload();
    } catch (err) {
      showFieldErrors(form, err.fields);
      showError(alert, err.message);
    }
  });

  const row = (f) => h('li', { class: 'file-row' },
    icon('doc', 18),
    h('span', { class: 'file-row__name' },
      h('a', { href: `/api/files/${enc(f.id)}`, download: f.fileName }, f.docType),
      h('span', { class: 'small muted' }, ` · ${f.fileName} · ${formatSize(f.size)}`)),
    expiryPill(f),
    h('button', {
      class: 'link-btn small', type: 'button',
      onclick: async () => {
        const done = await formDialog({
          title: f.docType,
          fields: [
            h('div', { class: 'field' }, h('label', { for: 'f-docType2' }, 'Вид'), h('select', { id: 'f-docType2', name: 'docType' }, docTypes.map((t) => h('option', { value: t, selected: t === f.docType }, t)))),
            h('div', { class: 'field' }, h('label', { for: 'f-expires2' }, 'Валиден до'), h('input', { id: 'f-expires2', name: 'expiresAt', type: 'date', value: (f.expiresAt || '').slice(0, 10) })),
          ],
          onSubmit: (values) => api(`/vault/${enc(f.id)}`, { method: 'PATCH', body: values }),
        });
        if (done) { toast('Запазено.'); await reload(); }
      },
    }, 'Промяна'),
    h('button', {
      class: 'icon-btn', type: 'button', 'aria-label': `Изтрийте ${f.docType}`, title: 'Изтрийте',
      onclick: async () => {
        if (!(await confirmDialog({ title: 'Изтриване', text: 'Документът ще бъде изтрит. Копията, които сте приложили към заявки, остават в тях.', confirmLabel: 'Изтрийте', danger: true }))) return;
        try { await api(`/vault/${enc(f.id)}`, { method: 'DELETE' }); await reload(); } catch (err) { toast(err.message, 'error'); }
      },
    }, icon('close', 16)));

  page(
    pageHead('Моите документи', 'Пазете тук документите, които често Ви искаме. Прилагате ги към заявка с един избор.'),
    h('div', { class: 'split' },
      h('div', { class: 'stack' },
        files.length
          ? h('section', { class: 'card stack' }, h('ul', { class: 'file-list' }, files.map(row)))
          : emptyState('doc', 'Още нямате запазени документи', 'Добавете лична карта, пълномощно или друг документ, който ще Ви трябва пак.')),
      h('aside', { class: 'stack' },
        h('section', { class: 'card stack' }, h('h2', { class: 'card__title' }, 'Добавете документ'), form),
        h('div', { class: 'card card--tint small' },
          h('p', {}, 'Документите виждате само Вие. Служител на БУЛАДМИН вижда документ, едва когато го приложите към заявка.'),
          h('p', { style: 'margin-top:8px' }, 'Ще Ви напомним 30 и 7 дни преди да изтече срокът.')))),
  );
}

// Избор от „Моите документи“ за изискан документ в заявка.
export async function pickFromVault(requestId, docId) {
  const { files } = await api('/vault');
  const usable = files.filter((f) => !f.expired);
  if (!usable.length) {
    toast('Нямате подходящи запазени документи. Добавете ги в „Моите документи“.', 'error');
    return false;
  }
  const done = await formDialog({
    title: 'От моите документи',
    submitLabel: 'Приложете',
    fields: [
      h('p', { class: 'small muted' }, 'Ще приложим копие. Можете да го премахнете, преди да изпратите документите.'),
      h('div', { class: 'stack-tight' }, usable.map((f, i) => h('label', { class: 'choice' },
        h('input', { type: 'radio', name: 'fileId', value: f.id, checked: i === 0 }),
        h('span', { class: 'choice__body' }, h('strong', {}, f.docType), h('span', { class: 'small muted' }, [f.fileName, f.expiresAt && `до ${formatDate(f.expiresAt)}`].filter(Boolean).join(' · ')))))),
    ],
    onSubmit: (values) => api(`/requests/${enc(requestId)}/documents/${enc(docId)}/from-vault`, { method: 'POST', body: { fileId: values.fileId } }),
  });
  return !!done;
}

// --- Моите фирми ---

export async function viewCompanies(page) {
  const { companies } = await api('/companies');
  const alert = h('div', { 'aria-live': 'polite' });
  const form = h('form', { class: 'row', novalidate: true },
    h('div', { class: 'field', style: 'flex:1;min-width:200px;margin:0' },
      h('label', { for: 'f-eik', class: 'sr-only' }, 'ЕИК или код по БУЛСТАТ'),
      h('input', { id: 'f-eik', name: 'eik', inputmode: 'numeric', maxlength: 13, placeholder: 'ЕИК или код по БУЛСТАТ' })),
    h('button', { class: 'btn', type: 'submit' }, icon('plus', 18), 'Следете фирмата'));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    alert.replaceChildren();
    const button = form.querySelector('button');
    button.disabled = true;
    try {
      const { company } = await api('/companies', { method: 'POST', body: { eik: form.elements.eik.value.trim() } });
      toast(`Следите ${company.companyName}.`);
      location.hash = `#/companies/${company.id}`;
    } catch (err) {
      showFieldErrors(form, err.fields);
      showError(alert, err.message);
      button.disabled = false;
    }
  });
  page(
    pageHead('Моите фирми', 'Проверяваме всеки ден Търговския регистър и БУЛСТАТ и Ви пишем, ако нещо се промени.'),
    h('section', { class: 'card stack' }, form, alert,
      h('p', { class: 'small muted' }, 'Сравняваме наименование, състояние, адрес, управление, собственици, капитал и предмет на дейност.')),
    companies.length
      ? h('section', { class: 'card card--list' }, h('div', { class: 'compact-list' }, companies.map((c) => h('a', { class: 'compact-row', href: `#/companies/${c.id}` },
        h('span', { class: 'compact-row__main' }, h('strong', {}, c.companyName), h('span', { class: 'small muted' }, `ЕИК ${c.eik} · ${c.role} · проверено ${timeAgo(c.lastCheckedAt)}`)),
        c.newChanges > 0 ? h('span', { class: 'pill', 'data-offer': 'Изпратена' }, `Нови промени: ${c.newChanges}`) : h('span', { class: 'small muted' }, c.snapshot?.status || '')))))
      : emptyState('building', 'Още не следите фирми', 'Въведете ЕИК, за да започнем.'),
  );
}

export async function viewCompany(page, id) {
  const { company: c, changes, members, requests } = await api(`/companies/${enc(id)}`);
  const reload = () => viewCompany(page, id);
  const s = c.snapshot || {};
  const owner = c.role === 'Собственик';
  const fresh = changes.filter((x) => x.reviewStatus === 'Нова');
  const ack = async (suspicious) => {
    try {
      await api(`/companies/${enc(id)}/changes/ack`, { method: 'POST', body: { suspicious } });
      toast(suspicious ? 'Благодарим. Служител ще се свърже с Вас.' : 'Промените са потвърдени.');
      await reload();
    } catch (err) { toast(err.message, 'error'); }
  };
  const inviteForm = owner && (() => {
    const alert = h('div', { 'aria-live': 'polite' });
    const form = h('form', { class: 'stack-tight', novalidate: true },
      h('div', { class: 'field' }, h('label', { for: 'f-email' }, 'Имейл'), h('input', { id: 'f-email', name: 'email', type: 'email', maxlength: 200, autocomplete: 'off' })),
      h('div', { class: 'field' }, h('label', { for: 'f-role' }, 'Права'), h('select', { id: 'f-role', name: 'role' },
        h('option', { value: 'Само преглед' }, 'Само преглед'), h('option', { value: 'Заявява и плаща' }, 'Заявява и плаща'))),
      alert,
      h('button', { class: 'btn btn--small', type: 'submit' }, icon('send', 16), 'Изпратете покана'));
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      try {
        await api(`/companies/${enc(id)}/members`, { method: 'POST', body: { email: form.elements.email.value, role: form.elements.role.value } });
        toast('Поканата е изпратена.');
        await reload();
      } catch (err) { showFieldErrors(form, err.fields); showError(alert, err.message); }
    });
    return form;
  })();

  page(
    h('a', { class: 'back', href: '#/companies' }, icon('back', 16), 'Моите фирми'),
    pageHead(c.companyName, `ЕИК ${c.eik} · ${c.registry} · проверено ${formatTime(c.lastCheckedAt)}`),
    h('div', { class: 'split' },
      h('div', { class: 'stack' },
        fresh.length > 0 && h('section', { class: 'card card--attention stack' },
          h('h2', { class: 'card__title' }, `Нови промени: ${fresh.length}`),
          fresh.map((x) => h('div', { class: 'stack-tight' },
            h('strong', {}, x.changedField), h('span', { class: 'small muted' }, `${x.source} · открита ${formatTime(x.detectedAt)}`),
            h('p', { class: 'small' }, h('span', { class: 'muted' }, 'Беше: '), x.oldValue || '—'),
            h('p', { class: 'small' }, h('span', { class: 'muted' }, 'Сега: '), x.newValue || '—'))),
          c.role !== 'Само преглед' && h('div', { class: 'row' },
            h('button', { class: 'btn btn--small', type: 'button', onclick: () => ack(false) }, icon('check', 16), 'Знам за промените'),
            h('button', { class: 'btn btn--small btn--ghost', type: 'button', onclick: () => ack(true) }, icon('alert', 16), 'Не знам за тях'))),
        h('section', { class: 'card stack-tight' },
          h('h2', { class: 'card__title' }, 'Данни от регистъра'),
          h('dl', { class: 'details' },
            h('dt', {}, 'Състояние'), h('dd', {}, s.status || '—'),
            h('dt', {}, 'Адрес'), h('dd', {}, s.address || '—'),
            h('dt', {}, 'Управление'), h('dd', {}, s.representatives || '—'),
            s.owners && [h('dt', {}, 'Собственици'), h('dd', {}, s.owners)],
            s.capital && [h('dt', {}, 'Капитал'), h('dd', {}, s.capital)],
            s.subject && [h('dt', {}, 'Предмет'), h('dd', { class: 'small' }, s.subject)])),
        changes.length > fresh.length && h('details', { class: 'card' }, h('summary', {}, `История на промените (${changes.length - fresh.length})`),
          h('ul', { class: 'stack-tight', style: 'margin-top:10px' }, changes.filter((x) => x.reviewStatus !== 'Нова').map((x) => h('li', { class: 'small' },
            `${formatDate(x.detectedAt)} · ${x.changedField} · ${x.reviewStatus}`)))),
        requests.length > 0 && h('section', { class: 'card card--list' },
          h('div', { class: 'card__head' }, h('h2', {}, 'Заявки за фирмата')),
          h('div', { class: 'compact-list' }, requests.map((r) => h('a', { class: 'compact-row', href: `#/r/${r.id}` },
            h('span', { class: 'compact-row__main' }, h('strong', {}, r.service), h('span', { class: 'small muted' }, `${r.id} · ${timeAgo(r.createdAt)}`)),
            h('span', { class: 'pill', 'data-status': r.requestStatus }, r.requestStatus)))))),
      h('aside', { class: 'stack' },
        h('section', { class: 'card stack-tight' },
          h('h2', { class: 'card__title' }, 'Действия'),
          c.role !== 'Само преглед' && h('a', { class: 'btn btn--small', href: `#/for/${encodeURIComponent(c.id)}` }, icon('plus', 16), 'Нова заявка за фирмата'),
          h('p', { class: 'small row-tight' }, `ЕИК ${c.eik}`, copyButton(c.eik, 'Копирайте ЕИК')),
          owner && h('label', { class: 'check small' },
            h('input', {
              type: 'checkbox', checked: c.watchEmail,
              onchange: async (e) => { try { await api(`/companies/${enc(id)}`, { method: 'PATCH', body: { watchEmail: e.target.checked } }); toast('Запазено.'); } catch (err) { toast(err.message, 'error'); } },
            }), h('span', {}, 'Имейл при промяна')),
          owner && h('button', {
            class: 'link-btn small', type: 'button',
            onclick: async () => {
              if (!(await confirmDialog({ title: 'Спиране на следенето', text: 'Няма да проверяваме фирмата, а поканените хора губят достъп.', confirmLabel: 'Спрете', danger: true }))) return;
              await api(`/companies/${enc(id)}`, { method: 'PATCH', body: { stop: true } });
              location.hash = '#/companies';
            },
          }, 'Спрете следенето')),
        owner && h('section', { class: 'card stack-tight' },
          h('h2', { class: 'card__title' }, 'Хора с достъп'),
          members.length
            ? h('ul', { class: 'stack-tight' }, members.map((m) => h('li', { class: 'row row--between small' },
              h('span', {}, h('strong', {}, m.email), h('br'), h('span', { class: 'muted' }, `${m.role} · ${m.status}`)),
              h('button', {
                class: 'link-btn small', type: 'button',
                onclick: async () => {
                  if (!(await confirmDialog({ title: 'Премахване', text: `${m.email} губи достъп до фирмата.`, confirmLabel: 'Премахнете', danger: true }))) return;
                  await api(`/companies/${enc(id)}/members/${enc(m.id)}`, { method: 'PATCH', body: { remove: true } });
                  await reload();
                },
              }, 'Премахнете'))))
            : h('p', { class: 'small muted' }, 'Само Вие.'),
          inviteForm))),
  );
}

// Поканата се приема само с изрично натискане, не само с отваряне на връзката.
export function viewInvite(page, token) {
  const alert = h('div', { 'aria-live': 'polite' });
  page(
    pageHead('Покана към фирма', 'Някой Ви е поканил да виждате негова фирма в портала.'),
    h('section', { class: 'card stack' },
      h('p', {}, 'Ако приемете, фирмата ще се появи в „Моите фирми“ с правата, които са Ви дадени. Ако не познавате поканилия Ви, не приемайте.'),
      alert,
      h('div', { class: 'row' },
        h('button', {
          class: 'btn', type: 'button',
          onclick: async () => {
            try {
              const { companyId, companyName } = await api('/invites/accept', { method: 'POST', body: { token } });
              toast(`Вече виждате ${companyName}.`);
              location.replace(`#/companies/${companyId}`);
            } catch (err) { showError(alert, err.message); }
          },
        }, icon('check', 18), 'Приемете поканата'),
        h('a', { class: 'btn btn--ghost', href: '#/' }, 'Откажете'))),
  );
}
