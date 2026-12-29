// Формуляр на услуга от конструктора: секции, повтарящи се списъци (съдружници, управители) и полета.
// Записва се в същия вид като формите в catalog.js, за да минава през същата проверка (validateForm),
// включително ЕГН/ЛНЧ и ЕИК с контролна цифра и скриване на ЕГН при показване.
import { clean } from './validate.js';

export const FORM_KINDS = {
  text: 'Кратък текст',
  longtext: 'Дълъг текст',
  egn: 'ЕГН или ЛНЧ (с проверка)',
  eik: 'ЕИК или БУЛСТАТ (с проверка)',
  email: 'Имейл',
  phone: 'Телефон',
  date: 'Дата в миналото',
  day: 'Дата',
  number: 'Число',
  amount: 'Сума',
  percent: 'Процент',
  currency: 'Валута (трибуквен код)',
  yesno: 'Да или Не',
  choice: 'Избор от списък',
};
// Стойности от профила на клиента, с които полето може да се попълни предварително. ЕГН не е сред тях.
export const PREFILL = {
  city: 'Населено място', address: 'Адрес', phone: 'Телефон', contactEmail: 'Имейл', companyName: 'Наименование на фирмата', eik: 'ЕИК на фирмата',
  postalCode: 'Пощенски код', representative: 'Представляващ фирмата', representativeRole: 'Качество на представляващия',
};
const MAX_SECTIONS = 15;
const MAX_FIELDS_IN_SECTION = 30;
const NAME = /^[a-z][A-Za-z0-9]{0,30}$/;
// Данни за плащане и пароли не се събират никога. ЕГН се събира само в поле от вид „ЕГН или ЛНЧ“.
const FORBIDDEN = /(cvv|cvc|пин\b|pin\b|парола|password|номер на карта|банкова карта|дебитна карта|кредитна карта)/i;
const LOOKS_LIKE_EGN = /(егн|лнч|единен граждански|личен номер на чужденец)/i;

export function readFormDefinition(input, serviceName) {
  const errors = {};
  const src = input && typeof input === 'object' ? input : {};
  const sections = Array.isArray(src.sections) ? src.sections : [];
  if (!sections.length) errors.form = 'Добавете поне една секция с полета или изключете формуляра.';
  if (sections.length > MAX_SECTIONS) errors.form = `До ${MAX_SECTIONS} секции.`;
  const usedSections = new Set();
  const out = sections.slice(0, MAX_SECTIONS).map((s, i) => {
    const key = `form.sections.${i}`;
    const label = clean(s?.label, 120);
    if (!label) errors[`${key}.label`] = 'Напишете заглавие на секцията.';
    let name = NAME.test(s?.name || '') ? s.name : `s${i + 1}`;
    while (usedSections.has(name)) name = `${name}x`;
    usedSections.add(name);
    const list = s?.list === true;
    const section = { name, label };
    const hint = clean(s?.hint, 300);
    if (hint) section.hint = hint;
    if (list) {
      section.list = true;
      section.item = clean(s?.item, 40) || 'ред';
      if (s?.min) section.min = 1;
      const optional = clean(s?.optional, 200);
      if (optional) section.optional = optional;
    }
    const fields = Array.isArray(s?.fields) ? s.fields : [];
    if (!fields.length) errors[`${key}.label`] = errors[`${key}.label`] || 'Добавете поле в секцията.';
    if (fields.length > MAX_FIELDS_IN_SECTION) errors[`${key}.label`] = `До ${MAX_FIELDS_IN_SECTION} полета в секция.`;
    const used = new Set();
    section.fields = fields.slice(0, MAX_FIELDS_IN_SECTION).map((f, j) => {
      const fk = `${key}.fields.${j}`;
      const fl = clean(f?.label, 100);
      const kind = Object.hasOwn(FORM_KINDS, f?.kind) ? f.kind : 'text';
      if (!fl) errors[`${fk}.label`] = 'Напишете името на полето.';
      else if (FORBIDDEN.test(fl)) errors[`${fk}.label`] = 'Данни за карти и пароли не се събират през портала.';
      else if (LOOKS_LIKE_EGN.test(fl) && kind !== 'egn') errors[`${fk}.kind`] = 'За ЕГН изберете вид „ЕГН или ЛНЧ“: така се проверява и се пази скрито.';
      let fname = NAME.test(f?.name || '') ? f.name : `f${j + 1}`;
      while (used.has(fname)) fname = `${fname}x`;
      used.add(fname);
      const field = { name: fname, label: fl };
      if (kind !== 'text') field.kind = kind;
      if (f?.required === true) field.required = true;
      if (f?.wide === true || kind === 'longtext') field.wide = true;
      const fh = clean(f?.hint, 150);
      if (fh) field.hint = fh;
      const ph = clean(f?.placeholder, 100);
      if (ph) field.placeholder = ph;
      if (kind === 'longtext') field.max = 2000;
      else if (kind === 'text') field.max = Math.min(Math.max(Math.trunc(Number(f?.max)) || 200, 1), 1000);
      else if (Number(f?.max) > 0) field.max = Math.min(Math.trunc(Number(f.max)), 1000);
      if (kind === 'choice') {
        const options = (Array.isArray(f?.options) ? f.options : String(f?.options || '').split('\n')).map((o) => clean(String(o), 200)).filter(Boolean);
        const unique = [...new Set(options)].slice(0, 30);
        if (!unique.length) errors[`${fk}.options`] = 'Добавете възможностите, по една на ред.';
        field.options = unique;
      }
      if (f?.prefill && Object.hasOwn(PREFILL, f.prefill) && !['egn', 'yesno', 'choice'].includes(kind)) field.prefill = f.prefill;
      const initial = clean(f?.initial, 100);
      if (initial && !['egn', 'eik'].includes(kind)) field.initial = initial;
      // Допълнителна проверка на текст (идва от основните формуляри, пази се при редакция).
      if (kind === 'text' && typeof f?.pattern === 'string' && f.pattern.length <= 200) {
        try { new RegExp(f.pattern, 'u'); field.pattern = f.pattern; field.patternError = clean(f.patternError, 150) || 'Проверете стойността.'; } catch { /* невалиден израз: пропуска се */ }
      }
      // Показва се само ако по-горно поле от същата секция има дадена стойност.
      const cond = f?.showIf;
      if (cond && typeof cond === 'object' && cond.field) {
        const target = section.fields?.find?.((x) => x.name === cond.field);
        const before = fields.slice(0, j).some((x, k) => (NAME.test(x?.name || '') ? x.name : `f${k + 1}`) === cond.field);
        if (!before && !target) errors[`${fk}.showIf`] = 'Условието трябва да е по поле над това.';
        else if (cond.is !== undefined) field.showIf = { field: cond.field, is: clean(String(cond.is), 100) };
        else if (cond.not !== undefined) field.showIf = { field: cond.field, not: clean(String(cond.not), 100) };
      }
      return field;
    });
    if (list && typeof s?.summaryField === 'string' && section.fields.some((x) => x.name === s.summaryField)) section.summaryField = s.summaryField;
    return section;
  });
  const hasPeople = out.some((s) => s.fields.some((f) => f.kind === 'egn'));
  const definition = {
    title: clean(src.title, 200) || serviceName,
    thirdParties: src.thirdParties === undefined ? hasPeople : src.thirdParties === true,
    sections: out,
  };
  const intro = clean(src.intro, 1000, { multiline: true });
  if (intro) definition.intro = intro;
  // В описанието на заявката (вижда се в списъците) влизат само безопасни полета от първата секция без списък.
  const first = out.find((s) => !s.list);
  const safe = first?.fields.filter((f) => !['egn', 'email', 'phone', 'longtext'].includes(f.kind || 'text')).slice(0, 3).map((f) => f.name) || [];
  // Изрично зададено описание (от основните формуляри) се пази, ако сочи съществуващи безопасни полета.
  const given = Array.isArray(src.summary) ? src.summary.map((x) => {
    const sec = out.find((o) => o.name === x?.section && !o.list);
    const names = sec && Array.isArray(x.fields) ? x.fields.filter((n) => sec.fields.some((fl) => fl.name === n && !['egn', 'email', 'phone', 'longtext'].includes(fl.kind || 'text'))) : [];
    return names.length ? { section: sec.name, fields: names.slice(0, 5) } : null;
  }).filter(Boolean) : [];
  if (given.length) definition.summary = given;
  else if (safe.length) definition.summary = [{ section: first.name, fields: safe }];
  return { definition, errors };
}
