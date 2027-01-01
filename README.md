# FechaAluno

Painel de vendas para personal trainers: organiza os leads que chegam pelo direct/WhatsApp, monta a fila **Fale hoje** (quem está esperando resposta), gera link de captação para a bio e **Pix copia e cola** na chave do próprio personal.

MVP zero dependências: só Node.js 20+ (testado no Node 26). Sem `npm install`.

Repositório: <https://github.com/base42site/fechaluno>

---

## 1. Rodar local

```bash
node server.js        # ou: npm start
```

- Landing: http://localhost:3000
- Painel: http://localhost:3000/app
- Captação (exemplo): http://localhost:3000/c/rafa-personal
- Health check: http://localhost:3000/api/health

**Conta demo** (criada no primeiro start, com 6 leads): `demo@fechaaluno.com.br` / `demo1234`
Use para gravar o vídeo de 30s da demo. Não divulgue esses dados.

Variáveis de ambiente lidas pelo servidor:

| Variável | Para que serve | Exemplo |
|---|---|---|
| `PORT` | Porta HTTP (cPanel/Passenger define sozinho) | `3000` |
| `DATA_DIR` | Pasta dos dados (pode ficar fora da aplicação) | `/home/usuario/fechaluno-data` |
| `SESSION_SECRET` | Chave que assina os cookies de sessão | frase longa e aleatória |
| `ACCESS_CODE` | Código exigido para criar conta. **Obrigatório para liberar novas contas:** sem ele o cadastro fica fechado (ninguém cria conta, nem sem pagar) | `FUNDADOR-7K3M9Q` |
| `SEED_DEMO` | `off` desliga a conta demo | `off` |
| `ALLOW_OPEN_SIGNUP` | Só para desenvolvimento local: `1` abre o cadastro sem código (nunca use em produção) | `1` |

> **Cadastro fechado por padrão (fail-closed):** se `ACCESS_CODE` não estiver definido e `ALLOW_OPEN_SIGNUP` não for `1`, o endpoint de cadastro recusa qualquer conta. Para testar a criação de conta localmente sem código: `ALLOW_OPEN_SIGNUP=1 node server.js` (No PowerShell: `$env:ALLOW_OPEN_SIGNUP="1"; node server.js`).

---

## 2. Onde ficam os leads de cada cliente

**Tudo fica em um único arquivo JSON no seu servidor:** `<DATA_DIR>/db.json` (por padrão, `data/db.json` dentro da pasta da aplicação).

- Estrutura: `{ "users": [...], "leads": [...], "sessions": [...] }`. Cada lead tem um `userId` que aponta para o personal dono dele. **Não existe arquivo separado por cliente** — a separação é lógica: toda leitura/escrita na API usa o usuário da sessão autenticada, então o personal A nunca acessa ou enxerga os leads do personal B (testado). `sessions` guarda as sessões ativas (para que logout e troca de senha revoguem cookies de verdade).
- No cPanel, com a aplicação em `/home/usuario/fechaluno`, o arquivo fica em:
  - `/home/usuario/fechaluno/data/db.json` (padrão), ou
  - `/home/usuario/fechaluno-data/db.json` (recomendado: definindo `DATA_DIR`, os dados ficam fora da pasta do código e sobrevivem a atualizações).
- O arquivo **nunca é público**: o servidor só entrega arquivos de `public/`, e a pasta de dados fica fora de `public_html`.
- **Backup automático:** a primeira gravação de cada dia copia o banco para `<DATA_DIR>/backups/db-AAAA-MM-DD.json` e mantém as 14 cópias mais recentes. Para restaurar, pare a aplicação, substitua `db.json` pela cópia e inicie de novo. O backup geral do cPanel (JetBackup/Backup Wizard) também cobre a pasta.
- **Exportação pelo cliente:** no painel, cada personal tem o botão **Exportar CSV** (`/api/leads.csv`), que baixa só os leads dele (com BOM e `;`, abre direto no Excel em português).
- Sessões e senhas: senhas com hash scrypt + salt (mínimo 8 caracteres); cookie de sessão `HttpOnly`, `SameSite=Lax` e `Secure` quando em HTTPS, assinado com `SESSION_SECRET` (ou `<DATA_DIR>/secret.txt`) e registrado no servidor — logout e troca de senha revogam os cookies antigos. Detalhes na seção 9.
- **Não edite o `db.json` com a aplicação rodando** (ela mantém o banco em memória e sobrescreve o arquivo). Pare, edite, inicie.
- Capacidade: tranquilo para centenas de contas/alguns milhares de leads. Acima disso, migrar para SQLite/Postgres.

Para zerar tudo: apague a pasta de dados (com a aplicação parada) e inicie de novo.

---

## 3. Publicar no cPanel (passo a passo)

Pré-requisito: o cPanel precisa ter **“Setup Node.js App”** (também aparece como *Node.js Selector* ou *Application Manager* — recurso CloudLinux/Passenger). Se não tiver, pule para a seção 4.

### 3.1 Subir o código

Preferência: Terminal do cPanel.

```bash
cd ~
git clone https://github.com/base42site/fechaluno.git fechaluno
```

Sem Terminal: baixe o ZIP do repositório (Code → Download ZIP), envie pelo File Manager e extraia em `/home/usuario/fechaluno` (não dentro de `public_html`). Não precisa enviar `data/`, `.git/` nem `node_modules/`.

### 3.2 Criar a aplicação Node

cPanel → **Setup Node.js App** → *Create Application*:

- **Node.js version:** 20 ou 22
- **Application mode:** Production
- **Application root:** `fechaluno` → vira `/home/usuario/fechaluno`
- **Application URL:** um domínio ou subdomínio na **raiz** (ex.: `app.seudominio.com.br` ou `fechaaluno.com.br`). Não instale em subpasta (`/fechaluno`): o app usa caminhos a partir da raiz.
- **Application startup file:** `server.js`

Clique em *Create*. (O botão *Run NPM Install* não é necessário — o projeto não tem dependências.)

### 3.3 Variáveis de ambiente (na tela do app → Environment variables)

Adicione e depois clique em **Save** / **Restart Application**:

| Nome | Valor |
|---|---|
| `SESSION_SECRET` | frase longa e aleatória (ex.: 60+ caracteres) |
| `ACCESS_CODE` | o código que você vai enviar a quem pagar (ex.: `FUNDADOR-7K3M9Q` — troque por um seu, difícil de adivinhar). **Sem ele o cadastro fica fechado** (fail-closed) |
| `DATA_DIR` | `/home/usuario/fechaluno-data` (troque `usuario` pelo seu usuário do cPanel) |
| `SEED_DEMO` | `off` (desliga a conta demo; deixe sem valor enquanto quiser demonstrar) |
| `NODE_ENV` | `production` |

Não defina `ALLOW_OPEN_SIGNUP` em produção.

`PORT` não precisa definir: o Passenger informa a porta via ambiente. A pasta de dados é criada sozinha na primeira execução (o processo roda como o seu usuário do cPanel). Opcional: `TRUST_PROXY=off` desliga a confiança em `X-Forwarded-For`/`CF-Connecting-IP` (deixe ligado no cPanel/Passenger, que roda atrás do Apache local).

### 3.4 HTTPS e teste

- Em *Domains / SSL/TLS Status*, rode o **AutoSSL** para o domínio/subdomínio do app e force o redirecionamento para HTTPS.
- Abra `https://app.seudominio.com.br/` (landing), `/app` (painel) e `/api/health` (deve responder `{"ok":true,...}`).
- Se der erro 503/Passenger: veja o *log* de stderr indicado na tela do app. Causas comuns: versão do Node incompatível, startup file errado, ou app instalado em subpasta.

### 3.5 Atualizar depois

```bash
cd ~/fechaluno && git pull
```

Depois, **Restart Application** no cPanel. Se `DATA_DIR` estiver fora da pasta do código, nenhum dado é afetado.

### 3.6 Se o seu cPanel não tiver Setup Node.js App

- Peça ao suporte para habilitar o Node.js Selector (muitos compartilhados têm).
- Ou publique em um host Node (seção 4) e aponte o DNS do domínio para lá.

---

## 4. Publicar em outros lugares (alternativas)

**Render (1 clique):** https://render.com/deploy?repo=https://github.com/base42site/fechaluno
O `render.yaml` cria o serviço Node com disco persistente em `/app/data` (plano Starter, ~US$ 7/mês, porque disco não existe no free), `SESSION_SECRET` automático e `ACCESS_CODE` pedido na criação. Para testar grátis: troque `plan: starter` por `plan: free` e remova o bloco `disk:` (dados somem a cada restart).

**Qualquer host com Docker (VPS, Railway, Fly, Koyeb):**

```bash
docker build -t fechaluno .
docker run -d --name fechaluno -p 3000:3000 \
  -v fechaluno-data:/app/data \
  -e SESSION_SECRET=troque-por-uma-frase-longa \
  -e ACCESS_CODE=FUNDADOR20 \
  fechaluno
```

Coloque nginx/Caddy na frente para HTTPS.

---

## 5. Configurar a venda (Pix direto, sem gateway)

O pagamento do plano é **somente Pix**, direto na chave da sua conta — sem gateway, sem taxa e sem cartão. A landing gera o QR Code e o **copia e cola** de R$ 97 no próprio navegador do cliente (`public/pix.js` + `public/vendor/qrcode.js`): nenhum dado de pagamento sai para serviços de terceiros.

1. Em `public/config.js` (já vem preenchido):
   ```js
   window.FECHA_CONFIG = {
     whatsapp: "5511987654321",          // só números: DDI + DDD + número (para o comprovante)
     pix: {
       key: "66764299000169",            // chave Pix = CNPJ (com ou sem pontuação)
       name: "Pablo Lourenço",           // titular da conta
       bank: "Banco Inter",              // aparece na tela de pagamento
       city: "CARMO DO PARANAIBA",       // cidade da conta (entra no BR Code; máx. 15 caracteres)
       amount: 97,                       // valor do plano fundador (R$)
     },
   };
   ```
   - **`whatsapp` está preenchido com `34991872434`** (o número que você colocou no `config.js`): o botão **“Já paguei — enviar comprovante no WhatsApp”** aparece no modal. Pode digitar com ou sem o `55` — a landing completa o DDI sozinha (`34991872434` → `wa.me/5534991872434`). Se o número estiver vazio, o botão fica escondido e o passo a passo orienta a guardar o comprovante.
   - `city` foi preenchida com **Carmo do Paranaíba (MG)**, município do CNPJ `66.764.299/0001-69` na Receita (consultado na BrasilAPI). Se a conta do Inter estiver registrada em outra cidade, troque aqui — o BR Code usa os 15 primeiros caracteres do campo.
   - Confirmado: CNPJ ativo, titular **Pablo Lourenço Pereira Rodrigues**, e o CNPJ passa na validação dos dígitos verificadores.
2. **Fluxo de venda:** o cliente clica em qualquer botão de compra → abre o modal “Pagar R$ 97 com Pix” com QR + copia e cola → paga no app do banco → manda o comprovante no seu WhatsApp → você confere e envia o `ACCESS_CODE` + link `https://seudominio.com.br/app` → ele clica em **Criar conta**, informa o código e usa o painel.
3. **Quando fechar as 20 vagas:** troque `amount` para `197` e ajuste os textos de preço em `public/index.html` (procure por `97`, `R$ 97` e “LOTE FUNDADOR”).
4. Depois de qualquer alteração em `public/config.js`: commit + push e **Restart Application** no cPanel (ou edite direto em produção antes do primeiro anúncio).

---

## 6. Checklist antes de divulgar

- [ ] `ACCESS_CODE` definido no servidor (cadastro fechado para quem não pagou) e fácil de copiar/enviar ao comprador. Teste em aba anônima: “Criar conta” sem código e com código errado têm de ser recusados; `ALLOW_OPEN_SIGNUP` não pode existir em produção.
- [ ] `SESSION_SECRET` definido (se não definir, é gerado em `<DATA_DIR>/secret.txt` e persiste).
- [ ] `SEED_DEMO=off` — ou troque a senha da conta demo / apague-a do `db.json` (com o app parado).
- [ ] `whatsapp` preenchido em `public/config.js`; `pix.key`, `pix.name`, `pix.bank`, `pix.city` e `pix.amount` conferidos: leia o QR no app do seu banco e confira que o titular aparece como **Pablo Lourenço** (o app valida a chave CNPJ antes de você confirmar qualquer pagamento).
- [ ] `DATA_DIR` fora da pasta do código e backup automático conferido em `<DATA_DIR>/backups/`.
- [ ] HTTPS ativo (AutoSSL) e `/api/health` respondendo; cadeado válido no domínio.
- [ ] Testou no celular: landing → botão de compra → QR/copia e cola → comprovante no WhatsApp (se configurado) → criar conta com código → cadastrar lead → gerar Pix → abrir `/c/seu-slug`.

---

## 7. Estrutura

```
server.js              HTTP + API + banco JSON (zero deps), seguranca, backup diario, CSV, health
public/
  index.html           landing page (com modal de pagamento Pix)
  styles.css           estilos (landing, painel, captacao, modal Pix)
  config.js            dados do Pix (chave CNPJ, titular, banco, cidade, valor) + whatsapp
  pix.js               gerador de BR Code Pix estatico (EMV + CRC16), compartilhado
  vendor/qrcode.js     gerador de QR Code local (qrcode-generator, licenca MIT)
  landing.js           aplica config, modal Pix (QR + copia e cola) + animacao de rolagem
  app.html / app.js    painel (login, funil, fila de hoje, Pix, configuracoes, senha, CSV)
  captar.html / .js    pagina publica de captacao de lead
  robots.txt           bloqueia /app, /api e /c para buscadores
Dockerfile             imagem Node 22 alpine
render.yaml            blueprint Render (servico + disco)
data/                  criado em runtime: db.json, secret.txt, backups/ (fora do git)
```

## 8. Limites conhecidos do MVP (assumidos de propósito)

- Sem “esqueci minha senha” por e-mail (o próprio cliente troca a senha nas configurações; reset manual só com acesso ao servidor).
- Sem e-mail transacional; liberação de acesso manual via código/WhatsApp.
- Plano anual avulso (R$ 97): não há cobrança recorrente nem expiração automática de conta.
- **Pagamento Pix é conferido por você, à mão:** o sistema não confirma pagamento sozinho (não há webhook de banco). Confira o comprovante na conta do Inter antes de enviar o `ACCESS_CODE`. Para mudar o valor de um lote, edite `public/config.js` + textos da landing.
- Um arquivo JSON como banco: adequado a centenas de contas; acima disso, migrar para SQLite/Postgres.

---

## 9. Segurança (o que já está protegido — e os limites)

O que o servidor já faz:

- **Senhas:** hash `scrypt` com salt por conta; mínimo **8** e máximo 200 caracteres.
- **Sessões revogáveis:** o cookie `fa_sid` é `HttpOnly`, `SameSite=Lax` e `Secure` em HTTPS. Ele leva usuário + expiração + id de sessão, assinados com HMAC-SHA256 (`SESSION_SECRET` ou `<DATA_DIR>/secret.txt`). O servidor confere a sessão no banco: **logout** apaga a sessão, e **trocar a senha** derruba todas as sessões antigas (inclusive de outros aparelhos) e emite um cookie novo para o aparelho atual.
- **Cadastro pago (fail-closed):** criar conta exige `ACCESS_CODE`, comparado em tempo constante (`timingSafeEqual`). Sem `ACCESS_CODE` configurado, o cadastro fica **fechado** — só abre com `ALLOW_OPEN_SIGNUP=1` (desenvolvimento). A interface mostra o campo “Código de acesso” e bloqueia o envio sem ele.
- **CSRF:** além do `SameSite=Lax`, toda escrita (`POST/PATCH/DELETE`) exige `Content-Type: application/json` e checagem de origem (`Origin`/`Sec-Fetch-Site`); formulários HTML de outro site são recusados (400/403).
- **Cabeçalhos de segurança** em todas as respostas: CSP restritiva (`script-src 'self'`, sem script inline/externo, `frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` (sem câmera/microfone/geolocalização), `Cross-Origin-Opener-Policy` e **HSTS** quando o acesso é HTTPS.
- **XSS:** o painel escapa (`esc()`) nome, telefone, objetivo, anotações e dados do Pix antes de montar HTML; a página de captação usa `textContent`; nenhum dado de lead vira HTML/script.
- **Rate limit por IP:** login 20/5min, cadastro 20/10min, troca de senha 10/10min, CSV 30/10min, captação pública 30/10min e consulta pública 120/5min. O IP do cliente só confia em `CF-Connecting-IP`/`X-Forwarded-For` quando a conexão TCP vem de um proxy local/privado (Apache do cPanel, cloudflared) — e usa a última entrada do XFF, não a primeira, que o cliente pode forjar. `TRUST_PROXY=off` desliga essa confiança.
- **Arquivos e rotas:** lista branca de estáticos em `public/`; `server.js`, `package.json`, `README.md`, `data/`, `.env`, `Dockerfile` e tentativas de path traversal retornam 404. `/app`, `/c/`, `/api/` e `/api/leads.csv` vão com `X-Robots-Tag: noindex, nofollow`; `robots.txt` bloqueia buscadores.
- **QR Pix local:** gerado no navegador (`public/vendor/qrcode.js`, MIT) — o BR Code, a chave CNPJ e os dados do titular **não são enviados a nenhum serviço externo** (antes o painel usava `api.qrserver.com`; removido).
- **Limites HTTP e do banco:** `headersTimeout`, `requestTimeout`, teto de cabeçalhos e corpo de 100 KB; limite de 5000 leads por conta no link público; backup diário automático.
- **Dados:** `db.json` fica fora de `public_html` (use `DATA_DIR` em outra pasta, inclusive fora do app, para sobreviver a updates); nunca é servido pelo servidor.

O que **não** existe / depende de você (sem promessa de “100% à prova de hackers” — isso não existe em nenhum sistema):

1. **HTTPS é obrigatório em produção** (AutoSSL no cPanel + force HTTPS). Sem TLS, cookie e senha trafegam em texto puro e o HSTS/`Secure` não protegem.
2. **`ACCESS_CODE` forte e secreto:** é ele que impede alguém de criar conta sem pagar. Envie só a quem comprou; se vazar, troque a env e reinicie. Se `ACCESS_CODE` ficar vazio, o cadastro fica aberto.
3. **`ACCESS_CODE` definido e forte:** o cadastro é **fail-closed** — sem `ACCESS_CODE` (e sem `ALLOW_OPEN_SIGNUP=1`) ninguém cria conta; com `ACCESS_CODE`, o formulário “Criar conta” exige o código, que é comparado em tempo constante. Só quem pagou deve receber o código; se vazar, troque a variável e reinicie.
4. **`SESSION_SECRET` longo/aleatório** e **`SEED_DEMO=off`**: a conta demo tem senha pública (`demo1234`). Em produção, desligue ou apague.
5. **`DATA_DIR` com backup:** o backup diário local (14 dias em `<DATA_DIR>/backups/`) não protege contra perda do servidor. Ative o backup do cPanel (JetBackup/Backup Wizard) ou baixe os backups periodicamente.
6. **Proteção de rede:** não há WAF/CDN nem 2FA no painel. Colocar o domínio atrás do Cloudflare (proxy laranja) ajuda contra DDoS/varredura; o IP do cPanel deve ser restrito se possível.
7. **Confirmação de pagamento é manual:** confira o Pix na sua conta antes de liberar o código.
8. **Limite conhecido:** o rate limit é em memória (reiniciar o servidor zera) e a checagem de origem aceita requisições sem `Origin` (clientes que não são navegador) — por isso o `Content-Type: application/json` obrigatório é a barreira extra para CSRF.

Se um dia o volume crescer: coloque Cloudflare na frente, migre o banco para SQLite/Postgres, use senha de app/e-mail transacional para reset e ative 2FA no cPanel.
