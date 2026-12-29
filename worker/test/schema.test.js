import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import schema from '../src/schema.json' with { type: 'json' };

// SharePoint отказва колона с име, което вече има вграден смисъл, и не създава повече от 20 индекса в таблица.
// Тези проверки хващат грешката тук, а не по средата на scripts/provision.mjs.
const RESERVED = new Set([
  'title', 'id', 'created', 'modified', 'author', 'editor', 'attachments', 'contenttype', 'contenttypeid',
  'version', 'guid', 'order', 'path', 'fileref', 'fileleafref', 'linktitle', 'edit', 'docicon', 'itemchildcount',
  'folderchildcount', 'appauthor', 'appeditor', 'compliance', 'body',
]);
const KINDS = new Set(['text', 'multiline', 'date', 'choice']);
const MAX_INDEXES = 20;

test('schema: таблиците имат различни имена в SharePoint', () => {
  const titles = Object.values(schema).map((def) => def.title);
  assert.equal(new Set(titles).size, titles.length);
  for (const def of Object.values(schema)) {
    assert.ok(def.title.startsWith('Портал - '), def.title);
    assert.ok(def.titleLabel, `${def.title}: липсва надпис на колоната Title`);
  }
});

test('schema: колоните могат да се създадат в SharePoint', () => {
  for (const [key, def] of Object.entries(schema)) {
    const names = def.columns.map((c) => c.name);
    const labels = def.columns.map((c) => c.label);
    assert.equal(new Set(names).size, names.length, `${key}: повтарящо се име на колона`);
    assert.equal(new Set(labels).size, labels.length, `${key}: повтарящ се надпис на колона`);
    for (const c of def.columns) {
      assert.match(c.name, /^[a-z][A-Za-z0-9]{1,31}$/, `${key}.${c.name}: името трябва да е латиница без интервали`);
      assert.ok(!RESERVED.has(c.name.toLowerCase()), `${key}.${c.name}: запазено име в SharePoint`);
      assert.ok(KINDS.has(c.kind), `${key}.${c.name}: непознат вид ${c.kind}`);
      assert.ok(c.label && c.label.length <= 255, `${key}.${c.name}: липсва надпис`);
      if (c.kind === 'choice') {
        assert.ok(Array.isArray(c.choices) && c.choices.length > 0, `${key}.${c.name}: няма възможности`);
        assert.equal(new Set(c.choices).size, c.choices.length, `${key}.${c.name}: повтаряща се възможност`);
      } else {
        assert.equal(c.choices, undefined, `${key}.${c.name}: възможности има само при choice`);
      }
    }
    const indexes = def.columns.filter((c) => c.indexed).length + 1; // + колоната Title
    assert.ok(indexes <= MAX_INDEXES, `${key}: ${indexes} индекса, а SharePoint позволява ${MAX_INDEXES}`);
  }
});

test('schema: всяко поле, по което кодът търси, е индексирано', () => {
  // Graph отказва $filter по неиндексирана колона, щом таблицата порасне.
  const dir = new URL('../src/', import.meta.url);
  const source = readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n');
  const lookups = [...source.matchAll(/store\.find\('(\w+)', '(\w+)'/g)].map(([, table, field]) => [table, field]);
  assert.ok(lookups.length > 0);
  for (const [table, field] of lookups) {
    assert.ok(schema[table], `непозната таблица ${table}`);
    if (field === 'id') continue;
    const column = schema[table].columns.find((c) => c.name === field);
    assert.ok(column?.indexed, `${table}.${field} се търси, но не е индексирано`);
  }
});

test('schema: сумите и плащанията пазят само нужното', () => {
  // Данни на карта никога не влизат в базата: плащането с карта минава изцяло при платежния оператор.
  const paymentColumns = ['payments', 'paymentEvents'].flatMap((key) => schema[key].columns.map((c) => c.name.toLowerCase()));
  for (const forbidden of ['card', 'pan', 'cvv', 'cvc', 'expiry', 'expmonth', 'expyear']) {
    assert.ok(!paymentColumns.some((n) => n.startsWith(forbidden)), `колона за ${forbidden} не трябва да има`);
  }
  // Парите се пазят в евроценти като цяло число в текст, за да няма грешки от закръгляне.
  for (const [key, def] of Object.entries(schema)) {
    for (const c of def.columns.filter((x) => /Cents$/.test(x.name))) assert.equal(c.kind, 'text', `${key}.${c.name}`);
  }
  assert.ok(schema.paymentEvents, 'нужна е таблица за събитията от оператора, за да не се обработи плащане два пъти');
});
