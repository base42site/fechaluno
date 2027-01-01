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
// Cadastro so com codigo de acesso (fail-closed): sem ACCESS_CODE configurado, ninguem cria conta.
// Para abrir o cadastro em desenvolvimento local, defina ALLOW_OPEN_SIGNUP=1 explicitamente.
const ALLOW_OPEN_SIGNUP = ['1', 'true', 'on'].includes(String(process.env.ALLOW_OPEN_SIGNUP || '').toLowerCase());
const SIGNUP_NEEDS_CODE = Boolean(ACCESS_CODE) || !ALLOW_OPEN_SIGNUP;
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
const MIN_PASSWORD = 8;
const MAX_PASSWORD = 200;
const MAX_LEADS_PER_USER = 5000;
// Confia em X-Forwarded-For / CF-Connecting-IP somente quando a conexao chega de um
// proxy local/privado (Apache do cPanel/Passenger, cloudflared). TRUST_PROXY=off desliga.
const TRUST_PROXY = !['0', 'off', 'false'].includes(String(process.env.TRUST_PROXY ?? '1').toLowerCase());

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
  return { users: [], leads: [], sessions: [] };
}
function loadDB() {
  try {
    const db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    if (!Array.isArray(db.users)) db.users = [];
    if (!Array.isArray(db.leads)) db.leads = [];
    if (!Array.isArray(db.sessions)) db.sessions = [];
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
// comparacao em tempo constante para segredos de tamanho diferente (codigo de acesso)
function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}
function passwordProblem(pw, label) {
  const p = String(pw || '');
  const name = label || 'A senha';
  if (p.length < MIN_PASSWORD) return name + ' precisa de pelo menos ' + MIN_PASSWORD + ' caracteres.';
  if (p.length > MAX_PASSWORD) return name + ' é muito longa (máximo ' + MAX_PASSWORD + ' caracteres).';
  return '';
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
function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    try {
      out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    } catch {
      /* cookie malformado: ignora */
    }
  }
  return out;
}
// Sessoes registradas no servidor: o cookie leva usuario + expiracao + id da sessao,
// assinados com HMAC. Sair ou trocar a senha derruba as sessoes de verdade.
function readSessionToken(req) {
  const token = parseCookies(req)[COOKIE_NAME];
  if (!token) return null;
  const parts = String(token).split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const bits = Buffer.from(payload, 'base64url').toString().split('.');
  if (bits.length !== 3) return null;
  const [userId, expStr, sid] = bits;
  const exp = Number(expStr);
  if (!userId || !sid || !Number.isFinite(exp) || exp <= now()) return null;
  return { userId, sid, exp };
}
function getAuthUser(req) {
  const t = readSessionToken(req);
  if (!t) return null;
  if (!db.sessions.some((s) => s.id === t.sid && s.userId === t.userId && s.exp === t.exp)) return null;
  return db.users.find((u) => u.id === t.userId) || null;
}
function isSecureRequest(req) {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  return Boolean(req.socket.encrypted) || proto === 'https';
}
function cookieFlags(req) {
  return 'HttpOnly; SameSite=Lax; Path=/' + (isSecureRequest(req) ? '; Secure' : '');
}
function startSession(req, res, userId) {
  const t = now();
  db.sessions = db.sessions.filter((s) => s.exp > t);
  const sid = crypto.randomBytes(16).toString('hex');
  const exp = t + SESSION_DAYS * 86400000;
  db.sessions.push({ id: sid, userId, exp, createdAt: t });
  saveDB();
  const payload = Buffer.from(userId + '.' + exp + '.' + sid).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=${payload}.${sig}; ${cookieFlags(req)}; Max-Age=${SESSION_DAYS * 86400}`
  );
}
function endSession(req) {
  const t = readSessionToken(req);
  if (!t) return;
  const before = db.sessions.length;
  db.sessions = db.sessions.filter((s) => s.id !== t.sid);
  if (db.sessions.length !== before) saveDB();
}
function clearSessionCookie(req, res) {
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; ${cookieFlags(req)}; Max-Age=0`);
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
    // so aceita JSON: bloqueia formularios cross-site (CSRF) e corpos arbitrarios
    const ctype = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (ctype !== 'application/json') {
      req.resume(); // descarta o corpo sem processar
      reject(new Error('bad_ctype'));
      return;
    }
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
        resolve(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {});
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

function normalizeIp(s) {
  return String(s || '').trim().replace(/^::ffff:/i, '').replace(/^\[|\]$/g, '');
}
function isPrivateAddress(ip) {
  if (!ip) return false;
  return (
    ip === '::1' || ip === '::' || ip === '0:0:0:0:0:0:0:1' ||
    /^127\./.test(ip) || /^10\./.test(ip) || /^192\.168\./.test(ip) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(ip) || /^f[cd][0-9a-f]{2}:/i.test(ip) || /^fe80:/i.test(ip)
  );
}
// Nao confia em cabecalhos de proxy enviados de fora: so usa CF-Connecting-IP /
// X-Forwarded-For quando a conexao TCP veio de um proxy local/privado. O ultimo
// item do X-Forwarded-For e o que o proxy confiavel acrescentou (o primeiro pode
// ter sido forjado pelo cliente).
function clientIp(req) {
  const sock = normalizeIp(req.socket.remoteAddress || '');
  if (TRUST_PROXY && isPrivateAddress(sock)) {
    const cf = normalizeIp(req.headers['cf-connecting-ip'] || '');
    if (cf) return cf;
    const xff = String(req.headers['x-forwarded-for'] || '').split(',').map(normalizeIp).filter(Boolean);
    if (xff.length) return xff[xff.length - 1];
  }
  return sock || 'x';
}

// Cabecalhos de seguranca aplicados a todas as respostas.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src https://fonts.gstatic.com",
  "img-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');
function setSecurityHeaders(req, res) {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (isSecureRequest(req)) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
}
// CSRF: escrita so e aceita se vier da mesma origem (alem do cookie SameSite=Lax).
function sameOriginRequest(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // navegadores enviam Origin em POST/PATCH/DELETE; clientes de API nao
  let host;
  try {
    host = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }
  const strip = (h) => String(h || '').trim().toLowerCase().replace(/:(80|443)$/, '');
  const allowed = [req.headers.host, ...String(req.headers['x-forwarded-host'] || '').split(',')].map(strip).filter(Boolean);
  return allowed.includes(strip(host));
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
  const isWrite = req.method === 'POST' || req.method === 'PATCH' || req.method === 'PUT' || req.method === 'DELETE';

  // CSRF: escrita so e aceita da mesma origem (alem do cookie SameSite=Lax e do Content-Type JSON).
  if (isWrite) {
    if (!sameOriginRequest(req)) return sendJson(res, 403, { error: 'Origem não permitida.' });
    const sfs = String(req.headers['sec-fetch-site'] || '').toLowerCase();
    if (sfs && sfs !== 'same-origin' && sfs !== 'none') return sendJson(res, 403, { error: 'Origem não permitida.' });
  }

  if (req.method === 'GET' && pathname === '/api/config') {
    return sendJson(res, 200, { requiresCode: SIGNUP_NEEDS_CODE, signupOpen: !SIGNUP_NEEDS_CODE || Boolean(ACCESS_CODE) });
  }

  if (req.method === 'GET' && pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, time: now() });
  }

  // ---- auth ----
  if (req.method === 'POST' && pathname === '/api/signup') {
    if (limited('signup:' + ip, 20, 10 * 60000)) return sendJson(res, 429, { error: 'Muitas tentativas. Tente em alguns minutos.' });
    let body;
    try { body = await readBody(req); } catch { return sendJson(res, 400, { error: 'Dados inválidos.' }); }
    if (SIGNUP_NEEDS_CODE) {
      if (!ACCESS_CODE) {
        return sendJson(res, 403, { error: 'Cadastro fechado: o código de acesso ainda não foi configurado no servidor.' });
      }
      if (!safeEqual(cleanStr(body.accessCode, MAX_PASSWORD), ACCESS_CODE)) {
        return sendJson(res, 403, { error: 'Código de acesso inválido. Use o código que você recebeu após o pagamento.' });
      }
    }
    const name = cleanStr(body.name, 80);
    const email = cleanStr(body.email, 120).toLowerCase();
    const password = String(body.password || '');
    if (!name) return sendJson(res, 400, { error: 'Informe seu nome.' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return sendJson(res, 400, { error: 'E-mail inválido.' });
    const pwProblem = passwordProblem(password);
    if (pwProblem) return sendJson(res, 400, { error: pwProblem });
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
    startSession(req, res, user.id); // salva usuario + sessao e envia o cookie
    return sendJson(res, 201, { user: publicUser(user) });
  }

  if (req.method === 'POST' && pathname === '/api/login') {
    if (limited('login:' + ip, 20, 5 * 60000)) return sendJson(res, 429, { error: 'Muitas tentativas. Tente em alguns minutos.' });
    let body;
    try { body = await readBody(req); } catch { return sendJson(res, 400, { error: 'Dados inválidos.' }); }
    const email = cleanStr(body.email, 120).toLowerCase();
    const password = String(body.password || '');
    const user = db.users.find((u) => u.email === email);
    if (!user || password.length > MAX_PASSWORD || !checkPassword(password, user.salt, user.passHash)) {
      return sendJson(res, 401, { error: 'E-mail ou senha incorretos.' });
    }
    startSession(req, res, user.id);
    return sendJson(res, 200, { user: publicUser(user) });
  }

  if (req.method === 'POST' && pathname === '/api/logout') {
    endSession(req);
    clearSessionCookie(req, res);
    return sendJson(res, 200, { ok: true });
  }

  // ---- publico: dados do personal (personaliza a pagina de captacao) ----
  const pubInfo = pathname.match(/^\/api\/public\/trainer\/([a-z0-9-]+)$/);
  if (req.method === 'GET' && pubInfo) {
    if (limited('pubinfo:' + ip, 120, 5 * 60000)) return sendJson(res, 429, { error: 'Muitas tentativas. Aguarde um pouco.' });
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
    if (db.leads.filter((l) => l.userId === trainer.id).length >= MAX_LEADS_PER_USER) {
      return sendJson(res, 400, { error: 'Este link atingiu o limite de cadastros.' });
    }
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
    if (current.length > MAX_PASSWORD || !checkPassword(current, user.salt, user.passHash)) {
      return sendJson(res, 403, { error: 'Senha atual incorreta.' });
    }
    const nextProblem = passwordProblem(next, 'A nova senha');
    if (nextProblem) return sendJson(res, 400, { error: nextProblem });
    const salt = crypto.randomBytes(16).toString('hex');
    user.salt = salt;
    user.passHash = hashPassword(next, salt);
    // derruba todas as sessoes antigas (inclusive de outros aparelhos) e abre uma nova para este
    db.sessions = db.sessions.filter((s) => s.userId !== user.id);
    startSession(req, res, user.id);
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
// Lista branca: so estes arquivos de public/ sao servidos. Qualquer outro caminho
// (inclusive tentativas de path traversal, .env, data/ etc.) recebe 404.
const STATIC_PUBLIC = new Set([
  'styles.css', 'app.js', 'landing.js', 'captar.js', 'config.js', 'pix.js', 'robots.txt', 'vendor/qrcode.js',
]);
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
function sendNotFound(res) {
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end('404');
}
function sendFile(req, res, file) {
  const full = path.join(PUBLIC_DIR, file);
  fs.readFile(full, (err, data) => {
    if (err) return sendNotFound(res);
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    if (req.method === 'HEAD') return res.end();
    res.end(data);
  });
}

// ---------- servidor ----------
const server = http.createServer(async (req, res) => {
  setSecurityHeaders(req, res);
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('bad request');
  }
  if (pathname.includes('\0')) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('bad request');
  }
  try {
    if (pathname.startsWith('/api/')) {
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      return await handleApi(req, res, pathname);
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      if (pathname === '/' || pathname === '/index.html') return sendFile(req, res, 'index.html');
      if (pathname === '/app' || pathname === '/app/' || pathname === '/app.html') {
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
        return sendFile(req, res, 'app.html');
      }
      if (pathname.startsWith('/c/')) {
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
        return sendFile(req, res, 'captar.html');
      }
      const file = pathname.slice(1);
      if (STATIC_PUBLIC.has(file)) return sendFile(req, res, file);
    }
    return sendNotFound(res);
  } catch (err) {
    console.error('erro:', err);
    if (!res.headersSent) sendJson(res, 500, { error: 'Erro interno.' });
    else res.end();
  }
});
// limites basicos contra conexoes lentas / abuso de cabecalhos
server.headersTimeout = 15000;
server.requestTimeout = 20000;
server.keepAliveTimeout = 65000;
server.maxHeadersCount = 100;
server.on('clientError', (err, socket) => {
  if (socket.writable && !socket.writableEnded) {
    socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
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
  if (ACCESS_CODE) console.log('Cadastro protegido por ACCESS_CODE (novas contas so com o codigo).');
  else if (SIGNUP_NEEDS_CODE) console.log('Cadastro FECHADO: defina ACCESS_CODE para liberar a criacao de contas.');
  else console.log('Aviso: cadastro ABERTO por ALLOW_OPEN_SIGNUP=1 — use somente em desenvolvimento.');
});
