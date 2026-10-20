# Barbearia Imperial - Frontend (React + Vite + Tailwind)

## Como rodar
1. Instale o Node.js 18+ (https://nodejs.org)
2. Na pasta do projeto:
   ```
   npm install
   npm run dev
   ```
3. Abra http://localhost:5173

Modo simulado ligado por padrão (`VITE_USE_MOCK=true` no `.env`): qualquer e-mail com senha de 4+ caracteres entra. Dados ficam no localStorage.

## Trocar para o backend real
No `.env`: `VITE_USE_MOCK=false` e `VITE_API_URL=http://localhost:3333/api`.
Tudo está centralizado em `src/services/api.js`. Contrato esperado da API:

| Método | Rota | Resposta |
|---|---|---|
| POST | /auth/login | `{ token, user }` |
| POST | /auth/register | `{ token, user }` |
| GET | /auth/:provider (google, facebook, github) | redireciona ao front com `?token=` |
| GET / PUT | /users/me | usuário |
| POST | /users/me/avatar (multipart `avatar`) | `{ avatar }` |
| GET | /appointments | lista do usuário logado |
| GET | /appointments/availability?date=YYYY-MM-DD&barberId= | `[{ time, available }]` |
| POST | /appointments | agendamento criado (recebe também `calendarEvent`) |
| PATCH | /appointments/:id/cancel | agendamento cancelado |
| GET | /history | cortes anteriores |

Usuário: `{ id, name, email, phone, avatar }`. Agendamento: `{ id, serviceId, serviceName, barberId, barberName, date, time, price, duration, status }`.
Um 401 em qualquer rota faz logout automático (interceptador).

## Estrutura
`src/components` · `src/pages` · `src/services` · `src/routes` · `src/context` · `src/data`

Edite nome, endereço e WhatsApp em `src/data/shop.js`.

## Painel do barbeiro (`/painel`)
Perfil `role: 'barber'` + `barberId`. No modo simulado, entre com `barbeiro.rafael@teste.com` (ou `.bruno`, `.diego`), qualquer senha com 4+ caracteres.
Funções: agenda do dia, concluir/faltou/cancelar, bloquear e liberar horários, avisos de novos agendamentos e conexão com o Google Agenda.

Rotas extras do contrato (todas exigem token de barbeiro):

| Método | Rota | Resposta |
|---|---|---|
| GET | /barber/agenda?date=YYYY-MM-DD | `{ appointments, blocks }` |
| PATCH | /barber/appointments/:id/status `{ status }` | `completed`, `no_show` ou `cancelled` |
| POST / DELETE | /barber/blocks, /barber/blocks/:id | bloqueio de horário |
| GET | /barber/notifications | `[{ id, createdAt, message }]` |
| GET | /barber/google | `{ connected, email }` |
| POST | /barber/google/connect | `{ url }` (o front redireciona para essa URL) |
| DELETE | /barber/google | desconecta |

O POST de agendamento agora envia também `clientName` e `clientPhone`. Com `barberId: 'any'`, o backend escolhe um barbeiro livre.
