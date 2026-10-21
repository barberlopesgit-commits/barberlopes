# Barbearia - Fullstack (React + Node + Prisma + PostgreSQL + Docker)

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
2. Vincule a conta a um barbeiro e informe o WhatsApp que recebe os avisos:
```
docker compose exec api npm run barber:link -- amigo@gmail.com rafael 11999998888
```
Barbeiros disponíveis: `rafael`, `bruno`, `diego` (edite em `backend/prisma/seed.js`).
3. Saia e entre de novo: o menu mostra "Painel".

## 3.1 Administrador
O administrador é um perfil separado (não pode ser também barbeiro). Crie a conta pelo site e promova:
```
docker compose exec api npm run admin:create -- dono@gmail.com
```
Saia e entre de novo: o menu mostra "Administração" (`/admin`). Para tirar o acesso: `... admin:create -- dono@gmail.com --remove`.
As rotas `/api/admin/*` são bloqueadas no servidor para quem não é admin, independentemente do que o front mostra.

## 3.2 Dados da barbearia
Nome, endereço, horário e WhatsApp do site vêm do `backend/.env` (`SHOP_NAME`, `SHOP_ADDRESS`, `OPEN_HOUR`, `CLOSE_HOUR`, `BOOKING_WINDOW_DAYS`, `SHOP_WHATSAPP`) pela rota pública `GET /api/shop`. Serviços e barbeiros vêm do banco. Sem `SHOP_WHATSAPP` o botão flutuante do WhatsApp não aparece.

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

## 6. WhatsApp (avisos simples)
`WHATSAPP_PROVIDER` em `backend/.env`:
- `console` (padrão): só escreve a mensagem no log (`docker compose logs -f api`). Ótimo para testar.
- `zapi`: Z-API (https://z-api.io). Conecte o seu WhatsApp por QR Code e preencha `ZAPI_INSTANCE_ID`, `ZAPI_TOKEN`, `ZAPI_CLIENT_TOKEN`. O número é o seu, como combinamos. Serviço pago após o teste e não oficial.
- `cloud`: API oficial da Meta. Preencha `WA_CLOUD_TOKEN` e `WA_CLOUD_PHONE_ID`. Texto livre só funciona para números de teste ou dentro da janela de 24h; para o resto a Meta exige template aprovado.

Mensagens enviadas: aviso ao barbeiro (novo agendamento e cancelamento), confirmação e cancelamento ao cliente, e lembrete até 2h antes do horário.

## Regras de agendamento
- Horários cheios, das `OPEN_HOUR` às `CLOSE_HOUR`, fechado aos domingos, até `BOOKING_WINDOW_DAYS` dias à frente.
- Anti-duplicidade em duas camadas: transação serializável + índice único no banco.
- "Sem preferência": escolhe, entre os barbeiros livres naquele horário, o menos agendado no dia (empate: o menos agendado na semana).
- `GET /api/appointments/next-available` devolve o próximo horário livre mais próximo (ainda não usado pelo front).
- Bloqueio de horário do barbeiro respeita agendamentos existentes e some da disponibilidade.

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
Backup antes de mudanças grandes: `docker compose exec -T db pg_dump -U barbearia -d barbearia --no-owner > backups/arquivo.sql` (a pasta `backups/` não vai para o git).

## Limitações do MVP (próximos passos)
- Cada agendamento ocupa um horário cheio, mesmo serviços de 75 min.
- Sem verificação de e-mail e sem "esqueci minha senha".
- Token fica no localStorage do front (em produção, o ideal é cookie httpOnly + HTTPS).
- Para publicar: HTTPS obrigatório, `TRUST_PROXY` correto e URLs reais em `FRONTEND_URL` e `API_PUBLIC_URL`.
