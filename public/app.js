'use strict';

const STORAGE_KEY = 'monsterEditPedidos';
let tipos = [];
let tipoSelecionado = null;
let pedidoAtual = null; // { id, token }
let timerAtualizacao = null;

const $ = (id) => document.getElementById(id);

function formatarPreco(centavos) {
  return (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

async function api(caminho, opcoes) {
  const resposta = await fetch(caminho, {
    headers: { 'Content-Type': 'application/json', ...((opcoes && opcoes.headers) || {}) },
    ...opcoes,
  });
  let dados = {};
  try { dados = await resposta.json(); } catch { /* resposta sem JSON */ }
  if (!resposta.ok) {
    throw new Error(dados.error || 'Algo deu errado. Tente de novo.');
  }
  return dados;
}

function pedidosSalvos() {
  try {
    const lista = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    return Array.isArray(lista) ? lista.filter((p) => p && p.id && p.token) : [];
  } catch {
    return [];
  }
}

function salvarPedido(id, token, rotulo) {
  const lista = pedidosSalvos().filter((p) => p.id !== id);
  lista.unshift({ id, token, rotulo: rotulo || id });
  localStorage.setItem(STORAGE_KEY, JSON.stringify(lista.slice(0, 20)));
  mostrarMeusPedidos();
}

function linkDoPedido(id, token) {
  // Token vai no fragmento (#), que o navegador não envia ao servidor.
  return location.origin + '/#pedido=' + encodeURIComponent(id) + '&token=' + encodeURIComponent(token);
}

function mostrarMeusPedidos() {
  const lista = pedidosSalvos();
  const secao = $('meus-pedidos');
  const container = $('lista-meus-pedidos');
  container.textContent = '';
  secao.classList.toggle('hidden', lista.length === 0);
  for (const pedido of lista) {
    const botao = document.createElement('button');
    botao.type = 'button';
    botao.className = 'pedido-item';
    const titulo = document.createElement('strong');
    titulo.textContent = pedido.rotulo;
    const sub = document.createElement('span');
    sub.textContent = 'Pedido ' + pedido.id + ' · tocar para abrir o chat';
    botao.append(titulo, sub);
    botao.addEventListener('click', () => abrirPedido(pedido.id, pedido.token));
    container.appendChild(botao);
  }
}

function renderizarTipos() {
  const container = $('tipos');
  container.textContent = '';
  for (const tipo of tipos) {
    const botao = document.createElement('button');
    botao.type = 'button';
    botao.className = 'tipo' + (tipoSelecionado === tipo.key ? ' selecionado' : '');
    botao.setAttribute('role', 'radio');
    botao.setAttribute('aria-checked', tipoSelecionado === tipo.key ? 'true' : 'false');
    const nome = document.createElement('span');
    nome.className = 'nome';
    nome.textContent = tipo.label;
    const preco = document.createElement('span');
    preco.className = 'preco';
    preco.textContent = formatarPreco(tipo.priceCents);
    botao.append(nome, preco);
    botao.addEventListener('click', () => {
      tipoSelecionado = tipo.key;
      renderizarTipos();
    });
    container.appendChild(botao);
  }
}

function renderizarMensagens(mensagens) {
  const container = $('mensagens');
  container.textContent = '';
  for (const mensagem of mensagens) {
    const div = document.createElement('div');
    div.className = 'mensagem' + (mensagem.sender === 'client' ? ' minha' : '');
    const quem = document.createElement('span');
    quem.className = 'quem';
    quem.textContent = mensagem.sender === 'client' ? 'Você' : 'Arthur (Monster Edit)';
    const texto = document.createElement('span');
    texto.textContent = mensagem.body;
    div.append(quem, texto);
    container.appendChild(div);
  }
  container.scrollTop = container.scrollHeight;
}

function mostrarChat(dados) {
  const { order, messages } = dados;
  $('novo-pedido').classList.add('hidden');
  $('chat-pedido').classList.remove('hidden');
  $('chat-titulo').textContent = 'Pedido ' + order.id;
  $('chat-resumo').textContent =
    order.editLabel + ' · ' + formatarPreco(order.priceCents) + ' · ' + order.customerName;
  $('chat-status').textContent = order.statusLabel;
  renderizarMensagens(messages);
}

async function abrirPedido(id, token) {
  $('erro-chat').textContent = '';
  const dados = await api('/api/orders/' + encodeURIComponent(id), {
    headers: { 'X-Order-Token': token },
  });
  pedidoAtual = { id, token };
  salvarPedido(id, token, dados.order.editLabel + ' · ' + formatarPreco(dados.order.priceCents));
  mostrarChat(dados);
  iniciarAtualizacaoAutomatica();
}

function iniciarAtualizacaoAutomatica() {
  if (timerAtualizacao) clearInterval(timerAtualizacao);
  timerAtualizacao = setInterval(async () => {
    if (!pedidoAtual || document.hidden) return;
    try {
      const dados = await api('/api/orders/' + encodeURIComponent(pedidoAtual.id), {
        headers: { 'X-Order-Token': pedidoAtual.token },
      });
      mostrarChat(dados);
    } catch {
      // Silencioso: a próxima atualização tenta de novo.
    }
  }, 15000);
}

async function iniciar() {
  mostrarMeusPedidos();

  try {
    const config = await api('/api/config');
    tipos = config.editTypes;
    tipoSelecionado = tipos.length ? tipos[0].key : null;
    renderizarTipos();
  } catch (err) {
    $('erro-pedido').textContent = err.message;
  }

  // Link do pedido: /#pedido=ME-...&token=...
  if (location.hash.length > 1) {
    const params = new URLSearchParams(location.hash.slice(1));
    const id = params.get('pedido');
    const token = params.get('token');
    if (id && token) {
      // Tira o token da barra de endereço depois de guardar neste aparelho.
      history.replaceState(null, '', location.pathname);
      try {
        await abrirPedido(id, token);
      } catch (err) {
        $('erro-pedido').textContent = err.message;
      }
    }
  }
}

$('form-pedido').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('erro-pedido').textContent = '';
  if (!tipoSelecionado) {
    $('erro-pedido').textContent = 'Escolha um tipo de edit.';
    return;
  }
  const botao = $('btn-enviar');
  botao.disabled = true;
  botao.textContent = 'Enviando...';
  try {
    const dados = await api('/api/orders', {
      method: 'POST',
      body: JSON.stringify({
        editType: tipoSelecionado,
        customerName: $('nome').value,
        materialUrl: $('material').value.trim() || null,
        message: $('mensagem').value,
      }),
    });
    pedidoAtual = { id: dados.order.id, token: dados.token };
    salvarPedido(
      dados.order.id,
      dados.token,
      dados.order.editLabel + ' · ' + formatarPreco(dados.order.priceCents)
    );
    mostrarChat(dados);
    iniciarAtualizacaoAutomatica();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (err) {
    $('erro-pedido').textContent = err.message;
  } finally {
    botao.disabled = false;
    botao.textContent = 'Pedir edit';
  }
});

$('form-mensagem').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!pedidoAtual) return;
  $('erro-chat').textContent = '';
  const texto = $('nova-mensagem').value.trim();
  if (!texto) return;
  try {
    await api('/api/orders/' + encodeURIComponent(pedidoAtual.id) + '/messages', {
      method: 'POST',
      headers: { 'X-Order-Token': pedidoAtual.token },
      body: JSON.stringify({ body: texto }),
    });
    $('nova-mensagem').value = '';
    await abrirPedido(pedidoAtual.id, pedidoAtual.token);
  } catch (err) {
    $('erro-chat').textContent = err.message;
  }
});

$('btn-atualizar').addEventListener('click', async () => {
  if (!pedidoAtual) return;
  try {
    await abrirPedido(pedidoAtual.id, pedidoAtual.token);
  } catch (err) {
    $('erro-chat').textContent = err.message;
  }
});

$('btn-copiar-link').addEventListener('click', async () => {
  if (!pedidoAtual) return;
  const link = linkDoPedido(pedidoAtual.id, pedidoAtual.token);
  try {
    await navigator.clipboard.writeText(link);
    $('btn-copiar-link').textContent = 'Link copiado!';
    setTimeout(() => { $('btn-copiar-link').textContent = 'Copiar link do meu pedido'; }, 2500);
  } catch {
    window.prompt('Copie o link do seu pedido:', link);
  }
});

$('btn-novo').addEventListener('click', () => {
  pedidoAtual = null;
  if (timerAtualizacao) clearInterval(timerAtualizacao);
  $('chat-pedido').classList.add('hidden');
  $('novo-pedido').classList.remove('hidden');
  $('form-pedido').reset();
  window.scrollTo({ top: 0, behavior: 'smooth' });
});

iniciar();
