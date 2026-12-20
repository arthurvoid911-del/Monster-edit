'use strict';

/* Entrada serverless da Vercel.
   Todas as rotas são reescritas para esta função (ver vercel.json) e o
   handler do src/server.js cuida do resto: página pública, chat, área do
   dono e arquivos estáticos de public/. O store (Postgres/Neon) é
   inicializado uma única vez por instância, na primeira requisição. */
const { handler } = require('../src/server');

module.exports = handler;
