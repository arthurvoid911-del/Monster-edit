'use strict';

/* Teste local do Monster Edit: sobe o servidor numa porta temporária com
   DATA_FILE temporário e verifica o fluxo principal. Não usa Neon/Render. */

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert');

const ROOT = path.join(__dirname, '..');
const PORT = 18000 + Math.floor(Math.random() * 2000);
const BASE = 'http://127.0.0.1:' + PORT;
const ADMIN_PASSWORD = 'senha-de-teste-local';
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'monster-edit-test-'));
const dataFile = path.join(tmpDir, 'data.json');

let passed = 0;
function ok(name) {
  passed++;
  console.log('  ok - ' + name);
}

async function request(pathname, options) {
  const res = await fetch(BASE + pathname, options);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* texto puro */ }
  return { status: res.status, headers: res.headers, text, json };
}

function jsonOptions(method, body, headers) {
  return {
    method,
    headers: { 'Content-Type': 'application/json', ...(headers || {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  };
}

async function waitForServer(child) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error('Servidor encerrou antes do teste.');
    try {
      const res = await fetch(BASE + '/healthz');
      if (res.ok) return;
    } catch { /* ainda subindo */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Servidor não respondeu a tempo.');
}

async function main() {
  const child = spawn(process.execPath, ['src/server.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      NODE_ENV: 'test',
      DATA_FILE: dataFile,
      ADMIN_PASSWORD,
      SESSION_SECRET: 'segredo-de-teste-local-com-mais-de-32-caracteres',
      DATABASE_URL: '',
      SITE_URL: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  child.stdout.on('data', (d) => { serverLog += d; });
  child.stderr.on('data', (d) => { serverLog += d; });

  try {
    await waitForServer(child);

    // Página inicial + SEO básico
    const home = await request('/');
    assert.strictEqual(home.status, 200);
    assert.match(home.text, /Monster Edit/);
    assert.match(home.text, /<title>Monster Edit/);
    assert.match(home.text, /name="description"/);
    assert.match(home.text, /property="og:title"/);
    assert.match(home.headers.get('content-security-policy') || '', /default-src 'self'/);
    ok('página inicial com título/meta/Open Graph e CSP');

    // robots.txt e sitemap.xml
    const robots = await request('/robots.txt');
    assert.strictEqual(robots.status, 200);
    assert.match(robots.text, /Allow: \//);
    assert.match(robots.text, /Disallow: \/admin/);
    assert.match(robots.text, /Disallow: \/api\//);
    assert.match(robots.text, new RegExp('Sitemap: http://127\\.0\\.0\\.1:' + PORT + '/sitemap\\.xml'));
    ok('robots.txt permite a página pública e bloqueia /admin e /api/');

    const sitemap = await request('/sitemap.xml');
    assert.strictEqual(sitemap.status, 200);
    assert.match(sitemap.headers.get('content-type') || '', /xml/);
    assert.match(sitemap.text, new RegExp('<loc>http://127\\.0\\.0\\.1:' + PORT + '/</loc>'));
    assert.doesNotMatch(sitemap.text, /admin|ME-[A-F0-9]/);
    ok('sitemap.xml só com a página inicial, sem pedidos');

    // Config com preços do servidor
    const config = await request('/api/config');
    assert.strictEqual(config.status, 200);
    const master = config.json.editTypes.find((t) => t.key === 'master');
    assert.strictEqual(master.priceCents, 1000);
    ok('preços vêm do servidor (Master = R$ 10,00)');

    // Link de material inválido é recusado
    const invalid = await request('/api/orders', jsonOptions('POST', {
      editType: 'simples',
      customerName: 'Teste',
      materialUrl: 'javascript:alert(1)',
      message: 'oi',
    }));
    assert.strictEqual(invalid.status, 400);
    ok('link de material que não é http/https é recusado');

    // Criação de pedido Master (tentando adulterar o preço: deve ser ignorado)
    const created = await request('/api/orders', jsonOptions('POST', {
      editType: 'master',
      customerName: 'Cliente Teste',
      materialUrl: 'https://example.com/material',
      message: 'Quero um edit Master, por favor!',
      priceCents: 1,
    }));
    assert.strictEqual(created.status, 201, JSON.stringify(created.json));
    assert.strictEqual(created.json.order.priceCents, 1000);
    assert.strictEqual(created.json.order.status, 'novo');
    assert.match(created.json.order.id, /^ME-[A-F0-9]{10}$/);
    assert.ok(created.json.token && created.json.token.length >= 32);
    const orderId = created.json.order.id;
    const token = created.json.token;
    ok('pedido Master criado com preço do servidor e token do cliente');

    // Token guardado só como hash no arquivo de dados
    const savedRaw = fs.readFileSync(dataFile, 'utf8');
    assert.ok(!savedRaw.includes(token), 'token em texto puro não pode estar salvo');
    ok('token do cliente salvo só como hash');

    // Acesso negado sem token e com token errado
    const noToken = await request('/api/orders/' + orderId);
    assert.strictEqual(noToken.status, 403);
    const wrongToken = await request('/api/orders/' + orderId, {
      headers: { 'X-Order-Token': 'token-errado' },
    });
    assert.strictEqual(wrongToken.status, 403);
    ok('chat do cliente nega acesso sem token / com token errado');

    // Chat do cliente: ler e enviar mensagem
    const chat = await request('/api/orders/' + orderId, {
      headers: { 'X-Order-Token': token },
    });
    assert.strictEqual(chat.status, 200);
    assert.strictEqual(chat.json.messages.length, 1);
    assert.strictEqual(chat.json.messages[0].sender, 'client');

    const clientMsg = await request(
      '/api/orders/' + orderId + '/messages',
      jsonOptions('POST', { body: 'Pode colocar a música X?' }, { 'X-Order-Token': token })
    );
    assert.strictEqual(clientMsg.status, 201);
    ok('cliente lê o chat e envia mensagem');

    // Admin sem login é negado
    const adminNoLogin = await request('/api/admin/orders');
    assert.strictEqual(adminNoLogin.status, 401);
    ok('lista do dono nega acesso sem login');

    // Login errado e certo
    const wrongLogin = await request('/api/admin/login', jsonOptions('POST', { password: 'errada' }));
    assert.strictEqual(wrongLogin.status, 401);
    ok('login do dono com senha errada é recusado');

    const login = await request('/api/admin/login', jsonOptions('POST', { password: ADMIN_PASSWORD }));
    assert.strictEqual(login.status, 200);
    const cookie = login.headers.get('set-cookie') || '';
    assert.match(cookie, /monster_admin=/);
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Strict/);
    const cookieHeader = cookie.split(';')[0];
    ok('login do dono certo, com cookie httpOnly SameSite');

    // Listagem do dono
    const list = await request('/api/admin/orders', { headers: { Cookie: cookieHeader } });
    assert.strictEqual(list.status, 200);
    assert.strictEqual(list.json.orders.length, 1);
    assert.strictEqual(list.json.orders[0].id, orderId);
    ok('dono lista os pedidos');

    // Resposta do dono aparece no chat do cliente
    const ownerMsg = await request(
      '/api/admin/orders/' + orderId + '/messages',
      jsonOptions('POST', { body: 'Consigo sim! Começo hoje.' }, { Cookie: cookieHeader })
    );
    assert.strictEqual(ownerMsg.status, 201);
    const chatAfter = await request('/api/orders/' + orderId, {
      headers: { 'X-Order-Token': token },
    });
    assert.strictEqual(chatAfter.json.messages.length, 3);
    assert.strictEqual(chatAfter.json.messages[2].sender, 'owner');
    ok('resposta do dono aparece no chat do cliente');

    // Mudança de status
    const statusChange = await request(
      '/api/admin/orders/' + orderId,
      jsonOptions('PATCH', { status: 'fazendo' }, { Cookie: cookieHeader })
    );
    assert.strictEqual(statusChange.status, 200);
    assert.strictEqual(statusChange.json.order.status, 'fazendo');
    const chatStatus = await request('/api/orders/' + orderId, {
      headers: { 'X-Order-Token': token },
    });
    assert.strictEqual(chatStatus.json.order.status, 'fazendo');
    ok('dono muda o status e o cliente vê a mudança');

    // Status inválido é recusado
    const badStatus = await request(
      '/api/admin/orders/' + orderId,
      jsonOptions('PATCH', { status: 'inventado' }, { Cookie: cookieHeader })
    );
    assert.strictEqual(badStatus.status, 400);
    ok('status inválido é recusado');

    // Apagar pedido (extra) e confirmar que o chat some
    const deleted = await request('/api/admin/orders/' + orderId, {
      method: 'DELETE',
      headers: { Cookie: cookieHeader },
    });
    assert.strictEqual(deleted.status, 200);
    const afterDelete = await request('/api/orders/' + orderId, {
      headers: { 'X-Order-Token': token },
    });
    assert.strictEqual(afterDelete.status, 403);
    ok('dono apaga o pedido e o chat deixa de existir');

    console.log('\nTodos os ' + passed + ' testes passaram.');
  } catch (err) {
    console.error('\nTeste falhou:', err.message);
    if (serverLog) console.error('--- log do servidor ---\n' + serverLog);
    process.exitCode = 1;
  } finally {
    child.kill('SIGTERM');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main();
