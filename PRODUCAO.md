# Colocar a barbearia no ar (produção): passo a passo

Este guia leva o sistema do seu computador (testes) para um servidor na internet, com domínio próprio, HTTPS, pagamentos reais no Asaas, e-mail pelo Resend e avisos por WhatsApp.

**Regra de ouro:** cada serviço pago fica **no nome e no cartão do dono da barbearia**, não no seu. Você só configura. Assim o dinheiro das vendas cai na conta dele, as mensalidades são dele e, se um dia você sair do projeto, nada para.

---

## 0. Resumo: o que pedir ao dono

| Serviço | Para quê | Quem cria a conta | O que você precisa dele | Custo (confirme no site, os preços mudam) |
|---|---|---|---|---|
| **Domínio** (registro.br) | endereço do site, ex.: `barbeariaimperial.com.br` | dono (CPF/CNPJ dele) | acesso ao painel do registro.br ou que ele te adicione como contato técnico | ~R$ 40/ano (.com.br) |
| **Servidor (VPS)** | onde o sistema roda 24h | dono (cartão dele) | acesso SSH (IP + usuário + senha/chave) | ~R$ 30 a 80/mês (2 GB de RAM bastam) |
| **Asaas** (produção) | receber Pix e cartão da loja e do VIP | **dono** (CPF ou CNPJ dele, documentos dele) | ele gera a chave de API e te passa; ele cadastra a chave Pix | sem mensalidade; paga por cobrança recebida (seção 4) |
| **Resend** | e-mail de recuperação de senha | dono (ou você, é grátis no começo) | acesso ao DNS do domínio para verificar | grátis até um limite mensal; depois plano pago |
| **WhatsApp** (Z-API ou Meta) | avisos de agendamento, lembretes, pedidos, VIP | **dono** (cartão dele) | um número de WhatsApp só da barbearia (chip dedicado) e o celular para ler o QR Code | Z-API ~R$ 99/mês fixo; Meta cobra por mensagem (seção 6) |
| **Cloudinary** | fotos da galeria, cardápio, loja, eventos | dono (ou manter a sua conta) | as 3 chaves | plano grátis atende uma barbearia |
| **Google** (opcional) | login com Google e Google Agenda dos barbeiros | dono (conta Google da barbearia) | acesso ao Google Cloud Console da conta | grátis |

Dados da barbearia que você precisa para o `.env`: **nome**, **endereço completo**, **WhatsApp público** (botão do site), **horário de funcionamento** (depois ajustado pelo painel), **e-mail do dono** (para virar administrador).

---

## 1. Domínio e servidor

### 1.1 Domínio
1. O dono registra o domínio em https://registro.br (CPF ou CNPJ dele).
2. Depois que o servidor existir (passo 1.2), no painel do registro.br em **DNS**, crie:
   - registro **A**: nome vazio (`@`) → IP do servidor;
   - registro **A**: `www` → mesmo IP.
3. A propagação leva de minutos a algumas horas. Teste com `ping barbeariaimperial.com.br`: tem que responder o IP do servidor.

### 1.2 Servidor (VPS)
Qualquer VPS com **Ubuntu 24.04**, **2 GB de RAM** e **20 GB de disco** serve (Hostinger, Contabo, DigitalOcean, Hetzner, Locaweb, Magalu Cloud...). O dono contrata no cartão dele e te passa o IP e o acesso SSH.

No servidor (via `ssh root@IP`):
```bash
# Atualiza e instala o Docker
apt update && apt upgrade -y
curl -fsSL https://get.docker.com | sh

# Firewall: só SSH, HTTP e HTTPS
ufw allow OpenSSH && ufw allow 80 && ufw allow 443 && ufw --force enable

# Código do sistema (do seu repositório Git; se for privado, use uma deploy key ou token)
git clone <URL-do-seu-repositorio> /opt/barbearia
cd /opt/barbearia
```

### 1.3 Gerar os arquivos .env no servidor
Os segredos (JWT, chave de criptografia, senha do banco) são **gerados de novo no servidor**. Nunca reaproveite os do seu computador.
```bash
cd /opt/barbearia
docker run --rm -v "$PWD":/app -w /app node:20-alpine node setup.mjs
```
Isso cria `.env` (raiz) e `backend/.env`. Agora complete o `.env` da raiz:
```bash
nano .env
```
```
DB_PASSWORD=(já gerado, não mexa)
DOMAIN=barbeariaimperial.com.br
ACME_EMAIL=email-do-dono@gmail.com
```
`ACME_EMAIL` recebe avisos do certificado HTTPS (Let's Encrypt). O certificado é gerado e renovado sozinho.

> **Guarde uma cópia dos dois arquivos .env fora do servidor** (gerenciador de senhas do dono). O `ENCRYPTION_KEY` protege os tokens do Google Agenda: se ele se perder ou mudar, os barbeiros precisam conectar o Google de novo.

---

## 2. O `backend/.env` de produção, linha por linha

Abra com `nano backend/.env`. **Sem aspas nos valores** (o Docker lê o arquivo literalmente, por causa do `$` das chaves do Asaas).

```
NODE_ENV=production
PORT=3333
JWT_SECRET=(gerado pelo setup, não mexa)
ENCRYPTION_KEY=(gerado pelo setup, não mexa e guarde cópia)
JWT_EXPIRES_IN=12h

# Mesmo domínio para o site e a API (o Caddy separa /api)
FRONTEND_URL=https://barbeariaimperial.com.br
API_PUBLIC_URL=https://barbeariaimperial.com.br
# TRUST_PROXY é definido no docker-compose.prod.yml (1). Não precisa aqui.

SHOP_NAME=Barbearia Imperial
SHOP_ADDRESS=Rua Exemplo, 123 - Centro, Cidade - UF
# WhatsApp público (botão flutuante do site): só dígitos, com 55 + DDD
SHOP_WHATSAPP=5511999999999
OPEN_HOUR=9
CLOSE_HOUR=20
BOOKING_WINDOW_DAYS=30
SLOT_STEP_MINUTES=15
TZ_SHOP=America/Sao_Paulo

# Login social (seção 8). Vazio = botão some.
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
FACEBOOK_CLIENT_ID=
FACEBOOK_CLIENT_SECRET=
GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=

# WhatsApp (seção 6)
WHATSAPP_PROVIDER=zapi
ZAPI_INSTANCE_ID=
ZAPI_TOKEN=
ZAPI_CLIENT_TOKEN=
WA_CLOUD_TOKEN=
WA_CLOUD_PHONE_ID=
REMINDERS_ENABLED=true

# Imagens (seção 7)
CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=
CLOUDINARY_FOLDER=barbearia-producao

# Pagamentos (seção 4): production = dinheiro de verdade
ASAAS_ENV=production
ASAAS_API_KEY=
ASAAS_WEBHOOK_TOKEN=
STORE_RESERVATION_MINUTES=30

# E-mail (seção 5)
EMAIL_PROVIDER=resend
RESEND_API_KEY=
EMAIL_FROM=Barbearia Imperial <nao-responda@barbeariaimperial.com.br>
```

Gerar o `ASAAS_WEBHOOK_TOKEN` (texto aleatório, **não** é a chave do Asaas):
```bash
docker run --rm node:20-alpine node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Se faltar alguma variável obrigatória ou algum valor estiver errado, a API **não sobe** e mostra o motivo no log (`docker compose -f docker-compose.prod.yml logs api`).

---

## 3. Subir o sistema

```bash
cd /opt/barbearia
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml logs -f api   # Ctrl+C para sair
```
O que acontece:
- **db**: PostgreSQL, sem porta aberta para a internet.
- **api**: aplica as migrations sozinho (`migrate deploy`), cria os dados iniciais e inicia as rotinas (lembretes, pedidos, VIP, financeiro).
- **web** (Caddy): gera o site, pede o certificado HTTPS e serve `https://seu-dominio` (site) e `https://seu-dominio/api` (back-end).

Teste: abra `https://barbeariaimperial.com.br`. O cadeado tem que aparecer.

### 3.1 Primeiro administrador
1. O dono cria a conta pelo site (com o e-mail dele).
2. No servidor:
```bash
docker compose -f docker-compose.prod.yml exec api npm run admin:create -- email-do-dono@gmail.com
```
3. Ele sai e entra de novo: aparece **Administração**. Outros administradores são adicionados em *Administração > Permissões*.

### 3.2 Arrumar os dados iniciais (pelo painel)
O banco novo vem com **dados de exemplo**: 5 serviços (preços de exemplo) e 3 barbeiros (Rafael, Bruno, Diego).
- *Gestão > Serviços*: ajuste nomes, preços e durações reais; desative o que não existir.
- *Gestão > Equipe*: renomeie ou desative os barbeiros de exemplo, cadastre os reais com o WhatsApp de cada um e use **Ligar conta** (cada barbeiro cria a conta dele no site antes).
- *Gestão > Horários*: horário de cada dia, almoço, feriados.
- *Conteúdo*: cardápio, eventos, galeria. *Vendas > Loja*: produtos. *Vendas > VIP*: planos.
- *Gestão > Financeiro > Comissões*: a regra de comissão (sem regra, nenhuma comissão é calculada).

> Comece produção com o **banco limpo**. Não copie o banco de testes: os clientes de lá têm cadastro no Asaas *sandbox*, que não existe no Asaas de produção.

---

## 4. Asaas (pagamentos reais): o que o dono faz e o que você faz

### 4.1 Conta do dono
1. O dono cria a conta em https://www.asaas.com com o **CPF ou CNPJ dele** (CNPJ/MEI é o recomendado para loja).
2. Envia os documentos que o Asaas pedir (documento com foto, selfie, comprovante; para CNPJ, contrato social ou CCMEI) e aguarda a aprovação. **Sem conta aprovada, as cobranças não são liberadas.**
3. Cadastra a **conta bancária** dele para transferir o dinheiro recebido.
4. Em **Pix > Minhas chaves**, cadastra uma **chave Pix** (pode ser a aleatória). Sem chave Pix ativa o Asaas não gera QR Code. A chave **não vai no .env**.
5. Em **Minha conta > Informações**, coloca o **site** da barbearia (`https://barbeariaimperial.com.br`). Isso libera o redirecionamento do cliente de volta ao site depois de pagar.

### 4.2 Chave de API (o dono gera e te passa)
1. **Integrações > Chaves de API > Gerar chave** (produção).
2. A chave começa com `$aact_prod_...` e **aparece uma vez só**. O dono copia e te passa por um canal seguro (gerenciador de senhas, nunca grupo de WhatsApp).
3. Você coloca em `ASAAS_API_KEY=` (sem aspas) e `ASAAS_ENV=production`.

### 4.3 Webhook (avisa o sistema quando um pagamento entra)
Em **Integrações > Webhooks > Adicionar**:
| Campo | Valor |
|---|---|
| Nome | Site barbearia |
| URL | `https://barbeariaimperial.com.br/api/webhooks/asaas` |
| E-mail para avisos de falha | e-mail do dono ou o seu |
| Versão da API | v3 |
| Token de autenticação | **o mesmo valor** do `ASAAS_WEBHOOK_TOKEN` |
| Fila de sincronização | ativada |
| Tipo de envio | sequencial |
| Eventos | **Cobranças** (todos os `PAYMENT_*`) e **Assinaturas** (todos os `SUBSCRIPTION_*`) |

Se o webhook falhar (servidor fora do ar), o sistema **não perde pagamento**: a cada poucos minutos ele confere no Asaas as cobranças pendentes. O webhook só deixa a confirmação instantânea.

### 4.4 Depois de mudar o .env
```bash
docker compose -f docker-compose.prod.yml up -d api
```

### 4.5 Teste real (com dinheiro de verdade, valor pequeno)
1. Crie um produto de **R$ 5,00** (mínimo do Asaas) e compre pelo site pagando com Pix.
2. O pedido tem que mudar sozinho para **Pago** em segundos (webhook) e aparecer no *Financeiro*.
3. No painel do Asaas, estorne a cobrança se quiser o dinheiro de volta.

### 4.6 Taxas do Asaas (pagas pelo dono, descontadas de cada venda)
Tabela oficial: https://www.asaas.com/precos-e-taxas. Em outubro de 2026 a página mostrava:
- **Pix:** R$ 1,99 por cobrança recebida (R$ 0,99 nos 3 primeiros meses).
- **Cartão à vista:** 2,99% + R$ 0,49 (1,99% nos 3 primeiros meses). Parcelado tem percentual maior. O cartão cai na conta em ~30 dias (antecipação é paga à parte).
- **Sem mensalidade.** Transferência Pix para a conta do dono: grátis para pessoa física; para CNPJ, 30 grátis por mês.
- **Notificações do Asaas** (e-mail, SMS, WhatsApp, R$ 0,55 a R$ 0,99): o sistema **já desliga** isso ao cadastrar cada cliente (`notificationDisabled`). Os avisos saem do nosso WhatsApp. Não reative no painel, ou o dono paga duas vezes.

As taxas reais do contrato dele ficam em **Menu do usuário > Taxas**, dentro do Asaas.

---

## 5. E-mail (Resend): recuperação de senha

1. Conta em https://resend.com (do dono, ou a sua no começo).
2. **Domains > Add domain**: `barbeariaimperial.com.br`. O Resend mostra 3 ou 4 registros DNS (TXT/MX para SPF e DKIM).
3. No **registro.br > DNS**, crie exatamente esses registros. Aguarde o Resend mostrar **Verified**.
4. **API Keys > Create**: permissão *Sending access*. Coloque em `RESEND_API_KEY=`.
5. `EMAIL_FROM=Barbearia Imperial <nao-responda@barbeariaimperial.com.br>` (tem que ser do domínio verificado; `onboarding@resend.dev` só envia para o seu próprio e-mail de teste).
6. `EMAIL_PROVIDER=resend` e reinicie a API. Teste em *Entrar > Esqueci minha senha*.

Custo: o plano grátis tem limite mensal e diário de envios (confira em https://resend.com/pricing). Recuperação de senha gasta pouquíssimo.

---

## 6. WhatsApp: avisos automáticos (pago pelo dono)

### O que o sistema envia
- Para o **barbeiro**: novo agendamento e cancelamento.
- Para o **cliente**: confirmação, **lembrete antes do horário**, cancelamento pela barbearia, pedido da loja pago e pronto para retirar, situação do VIP.

Estimativa: **~3 a 4 mensagens por agendamento**. Uma barbearia com 300 atendimentos por mês envia por volta de 1.000 mensagens.

Toda mensagem fica registrada (enviada, falhou ou pulada por falta de telefone). Uma falha de WhatsApp **nunca** cancela agendamento nem pedido.

### Qual usar

| | **Z-API** (recomendado para começar) | **API oficial da Meta (Cloud API)** |
|---|---|---|
| Como funciona | conecta um WhatsApp comum ou Business lendo um QR Code (como o WhatsApp Web) | WhatsApp Business Platform, número registrado na Meta |
| Custo | **mensalidade fixa por número** (~R$ 99/mês; confira em https://www.z-api.io), mensagens ilimitadas | **por mensagem**, preço por categoria e país; tabela oficial: https://developers.facebook.com/docs/whatsapp/pricing |
| Burocracia | baixa: cria a instância, lê o QR Code e pronto | alta: Meta Business verificado, número dedicado, **modelos de mensagem aprovados** |
| Risco | é uma API **não oficial**: se o número mandar muita mensagem ou receber denúncias, o WhatsApp pode bloqueá-lo. Use um **chip só para a barbearia** | oficial, sem risco de bloqueio por uso de API |
| Situação no sistema | **implementado**; falta configurar e validar com o número real | **parcial**: o sistema envia texto livre. A Meta só aceita texto livre até 24 h depois de o cliente mandar mensagem; lembretes e avisos fora dessa janela exigem **modelos aprovados**, que ainda não estão implementados |

**Recomendação:** começar com a **Z-API**, num número exclusivo da barbearia. Se o volume crescer ou o dono quiser a via oficial, eu implemento os modelos da Meta (é uma etapa à parte).

### 6.1 Configurar a Z-API (o dono paga, você configura)
1. O dono cria a conta em https://www.z-api.io e assina o plano (cartão dele).
2. **Instâncias > Nova instância**. Com o celular da barbearia: *WhatsApp > Aparelhos conectados > Conectar aparelho* e lê o QR Code da instância.
3. Na instância, copie o **ID da instância** e o **Token** → `ZAPI_INSTANCE_ID` e `ZAPI_TOKEN`.
4. Em **Segurança** (conta), ative e copie o **Client-Token** → `ZAPI_CLIENT_TOKEN`.
5. `WHATSAPP_PROVIDER=zapi` e reinicie a API.
6. Teste: faça um agendamento com o seu número no cadastro. Você e o barbeiro devem receber a mensagem. Se falhar, o motivo aparece em `docker compose -f docker-compose.prod.yml logs api | grep notify`.

Cuidados: o celular conectado pode ficar desligado (a Z-API mantém a sessão), mas **não desconecte** o aparelho em "Aparelhos conectados". Se desconectar, leia o QR Code de novo.

### 6.2 Telefones
O sistema guarda os números como `55 + DDD + número`. Cada barbeiro tem o WhatsApp dele cadastrado em *Equipe* (é para lá que vão os avisos). O cliente informa o celular no cadastro.

---

## 7. Imagens (Cloudinary)
- Pode continuar a sua conta atual ou criar uma no nome do dono (https://cloudinary.com, plano grátis). Se trocar de conta, as imagens de teste não vão junto (o que é bom: em produção o conteúdo é cadastrado do zero).
- Use outra pasta para não misturar com os testes: `CLOUDINARY_FOLDER=barbearia-producao`.
- As 3 chaves ficam em *Settings > API Keys*.

---

## 8. Login social e Google Agenda (opcional)
Endereços de retorno para cadastrar em cada provedor (troque o domínio):
| Provedor | URL de retorno (redirect URI) |
|---|---|
| Google (login) | `https://barbeariaimperial.com.br/api/auth/google/callback` |
| Google Agenda (barbeiros) | `https://barbeariaimperial.com.br/api/barber/google/callback` |
| Facebook | `https://barbeariaimperial.com.br/api/auth/facebook/callback` |
| GitHub | `https://barbeariaimperial.com.br/api/auth/github/callback` |

**Google** (https://console.cloud.google.com, com a conta Google da barbearia):
1. Crie um projeto. Em **APIs e serviços**, ative a **Google Calendar API**.
2. **Tela de consentimento OAuth**: externo, nome da barbearia, e-mail do dono, domínio autorizado `barbeariaimperial.com.br`. Escopos: `openid`, `email`, `profile` e `calendar.events`.
3. **Publique o app** (status *Em produção*). Em modo *Teste*, o acesso ao Google Agenda expira a cada 7 dias. Como a agenda é um escopo sensível, o Google mostra o aviso "app não verificado" até passar pela verificação dele; para poucos barbeiros dá para seguir clicando em *Avançado > Continuar*.
4. **Credenciais > Criar ID do cliente OAuth > Aplicativo da Web**, com as duas URLs do Google da tabela. Copie o ID e a chave secreta → `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET`.

**Facebook** exige app em modo *Live* e verificação da empresa. Se não for usar, deixe vazio: o botão some.

---

## 9. Backups (obrigatório)
Backup automático do banco todo dia às 3h, mantendo 14 dias:
```bash
mkdir -p /opt/barbearia/backups
crontab -e
```
Adicione a linha:
```
0 3 * * * cd /opt/barbearia && docker compose -f docker-compose.prod.yml exec -T db pg_dump -U barbearia -d barbearia --no-owner | gzip > backups/barbearia-$(date +\%F).sql.gz && find backups -name '*.sql.gz' -mtime +14 -delete
```
**Copie os backups para fora do servidor** de vez em quando (Google Drive do dono, por exemplo): se o servidor sumir, o backup some junto.

Restaurar (cuidado, substitui os dados):
```bash
gunzip -c backups/barbearia-AAAA-MM-DD.sql.gz | docker compose -f docker-compose.prod.yml exec -T db psql -U barbearia -d barbearia
```

---

## 10. Atualizar o sistema depois
```bash
cd /opt/barbearia
docker compose -f docker-compose.prod.yml exec -T db pg_dump -U barbearia -d barbearia --no-owner | gzip > backups/antes-update-$(date +%F).sql.gz
git pull
docker compose -f docker-compose.prod.yml up -d --build
```
As migrations do banco rodam sozinhas ao iniciar a API.

---

## 11. Checklist final antes de divulgar
- [ ] `https://seu-dominio` abre com cadeado; `http://` e `www.` redirecionam.
- [ ] Dono é administrador; barbeiros de exemplo renomeados ou desativados; serviços e preços reais.
- [ ] Nenhum dado de exemplo (selo "Exemplo") no site. Se rodou `demo:data` antes de ligar o Asaas de produção: `docker compose -f docker-compose.prod.yml exec api npm run demo:data -- --remove`.
- [ ] Cada barbeiro com conta ligada e WhatsApp cadastrado em *Equipe*.
- [ ] Horários, almoço e feriados conferidos.
- [ ] Agendamento de teste: cliente e barbeiro receberam o WhatsApp.
- [ ] *Esqueci minha senha* chegou por e-mail (remetente do domínio).
- [ ] Compra de R$ 5 com Pix confirmada sozinha (webhook) e estornada.
- [ ] Inscrição paga de teste num evento (valor mínimo R$ 5) confirmada e estornada: a vaga volta sozinha.
- [ ] Assinatura VIP de teste criada e cancelada (se for oferecer VIP).
- [ ] Regra de comissão cadastrada.
- [ ] Backup diário configurado e um backup copiado para fora do servidor.
- [ ] Cópia dos dois `.env` guardada com o dono.
- [ ] (Recomendado) Página de política de privacidade: o site guarda nome, e-mail e celular dos clientes (LGPD).

## Problemas comuns
| Sintoma | Causa provável |
|---|---|
| Site sem cadeado / erro de certificado | DNS ainda não aponta para o servidor, ou portas 80/443 fechadas no firewall do provedor |
| API não sobe | variável inválida no `backend/.env`: `docker compose -f docker-compose.prod.yml logs api` mostra qual |
| Pix sem QR Code | conta Asaas sem chave Pix ativa, ou conta ainda não aprovada |
| Pagamento não confirma na hora | webhook com URL ou token errado (confere em *Integrações > Webhooks > Logs*); a rotina confirma em poucos minutos de qualquer jeito |
| Ninguém recebe WhatsApp | instância Z-API desconectada (ler o QR Code de novo) ou mensalidade vencida |
| E-mail não chega | domínio não verificado no Resend ou `EMAIL_FROM` de outro domínio |
| Barbeiro perdeu o Google Agenda | app do Google em modo *Teste* (expira em 7 dias) ou `ENCRYPTION_KEY` trocado |
