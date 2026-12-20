# Monster Edit — site público

Site do Monster Edit: o público escolhe o tipo de edit, vê o valor, pede pelo
chat e o pedido fica salvo. O Arthur (dono) entra na área `/admin` para ver
os pedidos, responder no chat e mudar o status.

Valores (fixos no servidor):

| Tipo    | Valor   |
|---------|---------|
| Comum   | R$ 0,00 |
| Simples | R$ 5,00 |
| Bom     | R$ 7,00 |
| Master  | R$ 10,00 |

## Como o site funciona

- **Página pública (`/`):** a pessoa escolhe o tipo de edit, escreve o nome,
  um link opcional do material e a mensagem. Ao enviar, o pedido é salvo e
  abre um chat próprio daquele pedido.
- **Link do pedido:** cada cliente recebe um link secreto do próprio pedido
  (também fica guardado no aparelho dela). É com esse link que ela volta ao
  chat para ver respostas e o status. Quem não tem o link não vê o pedido.
- **Área do dono (`/admin`):** só entra com a senha do dono. Lá dá para ver
  todos os pedidos, responder no chat de cada um, mudar o status
  (novo, fazendo, pronto, entregue, cancelado) e apagar pedidos.
- **Banco de dados:** os pedidos e mensagens ficam salvos no Neon Postgres
  (gratuito), então não somem quando o site reinicia.

---

## Colocar no ar (passo a passo)

Você vai precisar de 3 contas gratuitas: **Neon** (banco de dados),
**GitHub** (onde o código fica) e **Render** (onde o site roda).
Nenhuma senha deve ser mandada no chat — senhas só vão nos sites oficiais
e nas variáveis do Render.

### Passo 1 — Criar o banco no Neon

1. Entre em <https://neon.tech> e crie uma conta (pode entrar com o Google).
2. Crie um projeto novo (pode deixar o nome que vier e a região mais perto
   do Brasil, se aparecer).
3. Na tela do projeto, procure **Connection string** (string de conexão).
   Ela é um texto comprido que começa com `postgresql://`.
4. Copie esse texto inteiro e guarde num lugar seguro. Ele é o valor de
   `DATABASE_URL` no Passo 4. **Não compartilhe esse texto com ninguém.**

Não precisa criar tabela nenhuma: o site cria as tabelas sozinho na
primeira vez que roda.

### Passo 2 — Subir o código para o GitHub

1. Entre em <https://github.com> e crie uma conta, se ainda não tiver.
2. Clique em **New repository** (novo repositório). Nome sugerido:
   `monster-edit`. Pode deixar **Private** (privado).
3. Descompacte o arquivo `monster-edit-site.zip` no seu computador/celular.
4. No repositório novo, use **uploading an existing file** (enviar arquivos)
   e envie **o conteúdo da pasta** `monster-edit-site` (os arquivos e pastas
   de dentro dela: `src`, `public`, `test`, `package.json`, `render.yaml`,
   `README.md` etc.) — não envie o ZIP fechado.
5. Confirme o envio (botão **Commit changes**).

> Atenção: nunca suba um arquivo `.env` com senhas de verdade para o
> GitHub. Este projeto só tem o `.env.example`, que é um modelo sem segredos.

### Passo 3 — Criar o site no Render

1. Entre em <https://render.com> e crie uma conta (pode entrar com o GitHub,
   assim ele já enxerga seu repositório).
2. No painel, clique em **New** → **Blueprint**.
3. Escolha o repositório `monster-edit`. O Render vai ler o arquivo
   `render.yaml` e preparar um web service gratuito chamado `monster-edit`.
4. Ele vai pedir para preencher as variáveis (próximo passo) antes de
   publicar. Se não pedir na hora, depois abra o serviço →
   **Environment** e preencha lá.

> Se preferir criar na mão: **New** → **Web Service** → escolha o
> repositório → Runtime **Node**, plano **Free**, Build Command
> `npm install`, Start Command `npm start`.

### Passo 4 — Preencher as variáveis no Render

No serviço do Render, em **Environment**, preencha:

| Variável         | O que colocar |
|------------------|---------------|
| `DATABASE_URL`   | O texto comprido copiado do Neon (Passo 1). |
| `ADMIN_PASSWORD` | Uma senha **forte e só sua** para entrar em `/admin`. Use uma senha que você não usa em nenhum outro lugar. |
| `SESSION_SECRET` | Um texto longo e aleatório (pelo menos 32 caracteres), que ninguém mais conhece. Pode ser uma frase bem longa misturada com números e símbolos, inventada por você. Não é uma senha que você precise decorar. |
| `SITE_URL`       | Opcional. Depois do primeiro deploy, coloque o endereço do site, ex.: `https://monster-edit.onrender.com`. Ajuda o Google (sitemap). |
| `NODE_ENV`       | Já vem como `production` pelo `render.yaml`. |

Depois de salvar as variáveis, clique em **Manual Deploy** →
**Deploy latest commit** (ou aguarde o deploy automático).

Quando terminar, o Render mostra o endereço do site, algo como
`https://monster-edit.onrender.com`. Esse é o link para divulgar.
Para ver os pedidos, entre em `https://monster-edit.onrender.com/admin`
e use a senha que você colocou em `ADMIN_PASSWORD`.

### Limitações do plano gratuito

- **O site "dorme":** no plano free do Render, depois de um tempo sem
  visitas (cerca de 15 minutos), o site desliga para economizar. A próxima
  pessoa que abrir pode esperar **cerca de 1 minuto** até ele "acordar".
  Depois disso, funciona normalmente. Os pedidos **não** somem, porque
  ficam salvos no Neon.
- O banco gratuito do Neon também pode "dormir" e demorar alguns segundos
  na primeira consulta. É normal.
- Se um dia o movimento crescer, dá para passar para um plano pago sem
  mudar o código.

---

## Publicar na Vercel (alternativa ao Render)

O mesmo código também roda na **Vercel** como função serverless
(`api/index.js` + `vercel.json`): todas as rotas vão para a função, que
serve a página, o chat e a área do dono. O banco continua sendo o Neon
(Passo 1) e o código continua no GitHub (Passo 2).

1. Entre em <https://vercel.com> e crie uma conta (pode entrar com o
   GitHub, assim ela já enxerga seu repositório).
2. Clique em **Add New** → **Project** e importe o repositório
   `Monster-edit`. Não precisa mudar nenhuma configuração de build.
3. Antes de publicar, em **Environment Variables**, preencha as mesmas
   variáveis do Render — direto lá na Vercel, nunca no chat nem no código:
   - `DATABASE_URL`: o texto comprido copiado do Neon (se o Neon mostrar
     uma opção **pooled**/com pooler, prefira essa na Vercel).
   - `ADMIN_PASSWORD`: sua senha forte e só sua para entrar em `/admin`.
   - `SESSION_SECRET`: um texto longo e aleatório (pelo menos 32
     caracteres). Não é uma senha que você precise decorar.
   - `SITE_URL` (opcional): depois do primeiro deploy, o endereço do site
     na Vercel. Ajuda o Google (sitemap).
4. Clique em **Deploy** e aguarde. No fim, a Vercel mostra o endereço do
   site, algo como `https://monster-edit.vercel.app`. Esse é o link para
   divulgar; os pedidos você vê em `/admin` no mesmo endereço.

Diferenças para o Render: na Vercel o site não "dorme" por 15 minutos
(a primeira visita depois de um tempo parado pode demorar alguns
segundos a mais, só isso), e cada atualização enviada para a branch
`main` no GitHub publica uma nova versão automaticamente. Os pedidos
continuam salvos no Neon nos dois casos.

---

## Aparecer no Google

O site já vem preparado: título e descrição em português, `robots.txt`
(permite a página pública e bloqueia `/admin` e a API de pedidos) e
`sitemap.xml` (só com a página inicial — pedidos nunca aparecem nele).

Para o Google conhecer o site:

1. Entre no **Google Search Console**:
   <https://search.google.com/search-console> (com sua conta Google).
2. Clique em **Adicionar propriedade** e escolha **Prefixo do URL**.
   Cole o endereço do site no Render, ex.:
   `https://monster-edit.onrender.com`
3. Faça a verificação que o Google pedir (ele mostra as opções na tela;
   siga a que ele recomendar).
4. Depois de verificado, no menu **Sitemaps**, envie:
   `sitemap.xml`
5. Use a **Inspeção de URL** no topo, cole o endereço da página inicial
   e clique em **Solicitar indexação**.

**Importante:** aparecer no Google **não é imediato nem garantido**.
Pode levar dias ou semanas, e o Google decide sozinho se e quando mostra
o site nas buscas. Divulgar o link (status, bio, grupos) ajuda as pessoas
a chegarem antes disso.

---

## Rodar no seu computador (opcional, para testar)

Precisa do Node.js 20 ou mais novo instalado.

```bash
npm install
ADMIN_PASSWORD="uma-senha-de-teste" SESSION_SECRET="um-segredo-longo-de-teste-123456" npm start
```

Abra <http://localhost:3000> (site) e <http://localhost:3000/admin> (dono).

Sem `DATABASE_URL`, o servidor salva os pedidos num arquivo `data.json`
local (ou no caminho definido em `DATA_FILE`). **Isso é só para
desenvolvimento local**: no Render gratuito o disco é temporário e os
pedidos sumiriam. Em produção, sempre use o Neon (`DATABASE_URL`).

Para rodar o teste automatizado:

```bash
npm test
```

Ele sobe o servidor numa porta temporária com dados temporários e verifica
a página inicial, criação de pedido, chat do cliente, login do dono,
resposta, mudança de status, acessos negados, `robots.txt` e `sitemap.xml`.

## Segurança (resumo)

- Os preços ficam só no servidor; o cliente não consegue alterar o valor.
- Cada pedido tem um token secreto do cliente; no banco fica guardado só o
  **hash** desse token.
- A senha do dono e o segredo de sessão ficam nas variáveis do Render,
  nunca no código. Se trocar o `SESSION_SECRET`, as sessões abertas caem
  (é só entrar de novo em `/admin`).
- Login, criação de pedidos e mensagens têm limite de tentativas.
- O link do material só aceita endereços `http://` ou `https://`.
  Oriente os clientes a não enviar senhas nem arquivos privados.

## Estrutura do projeto

```
monster-edit-site/
├── package.json        # scripts start/test e dependência pg
├── render.yaml         # deploy no Render (plano free)
├── vercel.json         # deploy na Vercel (rotas -> função serverless)
├── api/
│   └── index.js        # entrada serverless da Vercel (usa src/server.js)
├── .env.example        # modelo das variáveis (sem segredos)
├── src/
│   └── server.js       # servidor Node (API, chat, admin, SEO)
├── public/
│   ├── index.html      # página pública
│   ├── app.js
│   ├── admin.html      # área do dono
│   ├── admin.js
│   ├── styles.css
│   └── favicon.svg
└── test/
    └── test.js         # teste automatizado local
```
