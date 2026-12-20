'use strict';

const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT || 3000);
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const SESSION_SECRET = process.env.SESSION_SECRET || '';
const MAX_BODY_BYTES = 16 * 1024;
const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

// Preços definidos SOMENTE no servidor (em centavos). O cliente nunca envia preço.
const EDIT_TYPES = {
  comum: { label: 'Comum', priceCents: 0 },
  simples: { label: 'Simples', priceCents: 500 },
  bom: { label: 'Bom', priceCents: 700 },
  master: { label: 'Master', priceCents: 1000 },
};

const STATUSES = {
  novo: 'Novo',
  fazendo: 'Fazendo',
  pronto: 'Pronto',
  entregue: 'Entregue',
  cancelado: 'Cancelado',
};

/* ---------------- utilidades ---------------- */

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
}

function timingSafeEqualString(a, b) {
  const ba = Buffer.from(sha256Hex(a), 'hex');
  const bb = Buffer.from(sha256Hex(b), 'hex');
  return crypto.timingSafeEqual(ba, bb);
}

function nowIso() {
  return new Date().toISOString();
}

function toIso(value) {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function cleanText(value, maxLength) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text.length === 0 || text.length > maxLength) return null;
  return text;
}

function validateMaterialUrl(value) {
  if (value === undefined || value === null || value === '') return { ok: true, url: null };
  if (typeof value !== 'string' || value.trim().length > 500) return { ok: false };
  let parsed;
  try {
    parsed = new URL(value.trim());
  } catch {
    return { ok: false };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return { ok: false };
  if (parsed.username || parsed.password) return { ok: false };
  return { ok: true, url: parsed.toString() };
}

function generateOrderId() {
  return 'ME-' + crypto.randomBytes(5).toString('hex').toUpperCase();
}

function generateToken() {
  return crypto.randomBytes(32).toString('base64url');
}

/* ---------------- rate limit básico (em memória) ---------------- */

const rateBuckets = new Map();

function rateLimit(key, limit, windowMs) {
  const now = Date.now();
  const recent = (rateBuckets.get(key) || []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) {
    rateBuckets.set(key, recent);
    return false;
  }
  recent.push(now);
  rateBuckets.set(key, recent);
  return true;
}

function clientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0 && forwarded.length < 200) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'desconhecido';
}

/* ---------------- armazenamento ----------------
   Produção: Postgres (Neon) via DATABASE_URL.
   Desenvolvimento local sem DATABASE_URL: arquivo JSON (DATA_FILE).
   O arquivo JSON NÃO serve para produção: no Render free o disco é
   temporário e os pedidos somem a cada reinício/deploy. */

function normalizeOrder(row) {
  if (!row) return null;
  return {
    id: row.id,
    tokenHash: row.token_hash || row.tokenHash,
    customerName: row.customer_name || row.customerName,
    editType: row.edit_type || row.editType,
    priceCents: Number(row.price_cents ?? row.priceCents),
    materialUrl: row.material_url || row.materialUrl || null,
    status: row.status,
    createdAt: toIso(row.created_at || row.createdAt),
    updatedAt: toIso(row.updated_at || row.updatedAt),
  };
}

function normalizeMessage(row) {
  return {
    id: Number(row.id),
    orderId: row.order_id || row.orderId,
    sender: row.sender,
    body: row.body,
    createdAt: toIso(row.created_at || row.createdAt),
  };
}

class JsonStore {
  constructor(file) {
    this.file = file;
    this.data = { orders: [], messages: [], nextMessageId: 1 };
    this.writeQueue = Promise.resolve();
  }

  async init() {
    try {
      const raw = await fsp.readFile(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.orders) && Array.isArray(parsed.messages)) {
        this.data = parsed;
        if (!Number.isInteger(this.data.nextMessageId)) {
          this.data.nextMessageId = this.data.messages.length + 1;
        }
      }
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    console.warn(
      '[Monster Edit] Sem DATABASE_URL: usando arquivo JSON local (' + this.file + '). ' +
        'Isso é só para desenvolvimento local, NÃO use em produção/Render.'
    );
  }

  save() {
    const snapshot = JSON.stringify(this.data, null, 2);
    this.writeQueue = this.writeQueue.then(async () => {
      await fsp.mkdir(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      await fsp.writeFile(tmp, snapshot, 'utf8');
      await fsp.rename(tmp, this.file);
    });
    return this.writeQueue;
  }

  async createOrder(order, firstMessage) {
    this.data.orders.push({ ...order });
    const message = {
      id: this.data.nextMessageId++,
      orderId: order.id,
      sender: 'client',
      body: firstMessage,
      createdAt: order.createdAt,
    };
    this.data.messages.push(message);
    await this.save();
    return message;
  }

  async getOrder(id) {
    const found = this.data.orders.find((o) => o.id === id);
    return found ? normalizeOrder(found) : null;
  }

  async listOrders() {
    return this.data.orders
      .map(normalizeOrder)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }

  async updateStatus(id, status) {
    const order = this.data.orders.find((o) => o.id === id);
    if (!order) return null;
    order.status = status;
    order.updatedAt = nowIso();
    await this.save();
    return normalizeOrder(order);
  }

  async deleteOrder(id) {
    const before = this.data.orders.length;
    this.data.orders = this.data.orders.filter((o) => o.id !== id);
    this.data.messages = this.data.messages.filter((m) => m.orderId !== id);
    if (this.data.orders.length === before) return false;
    await this.save();
    return true;
  }

  async addMessage(orderId, sender, body) {
    const message = {
      id: this.data.nextMessageId++,
      orderId,
      sender,
      body,
      createdAt: nowIso(),
    };
    this.data.messages.push(message);
    const order = this.data.orders.find((o) => o.id === orderId);
    if (order) order.updatedAt = message.createdAt;
    await this.save();
    return normalizeMessage(message);
  }

  async listMessages(orderId) {
    return this.data.messages
      .filter((m) => m.orderId === orderId)
      .sort((a, b) => a.id - b.id)
      .map(normalizeMessage);
  }
}

class PostgresStore {
  constructor(connectionString) {
    // require preguiçoso: o modo local (JSON) funciona sem node_modules.
    const { Pool } = require('pg');
    const isLocal = /@(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(connectionString);
    this.pool = new Pool({
      connectionString,
      ssl: isLocal ? false : { rejectUnauthorized: false },
      // Serverless (Vercel): várias instâncias podem existir ao mesmo tempo,
      // então cada uma usa só 1 conexão para não estourar o limite do Neon.
      max: process.env.VERCEL ? 1 : 5,
    });
  }

  async init() {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS orders (
        id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL,
        customer_name TEXT NOT NULL,
        edit_type TEXT NOT NULL,
        price_cents INTEGER NOT NULL,
        material_url TEXT,
        status TEXT NOT NULL DEFAULT 'novo',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS messages (
        id BIGSERIAL PRIMARY KEY,
        order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        sender TEXT NOT NULL CHECK (sender IN ('client', 'owner')),
        body TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS messages_order_id_idx ON messages(order_id, id);
    `);
  }

  async createOrder(order, firstMessage) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO orders (id, token_hash, customer_name, edit_type, price_cents, material_url, status, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          order.id,
          order.tokenHash,
          order.customerName,
          order.editType,
          order.priceCents,
          order.materialUrl,
          order.status,
          order.createdAt,
          order.updatedAt,
        ]
      );
      const result = await client.query(
        `INSERT INTO messages (order_id, sender, body) VALUES ($1, 'client', $2)
         RETURNING id, order_id, sender, body, created_at`,
        [order.id, firstMessage]
      );
      await client.query('COMMIT');
      return normalizeMessage(result.rows[0]);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async getOrder(id) {
    const result = await this.pool.query('SELECT * FROM orders WHERE id = $1', [id]);
    return result.rows[0] ? normalizeOrder(result.rows[0]) : null;
  }

  async listOrders() {
    const result = await this.pool.query('SELECT * FROM orders ORDER BY created_at DESC');
    return result.rows.map(normalizeOrder);
  }

  async updateStatus(id, status) {
    const result = await this.pool.query(
      'UPDATE orders SET status = $2, updated_at = now() WHERE id = $1 RETURNING *',
      [id, status]
    );
    return result.rows[0] ? normalizeOrder(result.rows[0]) : null;
  }

  async deleteOrder(id) {
    const result = await this.pool.query('DELETE FROM orders WHERE id = $1', [id]);
    return result.rowCount > 0;
  }

  async addMessage(orderId, sender, body) {
    const result = await this.pool.query(
      `INSERT INTO messages (order_id, sender, body) VALUES ($1, $2, $3)
       RETURNING id, order_id, sender, body, created_at`,
      [orderId, sender, body]
    );
    await this.pool.query('UPDATE orders SET updated_at = now() WHERE id = $1', [orderId]);
    return normalizeMessage(result.rows[0]);
  }

  async listMessages(orderId) {
    const result = await this.pool.query(
      'SELECT * FROM messages WHERE order_id = $1 ORDER BY id ASC',
      [orderId]
    );
    return result.rows.map(normalizeMessage);
  }
}

function createStore() {
  if (process.env.DATABASE_URL) {
    return new PostgresStore(process.env.DATABASE_URL);
  }
  const dataFile = process.env.DATA_FILE
    ? path.resolve(process.env.DATA_FILE)
    : path.join(ROOT, 'data.json');
  return new JsonStore(dataFile);
}

/* ---------------- sessão do dono ---------------- */

function signSession() {
  const payload = Buffer.from(
    JSON.stringify({ exp: Date.now() + SESSION_MAX_AGE_SECONDS * 1000 }),
    'utf8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return payload + '.' + sig;
}

function verifySession(value) {
  if (!SESSION_SECRET || typeof value !== 'string') return false;
  const parts = value.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const expected = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  if (!timingSafeEqualString(sig, expected)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return typeof data.exp === 'number' && data.exp > Date.now();
  } catch {
    return false;
  }
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const cookies = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) cookies[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  }
  return cookies;
}

function isAdmin(req) {
  return verifySession(parseCookies(req).monster_admin);
}

function sessionCookie(req, value, maxAgeSeconds) {
  const forwardedProto = req.headers['x-forwarded-proto'];
  const secure = IS_PRODUCTION || forwardedProto === 'https';
  const parts = [
    'monster_admin=' + value,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    'Max-Age=' + maxAgeSeconds,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

/* ---------------- HTTP ---------------- */

function setSecurityHeaders(res) {
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
      "connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
}

function sendJson(res, status, data, extraHeaders) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...(extraHeaders || {}),
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let rejected = false;
    req.on('data', (chunk) => {
      if (rejected) return; // descarta o restante sem guardar na memória
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        rejected = true;
        chunks.length = 0;
        const err = new Error('body-too-large');
        err.code = 'BODY_TOO_LARGE';
        reject(err);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (rejected) return;
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return reject(Object.assign(new Error('invalid-json'), { code: 'INVALID_JSON' }));
        }
        resolve(parsed);
      } catch {
        reject(Object.assign(new Error('invalid-json'), { code: 'INVALID_JSON' }));
      }
    });
    req.on('error', reject);
  });
}

function publicOrder(order) {
  return {
    id: order.id,
    customerName: order.customerName,
    editType: order.editType,
    editLabel: EDIT_TYPES[order.editType] ? EDIT_TYPES[order.editType].label : order.editType,
    priceCents: order.priceCents,
    materialUrl: order.materialUrl,
    status: order.status,
    statusLabel: STATUSES[order.status] || order.status,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

function publicMessage(message) {
  return {
    id: message.id,
    sender: message.sender,
    body: message.body,
    createdAt: message.createdAt,
  };
}

const STATIC_FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/admin': ['admin.html', 'text/html; charset=utf-8'],
  '/admin.html': ['admin.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/admin.js': ['admin.js', 'text/javascript; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/favicon.svg': ['favicon.svg', 'image/svg+xml'],
};

async function serveStatic(res, pathname) {
  const entry = STATIC_FILES[pathname];
  if (!entry) return false;
  const filePath = path.join(PUBLIC_DIR, entry[0]);
  const content = await fsp.readFile(filePath);
  res.writeHead(200, { 'Content-Type': entry[1], 'Cache-Control': 'no-cache' });
  res.end(content);
  return true;
}

function xmlEscape(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function siteOrigin(req) {
  if (process.env.SITE_URL) {
    try {
      const parsed = new URL(process.env.SITE_URL.trim());
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.origin;
      }
    } catch {
      // SITE_URL inválida: cai para a origem da requisição.
    }
  }
  const host = req.headers.host || '';
  if (!/^[A-Za-z0-9.-]+(?::\d{1,5})?$/.test(host)) return null;
  const forwardedProto = req.headers['x-forwarded-proto'];
  const proto =
    forwardedProto === 'https' || IS_PRODUCTION ? 'https' : 'http';
  return proto + '://' + host;
}

async function handleRequest(store, req, res) {
  setSecurityHeaders(res);
  const url = new URL(req.url, 'http://localhost');
  const pathname = url.pathname;
  const method = req.method;
  const ip = clientIp(req);

  if (method === 'GET' && pathname === '/healthz') {
    return sendJson(res, 200, { ok: true });
  }

  if (method === 'GET' && pathname === '/robots.txt') {
    const origin = siteOrigin(req);
    const lines = [
      'User-agent: *',
      'Allow: /',
      'Disallow: /admin',
      'Disallow: /admin.html',
      'Disallow: /api/',
    ];
    if (origin) lines.push('', 'Sitemap: ' + origin + '/sitemap.xml');
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end(lines.join('\n') + '\n');
  }

  if (method === 'GET' && pathname === '/sitemap.xml') {
    const origin = siteOrigin(req);
    // Só a página pública inicial. Pedidos e área do dono nunca entram aqui.
    const home = origin ? origin + '/' : '/';
    const xml =
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
      '  <url>\n' +
      '    <loc>' + xmlEscape(home) + '</loc>\n' +
      '    <changefreq>weekly</changefreq>\n' +
      '    <priority>1.0</priority>\n' +
      '  </url>\n' +
      '</urlset>\n';
    res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
    return res.end(xml);
  }

  if (method === 'GET' && pathname === '/api/config') {
    return sendJson(res, 200, {
      editTypes: Object.entries(EDIT_TYPES).map(([key, value]) => ({
        key,
        label: value.label,
        priceCents: value.priceCents,
      })),
      statuses: Object.entries(STATUSES).map(([key, label]) => ({ key, label })),
    });
  }

  /* ----- criar pedido (público) ----- */
  if (method === 'POST' && pathname === '/api/orders') {
    if (!rateLimit('create-order:' + ip, 10, 60 * 60 * 1000)) {
      return sendJson(res, 429, { error: 'Muitos pedidos em pouco tempo. Tente de novo mais tarde.' });
    }
    const body = await readJsonBody(req);
    const editType = typeof body.editType === 'string' ? body.editType : '';
    const edit = EDIT_TYPES[editType];
    if (!edit) return sendJson(res, 400, { error: 'Escolha um tipo de edit válido.' });

    const customerName = cleanText(body.customerName, 80);
    if (!customerName || customerName.length < 2) {
      return sendJson(res, 400, { error: 'Escreva seu nome (até 80 caracteres).' });
    }
    const message = cleanText(body.message, 2000);
    if (!message) {
      return sendJson(res, 400, { error: 'Escreva uma mensagem sobre o edit (até 2000 caracteres).' });
    }
    const material = validateMaterialUrl(body.materialUrl);
    if (!material.ok) {
      return sendJson(res, 400, { error: 'O link do material precisa começar com http:// ou https://' });
    }

    const token = generateToken();
    let order = null;
    for (let attempt = 0; attempt < 5 && !order; attempt++) {
      const candidate = {
        id: generateOrderId(),
        tokenHash: sha256Hex(token), // guardamos só o hash, nunca o token
        customerName,
        editType,
        priceCents: edit.priceCents, // preço sempre do servidor
        materialUrl: material.url,
        status: 'novo',
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
      if (!(await store.getOrder(candidate.id))) order = candidate;
    }
    if (!order) return sendJson(res, 500, { error: 'Não foi possível criar o pedido agora.' });

    await store.createOrder(order, message);
    const messages = await store.listMessages(order.id);
    return sendJson(res, 201, {
      order: publicOrder(order),
      messages: messages.map(publicMessage),
      token,
    });
  }

  /* ----- chat do cliente ----- */
  const clientOrderMatch = pathname.match(/^\/api\/orders\/(ME-[A-F0-9]{10})(\/messages)?$/);
  if (clientOrderMatch && (method === 'GET' || method === 'POST')) {
    const orderId = clientOrderMatch[1];
    const order = await store.getOrder(orderId);
    const token = req.headers['x-order-token'];
    const tokenOk =
      order && typeof token === 'string' && timingSafeEqualString(sha256Hex(token), order.tokenHash);
    if (!tokenOk) {
      // Mesma resposta para pedido inexistente e token errado.
      return sendJson(res, 403, { error: 'Pedido não encontrado ou link do pedido inválido.' });
    }

    if (method === 'GET' && !clientOrderMatch[2]) {
      const messages = await store.listMessages(orderId);
      return sendJson(res, 200, {
        order: publicOrder(order),
        messages: messages.map(publicMessage),
      });
    }

    if (method === 'POST' && clientOrderMatch[2]) {
      if (!rateLimit('client-message:' + ip, 30, 5 * 60 * 1000)) {
        return sendJson(res, 429, { error: 'Muitas mensagens em pouco tempo. Aguarde um pouco.' });
      }
      const body = await readJsonBody(req);
      const text = cleanText(body.body, 2000);
      if (!text) return sendJson(res, 400, { error: 'Escreva uma mensagem (até 2000 caracteres).' });
      const message = await store.addMessage(orderId, 'client', text);
      return sendJson(res, 201, { message: publicMessage(message) });
    }
  }

  /* ----- área do dono ----- */
  if (method === 'POST' && pathname === '/api/admin/login') {
    if (!ADMIN_PASSWORD || !SESSION_SECRET) {
      return sendJson(res, 503, {
        error: 'Área do dono ainda não configurada (faltam ADMIN_PASSWORD e/ou SESSION_SECRET).',
      });
    }
    if (!rateLimit('admin-login:' + ip, 8, 15 * 60 * 1000)) {
      return sendJson(res, 429, { error: 'Muitas tentativas de login. Aguarde 15 minutos.' });
    }
    const body = await readJsonBody(req);
    const password = typeof body.password === 'string' ? body.password : '';
    if (!timingSafeEqualString(password, ADMIN_PASSWORD)) {
      return sendJson(res, 401, { error: 'Senha incorreta.' });
    }
    return sendJson(res, 200, { ok: true }, {
      'Set-Cookie': sessionCookie(req, signSession(), SESSION_MAX_AGE_SECONDS),
    });
  }

  if (method === 'POST' && pathname === '/api/admin/logout') {
    return sendJson(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(req, '', 0) });
  }

  if (pathname.startsWith('/api/admin/')) {
    if (!isAdmin(req)) {
      return sendJson(res, 401, { error: 'Faça login para continuar.' });
    }

    if (method === 'GET' && pathname === '/api/admin/orders') {
      const orders = await store.listOrders();
      return sendJson(res, 200, { orders: orders.map(publicOrder) });
    }

    const adminOrderMatch = pathname.match(/^\/api\/admin\/orders\/(ME-[A-F0-9]{10})(\/messages)?$/);
    if (adminOrderMatch) {
      const orderId = adminOrderMatch[1];
      const order = await store.getOrder(orderId);
      if (!order) return sendJson(res, 404, { error: 'Pedido não encontrado.' });

      if (method === 'GET' && !adminOrderMatch[2]) {
        const messages = await store.listMessages(orderId);
        return sendJson(res, 200, {
          order: publicOrder(order),
          messages: messages.map(publicMessage),
        });
      }

      if (method === 'POST' && adminOrderMatch[2]) {
        if (!rateLimit('admin-message:' + ip, 60, 5 * 60 * 1000)) {
          return sendJson(res, 429, { error: 'Muitas mensagens em pouco tempo. Aguarde um pouco.' });
        }
        const body = await readJsonBody(req);
        const text = cleanText(body.body, 2000);
        if (!text) return sendJson(res, 400, { error: 'Escreva uma mensagem (até 2000 caracteres).' });
        const message = await store.addMessage(orderId, 'owner', text);
        return sendJson(res, 201, { message: publicMessage(message) });
      }

      if (method === 'PATCH' && !adminOrderMatch[2]) {
        const body = await readJsonBody(req);
        const status = typeof body.status === 'string' ? body.status : '';
        if (!STATUSES[status]) return sendJson(res, 400, { error: 'Status inválido.' });
        const updated = await store.updateStatus(orderId, status);
        return sendJson(res, 200, { order: publicOrder(updated) });
      }

      if (method === 'DELETE' && !adminOrderMatch[2]) {
        await store.deleteOrder(orderId);
        return sendJson(res, 200, { ok: true });
      }
    }
  }

  if (method === 'GET' && (await serveStatic(res, pathname))) {
    return;
  }

  if (pathname.startsWith('/api/')) {
    return sendJson(res, 404, { error: 'Não encontrado.' });
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Página não encontrada.');
}


/* Store compartilhado, inicializado uma única vez por instância.
   No modo tradicional (Render/local) o main() aguarda essa inicialização
   antes de ouvir a porta. No modo serverless (Vercel, via api/index.js)
   a primeira requisição dispara a inicialização e as seguintes reutilizam
   a mesma instância enquanto ela estiver "quente". */
let sharedStore = null;
let sharedStoreReady = null;

function getStore() {
  if (!sharedStoreReady) {
    if (IS_PRODUCTION && !process.env.DATABASE_URL) {
      console.warn(
        '[Monster Edit] AVISO: produção sem DATABASE_URL. Os pedidos NÃO ficarão salvos de forma permanente.'
      );
    }
    if (!ADMIN_PASSWORD || !SESSION_SECRET) {
      console.warn('[Monster Edit] AVISO: defina ADMIN_PASSWORD e SESSION_SECRET para usar a área do dono (/admin).');
    }
    sharedStore = createStore();
    sharedStoreReady = sharedStore.init().then(
      () => sharedStore,
      (err) => {
        // Falha na inicialização: limpa o cache para a próxima
        // requisição tentar de novo em vez de falhar para sempre.
        sharedStore = null;
        sharedStoreReady = null;
        throw err;
      }
    );
  }
  return sharedStoreReady;
}

/* Handler (req, res) reutilizável: é o que a função serverless da
   Vercel exporta e o que o servidor HTTP tradicional usa. */
async function handler(req, res) {
  try {
    const store = await getStore();
    await handleRequest(store, req, res);
  } catch (err) {
    if (err && err.code === 'BODY_TOO_LARGE') {
      if (!res.headersSent) {
        res.on('finish', () => req.destroy());
        sendJson(res, 413, { error: 'Mensagem grande demais.' }, { Connection: 'close' });
      }
      return;
    }
    if (err && err.code === 'INVALID_JSON') {
      if (!res.headersSent) sendJson(res, 400, { error: 'Dados inválidos.' });
      return;
    }
    console.error('[Monster Edit] Erro interno:', err && err.message ? err.message : 'desconhecido');
    if (!res.headersSent) {
      sendJson(res, 500, { error: 'Algo deu errado no servidor. Tente de novo.' });
    } else {
      res.end();
    }
  }
}

async function main() {
  await getStore();

  const server = http.createServer(handler);

  server.listen(PORT, () => {
    console.log('[Monster Edit] Servidor ouvindo na porta ' + server.address().port);
  });
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[Monster Edit] Falha ao iniciar:', err && err.message ? err.message : err);
    process.exit(1);
  });
}

module.exports = { EDIT_TYPES, STATUSES, handler };
