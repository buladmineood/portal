// „Моите фирми“: клиентът следи свои фирми в Търговския регистър и БУЛСТАТ и кани други хора към тях.
// Справките са публични данни от регистрите. Проверката е веднъж на ден, на порции, за да не натоварва регистрите.
import { b64url, randomToken, sha256 } from './crypto.js';
import { HttpError } from './errors.js';
import { clean, isValidEik, isValidEmail } from './validate.js';

const DAY_MS = 24 * 3600 * 1000;
const INVITE_DAYS = 14;
const MAX_COMPANIES = 20;
const MAX_MEMBERS = 10;
const CHECKS_PER_RUN = 25;
export const ROLES = ['Собственик', 'Заявява и плаща', 'Само преглед'];
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
const hashToken = async (token) => b64url(await sha256(token));

// Полетата, които се следят. Стойностите са текст, за да се сравняват и показват лесно.
export const WATCHED = [
  ['name', 'Наименование'],
  ['status', 'Състояние'],
  ['address', 'Седалище и адрес'],
  ['representatives', 'Управление и представителство'],
  ['owners', 'Собственици'],
  ['capital', 'Капитал'],
  ['subject', 'Предмет на дейност'],
];

const addressLine = (a) => (a ? [a.postalCode, a.city, a.district, a.street].filter(Boolean).join(', ') : '');
const people = (list) => (list || []).map((p) => (typeof p === 'string' ? p : [p.name, p.role].filter(Boolean).join(' – '))).filter(Boolean).sort((x, y) => x.localeCompare(y, 'bg')).join('; ');

// Кратък запис на състоянието от справката. Няма ЕГН: регистрите не ги показват публично, а ние не ги търсим.
export function snapshotOf(result) {
  const tr = result.tradeRegister?.data;
  const bs = result.bulstat?.data;
  const s = result.summary;
  if (!s) return null;
  return {
    name: s.name || '',
    status: s.status || '',
    address: addressLine(s.address),
    representatives: people(s.representatives),
    owners: people(tr?.owners),
    capital: tr?.capital || '',
    subject: tr?.subject || bs?.activity || '',
    source: s.source,
  };
}

export function diffSnapshots(before, after) {
  if (!before || !after) return [];
  return WATCHED.filter(([key]) => (before[key] || '') !== (after[key] || '') && (after[key] || before[key]))
    .map(([key, label]) => ({ key, label, oldValue: before[key] || '', newValue: after[key] || '' }));
}

export function createCompanies(deps) {
  const {
    env, store, now, nowIso, json, readBody, requireSession, requireClient, sendMail, lookup, displayName,
  } = deps;
  const nowMs = () => now().getTime();

  const parse = (text) => {
    try { return JSON.parse(text || 'null'); } catch { return null; }
  };
  const isWatched = (c) => c.watchTR !== 'Не' || c.watchBulstat !== 'Не';

  // Достъпът е през собственост или активно членство. Връща ролята.
  async function access(client, companyId) {
    const [company] = await store.find('companies', 'id', companyId);
    if (!company || !isWatched(company)) throw new HttpError(404, 'Фирмата не е намерена.');
    if (company.ownerClientId === client.id) return { company, role: 'Собственик' };
    const member = (await store.find('members', 'companyId', companyId)).find((m) => m.clientId === client.id && m.memberStatus === 'Активен');
    if (!member) throw new HttpError(404, 'Фирмата не е намерена.');
    return { company, role: member.memberRole, member };
  }
  const requireOwner = (role) => {
    if (role !== 'Собственик') throw new HttpError(403, 'Само собственикът може да прави това.');
  };

  const publicCompany = (c, role, newChanges = 0) => ({
    id: c.id, eik: c.eik, companyName: c.companyName, registry: c.registry, role, watchEmail: c.watchEmail !== 'Не',
    snapshot: parse(c.snapshot), lastCheckedAt: c.lastCheckedAt, lastChangeAt: c.lastChangeAt, newChanges,
  });
  const publicChange = (r) => ({
    id: r.id, detectedAt: r.detectedAt, source: r.source, changedField: r.changedField, oldValue: r.oldValue, newValue: r.newValue, reviewStatus: r.reviewStatus,
  });
  const publicMember = (m) => ({
    id: m.id, email: m.inviteEmail, role: m.memberRole, status: m.memberStatus, acceptedAt: m.acceptedAt, invitedAt: m.createdAt,
  });

  async function listCompanies(request) {
    const client = await requireClient(await requireSession(request));
    const [owned, memberships] = await Promise.all([
      store.find('companies', 'ownerClientId', client.id),
      store.find('members', 'clientId', client.id),
    ]);
    const rows = owned.filter(isWatched).map((c) => [c, 'Собственик']);
    for (const m of memberships.filter((x) => x.memberStatus === 'Активен')) {
      const [c] = await store.find('companies', 'id', m.companyId);
      if (c && isWatched(c) && c.ownerClientId !== client.id) rows.push([c, m.memberRole]);
    }
    const out = [];
    for (const [c, role] of rows) {
      const changes = await store.find('registerChanges', 'companyId', c.id);
      out.push(publicCompany(c, role, changes.filter((x) => x.reviewStatus === 'Нова').length));
    }
    return json({ companies: out.sort((a, b) => a.companyName.localeCompare(b.companyName, 'bg')), roles: ROLES });
  }

  async function addCompany(request) {
    const client = await requireClient(await requireSession(request));
    const eik = clean((await readBody(request)).eik, 13);
    if (!isValidEik(eik)) throw new HttpError(422, 'Този ЕИК/БУЛСТАТ не е валиден. Проверете цифрите.', { eik: 'Невалиден ЕИК/БУЛСТАТ.' });
    const owned = await store.find('companies', 'ownerClientId', client.id);
    const existing = owned.find((c) => c.eik === eik);
    if (existing && isWatched(existing)) throw new HttpError(409, 'Вече следите тази фирма.');
    if (owned.filter(isWatched).length >= MAX_COMPANIES) throw new HttpError(422, `Може да следите до ${MAX_COMPANIES} фирми.`);
    const result = await lookup(eik);
    const snapshot = snapshotOf(result);
    if (!snapshot) throw new HttpError(404, 'Не намерихме този ЕИК в Търговския регистър или БУЛСТАТ.');
    const at = nowIso();
    const fields = {
      updatedAt: at, eik, companyName: snapshot.name, registry: snapshot.source === 'Търговски регистър' ? 'Търговски регистър' : 'БУЛСТАТ',
      ownerClientId: client.id, watchTR: 'Да', watchBulstat: 'Да', watchEmail: 'Да', snapshot: JSON.stringify(snapshot), lastCheckedAt: at,
    };
    let company;
    if (existing) {
      await store.update('companies', existing.id, fields);
      company = { ...existing, ...fields };
    } else {
      company = { id: `CO-${crypto.randomUUID()}`, createdAt: at, ...fields };
      await store.create('companies', company);
    }
    return json({ company: publicCompany(company, 'Собственик') }, 201);
  }

  async function getCompany(request, id) {
    const client = await requireClient(await requireSession(request));
    const { company, role } = await access(client, id);
    const [changes, members, requests] = await Promise.all([
      store.find('registerChanges', 'companyId', id),
      role === 'Собственик' ? store.find('members', 'companyId', id) : [],
      store.find('requests', 'companyId', id),
    ]);
    return json({
      company: publicCompany(company, role, changes.filter((x) => x.reviewStatus === 'Нова').length),
      changes: changes.sort((a, b) => String(b.detectedAt).localeCompare(String(a.detectedAt))).slice(0, 100).map(publicChange),
      members: members.filter((m) => m.memberStatus !== 'Премахнат').map(publicMember),
      requests: role === 'Само преглед' ? [] : requests.map((r) => ({ id: r.id, service: r.service, requestStatus: r.requestStatus, createdAt: r.createdAt })),
    });
  }

  async function updateCompany(request, id) {
    const client = await requireClient(await requireSession(request));
    const { company, role } = await access(client, id);
    requireOwner(role);
    const body = await readBody(request);
    const patch = { updatedAt: nowIso() };
    if (body.watchEmail !== undefined) patch.watchEmail = body.watchEmail ? 'Да' : 'Не';
    if (body.stop === true) Object.assign(patch, { watchTR: 'Не', watchBulstat: 'Не' });
    await store.update('companies', id, patch);
    if (body.stop === true) {
      for (const m of await store.find('members', 'companyId', id)) {
        if (m.memberStatus !== 'Премахнат') await store.update('members', m.id, { memberStatus: 'Премахнат', inviteTokenHash: '' });
      }
      return json({ ok: true });
    }
    return json({ company: publicCompany({ ...company, ...patch }, role) });
  }

  async function acknowledge(request, id) {
    const client = await requireClient(await requireSession(request));
    const { role } = await access(client, id);
    if (role === 'Само преглед') throw new HttpError(403, 'Нямате право да потвърждавате промени.');
    const body = await readBody(request);
    const decision = body.suspicious === true ? 'Съмнителна' : 'Потвърдена от клиента';
    const ids = Array.isArray(body.ids) ? body.ids.map(String) : null;
    const at = nowIso();
    let count = 0;
    for (const change of await store.find('registerChanges', 'companyId', id)) {
      if (change.reviewStatus !== 'Нова' || (ids && !ids.includes(change.id))) continue;
      await store.update('registerChanges', change.id, { reviewStatus: decision, acknowledgedAt: at });
      count++;
    }
    // Съмнителна промяна по фирмата се вижда от служител, за да помогне на клиента.
    if (decision === 'Съмнителна' && count && env.MAIL_ACCOUNTS) {
      const [company] = await store.find('companies', 'id', id);
      await sendMail(env.MAIL_NOREPLY, env.MAIL_ACCOUNTS, `Съмнителна промяна по фирма с ЕИК ${company.eik}`, {
        title: 'Клиент отбеляза промяна като съмнителна',
        paragraphs: [`${displayName(client)} отбеляза промяна в регистъра като непозната. Свържете се с клиента.`],
        details: [['Фирма', company.companyName], ['ЕИК', company.eik]],
      });
    }
    return json({ updated: count });
  }

  // --- Покани ---

  async function invite(request, id) {
    const client = await requireClient(await requireSession(request));
    const { company, role } = await access(client, id);
    requireOwner(role);
    const body = await readBody(request);
    const email = clean(body.email, 200).toLowerCase();
    const memberRole = ROLES.includes(body.role) && body.role !== 'Собственик' ? body.role : 'Само преглед';
    if (!isValidEmail(email)) throw new HttpError(422, 'Напишете валиден имейл.', { email: 'Невалиден имейл.' });
    if (email === String(client.contactEmail || '').toLowerCase()) throw new HttpError(422, 'Не може да поканите себе си.', { email: 'Това е Вашият имейл.' });
    const members = (await store.find('members', 'companyId', id)).filter((m) => ['Поканен', 'Активен'].includes(m.memberStatus));
    if (members.some((m) => m.inviteEmail === email)) throw new HttpError(409, 'Този човек вече е поканен.');
    if (members.length >= MAX_MEMBERS) throw new HttpError(422, `Може да поканите до ${MAX_MEMBERS} души.`);
    const token = randomToken();
    const member = {
      id: `M-${crypto.randomUUID()}`, createdAt: nowIso(), companyId: id, clientId: '', inviteEmail: email, memberRole, memberStatus: 'Поканен',
      invitedBy: displayName(client), inviteTokenHash: await hashToken(token), inviteExpires: iso(nowMs() + INVITE_DAYS * DAY_MS),
    };
    await store.create('members', member);
    await sendMail(env.MAIL_NOREPLY, email, `Покана за ${company.companyName} в Портал БУЛАДМИН`, {
      title: 'Поканени сте към фирма',
      paragraphs: [
        `${displayName(client)} Ви кани да виждате фирмата в Портал БУЛАДМИН.`,
        'Ако не очаквате тази покана, не правете нищо: тя изтича сама.',
      ],
      details: [['Фирма', company.companyName], ['ЕИК', company.eik], ['Права', memberRole], ['Валидна', `${INVITE_DAYS} дни`]],
      action: { label: 'Приемете поканата', url: `${env.PORTAL_ORIGIN}/account.html#/invite/${token}` },
    });
    return json({ member: publicMember(member) }, 201);
  }

  async function updateMember(request, id, memberId) {
    const client = await requireClient(await requireSession(request));
    const { role } = await access(client, id);
    requireOwner(role);
    const [m] = await store.find('members', 'id', memberId);
    if (!m || m.companyId !== id) throw new HttpError(404, 'Членът не е намерен.');
    const body = await readBody(request);
    const patch = {};
    if (body.remove === true) Object.assign(patch, { memberStatus: 'Премахнат', inviteTokenHash: '' });
    else if (ROLES.includes(body.role) && body.role !== 'Собственик') patch.memberRole = body.role;
    else throw new HttpError(422, 'Изберете права.');
    await store.update('members', memberId, patch);
    return json({ member: publicMember({ ...m, ...patch }) });
  }

  // Поканата важи за всеки клиентски профил, който я отвори: имейлът служи само за доставка.
  async function acceptInvite(request) {
    const client = await requireClient(await requireSession(request));
    const token = clean((await readBody(request)).token, 100);
    if (!token) throw new HttpError(422, 'Невалидна покана.');
    const [m] = await store.find('members', 'inviteTokenHash', await hashToken(token));
    if (!m || m.memberStatus !== 'Поканен') throw new HttpError(404, 'Поканата не е валидна или вече е използвана.');
    if (Date.parse(m.inviteExpires) < nowMs()) throw new HttpError(410, 'Поканата е изтекла. Помолете за нова.');
    const [company] = await store.find('companies', 'id', m.companyId);
    if (!company || !isWatched(company)) throw new HttpError(404, 'Фирмата вече не се следи.');
    if (company.ownerClientId === client.id) throw new HttpError(409, 'Вие сте собственик на тази фирма.');
    await store.update('members', m.id, { clientId: client.id, memberStatus: 'Активен', acceptedAt: nowIso(), inviteTokenHash: '' });
    return json({ companyId: company.id, companyName: company.companyName });
  }

  // --- Ежедневна проверка ---

  async function daily() {
    const t = nowMs();
    const due = (await store.list('companies'))
      .filter((c) => isWatched(c) && (!c.lastCheckedAt || t - Date.parse(c.lastCheckedAt) >= DAY_MS - 3600 * 1000))
      .sort((a, b) => String(a.lastCheckedAt).localeCompare(String(b.lastCheckedAt)))
      .slice(0, CHECKS_PER_RUN);
    let checked = 0;
    let changed = 0;
    for (const c of due) {
      try {
        const result = await lookup(c.eik);
        const after = snapshotOf(result);
        // При временна грешка на регистъра не се записва нищо, за да не се отчете фалшива промяна.
        if (!after || !result.complete) continue;
        const before = parse(c.snapshot);
        const diffs = diffSnapshots(before, after);
        const at = nowIso();
        for (const d of diffs) {
          await store.create('registerChanges', {
            id: `RC-${crypto.randomUUID()}`, detectedAt: at, companyId: c.id, eik: c.eik,
            source: after.source === 'Търговски регистър' ? 'Търговски регистър' : 'БУЛСТАТ',
            changedField: d.label, oldValue: d.oldValue, newValue: d.newValue, reviewStatus: 'Нова',
          });
        }
        await store.update('companies', c.id, {
          snapshot: JSON.stringify(after), lastCheckedAt: at, companyName: after.name || c.companyName,
          ...(diffs.length ? { lastChangeAt: at } : {}),
        });
        checked++;
        if (diffs.length) {
          changed++;
          if (c.watchEmail !== 'Не') await notifyChange(c, diffs);
        }
      } catch (err) {
        console.error('company check failed', err.message);
      }
    }
    return { companies: checked, companyChanges: changed };
  }

  async function notifyChange(company, diffs) {
    const recipients = new Set();
    const [owner] = await store.find('clients', 'id', company.ownerClientId);
    if (owner?.contactEmail) recipients.add(owner.contactEmail);
    for (const m of await store.find('members', 'companyId', company.id)) {
      if (m.memberStatus !== 'Активен') continue;
      const [c] = await store.find('clients', 'id', m.clientId);
      if (c?.contactEmail) recipients.add(c.contactEmail);
    }
    for (const to of recipients) {
      await sendMail(env.MAIL_NOREPLY, to, `Промяна в регистъра: ${company.companyName}`, {
        title: 'Има промяна по Ваша фирма',
        paragraphs: [
          'При ежедневната проверка в регистрите открихме промяна. Ако не я очаквате, отбележете я като непозната в портала и ще се свържем с Вас.',
        ],
        details: [['Фирма', company.companyName], ['ЕИК', company.eik], ...diffs.map((d) => [d.label, 'променено'])],
        action: { label: 'Вижте промяната', url: `${env.PORTAL_ORIGIN}/account.html#/companies/${company.id}` },
      });
    }
  }

  const routes = [
    ['GET', /^\/api\/companies$/, listCompanies],
    ['POST', /^\/api\/companies$/, addCompany],
    ['GET', /^\/api\/companies\/([\w-]{1,60})$/, getCompany],
    ['PATCH', /^\/api\/companies\/([\w-]{1,60})$/, updateCompany],
    ['POST', /^\/api\/companies\/([\w-]{1,60})\/changes\/ack$/, acknowledge],
    ['POST', /^\/api\/companies\/([\w-]{1,60})\/members$/, invite],
    ['PATCH', /^\/api\/companies\/([\w-]{1,60})\/members\/([\w-]{1,60})$/, updateMember],
    ['POST', /^\/api\/invites\/accept$/, acceptInvite],
  ];
  return {
    route(request, path) {
      for (const [method, pattern, fn] of routes) {
        if (request.method !== method) continue;
        const m = path.match(pattern);
        if (m) return fn(request, ...m.slice(1));
      }
      return null;
    },
    daily,
    // За нова заявка от името на фирма: собственик или член с право да заявява.
    async canRequestFor(client, companyId) {
      try {
        const { company, role } = await access(client, companyId);
        return role === 'Само преглед' ? null : company;
      } catch {
        return null;
      }
    },
  };
}
