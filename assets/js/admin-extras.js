// Служителят по заявката: оферта, плащане, документи от бланки, пратки, подаване в институция.
// Отделно: страниците „Бланки“ и „Готови отговори“ и допълненията към таблото.
import {
  api, confirmDialog, emptyState, formatDate, formatTime, formDialog, h, icon, pageHead, showError, showFieldErrors, timeAgo, toast,
} from './core.js?v=bb6536b89c';
import { formEditor, legacyToForm } from './admin-catalog.js?v=bb6536b89c';
import { iisdaPanel, requesterAlert } from './admin-iisda.js?v=bb6536b89c';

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

// Първата оферта се попълва от каталога: цената на БУЛАДМИН и държавната такса, според избрания вариант.
function catalogLines(service) {
  const info = service?.info;
  if (!info) return { lines: [], note: '' };
  const label = /^Вариант: (.+)$/m.exec(service.details || '')?.[1];
  const variant = (info.variants || []).find((v) => v.label === label);
  const fee = variant?.feeCents ?? info.feeCents;
  // Избрана администрация от списъка: таксата ѝ е записана в заявката.
  const office = /^Администрация: (.+?) — (?:държавна такса ([\d ]+),(\d{2}) €|(без държавна такса))/m.exec(service.details || '');
  const officeFee = office ? (office[4] ? 0 : office[2] ? Number(office[2].replace(/\s/g, '')) * 100 + Number(office[3]) : null) : undefined;
  const stateFee = officeFee !== undefined ? officeFee : variant?.stateFeeCents ?? info.stateFeeCents;
  const lines = [['Възнаграждение на БУЛАДМИН', fee === null || fee === undefined ? '' : amountText(fee), false]];
  if (stateFee !== 0) lines.push(['Държавна такса', stateFee === null || stateFee === undefined ? '' : amountText(stateFee), true]);
  const note = [variant && `Вариант „${variant.label}“.`, office && `Администрация: ${office[1]}.`, info.stateFeeNote && `Държавна такса: ${info.stateFeeNote}.`, stateFee === 0 && 'Държавна такса не се дължи.'].filter(Boolean).join(' ');
  // Пакет: по ред за всяко нещо, което клиентът е отбелязал като нужно.
  const need = [...String(service.details || '').matchAll(/^— Нужно: (.+)$/gm)].map((m) => m[1].trim());
  const items = (info.packageItems || []).filter((x) => need.includes(x.label));
  if (items.length) {
    const out = fee === null || fee === undefined ? [] : [['Възнаграждение на БУЛАДМИН (пакет)', amountText(fee), false]];
    for (const x of items) {
      out.push([x.label, x.feeCents === null || x.feeCents === undefined ? '' : amountText(x.feeCents), false]);
      if (x.stateFeeCents !== 0) out.push([`Държавна такса: ${x.label}`, x.stateFeeCents === null || x.stateFeeCents === undefined ? '' : amountText(x.stateFeeCents), true]);
    }
    if (stateFee) out.push(['Държавна такса', amountText(stateFee), true]);
    const have = [...String(service.details || '').matchAll(/^— Има го: (.+)$/gm)].map((m) => m[1].trim());
    return { lines: out, note: [note, have.length && `Клиентът вече има: ${have.join(', ')}.`].filter(Boolean).join(' ') };
  }
  return { lines, note };
}

// Обичайното при издирване на наследство; цените се попълват от служителя.
const INHERITANCE_PACKAGE = [
  { label: 'Удостоверение за наследници', note: 'от общината по последен адрес на починалия' },
  { label: 'Препис-извлечение от акт за смърт', note: 'дубликат от общината' },
  { label: 'Справка за имоти в Имотния регистър', note: 'по ЕГН на починалия, във всички служби по вписванията' },
  { label: 'Скица или схема от кадастъра', note: 'за всеки намерен имот' },
  { label: 'Удостоверение за данъчна оценка', note: 'от общината, където е имотът' },
  { label: 'Справка за моторни превозни средства', note: 'МВР' },
  { label: 'Справка за банкови сметки', note: 'Регистър на банковите сметки и сейфове към БНБ' },
  { label: 'Справка за участие във фирми', note: 'Търговски регистър' },
  { label: 'Справка за задължения към НАП и общината', note: '' },
];

async function offerDialog(id, extras, previous, service) {
  const rows = h('div', { class: 'stack-tight' });
  const addLine = (label = '', amount = '', passThrough = false) => {
    const row = h('div', { class: 'line-editor line-editor--fee', 'data-line': '' },
      h('div', { class: 'field' }, h('input', { type: 'text', name: 'label', value: label, maxlength: 150, placeholder: 'Например Възнаграждение', 'aria-label': 'За какво' })),
      h('div', { class: 'field' }, h('input', { type: 'text', name: 'amount', value: amount, inputmode: 'decimal', placeholder: '0,00', 'aria-label': 'Сума в евро' })),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Премахнете реда', onclick: () => row.remove() }, icon('close', 16)),
      h('label', { class: 'check small line-editor__fee', title: 'Сума, която превеждаме на институцията. Не се намалява с код за отстъпка.' },
        h('input', { type: 'checkbox', name: 'passThrough', checked: passThrough }), h('span', {}, 'Такса към институция')));
    rows.append(row);
  };
  const lines = previous?.lines.filter((l) => l.kind !== 'delivery' && l.kind !== 'discount') || [];
  const fromCatalog = catalogLines(service);
  if (lines.length) lines.forEach((l) => addLine(l.label, amountText(l.amountCents), l.kind === 'fee'));
  else if (fromCatalog.lines.length) fromCatalog.lines.forEach(([label, amount, fee]) => addLine(label, amount, fee));
  else { addLine('Възнаграждение'); addLine('Такса на институцията', '', true); }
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
      !lines.length && fromCatalog.lines.length > 0 && h('p', { class: 'alert alert--warn small' }, `Попълнихме цените от каталога. ${fromCatalog.note} Проверете ги преди изпращане.`),
      service?.discountCode && h('p', { class: 'alert alert--info small' }, `Клиентът е въвел код за отстъпка ${service.discountCode}. Отстъпката се добавя автоматично като отделен ред и намалява само редовете без отметка „Такса към институция“.`),
      h('fieldset', { class: 'stack-tight' }, h('legend', {}, 'Цена'), rows,
        h('button', { class: 'link-btn small', type: 'button', onclick: () => addLine() }, '+ Добавете ред')),
      h('fieldset', { class: 'stack-tight' }, h('legend', {}, 'Начини на получаване и доплащане'), delivery),
      labeled('validDays', 'Валидна', h('input', { id: 'f-validDays', name: 'validDays', type: 'number', min: 1, max: 90, value: 14 }), 'дни'),
      labeled('note', 'Бележка към клиента', h('textarea', { id: 'f-note', name: 'note', maxlength: 2000, rows: 2 }), 'по желание'),
    ],
    onSubmit: (values, form) => api(`/admin/requests/${enc(id)}/offers`, {
      method: 'POST',
      body: {
        lines: [...form.querySelectorAll('[data-line]')].map((row) => ({ label: row.querySelector('[name=label]').value, amount: row.querySelector('[name=amount]').value, passThrough: row.querySelector('[name=passThrough]').checked })),
        delivery: [...form.querySelectorAll('[data-delivery]')].filter((row) => row.querySelector('[name=on]').checked)
          .map((row) => ({ method: row.dataset.delivery, amount: row.querySelector('[name=amount]').value || '0' })),
        validDays: Number(values.validDays),
        note: values.note,
      },
    }),
  });
}

function offersPanel(id, extras, reload, service) {
  const current = extras.offers[0];
  const add = h('button', {
    class: 'btn btn--small', type: 'button',
    onclick: async () => { if (await offerDialog(id, extras, current, service)) { toast('Офертата е изпратена.'); await reload(); } },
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

export function requestPanels(id, extras, reload, service) {
  return {
    main: [offersPanel(id, extras, reload, service), generatedPanel(id, extras, reload)],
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

const BUILDER_TABS = [['about', 'Описание'], ['price', 'Цена и срок'], ['iisda', 'Адм. регистър'], ['form', 'Формуляр'], ['seo', 'Адрес и SEO'], ['publish', 'Публикуване']];
const TRANSLIT = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p',
  р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sht', ъ: 'a', ь: 'y', ю: 'yu', я: 'ya', ѝ: 'i',
};
// Както slugify на сървъра: официалната транслитерация.
const slugify = (text) => String(text || '').toLowerCase().replace(/[а-яѝ]/g, (c) => TRANSLIT[c] ?? '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/, '');
const AVAIL_PILL = { 'Временно спряна': ['Временно спряна', 'Изпратена'], 'Не се предлага': ['Не се предлага', 'Отменена'] };
const STATUS_PILL = { Публикувана: 'Приета', Скрита: 'Отменена', Чернова: 'Изпратена' };
const MAX_VARIANTS = 30;
const MAX_PACKAGE = 20;
let importRunning = false;
const daysText = (d) => (d === 0 ? 'в деня на подаване' : `до ${d} ${d === 1 ? 'ден' : 'дни'}`);
const centsText = (c) => (c === null || c === undefined || c === '' ? '' : amountText(c));
// Същото като parseAmount на сървъра: само за прегледа на живо.
function toCents(value) {
  const t = String(value || '').trim().replace(/\s/g, '').replace(',', '.');
  if (!t) return null;
  return /^\d{1,7}(\.\d{1,2})?$/.test(t) ? Math.round(Number(t) * 100) : NaN;
}

export async function viewServices(page, { isAdmin }) {
  const data = await api('/admin/services');
  let cats = await api('/admin/categories').then((r) => r.categories).catch(() => []);
  const catSlug = (name) => { const c = cats.find((x) => x.originalName === name || x.categoryName === name); return c?.slug || c?.defaultSlug || slugify(name); };
  const catNames = () => [...new Set([...data.categories, ...cats.filter((c) => !c.builtIn).map((c) => c.categoryName)])];
  let current = null;
  let tab = 'about';
  let query = '';

  // Всички услуги в един списък: основните (с или без промени) и тези от конструктора.
  const entries = () => {
    const custom = new Map(data.services.map((s) => [s.serviceName, s]));
    const out = data.builtIn.map((b) => ({ name: b.name, category: b.category, builtIn: b, row: custom.get(b.name) || null }));
    for (const s of data.services) if (!data.builtIn.some((b) => b.name === s.serviceName)) out.push({ name: s.serviceName, category: s.serviceCategory, builtIn: null, row: s });
    return out;
  };
  const statusOf = (e) => (e.row ? e.row.serviceStatus : 'Основна');
  const blank = (category) => ({
    serviceName: '', serviceCategory: category || data.categories[0], serviceStatus: 'Чернова', personTypes: data.personTypes,
    fields: [], checklist: [], variants: [], packageItems: [], featured: false,
  });
  // Основна услуга без запис: попълваме от catalog.js, за да не се загубят таксата и описанието.
  const fromBuiltIn = (b) => ({ ...blank(b.category), ...(b.info || {}), serviceName: b.name, serviceCategory: b.category, serviceStatus: 'Публикувана', fields: b.info?.fields || [], form: null });
  const open = (e) => { current = e.row || fromBuiltIn(e.builtIn); tab = 'about'; render(); };

  // Внасяне на основните услуги като обикновени записи: тече само, когато администратор отвори страницата.
  // Едно внасяне на страница: повторно отваряне на „Услуги“ по време на внасяне не пуска второ (оттам бяха двойните услуги).
  let importing = null;
  const runImport = async () => {
    if (importRunning || !isAdmin || !(data.builtIn.length || data.duplicates)) return;
    importRunning = true;
    const cleaning = !data.builtIn.length;
    importing = { done: 0, total: data.builtIn.length, cleaning };
    render();
    try {
      for (let i = 0; i < 40; i++) {
        const r = await api('/admin/services/import-built-in', { method: 'POST' });
        importing.done += r.imported;
        if (r.removed) importing.cleaning = true;
        if (current === null) render();
        if (!r.remaining) break;
        if (r.busy) await new Promise((res) => setTimeout(res, 3000));
      }
      Object.assign(data, await api('/admin/services'));
      toast(importing.cleaning && !importing.done ? 'Повторените услуги са премахнати.' : 'Основните услуги са внесени в каталога и вече се редактират като всички останали.');
    } catch (err) { toast(err.message, 'error'); }
    importing = null;
    importRunning = false;
    if (current === null) render();
  };
  let filter = 'all';
  const FILTERS = [
    ['all', 'Всички', () => true],
    ['published', 'Видими', (e) => ['Основна', 'Публикувана'].includes(statusOf(e)) && !e.row?.availability],
    ['drafts', 'Чернови', (e) => statusOf(e) === 'Чернова'],
    ['paused', 'Спрени', (e) => !!e.row?.availability],
    ['hidden', 'Скрити', (e) => statusOf(e) === 'Скрита'],
    ['iisda', 'Адм. регистър', (e) => !!e.row?.iisdaLink],
    ['changes', 'С промяна в регистъра', (e) => !!e.row?.iisdaLink?.change],
  ];
  const priceOf = (e) => {
    const i = e.row || e.builtIn?.info || {};
    const parts = [];
    if (i.feeCents !== null && i.feeCents !== undefined) parts.push(`от ${eur(i.feeCents)}`);
    if (i.stateFeeCents !== null && i.stateFeeCents !== undefined) parts.push(i.stateFeeCents === 0 ? 'без такса' : `такса ${eur(i.stateFeeCents)}`);
    return parts.join(' · ') || 'по оферта';
  };

  const render = () => {
    if (current) {
      page(
        pageHead('Услуги', null, h('button', { class: 'btn btn--ghost btn--small', type: 'button', onclick: () => { current = null; render(); } }, icon('back', 16), 'Всички услуги')),
        editor(current));
      return;
    }
    const all = entries();
    const q = query.trim().toLocaleLowerCase('bg');
    const test = FILTERS.find(([key]) => key === filter)[2];
    const shown = all.filter((e) => test(e) && (!q || `${e.name} ${e.category} ${e.row?.keywords || ''}`.toLocaleLowerCase('bg').includes(q)));
    const groups = new Map();
    for (const e of shown) groups.set(e.category, [...(groups.get(e.category) || []), e]);
    const search = h('input', {
      type: 'search', value: query, placeholder: 'Търсете услуга', 'aria-label': 'Търсете услуга',
      oninput: (ev) => { query = ev.target.value; const pos = ev.target.selectionStart; render(); const again = document.querySelector('.services-admin input[type=search]'); again?.focus(); again?.setSelectionRange(pos, pos); },
    });
    const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Филтър' }, FILTERS.map(([key, label, fn]) => {
      const n = all.filter(fn).length;
      if (key !== 'all' && !n) return null;
      return h('button', { class: 'chip', type: 'button', 'aria-pressed': String(filter === key), onclick: () => { filter = key; render(); } }, `${label} `, h('span', { class: 'muted' }, String(n)));
    }));
    const pill = (e) => {
      const st = statusOf(e);
      if (e.row?.iisdaLink?.change) return h('span', { class: 'pill', 'data-offer': 'Изпратена' }, 'Промяна в регистъра');
      if (AVAIL_PILL[e.row?.availability]) return h('span', { class: 'pill', 'data-offer': AVAIL_PILL[e.row.availability][1] }, AVAIL_PILL[e.row.availability][0]);
      return st === 'Основна' ? h('span', { class: 'pill' }, 'Видима') : h('span', { class: 'pill', 'data-offer': STATUS_PILL[st] }, st);
    };
    const list = h('section', { class: 'card card--list services-admin' },
      h('div', { class: 'card__head services-admin__head' },
        h('div', {}, h('h2', {}, 'Каталог'), h('p', { class: 'small muted' }, `${all.length} услуги в ${new Set(all.map((e) => e.category)).size} категории`)),
        search),
      h('div', { class: 'services-admin__filters' }, chips),
      shown.length ? [...groups].map(([category, items]) => h('div', { class: 'builder-list__group' },
        h('div', { class: 'builder-list__cat' }, category, h('span', { class: 'muted' }, ` · ${items.length}`)),
        items.map((e) => h('button', { class: 'builder-list__row services-admin__row', type: 'button', onclick: () => open(e) },
          h('span', { class: 'builder-list__name' }, e.name,
            h('span', { class: 'small muted' }, e.builtIn ? 'идва от кода на портала, внася се' : e.row.form ? `формуляр: ${e.row.form.sections.length} ${e.row.form.sections.length === 1 ? 'секция' : 'секции'}` : e.row.fields.length ? `${e.row.fields.length} полета` : 'свободно описание')),
          h('span', { class: 'small muted services-admin__price' }, priceOf(e)),
          h('span', { class: 'small services-admin__iisda' }, e.row?.iisdaLink ? `ИИСДА № ${e.row.iisdaLink.number}` : ''),
          pill(e)))))
        : h('p', { class: 'small muted', style: 'padding:16px' }, q ? 'Няма услуга с това име.' : 'Няма услуги с този филтър.'));
    page(
      pageHead('Услуги', 'Каталогът, който виждат клиентите: описание, цени и държавни такси, варианти, формуляр, връзка с Административния регистър. Промените се виждат в портала до минута.',
        isAdmin && h('button', { class: 'btn btn--small', type: 'button', onclick: () => { current = blank(); tab = 'about'; render(); } }, icon('plus', 16), 'Нова услуга')),
      importing && h('div', { class: 'alert alert--info', role: 'status' }, importing.total ? `Внасяме основните услуги в каталога: ${importing.done} от ${importing.total}…` : 'Премахваме повторените услуги…'),
      !importing && data.builtIn.length > 0 && !isAdmin && h('div', { class: 'alert alert--info', role: 'status' }, `${data.builtIn.length} основни услуги още идват от кода на портала. Ще се внесат в каталога, когато администратор отвори тази страница.`),
      isAdmin && requesterAlert(data.iisda?.requesterMissing),
      list);
  };

  const editor = (s) => {
    const base = s.serviceName ? data.builtIn.find((b) => b.name === s.serviceName) : null;
    const isBuiltIn = !!base;
    const alert = h('div', { 'aria-live': 'polite' });
    const panels = {};
    const tabButtons = {};
    const showTab = (name) => {
      tab = name;
      for (const [key, panel] of Object.entries(panels)) panel.hidden = key !== name;
      for (const [key, btn] of Object.entries(tabButtons)) btn.setAttribute('aria-selected', String(key === name));
    };

    // --- Описание ---
    const categoryList = h('datalist', { id: 'service-categories' }, catNames().map((c) => h('option', { value: c })));
    panels.about = h('div', { class: 'stack', role: 'tabpanel' },
      h('div', { class: 'grid-2' },
        labeled('serviceName', 'Име на услугата', text('serviceName', s.serviceName, { maxlength: 100, readonly: isBuiltIn }), isBuiltIn ? 'основна услуга, името не се променя' : ''),
        labeled('serviceCategory', 'Категория', h('input', { id: 'f-serviceCategory', name: 'serviceCategory', value: s.serviceCategory, list: 'service-categories', maxlength: 100, readonly: isBuiltIn }), 'изберете или напишете нова')),
      categoryList,
      labeled('description', 'Кратко описание', h('textarea', { id: 'f-description', name: 'description', rows: 2, maxlength: 2000, placeholder: 'Какво правим за клиента, с едно-две изречения' }, s.description || '')),
      labeled('outcome', 'Какво получава клиентът', h('textarea', { id: 'f-outcome', name: 'outcome', rows: 2, maxlength: 600, placeholder: 'Например: Скица на имота в PDF с електронен подпис' }, s.outcome || '')),
      labeled('keywords', 'Ключови думи за търсенето', text('keywords', s.keywords || '', { maxlength: 300, placeholder: 'скица, кадастър, имот' }), 'разделени със запетая'),
      h('fieldset', { class: 'stack-tight' }, h('legend', {}, 'Кой може да я заявява'),
        h('div', { class: 'row' }, data.personTypes.map((t) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'personTypes', value: t, checked: (s.personTypes || []).includes(t) }), h('span', {}, t))))),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'requiresIdentity', checked: !!s.requiresIdentity }), h('span', {}, 'Изисква ЕГН/ЛНЧ (взема се от профила, с маскиране)')),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'featured', checked: !!s.featured }), h('span', {}, 'Често заявявана (показва се най-отгоре в каталога)')));

    // --- Цена и срок ---
    const preview = h('div', { class: 'builder-preview', 'aria-live': 'polite' });
    const variantRows = h('div', { class: 'stack-tight' });
    const addVariantBtn = h('button', { class: 'link-btn small', type: 'button', onclick: () => { addVariant(); updatePreview(); } }, '+ Добавете вариант');
    const addVariant = (v = {}) => {
      // batch/tier: вариант от Административния регистър (коя администрация и скорост), за да се обновява.
      const row = h('div', { class: 'variant-row', 'data-variant': '', 'data-batch': v.batch || undefined, 'data-tier': v.tier || undefined },
        h('div', { class: 'field' }, h('input', { 'data-k': 'label', value: v.label || '', maxlength: 80, placeholder: 'Например Експресна', 'aria-label': 'Име на варианта' })),
        h('div', { class: 'field' }, h('input', { 'data-k': 'fee', value: centsText(v.feeCents), inputmode: 'decimal', placeholder: 'БУЛАДМИН, €', 'aria-label': 'Цена на БУЛАДМИН за варианта' })),
        h('div', { class: 'field' }, h('input', { 'data-k': 'stateFee', value: centsText(v.stateFeeCents), inputmode: 'decimal', placeholder: 'Държ. такса, €', 'aria-label': 'Държавна такса за варианта' })),
        h('div', { class: 'field' }, h('input', { 'data-k': 'days', value: v.days ?? '', type: 'number', min: 0, max: 365, placeholder: 'Дни', 'aria-label': 'Срок в дни' })),
        isAdmin && h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Премахнете варианта', onclick: () => { row.remove(); syncVariants(); updatePreview(); } }, icon('close', 16)));
      variantRows.append(row);
      syncVariants();
    };
    const syncVariants = () => { addVariantBtn.hidden = variantRows.children.length >= MAX_VARIANTS; };
    // Пакет: клиентът отбелязва „Нужно е“ или „Имам го“ за всяко; цената е сборът на нужните.
    const packageRows = h('div', { class: 'stack-tight' });
    const addPackageBtn = h('button', { class: 'link-btn small', type: 'button', onclick: () => { addPackage(); updatePreview(); } }, '+ Добавете към пакета');
    const addPackage = (v = {}) => {
      const row = h('div', { class: 'package-row', 'data-package': '' },
        h('div', { class: 'field' }, h('input', { 'data-k': 'label', value: v.label || '', maxlength: 120, placeholder: 'Например Удостоверение за наследници', 'aria-label': 'Какво включва' })),
        h('div', { class: 'field' }, h('input', { 'data-k': 'fee', value: centsText(v.feeCents), inputmode: 'decimal', placeholder: 'БУЛАДМИН, €', 'aria-label': 'Цена на БУЛАДМИН' })),
        h('div', { class: 'field' }, h('input', { 'data-k': 'stateFee', value: centsText(v.stateFeeCents), inputmode: 'decimal', placeholder: 'Държ. такса, €', 'aria-label': 'Държавна такса' })),
        h('div', { class: 'field' }, h('input', { 'data-k': 'days', value: v.days ?? '', type: 'number', min: 0, max: 365, placeholder: 'Дни', 'aria-label': 'Срок в дни' })),
        isAdmin && h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Премахнете от пакета', onclick: () => { row.remove(); syncPackage(); updatePreview(); } }, icon('close', 16)),
        h('div', { class: 'field package-row__note' }, h('input', { 'data-k': 'note', value: v.note || '', maxlength: 200, placeholder: 'Пояснение за клиента (по желание)', 'aria-label': 'Пояснение' })));
      packageRows.append(row);
      syncPackage();
    };
    const syncPackage = () => { addPackageBtn.hidden = packageRows.children.length >= MAX_PACKAGE; };
    const fillInheritance = () => {
      const have = new Set([...packageRows.querySelectorAll('[data-k=label]')].map((i) => i.value.trim().toLowerCase()));
      for (const x of INHERITANCE_PACKAGE) if (!have.has(x.label.toLowerCase()) && packageRows.children.length < MAX_PACKAGE) addPackage(x);
      updatePreview();
    };
    panels.price = h('div', { class: 'stack', role: 'tabpanel' },
      h('div', { class: 'grid-2' },
        labeled('fee', 'Цена на БУЛАДМИН', text('fee', centsText(s.feeCents), { inputmode: 'decimal', placeholder: 'празно = по оферта' }), 'евро, „от“'),
        labeled('legalDays', 'Срок в институцията', h('input', { id: 'f-legalDays', name: 'legalDays', type: 'number', min: 0, max: 365, value: s.legalDays ?? '' }), 'дни')),
      h('fieldset', { class: 'stack-tight' }, h('legend', {}, 'Държавна такса'),
        h('p', { class: 'small muted' }, 'Сумата, която клиентът плаща на институцията. Напишете 0, ако не се дължи такса, и оставете празно, ако зависи от случая.'),
        h('div', { class: 'grid-2' },
          labeled('stateFee', 'Сума', text('stateFee', centsText(s.stateFeeCents), { inputmode: 'decimal', placeholder: 'например 28,12' }), 'евро'),
          labeled('stateFeeSource', 'Връзка към тарифата', text('stateFeeSource', s.stateFeeSource || '', { inputmode: 'url', placeholder: 'https://', maxlength: 400 }), 'по желание')),
        labeled('stateFeeNote', 'Пояснение', text('stateFeeNote', s.stateFeeNote || '', { maxlength: 250, placeholder: 'Например: при електронно подаване, чл. 16а от Тарифата' }))),
      h('fieldset', { class: 'stack-tight' }, h('legend', {}, 'Варианти'),
        h('p', { class: 'small muted' }, `Например обикновена и експресна поръчка или различните администрации (общини) от Административния регистър. Клиентът избира един във формуляра. Празна сума = същата като основната. До ${MAX_VARIANTS} варианта.`),
        h('div', { class: 'variant-row variant-row--head small muted', 'aria-hidden': 'true' }, h('span', {}, 'Вариант'), h('span', {}, 'БУЛАДМИН'), h('span', {}, 'Държ. такса'), h('span', {}, 'Дни'), h('span', {})),
        variantRows,
        isAdmin && addVariantBtn),
      h('fieldset', { class: 'stack-tight' }, h('legend', {}, 'Пакет от услуги'),
        h('p', { class: 'small muted' }, `Например издирване на наследство. Клиентът отбелязва за всяко „Нужно е“ или „Имам го“ и плаща само нужните. Цената на БУЛАДМИН отгоре (ако има) е за целия пакет. До ${MAX_PACKAGE}.`),
        h('div', { class: 'package-row package-row--head small muted', 'aria-hidden': 'true' }, h('span', {}, 'Включва'), h('span', {}, 'БУЛАДМИН'), h('span', {}, 'Държ. такса'), h('span', {}, 'Дни'), h('span', {})),
        packageRows,
        isAdmin && h('div', { class: 'row' }, addPackageBtn,
          h('button', { class: 'link-btn small', type: 'button', onclick: fillInheritance }, 'Попълнете „Издирване на наследство“'))),
      h('div', { class: 'stack-tight' }, h('h3', { class: 'small-title' }, 'Както го вижда клиентът'), preview));
    (s.variants || []).forEach(addVariant);
    (s.packageItems || []).forEach(addPackage);
    syncPackage();

    // --- Формуляр ---
    // Основна услуга с готов формуляр: показваме го за редакция. Записва се само ако бъде променен,
    // иначе остава формулярът от кода (с бъдещите му подобрения).
    let formDirty = false;
    const initialForm = s.form || base?.form || ((s.fields || []).length ? legacyToForm(s.fields, s.serviceName) : null);
    const editorForm = formEditor({
      initial: initialForm, kinds: data.formKinds, prefill: data.prefill, presets: data.presets,
      canDisable: !base?.form, readOnly: !isAdmin, onChange: () => { formDirty = true; },
    });
    panels.form = h('div', { class: 'stack', role: 'tabpanel' },
      labeled('checklist', 'Какво да подготви клиентът', h('textarea', { id: 'f-checklist', name: 'checklist', rows: 4, maxlength: 4000, placeholder: 'По един документ на ред' }, (s.checklist || []).join('\n')), 'до 20 реда'),
      h('fieldset', { class: 'stack-tight' }, h('legend', {}, 'Формуляр за заявяване'),
        h('p', { class: 'small muted' }, base?.form && !s.form
          ? 'Това е формулярът, с който услугата се заявява сега. Може да добавите, махнете или промените секции и полета.'
          : 'Секциите се показват една под друга. Секция, която се повтаря, е за съдружници, управители, имоти и подобни: клиентът добавя толкова реда, колкото са нужни. ЕГН и ЕИК се проверяват по контролната цифра. Данни за карти и пароли не се събират.'),
        editorForm.element,
        s.form && base?.form && isAdmin && h('button', {
          class: 'link-btn small', type: 'button',
          onclick: async () => {
            if (!(await confirmDialog({ title: 'Основният формуляр', text: 'Промените по формуляра се махат и услугата се заявява отново с формуляра от портала. Запазете, за да влезе в сила.', confirmLabel: 'Върнете' }))) return;
            current = { ...current, form: null, __resetForm: true };
            tab = 'form';
            render();
          },
        }, 'Върнете основния формуляр')));

    // --- Адрес и SEO ---
    const defaultSlug = base?.slug || slugify(s.serviceName);
    const counter = (input, limit) => {
      const out = h('span', { class: 'small muted seo-count' });
      const upd = () => { const n = input.value.length; out.textContent = `${n} / ${limit}`; out.classList.toggle('seo-count--over', n > limit); };
      input.addEventListener('input', upd);
      upd();
      return out;
    };
    const slugInput = text('slug', s.slug || '', { maxlength: 80, placeholder: defaultSlug, autocomplete: 'off' });
    const seoTitle = text('seoTitle', s.seoTitle || '', { maxlength: 120, placeholder: `${s.serviceName || 'Услуга'} онлайн | БУЛАДМИН` });
    const seoDesc = h('textarea', { id: 'f-seoDescription', name: 'seoDescription', rows: 3, maxlength: 320, placeholder: s.description || '' }, s.seoDescription || '');
    const snippet = h('div', { class: 'seo-snippet', 'aria-live': 'polite' });
    const urlOf = () => `https://portal.buladmin.eu/uslugi/${catSlug(form.elements.serviceCategory?.value || s.serviceCategory)}/${slugInput.value.trim() || slugify(form.elements.serviceName?.value) || defaultSlug}`;
    const updateSnippet = () => {
      const el = form.elements;
      snippet.replaceChildren(
        h('span', { class: 'seo-snippet__url' }, urlOf()),
        h('span', { class: 'seo-snippet__title' }, seoTitle.value.trim() || `${el.serviceName.value || 'Услуга'} онлайн | БУЛАДМИН`),
        h('span', { class: 'seo-snippet__desc' }, (seoDesc.value.trim() || el.description.value.trim() || 'Описанието на услугата.').slice(0, 160)));
    };
    panels.seo = h('div', { class: 'stack', role: 'tabpanel' },
      h('p', { class: 'small muted' }, 'Страницата на услугата има собствен адрес, който търсачките индексират. Празно поле = попълва се автоматично от името и описанието.'),
      labeled('slug', 'Адрес на страницата', slugInput, 'малки латински букви, цифри и тирета'),
      h('div', { class: 'field' }, h('label', { for: 'f-seoTitle' }, 'Заглавие в търсачката', h('span', { class: 'field__hint' }, ' (до 60 знака)')), seoTitle, counter(seoTitle, 60)),
      h('div', { class: 'field' }, h('label', { for: 'f-seoDescription' }, 'Описание в търсачката', h('span', { class: 'field__hint' }, ' (до 160 знака)')), seoDesc, counter(seoDesc, 160)),
      h('div', { class: 'stack-tight' }, h('h3', { class: 'small-title' }, 'Как ще изглежда в Google'), snippet),
      h('p', { class: 'small muted' }, 'При смяна на адреса старият спира да работи. Сменяйте го само ако е нужно.'));

    // --- Публикуване ---
    const clientHref = () => urlOf().replace('https://portal.buladmin.eu', '');
    const availNote = text('availabilityNote', s.availabilityNote || '', { maxlength: 250, placeholder: 'Например: до 15 януари, докато институцията обновява системата си' });
    panels.publish = h('div', { class: 'stack', role: 'tabpanel' },
      labeled('serviceStatus', 'Статус', select('serviceStatus', data.statuses, s.serviceStatus)),
      h('ul', { class: 'small muted stack-tight', style: 'margin:0;padding-left:18px' },
        h('li', {}, '„Публикувана“: видима в каталога за всички, и без вход.'),
        h('li', {}, '„Чернова“: виждат я само служителите тук.'),
        h('li', {}, isBuiltIn ? '„Скрита“: махаме основната услуга от каталога.' : '„Скрита“: махаме я от каталога, заявките остават.')),
      h('fieldset', { class: 'stack-tight' }, h('legend', {}, 'Предлага ли се'),
        labeled('availability', 'Наличност', select('availability', data.availability.map((v) => [v, v || 'Предлага се']), s.availability || ''), ''),
        h('ul', { class: 'small muted stack-tight', style: 'margin:0;padding-left:18px' },
          h('li', {}, '„Временно спряна“: остава в каталога с отбелязване, но не може да се заяви.'),
          h('li', {}, '„Не се предлага“: махаме я от каталога, а пряката връзка казва, че вече не се предлага.')),
        labeled('availabilityNote', 'Пояснение за клиента', availNote, 'по желание')),
      s.id && h('p', { class: 'small muted' }, `Версия ${s.serviceVersion}${s.updatedBy ? ` · ${s.updatedBy}, ${formatTime(s.updatedAt)}` : ''}`),
      s.id && isAdmin && h('div', { class: 'card card--danger stack-tight' },
        h('h3', { class: 'small-title' }, isBuiltIn ? 'Върнете основния вид' : 'Изтрийте услугата'),
        h('p', { class: 'small muted' }, isBuiltIn
          ? 'Махаме всички промени от конструктора. Услугата остава в каталога с описанието, цената и формуляра от портала.'
          : 'Услугата изчезва от каталога и от този списък. Подадените заявки остават. Ако само не искате да се заявява, по-добре изберете „Не се предлага“.'),
        h('div', {}, h('button', {
          class: 'btn btn--danger btn--small', type: 'button',
          onclick: async () => {
            if (!(await confirmDialog({ title: isBuiltIn ? 'Връщане на основния вид' : 'Изтриване на услуга', text: `„${s.serviceName}“: ${isBuiltIn ? 'промените се махат' : 'услугата се изтрива'}. Това не може да се отмени.`, confirmLabel: isBuiltIn ? 'Върнете' : 'Изтрийте', danger: true }))) return;
            try {
              await api(`/admin/services/${enc(s.id)}`, { method: 'DELETE' });
              toast(isBuiltIn ? 'Услугата е върната към основния вид.' : 'Услугата е изтрита.');
              Object.assign(data, await api('/admin/services'));
              current = null;
              render();
            } catch (err) { toast(err.message, 'error'); }
          },
        }, isBuiltIn ? 'Върнете основния вид' : 'Изтрийте'))));

    // --- Административен регистър ---
    let pendingLink; // undefined = без промяна, null = махане, { number, batch } = нова връзка
    const applySuggestion = (sg, opts) => {
      const el = form.elements;
      if (opts.description && sg.description) el.description.value = sg.description;
      if (opts.fees) {
        el.stateFee.value = sg.stateFeeCents === null ? '' : centsText(sg.stateFeeCents);
        if (sg.stateFeeNote) el.stateFeeNote.value = sg.stateFeeNote;
        const rows = [...variantRows.querySelectorAll('[data-variant]')];
        const labelOf = (r) => r.querySelector('[data-k=label]').value.trim().toLocaleLowerCase('bg');
        const used = new Set();
        for (const v of sg.variants) {
          // Същата администрация и скорост, а за по-старите варианти: същото име. Цената на БУЛАДМИН остава.
          const row = rows.find((r) => !used.has(r) && ((v.batch && r.dataset.batch === v.batch && r.dataset.tier === v.tier) || (!r.dataset.batch && labelOf(r) === v.label.toLocaleLowerCase('bg'))));
          if (row) {
            used.add(row);
            row.querySelector('[data-k=stateFee]').value = centsText(v.stateFeeCents);
            if (opts.term && v.days !== null) row.querySelector('[data-k=days]').value = v.days;
            if (v.batch) { row.dataset.batch = v.batch; row.dataset.tier = v.tier; }
          } else if (variantRows.children.length < MAX_VARIANTS) {
            addVariant({ label: v.label, stateFeeCents: v.stateFeeCents, days: opts.term ? v.days : null, batch: v.batch, tier: v.tier });
          }
        }
        // Администрация, която вече не е отбелязана, отпада от изборите.
        const keep = new Set(sg.variants.map((v) => v.batch).filter(Boolean));
        for (const r of rows) if (r.dataset.batch && !keep.has(r.dataset.batch)) r.remove();
        syncVariants();
      }
      if (opts.term && sg.legalDays !== null) el.legalDays.value = sg.legalDays;
      if (opts.checklist && sg.checklist.length) {
        const have = el.checklist.value.split('\n').map((x) => x.trim()).filter(Boolean);
        el.checklist.value = [...new Set([...have, ...sg.checklist])].slice(0, 20).join('\n');
      }
      updatePreview();
      updateSnippet();
    };
    panels.iisda = iisdaPanel({
      service: s, isAdmin, requesterMissing: data.iisda?.requesterMissing || [],
      fill: applySuggestion, setLink: (v) => { pendingLink = v; },
      onResolved: async (svc) => { Object.assign(data, await api('/admin/services')); current = data.services.find((x) => x.id === svc.id) || null; tab = 'iisda'; render(); },
    });

    const tabsNav = h('div', { class: 'tabs tabs--buttons', role: 'tablist' }, BUILDER_TABS.map(([key, label]) => {
      tabButtons[key] = h('button', { type: 'button', role: 'tab', onclick: () => showTab(key) }, label, key === 'iisda' && s.iisdaLink?.change ? h('span', { class: 'tab-dot', 'aria-label': 'има промяна' }) : '');
      return tabButtons[key];
    }));
    const body = h('fieldset', { class: 'builder-body', disabled: !isAdmin }, Object.values(panels));
    const form = h('form', { class: 'stack', novalidate: true },
      tabsNav, body, alert,
      isAdmin && h('div', { class: 'row builder-actions' },
        h('button', { class: 'btn', type: 'submit' }, s.id ? 'Запазете промените' : isBuiltIn ? 'Запазете (създава запис за услугата)' : 'Създайте услугата'),
        h('button', { class: 'btn btn--ghost', type: 'button', onclick: () => { current = null; render(); } }, 'Затворете')));

    const readVariants = () => [...variantRows.querySelectorAll('[data-variant]')].map((row, i) => {
      const v = {};
      row.querySelectorAll('[data-k]').forEach((input) => { input.name = `variants.${i}.${input.dataset.k}`; v[input.dataset.k] = input.value; });
      if (row.dataset.batch) { v.batch = row.dataset.batch; v.tier = row.dataset.tier || 'normal'; }
      return v;
    });
    const readPackage = () => [...packageRows.querySelectorAll('[data-package]')].map((row, i) => {
      const v = {};
      row.querySelectorAll('[data-k]').forEach((input) => { input.name = `packageItems.${i}.${input.dataset.k}`; v[input.dataset.k] = input.value; });
      return v;
    });
    function updatePreview() {
      const el = form.elements;
      const fee = toCents(el.fee.value);
      const stateFee = toCents(el.stateFee.value);
      const money = (c, empty) => (c === null ? empty : Number.isNaN(c) ? 'невярна сума' : eur(c));
      const variants = readVariants().filter((v) => v.label.trim());
      const total = fee !== null && !Number.isNaN(fee) && stateFee !== null && !Number.isNaN(stateFee) ? fee + stateFee : null;
      const rows = [
        ['Услугата на БУЛАДМИН', money(fee, 'по оферта')],
        ['Държавна такса', stateFee === 0 ? 'не се дължи' : money(stateFee, el.stateFeeNote.value.trim() ? 'по тарифа' : 'посочва се в офертата')],
        total !== null && ['Общо ориентировъчно', eur(total), 'price-table__total'],
        ['Срок в институцията', el.legalDays.value !== '' ? daysText(Number(el.legalDays.value)) : '—'],
      ].filter(Boolean);
      preview.replaceChildren(...[
        h('table', { class: 'price-table' },
          h('tbody', {}, rows.map(([k, v, cls]) => h('tr', { class: cls }, h('th', { scope: 'row' }, k), h('td', {}, v)))),
          el.stateFeeNote.value.trim() && h('caption', { class: 'price-table__note' }, `Държавна такса: ${el.stateFeeNote.value.trim()}`)),
        variants.length > 0 && h('table', { class: 'variants-table' },
          h('thead', {}, h('tr', {}, h('th', {}, 'Вариант'), h('th', {}, 'БУЛАДМИН'), h('th', {}, 'Държ. такса'), h('th', {}, 'Срок'))),
          h('tbody', {}, variants.map((v) => {
            const vf = toCents(v.fee); const vs = toCents(v.stateFee);
            return h('tr', {}, h('td', { 'data-label': 'Вариант' }, v.label), h('td', { 'data-label': 'БУЛАДМИН' }, money(vf ?? fee, 'по оферта')), h('td', { 'data-label': 'Държ. такса' }, vs === 0 ? 'не се дължи' : money(vs ?? stateFee, '—')), h('td', { 'data-label': 'Срок' }, (v.days || el.legalDays.value) !== '' ? daysText(Number(v.days || el.legalDays.value)) : '—'));
          }))),
        readPackage().some((v) => v.label.trim()) && h('table', { class: 'variants-table' },
          h('thead', {}, h('tr', {}, h('th', {}, 'В пакета'), h('th', {}, 'БУЛАДМИН'), h('th', {}, 'Държ. такса'), h('th', {}, 'Срок'))),
          h('tbody', {}, readPackage().filter((v) => v.label.trim()).map((v) => {
            const vf = toCents(v.fee); const vs = toCents(v.stateFee);
            return h('tr', {}, h('td', { 'data-label': 'В пакета' }, v.label, v.note && h('div', { class: 'small muted' }, v.note)), h('td', { 'data-label': 'БУЛАДМИН' }, money(vf, 'по оферта')), h('td', { 'data-label': 'Държ. такса' }, vs === 0 ? 'не се дължи' : money(vs, '—')), h('td', { 'data-label': 'Срок' }, v.days !== '' ? daysText(Number(v.days)) : '—'));
          }))),
        !s.id && !isBuiltIn ? null : s.serviceStatus === 'Публикувана' || (!s.id && isBuiltIn)
          ? h('a', { class: 'link-btn small', href: clientHref(), target: '_blank', rel: 'noopener' }, 'Вижте страницата в каталога ↗')
          : null].filter(Boolean));
    }
    panels.price.addEventListener('input', updatePreview);
    form.addEventListener('input', (ev) => { if (ev.target.closest('[role=tabpanel]') !== panels.form) updateSnippet(); });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const el = form.elements;
      const payload = {
        serviceName: el.serviceName.value, serviceCategory: el.serviceCategory.value, description: el.description.value,
        outcome: el.outcome.value, keywords: el.keywords.value, featured: el.featured.checked,
        personTypes: [...form.querySelectorAll('input[name=personTypes]:checked')].map((i) => i.value),
        requiresIdentity: el.requiresIdentity.checked,
        fee: el.fee.value, stateFee: el.stateFee.value, stateFeeNote: el.stateFeeNote.value, stateFeeSource: el.stateFeeSource.value,
        legalDays: el.legalDays.value, checklist: el.checklist.value,
        variants: readVariants(),
        packageItems: readPackage().filter((v) => v.label.trim() || v.fee || v.stateFee),
        serviceStatus: el.serviceStatus.value,
        availability: el.availability.value, availabilityNote: el.availabilityNote.value,
        slug: el.slug.value.trim().toLowerCase(), seoTitle: el.seoTitle.value, seoDescription: el.seoDescription.value,
      };
      if (pendingLink !== undefined) payload.iisda = pendingLink;
      // Формулярът се изпраща само при промяна (или за нова услуга), за да не се „замразят“ основните формуляри.
      if (formDirty || s.__resetForm || (!s.id && !isBuiltIn)) {
        payload.form = s.__resetForm && !formDirty ? null : editorForm.value();
        payload.fields = [];
      }
      if (!payload.personTypes.length) { showTab('about'); showError(alert, 'Изберете поне един вид лице, което може да заявява услугата.'); return; }
      try {
        const res = s.id ? await api(`/admin/services/${enc(s.id)}`, { method: 'PATCH', body: payload }) : await api('/admin/services', { method: 'POST', body: payload });
        toast('Услугата е запазена.');
        Object.assign(data, await api('/admin/services'));
        current = data.services.find((x) => x.id === res.service.id) || null;
        render();
      } catch (err) {
        const names = Object.keys(err.fields || {});
        const firstEl = names.map((n) => form.elements[n]).find(Boolean);
        const panel = firstEl?.closest?.('[role=tabpanel]');
        const key = Object.entries(panels).find(([, p]) => p === panel)?.[0];
        if (key) showTab(key);
        showFieldErrors(form, err.fields);
        showError(alert, err.message);
      }
    });

    showTab(tab);
    updatePreview();
    updateSnippet();
    const st = s.id ? s.serviceStatus : isBuiltIn ? 'Основна' : 'Нова';
    return h('section', { class: 'card stack builder' },
      h('div', { class: 'row row--between' },
        h('div', {}, h('p', { class: 'eyebrow' }, s.serviceCategory || 'Нова услуга'), h('h2', {}, s.serviceName || 'Нова услуга')),
        h('span', { class: 'pill', 'data-offer': STATUS_PILL[st] }, st === 'Основна' ? 'Основна, видима' : st)),
      form);
  };
  // Отваряне на конкретна услуга от друга страница (например „Адм. регистър“).
  const wanted = sessionStorage.getItem('open-service');
  if (wanted) {
    sessionStorage.removeItem('open-service');
    const e = entries().find((x) => x.row?.id === wanted);
    if (e) { current = e.row; tab = 'iisda'; }
  }
  render();
  runImport();
}
