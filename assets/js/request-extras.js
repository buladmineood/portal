// Клиентът по заявката: оферта, плащане, документи за подпис, доставка, подаване в институция и оценка.
import {
  api, confirmDialog, copyButton, formatDate, formatTime, h, icon, showError, showFieldErrors, toast,
} from './core.js?v=818fa4d151';

export const eur = (cents) => `${(Number(cents || 0) / 100).toLocaleString('bg-BG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const enc = encodeURIComponent;
const COURIER_DELIVERY = ['До офис на куриер', 'До адрес'];

function radio(name, value, label, { checked, detail, onchange } = {}) {
  return h('label', { class: 'choice' },
    h('input', { type: 'radio', name, value, checked, onchange }),
    h('span', { class: 'choice__body' }, h('strong', {}, label), detail && h('span', { class: 'small muted' }, detail)));
}

function input(name, label, { value = '', type = 'text', autocomplete, maxlength = 150 } = {}) {
  return h('div', { class: 'field' },
    h('label', { for: `x-${name}` }, label),
    h('input', { id: `x-${name}`, name, type, value, autocomplete, maxlength }));
}

function offerCard(id, offer, extras, reload, client) {
  const fees = offer.lines.filter((l) => l.kind !== 'delivery');
  const options = offer.lines.filter((l) => l.kind === 'delivery');
  const base = fees.reduce((s, l) => s + l.amountCents, 0);
  const pending = offer.offerStatus === 'Изпратена';
  const table = (extra) => h('table', { class: 'lines' },
    h('tbody', {}, fees.map((l) => h('tr', {}, h('td', {}, l.label), h('td', { class: 'num' }, eur(l.amountCents)))),
      extra && h('tr', {}, h('td', {}, extra.label), h('td', { class: 'num' }, eur(extra.amountCents)))),
    h('tfoot', {}, h('tr', {}, h('td', {}, 'Общо'), h('td', { class: 'num', 'data-total': '' }, eur(base + (extra?.amountCents || 0))))));

  if (!pending) {
    const chosen = options.find((l) => l.method === offer.deliveryMethod);
    return h('section', { class: 'card stack', 'aria-labelledby': `offer-${offer.id}` },
      h('div', { class: 'card__head card__head--plain' },
        h('h2', { id: `offer-${offer.id}` }, 'Оферта'),
        h('span', { class: 'pill', 'data-offer': offer.offerStatus }, offer.offerStatus)),
      table(offer.offerStatus === 'Приета' ? chosen : null),
      offer.offerStatus === 'Приета' && h('p', { class: 'small muted' }, `Приета на ${formatTime(offer.acceptedAt)} · ${offer.deliveryMethod}`),
      offer.offerStatus === 'Изтекла' && h('p', { class: 'small muted' }, 'Срокът на офертата изтече. Напишете ни, ако искате нова.'));
  }

  const alert = h('div', { 'aria-live': 'polite' });
  const total = h('div', {}, table(options[0]));
  const courierBox = h('div', { class: 'stack-tight', hidden: true });
  const officeField = input('officeName', 'Офис на куриера', { maxlength: 150 });
  const addressField = h('div', { class: 'field' },
    h('label', { for: 'x-address' }, 'Адрес за доставка'),
    h('textarea', { id: 'x-address', name: 'address', maxlength: 300, rows: 2 }));
  courierBox.append(
    h('fieldset', { class: 'stack-tight' }, h('legend', { class: 'small' }, 'Куриер'),
      h('div', { class: 'row' }, extras.couriers.map((c, i) => radio('courier', c, c, { checked: i === 0 })))),
    officeField, addressField,
    h('div', { class: 'grid-2' },
      input('recipientName', 'Получател', { value: client.name, autocomplete: 'name', maxlength: 120 }),
      input('recipientPhone', 'Телефон на получателя', { value: client.phone, type: 'tel', autocomplete: 'tel', maxlength: 20 })));

  const form = h('form', { class: 'stack', novalidate: true });
  const onDelivery = () => {
    const method = form.elements.deliveryMethod.value;
    const option = options.find((l) => l.method === method);
    total.replaceChildren(table(option));
    courierBox.hidden = !COURIER_DELIVERY.includes(method);
    officeField.hidden = method !== 'До офис на куриер';
    addressField.hidden = method !== 'До адрес';
  };
  const payChoices = h('fieldset', { class: 'stack-tight' }, h('legend', {}, 'Как ще платите'),
    radio('payMethod', 'Банков превод', 'Банков превод', { checked: true, detail: extras.bank ? `IBAN ${extras.bank.iban}, основание ${id}` : 'Данните за превода ще получите в портала.' }),
    extras.cardEnabled
      ? radio('payMethod', 'Карта', 'С карта', { detail: 'Плащате на защитената страница на банката. Ние не виждаме данните на картата.' })
      : h('p', { class: 'small muted' }, 'Плащане с карта: скоро.'));
  form.append(
    h('fieldset', { class: 'stack-tight' }, h('legend', {}, 'Как да получите документите'),
      options.map((l, i) => radio('deliveryMethod', l.method, l.method, { checked: i === 0, detail: l.amountCents ? `+ ${eur(l.amountCents)}` : 'без доплащане', onchange: onDelivery }))),
    courierBox,
    payChoices,
    alert,
    h('div', { class: 'row' },
      h('button', { class: 'btn', type: 'submit' }, icon('check', 18), 'Приемете офертата'),
      h('button', {
        class: 'btn btn--ghost', type: 'button',
        onclick: async () => {
          const yes = await confirmDialog({ title: 'Отказ от офертата', text: 'Служителят ще види, че не приемате офертата. Можете да ни пишете защо в разговора по заявката.', confirmLabel: 'Откажете офертата', danger: true });
          if (!yes) return;
          try {
            await api(`/requests/${enc(id)}/offers/${enc(offer.id)}/decline`, { method: 'POST', body: {} });
            await reload();
          } catch (err) { toast(err.message, 'error'); }
        },
      }, 'Откажете')));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const f = form.elements;
    const body = {
      deliveryMethod: f.deliveryMethod.value,
      payMethod: f.payMethod?.value || 'Банков превод',
      delivery: {
        courier: f.courier?.value, officeName: f.officeName.value, address: f.address.value,
        recipientName: f.recipientName.value, recipientPhone: f.recipientPhone.value,
      },
    };
    try {
      await api(`/requests/${enc(id)}/offers/${enc(offer.id)}/accept`, { method: 'POST', body });
      toast('Офертата е приета.');
      await reload();
    } catch (err) {
      showFieldErrors(form, err.fields);
      showError(alert, err.message);
    }
  });
  queueMicrotask(onDelivery);

  return h('section', { class: 'card card--attention stack', id: 'offer', 'aria-labelledby': `offer-${offer.id}` },
    h('div', { class: 'card__head card__head--plain' },
      h('h2', { id: `offer-${offer.id}` }, 'Оферта'),
      h('span', { class: 'small muted' }, `валидна до ${formatDate(offer.validUntil)}`)),
    total, form);
}

function paymentCard(id, payments, bank) {
  const waiting = payments.filter((p) => p.paymentStatus === 'Чака плащане');
  const paid = payments.filter((p) => p.paymentStatus === 'Платено');
  if (!waiting.length && !paid.length) return null;
  return h('section', { class: `card stack ${waiting.length ? 'card--attention' : ''}`, id: 'pay', 'aria-labelledby': 'pay-title' },
    h('h2', { id: 'pay-title', class: 'card__title' }, 'Плащане'),
    waiting.map((p) => h('div', { class: 'stack-tight' },
      h('p', {}, h('strong', {}, eur(p.amountCents)), ` · ${p.payMethod} · чакаме плащането`),
      p.payMethod === 'Банков превод' && (bank
        ? h('dl', { class: 'details' },
          h('dt', {}, 'Получател'), h('dd', {}, bank.holder),
          h('dt', {}, 'IBAN'), h('dd', { class: 'row-tight' }, bank.iban, copyButton(bank.iban, 'Копирайте IBAN')),
          bank.bank && [h('dt', {}, 'Банка'), h('dd', {}, bank.bank)],
          h('dt', {}, 'Основание'), h('dd', { class: 'row-tight' }, id, copyButton(id, 'Копирайте основанието')),
          h('dt', {}, 'Сума'), h('dd', {}, eur(p.amountCents)))
        : h('p', { class: 'small muted' }, 'Ще Ви изпратим данните за превода в разговора по заявката.')),
      h('p', { class: 'small muted' }, 'Ще отбележим плащането, щом го получим. Преводът може да отнеме до 2 работни дни.'))),
    paid.map((p) => h('p', { class: 'row-tight' }, icon('check', 18), `Платено ${eur(p.amountCents)} на ${formatDate(p.paidAt)}`, p.invoiceNumber && h('span', { class: 'small muted' }, ` · фактура ${p.invoiceNumber}`))));
}

const SIGN_HINT = {
  'Потвърждение в портала': 'Прочетете документа и го потвърдете тук.',
  'Нотариална заверка': 'Подписва се пред нотариус. Ще Ви кажем къде и как.',
  'На хартия': 'Отпечатайте, подпишете и ни го изпратете или донесете.',
  КЕП: 'Подпишете файла с квалифициран електронен подпис и го качете в портала.',
  'Евротръст': 'Ще получите покана за подпис от Евротръст.',
  'B-Trust': 'Ще получите покана за подпис от B-Trust.',
  'Без подпис': 'За Ваша информация.',
};

function generatedCard(id, generated, reload) {
  if (!generated.length) return null;
  const waiting = generated.some((g) => g.signStatus === 'Чака');
  return h('section', { class: `card stack ${waiting ? 'card--attention' : ''}`, id: 'sign', 'aria-labelledby': 'gen-title' },
    h('h2', { id: 'gen-title', class: 'card__title' }, 'Документи от БУЛАДМИН за преглед и подпис'),
    h('ul', { class: 'doc-list' }, generated.map((g) => {
      const href = `/api/requests/${enc(id)}/generated/${enc(g.id)}`;
      const canConfirm = g.signStatus === 'Чака' && g.signMethod === 'Потвърждение в портала';
      const agree = h('input', { type: 'checkbox', id: `agree-${g.id}` });
      return h('li', { class: 'doc' },
        h('div', { class: 'doc__head' },
          h('a', { href, target: '_blank', rel: 'noopener' }, icon('doc', 18), ` ${g.docTitle}`),
          h('span', { class: 'pill', 'data-sign': g.signStatus }, g.signStatus === 'Чака' ? 'Чака подпис' : g.signStatus)),
        h('p', { class: 'small muted' }, g.signStatus === 'Подписан' ? `Подписан на ${formatTime(g.signedAt)} · ${g.signMethod}` : SIGN_HINT[g.signMethod]),
        canConfirm && h('div', { class: 'stack-tight' },
          h('label', { class: 'check' }, agree, h('span', {}, 'Прочетох документа и съм съгласен/а с него.')),
          h('div', { class: 'row' },
            h('a', { class: 'btn btn--ghost btn--small', href, target: '_blank', rel: 'noopener' }, 'Отворете документа'),
            h('button', {
              class: 'btn btn--small', type: 'button',
              onclick: async () => {
                if (!agree.checked) return toast('Отбележете, че сте прочели документа.', 'error');
                try {
                  await api(`/requests/${enc(id)}/generated/${enc(g.id)}/confirm`, { method: 'POST', body: { agree: true } });
                  toast('Документът е потвърден.');
                  await reload();
                } catch (err) { toast(err.message, 'error'); }
              },
            }, icon('check', 16), 'Потвърдете'))));
    })));
}

function shipmentCard(shipments) {
  if (!shipments.length) return null;
  return h('section', { class: 'card stack', 'aria-labelledby': 'ship-title' },
    h('h2', { id: 'ship-title', class: 'card__title' }, 'Доставка'),
    shipments.map((s) => h('div', { class: 'stack-tight' },
      h('div', { class: 'row row--between' },
        h('strong', {}, [s.courier, s.deliveryMethod].filter(Boolean).join(' · ')),
        !shipSteps(s) && h('span', { class: 'pill', 'data-ship': s.shipmentStatus }, s.shipmentStatus)),
      shipSteps(s),
      h('p', { class: 'small muted' }, s.officeName || s.address || ''),
      s.trackingNumber && h('p', { class: 'row-tight' }, `Товарителница ${s.trackingNumber}`, copyButton(s.trackingNumber, 'Копирайте номера'),
        s.trackingUrl && h('a', { href: s.trackingUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Проследете')))));
}

function submissionCard(sub) {
  if (!sub.institution) return null;
  return h('section', { class: 'card stack-tight', 'aria-labelledby': 'sub-title' },
    h('h2', { id: 'sub-title', class: 'card__title' }, 'В институцията'),
    h('dl', { class: 'details details--stacked' },
      h('dt', {}, 'Подадена в'), h('dd', {}, sub.institution),
      sub.incomingNumber && [h('dt', {}, 'Входящ номер'), h('dd', { class: 'row-tight' }, sub.incomingNumber, copyButton(sub.incomingNumber, 'Копирайте номера'))],
      h('dt', {}, 'На'), h('dd', {}, formatDate(sub.submittedAt)),
      sub.expectedBy && [h('dt', {}, 'Срок по закон'), h('dd', {}, `${sub.legalDays} дни, до ${formatDate(sub.expectedBy)}`)]),
    deadline(sub),
    h('p', { class: 'small muted' }, 'Срокът се определя от институцията. Проверяваме редовно и ще Ви пишем, когато има отговор.'));
}

// „Ден 4 от 7“: колко от срока по закон е минал. Броят се календарни дни от подаването.
function deadline(sub) {
  const total = Number(sub.legalDays);
  if (!sub.submittedAt || !sub.expectedBy || !(total > 0)) return null;
  const DAY = 24 * 3600 * 1000;
  const start = new Date(String(sub.submittedAt).slice(0, 10)).getTime();
  const today = new Date(new Date().toISOString().slice(0, 10)).getTime();
  const day = Math.max(0, Math.round((today - start) / DAY));
  const left = total - day;
  const label = left > 0 ? `остават ${left} ${left === 1 ? 'ден' : 'дни'}` : left === 0 ? 'срокът изтича днес' : 'срокът по закон изтече, проверяваме';
  return h('div', { class: 'deadline' },
    h('div', { class: 'row row--between small' }, h('strong', {}, `Ден ${Math.min(day, total)} от ${total}`), h('span', { class: left < 0 ? 'deadline__late' : 'muted' }, label)),
    h('div', { class: 'deadline__bar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': total, 'aria-valuenow': Math.min(day, total), 'aria-label': 'Изминали дни от срока' },
      h('span', { style: `width:${Math.min(100, Math.round((day / total) * 100))}%` })));
}

// Етапите на пратката за клиента. Върната и отказана пратка показват само статуса.
const SHIP_STEPS = { 'До офис на куриер': ['Чака', 'Изпратена', 'В офис', 'Доставена'], default: ['Чака', 'Изпратена', 'Доставена'] };
const SHIP_LABEL = { Чака: 'Подготвяме', Създадена: 'Подготвяме', Изпратена: 'Изпратена', 'В офис': 'В офиса', Доставена: 'Получена' };
function shipSteps(s) {
  const steps = SHIP_STEPS[s.deliveryMethod] || SHIP_STEPS.default;
  const status = s.shipmentStatus === 'Създадена' ? 'Чака' : s.shipmentStatus;
  const current = steps.indexOf(status);
  if (current < 0) return null;
  return h('ol', { class: 'stages stages--compact', 'aria-label': `Пратка: ${SHIP_LABEL[status]}` }, steps.map((st, i) => h('li', { class: i < current || (i === current && st === 'Доставена') ? 'is-done' : i === current ? 'is-current' : '' },
    h('span', { class: 'stages__bar', 'aria-hidden': 'true' }),
    h('span', { class: 'stages__label' }, SHIP_LABEL[st]))));
}

// „Три стъпки, и започваме работа“: оферта, документи за подпис, плащане.
function stepsCard(extras) {
  if (!extras.offers.length) return null;
  const offer = extras.offers.find((o) => o.offerStatus === 'Изпратена') || extras.offers.find((o) => o.offerStatus === 'Приета') || extras.offers[0];
  const accepted = offer.offerStatus === 'Приета';
  const toSign = extras.generated.filter((g) => g.signStatus === 'Чака').length;
  const paid = extras.payments.some((p) => p.paymentStatus === 'Платено');
  const waitingPay = extras.payments.find((p) => p.paymentStatus === 'Чака плащане');
  const steps = [
    { name: 'Оферта', href: '#offer', done: accepted, current: offer.offerStatus === 'Изпратена',
      text: accepted ? `Приета на ${formatDate(offer.acceptedAt)}` : offer.offerStatus === 'Изпратена' ? `Чака Вашия отговор до ${formatDate(offer.validUntil)}` : offer.offerStatus },
    { name: 'Договор и пълномощно', href: '#sign', done: !toSign && (extras.generated.length > 0 || (accepted && paid)), current: toSign > 0,
      text: toSign ? `${toSign} ${toSign === 1 ? 'документ чака' : 'документа чакат'} подпис` : extras.generated.length ? 'Подписани' : accepted && paid ? 'Не са нужни за тази заявка' : 'Ако са нужни, ще ги подготвим тук' },
    { name: 'Плащане', href: '#pay', done: paid, current: !!waitingPay && !paid,
      text: paid ? 'Платено' : waitingPay ? `${eur(waitingPay.amountCents)}, чакаме превода` : 'След приемането на офертата' },
  ];
  const left = steps.filter((s) => !s.done).length;
  return h('section', { class: 'card stack-tight', 'aria-labelledby': 'steps-title' },
    h('div', { class: 'row row--between' },
      h('h2', { id: 'steps-title', class: 'card__title' }, left ? 'Три стъпки, и започваме работа' : 'Всичко от Ваша страна е готово'),
      h('span', { class: 'small muted' }, `${3 - left} от 3`)),
    h('ol', { class: 'next-steps' }, steps.map((s, i) => h('li', { class: s.done ? 'is-done' : s.current ? 'is-current' : '' },
      h('span', { class: 'next-steps__mark', 'aria-hidden': 'true' }, s.done ? icon('tick', 14) : String(i + 1)),
      h('span', {}, s.current ? h('a', { href: s.href, onclick: (e) => { e.preventDefault(); document.querySelector(s.href)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }, h('strong', {}, s.name)) : h('strong', {}, s.name),
        h('span', { class: 'small muted' }, s.text))))));
}

const RATING_WORDS = ['Слабо', 'Задоволително', 'Добре', 'Много добре', 'Отлично'];

function ratingCard(id, extras, reload) {
  if (extras.rating) {
    return h('section', { class: 'card stack-tight' },
      h('h2', { class: 'card__title' }, 'Вашата оценка'),
      h('p', { class: 'stars', 'aria-label': `${extras.rating.rating} от 5, ${RATING_WORDS[extras.rating.rating - 1]}` }, '★'.repeat(extras.rating.rating), h('span', { class: 'muted' }, '★'.repeat(5 - extras.rating.rating))),
      extras.rating.comment && h('p', { class: 'small muted' }, extras.rating.comment));
  }
  if (!extras.canRate) return null;
  const alert = h('div', { 'aria-live': 'polite' });
  const word = h('span', { class: 'stars-word', 'aria-live': 'polite' });
  const form = h('form', { class: 'stack-tight', novalidate: true },
    h('div', { class: 'row' }, h('fieldset', { class: 'stars-input' }, h('legend', {}, 'Как се справихме?'),
      [5, 4, 3, 2, 1].map((n) => [
        h('input', { type: 'radio', name: 'rating', value: String(n), id: `star-${n}`, onchange: () => { word.textContent = RATING_WORDS[n - 1]; } }),
        h('label', { for: `star-${n}`, title: RATING_WORDS[n - 1] }, '★', h('span', { class: 'sr-only' }, `${n} от 5, ${RATING_WORDS[n - 1]}`)),
      ])), word),
    h('div', { class: 'field' }, h('label', { for: 'x-comment' }, 'Какво да направим по-добре?', h('span', { class: 'field__hint' }, ' (по желание)')), h('textarea', { id: 'x-comment', name: 'comment', maxlength: 1000, rows: 2 })),
    alert,
    h('div', { class: 'row' }, h('button', { class: 'btn btn--small', type: 'submit' }, 'Изпратете оценката')));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      await api(`/requests/${enc(id)}/rating`, { method: 'POST', body: { rating: Number(form.elements.rating.value), comment: form.elements.comment.value } });
      toast('Благодарим за оценката.');
      await reload();
    } catch (err) {
      showFieldErrors(form, err.fields);
      showError(alert, err.message);
    }
  });
  return h('section', { class: 'card card--tint stack-tight', 'aria-labelledby': 'rate-title' }, h('h2', { id: 'rate-title', class: 'card__title' }, 'Оценете работата ни'), form);
}

// Връща картите в реда, в който клиентът трябва да действа. Липсващите се пропускат.
export function clientCards(id, extras, reload, client) {
  const active = extras.offers.find((o) => o.offerStatus === 'Изпратена');
  const latest = active || extras.offers.find((o) => o.offerStatus === 'Приета') || extras.offers[0];
  return {
    main: [
      stepsCard(extras),
      latest && offerCard(id, latest, extras, reload, client),
      paymentCard(id, extras.payments, extras.bank),
      generatedCard(id, extras.generated, reload),
      ratingCard(id, extras, reload),
    ],
    side: [submissionCard(extras.submission), shipmentCard(extras.shipments)],
  };
}
