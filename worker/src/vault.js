// „Моите документи“: лични документи на клиента със срок на валидност (лична карта, пълномощно и др.).
// Вижда ги само клиентът. Служител вижда файла едва когато клиентът го приложи към заявка: тогава се прави копие.
import { HttpError } from './errors.js';
import { clean } from './validate.js';

const DAY_MS = 24 * 3600 * 1000;
export const DOC_TYPES = ['Лична карта', 'Паспорт', 'Шофьорска книжка', 'Пълномощно', 'Нотариален акт', 'Скица', 'Удостоверение', 'Талон на МПС', 'Договор', 'Друго'];
const MAX_VAULT_FILES = 50;
const REMIND_DAYS = [30, 7];
const PERSONAL = 'Личен';
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');

export function readExpiry(value, nowMs) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const at = Date.parse(`${value}T21:00:00Z`);
  if (Number.isNaN(at) || at < nowMs - 3650 * DAY_MS || at > nowMs + 50 * 365 * DAY_MS) return null;
  return iso(at);
}

export function createVault(deps) {
  const {
    env, store, now, nowIso, json, readBody, readUpload, requireSession, requireClient, ownRequest, notifyClient,
  } = deps;
  const nowMs = () => now().getTime();

  const publicVaultFile = (f) => ({
    id: f.id, fileName: f.fileName, mimeType: f.mimeType, size: Number(f.size || 0), docType: f.docType || 'Друго',
    expiresAt: f.expiresAt || '', uploadedAt: f.uploadedAt,
    expired: !!f.expiresAt && Date.parse(f.expiresAt) < nowMs(),
    expiresSoon: !!f.expiresAt && Date.parse(f.expiresAt) >= nowMs() && Date.parse(f.expiresAt) - nowMs() <= 30 * DAY_MS,
  });
  const isVault = (f) => f.fileCategory === PERSONAL && f.fileStatus !== 'Изтрит';

  async function ownFiles(client) {
    return (await store.find('files', 'clientId', client.id)).filter(isVault);
  }
  async function ownFile(client, id) {
    const [f] = await store.find('files', 'id', id);
    if (!f || f.clientId !== client.id || !isVault(f)) throw new HttpError(404, 'Документът не е намерен.');
    return f;
  }

  async function list(request) {
    const client = await requireClient(await requireSession(request));
    const files = (await ownFiles(client)).map(publicVaultFile).sort((a, b) => a.docType.localeCompare(b.docType, 'bg') || String(b.uploadedAt).localeCompare(String(a.uploadedAt)));
    return json({ files, docTypes: DOC_TYPES });
  }

  // Качване: файлът е в тялото, а видът и срокът са в заглавките (както при документите по заявка).
  async function upload(request) {
    const client = await requireClient(await requireSession(request));
    if ((await ownFiles(client)).length >= MAX_VAULT_FILES) throw new HttpError(422, `Може да пазите до ${MAX_VAULT_FILES} документа.`);
    const docType = decodeURIComponent(request.headers.get('x-doc-type') || 'Друго');
    if (!DOC_TYPES.includes(docType)) throw new HttpError(422, 'Изберете вид на документа.', { docType: 'Изберете вид.' });
    const expiresAt = readExpiry(request.headers.get('x-expires-at') || '', nowMs());
    if (expiresAt === null) throw new HttpError(422, 'Невалидна дата на валидност.', { expiresAt: 'Невалидна дата.' });
    const { bytes, type, fileName } = await readUpload(request);
    const id = `F-${crypto.randomUUID()}`;
    const driveItemId = await store.uploadFile(`Портал/Лични/${client.id}/${id}.${type.ext}`, bytes);
    const file = {
      id, uploadedAt: nowIso(), docId: '', requestId: '', clientId: client.id, fileName, mimeType: type.mime, size: String(bytes.length),
      driveItemId, round: '1', fileStatus: 'Изпратен', source: 'Клиент', fileCategory: PERSONAL, docType, expiresAt,
    };
    await store.create('files', file);
    return json({ file: publicVaultFile(file) }, 201);
  }

  async function update(request, id) {
    const client = await requireClient(await requireSession(request));
    const f = await ownFile(client, id);
    const body = await readBody(request);
    const patch = {};
    if (body.docType !== undefined) {
      if (!DOC_TYPES.includes(body.docType)) throw new HttpError(422, 'Изберете вид на документа.', { docType: 'Изберете вид.' });
      patch.docType = body.docType;
    }
    if (body.expiresAt !== undefined) {
      const expiresAt = readExpiry(body.expiresAt, nowMs());
      if (expiresAt === null) throw new HttpError(422, 'Невалидна дата на валидност.', { expiresAt: 'Невалидна дата.' });
      patch.expiresAt = expiresAt;
      patch.expiryRemindedAt = '';
    }
    if (body.fileName !== undefined) patch.fileName = clean(body.fileName, 150) || f.fileName;
    await store.update('files', id, patch);
    return json({ file: publicVaultFile({ ...f, ...patch }) });
  }

  async function remove(request, id) {
    const client = await requireClient(await requireSession(request));
    const f = await ownFile(client, id);
    await store.deleteFile(f.driveItemId);
    await store.update('files', id, { fileStatus: 'Изтрит', driveItemId: '' });
    return json({ ok: true });
  }

  // Прилагане към изискан документ: копие на файла, за да не изчезне от заявката, ако клиентът изтрие своя.
  async function attach(request, requestId, docId) {
    const session = await requireSession(request);
    const { client } = await ownRequest(session, requestId);
    const body = await readBody(request);
    const f = await ownFile(client, String(body.fileId || ''));
    const [doc] = await store.find('documents', 'id', docId);
    if (!doc || doc.requestId !== requestId || !['Изискан', 'Нужна корекция'].includes(doc.docStatus)) throw new HttpError(409, 'Този документ не чака файлове.');
    if (f.expiresAt && Date.parse(f.expiresAt) < nowMs()) throw new HttpError(409, 'Документът е с изтекъл срок. Качете актуален.');
    const round = String(doc.round || '1');
    const drafts = (await store.find('files', 'docId', docId)).filter((x) => x.round === round && x.fileStatus === 'Чернова');
    if (drafts.length >= 10) throw new HttpError(422, 'Може да качите до 10 файла за един документ.');
    const bytes = new Uint8Array(await new Response(await store.downloadFile(f.driveItemId)).arrayBuffer());
    const id = `F-${crypto.randomUUID()}`;
    const ext = f.fileName.includes('.') ? f.fileName.split('.').pop().toLowerCase().replace(/[^a-z0-9]/g, '') : 'bin';
    const driveItemId = await store.uploadFile(`Портал/Документи/${requestId}/${id}.${ext}`, bytes);
    const copy = {
      id, uploadedAt: nowIso(), docId, requestId, clientId: client.id, fileName: f.fileName, mimeType: f.mimeType, size: f.size,
      driveItemId, round, fileStatus: 'Чернова', source: 'Клиент', fileCategory: 'По заявка', docType: f.docType,
    };
    await store.create('files', copy);
    return json({ ok: true, fileId: id }, 201);
  }

  // Напомняне 30 и 7 дни преди изтичане на личен документ. Пази се кога е пратено последното.
  async function daily() {
    const t = nowMs();
    let sent = 0;
    const byClient = new Map();
    for (const f of (await store.list('files')).filter(isVault)) {
      if (!f.expiresAt) continue;
      const left = Date.parse(f.expiresAt) - t;
      if (left < 0) continue;
      const stage = REMIND_DAYS.filter((d) => left <= d * DAY_MS).at(-1);
      if (!stage) continue;
      const last = f.expiryRemindedAt ? Date.parse(f.expiryRemindedAt) : 0;
      if (last && Date.parse(f.expiresAt) - last <= stage * DAY_MS) continue; // вече е напомнено за този праг
      if (!byClient.has(f.clientId)) byClient.set(f.clientId, []);
      byClient.get(f.clientId).push(f);
    }
    for (const [clientId, files] of byClient) {
      try {
        await notifyClient(clientId, 'Документ изтича скоро', {
          title: 'Ваш документ изтича скоро',
          paragraphs: ['В „Моите документи“ има документи, чиято валидност изтича скоро. Подновете ги навреме, ако ще Ви трябват за услуга.'],
          details: files.map((f) => [f.docType || f.fileName, `валиден до ${new Date(f.expiresAt).toLocaleDateString('bg-BG', { timeZone: 'Europe/Sofia' })}`]),
          action: { label: 'Моите документи', url: `${env.PORTAL_ORIGIN}/account.html#/documents` },
        });
        for (const f of files) await store.update('files', f.id, { expiryRemindedAt: nowIso() });
        sent += files.length;
      } catch (err) {
        console.error('vault reminder failed', err.message);
      }
    }
    return { vault: sent };
  }

  const routes = [
    ['GET', /^\/api\/vault$/, list],
    ['POST', /^\/api\/vault$/, upload],
    ['PATCH', /^\/api\/vault\/([\w-]{1,60})$/, update],
    ['DELETE', /^\/api\/vault\/([\w-]{1,60})$/, remove],
    ['POST', /^\/api\/requests\/([\w-]{1,40})\/documents\/([\w-]{1,60})\/from-vault$/, attach],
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
    isVault,
    // Изтегляне на личен файл: само собственикът.
    async canDownload(session, file) {
      if (!isVault(file)) return false;
      const client = await requireClient(session);
      return file.clientId === client.id;
    },
  };
}
