'use strict';

// FechaAluno - servidor zero dependencias (Node 20+)
// Dados em data/db.json. Sessoes via cookie assinado (HMAC).

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
// DATA_DIR pode apontar para fora da pasta da aplicacao (recomendado em cPanel):
//   DATA_DIR=/home/usuario/fechaluno-data
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const SECRET_FILE = path.join(DATA_DIR, 'secret.txt');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const ACCESS_CODE = (process.env.ACCESS_CODE || '').trim();
const SEED_DEMO = !['0', 'off', 'false'].includes(String(process.env.SEED_DEMO || '').toLowerCase());

const STAGES = ['novo', 'em_contato', 'avaliacao', 'matriculado', 'perdido'];
const STAGE_LABELS = {
  novo: 'Novo',
  em_contato: 'Em contato',
  avaliacao: 'Avaliação marcada',
  matriculado: 'Matriculado',
  perdido: 'Perdido',
};
const COOKIE_NAME = 'fa_sid';
const SESSION_DAYS = 30;
const MAX_BODY = 100 * 1024;
const BACKUPS_TO_KEEP = 14;

fs.mkdirSync(DATA_DIR, { recursive: true });

function getSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  try {
    return fs.readFileSync(SECRET_FILE, 'utf8').trim();
  } catch {
    const s = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(SECRET_FILE, s, { mode: 0o600 });
    return s;
  }
}
const SECRET = getSecret();

// ---------- banco ----------
function emptyDB() {
  return { users: [], leads: [] };
}
function loadDB() {
  try {
    const db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    if (!db.users) db.users = [];
    if (!db.leads) db.leads = [];
    return db;
  } catch {
    return emptyDB();
  }
}
let db = loadDB();
let lastBackupDay = '';

// copia de seguranca diaria em data/backups/db-AAAA-MM-DD.json (mantem as 14 ultimas)
function backupIfNeeded() {
  try {
    const today = new Date().toISOString().slice(0, 10);
    if (lastBackupDay === today) return;
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    fs.copyFileSync(DB_FILE, path.join(BACKUP_DIR, 'db-' + today + '.json'));
    lastBackupDay = today;
    const files = fs
      .readdirSync(BACKUP_DIR)
      .filter((f) => /^db-\d{4}-\d{2}-\d{2}\.json$/.test(f))
      .sort();
    while (files.length > BACKUPS_TO_KEEP) {
      fs.unlinkSync(path.join(BACKUP_DIR, files.shift()));
    }
  } catch (err) {
    console.error('backup falhou:', err.message);
  }
}
function saveDB() {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
  backupIfNeeded();
}

// ---------- helpers ----------
function uid() {
  return crypto.randomBytes(8).toString('hex');
}
function now() {
  return Date.now();
}
function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString('hex');
}
function checkPassword(password, salt, hex) {
  const a = Buffer.from(hashPassword(password, salt), 'hex');
  const b = Buffer.from(hex, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function slugify(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);
}
function uniqueSlug(base, ignoreId) {
  let s = slugify(base) || 'personal';
  if (['app', 'api', 'c', 'admin', 'www', 'login', 'signup'].includes(s)) s = s + '-fit';
  let candidate = s;
  let i = 2;
  while (db.users.some((u) => u.slug === candidate && u.id !== ignoreId)) {
    candidate = s + '-' + i++;
  }
  return candidate;
}
function signSession(userId) {
  const exp = now() + SESSION_DAYS * 86400000;
  const payload = Buffer.from(userId + '.' + exp).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
  return payload + '.' + sig;
}
function verifySession(token) {
  if (!token) return null;
  const parts = String(token).split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const [userId, expStr] = Buffer.from(payload, 'base64url').toString().split('.');
  if (!userId || Number(expStr) < now()) return null;
  return userId;
}
function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}
function getAuthUser(req) {
  const userId = verifySession(parseCookies(req)[COOKIE_NAME]);
  if (!userId) return null;
  return db.users.find((u) => u.id === userId) || null;
}
function isSecureRequest(req) {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  return Boolean(req.socket.encrypted) || proto === 'https';
}
function setSessionCookie(req, res, userId) {
  const token = signSession(userId);
  const secure = isSecureRequest(req) ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Lax; Path=/${secure}; Max-Age=${SESSION_DAYS * 86400}`
  );
}
function clearSessionCookie(req, res) {
  const secure = isSecureRequest(req) ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/${secure}; Max-Age=0`);
}
function publicUser(u) {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    slug: u.slug,
    pixKey: u.pixKey || '',
    pixName: u.pixName || '',
    city: u.city || '',
    whatsapp: u.whatsapp || '',
    createdAt: u.createdAt,
  };
}
function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('too_large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(parsed && typeof parsed === 'object' ? parsed : {});
      } catch {
        reject(new Error('bad_json'));
      }
    });
    req.on('error', reject);
  });
}

// rate limit simples em memoria (por IP + rota)
const hits = new Map();
function limited(key, max, windowMs) {
  const t = now();
  const arr = (hits.get(key) || []).filter((x) => t - x < windowMs);
  arr.push(t);
  hits.set(key, arr);
  return arr.length > max;
}
setInterval(() => {
  const t = now();
  for (const [k, arr] of hits) {
    const fresh = arr.filter((x) => t - x < 10 * 60000);
    if (fresh.length) hits.set(k, fresh);
    else hits.delete(k);
  }
}, 60000).unref();

function clientIp(req) {
  return (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || 'x';
}

// ---------- validacao de lead ----------
function cleanStr(v, max) {
  return String(v == null ? '' : v).trim().slice(0, max);
}
function parseLeadInput(body, partial) {
  const out = {};
  if (!partial || 'name' in body) {
    const name = cleanStr(body.name, 80);
    if (!name) return { error: 'Informe o nome.' };
    out.name = name;
  }
  if (!partial || 'phone' in body) out.phone = cleanStr(body.phone, 30).replace(/[^\d+()\-\s]/g, '');
  if (!partial || 'source' in body) out.source = cleanStr(body.source, 40) || 'Outro';
  if (!partial || 'goal' in body) out.goal = cleanStr(body.goal, 80);
  if (!partial || 'note' in body) out.note = cleanStr(body.note, 600);
  if (!partial || 'stage' in body) {
    const stage = cleanStr(body.stage, 20) || 'novo';
    out.stage = STAGES.includes(stage) ? stage : 'novo';
  }
  if (!partial || 'value' in body) {
    const n = Number(String(body.value == null ? '' : body.value).replace(',', '.'));
    out.value = Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
  }
  return { data: out };
}

function csvCell(v) {
  let s = String(v == null ? '' : v)
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (/^[=+\-@]/.test(s)) s = "'" + s; // evita injecao de formula no Excel
  return '"' + s.replace(/"/g, '""') + '"';
}
function fmtDate(ts) {
  if (!ts) return '';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(ts));
}

// ---------- API ----------
async function handleApi(req, res, pathname) {
  const ip = clientIp(req);

  if (req.method === 'GET' && pathname === '/api/config') {
    return sendJson(res, 200, { requiresCode: Boolean(ACCESS_CODE) });
  }

  if (req.method === 'GET' && pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, time: now() });
  }

  // ---- auth ----
  if (req.method === 'POST' && pathname === '/api/signup') {
    if (limited('signup:' + ip, 20, 10 * 60000)) return sendJson(res, 429, { error: 'Muitas tentativas. Tente em alguns minutos.' });
    let body;
    try { body = await readBody(req); } catch { return sendJson(res, 400, { error: 'Dados inválidos.' }); }
    if (ACCESS_CODE && cleanStr(body.accessCode, 60) !== ACCESS_CODE) {
      return sendJson(res, 403, { error: 'Código de acesso inválido. Use o código que você recebeu após o pagamento.' });
    }
    const name = cleanStr(body.name, 80);
    const email = cleanStr(body.email, 120).toLowerCase();
    const password = String(body.password || '');
    if (!name) return sendJson(res, 400, { error: 'Informe seu nome.' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return sendJson(res, 400, { error: 'E-mail inválido.' });
    if (password.length < 6) return sendJson(res, 400, { error: 'A senha precisa de pelo menos 6 caracteres.' });
    if (db.users.some((u) => u.email === email)) return sendJson(res, 409, { error: 'Já existe uma conta com esse e-mail. Faça login.' });
    const salt = crypto.randomBytes(16).toString('hex');
    const user = {
      id: uid(),
      name,
      email,
      salt,
      passHash: hashPassword(password, salt),
      slug: uniqueSlug(body.slug || name),
      pixKey: '',
      pixName: name,
      city: '',
      whatsapp: '',
      createdAt: now(),
    };
    db.users.push(user);
    saveDB();
    setSessionCookie(req, res, user.id);
    return sendJson(res, 201, { user: publicUser(user) });
  }

  if (req.method === 'POST' && pathname === '/api/login') {
    if (limited('login:' + ip, 20, 5 * 60000)) return sendJson(res, 429, { error: 'Muitas tentativas. Tente em alguns minutos.' });
    let body;
    try { body = await readBody(req); } catch { return sendJson(res, 400, { error: 'Dados inválidos.' }); }
    const email = cleanStr(body.email, 120).toLowerCase();
    const password = String(body.password || '');
    const user = db.users.find((u) => u.email === email);
    if (!user || !checkPassword(password, user.salt, user.passHash)) {
      return sendJson(res, 401, { error: 'E-mail ou senha incorretos.' });
    }
    setSessionCookie(req, res, user.id);
    return sendJson(res, 200, { user: publicUser(user) });
  }

  if (req.method === 'POST' && pathname === '/api/logout') {
    clearSessionCookie(req, res);
    return sendJson(res, 200, { ok: true });
  }

  // ---- publico: dados do personal (personaliza a pagina de captacao) ----
  const pubInfo = pathname.match(/^\/api\/public\/trainer\/([a-z0-9-]+)$/);
  if (req.method === 'GET' && pubInfo) {
    const trainer = db.users.find((u) => u.slug === pubInfo[1]);
    if (!trainer) return sendJson(res, 404, { error: 'Link não encontrado.' });
    return sendJson(res, 200, { name: trainer.name, whatsapp: trainer.whatsapp || '' });
  }

  // ---- publico: captacao de lead ----
  const pubMatch = pathname.match(/^\/api\/public\/leads\/([a-z0-9-]+)$/);
  if (req.method === 'POST' && pubMatch) {
    if (limited('pub:' + ip, 30, 10 * 60000)) return sendJson(res, 429, { error: 'Muitas mensagens. Tente novamente mais tarde.' });
    const trainer = db.users.find((u) => u.slug === pubMatch[1]);
    if (!trainer) return sendJson(res, 404, { error: 'Link não encontrado.' });
    let body;
    try { body = await readBody(req); } catch { return sendJson(res, 400, { error: 'Dados inválidos.' }); }
    const parsed = parseLeadInput({ ...body, source: 'Link da bio', stage: 'novo' }, false);
    if (parsed.error) return sendJson(res, 400, { error: parsed.error });
    const goal = cleanStr(body.goal, 80);
    const note = cleanStr(body.note, 400);
    const lead = {
      id: uid(),
      userId: trainer.id,
      ...parsed.data,
      goal: goal || parsed.data.goal,
      note,
      createdAt: now(),
      updatedAt: now(),
      lastContactAt: null,
    };
    db.leads.push(lead);
    saveDB();
    return sendJson(res, 201, { ok: true, trainerName: trainer.name });
  }

  // ---- autenticado ----
  const user = getAuthUser(req);
  if (!user) return sendJson(res, 401, { error: 'Faça login para continuar.' });

  if (req.method === 'GET' && pathname === '/api/me') {
    return sendJson(res, 200, { user: publicUser(user) });
  }

  if (req.method === 'PATCH' && pathname === '/api/me') {
    let body;
    try { body = await readBody(req); } catch { return sendJson(res, 400, { error: 'Dados inválidos.' }); }
    if ('name' in body) {
      const name = cleanStr(body.name, 80);
      if (!name) return sendJson(res, 400, { error: 'Informe seu nome.' });
      user.name = name;
      if (!user.pixName) user.pixName = name;
    }
    if ('slug' in body) {
      const s = slugify(body.slug);
      if (!s) return sendJson(res, 400, { error: 'Informe um link válido (letras, números e hífen).' });
      if (s.length < 3) return sendJson(res, 400, { error: 'O link precisa de pelo menos 3 caracteres.' });
      user.slug = uniqueSlug(s, user.id);
    }
    if ('pixKey' in body) user.pixKey = cleanStr(body.pixKey, 120);
    if ('pixName' in body) user.pixName = cleanStr(body.pixName, 60);
    if ('city' in body) user.city = cleanStr(body.city, 40);
    if ('whatsapp' in body) user.whatsapp = cleanStr(body.whatsapp, 30);
    saveDB();
    return sendJson(res, 200, { user: publicUser(user) });
  }

  if (req.method === 'POST' && pathname === '/api/me/password') {
    if (limited('pwd:' + ip, 10, 10 * 60000)) return sendJson(res, 429, { error: 'Muitas tentativas. Tente em alguns minutos.' });
    let body;
    try { body = await readBody(req); } catch { return sendJson(res, 400, { error: 'Dados inválidos.' }); }
    const current = String(body.currentPassword || '');
    const next = String(body.newPassword || '');
    if (!checkPassword(current, user.salt, user.passHash)) return sendJson(res, 403, { error: 'Senha atual incorreta.' });
    if (next.length < 6) return sendJson(res, 400, { error: 'A nova senha precisa de pelo menos 6 caracteres.' });
    const salt = crypto.randomBytes(16).toString('hex');
    user.salt = salt;
    user.passHash = hashPassword(next, salt);
    saveDB();
    return sendJson(res, 200, { ok: true });
  }

  if (req.method === 'GET' && pathname === '/api/leads') {
    const leads = db.leads.filter((l) => l.userId === user.id).sort((a, b) => b.updatedAt - a.updatedAt);
    return sendJson(res, 200, { leads });
  }

  if (req.method === 'GET' && pathname === '/api/leads.csv') {
    if (limited('csv:' + ip, 30, 10 * 60000)) return sendJson(res, 429, { error: 'Muitas tentativas. Aguarde um pouco.' });
    const header = ['Nome', 'WhatsApp', 'Etapa', 'Objetivo', 'Mensalidade (R$)', 'Origem', 'Anotacoes', 'Criado em', 'Ultimo contato'];
    const rows = db.leads
      .filter((l) => l.userId === user.id)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((l) => [
        l.name,
        l.phone,
        STAGE_LABELS[l.stage] || l.stage,
        l.goal,
        l.value ? Number(l.value).toFixed(2).replace('.', ',') : '',
        l.source,
        l.note,
        fmtDate(l.createdAt),
        fmtDate(l.lastContactAt),
      ]);
    const csv = '\uFEFF' + [header, ...rows].map((r) => r.map(csvCell).join(';')).join('\r\n') + '\r\n';
    const fname = 'fechaluno-leads-' + new Date().toISOString().slice(0, 10) + '.csv';
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="' + fname + '"',
      'Cache-Control': 'no-store',
    });
    return res.end(csv);
  }

  if (req.method === 'POST' && pathname === '/api/leads') {
    let body;
    try { body = await readBody(req); } catch { return sendJson(res, 400, { error: 'Dados inválidos.' }); }
    const parsed = parseLeadInput(body, false);
    if (parsed.error) return sendJson(res, 400, { error: parsed.error });
    const touched = parsed.data.stage !== 'novo';
    const lead = {
      id: uid(),
      userId: user.id,
      ...parsed.data,
      createdAt: now(),
      updatedAt: now(),
      lastContactAt: touched ? now() : null,
    };
    db.leads.push(lead);
    saveDB();
    return sendJson(res, 201, { lead });
  }

  const leadMatch = pathname.match(/^\/api\/leads\/([a-f0-9]+)$/);
  if (leadMatch) {
    const lead = db.leads.find((l) => l.id === leadMatch[1] && l.userId === user.id);
    if (!lead) return sendJson(res, 404, { error: 'Lead não encontrado.' });

    if (req.method === 'PATCH') {
      let body;
      try { body = await readBody(req); } catch { return sendJson(res, 400, { error: 'Dados inválidos.' }); }
      const parsed = parseLeadInput(body, true);
      if (parsed.error) return sendJson(res, 400, { error: parsed.error });
      const prevStage = lead.stage;
      Object.assign(lead, parsed.data);
      if (body.touch === true || (lead.stage !== prevStage && lead.stage !== 'novo' && lead.stage !== 'perdido')) {
        lead.lastContactAt = now();
      }
      lead.updatedAt = now();
      saveDB();
      return sendJson(res, 200, { lead });
    }
    if (req.method === 'DELETE') {
      db.leads = db.leads.filter((l) => l.id !== lead.id);
      saveDB();
      return sendJson(res, 200, { ok: true });
    }
  }

  return sendJson(res, 404, { error: 'Rota não encontrada.' });
}

// ---------- estatico ----------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};
function sendFile(res, file) {
  const full = path.join(PUBLIC_DIR, file);
  fs.readFile(full, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('404');
    }
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
}

// ---------- servidor ----------
const server = http.createServer(async (req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    res.writeHead(400);
    return res.end('bad request');
  }
  try {
    if (pathname.startsWith('/api/')) return await handleApi(req, res, pathname);

    if (req.method === 'GET' || req.method === 'HEAD') {
      if (pathname === '/' || pathname === '/index.html') return sendFile(res, 'index.html');
      if (pathname === '/app' || pathname === '/app/' || pathname === '/app.html') return sendFile(res, 'app.html');
      if (pathname.startsWith('/c/')) return sendFile(res, 'captar.html');
      const file = path.basename(pathname);
      if (path.extname(file) && fs.existsSync(path.join(PUBLIC_DIR, file))) return sendFile(res, file);
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404');
  } catch (err) {
    console.error('erro:', err);
    if (!res.headersSent) sendJson(res, 500, { error: 'Erro interno.' });
    else res.end();
  }
});

// ---------- seed da conta demo (para voce demonstrar na tela) ----------
function seedDemo() {
  if (!SEED_DEMO) return;
  const email = 'demo@fechaaluno.com.br';
  if (db.users.some((u) => u.email === email)) return;
  const salt = crypto.randomBytes(16).toString('hex');
  const demo = {
    id: uid(),
    name: 'Rafa Personal',
    email,
    salt,
    passHash: hashPassword('demo1234', salt),
    slug: 'rafa-personal',
    pixKey: 'rafa@email.com',
    pixName: 'Rafael Souza',
    city: 'SAO PAULO',
    whatsapp: '5511999999999',
    createdAt: now(),
  };
  db.users.push(demo);
  const H = 3600000;
  const D = 86400000;
  const mk = (name, phone, goal, value, stage, source, days, lastContactDays, note) => ({
    id: uid(),
    userId: demo.id,
    name,
    phone,
    goal,
    value,
    stage,
    source,
    note: note || '',
    createdAt: now() - days * D,
    updatedAt: now() - days * D,
    lastContactAt: lastContactDays == null ? null : now() - lastContactDays * D,
  });
  db.leads.push(
    mk('Marina Alves', '5511988880001', 'Emagrecer', 350, 'novo', 'Link da bio', 1, null, 'Quer treinar de manhã, antes do trabalho.'),
    mk('Bruno Carvalho', '5511988880002', 'Ganhar massa', 400, 'novo', 'Instagram', 3, null, 'Perguntou valor pelo direct.'),
    mk('Camila Torres', '5511988880003', 'Condicionamento', 300, 'em_contato', 'Indicação', 5, 4, 'Pediu para chamar depois das 18h.'),
    mk('Diego Nunes', '5511988880004', 'Saúde / dor no joelho', 380, 'avaliacao', 'Link da bio', 6, 1, 'Avaliação marcada para quinta, 9h.'),
    mk('Luana Prado', '5511988880005', 'Emagrecer', 350, 'matriculado', 'Indicação', 12, 2, 'Fechou 3x por semana. Pagou a primeira mensalidade.'),
    mk('Pedro Lima', '5511988880006', 'Ganhar massa', 400, 'perdido', 'Instagram', 15, 9, 'Disse que o preço ficou alto. Chamar em 2 meses.')
  );
  saveDB();
  console.log('Conta demo criada: demo@fechaaluno.com.br / demo1234');
}
seedDemo();

server.listen(PORT, () => {
  console.log(`FechaAluno rodando em http://localhost:${PORT}`);
  console.log(`Painel:  http://localhost:${PORT}/app`);
  console.log(`Dados:   ${DB_FILE}`);
  if (ACCESS_CODE) console.log('Cadastro protegido por ACCESS_CODE.');
  else console.log('Aviso: cadastro aberto (defina ACCESS_CODE antes de vender).');
});
