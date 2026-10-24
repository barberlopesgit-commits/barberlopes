# Barbearia - Fullstack (React + Node + Prisma + PostgreSQL + Docker)

> Este README cobre o ambiente de desenvolvimento. Para publicar na internet, siga o **[PRODUCAO.md](PRODUCAO.md)**.

## 1. Subir o backend
Pré-requisitos: Docker Desktop e Node.js 20+.

```
node setup.mjs          # gera backend/.env e .env com segredos aleatórios (uma vez)
docker compose up -d --build
docker compose logs -f api
```
A API sobe em http://localhost:3333 (teste: http://localhost:3333/health). As tabelas e os serviços/barbeiros iniciais são criados sozinhos.

## 2. Subir o front
```
cd frontend
npm install
npm run dev
```
Abra http://localhost:5173. O front já está com `VITE_USE_MOCK=false` (usa o backend real). Para voltar ao modo simulado, troque para `true` em `frontend/.env`.

## 3. Virar barbeiro (você ou seu amigo)
1. Crie a conta pelo site (e-mail e senha, ou login social).
2. Em *Administração > Equipe*, cadastre o barbeiro (nome, especialidade, WhatsApp que recebe os avisos) e use **Ligar conta** com o e-mail da conta. Pelo terminal também funciona:
```
docker compose exec api npm run barber:link -- amigo@gmail.com rafael 11999998888
```
3. Saia e entre de novo: o menu mostra "Painel". **Desligar conta** tira o acesso na hora (a sessão aberta é encerrada); o cadastro e o histórico do barbeiro continuam. Barbeiro com agendamentos futuros não pode ser desativado antes de cancelar ou remarcar.

## 3.1 Administrador
O administrador é um perfil separado (não pode ser também barbeiro). Crie a conta pelo site e promova:
```
docker compose exec api npm run admin:create -- dono@gmail.com
```
Saia e entre de novo: o menu mostra "Administração" (`/admin`). Para tirar o acesso: `... admin:create -- dono@gmail.com --remove`. Depois do primeiro, outros administradores são adicionados e removidos em *Administração > Permissões* (ninguém tira o próprio acesso).
As rotas `/api/admin/*` são bloqueadas no servidor para quem não é admin, independentemente do que o front mostra.

## 3.2 Dados da barbearia
Nome, endereço, horário e WhatsApp do site vêm do `backend/.env` (`SHOP_NAME`, `SHOP_ADDRESS`, `OPEN_HOUR`, `CLOSE_HOUR`, `BOOKING_WINDOW_DAYS`, `SHOP_WHATSAPP`) pela rota pública `GET /api/shop`. Serviços e barbeiros vêm do banco e são editados no painel (*Serviços*: preço, duração em múltiplos de 5 min, ordem, disponível ou não; *Equipe*). Serviços não são excluídos, só desativados, porque fazem parte do histórico. Mudar preço ou duração vale para os próximos agendamentos.

O painel é dividido em **Operação** (visão geral com a lista "Precisa de atenção", agenda geral de todos os barbeiros com cancelamento, clientes com histórico), **Vendas** (pedidos, loja, VIP), **Conteúdo** (cardápio, eventos, galeria) e **Gestão** (financeiro, equipe, serviços, horários, permissões). Sem `SHOP_WHATSAPP` o botão flutuante do WhatsApp não aparece.

## 4. Google Agenda do barbeiro
No Google Cloud Console (https://console.cloud.google.com):
1. Crie um projeto e ative a **Google Calendar API**.
2. Tela de consentimento OAuth: tipo **Externo**, modo teste, e adicione como **usuários de teste** os e-mails que vão conectar (o seu e o do seu amigo).
3. Credenciais > ID do cliente OAuth > **Aplicativo da Web**. Em "URIs de redirecionamento" cadastre os dois:
   - `http://localhost:3333/api/barber/google/callback` (Google Agenda)
   - `http://localhost:3333/api/auth/google/callback` (login com Google)
4. Copie o ID e a chave para `backend/.env` (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`) e rode `docker compose up -d` de novo.
5. No painel do barbeiro, aba **Google Agenda** > Conectar.

## 5. Login social (opcional)
- **GitHub:** Settings > Developer settings > OAuth Apps. Callback: `http://localhost:3333/api/auth/github/callback`.
- **Facebook:** developers.facebook.com > criar app > Login do Facebook. Callback: `http://localhost:3333/api/auth/facebook/callback`.
Preencha as chaves em `backend/.env`. Provedor sem chave mostra um aviso na tela de login.

## 5.1 Recuperação de senha por e-mail (Resend)
Fluxo: "Esqueci minha senha" no login → e-mail → código de 6 números (vale 15 min, 5 tentativas) → nova senha. Ao trocar, todas as sessões abertas são encerradas e a pessoa já entra com a sessão nova.

`EMAIL_PROVIDER` em `backend/.env`:
- `console` (padrão): **não envia**; só registra no log que haveria um e-mail (destinatário mascarado, sem o código). Com ele o fluxo não termina, porque o código só existe no e-mail.
- `resend`: crie a conta em https://resend.com, gere a chave em *API Keys* e preencha `RESEND_API_KEY`. Em *Domains*, verifique o domínio da barbearia (registros DNS) e use um remetente dele em `EMAIL_FROM`, por exemplo `Barbearia Lopes <nao-responda@seudominio.com.br>`. Confira no painel do Resend as regras de envio antes de verificar um domínio. Depois: `docker compose up -d`.

Segurança: o código é gerado com `crypto.randomInt`, guardado só como HMAC (chave do servidor, amarrado à conta), nunca aparece em log/resposta; resposta igual exista ou não o e-mail; 1 código por minuto e 5 por hora por conta, além de limite por IP; o código vira um token de 10 min que só troca a senha daquele pedido.

## 5.2 Imagens na nuvem (Cloudinary)
Usado na galeria "Trabalhos recentes" (*Administração > Galeria*) e, depois, em cardápio, loja e eventos.
1. Crie a conta gratuita em https://cloudinary.com.
2. No painel, abra **API Keys** e copie *Cloud name*, *API Key* e *API Secret* para `backend/.env` (`CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`). O secret fica só no backend.
3. `docker compose up -d --force-recreate api`.

Como funciona: o admin envia a imagem para a API (JPG/PNG/WEBP até 5 MB, conteúdo real conferido), que repassa ao Cloudinary com upload assinado. O banco guarda só os metadados (`MediaAsset`: URL, public_id, dimensões). Cada upload tem um public_id novo, então trocar uma foto muda a URL e o site nunca mostra a imagem antiga em cache; a antiga é apagada do Cloudinary (com invalidação da CDN) quando nenhum item a usa mais. Imagem enviada e não usada (formulário abandonado ou erro ao salvar) é removida por uma rotina a cada hora, depois de 1h. Sem as variáveis, o envio responde "armazenamento não configurado" e o resto do sistema funciona normalmente.

## 5.3 Cardápio e eventos
Em *Administração > Cardápio*: categorias (ex.: Espetinhos, Bebidas) e itens com foto, preço, "disponível" (indisponível aparece marcado no site) e "mostrar no site"; ordem por setas. Categoria com itens não pode ser apagada.
Em *Administração > Eventos*: título, data/horário, local, atrações, entrada, descrição e cartaz. Situações: **rascunho** (só o admin vê), **publicado** (no site: próximos e "eventos anteriores") e **arquivado** (fora do site, fica no histórico). Só rascunhos podem ser excluídos.
**Inscrições em eventos:** no cadastro do evento, marque *Aceitar inscrições* e defina o valor (vazio = gratuita; pago a partir de R$ 5,00, mínimo do Asaas) e as vagas (vazio = sem limite). No site, o card mostra valor e vagas e o botão *Ver detalhes e inscrever-se* abre um modal: dados (nome, nome artístico, celular, observações), resumo com o valor e, se for paga, a página de pagamento com Pix (QR Code e copia e cola) ou cartão e outras formas na página do Asaas. É preciso estar logado (o CPF é pedido uma vez, como na loja). A vaga fica segurada por `STORE_RESERVATION_MINUTES`; sem pagamento, a cobrança é cancelada e a vaga volta. A confirmação vem só do Asaas (webhook, "já paguei" ou a rotina de 1 em 1 minuto). Uma inscrição ativa por pessoa em cada evento (garantido no banco). O admin vê os inscritos em *Eventos > Inscritos* (totais, situação, pagamento, conferir no Asaas, cancelar pendentes); inscrição paga é cancelada com o botão *Estornar*. A receita entra no financeiro como *Eventos*.

**Estorno pelo painel:** em *Pedidos* e em *Eventos > Inscritos*, o botão **Estornar** pede ao Asaas o estorno integral; a situação só muda para *Estornado* quando o Asaas confirma (o sistema lê a cobrança de volta). No pedido dá para marcar *devolver as peças ao estoque*; na inscrição a vaga volta sozinha. O cliente é avisado pelo WhatsApp e o lançamento sai do financeiro. **O Asaas só estorna pela API pagamentos com Pix ou cartão de crédito** (testado no sandbox): para boleto ou cartão de débito o botão não aparece e a devolução é feita pelo painel do Asaas (o sistema atualiza sozinho quando ele registra o estorno). Se faltar saldo na conta Asaas, o estorno é recusado e a mensagem do Asaas aparece no painel. O estorno sai do saldo do Asaas e as taxas não são devolvidas.

**Cancelamento de agendamento pelo cliente:** pelo site, até `CLIENT_CANCEL_MIN_MINUTES` antes do horário (padrão 120 = 2 horas), regra conferida no servidor. Depois disso o botão some e aparece "fale com a barbearia" (link do WhatsApp quando `SHOP_WHATSAPP` está preenchido). A barbearia (admin e barbeiro) pode cancelar a qualquer momento. O agendamento é pago na barbearia, depois do atendimento: não há valor a estornar.

A página inicial é só da barbearia: Galeria (se houver fotos), Serviços e preços e Localização (mapa) logo acima do rodapé. **Cardápio** (`/cardapio`, só informativo, sem compra), **Loja** (`/loja`) e **Eventos** (`/eventos`) têm páginas próprias, com links no cabeçalho (o link só aparece quando há conteúdo). Links antigos como `/#eventos` levam à página nova.

### Dados de exemplo
Para ver o site preenchido antes de cadastrar os itens reais: `docker compose exec api npm run demo:data` cria cardápio, produtos e dois eventos de exemplo (com fotos ilustrativas do Unsplash enviadas ao Cloudinary). Tudo aparece com o selo **Exemplo**, e os eventos dizem que não são datas confirmadas. Para apagar: `docker compose exec api npm run demo:data -- --remove` (o que já tiver pedido ou inscrição é arquivado em vez de apagado). O script se recusa a criar exemplos com `ASAAS_ENV=production`.

## 5.4 Loja e pagamentos (Asaas)
*Administração > Loja*: produtos com fotos, preço/promoção, variações (tamanho e cor) e estoque. *Administração > Pedidos*: acompanhamento (pago, pronto para retirar, entregue).
No site: /loja, carrinho, /checkout, /pedidos. Retirada na barbearia (sem frete).

**Como o pagamento funciona**
- Valor mínimo de **R$ 5,00** por compra online (regra do Asaas, conferida no sandbox); abaixo disso o checkout avisa antes de reservar o estoque.
- Ao finalizar, o estoque é reservado e é criada uma cobrança no Asaas (`billingType: UNDEFINED`): o cliente escolhe Pix ou cartão na página segura do Asaas. Dados de cartão nunca passam pelo nosso servidor. O CPF (exigido pelo Asaas) vai só para o Asaas.
- O pedido só vira **pago** quando o nosso servidor lê a cobrança na API do Asaas e ela está `CONFIRMED`/`RECEIVED` com o valor e a referência certos. Isso acontece por 3 caminhos: webhook, botão "Já paguei, verificar" e uma rotina a cada minuto (que cobre webhook perdido).
- Sem pagamento em `STORE_RESERVATION_MINUTES` (padrão 30): a cobrança é cancelada no Asaas e o estoque volta. Pago depois disso: reserva de novo se houver estoque; senão, o pedido fica **Em revisão** para estorno no painel do Asaas.
- Estorno feito no Asaas marca o pedido como estornado (o estoque não volta sozinho: a peça pode estar com o cliente).

**Configurar (sandbox ou conta real)**
1. `backend/.env`: `ASAAS_ENV`, `ASAAS_API_KEY` (sem aspas) e `ASAAS_WEBHOOK_TOKEN` (texto aleatório longo). `docker compose up -d --force-recreate api`.
2. No painel do Asaas, cadastre uma **chave Pix** (pode ser aleatória). Ela fica só no Asaas, **não vai no .env**. Sem chave ativa o Asaas recusa o QR Code ("Você não possui uma chave Pix cadastrada"); com ela, a página do pedido mostra o QR Code e o Pix copia e cola automaticamente. O aviso "Dispositivo Pix não cadastrado" do painel limita transferências e gestão de chaves, não o recebimento de cobranças.
3. Webhook (Integrações > Webhooks): URL `https://SEU-DOMINIO/api/webhooks/asaas`, token = `ASAAS_WEBHOOK_TOKEN`, eventos de cobrança (`PAYMENT_*`). Precisa de endereço público com HTTPS: em `localhost` o Asaas não alcança, e a confirmação acontece pelo botão/rotina.
4. Para passar da conta de testes para a do dono: trocar `ASAAS_ENV=production`, a chave e o token, e cadastrar o webhook na conta dele. O código não muda.

Testar no sandbox: depois de criar um pedido, simule o pagamento no painel do sandbox (botão "Confirmar pagamento" na cobrança) ou pela rota `POST /v3/sandbox/payment/{id}/confirm` da API do sandbox.

## 5.5 Plano VIP (assinatura mensal no Asaas)
*Administração > VIP*: planos (mensalidade, serviços incluídos com quantidade por mês ou ilimitado, benefícios, regras, situação) e assinantes (em dia, aguardando, em atraso, cancelados), com mensalidades e serviços usados.
No site: `/vip` (planos e adesão) e `/minha-assinatura` (também na aba "Plano VIP" de Minha conta).

**Como funciona (confirmado no sandbox)**
- A adesão cria uma assinatura **mensal** no Asaas (`billingType: UNDEFINED`). A 1ª mensalidade vence no dia; o Asaas gera sozinho a cobrança de cada mês seguinte.
- **Renovação: o Asaas gera a cobrança, o cliente paga** (Pix pelo QR Code no site ou cartão na página do Asaas). **Não há débito automático** neste fluxo, e o site diz isso ao cliente.
- Cada mensalidade paga cobre um mês a partir do vencimento (ex.: 21/10 a 20/11). Situação: **ativa** (mês pago), **aguardando** (mensalidade em aberto), **em atraso** (vencida sem pagamento: benefícios suspensos), **cancelada** (benefícios até o fim do período pago).
- Confirmação igual à da loja: só com dados lidos da API do Asaas (webhook, "já paguei" e rotina a cada 10 min, que também descobre as mensalidades novas).
- Ao concluir um atendimento, os serviços incluídos no plano são registrados como uso (até a quantidade do mês); o barbeiro vê quanto o plano cobriu e quanto cobrar.
- Mudar o preço do plano vale para novas adesões; quem já assina mantém o valor. Plano com assinantes é arquivado, não excluído. Uma assinatura em aberto por cliente (trava no banco).

**Débito automático no cartão (não implementado):** exige o Checkout recorrente do Asaas (cartão digitado na página dele) e o endereço completo do cliente. Enviar o cartão pela nossa API está fora de questão (dados de cartão não passam pelo servidor).

## 5.6 Financeiro e comissões
*Administração > Financeiro*: **Resumo** (período, atividade, barbeiro), **Lançamentos** (receitas e despesas) e **Comissões** (regras, pagamentos aos barbeiros). O barbeiro vê as próprias comissões em *Painel > Minhas comissões*.

**De onde vêm os números (cada valor entra uma vez)**
- Barbearia: atendimento concluído vira "a receber" no valor dos serviços **menos o que o VIP cobriu**; o admin confirma o recebimento (dinheiro, Pix, maquininha).
- VIP: mensalidade aprovada pelo Asaas (competência = vencimento), com a taxa separada.
- Loja: pedido pago (competência = data do pagamento), com a taxa separada; estorno cancela o lançamento.
- Eventos, outras receitas e despesas: lançamentos manuais (a pagar/pago, vencimento, forma).
- Lançamentos automáticos são únicos por origem; uma rotina (a cada 10 min e ao subir) e o botão "Sincronizar" garantem que nada fica de fora, sem duplicar.

**Indicadores:** faturamento bruto (competência), recebido (caixa no período), a receber, previsto (agendamentos confirmados), taxas, despesas (pagas/a pagar), comissões (pagas/pendentes) e **lucro estimado = faturamento − taxas − despesas − comissões**.

**Comissões:** regra percentual ou valor fixo; vale a mais específica (barbeiro+serviço › barbeiro › serviço › geral). Geradas na conclusão do atendimento, sobre o valor bruto de cada serviço (inclusive coberto pelo VIP), uma por atendimento e serviço. Enquanto não houver nenhuma regra, ficam aguardando (são geradas quando a primeira regra for criada). Regra nova não altera comissão já gerada. Pagamento ao barbeiro: o admin seleciona as pendentes e registra (data, forma); a mesma comissão não pode ser paga duas vezes. Ajuste: cancelar comissão pendente com motivo.

## 6. WhatsApp (avisos simples)
`WHATSAPP_PROVIDER` em `backend/.env`:
- `console` (padrão): só escreve a mensagem no log (`docker compose logs -f api`). Ótimo para testar.
- `zapi`: Z-API (https://z-api.io). Conecte o seu WhatsApp por QR Code e preencha `ZAPI_INSTANCE_ID`, `ZAPI_TOKEN`, `ZAPI_CLIENT_TOKEN`. O número é o seu, como combinamos. Serviço pago após o teste e não oficial.
- `cloud`: API oficial da Meta. Preencha `WA_CLOUD_TOKEN` (token permanente de usuário do sistema) e `WA_CLOUD_PHONE_ID`. Os avisos saem pelos modelos aprovados de `src/services/waTemplates.js` (a Meta só entrega mensagem iniciada pela empresa por modelo). Passo a passo e textos dos modelos: [PRODUCAO.md, seção 10.2](PRODUCAO.md). Teste: `npm run whatsapp:test -- 5511999998888`.

Mensagens enviadas: aviso ao barbeiro (novo agendamento e cancelamento), confirmação e cancelamento ao cliente, lembrete até 2h antes do horário, pedido da loja pago e pronto para retirar, e situação da assinatura VIP. Custos e qual provedor escolher: [PRODUCAO.md, seção 6](PRODUCAO.md#6-whatsapp-avisos-automáticos-pago-pelo-dono).

## Regras de agendamento
- **Horário de funcionamento** por dia da semana, com intervalo (almoço) opcional, e **exceções** por data (feriado fechado ou horário especial). O admin edita em *Administração > Horários*. `OPEN_HOUR`/`CLOSE_HOUR` só preenchem o horário inicial (seg a sáb) no primeiro start.
- **Agenda inteligente**: para cada barbeiro, o servidor monta as **janelas livres** do dia (expediente menos almoço, bloqueios, atendimentos não cancelados e o que já passou) e oferece só os inícios em que o atendimento inteiro cabe numa janela. Em cada janela entram: o início exato (o minuto em que o compromisso anterior termina, ex.: 11:10), os minutos múltiplos de `SLOT_STEP_MINUTES` no relógio (padrão 10: 11:20, 11:30...) e o último encaixe, que termina exatamente quando começa o próximo compromisso. A grade só dá a precisão; não decide se há vaga. Cada horário vem com o término previsto. Até `BOOKING_WINDOW_DAYS` dias à frente.
- Na reserva, o servidor recalcula a agenda dentro da transação e só aceita um início que ela ofereça naquele momento. Fora do expediente ou invadindo o almoço: 400. Ocupado por outro cliente: 409.
- `BOOKING_BUFFER_MINUTES` (padrão 0): margem de preparação entre dois atendimentos do mesmo barbeiro. Com 0, um atendimento pode começar no minuto em que o outro termina (intervalos `[início, fim)`).
- Expediente e almoço aceitam múltiplos de 5 minutos, a mesma unidade da duração dos serviços. No painel do barbeiro, o bloqueio também é escolhido de 5 em 5 minutos.
- **Vários serviços** por agendamento (até 5), feitos em sequência pelo mesmo barbeiro. Preço e duração são a soma, calculada no servidor a partir do banco. Cada serviço fica registrado com nome/preço/duração do momento da reserva (`AppointmentService`).
- A disponibilidade considera a **duração total**: o período inteiro precisa estar livre de outros atendimentos, bloqueios e do intervalo.
- Anti-sobreposição em duas camadas: transação serializável (com novas tentativas) + constraint `EXCLUDE` no Postgres (`Appointment_no_overlap`, extensão `btree_gist`): o mesmo barbeiro nunca tem dois atendimentos não cancelados que se cruzam.
- Mudar o horário ou criar exceção **não cancela** agendamentos: a resposta lista os que ficaram fora do novo horário para o admin decidir.
- "Sem preferência": escolhe, entre os barbeiros livres no período, o menos agendado no dia (empate: o menos agendado na semana).
- Bloqueios do barbeiro são intervalos (ex.: 14:00 às 15:30), dentro do expediente e sem cruzar agendamentos.
- `GET /api/appointments/next-available?serviceIds=...` devolve o próximo horário livre (ainda não usado pelo front).
- Cada reserva é atendida por um único barbeiro. Atender serviços da mesma reserva com barbeiros diferentes exigiria mudança de estrutura (um barbeiro por item).

## Segurança já incluída
Senhas com scrypt; JWT (HS256, expira em 12h) com revogação por `tokenVersion`; validação de todas as entradas com zod; helmet; CORS só para o seu front; limite de requisições (geral, login, cadastro, agendamento, upload); proteção contra IDOR (cada rota filtra pelo dono); upload com verificação do conteúdo real da imagem; tokens do Google criptografados (AES-256-GCM); `state` assinado nos fluxos OAuth; token do login social entregue no fragmento da URL; erros internos nunca vazam detalhes; container roda sem root e o Postgres só aceita conexões da sua máquina.

## Testes e lint
```
cd backend && npm test      # Vitest + Supertest contra o banco barbearia_test (criado/zerado sozinho)
cd backend && npm run lint
cd frontend && npm run lint && npm run build
```
Os testes precisam do Postgres do Docker rodando. Eles usam um banco separado (`barbearia_test`) e se recusam a rodar em banco cujo nome não termine em `_test`. Para outro servidor, defina `TEST_DATABASE_URL`.

## Banco de dados e migrações
O schema é versionado em `backend/prisma/migrations` (a `0_init` é a base, idêntica ao banco que existia antes). Ao subir, a API aplica sozinha as migrações pendentes (`prisma migrate deploy`).

Para criar uma migração nova depois de editar `schema.prisma` (fora do Docker, com o banco rodando):
```
cd backend
# DATABASE_URL=postgresql://barbearia:<DB_PASSWORD do .env da raiz>@localhost:5432/barbearia
npm run db:migrate -- --name descricao_da_mudanca
```
A migration `20261021010000_flexible_schedule_multi_services` (horários com minutos e vários serviços) tem um `down.sql` na pasta para reverter manualmente, se necessário. Ela usa a extensão `btree_gist`: em Postgres gerenciado (produção), confirme que a extensão é permitida.

Backup antes de mudanças grandes: `docker compose exec -T db pg_dump -U barbearia -d barbearia --no-owner > backups/arquivo.sql` (a pasta `backups/` não vai para o git).

## Limitações do MVP (próximos passos)
- Sem verificação de e-mail no cadastro (o e-mail é marcado como verificado quando a pessoa recupera a senha ou entra com Google/GitHub).
- Loja: só retirada na barbearia (sem cálculo de frete/entrega).
- Token fica no localStorage do front (em produção, o ideal é cookie httpOnly + HTTPS).
- WhatsApp pela API oficial da Meta (`cloud`) ainda sem modelos de mensagem aprovados: use Z-API (ver PRODUCAO.md).
- Débito automático no cartão para o VIP não foi ativado (o cliente paga cada mensalidade por Pix ou cartão na fatura do Asaas).

## Colocar no ar
Passo a passo completo, com custos, DNS, HTTPS e o que pedir ao dono em cada serviço: **[PRODUCAO.md](PRODUCAO.md)**. Arquitetura: site na **Netlify** (`netlify.toml`) em `www.seudominio.com.br` e API + PostgreSQL no **Render** (`render.yaml`) em `api.seudominio.com.br`, com HTTPS automático nas duas. `docker-compose.prod.yml` fica como alternativa para servidor próprio.

## Critérios de aceitação (conferência final, 21/10/2026)
| # | Critério | Situação |
|---|---|---|
| 1 | Admin gerencia produtos, preços, imagens e eventos | Feito. Imagens validadas no Cloudinary real (envio, troca, exclusão). |
| 2 | Alterações persistem e aparecem no site sem novo deploy | Feito (conteúdo vem da API; o painel recarrega o site na hora). |
| 3 | Horários com minutos e vários serviços, respeitando a disponibilidade | Feito. Garantido também no banco (`EXCLUDE`), com testes de concorrência. |
| 4 | Recuperação de senha por código de e-mail, ponta a ponta | Fluxo completo feito e coberto por testes automatizados. A chave do Resend é válida e o sistema chega até ele, mas **a entrega real ainda não foi confirmada**: sem domínio verificado, o Resend só entrega no e-mail de quem criou a conta Resend (recusou um endereço de teste com 403, como esperado). Falta verificar o domínio (PRODUCAO.md, seção 5). |
| 5 | Financeiro com cálculos consistentes sobre os registros reais | Feito. Testes + conferência com os dados de teste. |
| 6 | VIP e loja respeitam pagamento, segurança e persistência | Feito e validado no **Asaas sandbox** (Pix com QR/copia e cola, webhook, expiração, assinatura). Na conta de produção do dono ainda não foi testado (PRODUCAO.md, seção 4.5). |
| 7 | Painel com os módulos integrados e permissões | Feito. Permissões checadas no servidor e cobertas por testes. |
| 8 | Fluxos existentes continuam funcionando | Suíte completa passando + testes no navegador a cada etapa. |
| 9 | Testes e verificações executados e documentados | `npm test` (back-end), lint (back e front), build do front, auditoria de acessibilidade/celular em 48 telas, teste com a API fora do ar e teste local do `docker-compose.prod.yml`. |

Ainda **não validado** (depende de contas e dados do dono): Asaas em produção, WhatsApp real (Z-API), e-mail com domínio próprio, login social e Google Agenda com o domínio definitivo.
