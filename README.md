# FechaAluno

Painel de vendas para personal trainers: organiza os leads que chegam pelo direct/WhatsApp, monta a fila **Fale hoje** (quem está esperando resposta), gera link de captação para a bio e **Pix copia e cola** na chave do próprio personal.

MVP zero dependências: só Node.js 20+ (testado no Node 26). Sem `npm install`.

## Rodar

```bash
node server.js
# ou: npm start
```

- Landing: http://localhost:3000
- Painel: http://localhost:3000/app
- Página de captação (exemplo): http://localhost:3000/c/rafa-personal

**Conta demo** (já populada com 6 leads): `demo@fechaaluno.com.br` / `demo1234`
Use para gravar o vídeo de 30s da demo e testar o produto. Não divulgue esses dados.

Os dados ficam em `data/db.json` (criado no primeiro start). Para zerar tudo, apague a pasta `data/`.

## Publicar (link permanente)

Repositório: <https://github.com/base42site/fechaluno>

**Render (1 clique, recomendado):**

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/base42site/fechaluno)

O `render.yaml` já configura tudo: serviço Node, disco persistente em `/app/data` (para não perder os leads), `SESSION_SECRET` gerado automaticamente e `ACCESS_CODE` pedido na tela de criação. O blueprint usa o plano Starter (US$ 7/mês) porque o disco persistente não existe no plano free. Para testar de graça, troque `plan: starter` por `plan: free` e apague o bloco `disk:` — só lembre que sem disco os dados somem a cada deploy/restart.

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

Depois de publicado, atualize `public/config.js` com `checkoutUrl` e `whatsapp` e faça commit + push.

## O que está pronto

- Landing page em PT-BR: dor → como funciona → recursos → preço (R$ 97/ano, lote fundador de 20 vagas) → garantia 7 dias → FAQ → CTA.
- Cadastro/login (e-mail + senha, hash scrypt, sessão em cookie HttpOnly assinado).
- Painel com funil em 5 etapas (novo, em contato, avaliação, matriculado, perdido), filtros por etapa, resumo (novos, em andamento, matriculados, conversão).
- Fila **Fale hoje**: destaca leads em aberto sem contato (1+ dia para lead novo, 2+ dias para os demais). Botão "Chamar" abre o WhatsApp com mensagem pronta; botão ✓ registra o contato.
- **Cobrar Pix**: gera BR Code estático (EMV/CRC16 padrão BCB) já com valor, usando a chave Pix do personal. O dinheiro cai direto na conta dele. O QR é renderizado via `api.qrserver.com`; se a imagem falhar, o código copia e cola continua funcionando.
- Link de captação público (`/c/<slug>`): o interessado preenche nome, WhatsApp, objetivo e cai no funil como "Novo / Link da bio". Personaliza com o nome do personal e mostra botão de WhatsApp após enviar.
- Configurações: nome, slug do link, WhatsApp, chave Pix, nome do titular, cidade.

## Colocar no ar hoje (checklist)

1. **Configure a landing** em `public/config.js`:
   ```js
   window.FECHA_CONFIG = {
     checkoutUrl: "COLE_AQUI_O_LINK_DE_PAGAMENTO", // Mercado Pago ou Asaas, R$ 97
     whatsapp: "5511987654321",                    // seu WhatsApp com DDI+DDD
   };
   ```
   Enquanto `checkoutUrl` estiver vazio, os botões de compra caem no WhatsApp (se preenchido) ou rolam até o preço.
2. **Crie o link de pagamento** (CPF, sem CNPJ):
   - **Mercado Pago**: crie uma conta pessoal (CPF), use "Receber" / "Link de pagamento" e crie um link de **valor fixo de R$ 97** com Pix/cartão. Copie o link.
   - **Asaas** (alternativa, aceita CPF): crie uma cobrança via link de pagamento com Pix e valor fixo; copie o link.
   - Confirme na plataforma que o Pix está habilitado para o seu perfil antes de divulgar.
3. **Proteja o cadastro** (opcional, recomendado): suba o servidor com `ACCESS_CODE` definido. Quem comprar recebe o código e cria a conta com ele.
   ```bash
   ACCESS_CODE=FUNDADOR20 SESSION_SECRET=uma-frase-aleatoria-longa node server.js
   ```
   Sem `ACCESS_CODE`, qualquer pessoa consegue criar conta (o pagamento vira barreira só social). Com ele, o fluxo é: pagou → você confere → envia código + link do painel no WhatsApp/e-mail → pessoa cria a conta.
4. **Publique** em qualquer host Node:
   - **Render/Railway/Fly**: novo Web Service a partir do repositório (ou upload), build `npm install`, start `npm start`. Atenção: em planos sem disco persistente, `data/db.json` some a cada deploy — anexe um disco/volume em `/app/data` ou faça upgrade quando começar a ter clientes pagantes.
   - **VPS**: `node server.js` atrás de nginx/Caddy (HTTPS). Defina `ACCESS_CODE` e `SESSION_SECRET`.
   - Variáveis lidas: `PORT`, `ACCESS_CODE`, `SESSION_SECRET`.
5. **Domínio**: sugestão `fechaaluno.com.br` (estava disponível na consulta ao Registro.br — confirme na hora de registrar e ajuste o nome se preciso). Aponte para o host.
6. **Divulgue**: 50 DMs/dia para personais (Instagram: "personal trainer + sua cidade"), grupos de academia/personal no WhatsApp/Facebook. Roteiro:
   > "Vi que você atende pelo Instagram. Tô liberando um painel que junta seus leads e te lembra de fazer follow-up — o pessoal tá perdendo 2–3 alunos por mês só por não responder. Quer testar? Tô dando acesso de fundador por R$ 97/ano."
   Grave um vídeo de 30s da tela (entre no painel demo, mostre a fila "Fale hoje" e o Pix). Sem edição.

## Estrutura

```
server.js              servidor HTTP + API + banco em JSON (zero deps)
public/
  index.html           landing page
  styles.css           estilos (landing, painel, captação)
  config.js            checkoutUrl + whatsapp
  landing.js           aplica config nos botões + animação de rolagem
  app.html / app.js    painel (login, funil, fila de hoje, Pix, configurações)
  captar.html / .js    página pública de captação de lead
data/                  criado em runtime: db.json + secret.txt (sessões)
```

## Limites conhecidos do MVP (assumidos de propósito)

- Sem "esqueci minha senha" (reset manual pelo `data/db.json` ou recriando conta).
- Sem e-mail transacional; o acesso é liberado manualmente via código/WhatsApp.
- Sem cobrança recorrente: o plano é anual avulso (R$ 97). Renovação é manual no ano seguinte.
- O vendedor confere o pagamento no painel do gateway (não há webhook ligando pagamento → conta automaticamente).
- `data/db.json` é adequado para dezenas/centenas de contas; acima disso, migrar para Postgres/SQLite.
