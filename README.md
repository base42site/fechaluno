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
| `ACCESS_CODE` | Código exigido para criar conta (protege o cadastro) | `FUNDADOR20` |
| `SEED_DEMO` | `off` desliga a conta demo | `off` |

---

## 2. Onde ficam os leads de cada cliente

**Tudo fica em um único arquivo JSON no seu servidor:** `<DATA_DIR>/db.json` (por padrão, `data/db.json` dentro da pasta da aplicação).

- Estrutura: `{ "users": [...], "leads": [...] }`. Cada lead tem um `userId` que aponta para o personal dono dele. **Não existe arquivo separado por cliente** — a separação é lógica: toda leitura/escrita na API usa o usuário da sessão autenticada, então o personal A nunca acessa ou enxerga os leads do personal B (testado).
- No cPanel, com a aplicação em `/home/usuario/fechaluno`, o arquivo fica em:
  - `/home/usuario/fechaluno/data/db.json` (padrão), ou
  - `/home/usuario/fechaluno-data/db.json` (recomendado: definindo `DATA_DIR`, os dados ficam fora da pasta do código e sobrevivem a atualizações).
- O arquivo **nunca é público**: o servidor só entrega arquivos de `public/`, e a pasta de dados fica fora de `public_html`.
- **Backup automático:** a primeira gravação de cada dia copia o banco para `<DATA_DIR>/backups/db-AAAA-MM-DD.json` e mantém as 14 cópias mais recentes. Para restaurar, pare a aplicação, substitua `db.json` pela cópia e inicie de novo. O backup geral do cPanel (JetBackup/Backup Wizard) também cobre a pasta.
- **Exportação pelo cliente:** no painel, cada personal tem o botão **Exportar CSV** (`/api/leads.csv`), que baixa só os leads dele (com BOM e `;`, abre direto no Excel em português).
- Sessões e senhas: senhas com hash scrypt + salt; cookie de sessão `HttpOnly`, `SameSite=Lax` e `Secure` quando em HTTPS (assinado com `SESSION_SECRET` ou com `<DATA_DIR>/secret.txt`).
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
| `ACCESS_CODE` | o código que você vai enviar a quem pagar (ex.: `FUNDADOR20`) |
| `DATA_DIR` | `/home/usuario/fechaluno-data` (troque `usuario` pelo seu usuário do cPanel) |
| `SEED_DEMO` | `off` (desliga a conta demo; deixe sem valor enquanto quiser demonstrar) |
| `NODE_ENV` | `production` |

`PORT` não precisa definir: o Passenger informa a porta via ambiente. A pasta de dados é criada sozinha na primeira execução (o processo roda como o seu usuário do cPanel).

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

## 5. Configurar a venda

1. Em `public/config.js`, preencha:
   ```js
   window.FECHA_CONFIG = {
     checkoutUrl: "COLE_AQUI_O_LINK_DE_PAGAMENTO", // Mercado Pago ou Asaas, R$ 97
     whatsapp: "5511987654321",
   };
   ```
   Enquanto `checkoutUrl` estiver vazio, os botões caem no WhatsApp (se preenchido) ou rolam até o preço.
2. Crie o link de pagamento como **pessoa física (CPF)**:
   - Mercado Pago: conta pessoal → “Receber” / “Link de pagamento” → valor fixo R$ 97 → Pix/cartão. Confirme que o Pix está habilitado no seu perfil.
   - Asaas (alternativa, aceita CPF): cobrança via link de pagamento com Pix.
3. Com `ACCESS_CODE` definido, o fluxo é: pagou → você confere → envia o código + link do painel → pessoa cria a conta com o código.
4. Faça commit + push das alterações (ou edite direto no arquivo em produção antes do primeiro anúncio).

---

## 6. Checklist antes de divulgar

- [ ] `ACCESS_CODE` definido no servidor (cadastro fechado para quem não pagou).
- [ ] `SESSION_SECRET` definido (se não definir, é gerado em `<DATA_DIR>/secret.txt` e persiste).
- [ ] `SEED_DEMO=off` — ou troque a senha da conta demo / apague-a do `db.json` (com o app parado).
- [ ] `checkoutUrl` e `whatsapp` preenchidos em `public/config.js`.
- [ ] `DATA_DIR` fora da pasta do código e backup automático conferido em `<DATA_DIR>/backups/`.
- [ ] HTTPS ativo (AutoSSL) e `/api/health` respondendo.
- [ ] Testou no celular: landing → pagamento (ou WhatsApp) → criar conta com código → cadastrar lead → gerar Pix → abrir `/c/seu-slug`.

---

## 7. Estrutura

```
server.js              HTTP + API + banco JSON (zero deps), backup diario, CSV, health
public/
  index.html           landing page
  styles.css           estilos (landing, painel, captacao)
  config.js            checkoutUrl + whatsapp
  landing.js           aplica config nos botoes + animacao de rolagem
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
- Sem webhook do gateway: você confere o pagamento no painel do Mercado Pago/Asaas.
- Um arquivo JSON como banco: adequado a centenas de contas; acima disso, migrar para SQLite/Postgres.
