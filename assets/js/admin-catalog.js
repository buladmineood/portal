// Каталогът в администрацията: редактор на формуляри (секции, списъци като съдружници, ЕГН с проверка),
// категории, кодове за отстъпка и данните на БУЛАДМИН с банковата сметка.
import {
  api, confirmDialog, emptyState, formatDate, formatTime, formDialog, h, icon, pageHead, showError, showFieldErrors, toast,
} from './core.js?v=29d7e9fff6';

const enc = encodeURIComponent;
const uid = (prefix) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const clone = (x) => JSON.parse(JSON.stringify(x));
const labeled = (id, label, control, hint) => h('div', { class: 'field' },
  h('label', { for: id }, label, hint && h('span', { class: 'field__hint' }, ` (${hint})`)), control);

// Старият вид полета (масив) става една секция в новия формуляр.
const LEGACY_KIND = { text: 'text', textarea: 'longtext', date: 'day', number: 'number', select: 'choice' };
export function legacyToForm(fields, title) {
  return {
    title,
    sections: [{
      name: 'main', label: 'Данни за заявката',
      fields: fields.map((f, i) => ({ name: `f${i + 1}`, label: f.label, kind: LEGACY_KIND[f.type] || 'text', required: !!f.required, hint: f.hint || '', options: f.options })),
    }],
  };
}

// Редакторът пази модела в паметта; бутоните за структура прерисуват, а въвеждането само обновява модела.
// Имената на полетата следват ключовете на грешките от сървъра (form.sections.<i>.fields.<j>.<поле>).
export function formEditor({ initial, kinds, prefill, presets, canDisable, readOnly, onChange }) {
  const state = { mode: initial ? 'form' : 'none', model: initial ? clone(initial) : { sections: [] } };
  const root = h('div', { class: 'stack form-editor' });
  const touch = () => onChange?.();

  const field = (s, si, f, fi) => {
    const p = `form.sections.${si}.fields.${fi}`;
    const conditional = s.fields.slice(0, fi).filter((x) => ['choice', 'yesno'].includes(x.kind));
    const condTarget = conditional.find((x) => x.name === f.showIf?.field);
    const options = h('textarea', {
      name: `${p}.options`, rows: 3, placeholder: 'Възможностите, по една на ред', hidden: f.kind !== 'choice', 'aria-label': 'Възможности',
      oninput: (e) => { f.options = e.target.value.split('\n'); touch(); },
    }, (f.options || []).join('\n'));
    const move = (d) => { const j = fi + d; if (j < 0 || j >= s.fields.length) return; [s.fields[fi], s.fields[j]] = [s.fields[j], s.fields[fi]]; touch(); render(); };
    return h('div', { class: 'fe-field' },
      h('div', { class: 'fe-field__line' },
        h('div', { class: 'field' }, h('input', { name: `${p}.label`, value: f.label || '', maxlength: 100, placeholder: 'Име на полето', 'aria-label': 'Име на полето', oninput: (e) => { f.label = e.target.value; touch(); } })),
        h('div', { class: 'field' }, h('select', {
          name: `${p}.kind`, 'aria-label': 'Вид',
          onchange: (e) => { f.kind = e.target.value; if (f.kind === 'egn' || f.kind === 'eik') delete f.prefill; touch(); render(); },
        }, Object.entries(kinds).map(([value, label]) => h('option', { value, selected: (f.kind || 'text') === value }, label)))),
        !readOnly && h('div', { class: 'fe-tools' },
          h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Нагоре', onclick: () => move(-1) }, '↑'),
          h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Надолу', onclick: () => move(1) }, '↓'),
          h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Премахнете полето', onclick: () => { s.fields.splice(fi, 1); touch(); render(); } }, icon('close', 16)))),
      f.kind === 'egn' && h('p', { class: 'small muted' }, 'Проверява се контролната цифра; в портала се показва скрито, служителят го отваря с отбелязване в историята.'),
      f.kind === 'eik' && h('p', { class: 'small muted' }, 'Проверява се контролната цифра; наименованието се попълва от Търговския регистър.'),
      h('div', { class: 'field' }, options),
      h('div', { class: 'fe-field__opts' },
        h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: !!f.required, onchange: (e) => { f.required = e.target.checked; touch(); } }), h('span', {}, 'Задължително')),
        h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: !!f.wide, onchange: (e) => { f.wide = e.target.checked; touch(); } }), h('span', {}, 'На цял ред')),
        h('input', { class: 'fe-hint', name: `${p}.hint`, value: f.hint || '', maxlength: 150, placeholder: 'Подсказка (по желание)', 'aria-label': 'Подсказка', oninput: (e) => { f.hint = e.target.value; touch(); } }),
        !['egn', 'eik', 'yesno', 'choice'].includes(f.kind) && h('select', {
          'aria-label': 'Попълва се от профила', onchange: (e) => { if (e.target.value) f.prefill = e.target.value; else delete f.prefill; touch(); },
        }, h('option', { value: '' }, 'Не се попълва от профила'), Object.entries(prefill).map(([value, label]) => h('option', { value, selected: f.prefill === value }, `От профила: ${label}`))),
        conditional.length > 0 && h('span', { class: 'fe-cond' },
          h('select', {
            name: `${p}.showIf`, 'aria-label': 'Показва се, ако',
            onchange: (e) => { if (e.target.value) f.showIf = { field: e.target.value, is: '' }; else delete f.showIf; touch(); render(); },
          }, h('option', { value: '' }, 'Винаги се показва'), conditional.map((x) => h('option', { value: x.name, selected: f.showIf?.field === x.name }, `Само ако „${x.label}“ е`))),
          condTarget && h('select', {
            'aria-label': 'Стойност', onchange: (e) => { f.showIf = { field: condTarget.name, is: e.target.value }; touch(); },
          }, h('option', { value: '' }, '– изберете –'), (condTarget.kind === 'yesno' ? ['Да', 'Не'] : (condTarget.options || []).filter(Boolean)).map((o) => h('option', { value: o, selected: f.showIf?.is === o }, o))))));
  };

  const section = (s, si) => {
    const p = `form.sections.${si}`;
    const move = (d) => { const j = si + d; if (j < 0 || j >= state.model.sections.length) return; const list = state.model.sections; [list[si], list[j]] = [list[j], list[si]]; touch(); render(); };
    return h('section', { class: 'fe-section card stack-tight' },
      h('div', { class: 'fe-section__head' },
        h('div', { class: 'field' }, h('input', { name: `${p}.label`, value: s.label || '', maxlength: 120, placeholder: 'Заглавие на секцията, например „Съдружници“', 'aria-label': 'Заглавие на секцията', class: 'fe-section__title', oninput: (e) => { s.label = e.target.value; touch(); } })),
        !readOnly && h('div', { class: 'fe-tools' },
          h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Секцията нагоре', onclick: () => move(-1) }, '↑'),
          h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Секцията надолу', onclick: () => move(1) }, '↓'),
          h('button', {
            class: 'icon-btn', type: 'button', 'aria-label': 'Премахнете секцията',
            onclick: async () => { if (await confirmDialog({ title: 'Премахване на секция', text: `Секцията „${s.label || 'без име'}“ и полетата ѝ ще бъдат премахнати.`, confirmLabel: 'Премахнете', danger: true })) { state.model.sections.splice(si, 1); touch(); render(); } },
          }, icon('close', 16)))),
      h('div', { class: 'fe-section__opts' },
        h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: !!s.list, onchange: (e) => { s.list = e.target.checked; if (s.list && !s.item) s.item = 'лице'; touch(); render(); } }),
          h('span', {}, 'Повтаря се: клиентът добавя редове (съдружници, управители, имоти…)')),
        s.list && h('input', { value: s.item || '', maxlength: 40, placeholder: 'Един ред е, например „съдружник“', 'aria-label': 'Име на един ред', oninput: (e) => { s.item = e.target.value; touch(); } }),
        s.list && h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: !!s.min, onchange: (e) => { s.min = e.target.checked ? 1 : 0; touch(); } }), h('span', {}, 'Поне един ред')),
        s.list && h('input', { value: s.optional || '', maxlength: 200, placeholder: 'Отметка „Неприложимо“ (по желание)', 'aria-label': 'Текст за неприложимо', oninput: (e) => { s.optional = e.target.value; touch(); } })),
      h('input', { class: 'fe-hint', value: s.hint || '', maxlength: 300, placeholder: 'Пояснение под заглавието (по желание)', 'aria-label': 'Пояснение', oninput: (e) => { s.hint = e.target.value; touch(); } }),
      h('div', { class: 'stack-tight' }, s.fields.map((f, fi) => field(s, si, f, fi))),
      !readOnly && h('button', { class: 'link-btn small', type: 'button', onclick: () => { s.fields.push({ name: uid('f'), label: '', kind: 'text' }); touch(); render(); } }, '+ Добавете поле'));
  };

  function render() {
    const modes = canDisable && h('div', { class: 'segmented fe-mode', role: 'group', 'aria-label': 'Как заявява клиентът' },
      h('button', { type: 'button', 'aria-pressed': String(state.mode === 'none'), onclick: () => { state.mode = 'none'; touch(); render(); } }, 'Свободно описание'),
      h('button', {
        type: 'button', 'aria-pressed': String(state.mode === 'form'),
        onclick: () => { state.mode = 'form'; if (!state.model.sections.length) state.model.sections.push({ name: uid('s'), label: 'Данни за заявката', fields: [{ name: uid('f'), label: '', kind: 'text' }] }); touch(); render(); },
      }, 'Онлайн формуляр'));
    const presetSelect = h('select', { 'aria-label': 'Готова секция' }, h('option', { value: '' }, 'Добавете готова секция…'),
      Object.entries(presets).map(([key, p]) => h('option', { value: key }, p.label)));
    presetSelect.addEventListener('change', () => {
      const p = presets[presetSelect.value];
      if (!p) return;
      const sec = clone(p.section);
      if (state.model.sections.some((x) => x.name === sec.name)) sec.name = uid('s');
      state.model.sections.push(sec);
      touch();
      render();
    });
    root.replaceChildren(...[
      modes,
      state.mode === 'none'
        ? h('p', { class: 'small muted' }, 'Клиентът описва със свои думи какво е нужно. Подходящо за прости услуги.')
        : [
          h('div', { class: 'field' }, h('label', { for: 'fe-intro' }, 'Пояснение над формуляра', h('span', { class: 'field__hint' }, ' (по желание)')),
            h('textarea', { id: 'fe-intro', name: 'form.intro', rows: 2, maxlength: 1000, oninput: (e) => { state.model.intro = e.target.value; touch(); } }, state.model.intro || '')),
          state.model.sections.map(section),
          !readOnly && h('div', { class: 'row' },
            h('button', { class: 'btn btn--ghost btn--small', type: 'button', onclick: () => { state.model.sections.push({ name: uid('s'), label: '', fields: [{ name: uid('f'), label: '', kind: 'text' }] }); touch(); render(); } }, icon('plus', 16), 'Празна секция'),
            presetSelect),
          h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: state.model.thirdParties ?? state.model.sections.some((s) => s.fields.some((f) => f.kind === 'egn')), onchange: (e) => { state.model.thirdParties = e.target.checked; touch(); } }),
            h('span', {}, 'Във формуляра има данни на други хора: клиентът потвърждава, че са информирани')),
        ],
    ].flat(Infinity).filter((x) => x !== false && x !== null && x !== undefined));
  }
  render();
  return { element: root, value: () => (state.mode === 'none' ? null : state.model) };
}

// --- Категории ---

export async function viewCategories(page, { isAdmin }) {
  const data = await api('/admin/categories');
  const iconPicker = (selected) => h('div', { class: 'icon-picker', role: 'radiogroup', 'aria-label': 'Икона' },
    h('label', { class: 'icon-picker__item' }, h('input', { type: 'radio', name: 'icon', value: '', checked: !selected }), h('span', {}, 'Основна')),
    data.icons.map((name) => h('label', { class: 'icon-picker__item', title: name },
      h('input', { type: 'radio', name: 'icon', value: name, checked: selected === name }), h('span', {}, icon(name, 20)))));
  const edit = async (c) => {
    const isNew = !c;
    const fields = [
      labeled('f-categoryName', isNew || !c.builtIn ? 'Име' : 'Име, което виждат клиентите', h('input', { id: 'f-categoryName', name: 'categoryName', value: c?.categoryName || '', maxlength: 100, readonly: !!c && !c.builtIn }),
        c?.builtIn ? `вътрешно: ${c.originalName}` : (c ? 'не се сменя' : '')),
      labeled('f-description', 'Описание', h('textarea', { id: 'f-description', name: 'description', rows: 3, maxlength: 600 }, c?.description || ''), 'показва се над услугите'),
      h('fieldset', { class: 'field' }, h('legend', {}, 'Икона'), iconPicker(c?.icon || '')),
      h('div', { class: 'grid-2' },
        labeled('f-sortOrder', 'Подредба', h('input', { id: 'f-sortOrder', name: 'sortOrder', type: 'number', min: 0, max: 999, value: c?.sortOrder ?? '', placeholder: String(c?.defaultOrder ?? 200) }), 'по-малкото е по-горе'),
        labeled('f-categoryStatus', 'Състояние', h('select', { id: 'f-categoryStatus', name: 'categoryStatus' }, data.statuses.map((s) => h('option', { value: s, selected: (c?.categoryStatus || 'Видима') === s }, s))))),
      h('fieldset', { class: 'stack-tight' }, h('legend', {}, 'За търсачките'),
        labeled('f-slug', 'Адрес', h('input', { id: 'f-slug', name: 'slug', value: c?.slug || '', maxlength: 80, placeholder: c?.defaultSlug || '' }), 'portal.buladmin.eu/uslugi/…'),
        labeled('f-seoTitle', 'Заглавие', h('input', { id: 'f-seoTitle', name: 'seoTitle', value: c?.seoTitle || '', maxlength: 120 }), 'до 60 знака'),
        labeled('f-seoDescription', 'Описание', h('textarea', { id: 'f-seoDescription', name: 'seoDescription', rows: 2, maxlength: 320 }, c?.seoDescription || ''), 'до 160 знака')),
    ];
    const saved = await formDialog({
      title: isNew ? 'Нова категория' : `Категория „${c.categoryName}“`,
      submitLabel: isNew ? 'Създайте' : 'Запазете',
      fields,
      onSubmit: (values) => {
        const body = { ...values, icon: values.icon || '' };
        if (c?.id) return api(`/admin/categories/${enc(c.id)}`, { method: 'PATCH', body });
        return api('/admin/categories', { method: 'POST', body: { ...body, originalName: c?.originalName || '' } });
      },
    });
    if (saved) { toast('Категорията е запазена.'); viewCategories(page, { isAdmin }); }
  };
  const row = (c) => h('li', { class: 'cat-admin' },
    h('span', { class: 'cat-admin__icon' }, icon(c.icon || 'grid', 20)),
    h('span', { class: 'cat-admin__main' },
      h('strong', {}, c.categoryName),
      h('span', { class: 'small muted' }, [c.builtIn ? `${c.services} основни услуги` : 'нова категория', `/uslugi/${c.slug || c.defaultSlug}`, c.description ? 'с описание' : 'без описание'].join(' · '))),
    h('span', { class: 'pill', 'data-offer': c.categoryStatus === 'Скрита' ? 'Отменена' : 'Приета' }, c.categoryStatus || 'Видима'),
    isAdmin && h('span', { class: 'row-tight' },
      h('button', { class: 'link-btn small', type: 'button', onclick: () => edit(c) }, 'Редактирайте'),
      c.id && h('button', {
        class: 'link-btn small', type: 'button',
        onclick: async () => {
          if (!(await confirmDialog({ title: 'Изтриване', text: c.builtIn ? 'Категорията се връща към основния вид.' : 'Категорията се изтрива. Услугите в нея остават в каталога под същото име.', confirmLabel: 'Изтрийте', danger: true }))) return;
          await api(`/admin/categories/${enc(c.id)}`, { method: 'DELETE' });
          toast('Готово.');
          viewCategories(page, { isAdmin });
        },
      }, c.builtIn ? 'Върнете основния вид' : 'Изтрийте')));
  const sorted = [...data.categories].sort((a, b) => (a.sortOrder !== '' && a.sortOrder !== undefined ? Number(a.sortOrder) : a.defaultOrder) - (b.sortOrder !== '' && b.sortOrder !== undefined ? Number(b.sortOrder) : b.defaultOrder));
  page(
    pageHead('Категории', 'Как са групирани услугите в каталога: име, описание, икона, подредба и адрес за търсачките. Нова категория се появява, щом в нея има публикувана услуга.',
      isAdmin && h('button', { class: 'btn btn--small', type: 'button', onclick: () => edit(null) }, icon('plus', 16), 'Нова категория')),
    h('section', { class: 'card card--list' }, h('ul', { class: 'cat-admin-list' }, sorted.map(row))),
  );
}

// --- Кодове за отстъпка ---

export async function viewDiscounts(page, { isAdmin }) {
  const [data, svc] = await Promise.all([api('/admin/discounts'), api('/admin/services')]);
  const names = [...new Set([...svc.builtIn.map((b) => b.name), ...svc.services.map((s) => s.serviceName)])].sort((a, b) => a.localeCompare(b, 'bg'));
  const edit = async (d) => {
    const servicesBox = h('div', { class: 'check-grid check-grid--scroll' }, names.map((n) => h('label', { class: 'check small' },
      h('input', { type: 'checkbox', name: 'svc', value: n, checked: (d?.services || []).includes(n) }), h('span', {}, n))));
    const saved = await formDialog({
      title: d ? `Код ${d.code}` : 'Нов код за отстъпка',
      submitLabel: d ? 'Запазете' : 'Създайте',
      fields: [
        h('div', { class: 'grid-2' },
          labeled('f-code', 'Код', h('input', { id: 'f-code', name: 'code', value: d?.code || '', maxlength: 30, placeholder: 'PROLET10', style: 'text-transform:uppercase', autocomplete: 'off' }), 'латиница и цифри'),
          labeled('f-discountStatus', 'Състояние', h('select', { id: 'f-discountStatus', name: 'discountStatus' }, data.statuses.map((s) => h('option', { value: s, selected: (d?.discountStatus || 'Активен') === s }, s))))),
        h('div', { class: 'grid-2' },
          labeled('f-discountKind', 'Вид', h('select', { id: 'f-discountKind', name: 'discountKind' }, data.kinds.map((k) => h('option', { value: k, selected: (d?.discountKind || 'Процент') === k }, k === 'Процент' ? 'Процент от цената' : 'Сума в евро')))),
          labeled('f-discountValue', 'Стойност', h('input', { id: 'f-discountValue', name: 'discountValue', inputmode: 'decimal', value: d ? (d.discountKind === 'Сума' ? (Number(d.discountValue) / 100).toFixed(2).replace('.', ',') : d.discountValue) : '' }), 'например 10 или 15,00')),
        h('div', { class: 'grid-2' },
          labeled('f-validFrom', 'Важи от', h('input', { id: 'f-validFrom', name: 'validFrom', type: 'date', value: d?.validFrom || '' }), 'по желание'),
          labeled('f-validUntil', 'Важи до', h('input', { id: 'f-validUntil', name: 'validUntil', type: 'date', value: d?.validUntil || '' }), 'включително')),
        labeled('f-maxUses', 'Най-много използвания', h('input', { id: 'f-maxUses', name: 'maxUses', type: 'number', min: 1, value: d?.maxUses ?? '' }), 'празно = без ограничение'),
        h('fieldset', { class: 'field' }, h('legend', {}, 'Само за услугите', h('span', { class: 'field__hint' }, ' (нищо избрано = за всички)')), servicesBox),
        labeled('f-note', 'Бележка за служителите', h('input', { id: 'f-note', name: 'note', value: d?.note || '', maxlength: 200 }), 'например кампания или партньор'),
        h('p', { class: 'small muted' }, 'Отстъпката се прилага само върху цената на БУЛАДМИН. Държавните такси и доставката не се намаляват. Служителят я вижда автоматично в офертата.'),
      ],
      onSubmit: (values, form) => {
        const body = { ...values, services: [...form.querySelectorAll('input[name=svc]:checked')].map((i) => i.value) };
        delete body.svc;
        return d ? api(`/admin/discounts/${enc(d.id)}`, { method: 'PATCH', body }) : api('/admin/discounts', { method: 'POST', body });
      },
    });
    if (saved) { toast('Кодът е запазен.'); viewDiscounts(page, { isAdmin }); }
  };
  const today = new Date().toISOString().slice(0, 10);
  const state = (d) => {
    if (d.discountStatus !== 'Активен') return ['Спрян', 'Отменена'];
    if (d.validUntil && d.validUntil < today) return ['Изтекъл', 'Отменена'];
    if (d.validFrom && d.validFrom > today) return ['Предстои', 'Изпратена'];
    if (d.maxUses && d.usedCount >= d.maxUses) return ['Изчерпан', 'Отменена'];
    return ['Активен', 'Приета'];
  };
  page(
    pageHead('Кодове за отстъпка', 'Клиентът въвежда кода при заявката. Отстъпката влиза в офертата автоматично и важи само за цената на БУЛАДМИН.',
      isAdmin && h('button', { class: 'btn btn--small', type: 'button', onclick: () => edit(null) }, icon('plus', 16), 'Нов код')),
    data.discounts.length
      ? h('section', { class: 'card card--list' }, h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
        h('thead', {}, h('tr', {}, ['Код', 'Отстъпка', 'Срок', 'Използван', 'Услуги', 'Състояние', ''].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, data.discounts.map((d) => {
          const [label, pill] = state(d);
          return h('tr', {},
            h('td', { 'data-label': 'Код' }, h('strong', {}, d.code), d.note && h('div', { class: 'small muted' }, d.note)),
            h('td', { 'data-label': 'Отстъпка' }, d.label.replace(' от цената на БУЛАДМИН', '')),
            h('td', { 'data-label': 'Срок' }, [d.validFrom && `от ${formatDate(d.validFrom)}`, d.validUntil && `до ${formatDate(d.validUntil)}`].filter(Boolean).join(' ') || 'без срок'),
            h('td', { 'data-label': 'Използван' }, `${d.usedCount}${d.maxUses ? ` от ${d.maxUses}` : ''}`),
            h('td', { 'data-label': 'Услуги' }, d.services.length ? `${d.services.length} ${d.services.length === 1 ? 'услуга' : 'услуги'}` : 'всички'),
            h('td', { 'data-label': 'Състояние' }, h('span', { class: 'pill', 'data-offer': pill }, label)),
            h('td', {}, isAdmin && h('span', { class: 'row-tight' },
              h('button', { class: 'link-btn small', type: 'button', onclick: () => edit(d) }, 'Редактирайте'),
              d.usedCount === 0 && h('button', {
                class: 'link-btn small', type: 'button',
                onclick: async () => {
                  if (!(await confirmDialog({ title: 'Изтриване на код', text: `Кодът ${d.code} ще бъде изтрит.`, confirmLabel: 'Изтрийте', danger: true }))) return;
                  try { await api(`/admin/discounts/${enc(d.id)}`, { method: 'DELETE' }); toast('Кодът е изтрит.'); viewDiscounts(page, { isAdmin }); } catch (err) { toast(err.message, 'error'); }
                },
              }, 'Изтрийте'))));
        })))))
      : emptyState('send', 'Още няма кодове', isAdmin ? 'Създайте първия, например за кампания или партньор.' : 'Администратор ги създава.'),
  );
}

// --- Данни на БУЛАДМИН и банкова сметка ---

export async function orgSettingsCard({ isAdmin }) {
  const data = await api('/admin/settings/org');
  const c = { ...data.effective.company, ...data.company };
  const b = { ...(data.effective.bank || {}), ...data.bank };
  const alert = h('div', { 'aria-live': 'polite' });
  const input = (name, label, value, attrs = {}, hint) => labeled(`f-${name}`, label, h('input', { id: `f-${name}`, name, value: value || '', readonly: !isAdmin, ...attrs }), hint);
  const ibanPreview = h('span', { class: 'small muted' });
  const form = h('form', { class: 'stack', novalidate: true },
    h('fieldset', { class: 'stack-tight' }, h('legend', {}, 'Данни на фирмата'),
      h('p', { class: 'small muted' }, 'Влизат в бланките (договор, пълномощно) и в писмата до клиентите.'),
      input('company.name', 'Наименование', c.name, { maxlength: 150 }),
      input('company.email', 'Имейл на фирмата', c.email, { type: 'email', maxlength: 120, placeholder: 'например office@buladmin.eu', autocomplete: 'email' }, 'за контакт; с него се представяме пред Административния регистър'),
      !c.email && h('p', { class: 'small field-warn' }, 'Попълнете имейла: от 01.06.2027 Административният регистър отказва заявки без него.'),
      h('div', { class: 'grid-2' },
        input('company.eik', 'ЕИК', c.eik, { inputmode: 'numeric', maxlength: 13 }),
        input('company.vatNumber', 'ДДС номер', c.vatNumber, { maxlength: 20, placeholder: 'BG…' }, 'ако има')),
      input('company.address', 'Адрес на управление', c.address, { maxlength: 250 }),
      input('company.manager', 'Представляващ', c.manager, { maxlength: 150 })),
    h('fieldset', { class: 'stack-tight' }, h('legend', {}, 'Известия'),
      input('company.notifyEmail', 'Имейл за известия', c.notifyEmail, { maxlength: 250, placeholder: 'празно = до всички администратори' }, 'промени в Административния регистър; няколко адреса се разделят със запетая')),
    h('fieldset', { class: 'stack-tight' }, h('legend', {}, 'Банкова сметка за преводи'),
      h('p', { class: 'small muted' }, 'Показва се на клиента при плащане по банков път, в офертата и в напомнянията за плащане. Без IBAN клиентът вижда, че ще му изпратите данните.'),
      h('div', { class: 'field' }, h('label', { for: 'f-bank.iban' }, 'IBAN'),
        h('input', {
          id: 'f-bank.iban', name: 'bank.iban', value: b.iban || '', maxlength: 40, readonly: !isAdmin, autocomplete: 'off', style: 'text-transform:uppercase',
          oninput: (e) => { const v = e.target.value.replace(/\s/g, '').toUpperCase(); ibanPreview.textContent = v ? v.replace(/(.{4})/g, '$1 ').trim() : ''; },
        }), ibanPreview),
      h('div', { class: 'grid-2' },
        input('bank.holder', 'Титуляр', b.holder, { maxlength: 150 }),
        input('bank.bic', 'BIC', b.bic, { maxlength: 11, style: 'text-transform:uppercase' }, 'по желание')),
      input('bank.bank', 'Банка', b.bank, { maxlength: 100 })),
    alert,
    isAdmin && h('div', { class: 'row' }, h('button', { class: 'btn', type: 'submit' }, 'Запазете')),
    (data.saved.company || data.saved.bank) && h('p', { class: 'small muted' }, ['company', 'bank'].filter((k) => data.saved[k]).map((k) => `${k === 'company' ? 'Фирма' : 'Сметка'}: ${data.saved[k].updatedBy}, ${formatTime(data.saved[k].updatedAt)}`).join(' · ')));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const v = (name) => form.elements[name].value;
    try {
      await api('/admin/settings/org', {
        method: 'PATCH',
        body: {
          company: { name: v('company.name'), eik: v('company.eik'), vatNumber: v('company.vatNumber'), address: v('company.address'), manager: v('company.manager'), email: v('company.email'), notifyEmail: v('company.notifyEmail') },
          bank: { iban: v('bank.iban'), holder: v('bank.holder'), bic: v('bank.bic'), bank: v('bank.bank') },
        },
      });
      alert.replaceChildren();
      showFieldErrors(form, {});
      toast('Данните са запазени.');
    } catch (err) { showFieldErrors(form, err.fields); showError(alert, err.message); }
  });
  // Дошли от предупреждение „Попълнете сега“: показваме и маркираме полето.
  const focus = sessionStorage.getItem('focus-field');
  if (focus) {
    sessionStorage.removeItem('focus-field');
    setTimeout(() => { const el = form.elements[focus]; if (el) { el.scrollIntoView({ block: 'center' }); el.focus(); } }, 100);
  }
  return h('section', { class: 'card stack', id: 'org' }, h('h2', { class: 'card__title' }, 'БУЛАДМИН и банкова сметка'), form);
}
