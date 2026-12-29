// Раздел „Адм. регистър“ в конструктора на услуги: търсене в Административния регистър (ИИСДА), избор на
// администрацията, преглед на таксите, срока и образците и попълване на услугата с тях.
// След запазване връзката остава и всяка нощ проверяваме за промени; откритите се приемат или пренебрегват тук.
import { api, formatTime, h, icon, toast } from './core.js?v=29d7e9fff6';

const enc = encodeURIComponent;
const eur = (cents) => `${(Number(cents || 0) / 100).toLocaleString('bg-BG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const original = (v, cur) => (v === null || v === undefined || v === '' ? '' : `${String(v).replace('.', ',')} ${cur === 'BGN' ? 'лв.' : cur === 'EUR' ? '€' : cur}`);
// Предупреждение за липсващите данни на БУЛАДМИН с бутон към полето в „Настройки“.
export function requesterAlert(missing) {
  if (!missing?.length) return null;
  const field = missing.some((m) => m.startsWith('ЕИК')) ? 'company.eik' : missing.some((m) => m.startsWith('имейл')) ? 'company.email' : 'company.name';
  return h('div', { class: 'alert alert--warn row row--between', role: 'status' },
    h('span', {}, `За Административния регистър попълнете в „Настройки“: ${missing.join(', ')}. От 01.06.2027 регистърът отказва заявки без тях.`),
    h('button', { class: 'btn btn--small', type: 'button', onclick: () => { sessionStorage.setItem('focus-field', field); location.hash = '#/settings'; } }, 'Попълнете сега'));
}
const external = (href, label) => h('a', { href, target: '_blank', rel: 'noopener' }, label, ' ↗');

function feeRows(p) {
  if (!p) return [['Държавна такса', 'няма данни в регистъра']];
  if (p.kind === 'Free') return [['Държавна такса', 'не се дължи']];
  if (p.computed) return [['Държавна такса', 'изчислява се според случая']];
  const row = (label, cents, raw) => cents !== null && [label, `${eur(cents)}${p.currency === 'BGN' ? ` (${original(raw, 'BGN')})` : ''}`];
  return [row('Обикновена', p.normalCents, p.normal), row('Бърза', p.fastCents, p.fast), row('Експресна', p.expressCents, p.express)].filter(Boolean);
}

// service: записът от конструктора; fill(suggestion, opts) попълва полетата; setLink(value) отбелязва връзка за запис
// (undefined = без промяна, null = махане); onResolved(service) след приемане или пренебрегване на промяна.
export function iisdaPanel({ service, isAdmin, requesterMissing = [], fill, setLink, onResolved }) {
  const root = h('div', { class: 'stack', role: 'tabpanel' });
  const linked = service.iisdaLink || null;
  const status = h('div', { 'aria-live': 'polite' });
  const results = h('div', { class: 'iisda-results' });
  const detail = h('div', { class: 'stack' });

  const say = (text, kind = 'info') => status.replaceChildren(text ? h('div', { class: `alert alert--${kind}`, role: kind === 'error' ? 'alert' : 'status' }, text) : '');
  const fail = (err) => say(err.message || 'Грешка при връзката с регистъра.', 'error');

  // --- Свързана услуга и промени от нощната проверка ---
  const linkedCard = () => {
    if (!linked) return null;
    const snap = linked.snapshot || {};
    const change = linked.change;
    const resolve = async (apply) => {
      try {
        const res = await api(`/admin/services/${enc(service.id)}/iisda`, { method: 'POST', body: { apply } });
        toast(apply ? 'Таксите и срокът са обновени по регистъра.' : 'Промяната е отбелязана като прегледана.');
        onResolved(res.service);
      } catch (err) { fail(err); }
    };
    return h('section', { class: 'card card--soft stack-tight iisda-linked' },
      h('div', { class: 'row row--between' },
        h('div', {}, h('p', { class: 'eyebrow' }, `Свързана с услуга № ${linked.number}`), h('h3', { class: 'small-title' }, snap.name || 'Услуга от регистъра')),
        h('span', { class: 'pill', 'data-offer': change ? 'Изпратена' : 'Приета' }, change ? 'Има промяна' : 'Следи се')),
      h('p', { class: 'small muted' }, linked.batchName, linked.checkedAt ? ` · проверена ${formatTime(linked.checkedAt)}` : '',
        linked.url ? [' · ', external(linked.url, 'страница в регистъра')] : ''),
      change && h('div', { class: 'alert alert--warn stack-tight', role: 'status' },
        h('strong', {}, `В регистъра има промяна от ${formatTime(change.at)}:`),
        h('ul', { class: 'iisda-changes' }, change.changes.map((c) => h('li', {}, h('span', {}, c.label), h('span', { class: 'muted' }, ` ${c.from} → `), h('strong', {}, c.to)))),
        isAdmin && h('p', { class: 'small' }, '„Приемете“ записва новите държавни такси и срока веднага. Незапазените промени в другите раздели се губят.'),
        isAdmin && h('div', { class: 'row' },
          h('button', { class: 'btn btn--small', type: 'button', onclick: () => resolve(true) }, 'Приемете от регистъра'),
          h('button', { class: 'btn btn--ghost btn--small', type: 'button', onclick: () => resolve(false) }, 'Пренебрегнете'))),
      isAdmin && h('div', {}, h('button', {
        class: 'link-btn small', type: 'button',
        onclick: (ev) => { setLink(null); ev.target.replaceWith(h('span', { class: 'small muted' }, 'Връзката ще се махне при запазване.')); },
      }, 'Махнете връзката')));
  };

  // --- Търсене ---
  const q = h('input', {
    type: 'search', placeholder: 'Например скица на поземлен имот или 360', 'aria-label': 'Търсене в Административния регистър', maxlength: 120,
    onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); search(); } },
  });
  async function search() {
    const text = q.value.trim();
    if (text.length < 2) { say('Напишете поне две букви или номера на услугата.'); return; }
    say('Търсим в регистъра…');
    results.replaceChildren();
    detail.replaceChildren();
    try {
      const r = await api(`/admin/iisda/search?q=${enc(text)}`);
      if (r.noIndex) { say('Пълният списък на регистъра още не е изтеглен (обновява се всяка нощ). Междувременно търсете по номер на услугата.', 'warn'); return; }
      say(r.results.length ? `${r.total > r.results.length ? `Показваме първите ${r.results.length} от ${r.total}.` : `Намерени: ${r.results.length}.`}${r.indexAt ? ` Списъкът е от ${formatTime(new Date(r.indexAt).toISOString())}.` : ''}` : 'Няма такава услуга в регистъра. Опитайте с по-малко думи.');
      results.replaceChildren(...r.results.map((x) => h('button', { class: 'builder-list__row', type: 'button', onclick: () => choose(x) },
        h('span', { class: 'builder-list__name' }, x.name, h('span', { class: 'small muted' }, `№ ${x.number} · ${x.section}${x.isRegime ? ' · режим' : ''}`)), icon('chevron', 16))));
    } catch (err) { fail(err); }
  }

  async function choose(x) {
    say(`Кои администрации предоставят „${x.name}“…`);
    detail.replaceChildren();
    try {
      const r = await api(`/admin/iisda/services/${x.number}`);
      if (!r.providers.length) { say('В регистъра няма администрация, която да предоставя тази услуга.', 'warn'); return; }
      if (r.providers.length === 1) { await show(x.number, r.providers[0].batch); return; }
      say(`Услугата се предоставя от ${r.providers.length} администрации. Изберете тази, при която подаваме.`);
      const filter = h('input', { type: 'search', placeholder: 'Филтър по име, например София', 'aria-label': 'Филтър на администрациите' });
      const pick = h('select', { size: Math.min(8, r.providers.length), 'aria-label': 'Администрация' }, r.providers.map((p) => h('option', { value: p.batch }, p.name)));
      filter.addEventListener('input', () => {
        const t = filter.value.trim().toLocaleLowerCase('bg');
        for (const o of pick.options) o.hidden = !!t && !o.textContent.toLocaleLowerCase('bg').includes(t);
      });
      filter.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
      detail.replaceChildren(h('div', { class: 'stack-tight' },
        r.providers.length > 8 && filter, pick,
        h('div', {}, h('button', { class: 'btn btn--small', type: 'button', onclick: () => pick.value && show(x.number, pick.value) }, 'Покажете данните'))));
    } catch (err) { fail(err); }
  }

  async function show(number, batch) {
    say('Зареждаме данните от регистъра…');
    try {
      const { details: d, suggestion: sg } = await api(`/admin/iisda/services/${number}/${enc(batch)}`);
      say('');
      const opt = (name, label, checked, disabled) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: `iisda-${name}`, checked, disabled }), h('span', {}, label));
      const box = h('fieldset', { class: 'stack-tight' }, h('legend', {}, 'Какво да попълним в услугата'),
        opt('fees', 'Държавна такса и варианти (обикновена, бърза, експресна)', true, !d.payment),
        opt('term', 'Срок в институцията', sg.legalDays !== null, sg.legalDays === null),
        opt('description', 'Описание (заменя сегашното)', false, !sg.description),
        opt('checklist', 'Необходими документи към „Какво да подготви клиентът“', sg.checklist.length > 0, !sg.checklist.length));
      const apply = () => {
        const on = (n) => box.querySelector(`[name=iisda-${n}]`)?.checked;
        fill(sg, { fees: on('fees'), term: on('term'), description: on('description'), checklist: on('checklist') });
        setLink({ number: d.number, batch: d.batch });
        say('Попълнено. Проверете разделите и запазете услугата: тогава връзката остава и следим за промени всяка нощ.', 'ok');
      };
      detail.replaceChildren(h('section', { class: 'card stack iisda-detail' },
        h('div', {}, h('p', { class: 'eyebrow' }, `№ ${d.number} · ${d.batchName}`), h('h3', {}, d.name),
          d.url && h('p', { class: 'small' }, external(d.url, 'Страницата в Административния регистър'))),
        h('table', { class: 'price-table' }, h('tbody', {},
          [...feeRows(d.payment),
            ['Срок', d.grantTerm || '—'],
            d.methods.length > 0 && ['Заявяване', d.methods.join(', ')],
            d.payment?.methods.length > 0 && ['Плащане', d.payment.methods.join(', ')],
            d.eAddress && ['Електронно подаване', external(d.eAddress, d.eAddress.replace(/^https:\/\//, ''))],
            d.security && ['Ниво на осигуреност', d.security],
          ].filter(Boolean).map(([k, v]) => h('tr', {}, h('th', { scope: 'row' }, k), h('td', {}, v))))),
        d.payment?.currency === 'BGN' && h('p', { class: 'small muted' }, 'Таксите са вписани в лева и са превърнати в евро по фиксирания курс 1,95583.'),
        d.payment?.note && h('details', {}, h('summary', {}, 'Пояснения за таксата'), h('p', { class: 'small pre-line' }, d.payment.note)),
        d.description && h('details', {}, h('summary', {}, 'Описание'), h('p', { class: 'small pre-line' }, d.description)),
        sg.checklist.length > 0 && h('details', {}, h('summary', {}, 'Необходими документи'), h('ul', { class: 'small' }, sg.checklist.map((x) => h('li', {}, x)))),
        d.documents.length > 0 && h('details', { open: true }, h('summary', {}, `Образци (${d.documents.length})`),
          h('ul', { class: 'small' }, d.documents.map((x) => h('li', {}, x.url ? external(x.url, x.name) : x.name)))),
        d.legalBasis.length > 0 && h('details', {}, h('summary', {}, 'Правно основание'), h('ul', { class: 'small' }, d.legalBasis.map((x) => h('li', {}, x)))),
        d.stages.length > 0 && h('details', {}, h('summary', {}, 'Етапи'), d.stages.map((st) => h('div', { class: 'stack-tight' }, h('strong', { class: 'small' }, st.name), h('p', { class: 'small muted pre-line' }, st.text)))),
        isAdmin && box,
        isAdmin && h('div', {}, h('button', { class: 'btn', type: 'button', onclick: apply }, icon('tick', 16), linked ? 'Попълнете и сменете връзката' : 'Попълнете и свържете'))));
    } catch (err) { fail(err); }
  }

  root.append(
    h('p', { class: 'small muted' }, 'Данните идват от Административния регистър на държавната администрация (iisda.government.bg): държавни такси, срок, начини на заявяване и образци на документите. След свързване проверяваме всяка нощ дали институцията ги е променила и Ви известяваме по имейл.'),
    requesterAlert(requesterMissing) || '',
    linkedCard() || '',
    h('div', { class: 'field' }, h('label', {}, linked ? 'Свържете с друга услуга' : 'Търсете услугата в регистъра'),
      h('div', { class: 'row iisda-search' }, q, h('button', { class: 'btn btn--small', type: 'button', onclick: search }, 'Търсете'))),
    status, results, detail);
  return root;
}

// Страницата „Адм. регистър“ от менюто: състоянието на връзката, свързаните услуги с промените им и търсене в регистъра.
export async function viewIisda(page) {
  const data = await api('/admin/iisda/status');
  const open = (id) => { sessionStorage.setItem('open-service', id); location.hash = '#/services'; };
  const changed = data.linked.filter((x) => x.change).length;
  const facts = h('table', { class: 'price-table' }, h('tbody', {},
    [
      ['Списък на услугите в регистъра', data.index ? `${data.index.count} услуги, обновен ${formatTime(new Date(data.index.at).toISOString())} (всяка седмица)` : 'още не е изтеглен; търсенето по номер работи'],
      ['Свързани услуги от каталога', String(data.linked.length)],
      ['Нощна проверка', 'всеки ден в 06:30, по 15 услуги на нощ'],
      ['Известия за промени', data.notifyEmail || 'до всички администратори'],
      ['Представяне пред регистъра', data.requesterMissing.length ? `липсва: ${data.requesterMissing.join(', ')}` : 'ЕИК, наименование и имейл са попълнени'],
    ].map(([k, v]) => h('tr', {}, h('th', { scope: 'row' }, k), h('td', {}, v)))));
  const linked = h('section', { class: 'card card--list' },
    h('div', { class: 'card__head' }, h('h2', {}, 'Свързани услуги'), changed > 0 && h('span', { class: 'pill', 'data-offer': 'Изпратена' }, `${changed} с промяна`)),
    data.linked.length
      ? data.linked.map((x) => h('button', { class: 'builder-list__row services-admin__row', type: 'button', onclick: () => open(x.id) },
        h('span', { class: 'builder-list__name' }, x.serviceName, h('span', { class: 'small muted' }, `№ ${x.number} · ${x.name || ''}`)),
        h('span', { class: 'small muted services-admin__price' }, x.batchName),
        h('span', { class: 'small muted services-admin__iisda' }, x.checkedAt ? formatTime(x.checkedAt) : ''),
        h('span', { class: 'pill', 'data-offer': x.change ? 'Изпратена' : 'Приета' }, x.change ? 'Има промяна' : 'Без промяна')))
      : h('p', { class: 'small muted', style: 'padding:16px' }, 'Още няма свързани услуги. Отворете услуга в „Услуги“ → раздел „Адм. регистър“, намерете я в регистъра и натиснете „Попълнете и свържете“.'));
  const browse = iisdaPanel({ service: {}, isAdmin: false, requesterMissing: [], fill: () => {}, setLink: () => {}, onResolved: () => {} });
  page(
    h('header', { class: 'page-head' }, h('div', { class: 'page-head__text' }, h('h1', {}, 'Административен регистър'),
      h('p', { class: 'muted' }, 'Връзката с регистъра на услугите на държавната администрация (ИИСДА): държавни такси, срокове и образци. Вижда се само от служителите.'))),
    requesterAlert(data.requesterMissing),
    h('section', { class: 'card stack' }, h('h2', { class: 'card__title' }, 'Състояние'), facts),
    linked,
    h('section', { class: 'card stack' }, h('h2', { class: 'card__title' }, 'Търсене в регистъра'),
      h('p', { class: 'small muted' }, 'За справка. Попълването на услуга от регистъра става в самата услуга.'), browse));
}
