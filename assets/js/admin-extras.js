// Служителят по заявката: оферта, плащане, документи от бланки, пратки, подаване в институция.
// Отделно: страниците „Бланки“ и „Готови отговори“ и допълненията към таблото.
import {
  api, confirmDialog, emptyState, formatDate, formatTime, formDialog, h, icon, pageHead, showError, showFieldErrors, timeAgo, toast,
} from './core.js?v=789b87c9f1';

const enc = encodeURIComponent;
export const eur = (cents) => `${(Number(cents || 0) / 100).toLocaleString('bg-BG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const amountText = (cents) => (Number(cents || 0) / 100).toFixed(2).replace('.', ',');

function select(name, options, selected, attrs = {}) {
  return h('select', { id: `f-${name}`, name, ...attrs }, options.map((o) => {
    const [value, label] = Array.isArray(o) ? o : [o, o];
    return h('option', { value, selected: value === selected }, label);
  }));
}
const labeled = (name, label, control, hint) => h('div', { class: 'field' },
  h('label', { for: `f-${name}` }, label, hint && h('span', { class: 'field__hint' }, ` (${hint})`)), control);
const text = (name, value = '', attrs = {}) => h('input', { id: `f-${name}`, name, type: 'text', value, ...attrs });

async function act(promise, message, reload) {
  try {
    await promise;
    if (message) toast(message);
    await reload();
  } catch (err) {
    toast(err.message, 'error');
  }
}

// --- Оферта ---

async function offerDialog(id, extras, previous) {
  const rows = h('div', { class: 'stack-tight' });
  const addLine = (label = '', amount = '') => {
    const row = h('div', { class: 'line-editor', 'data-line': '' },
      h('div', { class: 'field' }, h('input', { type: 'text', name: 'label', value: label, maxlength: 150, placeholder: 'Например Възнаграждение', 'aria-label': 'За какво' })),
      h('div', { class: 'field' }, h('input', { type: 'text', name: 'amount', value: amount, inputmode: 'decimal', placeholder: '0,00', 'aria-label': 'Сума в евро' })),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Премахнете реда', onclick: () => row.remove() }, icon('close', 16)));
    rows.append(row);
  };
  const lines = previous?.lines.filter((l) => l.kind !== 'delivery') || [];
  if (lines.length) lines.forEach((l) => addLine(l.label, amountText(l.amountCents)));
  else { addLine('Възнаграждение'); addLine('Такса на институцията'); }
  const prevDelivery = new Map((previous?.lines || []).filter((l) => l.kind === 'delivery').map((l) => [l.method, l.amountCents]));
  const delivery = h('div', { class: 'stack-tight' }, extras.deliveryMethods.map((method, i) => {
    const on = prevDelivery.size ? prevDelivery.has(method) : i === 0;
    return h('div', { class: 'line-editor', 'data-delivery': method },
      h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'on', checked: on }), h('span', {}, method)),
      h('div', { class: 'field' }, h('input', { type: 'text', name: 'amount', value: amountText(prevDelivery.get(method) || 0), inputmode: 'decimal', 'aria-label': `Цена: ${method}` })),
      h('span'));
  }));
  return formDialog({
    title: previous ? 'Нова оферта вместо предишната' : 'Оферта към клиента',
    submitLabel: 'Изпратете офертата',
    fields: [
      h('p', { class: 'small muted' }, 'Сумите са в евро. Клиентът избира начин на получаване и приема офертата в портала.'),
      h('fieldset', { class: 'stack-tight' }, h('legend', {}, 'Цена'), rows,
        h('button', { class: 'link-btn small', type: 'button', onclick: () => addLine() }, '+ Добавете ред')),
      h('fieldset', { class: 'stack-tight' }, h('legend', {}, 'Начини на получаване и доплащане'), delivery),
      labeled('validDays', 'Валидна', h('input', { id: 'f-validDays', name: 'validDays', type: 'number', min: 1, max: 90, value: 14 }), 'дни'),
      labeled('note', 'Бележка към клиента', h('textarea', { id: 'f-note', name: 'note', maxlength: 2000, rows: 2 }), 'по желание'),
    ],
    onSubmit: (values, form) => api(`/admin/requests/${enc(id)}/offers`, {
      method: 'POST',
      body: {
        lines: [...form.querySelectorAll('[data-line]')].map((row) => ({ label: row.querySelector('[name=label]').value, amount: row.querySelector('[name=amount]').value })),
        delivery: [...form.querySelectorAll('[data-delivery]')].filter((row) => row.querySelector('[name=on]').checked)
          .map((row) => ({ method: row.dataset.delivery, amount: row.querySelector('[name=amount]').value || '0' })),
        validDays: Number(values.validDays),
        note: values.note,
      },
    }),
  });
}

function offersPanel(id, extras, reload) {
  const current = extras.offers[0];
  const add = h('button', {
    class: 'btn btn--small', type: 'button',
    onclick: async () => { if (await offerDialog(id, extras, current)) { toast('Офертата е изпратена.'); await reload(); } },
  }, icon('send', 16), current ? 'Нова оферта' : 'Изпратете оферта');
  return h('section', { class: 'card stack', 'aria-labelledby': 'offers-title' },
    h('div', { class: 'card__head card__head--plain' }, h('h2', { id: 'offers-title' }, 'Оферта и плащане'), add),
    !extras.offers.length && h('p', { class: 'small muted' }, 'Още няма оферта. Клиентът ще може да избере доставка и да плати по банков път.'),
    extras.offers.slice(0, 3).map((o) => {
      const fees = o.lines.filter((l) => l.kind !== 'delivery');
      const options = o.lines.filter((l) => l.kind === 'delivery');
      return h('div', { class: 'stack-tight' },
        h('div', { class: 'row row--between' },
          h('strong', {}, `${eur(o.totalCents)}${o.offerStatus === 'Приета' ? '' : ' без доставка'}`),
          h('span', { class: 'pill', 'data-offer': o.offerStatus }, o.offerStatus)),
        h('p', { class: 'small muted' }, [
          fees.map((l) => `${l.label} ${eur(l.amountCents)}`).join(' · '),
          o.offerStatus === 'Приета' ? ` · ${o.deliveryMethod}` : ` · получаване: ${options.map((l) => l.method).join(', ')}`,
        ].join('')),
        h('p', { class: 'small muted' }, o.offerStatus === 'Изпратена' ? `Изпратена ${timeAgo(o.sentAt)} · валидна до ${formatDate(o.validUntil)}` : o.acceptedAt ? `Приета ${formatTime(o.acceptedAt)}` : formatTime(o.createdAt)),
        o.declineReason && h('p', { class: 'small' }, `Причина за отказ: ${o.declineReason}`),
        o.offerStatus === 'Изпратена' && h('button', {
          class: 'link-btn small', type: 'button',
          onclick: async () => {
            if (await confirmDialog({ title: 'Отмяна на офертата', text: 'Клиентът няма да може да я приеме.', confirmLabel: 'Отменете', danger: true })) {
              await act(api(`/admin/offers/${enc(o.id)}/cancel`, { method: 'POST', body: {} }), 'Офертата е отменена.', reload);
            }
          },
        }, 'Отменете офертата'));
    }),
    extras.payments.map((p) => h('div', { class: 'stack-tight', style: 'border-top:1px solid var(--line);padding-top:10px' },
      h('div', { class: 'row row--between' },
        h('span', {}, `${p.payMethod}: ${eur(p.amountCents)}`),
        h('span', { class: 'pill', 'data-pay': p.paymentStatus }, p.paymentStatus)),
      p.paymentStatus === 'Платено' && h('p', { class: 'small muted' }, `Платено ${formatDate(p.paidAt)}${p.invoiceNumber ? ` · фактура ${p.invoiceNumber}` : ''}`),
      p.paymentStatus === 'Чака плащане' && p.payMethod !== 'Карта' && h('button', {
        class: 'btn btn--small btn--ghost', type: 'button',
        onclick: async () => {
          const done = await formDialog({
            title: 'Потвърждаване на плащането',
            submitLabel: 'Потвърдете плащането',
            fields: [
              h('p', { class: 'small muted' }, `Потвърдете само след като сумата ${eur(p.amountCents)} е постъпила по сметката. Клиентът ще получи известие.`),
              labeled('bankReference', 'Основание или референция от банката', text('bankReference', p.bankReference, { maxlength: 100 })),
              labeled('invoiceNumber', 'Номер на фактура', text('invoiceNumber', '', { maxlength: 40 }), 'по желание'),
            ],
            onSubmit: (values) => api(`/admin/payments/${enc(p.id)}/confirm`, { method: 'POST', body: values }),
          });
          if (done) { toast('Плащането е отбелязано.'); await reload(); }
        },
      }, icon('check', 16), 'Получено плащане'))));
}

// --- Документи от бланки ---

function generatedPanel(id, extras, reload) {
  const create = h('button', {
    class: 'btn btn--small btn--ghost', type: 'button', disabled: !extras.templates.length,
    onclick: async () => {
      const picker = select('templateId', extras.templates.map((t) => [t.id, `${t.templateName} (версия ${t.version})`]), extras.templates[0]?.id);
      const sign = select('signMethod', extras.signMethods, extras.templates[0]?.signMethod);
      picker.addEventListener('change', () => { sign.value = extras.templates.find((t) => t.id === picker.value)?.signMethod || sign.value; });
      const done = await formDialog({
        title: 'Документ от бланка',
        submitLabel: 'Създайте',
        fields: [
          h('p', { class: 'small muted' }, 'Бланката се попълва с данните на клиента и заявката. Документът не се променя, ако по-късно бланката се редактира.'),
          labeled('templateId', 'Бланка', picker),
          labeled('signMethod', 'Как се подписва', sign),
          h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'send', value: '1', checked: true }), h('span', {}, 'Изпратете на клиента веднага')),
        ],
        onSubmit: (values) => api(`/admin/requests/${enc(id)}/generated`, { method: 'POST', body: { templateId: values.templateId, signMethod: values.signMethod, send: values.send === '1' } }),
      });
      if (done) { toast('Документът е създаден.'); await reload(); }
    },
  }, icon('doc', 16), 'Документ от бланка');
  return h('section', { class: 'card stack', 'aria-labelledby': 'gen-title' },
    h('div', { class: 'card__head card__head--plain' }, h('h2', { id: 'gen-title' }, 'Договор, пълномощно, протокол'), create),
    !extras.templates.length && h('p', { class: 'small muted' }, 'Няма публикувани бланки. Администратор ги добавя от „Бланки“.'),
    extras.generated.length > 0 && h('ul', { class: 'doc-list' }, extras.generated.filter((g) => g.genStatus !== 'Отменен').map((g) => h('li', { class: 'doc' },
      h('div', { class: 'doc__head' },
        h('a', { href: `/api/admin/generated/${enc(g.id)}`, target: '_blank', rel: 'noopener' }, icon('doc', 16), ` ${g.docTitle}`),
        h('span', { class: 'pill', 'data-sign': g.signStatus }, g.genStatus === 'Чернова' ? 'Чернова' : g.signStatus)),
      h('p', { class: 'small muted' }, `${g.signMethod} · версия ${g.templateVersion} · ${formatTime(g.createdAt)}${g.signedAt ? ` · подписан ${formatTime(g.signedAt)}` : ''}`),
      h('div', { class: 'row-tight' },
        g.genStatus === 'Чернова' && h('button', { class: 'btn btn--small', type: 'button', onclick: () => act(api(`/admin/generated/${enc(g.id)}/send`, { method: 'POST', body: {} }), 'Изпратено на клиента.', reload) }, 'Изпратете'),
        g.genStatus === 'Изпратен' && g.signStatus !== 'Подписан' && g.signStatus !== 'Не е нужен' && h('button', {
          class: 'btn btn--small btn--ghost', type: 'button',
          onclick: async () => {
            const done = await formDialog({
              title: 'Отбелязване като подписан',
              submitLabel: 'Отбележете',
              fields: [
                h('p', { class: 'small muted' }, 'Ползвайте при подпис на хартия, пред нотариус или с КЕП, след като получите подписания документ.'),
                labeled('signedBy', 'Кой е подписал', text('signedBy', '', { maxlength: 120 })),
                labeled('note', 'Бележка', text('note', '', { maxlength: 500 }), 'например рег. № на нотариус'),
              ],
              onSubmit: (values) => api(`/admin/generated/${enc(g.id)}/signed`, { method: 'POST', body: values }),
            });
            if (done) { toast('Отбелязан като подписан.'); await reload(); }
          },
        }, 'Подписан'),
        g.genStatus !== 'Подписан' && h('button', {
          class: 'link-btn small', type: 'button',
          onclick: async () => {
            if (await confirmDialog({ title: 'Отмяна на документа', text: 'Клиентът вече няма да вижда документа.', confirmLabel: 'Отменете', danger: true })) {
              await act(api(`/admin/generated/${enc(g.id)}/cancel`, { method: 'POST', body: {} }), 'Документът е отменен.', reload);
            }
          },
        }, 'Отменете'))))));
}

// --- Пратки ---

async function shipmentDialog(id, extras, s) {
  const fields = [
    !s && labeled('direction', 'Посока', select('direction', ['До клиента', 'От клиента'], 'До клиента')),
    !s && labeled('deliveryMethod', 'Начин', select('deliveryMethod', ['До офис на куриер', 'До адрес', 'От офиса на БУЛАДМИН'], 'До офис на куриер')),
    labeled('courier', 'Куриер', select('courier', [...extras.couriers, 'Друг'], s?.courier || extras.couriers[0])),
    labeled('trackingNumber', 'Товарителница', text('trackingNumber', s?.trackingNumber || '', { maxlength: 40 }), 'ръчно, докато няма връзка с куриера'),
    labeled('shipmentStatus', 'Статус', select('shipmentStatus', extras.shipmentStatuses, s?.shipmentStatus || 'Чака')),
    labeled('officeName', 'Офис', text('officeName', s?.officeName || '', { maxlength: 150 })),
    labeled('address', 'Адрес', text('address', s?.address || '', { maxlength: 300 })),
    labeled('recipientName', 'Получател', text('recipientName', s?.recipientName || '', { maxlength: 120 })),
    labeled('recipientPhone', 'Телефон', text('recipientPhone', s?.recipientPhone || '', { maxlength: 20, type: 'tel' })),
  ];
  return formDialog({
    title: s ? 'Пратка' : 'Нова пратка',
    submitLabel: 'Запазете',
    fields,
    onSubmit: (values) => (s
      ? api(`/admin/shipments/${enc(s.id)}`, { method: 'PATCH', body: values })
      : api(`/admin/requests/${enc(id)}/shipments`, { method: 'POST', body: values })),
  });
}

function shipmentsPanel(id, extras, reload) {
  return h('section', { class: 'card stack-tight', 'aria-labelledby': 'ship-title' },
    h('div', { class: 'row row--between' },
      h('h2', { id: 'ship-title', class: 'card__title' }, 'Доставка'),
      h('button', { class: 'link-btn small', type: 'button', onclick: async () => { if (await shipmentDialog(id, extras)) { toast('Пратката е добавена.'); await reload(); } } }, '+ Пратка')),
    !extras.shipments.length && h('p', { class: 'small muted' }, 'Няма пратки.'),
    extras.shipments.map((s) => h('div', { class: 'stack-tight', style: 'border-top:1px solid var(--line);padding-top:8px' },
      h('div', { class: 'row row--between' },
        h('strong', { class: 'small' }, `${s.direction} · ${s.courier || s.deliveryMethod}`),
        h('span', { class: 'pill', 'data-ship': s.shipmentStatus }, s.shipmentStatus)),
      h('p', { class: 'small muted' }, [s.recipientName, s.recipientPhone, s.officeName || s.address].filter(Boolean).join(' · ')),
      h('div', { class: 'row-tight small' },
        s.trackingNumber && (s.trackingUrl ? h('a', { href: s.trackingUrl, target: '_blank', rel: 'noopener noreferrer' }, s.trackingNumber) : h('span', {}, s.trackingNumber)),
        h('button', { class: 'link-btn small', type: 'button', onclick: async () => { if (await shipmentDialog(id, extras, s)) { toast('Пратката е обновена.'); await reload(); } } }, 'Промяна')))));
}

// --- Подаване в институция ---

function submissionPanel(id, extras, reload) {
  const sub = extras.submission;
  const edit = async () => {
    const done = await formDialog({
      title: 'Подаване в институция',
      submitLabel: 'Запазете',
      fields: [
        h('p', { class: 'small muted' }, 'Клиентът вижда институцията, входящия номер и срока. Заявката минава в „Подадена“, ако още не е.'),
        labeled('institution', 'Институция', text('institution', sub.institution || '', { maxlength: 150, placeholder: 'Например АГКК – София' })),
        labeled('incomingNumber', 'Входящ номер', text('incomingNumber', sub.incomingNumber || '', { maxlength: 60 })),
        labeled('submittedAt', 'Дата на подаване', h('input', { id: 'f-submittedAt', name: 'submittedAt', type: 'date', value: (sub.submittedAt || new Date().toISOString()).slice(0, 10) })),
        labeled('legalDays', 'Срок по закон', h('input', { id: 'f-legalDays', name: 'legalDays', type: 'number', min: 0, max: 365, value: sub.legalDays ?? '' }), 'календарни дни, 0 ако няма'),
      ],
      onSubmit: (values) => api(`/admin/requests/${enc(id)}/submission`, { method: 'POST', body: values }),
    });
    if (done) { toast('Подаването е записано.'); await reload(true); }
  };
  const check = async () => {
    const done = await formDialog({
      title: 'Проверка в институцията',
      submitLabel: 'Запазете',
      fields: [
        labeled('note', 'Какво разбрахте', h('textarea', { id: 'f-note', name: 'note', maxlength: 1000, rows: 3 }), 'вътрешна бележка'),
        labeled('nextInDays', 'Следваща проверка след', h('input', { id: 'f-nextInDays', name: 'nextInDays', type: 'number', min: 1, max: 60, value: 7 }), 'дни'),
      ],
      onSubmit: (values) => api(`/admin/requests/${enc(id)}/check`, { method: 'POST', body: { note: values.note, nextInDays: Number(values.nextInDays) } }),
    });
    if (done) { toast('Проверката е записана.'); await reload(); }
  };
  const late = sub.expectedBy && Date.parse(sub.expectedBy) < Date.now();
  return h('section', { class: `card stack-tight ${late ? 'card--attention' : ''}`, 'aria-labelledby': 'sub-title' },
    h('div', { class: 'row row--between' },
      h('h2', { id: 'sub-title', class: 'card__title' }, 'В институцията'),
      h('button', { class: 'link-btn small', type: 'button', onclick: edit }, sub.institution ? 'Промяна' : '+ Подадена')),
    sub.institution
      ? [
        h('dl', { class: 'details details--stacked' },
          h('dt', {}, 'Институция'), h('dd', {}, sub.institution),
          sub.incomingNumber && [h('dt', {}, 'Входящ номер'), h('dd', {}, sub.incomingNumber)],
          h('dt', {}, 'Подадена'), h('dd', {}, formatDate(sub.submittedAt)),
          sub.expectedBy && [h('dt', {}, 'Срок'), h('dd', { class: late ? 'error-text' : '' }, `${formatDate(sub.expectedBy)}${late ? ' · изтекъл' : ''}`)],
          sub.nextCheckAt && [h('dt', {}, 'Следваща проверка'), h('dd', {}, formatDate(sub.nextCheckAt))]),
        h('button', { class: 'btn btn--small btn--ghost', type: 'button', onclick: check }, icon('clock', 16), 'Проверих'),
      ]
      : h('p', { class: 'small muted' }, 'Запишете кога и къде е подадено, за да следим срока.'),
    extras.rating && h('p', { class: 'small' }, `Оценка от клиента: ${'★'.repeat(extras.rating.rating)}${'☆'.repeat(5 - extras.rating.rating)}${extras.rating.comment ? ` · „${extras.rating.comment}“` : ''}`));
}

export function requestPanels(id, extras, reload) {
  return {
    main: [offersPanel(id, extras, reload), generatedPanel(id, extras, reload)],
    side: [submissionPanel(id, extras, reload), shipmentsPanel(id, extras, reload)],
  };
}

// Готов отговор в полето за съобщение: заменя празното поле или се добавя накрая.
export function replyPicker(textarea, replies) {
  if (!replies?.length) return null;
  const picker = h('select', { 'aria-label': 'Готов отговор', class: 'select--small' },
    h('option', { value: '' }, 'Готов отговор…'),
    replies.filter((r) => r.isActive).map((r) => h('option', { value: r.id }, r.replyName)));
  picker.addEventListener('change', () => {
    const reply = replies.find((r) => r.id === picker.value);
    if (reply) {
      textarea.value = textarea.value.trim() ? `${textarea.value.trim()}\n\n${reply.content}` : reply.content;
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      textarea.focus();
    }
    picker.value = '';
  });
  return picker;
}

// --- Табло: какво чака кого ---

export async function dashboardExtras(kpi) {
  let board;
  try {
    board = await api('/admin/dashboard');
  } catch {
    return null;
  }
  const w = board.waitingClient;
  const maxDone = Math.max(1, ...board.services.map((s) => s.done));
  return h('div', { class: 'stack' },
    h('div', { class: 'kpis' },
      kpi('clock', 'Чакат клиента', w.documents + w.offers + w.payments + w.signatures, '#/requests?all=1', ''),
      kpi('building', 'В институция', board.atInstitution, '#/requests?status=Подадена'),
      kpi('alert', 'Просрочени', board.overdue.length, '#/', board.overdue.length ? 'kpi--danger' : '')),
    h('div', { class: 'grid-2' },
      h('section', { class: 'card card--list' },
        h('div', { class: 'card__head' }, h('h2', {}, 'Просрочени и за проверка')),
        board.overdue.length
          ? h('div', { class: 'compact-list' }, board.overdue.slice(0, 8).map((o) => h('a', { class: 'compact-row', href: `#/r/${o.requestId}` },
            h('span', { class: 'compact-row__main' }, h('strong', {}, o.kind), h('span', { class: 'small muted' }, `${o.label || ''} · ${o.requestId}`)),
            h('span', { class: 'small' }, formatDate(o.dueAt)))))
          : h('p', { class: 'muted small card__empty' }, 'Няма просрочени.')),
      h('section', { class: 'card stack-tight' },
        h('h2', { class: 'card__title' }, 'Чакат клиента'),
        h('dl', { class: 'details' },
          h('dt', {}, 'Документи'), h('dd', {}, String(w.documents)),
          h('dt', {}, 'Отговор на оферта'), h('dd', {}, String(w.offers)),
          h('dt', {}, 'Плащане'), h('dd', {}, String(w.payments)),
          h('dt', {}, 'Подпис'), h('dd', {}, String(w.signatures))),
        board.ratings.count > 0 && h('p', { class: 'small' }, `Оценка от клиентите: ${board.ratings.average} от 5 (${board.ratings.count})`))),
    board.services.length > 0 && h('section', { class: 'card stack-tight' },
      h('h2', { class: 'card__title' }, 'Изпълнени за 6 месеца и средно дни до получаване'),
      h('div', { class: 'bar-list' }, board.services.map((s) => h('div', { class: 'bar-list__row' },
        h('span', {}, s.service), h('span', { class: 'small muted' }, `${s.done} · ${s.avgDays} дни`),
        h('div', { class: 'bar-list__bar', 'aria-hidden': 'true' }, h('span', { style: `width:${Math.round((s.done / maxDone) * 100)}%` })))))),
  );
}

// --- Страница „Бланки“ ---

export async function viewTemplates(page, { isAdmin }) {
  let { templates, fields, categories, signMethods } = await api('/admin/templates');
  let current = templates[0] || null;
  const render = () => {
    const list = h('div', { class: 'compact-list' }, templates.map((t) => h('button', {
      class: 'compact-row', type: 'button', style: 'width:100%;background:none;border-left:0;border-right:0;border-top:0;text-align:left;font:inherit;cursor:pointer',
      'aria-current': t.id === current?.id ? 'true' : undefined,
      onclick: () => { current = t; render(); },
    }, h('span', { class: 'compact-row__main' }, h('strong', {}, t.templateName), h('span', { class: 'small muted' }, `${t.templateCategory} · ${t.signMethod}`)),
    h('span', { class: 'pill', 'data-offer': t.templateStatus === 'Публикувана' ? 'Приета' : 'Изпратена' }, t.templateStatus === 'Публикувана' ? `v${t.publishedVersion}` : t.templateStatus))));

    const actions = h('div', { class: 'row' },
      isAdmin && h('button', {
        class: 'btn btn--small', type: 'button',
        onclick: async () => { current = { templateName: '', templateCategory: 'Договор', signMethod: 'Потвърждение в портала', content: '# ЗАГЛАВИЕ\n\nТекст с {{клиент.име}}.' }; render(); },
      }, icon('plus', 16), 'Нова бланка'),
      isAdmin && !templates.length && h('button', {
        class: 'btn btn--small btn--ghost', type: 'button',
        onclick: async () => {
          try {
            const { added } = await api('/admin/templates/defaults', { method: 'POST', body: {} });
            toast(`Добавени бланки: ${added}.`);
            ({ templates } = await api('/admin/templates'));
            current = templates[0];
            render();
          } catch (err) { toast(err.message, 'error'); }
        },
      }, 'Добавете примерните: договор, пълномощно, протокол'));

    page(
      pageHead('Бланки', 'Договори, пълномощни и протоколи, които се попълват с данните от заявката.', actions),
      templates.length || current
        ? h('div', { class: 'split' },
          h('div', { class: 'stack' }, current ? editor() : emptyState('doc', 'Изберете бланка', '')),
          h('aside', { class: 'stack' }, h('section', { class: 'card card--list' }, h('div', { class: 'card__head' }, h('h2', {}, 'Всички')), list)))
        : emptyState('doc', 'Още няма бланки', isAdmin ? 'Добавете примерните или създайте нова.' : 'Администратор добавя бланките.'),
    );
  };

  const editor = () => {
    const t = current;
    const alert = h('div', { 'aria-live': 'polite' });
    const content = h('textarea', { id: 'f-content', name: 'content', maxlength: 30000, readonly: !isAdmin, spellcheck: 'true' });
    content.value = t.content || '';
    const frame = h('iframe', { class: 'template-preview', title: 'Преглед на бланката', sandbox: 'allow-same-origin' });
    const unknown = h('p', { class: 'small error-text', 'aria-live': 'polite' });
    let timer;
    const preview = async () => {
      try {
        const res = await api('/admin/templates/preview', { method: 'POST', body: { content: content.value } });
        frame.srcdoc = res.html;
        unknown.textContent = res.unknown.length ? `Непознати полета: ${res.unknown.join(', ')}` : '';
      } catch (err) { unknown.textContent = err.message; }
    };
    content.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(preview, 500); });
    queueMicrotask(preview);
    const insert = (key) => {
      const token = `{{${key}}}`;
      const { selectionStart: a, selectionEnd: b } = content;
      content.setRangeText(token, a, b, 'end');
      content.focus();
      content.dispatchEvent(new Event('input'));
    };
    const form = h('form', { class: 'stack', novalidate: true },
      h('div', { class: 'grid-2' },
        labeled('templateName', 'Име', text('templateName', t.templateName, { maxlength: 150, readonly: !isAdmin })),
        labeled('templateCategory', 'Вид', select('templateCategory', categories, t.templateCategory, { disabled: !isAdmin }))),
      labeled('signMethod', 'Как се подписва', select('signMethod', signMethods, t.signMethod, { disabled: !isAdmin })),
      h('div', { class: 'template-editor' },
        h('div', { class: 'stack-tight' },
          h('div', { class: 'field' }, h('label', { for: 'f-content' }, 'Текст'), content),
          h('details', { class: 'small' }, h('summary', {}, 'Как се пише'),
            h('ul', {},
              h('li', {}, '# Заглавие · ## Раздел · - точка от списък · празен ред за нов абзац'),
              h('li', {}, '{{оферта.редове}} сам на ред: таблица с цените'),
              h('li', {}, '[[подписи: ИЗПЪЛНИТЕЛ | ВЪЗЛОЖИТЕЛ]] място за подписи'),
              h('li', {}, '____ място за ръчно попълване'))),
          isAdmin && h('div', { class: 'field-chips', 'aria-label': 'Полета' }, fields.map(([key, label]) => h('button', { type: 'button', title: label, onclick: () => insert(key) }, key))),
          unknown),
        h('div', { class: 'stack-tight' }, h('span', { class: 'small muted' }, 'Преглед с примерни данни'), frame)),
      alert,
      isAdmin && h('div', { class: 'row' },
        h('button', { class: 'btn btn--ghost', type: 'submit' }, 'Запазете черновата'),
        t.id && h('button', {
          class: 'btn', type: 'button',
          onclick: async () => {
            try {
              await save();
              const res = await api(`/admin/templates/${enc(t.id)}/publish`, { method: 'POST', body: {} });
              toast(`Публикувана версия ${res.template.publishedVersion}.`);
              await reloadList(res.template.id);
            } catch (err) { showFieldErrors(form, err.fields); showError(alert, err.message); }
          },
        }, icon('check', 18), 'Публикувайте'),
        t.id && h('button', {
          class: 'link-btn small', type: 'button',
          onclick: async () => {
            if (!(await confirmDialog({ title: 'Архивиране', text: 'Бланката няма да се предлага за нови документи. Създадените остават.', confirmLabel: 'Архивирайте', danger: true }))) return;
            try {
              await api(`/admin/templates/${enc(t.id)}`, { method: 'PATCH', body: { templateStatus: 'Архивирана' } });
              await reloadList();
            } catch (err) { toast(err.message, 'error'); }
          },
        }, 'Архивирайте')),
      t.publishedVersion > 0 && h('p', { class: 'small muted' }, `Публикувана версия ${t.publishedVersion}${t.updatedBy ? ` · последна промяна: ${t.updatedBy}, ${formatTime(t.updatedAt)}` : ''}. Промените влизат в нови документи след „Публикувайте“.`));
    const values = () => ({
      templateName: form.elements.templateName.value, templateCategory: form.elements.templateCategory.value,
      signMethod: form.elements.signMethod.value, content: content.value,
    });
    const save = async () => {
      const res = t.id
        ? await api(`/admin/templates/${enc(t.id)}`, { method: 'PATCH', body: values() })
        : await api('/admin/templates', { method: 'POST', body: values() });
      Object.assign(t, res.template);
      return res.template;
    };
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      try {
        const saved = await save();
        toast('Черновата е запазена.');
        await reloadList(saved.id);
      } catch (err) { showFieldErrors(form, err.fields); showError(alert, err.message); }
    });
    return h('section', { class: 'card stack' }, form);
  };

  const reloadList = async (selectId) => {
    ({ templates } = await api('/admin/templates'));
    current = templates.find((x) => x.id === selectId) || templates[0] || null;
    render();
  };
  render();
}

// --- Страница „Готови отговори“ ---

export async function viewReplies(page, { isAdmin }) {
  const { replies } = await api('/admin/replies');
  const edit = async (r) => {
    const done = await formDialog({
      title: r ? 'Готов отговор' : 'Нов готов отговор',
      submitLabel: 'Запазете',
      fields: [
        labeled('replyName', 'Кратко име', text('replyName', r?.replyName || '', { maxlength: 100 })),
        labeled('service', 'Само за услуга', text('service', r?.service || '', { maxlength: 150 }), 'празно за всички'),
        labeled('content', 'Текст', h('textarea', { id: 'f-content', name: 'content', maxlength: 2000, rows: 6 }, r?.content || '')),
        r && h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'isActive', value: '1', checked: r.isActive }), h('span', {}, 'Предлага се при писане')),
      ],
      onSubmit: (values) => {
        const body = { replyName: values.replyName, service: values.service, content: values.content, ...(r ? { isActive: values.isActive === '1' } : {}) };
        return r ? api(`/admin/replies/${enc(r.id)}`, { method: 'PATCH', body }) : api('/admin/replies', { method: 'POST', body });
      },
    });
    if (done) { toast('Запазено.'); await viewReplies(page, { isAdmin }); }
  };
  page(
    pageHead('Готови отговори', 'Чести съобщения до клиентите, които се вмъкват с един избор при писане.',
      isAdmin && h('button', { class: 'btn btn--small', type: 'button', onclick: () => edit() }, icon('plus', 16), 'Нов отговор')),
    replies.length
      ? h('section', { class: 'card card--list' }, h('div', { class: 'compact-list' }, replies.map((r) => h('div', { class: 'compact-row' },
        h('span', { class: 'compact-row__main' }, h('strong', {}, r.replyName), h('span', { class: 'small muted' }, `${r.service || 'Всички услуги'}${r.isActive ? '' : ' · изключен'} · ${r.content.slice(0, 90)}${r.content.length > 90 ? '…' : ''}`)),
        isAdmin && h('button', { class: 'link-btn small', type: 'button', onclick: () => edit(r) }, 'Промяна')))))
      : emptyState('send', 'Още няма готови отговори', isAdmin ? 'Добавете първия.' : 'Администратор ги добавя.'),
  );
}

// --- Страница „Услуги“: конструктор ---

export async function viewServices(page, { isAdmin }) {
  const data = await api('/admin/services');
  let current = null;
  const render = () => {
    const custom = new Map(data.services.map((s) => [s.serviceName, s]));
    const list = h('div', { class: 'compact-list' },
      data.services.map((s) => h('button', {
        class: 'compact-row', type: 'button', style: 'width:100%;background:none;border-left:0;border-right:0;border-top:0;text-align:left;font:inherit;cursor:pointer',
        'aria-current': current?.id === s.id ? 'true' : undefined,
        onclick: () => { current = s; render(); },
      }, h('span', { class: 'compact-row__main' }, h('strong', {}, s.serviceName), h('span', { class: 'small muted' }, `${s.serviceCategory} · ${s.fields.length} полета`)),
      h('span', { class: 'pill', 'data-offer': s.serviceStatus === 'Публикувана' ? 'Приета' : s.serviceStatus === 'Скрита' ? 'Отменена' : 'Изпратена' }, s.serviceStatus))));
    const builtIn = h('details', { class: 'card small' }, h('summary', {}, `Основен каталог (${data.builtIn.length})`),
      h('ul', { class: 'stack-tight', style: 'margin-top:8px' }, data.builtIn.map((b) => h('li', { class: 'row row--between' },
        h('span', {}, `${b.name} · `, h('span', { class: 'muted' }, b.category)),
        isAdmin && !custom.has(b.name) && h('button', {
          class: 'link-btn small', type: 'button',
          onclick: () => { current = { serviceName: b.name, serviceCategory: b.category, serviceStatus: 'Публикувана', personTypes: data.personTypes, fields: [], checklist: [] }; render(); },
        }, 'Допълнете'),
        custom.has(b.name) && h('span', { class: 'muted' }, custom.get(b.name).serviceStatus)))));
    page(
      pageHead('Услуги', 'Добавяйте услуги, кой може да ги заявява и какво попълва клиентът. Публикуваните се виждат веднага в портала.',
        isAdmin && h('button', {
          class: 'btn btn--small', type: 'button',
          onclick: () => { current = { serviceName: '', serviceCategory: data.categories[0], serviceStatus: 'Чернова', personTypes: data.personTypes, fields: [], checklist: [] }; render(); },
        }, icon('plus', 16), 'Нова услуга')),
      h('div', { class: 'split' },
        h('div', { class: 'stack' }, current ? editor(current) : emptyState('doc', 'Изберете услуга', isAdmin ? 'Или създайте нова. Услуга от основния каталог може да допълните с полета или да скриете.' : '')),
        h('aside', { class: 'stack' },
          data.services.length > 0 && h('section', { class: 'card card--list' }, h('div', { class: 'card__head' }, h('h2', {}, 'От конструктора')), list),
          builtIn)),
    );
  };

  const editor = (s) => {
    const alert = h('div', { 'aria-live': 'polite' });
    const fieldRows = h('div', { class: 'stack-tight' });
    const addField = (f = { label: '', type: 'text', required: false }) => {
      const options = h('textarea', { name: 'options', rows: 2, placeholder: 'Възможностите, по една на ред', hidden: f.type !== 'select' }, (f.options || []).join('\n'));
      const type = h('select', { name: 'type', 'aria-label': 'Вид поле', onchange: () => { options.hidden = type.value !== 'select'; } },
        Object.entries(data.fieldTypes).map(([value, label]) => h('option', { value, selected: value === f.type }, label)));
      const row = h('div', { class: 'card stack-tight', 'data-field': '', style: 'padding:10px' },
        h('div', { class: 'line-editor', style: 'grid-template-columns:minmax(0,1fr) 160px 40px' },
          h('div', { class: 'field' }, h('input', { name: 'label', value: f.label, maxlength: 100, placeholder: 'Например Регистрационен номер', 'aria-label': 'Име на полето' })),
          h('div', { class: 'field' }, type),
          h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Премахнете полето', onclick: () => row.remove() }, icon('close', 16))),
        options,
        h('div', { class: 'row' },
          h('label', { class: 'check small' }, h('input', { type: 'checkbox', name: 'required', checked: f.required }), h('span', {}, 'Задължително')),
          h('input', { name: 'hint', value: f.hint || '', maxlength: 150, placeholder: 'Подсказка (по желание)', 'aria-label': 'Подсказка', style: 'flex:1;min-width:160px' })));
      fieldRows.append(row);
    };
    s.fields.forEach(addField);
    const categoryList = h('datalist', { id: 'service-categories' }, data.categories.map((c) => h('option', { value: c })));
    const form = h('form', { class: 'stack', novalidate: true },
      h('div', { class: 'grid-2' },
        labeled('serviceName', 'Име на услугата', text('serviceName', s.serviceName, { maxlength: 100, readonly: !isAdmin })),
        labeled('serviceCategory', 'Категория', h('input', { id: 'f-serviceCategory', name: 'serviceCategory', value: s.serviceCategory, list: 'service-categories', maxlength: 100, readonly: !isAdmin }), 'изберете или напишете нова')),
      categoryList,
      labeled('description', 'Кратко описание за клиента', h('textarea', { id: 'f-description', name: 'description', rows: 2, maxlength: 2000 }, s.description || '')),
      h('fieldset', { class: 'stack-tight' }, h('legend', {}, 'Кой може да я заявява'),
        h('div', { class: 'row' }, data.personTypes.map((t) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'personTypes', value: t, checked: s.personTypes.includes(t) }), h('span', {}, t))))),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'requiresIdentity', checked: s.requiresIdentity }), h('span', {}, 'Изисква ЕГН/ЛНЧ (взема се от профила, с маскиране)')),
      h('div', { class: 'grid-2' },
        labeled('fee', 'Ориентировъчна цена', text('fee', s.feeCents ? amountText(s.feeCents) : '', { inputmode: 'decimal', placeholder: '0,00' }), 'евро, „от“'),
        labeled('legalDays', 'Срок на институцията', h('input', { id: 'f-legalDays', name: 'legalDays', type: 'number', min: 0, max: 365, value: s.legalDays ?? '' }), 'дни')),
      labeled('checklist', 'Какво да подготви клиентът', h('textarea', { id: 'f-checklist', name: 'checklist', rows: 3, maxlength: 4000, placeholder: 'По един документ на ред' }, (s.checklist || []).join('\n'))),
      h('fieldset', { class: 'stack-tight' }, h('legend', {}, 'Полета във формуляра'),
        h('p', { class: 'small muted' }, 'ЕГН и данни за плащане не се събират тук.'),
        fieldRows,
        isAdmin && h('button', { class: 'link-btn small', type: 'button', onclick: () => addField() }, '+ Добавете поле')),
      labeled('serviceStatus', 'Статус', select('serviceStatus', data.statuses, s.serviceStatus, { disabled: !isAdmin }), '„Скрита“ скрива и услуга от основния каталог'),
      alert,
      isAdmin && h('div', { class: 'row' }, h('button', { class: 'btn', type: 'submit' }, 'Запазете')),
      s.id && h('p', { class: 'small muted' }, `Версия ${s.serviceVersion}${s.updatedBy ? ` · ${s.updatedBy}, ${formatTime(s.updatedAt)}` : ''}`));
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const el = form.elements;
      const body = {
        serviceName: el.serviceName.value, serviceCategory: el.serviceCategory.value, description: el.description.value,
        personTypes: [...form.querySelectorAll('input[name=personTypes]:checked')].map((i) => i.value),
        requiresIdentity: el.requiresIdentity.checked, fee: el.fee.value, legalDays: el.legalDays.value, checklist: el.checklist.value,
        serviceStatus: el.serviceStatus.value,
        fields: [...form.querySelectorAll('[data-field]')].map((row) => ({
          label: row.querySelector('[name=label]').value, type: row.querySelector('[name=type]').value,
          required: row.querySelector('[name=required]').checked, hint: row.querySelector('[name=hint]').value,
          options: row.querySelector('[name=options]').value,
        })),
      };
      try {
        const res = s.id ? await api(`/admin/services/${enc(s.id)}`, { method: 'PATCH', body }) : await api('/admin/services', { method: 'POST', body });
        toast('Услугата е запазена.');
        const fresh = await api('/admin/services');
        Object.assign(data, fresh);
        current = data.services.find((x) => x.id === res.service.id) || null;
        render();
      } catch (err) { showFieldErrors(form, err.fields); showError(alert, err.message); }
    });
    return h('section', { class: 'card stack' }, form);
  };
  render();
}
