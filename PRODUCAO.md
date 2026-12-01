# Colocar a barbearia no ar (produção): Netlify + Render + domínio próprio

Este guia leva o sistema do seu computador (testes) para a internet:

- **Site (React)** na **Netlify**: `https://www.seudominio.com.br`
- **API (Node) + banco PostgreSQL** no **Render**: `https://api.seudominio.com.br`
- **HTTPS (cadeado)** automático e grátis nas duas plataformas
- Pagamentos reais no **Asaas** (só Pix), e-mail pelo **Resend**, avisos por **WhatsApp**, imagens no **disco do Render**

**Regra de ouro:** cada serviço pago fica **no nome e no cartão do dono da barbearia**, não no seu. Você só configura. Assim o dinheiro das vendas cai na conta dele, as mensalidades são dele e, se um dia você sair do projeto, nada para.

> Valores e telas conferidos em **22/10/2026** nas páginas oficiais (links em cada seção). Preços mudam: confira antes de contratar.

---

## 1. Diagnóstico: o que o projeto já tinha e o que foi ajustado

| Ponto | Situação |
|---|---|
| Site e API em domínios diferentes | **Pronto.** O site chama a API pelo endereço em `VITE_API_URL`; o login usa token no cabeçalho `Authorization` (não depende de cookie entre domínios). O CORS libera só o endereço em `FRONTEND_URL`. É o mesmo modelo do desenvolvimento (porta 5173 → 3333). |
| Login com Google | **Pronto.** O cookie de segurança do login fica no próprio domínio da API (`SameSite=Lax`), que funciona com o site em outro domínio. |
| Banco | **Compatível.** PostgreSQL 16 com a extensão `btree_gist` (impede agendamentos sobrepostos), que o Render suporta. As migrations rodam sozinhas a cada deploy. |
| Rotinas automáticas (lembretes, conferência de pagamentos, expiração, VIP, financeiro) | Rodam **dentro da API**. Exigem a API **sempre ligada** (plano pago Starter) e **uma única instância**. |
| **Imagens** | **Ajustado.** Todas (galeria, cardápio, loja, eventos e perfil) são otimizadas em webp e gravadas num disco persistente do Render. Trocar o endereço da API não quebra nenhuma foto. |
| Build do site sem endereço da API | **Ajustado.** Na Netlify, o build falha com mensagem clara se `VITE_API_URL` faltar ou não for `https` (antes o site sairia apontando para `localhost`). |
| Chave do Asaas do ambiente errado | **Ajustado.** A API não sobe se `ASAAS_ENV=production` estiver com chave de sandbox (`$aact_hmlg_`) ou o contrário. |
| IP real do cliente atrás do proxy do Render | **Ajustado.** Nova rota `GET /health/ip` para conferir o `TRUST_PROXY` (limite de tentativas por IP). |
| Configuração das plataformas | **Novo:** `render.production.yaml` (API, banco e disco no Render), `render.yaml` (só a demonstração grátis) e `netlify.toml` (build, rotas do site, cabeçalhos de segurança e cache). |
| Segredos no repositório | Conferido: nenhum `.env`, backup ou chave no Git (nem no histórico). Os segredos de produção ficam só nos painéis do Render e da Netlify. |

---

## 2. Custos reais (por mês)

### 2.1 Plataformas (você/dono paga em dólar, no cartão)

| Item | Plano | Preço | Observação |
|---|---|---|---|
| API no Render | Web Service **Starter** (512 MB, 0,5 CPU) | **US$ 7,00** | Sempre ligada. O Free “dorme” após 15 min sem acesso e pararia lembretes e a conferência de pagamentos: não serve. |
| Banco no Render | Postgres **Basic-256mb** (256 MB, 0,1 CPU) | **US$ 6,00** | O Postgres Free **expira em 30 dias** (e é apagado 14 dias depois) e **não tem backup**: não serve. |
| Disco do banco | 1 GB | **US$ 0,30** | US$ 0,30 por GB. O padrão do Basic é **15 GB (US$ 4,50)**: o `render.yaml` já fixa **1 GB**, que sobra para uma barbearia e pode aumentar depois (não diminui). |
| Workspace Render | **Hobby** | US$ 0 | Inclui **2 domínios** (usamos 1: `api.`) e **5 GB de tráfego/mês**; acima disso, US$ 0,15/GB. As fotos agora passam pela API (cerca de 30 KB a miniatura e 100 KB a principal, com cache longo no navegador). |
| Disco das imagens | 2 GB | **US$ 0,50** | US$ 0,25 por GB. 1 GB guarda milhares de fotos. Aumenta em segundos, sem parar o site, mas **nunca diminui**. |
| Site na Netlify | **Free** | **US$ 0** | 300 créditos/mês. Cada publicação do site gasta 15 créditos; cada GB de tráfego, 20. As fotos cadastradas no painel não passam pela Netlify. |
| **Total das plataformas** | | **≈ US$ 14/mês** | + IOF de compra internacional no cartão e a variação do dólar. A proposta usa ≈ US$ 15 como margem. |

Fontes: [render.com/pricing](https://render.com/pricing), [Render Free](https://render.com/docs/free), [Render custom domains](https://render.com/docs/custom-domains), [netlify.com/pricing](https://www.netlify.com/pricing/), [créditos da Netlify](https://docs.netlify.com/manage/accounts-and-billing/billing/billing-for-credit-based-plans/credit-based-pricing-plans/).

**Sobre a Netlify:** no plano **Free**, se os 300 créditos acabarem, o site sai do ar até o mês virar. Acompanhe em *Billing*. Se chegar perto do limite, o **Personal** custa US$ 9/mês (1.000 créditos, com recarga automática opcional).

### 2.2 Serviços externos (à parte das plataformas)

| Serviço | Custo | Seção |
|---|---|---|
| Domínio `.com.br` (registro.br) | ~R$ 40/ano | 4 |
| HTTPS / certificado | **grátis** (Netlify e Render emitem e renovam sozinhos). **Não compre certificado SSL.** | 7 |
| Asaas | sem mensalidade; R$ 1,99 por Pix recebido (R$ 0,99 nos 3 primeiros meses). O site aceita só Pix | 8 |
| WhatsApp pela Z-API | ~R$ 99/mês fixo (opcional, mas recomendado) | 10 |
| Resend (e-mail) | grátis até o limite do plano gratuito | 9 |
| Imagens | sem custo à parte: ficam no disco do Render | 11 |
| Google (login e agenda) | grátis | 12 |

### 2.3 Limitações a conhecer antes de contratar
- **Não há servidor do Render no Brasil.** A região mais próxima é **Virginia (EUA)**: cada ação no site tem ~0,1 a 0,2 s a mais de atraso. É imperceptível para agendar e comprar. A região **não muda** depois de criada.
- **Uma instância só.** As rotinas rodam dentro da API: **não aumente para 2 instâncias** (as rotinas rodariam em dobro). Para crescer, aumente o tamanho (Standard, US$ 25).
- **Banco pequeno (256 MB de RAM).** Suficiente para uma barbearia; se ficar lento com o tempo, o próximo é o Basic-1gb (US$ 19).
- **Backup:** o Basic tem recuperação para qualquer momento dos **últimos 3 dias** (no workspace Hobby) e exportações manuais guardadas por 7 dias. Por isso a seção 15 pede uma cópia semanal fora do Render.
- **Prévias de deploy da Netlify** (deploy previews) não conversam com a API de produção (o CORS só libera o endereço oficial). Isso é proposital.

---

## 3. Ordem recomendada (do zero ao ar, com segurança)

1. **Contas e domínio:** dono registra o domínio; crie as contas Render e Netlify (com GitHub). *(seções 4 e 5)*
2. **Render em modo seguro:** cria API + banco pelo `render.yaml` com **Asaas em sandbox**, e-mail e WhatsApp em modo `console`. *(seção 5)*
3. **Netlify:** publica o site apontando para a API. *(seção 6)*
4. **DNS e HTTPS:** liga `www.`, a raiz e `api.` ao domínio e confere os cadeados. *(seção 7)*
5. **Ajustes finais de URL:** `FRONTEND_URL`, `API_PUBLIC_URL`, `VITE_API_URL` com o domínio definitivo; confere `TRUST_PROXY`. *(seções 5.4 e 6.3)*
6. **Primeiro admin e dados reais** pelo painel. *(seção 13)*
7. **Teste completo ainda em sandbox:** agendar, comprar (Pix de teste), inscrição em evento. *(seção 14)*
8. **Resend, WhatsApp, Google.** *(seções 9, 10 e 12)*
9. **Asaas de produção** (por último): troca a chave, configura o webhook e faz **uma compra real de R$ 5**, estornada em seguida. *(seção 8)*
10. **Backups e monitoramento** configurados e testados. *(seções 15 e 16)*
11. Checklist final e divulgação. *(seção 18)*

---

### 3.1 Da demonstração para as contas do dono
1. **Repositório:** crie o GitHub privado do dono e envie o código. Nunca envie `.env` (o `.gitignore` já bloqueia).
2. **Render e Netlify:** crie tudo do zero nas contas dele, ligadas ao repositório novo, usando o `render.production.yaml`.
3. **Segredos novos:** deixe o Render gerar `JWT_SECRET` e `ENCRYPTION_KEY`, e crie um `ASAAS_WEBHOOK_TOKEN` novo. **Não copie os da demonstração.**
4. **Banco novo e limpo:** não copie dados de teste. Sem `DEMO_DATA`. `ADMIN_EMAIL` com o e-mail do dono.
5. **Chaves do dono:** Asaas, Z-API, Resend e Google nas contas dele.
6. **Encerre a demonstração** depois que a produção estiver no ar: apague os serviços antigos e revogue as chaves antigas.

## 4. O que pedir ao dono

| Serviço | Para quê | Quem cria a conta | O que você precisa dele |
|---|---|---|---|
| **Domínio** (registro.br) | endereço do site | dono (CPF/CNPJ dele) | acesso ao painel do registro.br (ou ser adicionado como contato técnico) |
| **Render** | API e banco | dono (cartão dele); você entra como membro, se preferir | acesso ao workspace |
| **Netlify** | site | dono (cartão dele) | acesso à equipe |
| **GitHub** | o código que Render e Netlify publicam | você (repositório **privado** recomendado) | — |
| **Asaas** (produção) | receber os Pix da loja, eventos e VIP | **dono** (documentos dele) | ele gera a chave de API e cadastra a chave Pix |
| **Resend** | e-mail de recuperação de senha | dono (ou você) | acesso ao DNS para verificar o domínio |
| **WhatsApp** (Z-API) | avisos e lembretes | **dono** (cartão dele) | um chip só da barbearia e o celular para ler o QR Code |
| **Fotos** | ficam no disco do Render | dono | as fotos reais (com autorização das pessoas que aparecem) |
| **Google** (opcional) | login com Google e Google Agenda | dono (conta Google da barbearia) | acesso ao Google Cloud Console |

Dados da barbearia: **nome**, **endereço completo**, **WhatsApp público** (botão do site), **horário de funcionamento** (ajustado depois no painel), **e-mail do dono** (para virar administrador).

### 4.1 Domínio
O dono registra em https://registro.br. Você vai precisar do painel dele na seção 7. **Não aponte nada ainda.**

---

## 5. Render: API e banco

### 5.1 Criar pelo Blueprint
O arquivo `render.production.yaml` (na raiz do projeto) descreve tudo: API em Docker (pasta `backend`), plano Starter, disco de 2 GB para as imagens, região Virginia, verificação de saúde em `/health`, banco Postgres 16 Basic-256mb com **1 GB** e **sem acesso pela internet** (só a API conecta, pela rede interna). O `render.yaml` é só da demonstração grátis: não use em produção.

1. Envie o código para o GitHub (repositório privado).
2. https://dashboard.render.com → **New → Blueprint** → conecte o GitHub e escolha o repositório.
3. Em **Blueprint Path**, escreva `render.production.yaml`. O Render mostra o que vai criar: **barbearia-api** (Web Service, com disco) e **barbearia-db** (Postgres). Confira os planos (Starter e Basic-256mb) antes de confirmar.
4. Ele pede os valores das variáveis marcadas como “sync: false”. Preencha agora só o essencial (o resto pode ficar vazio e ser preenchido depois em *Environment*):

| Variável | Valor agora | Observação |
|---|---|---|
| `FRONTEND_URL` | `https://www.seudominio.com.br` | **exatamente** o endereço principal do site (seção 7.1), sem barra no fim. Até o domínio existir, use o endereço `https://NOME.netlify.app` e troque depois. |
| `API_PUBLIC_URL` | `https://api.seudominio.com.br` | até o domínio existir, use `https://barbearia-api.onrender.com` (o endereço que o Render mostrar) |
| `SHOP_NAME`, `SHOP_ADDRESS` | dados da barbearia | |
| `SHOP_WHATSAPP` | `5511999999999` | só dígitos, 55 + DDD + número; vazio esconde o botão do WhatsApp |
| `ASAAS_API_KEY` | chave **de sandbox** (`$aact_hmlg_...`) | o `render.yaml` já põe `ASAAS_ENV=sandbox`; produção só na seção 8 |
| `ASAAS_WEBHOOK_TOKEN` | texto aleatório (veja abaixo) | **não** é a chave do Asaas |
| `ADMIN_EMAIL` | e-mail do dono | a conta criada no site com esse e-mail vira o primeiro administrador; os próximos são criados em *Permissões* |
| demais | vazio | preenchidos nas seções 9 a 12 |

Gerar o `ASAAS_WEBHOOK_TOKEN` (no seu computador; copie direto para o Render, não salve em arquivo):
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

`JWT_SECRET` e `ENCRYPTION_KEY` são **gerados pelo próprio Render** (`generateValue`). Depois do primeiro deploy, abra *barbearia-api → Environment*, revele o `ENCRYPTION_KEY` e **guarde uma cópia no gerenciador de senhas do dono**: ele protege os tokens do Google Agenda e **nunca deve mudar**.

> O Render lê os valores literalmente: o `$` das chaves do Asaas não precisa de aspas nem escape (diferente do `docker-compose`).

### 5.2 Primeiro deploy
O Render constrói a imagem (`backend/Dockerfile`) e, ao iniciar: aplica as migrations, cria os dados iniciais (5 serviços e 3 barbeiros de exemplo, ajustados no painel depois) e liga as rotinas.

Confira:
- *barbearia-api → Logs*: deve aparecer `Seed ok` e `API em ... (production, whatsapp: console)`.
- Se a configuração estiver errada, a API **não sobe** e o log diz qual variável (ex.: `ASAAS_API_KEY: a chave não é do ambiente em ASAAS_ENV`).
- Abra `https://barbearia-api.onrender.com/health` → `{"ok":true}` (testa API e banco).

### 5.3 Shell (comandos na API)
Planos pagos têm a aba **Shell** no serviço. É ali que se rodam os comandos do projeto, por exemplo o primeiro administrador (seção 13):
```bash
npm run admin:create -- email-do-dono@gmail.com
```

### 5.4 Conferir o `TRUST_PROXY` (limite de tentativas por IP)
O Render fica na frente da API. Com o valor errado, todos os clientes pareceriam o mesmo IP (e um bloquearia o outro no limite de tentativas de login).
1. Descubra seu IP (pesquise “meu ip” no Google).
2. Abra `https://api.seudominio.com.br/health/ip` (ou o `.onrender.com`).
3. **Bateu com o seu IP** → está certo.
4. **Mostrou outro IP** (ex.: começando com `10.` ou um IP da Cloudflare) → em *Environment*, aumente `TRUST_PROXY` em 1, salve (o Render refaz o deploy) e confira de novo. Na demonstração, no endereço `onrender.com`, o certo foi `3`. Use o menor número que mostre o seu IP real, e **confira de novo depois de ligar o domínio próprio**.

### 5.5 Mudar variáveis depois
*barbearia-api → Environment → Edit*. Ao salvar, o Render publica de novo com o valor novo (cerca de 2 a 5 minutos, sem tirar o site do ar).

---

## 6. Netlify: o site

### 6.1 Criar o site
1. https://app.netlify.com → **Add new project → Import an existing project → GitHub** → escolha o repositório.
2. A Netlify lê o `netlify.toml` (na raiz): pasta `frontend`, comando `npm run build`, publica `dist`, Node 20. Não precisa mudar nada nessa tela.
3. Antes do primeiro deploy, em **Environment variables**, crie:

| Variável | Valor |
|---|---|
| `VITE_API_URL` | `https://api.seudominio.com.br/api` (até o domínio existir: `https://barbearia-api.onrender.com/api`) |
| `VITE_COMPANY_NAME` | razão social do dono (aparece na política de privacidade) |
| `VITE_COMPANY_CNPJ` | CNPJ do dono (aparece na política de privacidade) |
| `VITE_CONTACT_EMAIL` | e-mail para pedidos sobre dados pessoais |

`VITE_API_URL` não é segredo (vai dentro do site), mas precisa estar certo: **sem ele, o build falha de propósito** com a mensagem “Defina VITE_API_URL na Netlify...”.

### 6.2 O que o `netlify.toml` já faz
- Todas as rotas (`/loja`, `/inscricoes/...`, `/admin`) abrem o site (aplicativo de página única).
- Cabeçalhos de segurança (HSTS, `nosniff`, bloqueio de iframe, etc.).
- Cache longo para os arquivos com hash do Vite; o `index.html` sempre atualizado.

### 6.3 Depois de trocar o domínio
Sempre que mudar `VITE_API_URL`, faça **Deploys → Trigger deploy → Deploy site**: o valor entra no site na hora do build.

---

## 7. Domínio, DNS e HTTPS (passo a passo)

### 7.1 Estrutura recomendada

| Endereço | Onde roda | Papel |
|---|---|---|
| `www.seudominio.com.br` | Netlify | **endereço principal do site** |
| `seudominio.com.br` (sem www) | Netlify | redireciona para o `www` |
| `api.seudominio.com.br` | Render | API (o cliente nunca digita) |

**Por que o `www` como principal (e não o domínio sem www):** a documentação da Netlify recomenda um subdomínio como principal quando o DNS fica fora dela, porque o domínio “pelado” só pode apontar para um IP fixo e não usa o roteamento da rede de distribuição deles. O DNS do registro.br não oferece o tipo de registro (ALIAS/ANAME) que resolveria isso. Quem digitar sem `www` chega do mesmo jeito (redirecionamento automático).

> Prefere o domínio sem `www` como principal? Use a **Opção B** abaixo (DNS na Netlify), que suporta isso bem. Nesse caso troque `www.seudominio.com.br` por `seudominio.com.br` em `FRONTEND_URL` e no Asaas.

### 7.2 Escolha onde ficará o DNS

| | **Opção A: DNS no registro.br** (recomendada) | **Opção B: DNS na Netlify** |
|---|---|---|
| O que muda no registro.br | só cria registros na zona DNS | troca os **servidores DNS** do domínio para os da Netlify |
| Onde ficam os registros da API e do Resend | no registro.br | no painel de DNS da Netlify |
| Domínio sem www como principal | funciona, mas por IP fixo | funciona plenamente |
| Risco | baixo; tudo continua onde está | se o dono já usa e-mail no domínio (ex.: Google Workspace), os registros de e-mail precisam ser recriados na Netlify **antes** da troca |

Siga **uma** das duas.

### 7.3 Opção A: DNS no registro.br

**1. Na Netlify (site):** *Domain management → Add a domain* → digite `www.seudominio.com.br` → confirme. A Netlify adiciona também o domínio sem www e mostra **“Pending DNS verification”** com os valores exatos para copiar:
- o **CNAME** do `www` (algo como `NOME-DO-SITE.netlify.app`);
- o registro **A** do domínio sem www (o IP do balanceador da Netlify; copie o que o painel mostrar).

**2. No Render (API):** *barbearia-api → Settings → Custom Domains → + Add Custom Domain* → `api.seudominio.com.br` → *Save*. O Render mostra o **CNAME** para copiar (o endereço `....onrender.com` do serviço).

**3. No registro.br:** *Domínios → seu domínio → DNS → Configurar zona DNS* (ou *Editar zona*) e crie:

| Tipo | Nome | Valor (copie do painel) | Vem de |
|---|---|---|---|
| `A` | *(vazio / raiz)* | IP mostrado pela Netlify | Netlify |
| `CNAME` | `www` | `NOME-DO-SITE.netlify.app` mostrado pela Netlify | Netlify |
| `CNAME` | `api` | `barbearia-api.onrender.com` (ou o que o Render mostrar) | Render |

Cuidados:
- **Apague registros `AAAA`** que existirem na raiz, no `www` ou no `api` (o Render pede isso, e um IPv6 antigo atrapalha a emissão do certificado).
- Se a zona tiver registros **CAA**, inclua `letsencrypt.org` (Netlify e Render) e `pki.goog` (Render). Sem registros CAA, não precisa fazer nada.
- **Não** coloque `https://` nem barra no valor dos registros.

**4. Verificar:** aguarde a propagação (de minutos a algumas horas) e:
- Netlify: o aviso “Pending DNS verification” some e, em *Domain management → HTTPS*, aparece o certificado emitido.
- Render: clique em **Verify** ao lado do domínio; depois aparece **Certificate Issued**. (Um erro 502 logo após verificar é normal por alguns minutos.)

### 7.4 Opção B: DNS na Netlify
1. Netlify: *Domains → Add or register domain* → `seudominio.com.br` → siga até **“Set up Netlify DNS”**. A Netlify mostra **4 servidores de nomes** (copie do painel).
2. Antes de trocar: se o domínio tiver e-mail (MX) ou outros registros no registro.br, recrie-os no painel de DNS da Netlify.
3. registro.br: *Domínios → seu domínio → DNS → Alterar servidores DNS* → cole os 4 servidores da Netlify. A troca pode levar até 24 h (o registro.br avisa no painel).
4. Netlify: no site, *Domain management → Add a domain* → `seudominio.com.br` (os registros da Netlify são criados sozinhos).
5. Render: adicione `api.seudominio.com.br` (como em 7.3, passo 2) e, no **painel de DNS da Netlify** (*Domains → seudominio.com.br → Add new record*), crie o `CNAME` `api` → valor mostrado pelo Render. Depois, **Verify** no Render.
6. Os registros do Resend (seção 9) também vão no painel de DNS da Netlify.

### 7.5 HTTPS: o que esperar e como conferir
- **Não é preciso comprar nem instalar certificado.** Netlify (Let's Encrypt) e Render (Let's Encrypt ou Google Trust Services) emitem e **renovam sozinhos**, de graça, assim que o DNS aponta para eles.
- O Render **redireciona HTTP → HTTPS** sozinho. A Netlify também redireciona assim que o certificado está ativo; confira com o teste abaixo.
- O `netlify.toml` envia o cabeçalho **HSTS** (o navegador passa a usar só HTTPS). Não use `preload` sem certeza: é difícil de desfazer.

Testes (no Git Bash ou no PowerShell do Windows, use `curl.exe` no lugar de `curl`):
```bash
# DNS apontando certo
nslookup www.seudominio.com.br
nslookup api.seudominio.com.br

# Redirecionamentos (esperado: 301/308 com Location em https://www...)
curl -sI http://seudominio.com.br | grep -iE "^HTTP|^location"
curl -sI https://seudominio.com.br | grep -iE "^HTTP|^location"
curl -sI http://api.seudominio.com.br/health | grep -iE "^HTTP|^location"

# Certificado válido (mostra emissor e validade)
curl -svI https://www.seudominio.com.br 2>&1 | grep -iE "issuer|expire|subject:"
curl -svI https://api.seudominio.com.br/health 2>&1 | grep -iE "issuer|expire|subject:"

# API e banco respondendo pelo domínio
curl -s https://api.seudominio.com.br/health    # {"ok":true}
```
No navegador: clique no cadeado → *Conexão segura → Certificado válido*: confira o domínio e a data de validade (renovação automática antes de vencer).

### 7.6 Depois que os cadeados aparecerem
1. Render → *Environment*: `FRONTEND_URL=https://www.seudominio.com.br` e `API_PUBLIC_URL=https://api.seudominio.com.br`.
2. Netlify → `VITE_API_URL=https://api.seudominio.com.br/api` → *Trigger deploy*.
3. Confira o `TRUST_PROXY` (seção 5.4).
4. Abra o site, entre e navegue: se aparecer erro de CORS no console do navegador (F12), o `FRONTEND_URL` não bate exatamente com o endereço da barra (www, https, sem barra no fim).

---

## 8. Asaas (pagamentos reais): por último

Até aqui tudo roda em **sandbox** (dinheiro de mentira). Só passe para produção depois do teste completo da seção 14.

### 8.1 Conta do dono
1. O dono cria a conta em https://www.asaas.com com o **CPF ou CNPJ dele** (CNPJ/MEI é o recomendado para loja).
2. Envia os documentos que o Asaas pedir e aguarda a aprovação. **Sem conta aprovada, as cobranças não são liberadas.**
3. Cadastra a **conta bancária** dele para transferir o dinheiro recebido.
4. Em **Pix → Minhas chaves**, cadastra uma **chave Pix** (pode ser a aleatória). Sem chave Pix ativa o Asaas não gera QR Code. A chave **não vai em variável de ambiente**.
5. Em **Minha conta → Informações**, coloca o **site**: `https://www.seudominio.com.br`. Isso libera o retorno do cliente ao site depois de pagar.

### 8.2 Chave de API (o dono gera e te passa)
1. **Integrações → Chaves de API → Gerar chave** (na conta de produção).
2. Começa com `$aact_prod_...` e **aparece uma vez só**. O dono te passa por canal seguro (gerenciador de senhas, nunca grupo de WhatsApp).
3. No Render → *Environment*: `ASAAS_API_KEY` = a chave de produção **e** `ASAAS_ENV=production`, **juntos** na mesma edição. Se um dos dois ficar para trás, a API recusa subir (proteção contra cobrança no ambiente errado) e o log explica.

### 8.3 Webhook (avisa o sistema quando um pagamento entra)
Em **Integrações → Webhooks → Adicionar**:

| Campo | Valor |
|---|---|
| Nome | Site barbearia |
| URL | `https://api.seudominio.com.br/api/webhooks/asaas` |
| E-mail para avisos de falha | e-mail do dono ou o seu |
| Versão da API | v3 |
| Token de autenticação | **o mesmo valor** de `ASAAS_WEBHOOK_TOKEN` no Render |
| Fila de sincronização | ativada |
| Tipo de envio | sequencial |
| Eventos | **Cobranças** (todos os `PAYMENT_*`) e **Assinaturas** (todos os `SUBSCRIPTION_*`) |

Como o sistema trata os pagamentos (já implementado e testado):
- O webhook só é aceito com o token certo no cabeçalho `asaas-access-token`.
- Cada evento é gravado pelo id: o mesmo evento repetido é ignorado (idempotência).
- **O sistema nunca confia no que o webhook ou o navegador dizem**: ele consulta a cobrança na API do Asaas com a chave dele antes de marcar como pago. Voltar para a página de “sucesso” não confirma nada.
- Se o webhook falhar (ex.: API fora do ar), **nenhum pagamento se perde**: a cada minuto o sistema confere no Asaas as cobranças pendentes.

### 8.4 Teste real (com autorização do dono, valor pequeno)
1. Crie um produto de **R$ 5,00** (mínimo do Asaas) e compre pagando com Pix.
2. O pedido muda sozinho para **Pago** em segundos e aparece no *Financeiro*.
3. Estorne pelo botão **Estornar** em *Administração → Pedidos* (ou pelo painel do Asaas): o pedido muda para **Estornado**.
4. (Se for usar) faça o mesmo com uma inscrição paga de evento: estornada, a vaga volta.

### 8.5 Taxas do Asaas (descontadas de cada venda)
Tabela oficial: https://www.asaas.com/precos-e-taxas. Em outubro de 2026:
- **Pix:** R$ 1,99 por cobrança recebida (R$ 0,99 nos 3 primeiros meses).
- **Só Pix:** o site cria as cobranças e assinaturas do Asaas como Pix (`billingType: PIX`). Cartão e boleto não são oferecidos.
- **Sem página de pagamento externa:** o cliente paga pelo QR Code ou copia e cola no próprio site.
- **Estorno:** o botão *Estornar* do painel devolve o Pix pelo Asaas. O estorno sai do saldo do Asaas e a taxa não é devolvida.
- **Notificações do Asaas** (e-mail, SMS, WhatsApp, R$ 0,55 a R$ 0,99): o sistema **já desliga** ao cadastrar cada cliente. Não reative no painel, ou o dono paga duas vezes.

---

## 9. E-mail (Resend): recuperação de senha
1. Conta em https://resend.com.
2. **Domains → Add domain**: `seudominio.com.br`. O Resend mostra os registros DNS (TXT e MX para SPF e DKIM). Copie-os **exatamente** para onde está o seu DNS: registro.br (Opção A) ou painel DNS da Netlify (Opção B). Aguarde **Verified**.
3. **API Keys → Create** (*Sending access*).
4. No Render: `RESEND_API_KEY`, `EMAIL_FROM=Barbearia Lopes <nao-responda@seudominio.com.br>` e `EMAIL_PROVIDER=resend`.
5. Teste em *Entrar → Esqueci minha senha* com um e-mail seu.

Sem domínio verificado o Resend só entrega no e-mail de quem criou a conta Resend (`onboarding@resend.dev`). Preço: https://resend.com/pricing.

---

## 10. WhatsApp: avisos automáticos (pago pelo dono)

**O que o sistema envia:** ao barbeiro (novo agendamento e cancelamento); ao cliente (confirmação, lembrete antes do horário, cancelamento pela barbearia, pedido pago e pronto para retirar, inscrição em evento confirmada, situação do VIP). Cerca de 3 a 4 mensagens por agendamento. **Campanhas do CRM** (Administração → CRM): só para quem aceitou promoções no cadastro ou no Perfil, das 9h às 20h, poucas por minuto e até o limite por dia definido na própria tela (padrão 50); na API oficial usam o modelo de marketing `campanha_cliente`. Toda mensagem fica registrada, e uma falha de WhatsApp **nunca** cancela agendamento, pedido ou inscrição.

| | **Z-API** (recomendado) | **API oficial da Meta** |
|---|---|---|
| Custo | ~R$ 99/mês por número, ilimitado (https://www.z-api.io) | por mensagem (https://developers.facebook.com/docs/whatsapp/pricing) |
| Burocracia | baixa: lê um QR Code | alta: Meta Business verificado e modelos aprovados |
| Risco | não oficial: use um **chip só da barbearia** | oficial |
| No sistema | **implementado**; falta validar com o número real | **implementado** com modelos aprovados (seção 10.2); falta validar com os modelos aprovados na conta |

### 10.0 Z-API Omni (painel novo da Z-API, app.omni.z-api.io)
A Omni tem API própria, diferente da Z-API clássica. No sistema: `WHATSAPP_PROVIDER=omni`.
1. No painel Omni: **Conexões → Adicionar conexão → WhatsApp Web**. O dono do número lê o QR Code em *WhatsApp → Aparelhos conectados → Conectar aparelho*.
2. Copie o **ID do canal** (da conexão WhatsApp Web) para `OMNI_CHANNEL_ID`.
3. Em **Segurança**, gere a **Secret Key** e coloque em `OMNI_SECRET_KEY` (só no Render; nunca em print ou conversa). A Public Key não é usada.
4. O sistema envia texto livre pelo canal (`POST https://api.omni.z-api.io/v1/channels/{canal}/messages`). Canal desconectado aparece no log como `Z-API Omni respondeu 422`.

### 10.1 Configurar a Z-API
1. O dono cria a conta e assina o plano.
2. **Instâncias → Nova instância**; no celular da barbearia: *WhatsApp → Aparelhos conectados → Conectar aparelho* → lê o QR Code.
3. No Render: `ZAPI_INSTANCE_ID`, `ZAPI_TOKEN`, `ZAPI_CLIENT_TOKEN` (em *Segurança* da conta Z-API) e `WHATSAPP_PROVIDER=zapi`.
4. Teste com um agendamento usando o seu número. Falhas aparecem em *barbearia-api → Logs* (procure `[notify]`).

Não desconecte o aparelho em “Aparelhos conectados”; se acontecer, leia o QR Code de novo.

### 10.2 Configurar a API oficial da Meta

A Meta só entrega mensagem iniciada pela barbearia (confirmação, lembrete, avisos) por **modelo aprovado**. Texto livre só funciona nas 24 h seguintes a uma mensagem do cliente para o número. O sistema já envia tudo por modelo (`backend/src/services/waTemplates.js`).

**1. Criar o app** (conta do Facebook de quem administra):
1. https://developers.facebook.com → **Meus apps → Criar app** → caso de uso **WhatsApp** (conectar-se com clientes) → vincule a um **portfólio empresarial** (crie um se não houver).
2. No app: **WhatsApp → Configuração da API**. A Meta dá um **número de teste** gratuito.
3. Em **Para**, cadastre os celulares que vão receber no teste (o seu, o do barbeiro); cada um confirma com um código. **Com o número de teste, só esses números recebem** (até 5).
4. Copie o **Identificação do número de telefone** (Phone number ID): vai em `WA_CLOUD_PHONE_ID`.

**2. Token que não expira** (o token da tela de configuração vence em 24 h):
1. https://business.facebook.com → **Configurações** → **Usuários → Usuários do sistema → Adicionar** (função Administrador).
2. **Atribuir ativos**: o app (controle total) e a conta do WhatsApp (controle total).
3. **Gerar token** → escolha o app → validade **Nunca** → permissões `business_management`, `whatsapp_business_messaging` e `whatsapp_business_management`.
4. O token aparece uma vez só: vai em `WA_CLOUD_TOKEN` (no `.env`/Render; nunca em conversa ou grupo).

**3. Criar os 10 modelos** em **WhatsApp Manager → Modelos de mensagem → Criar modelo**, na mesma conta do número. Para cada um: idioma **Português (BR)**, nome e corpo **exatamente** como abaixo, e um exemplo para cada variável (a Meta exige). Categoria: `retorno_cliente`, `retorno_cliente_desconto` e `campanha_cliente` são **Marketing** (convite, desconto e campanhas do CRM); `codigo_confirmacao` (código da Recepção para confirmar o WhatsApp do cliente) é **Autenticação**; os outros seis são **Utilidade**. Depois de aprovada, a categoria não pode ser editada, e marcar marketing como utilidade de forma repetida pode gerar restrições da Meta.

| Nome | Corpo |
|---|---|
| `agendamento_confirmado` | Olá, {{1}}! Seu horário na {{2}} está confirmado: {{3}} com {{4}}. Para desmarcar, use o site ou fale com a barbearia. |
| `lembrete_agendamento` | Lembrete: hoje às {{1}} você tem {{2}} com {{3}} na {{4}}. Te esperamos! |
| `agendamento_cancelado` | Olá, {{1}}. Seu horário de {{2}} foi cancelado pela barbearia. Agende outro quando quiser pelo site. |
| `barbeiro_novo_agendamento` | Novo agendamento pelo site: {{1}} marcou {{2}}. Confira na sua agenda do painel. |
| `barbeiro_agendamento_cancelado` | Agendamento cancelado pelo cliente: {{1}} desmarcou {{2}}. O horário voltou a ficar livre na agenda. |
| `aviso_cliente` | Olá! Temos uma atualização da {{1}} para você: {{2}} Qualquer dúvida, fale com a barbearia. |
| `retorno_cliente` | Olá, {{1}}! Já faz 15 dias do seu último atendimento na {{2}}. Que tal agendar o próximo? É só acessar {{3}} e escolher o horário. |
| `retorno_cliente_desconto` | Olá, {{1}}! Já faz 15 dias do seu último atendimento na {{2}}. Agende até {{3}} e ganhe {{4}}% de desconto, aplicado na hora pelo site: {{5}}. Te esperamos! |
| `campanha_cliente` | Olá, {{1}}! {{2}} Agende pelo site: {{3}} Para não receber promoções, desligue no seu perfil do site. |
| `codigo_confirmacao` | Seu código de confirmação na {{1}} é {{2}}. Informe à recepção para validar seu cadastro. Não compartilhe com mais ninguém. |

Exemplos para as variáveis: nome `Ana`, barbearia `Barbearia Lopes`, atendimento `Corte de cabelo - sábado, 25/10 às 10:00`, barbeiro `Rafael`, hora `10:00`. No `aviso_cliente`, a variável 2 leva a frase inteira (ex.: `Seu pedido nº 12 está pronto para retirar.`): é o modelo com mais chance de pedir ajuste na revisão; se for recusado, só os avisos de loja, eventos e VIP deixam de sair.

A aprovação costuma levar de minutos a algumas horas. Mudar o texto de um modelo aqui exige mudar também em `waTemplates.js` (e vice-versa).

**4. Ligar no sistema** (`backend/.env` no PC; *Environment* no Render):
```
WHATSAPP_PROVIDER=cloud
WA_CLOUD_TOKEN=...
WA_CLOUD_PHONE_ID=...
WA_CLOUD_API_VERSION=v25.0
WA_TEMPLATE_LANG=pt_BR
```
No PC: `docker compose up -d --force-recreate api` (o `restart` não relê o `.env`).

**5. Testar sem agendar:**
```
docker compose exec api npm run whatsapp:test -- 5511999998888
docker compose exec api npm run whatsapp:test -- 5511999998888 lembrete_agendamento
```
O primeiro envia o `hello_world` (já vem aprovado; testa token e número). O segundo testa um modelo da barbearia. Se falhar, a mensagem traz o motivo dado pela Meta (ex.: código 132001 = modelo inexistente ou ainda não aprovado; 131030 = número fora da lista de teste; 190 = token inválido ou vencido).

**Depois do teste (número real da barbearia):** em *WhatsApp → Configuração da API → Adicionar número*, cadastre o número da barbearia (um número em uso no app WhatsApp precisa ser migrado; leia o aviso da Meta antes), verifique a empresa no portfólio e cadastre a forma de pagamento. Os modelos são da conta, não do número. Depois de confirmar o número no WhatsApp Manager, **registre-o pela API** (não dá para registrar pelo painel), com um PIN de 6 dígitos criado por você (ou o PIN atual, se o número já tiver verificação em duas etapas). São no máximo 10 tentativas em 72 horas:
```bash
curl "https://graph.facebook.com/v25.0/$WA_CLOUD_PHONE_ID/register" \
  -H "Authorization: Bearer $WA_CLOUD_TOKEN" -H "Content-Type: application/json" \
  -d '{"messaging_product":"whatsapp","pin":"SEU_PIN"}'
```
Troque só o `WA_CLOUD_PHONE_ID` no Render. **Limite inicial:** 250 pessoas diferentes em 24 horas, fora das conversas abertas. Verificar a empresa é um dos caminhos para subir a 2.000, se a Meta aprovar a qualidade das mensagens.


---

## 11. Imagens (disco do Render)
- As fotos enviadas pelo painel são convertidas para webp (1600 px e miniatura de 600 px), sem os metadados da câmera, e gravadas no disco persistente montado em `/app/uploads`.
- **Tem que ser o `render.production.yaml`:** sem disco, as fotos somem a cada deploy. Para conferir, envie uma foto, faça *Manual Deploy* e veja se ela continua no site.
- **Com disco, a API fica uma instância só**, e cada deploy deixa o site fora do ar por alguns segundos. Pagamentos não se perdem: o Asaas reenvia e o sistema confere a cada minuto.
- **Disco cheio:** o painel avisa ao enviar a foto. Aumente em *barbearia-api → Disks* (não precisa parar o site).
- **Trazer fotos do Cloudinary:** no *Shell* da API, `npm run media:to-disk`. Pode repetir; as imagens originais não são apagadas de lá.
- Se o log mostrar `[media] O disco de imagens ... não aceita gravação`, confira se o disco está montado em `/app/uploads`.

---

## 12. Login social e Google Agenda (opcional)
Com a API em `api.`, os endereços de retorno são:

| Provedor | URL de retorno (redirect URI) |
|---|---|
| Google (login) | `https://api.seudominio.com.br/api/auth/google/callback` |
| Google Agenda (barbeiros) | `https://api.seudominio.com.br/api/barber/google/callback` |

**Google** (https://console.cloud.google.com, conta Google da barbearia):
1. Crie um projeto e ative a **Google Calendar API**.
2. **Tela de consentimento OAuth**: externo, nome da barbearia, e-mail do dono, domínio autorizado `seudominio.com.br`, página inicial `https://seudominio.com.br`, política de privacidade `https://seudominio.com.br/privacidade`. Escopos: `openid`, `email`, `profile`, `calendar.events`.
3. **Publique o app** (*Em produção*). Em modo *Teste*, o acesso ao Google Agenda expira a cada 7 dias. Enquanto o app não for verificado, o barbeiro vê o aviso “app não verificado” ao conectar a agenda e segue em *Avançado → Continuar*. **A verificação não é automática:** precisa ser pedida em *Verification Center*, com domínio confirmado no Search Console, página inicial pública, **política de privacidade no mesmo domínio** e vídeo de demonstração; a análise pode levar até 10 dias.
4. **Credenciais → ID do cliente OAuth → Aplicativo da Web** com as duas URLs do Google. No Render: `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET`.


---

## 13. Primeiro administrador e dados reais
1. O dono cria a conta pelo site.
2. Render → *barbearia-api → Shell*:
   ```bash
   npm run admin:create -- email-do-dono@gmail.com
   ```
3. Ele sai e entra de novo: aparece **Administração**. Outros admins: *Administração → Permissões*.
4. Pelo painel: serviços e preços reais; barbeiros de exemplo renomeados/desativados e os reais com WhatsApp e conta ligada (*Equipe*); horários e feriados; cardápio, loja, eventos, galeria, VIP; regra de comissão.

**Nunca rode `npm run demo:data` em produção.** Ele já se recusa com `ASAAS_ENV=production`, mas também não deve ser rodado em sandbox no servidor oficial (encheria o site de exemplos). Banco de produção começa limpo: **não copie o banco de testes** (os clientes de lá têm cadastro no Asaas sandbox).

---

## 14. Testes de funcionamento (antes de divulgar)
Ainda com **Asaas em sandbox**:
- [ ] `https://seudominio.com.br` e `http://...` levam a `https://www.seudominio.com.br` com cadeado.
- [ ] `https://api.seudominio.com.br/health` → `{"ok":true}`; `/health/ip` mostra o seu IP.
- [ ] Criar conta, entrar, sair; *Esqueci minha senha* (depois do Resend).
- [ ] Agendar com vários serviços; o horário some para outra pessoa; cancelar libera.
- [ ] Loja: carrinho → checkout → QR Code Pix aparece → pague no sandbox (painel do Asaas sandbox → cobrança → *Confirmar pagamento*) → o pedido vira **Pago** sozinho em até 1 minuto.
- [ ] Inscrição em evento: gratuita (confirma na hora) e paga (mesmo fluxo do Pix).
- [ ] Foto de perfil: enviar, fazer um novo deploy no Render, a foto continua lá.
- [ ] Admin: painel completo abre; usuário comum **não** acessa `/admin` (redireciona) nem a API de admin (403).
- [ ] Celular: navegar pelo site inteiro sem rolagem lateral.

Depois, o teste real do Asaas (seção 8.4).

---

## 15. Backups e recuperação

### 15.1 O que o Render já faz (Postgres pago)
- **Recuperação para um momento (PITR):** qualquer instante dos **últimos 3 dias** (workspace Hobby; 7 dias no Pro).
- **Exportação lógica manual:** *barbearia-db → Recovery → Create export*; fica disponível para download por **7 dias** (arquivo `.dir.tar.gz`).

Fonte: https://render.com/docs/postgresql-backups

### 15.2 O que você faz (cópia fora do Render)
Toda **semana** (e antes de qualquer atualização grande): *Recovery → Create export* → baixe o arquivo → guarde no Google Drive do dono, numa pasta “Backups barbearia”, mantendo pelo menos as últimas 8 semanas. Se o Render tiver um problema sério ou a conta for perdida, essa cópia é o que salva os dados.

### 15.3 Restaurar
**Erro recente (até 3 dias), ex.: algo apagado por engano:**
1. *barbearia-db → Recovery → Point-in-time recovery* → escolha o horário **antes** do erro. O Render cria um **banco novo** com o estado daquele momento (o original não é tocado).
2. Confira o banco novo (*Shell* da API apontando para ele, ou com a URL externa e um IP liberado).
3. Se estiver certo: em *barbearia-api → Environment*, troque o `DATABASE_URL` pela **Internal Database URL** do banco novo e salve. Depois de conferir o site, apague o banco antigo para não pagar dois.

**A partir de uma exportação baixada (desastre ou mais de 3 dias):**
1. Crie um Postgres novo no Render (mesmo plano, região Virginia, versão 16).
2. Em *Access Control* do banco novo, libere **temporariamente** o seu IP.
3. No seu computador (com Docker):
   ```bash
   tar -xzf export.dir.tar.gz            # gera uma pasta
   docker run --rm -v "$PWD":/backup postgres:16 \
     pg_restore --no-owner --no-acl -d "URL_EXTERNA_DO_BANCO_NOVO" /backup/NOME_DA_PASTA
   ```
   (A URL externa fica em *barbearia-db novo → Connect → External*. Não salve essa URL em arquivo.)
4. Remova o seu IP do *Access Control* e aponte o `DATABASE_URL` da API para o banco novo (Internal URL).

**Treine a restauração uma vez** (num banco de teste) antes de precisar dela.

### 15.4 Outros dados
- **Imagens:** ficam no disco do Render, que faz uma cópia automática a cada 24 horas e guarda por 7 dias. A restauração volta o disco inteiro para aquele momento (*barbearia-api → Disks*). Essas cópias ficam no próprio Render.
- **Variáveis de ambiente:** guarde uma cópia no gerenciador de senhas do dono, principalmente `ENCRYPTION_KEY`, `JWT_SECRET` e `ASAAS_WEBHOOK_TOKEN`.

---

## 16. Monitoramento
- **Saúde da API:** o Render chama `/health` sozinho; se falhar, reinicia a API e mostra o evento em *Events*.
- **Logs:** *barbearia-api → Logs* (erros de pagamento aparecem com `[orders]`, `[webhook]`, `[inscricao]`, `[vip]`; WhatsApp com `[notify]`).
- **Avisos por e-mail:** no Render, nas configurações do workspace, em *Notifications* (falha de deploy ou serviço caído). Na Netlify, em *Project configuration* (ou *Site configuration*) → *Notifications* → aviso de deploy com falha.
- **Asaas:** *Integrações → Webhooks → Logs* mostra se as entregas estão falhando; o e-mail cadastrado no webhook recebe avisos.
- **No próprio sistema:** a *Visão geral* do admin lista “Precisa de atenção” (pedidos em revisão, inscrições em revisão, despesas vencidas, VIP em atraso, estoque).
- **Créditos da Netlify:** *Billing* mostra o consumo do mês.
- (Opcional) Um monitor externo gratuito (ex.: UptimeRobot) chamando `https://api.seudominio.com.br/health` a cada 5 minutos avisa por e-mail se o site cair.

---

## 17. Atualizar o sistema depois
1. Faça uma exportação do banco (seção 15.2) antes de mudanças grandes.
2. `git push` na branch principal: o Render e a Netlify publicam sozinhos (`autoDeployTrigger: commit`).
3. As migrations rodam ao iniciar a API. O Render só troca para a versão nova depois que `/health` responder; se a nova versão falhar, a antiga continua no ar.
4. Confira os logs do Render e abra o site.

---

## 18. Checklist final antes de divulgar
- [ ] Cadeado em `www.`, na raiz (redireciona) e em `api.`; `http://` redireciona para `https://`.
- [ ] `FRONTEND_URL`, `API_PUBLIC_URL` e `VITE_API_URL` com o domínio definitivo; `TRUST_PROXY` conferido.
- [ ] Dono é administrador; barbeiros e serviços de exemplo ajustados; horários conferidos.
- [ ] Nenhum dado de exemplo (selo “Exemplo”) no site.
- [ ] Cada barbeiro com conta ligada e WhatsApp em *Equipe*.
- [ ] Agendamento de teste: cliente e barbeiro receberam o WhatsApp.
- [ ] *Esqueci minha senha* chegou por e-mail do domínio.
- [ ] Asaas em produção: `ASAAS_ENV=production` + chave `$aact_prod_`, webhook com a URL `api.` e o token certo; compra de R$ 5 confirmada sozinha e estornada.
- [ ] Inscrição paga de teste confirmada e estornada (se usar eventos pagos).
- [ ] Assinatura VIP de teste criada e cancelada (se oferecer VIP).
- [ ] Regra de comissão cadastrada.
- [ ] Primeira exportação do banco baixada e guardada fora do Render.
- [ ] Cópia das variáveis de ambiente (principalmente `ENCRYPTION_KEY`) com o dono.
- [ ] Repositório do GitHub **privado**.
- [ ] (Recomendado) Página de política de privacidade (LGPD): o site guarda nome, e-mail e celular.

---

## 19. Problemas comuns

| Sintoma | Causa provável |
|---|---|
| Build da Netlify falha com “Defina VITE_API_URL” | variável ausente ou sem `https://` na Netlify |
| Site abre mas nada carrega; console (F12) mostra **CORS** | `FRONTEND_URL` no Render diferente do endereço da barra (www, https, barra no fim) |
| Site carrega, mas a API dá **erro de rede** | `VITE_API_URL` errado, ou faltou *Trigger deploy* depois de mudar |
| Rota como `/loja` dá **404** ao recarregar | `netlify.toml` não está na raiz do repositório |
| Sem cadeado / “Pending DNS verification” | DNS ainda propagando, registro errado, `AAAA` antigo ou `CAA` sem `letsencrypt.org`/`pki.goog` |
| Erro 502 logo depois de verificar o domínio no Render | normal por alguns minutos (roteamento atualizando) |
| API não sobe (Render mostra *Deploy failed*) | variável inválida: o log diz qual (ex.: chave do Asaas de outro ambiente) |
| “Muitas tentativas” para todo mundo ao mesmo tempo | `TRUST_PROXY` errado (seção 5.4) |
| Pix sem QR Code | conta Asaas sem chave Pix ativa ou ainda não aprovada |
| Pagamento não confirma na hora | webhook com URL ou token errado (*Webhooks → Logs*); a rotina confirma em até 1 minuto de qualquer jeito |
| Ninguém recebe WhatsApp | instância Z-API desconectada ou mensalidade vencida; `WHATSAPP_PROVIDER` ainda `console` |
| Ninguém recebe WhatsApp (API oficial) | modelo não aprovado, número fora da lista de teste ou token vencido: rode `npm run whatsapp:test` (seção 10.2) e veja o motivo em *Logs* (`[notify]`) |
| E-mail não chega | domínio não verificado no Resend ou `EMAIL_FROM` de outro domínio |
| Barbeiro perdeu o Google Agenda | app do Google em modo *Teste* ou `ENCRYPTION_KEY` trocado |
| Site fora do ar no fim do mês | créditos da Netlify acabaram: ligue a recarga automática |

---

## Apêndice: alternativa com servidor próprio (VPS)
O projeto ainda tem `docker-compose.prod.yml`, `deploy/Caddyfile` e `frontend/Dockerfile` para rodar tudo num servidor Linux próprio (site e API no mesmo domínio, HTTPS pelo Caddy). **Não são usados** na arquitetura Netlify + Render. Se um dia quiser esse caminho: VPS Ubuntu com Docker, `node setup.mjs`, `DOMAIN` e `ACME_EMAIL` no `.env` da raiz, DNS `A` da raiz e do `www` para o IP do servidor, e `docker compose -f docker-compose.prod.yml up -d --build`. Nesse modelo `FRONTEND_URL` e `API_PUBLIC_URL` são o mesmo domínio, e os backups ficam por sua conta (`pg_dump` agendado).
