'use strict';

const $ = (id) => document.getElementById(id);
let statusOpcoes = [];
let pedidoAberto = null;

function formatarPreco(centavos) {
  return (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatarData(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('pt-BR');
}

async function api(caminho, opcoes) {
  const resposta = await fetch(caminho, {
    headers: { 'Content-Type': 'application/json' },
    ...opcoes,
  });
  let dados = {};
  try { dados = await resposta.json(); } catch { /* sem JSON */ }
  if (!resposta.ok) {
    const erro = new Error(dados.error || 'Algo deu errado. Tente de novo.');
    erro.status = resposta.status;
    throw erro;
  }
  return dados;
}

function mostrarLogin(mensagem) {
  $('login').classList.remove('hidden');
  $('painel').classList.add('hidden');
  $('detalhe').classList.add('hidden');
  if (mensagem) $('erro-login').textContent = mensagem;
}

async function carregarPedidos() {
  const dados = await api('/api/admin/orders');
  $('login').classList.add('hidden');
  $('detalhe').classList.add('hidden');
  $('painel').classList.remove('hidden');
  $('erro-painel').textContent = '';

  const lista = $('lista-pedidos');
  lista.textContent = '';
  $('sem-pedidos').classList.toggle('hidden', dados.orders.length > 0);

  for (const pedido of dados.orders) {
    const botao = document.createElement('button');
    botao.type = 'button';
    botao.className = 'pedido-item';
    const titulo = document.createElement('strong');
    titulo.textContent = pedido.customerName + ' · ' + pedido.editLabel + ' · ' + formatarPreco(pedido.priceCents);
    const sub = document.createElement('span');
    sub.textContent =
      pedido.id + ' · ' + pedido.statusLabel + ' · ' + formatarData(pedido.createdAt);
    botao.append(titulo, sub);
    botao.addEventListener('click', () => abrirPedido(pedido.id));
    lista.appendChild(botao);
  }
}

function renderizarMensagens(mensagens) {
  const container = $('detalhe-mensagens');
  container.textContent = '';
  for (const mensagem of mensagens) {
    const div = document.createElement('div');
    div.className = 'mensagem' + (mensagem.sender === 'owner' ? ' minha' : '');
    const quem = document.createElement('span');
    quem.className = 'quem';
    quem.textContent = mensagem.sender === 'owner' ? 'Você (Arthur)' : 'Cliente';
    const texto = document.createElement('span');
    texto.textContent = mensagem.body;
    div.append(quem, texto);
    container.appendChild(div);
  }
  container.scrollTop = container.scrollHeight;
}

async function abrirPedido(id) {
  const dados = await api('/api/admin/orders/' + encodeURIComponent(id));
  pedidoAberto = dados.order;
  $('painel').classList.add('hidden');
  $('detalhe').classList.remove('hidden');
  $('erro-detalhe').textContent = '';
  $('detalhe-titulo').textContent = dados.order.customerName + ' · ' + dados.order.id;
  $('detalhe-resumo').textContent =
    dados.order.editLabel + ' · ' + formatarPreco(dados.order.priceCents) +
    ' · pedido em ' + formatarData(dados.order.createdAt);
  $('detalhe-status').textContent = dados.order.statusLabel;
  $('select-status').value = dados.order.status;

  const material = $('detalhe-material');
  material.textContent = '';
  if (dados.order.materialUrl) {
    let url = null;
    try { url = new URL(dados.order.materialUrl); } catch { url = null; }
    if (url && (url.protocol === 'http:' || url.protocol === 'https:')) {
      const link = document.createElement('a');
      link.href = url.toString();
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Abrir link do material';
      material.appendChild(link);
    }
  }

  renderizarMensagens(dados.messages);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function iniciar() {
  try {
    const config = await api('/api/config');
    statusOpcoes = config.statuses;
    const select = $('select-status');
    select.textContent = '';
    for (const status of statusOpcoes) {
      const opcao = document.createElement('option');
      opcao.value = status.key;
      opcao.textContent = status.label;
      select.appendChild(opcao);
    }
  } catch {
    // A tela de login continua utilizável.
  }

  try {
    await carregarPedidos();
  } catch (err) {
    if (err.status === 401) mostrarLogin();
    else mostrarLogin(err.message);
  }
}

$('form-login').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('erro-login').textContent = '';
  try {
    await api('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ password: $('senha').value }),
    });
    $('senha').value = '';
    await carregarPedidos();
  } catch (err) {
    $('erro-login').textContent = err.message;
  }
});

$('btn-recarregar').addEventListener('click', async () => {
  try {
    await carregarPedidos();
  } catch (err) {
    if (err.status === 401) mostrarLogin('Sua sessão acabou. Entre de novo.');
    else $('erro-painel').textContent = err.message;
  }
});

$('btn-sair').addEventListener('click', async () => {
  try { await api('/api/admin/logout', { method: 'POST', body: '{}' }); } catch { /* ignora */ }
  mostrarLogin();
});

$('btn-voltar').addEventListener('click', async () => {
  pedidoAberto = null;
  try {
    await carregarPedidos();
  } catch (err) {
    if (err.status === 401) mostrarLogin('Sua sessão acabou. Entre de novo.');
  }
});

$('select-status').addEventListener('change', async (event) => {
  if (!pedidoAberto) return;
  try {
    const dados = await api('/api/admin/orders/' + encodeURIComponent(pedidoAberto.id), {
      method: 'PATCH',
      body: JSON.stringify({ status: event.target.value }),
    });
    pedidoAberto = dados.order;
    $('detalhe-status').textContent = dados.order.statusLabel;
  } catch (err) {
    $('erro-detalhe').textContent = err.message;
  }
});

$('form-resposta').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!pedidoAberto) return;
  const texto = $('resposta').value.trim();
  if (!texto) return;
  try {
    await api('/api/admin/orders/' + encodeURIComponent(pedidoAberto.id) + '/messages', {
      method: 'POST',
      body: JSON.stringify({ body: texto }),
    });
    $('resposta').value = '';
    await abrirPedido(pedidoAberto.id);
  } catch (err) {
    $('erro-detalhe').textContent = err.message;
  }
});

$('btn-apagar').addEventListener('click', async () => {
  if (!pedidoAberto) return;
  const confirmar = window.confirm(
    'Apagar o pedido ' + pedidoAberto.id + ' de ' + pedidoAberto.customerName + '? Isso não tem volta.'
  );
  if (!confirmar) return;
  try {
    await api('/api/admin/orders/' + encodeURIComponent(pedidoAberto.id), { method: 'DELETE' });
    pedidoAberto = null;
    await carregarPedidos();
  } catch (err) {
    $('erro-detalhe').textContent = err.message;
  }
});

iniciar();
