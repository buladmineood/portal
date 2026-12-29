// Бланки на БУЛАДМИН: договор, пълномощно, протокол и други.
// Текстът на бланката е обикновен текст с прости правила, а полетата се пишат като {{клиент.име}}.
// Всичко, което влиза в страницата, минава през esc(): стойностите идват от клиенти и оператори.
import { esc } from './email.js';

// Полетата, които бланката може да ползва. Ключът е на български, за да се чете от служителите.
export const FIELDS = [
  ['дата', 'Днешна дата'],
  ['заявка.номер', 'Номер на заявката'],
  ['заявка.услуга', 'Услуга'],
  ['заявка.категория', 'Категория на услугата'],
  ['заявка.институция', 'Институция, в която се подава'],
  ['клиент.име', 'Име или наименование на клиента'],
  ['клиент.вид', 'Физическо или юридическо лице'],
  ['клиент.егн', 'ЕГН на клиента или на представляващия'],
  ['клиент.еик', 'ЕИК на клиента'],
  ['клиент.номер', '„ЕИК …“ за фирма или „ЕГН …“ за физическо лице'],
  ['клиент.представляващ', 'Представляващ'],
  ['клиент.адрес', 'Адрес на клиента'],
  ['клиент.телефон', 'Телефон'],
  ['клиент.имейл', 'Имейл'],
  ['оферта.общо', 'Обща сума по офертата'],
  ['оферта.редове', 'Редовете на офертата като таблица'],
  ['доставка.начин', 'Начин на доставка'],
  ['буладмин.наименование', 'Наименованието на БУЛАДМИН'],
  ['буладмин.еик', 'ЕИК на БУЛАДМИН'],
  ['буладмин.адрес', 'Седалище на БУЛАДМИН'],
  ['буладмин.представляващ', 'Представляващ БУЛАДМИН'],
  ['служител.име', 'Служителят, който подготвя документа'],
];
const KNOWN = new Set(FIELDS.map(([key]) => key));
const BLANK = '…………………………';
const PLACEHOLDER = /\{\{\s*([\p{L}.]+)\s*\}\}/gu;

export const formatEur = (cents) =>
  `${(Number(cents || 0) / 100).toLocaleString('bg-BG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

// „25“, „25,5“ и „25.50“ са 2550 евроцента. Връща null при невалидна сума.
export function parseAmount(value) {
  if (typeof value === 'number') value = String(value);
  if (typeof value !== 'string') return null;
  const text = value.replace(/\s|€/g, '').replace(',', '.');
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(text)) return null;
  return Math.round(Number(text) * 100);
}

const DATE = new Intl.DateTimeFormat('bg-BG', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Sofia' });
// Intl вече добавя „г.“ след годината.
export const formatDate = (iso) => DATE.format(new Date(iso));

// Стойностите за полетата от данните на заявката. ЕГН влиза само в документ, който служител създава изрично.
export function fieldValues({ client = {}, record = {}, offer, operator, company = {}, at }) {
  const isCompany = client.personType === 'Юридическо лице';
  const name = isCompany
    ? client.companyName
    : [client.firstName, client.middleName, client.lastName].filter(Boolean).join(' ');
  const address = [client.postalCode && `${client.postalCode}`, client.city && `гр. ${client.city}`, client.address].filter(Boolean).join(', ');
  const lines = offer ? safeLines(offer.offerLines) : [];
  return {
    'дата': formatDate(at),
    'заявка.номер': record.id,
    'заявка.услуга': record.service,
    'заявка.категория': record.serviceCategory,
    'заявка.институция': record.institution,
    'клиент.име': name,
    'клиент.вид': client.personType,
    'клиент.егн': isCompany ? client.representativeEgn : client.egn,
    'клиент.еик': client.eik,
    'клиент.номер': isCompany ? (client.eik ? `ЕИК ${client.eik}` : '') : (client.egn ? `ЕГН ${client.egn}` : ''),
    'клиент.представляващ': isCompany ? client.representative : name,
    'клиент.адрес': address,
    'клиент.телефон': client.phone,
    'клиент.имейл': client.contactEmail,
    'оферта.общо': offer ? formatEur(offer.totalCents) : '',
    'оферта.редове': lines.length ? { table: lines } : '',
    'доставка.начин': record.deliveryMethod || offer?.deliveryMethod,
    'буладмин.наименование': company.name,
    'буладмин.еик': company.eik,
    'буладмин.адрес': company.address,
    'буладмин.представляващ': company.manager,
    'служител.име': operator?.fullName || '',
  };
}

export function safeLines(json) {
  try {
    const lines = JSON.parse(json || '[]');
    return Array.isArray(lines) ? lines.filter((l) => l && typeof l.label === 'string') : [];
  } catch {
    return [];
  }
}

// Неизвестните полета в текста на бланката. Показват се на служителя, преди да публикува.
export function unknownFields(content) {
  return [...new Set([...String(content || '').matchAll(PLACEHOLDER)].map((m) => m[1]).filter((key) => !KNOWN.has(key)))];
}

function linesTable(lines) {
  const rows = lines.map((l) => `<tr><td>${esc(l.label)}</td><td class="num">${esc(formatEur(l.amountCents))}</td></tr>`).join('');
  const total = lines.reduce((sum, l) => sum + Number(l.amountCents || 0), 0);
  return `<table class="lines"><tbody>${rows}</tbody><tfoot><tr><td>Общо</td><td class="num">${esc(formatEur(total))}</td></tr></tfoot></table>`;
}

// Попълва ред от текста. Празно поле остава като място за ръчно попълване.
function fillInline(text, values) {
  let out = '';
  let last = 0;
  for (const m of text.matchAll(PLACEHOLDER)) {
    out += esc(text.slice(last, m.index));
    const value = values[m[1]];
    out += value && typeof value === 'string' ? `<strong>${esc(value)}</strong>` : `<span class="blank">${BLANK}</span>`;
    last = m.index + m[0].length;
  }
  out += esc(text.slice(last));
  return out.replace(/_{4,}/g, `<span class="blank">${BLANK}</span>`);
}

/*
  Правила за текста на бланката:
  # Заглавие          голямо заглавие в средата
  ## Раздел           заглавие на раздел
  - точка             ред от списък
  {{оферта.редове}}   сам на ред: таблица с цените
  [[подписи: А | Б]]  място за подпис на двете страни
  ____               място за ръчно попълване
  празен ред          нов абзац
*/
export function renderContent(content, values) {
  const blocks = String(content || '').replace(/\r\n?/g, '\n').split(/\n{2,}/);
  const html = [];
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!lines.length) continue;
    let list = [];
    const flushList = () => {
      if (list.length) html.push(`<ul>${list.map((item) => `<li>${fillInline(item, values)}</li>`).join('')}</ul>`);
      list = [];
    };
    let para = [];
    const flushPara = () => {
      if (para.length) html.push(`<p>${para.map((l) => fillInline(l, values)).join('<br>')}</p>`);
      para = [];
    };
    for (const line of lines) {
      const signatures = line.match(/^\[\[подписи:(.*)\]\]$/u);
      if (line.startsWith('- ')) { flushPara(); list.push(line.slice(2)); continue; }
      flushList();
      if (line.startsWith('## ')) { flushPara(); html.push(`<h2>${fillInline(line.slice(3), values)}</h2>`); }
      else if (line.startsWith('# ')) { flushPara(); html.push(`<h1>${fillInline(line.slice(2), values)}</h1>`); }
      else if (/^\{\{\s*оферта\.редове\s*\}\}$/u.test(line)) {
        flushPara();
        const table = values['оферта.редове']?.table;
        html.push(table ? linesTable(table) : `<p><span class="blank">${BLANK}</span></p>`);
      } else if (signatures) {
        flushPara();
        const parties = signatures[1].split('|').map((p) => p.trim()).filter(Boolean).slice(0, 3);
        html.push(`<div class="signs">${parties.map((p) => `<div class="sign"><div class="sign-line"></div><div>${fillInline(p, values)}</div></div>`).join('')}</div>`);
      } else para.push(line);
    }
    flushPara();
    flushList();
  }
  return html.join('\n');
}

// Печатна страница A4 с бланката на БУЛАДМИН. Без скриптове; изтегля се и се отпечатва от браузъра.
export function documentPage({ origin, title, bodyHtml, footer, signedNote }) {
  return `<!DOCTYPE html>
<html lang="bg"><head><meta charset="utf-8"><title>${esc(title)}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
@font-face{font-family:Onest;src:url(${origin}/assets/fonts/onest-cyrillic-wght.woff2) format("woff2");font-weight:100 900}
@font-face{font-family:Onest;src:url(${origin}/assets/fonts/onest-latin-wght.woff2) format("woff2");font-weight:100 900;unicode-range:U+0000-00FF}
@page{size:A4;margin:18mm 18mm 20mm}
*{box-sizing:border-box}
body{margin:0;background:#f3efe6;color:#10294c;font:400 11pt/1.55 Onest,"Segoe UI",Arial,sans-serif}
.sheet{max-width:210mm;margin:24px auto;background:#fff;padding:18mm;position:relative;overflow:hidden;box-shadow:0 1px 3px rgba(16,41,76,.12)}
.sheet:before,.sheet:after{content:"";position:absolute;border-radius:50%;pointer-events:none}
.sheet:before{width:120mm;height:120mm;right:-86mm;top:-86mm;border:3mm solid #b5862a}
.sheet:after{width:120mm;height:120mm;right:-92mm;top:-80mm;border:3mm solid #10294c}
header{display:flex;align-items:center;gap:10px;margin-bottom:12mm}
header img{height:12mm}
header b{font-weight:700;font-size:15pt;letter-spacing:-.035em}
h1{font-weight:700;font-size:15pt;letter-spacing:-.035em;text-align:center;margin:6mm 0 5mm}
h2{font-weight:650;font-size:11.5pt;margin:5mm 0 2mm}
p{margin:0 0 3mm}
ul{margin:0 0 3mm;padding-left:6mm}
.blank{color:#4a5a73}
table.lines{width:100%;border-collapse:collapse;margin:2mm 0 4mm}
table.lines td{border-bottom:1px solid #dcd7cb;padding:2mm 1mm}
table.lines tfoot td{font-weight:700;border-bottom:0}
.num{text-align:right;white-space:nowrap}
.signs{display:flex;gap:12mm;margin:14mm 0 4mm}
.sign{flex:1;font-size:10pt;color:#4a5a73}
.sign-line{border-bottom:1px solid #10294c;height:12mm;margin-bottom:2mm}
.signed{margin-top:8mm;padding:3mm 4mm;border:1px solid #dcd7cb;background:#fbfaf7;font-size:10pt}
footer{margin-top:12mm;padding-top:3mm;border-top:1px solid #dcd7cb;font-size:8.5pt;color:#4a5a73;display:flex;justify-content:space-between;gap:8mm}
@media (max-width:700px){.sheet{margin:0;padding:20px}.sheet:before,.sheet:after{display:none}.signs{flex-direction:column;gap:6mm}}
@media print{body{background:#fff}.sheet{margin:0;padding:0;box-shadow:none;max-width:none}.sheet:before,.sheet:after{display:none}}
</style></head>
<body><main class="sheet">
<header><img src="${origin}/assets/img/buladmin-mark.svg" alt=""><b>БУЛАДМИН</b></header>
${bodyHtml}
${signedNote ? `<div class="signed">${esc(signedNote)}</div>` : ''}
<footer><span>${esc(footer)}</span><span>portal.buladmin.eu</span></footer>
</main></body></html>`;
}

export const DOCUMENT_CSP = (origin) =>
  `default-src 'none'; style-src 'unsafe-inline'; img-src ${origin}; font-src ${origin}; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`;

// Примерни бланки по одобрената концепция. Добавят се с един бутон и после се редактират.
export const DEFAULT_TEMPLATES = [
  {
    templateName: 'Договор за поръчка',
    templateCategory: 'Договор',
    signMethod: 'Потвърждение в портала',
    content: `# ДОГОВОР ЗА ПОРЪЧКА

Днес, {{дата}}, между:

1. {{буладмин.наименование}}, ЕИК {{буладмин.еик}}, със седалище {{буладмин.адрес}}, представлявано от {{буладмин.представляващ}}, наричано по-долу ИЗПЪЛНИТЕЛ, и
2. {{клиент.име}}, {{клиент.номер}}, с адрес {{клиент.адрес}}, наричан по-долу ВЪЗЛОЖИТЕЛ,

се сключи този договор за следното:

## I. Предмет

1. Възложителят възлага, а Изпълнителят приема да извърши услугата „{{заявка.услуга}}“ по заявка № {{заявка.номер}}.

## II. Цена и плащане

{{оферта.редове}}

2. Възложителят плаща сумата преди началото на работата, с банков превод или по друг начин, посочен в Портал БУЛАДМИН.

## III. Срокове

3. Изпълнителят подава искането до 1 работен ден след плащането и получаването на всички документи. Срокът за издаване се определя от институцията.

## IV. Права и задължения

4. Изпълнителят отговаря за правилното подготвяне и подаване на документите. Решението по искането е на институцията и Изпълнителят не гарантира изхода.
5. Възложителят предоставя верни и пълни данни и документи в сроковете, посочени в портала.

[[подписи: ИЗПЪЛНИТЕЛ: {{буладмин.наименование}} | ВЪЗЛОЖИТЕЛ: {{клиент.име}}]]`,
  },
  {
    templateName: 'Пълномощно пред институция',
    templateCategory: 'Пълномощно',
    signMethod: 'Нотариална заверка',
    content: `# ПЪЛНОМОЩНО

Долуподписаният/ата {{клиент.представляващ}}, ЕГН {{клиент.егн}}, с адрес {{клиент.адрес}}, лична карта № ____, издадена на ____ от МВР,

## УПЪЛНОМОЩАВАМ

{{служител.име}}, служител на {{буладмин.наименование}}, ЕИК {{буладмин.еик}},

да ме представлява пред {{заявка.институция}} със следните права:

- да подава от мое име искане по заявка № {{заявка.номер}} („{{заявка.услуга}}“);
- да подава и получава документите, свързани с искането, и да плаща дължимите такси;
- да получи издадения документ и да го изпрати до мен по посочения от мен начин.

Пълномощното не дава право на преупълномощаване.

Дата: {{дата}}

[[подписи: Упълномощител: {{клиент.представляващ}}]]`,
  },
  {
    templateName: 'Приемо-предавателен протокол',
    templateCategory: 'Протокол',
    signMethod: 'Потвърждение в портала',
    content: `# ПРИЕМО-ПРЕДАВАТЕЛЕН ПРОТОКОЛ

Днес, {{дата}}, {{буладмин.наименование}}, ЕИК {{буладмин.еик}}, като ПРЕДАВАЩ, предаде, а {{клиент.име}} като ПРИЕМАЩ, прие документите по заявка № {{заявка.номер}} („{{заявка.услуга}}“).

Документите са предадени чрез: {{доставка.начин}}.

С подписването на протокола ПРИЕМАЩИЯТ потвърждава, че е получил документите в цялост.

[[подписи: ПРЕДАЛ: {{служител.име}}, за БУЛАДМИН | ПРИЕЛ: {{клиент.име}}]]`,
  },
];
