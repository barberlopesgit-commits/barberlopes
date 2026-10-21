# Barbearia Imperial - Frontend (React + Vite + Tailwind)

## Como rodar
```
npm install
npm run dev        # http://localhost:5173
npm run lint
npm run build
```

`.env`: `VITE_USE_MOCK=false` usa o backend real (`VITE_API_URL=http://localhost:3333/api`). Com `true`, tudo roda com dados simulados no localStorage, sem backend (qualquer e-mail com senha de 4+ caracteres; `barbeiro.rafael@teste.com` entra como barbeiro e `admin@...` como administrador).

## Estrutura
- `src/services/api.js`: única porta de saída para a API (e o modo simulado). `errorMessage(err)` padroniza as mensagens de erro.
- `src/context/`: `AuthContext` (sessão), `ShopContext` (dados públicos: `/shop`, `/services`, `/barbers`), `ToastContext` (avisos de sucesso/erro).
- `src/components/ui/`: `Modal` (dialog nativo acessível), `ConfirmDialog` (ações destrutivas, só fecha após sucesso), `Spinner`, `Skeleton`, `LoadingBlock`, `ErrorBlock`.
- `src/pages/`: Home, Login, Booking, Dashboard (cliente), BarberPanel (`/painel`), AdminPanel (`/admin`).
- `src/routes/PrivateRoute.jsx`: login obrigatório e rotas por perfil. É só navegação: as permissões reais são checadas no backend.

`src/data/shop.js` só é usado no modo simulado (e na galeria, que ainda é estática).
