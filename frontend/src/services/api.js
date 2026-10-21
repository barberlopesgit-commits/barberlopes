import axios from 'axios';
import { SHOP, SERVICES, BARBERS } from '../data/shop';
import { toISODate, formatDateBR } from './calendar';

export const TOKEN_KEY = 'barber_token';
export const USER_KEY = 'barber_user';
export const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3333/api';
export const USE_MOCK = import.meta.env.VITE_USE_MOCK !== 'false';

/* ---------- Cliente HTTP + interceptadores de token ---------- */
const http = axios.create({ baseURL: API_URL, timeout: 20000 });

http.interceptors.request.use((config) => {
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

http.interceptors.response.use(
  (res) => res,
  (error) => {
    if (error.response?.status === 401) window.dispatchEvent(new Event('auth:logout')); // token expirado/inválido
    return Promise.reject(error);
  }
);

// Mensagem amigável para qualquer erro (resposta da API, falta de conexão ou erro do modo simulado).
export function errorMessage(err, fallback = 'Algo deu errado. Tente novamente.') {
  if (err?.response?.data?.message) return err.response.data.message;
  if (err?.isAxiosError && !err.response) return 'Não foi possível falar com o servidor. Verifique sua conexão e tente de novo.';
  if (!err?.isAxiosError && err?.message) return err.message;
  return fallback;
}

/* ---------- Mock (localStorage) ---------- */
const delay = (v) => new Promise((r) => setTimeout(() => r(v), 350));
const read = (k, fb) => JSON.parse(localStorage.getItem(k) || 'null') ?? fb;
const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));
const days = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return toISODate(d); };
const mockSlots = () => Array.from({ length: SHOP.closeHour - SHOP.openHour }, (_, i) => `${String(SHOP.openHour + i).padStart(2, '0')}:00`);

const seedAppointments = () => [
  { id: 'a1', serviceId: 'combo', serviceName: 'Cabelo e barba', barberId: 'rafael', barberName: 'Rafael', date: days(1), time: '15:00', price: 80, duration: 75, status: 'confirmed', clientName: 'Cliente Teste', clientPhone: '11988887777', googleSynced: false },
];
const img = (id) => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=400&q=60`;
const HISTORY = [
  { id: 'h1', date: '2026-08-22', service: 'Cabelo e barba', barber: 'Rafael', price: 80, notes: 'Degradê navalhado, barba desenhada.', image: img('photo-1503951914875-452162b0f3f1') },
  { id: 'h2', date: '2026-07-18', service: 'Corte de cabelo', barber: 'Diego', price: 50, notes: 'Social com tesoura nas laterais.', image: img('photo-1605497788044-5a32c7078486') },
  { id: 'h3', date: '2026-06-20', service: 'Barba', barber: 'Bruno', price: 40, notes: 'Toalha quente e hidratação.', image: img('photo-1585747860715-2ba37e788b70') },
];
const barberOf = (email) => (/^barbeiro/.test(email) ? (email.match(/^barbeiro\.?(rafael|bruno|diego)/)?.[1] || 'rafael') : null);
const roleOf = (email) => (/^admin@/.test(email) ? 'admin' : barberOf(email) ? 'barber' : 'client');
const mockUser = (email, extra = {}) => ({
  role: roleOf(email), barberId: barberOf(email) || undefined,
  id: 'u1', name: extra.name || (barberOf(email) || email.split('@')[0]).replace(/^./, (c) => c.toUpperCase()), email, phone: extra.phone || '', avatar: '',
});
const gkey = (id) => `barber_mock_google_${id}`;
const isBusy = (bid, date, time) =>
  getAppts().some((a) => a.barberId === bid && a.date === date && a.time === time && a.status !== 'cancelled') ||
  read('barber_mock_blocks', []).some((b) => b.barberId === bid && b.date === date && b.time === time);
const getAppts = () => { if (!read('barber_mock_appts', null)) write('barber_mock_appts', seedAppointments()); return read('barber_mock_appts', []); };
const isPastSlot = (date, time) => { const now = new Date(); return date < toISODate(now) || (date === toISODate(now) && Number(time.slice(0, 2)) <= now.getHours()); };

/* ---------- Dados públicos da barbearia ---------- */
export const shopApi = {
  async info() { return USE_MOCK ? delay({ ...SHOP, slots: mockSlots() }) : (await http.get('/shop')).data; },
  async services() { return USE_MOCK ? delay(SERVICES) : (await http.get('/services')).data; },
  async barbers() { return USE_MOCK ? delay(BARBERS.map(({ id, name, role }) => ({ id, name, role }))) : (await http.get('/barbers')).data; },
};

/* ---------- Autenticação ---------- */
export const authApi = {
  async login({ email, password }) {
    if (USE_MOCK) {
      if (!email || (password || '').length < 4) throw new Error('E-mail ou senha inválidos (mínimo 4 caracteres no modo simulado).');
      const saved = read(USER_KEY, null);
      return delay({ token: 'mock.jwt.token', user: saved?.email === email ? saved : mockUser(email) });
    }
    return (await http.post('/auth/login', { email, password })).data; // -> { token, user }
  },
  async register({ name, email, phone, password }) {
    if (USE_MOCK) {
      if ((password || '').length < 4) throw new Error('A senha precisa ter pelo menos 4 caracteres.');
      return delay({ token: 'mock.jwt.token', user: mockUser(email, { name, phone }) });
    }
    return (await http.post('/auth/register', { name, email, phone, password })).data;
  },
  async social(provider) {
    if (USE_MOCK) return delay({ token: 'mock.jwt.token', user: mockUser(`cliente@${provider}.com`, { name: `Cliente ${provider}` }) });
    window.location.href = `${API_URL}/auth/${provider}`; // OAuth: o backend redireciona de volta para /auth/callback#token=...
    return null;
  },
};

/* ---------- Usuário / Perfil ---------- */
export const userApi = {
  async me() { return USE_MOCK ? delay(read(USER_KEY, null)) : (await http.get('/users/me')).data; },
  async update(data) {
    if (USE_MOCK) { const u = { ...read(USER_KEY, {}), ...data }; delete u.password; delete u.currentPassword; return delay(u); }
    return (await http.put('/users/me', data)).data;
  },
  async uploadAvatar(file, dataUrl) {
    if (USE_MOCK) { write(USER_KEY, { ...read(USER_KEY, {}), avatar: dataUrl }); return delay({ avatar: dataUrl }); }
    const form = new FormData(); form.append('avatar', file);
    return (await http.post('/users/me/avatar', form)).data; // -> { avatar: url }
  },
};

/* ---------- Agendamentos ---------- */
export const appointmentApi = {
  async list() { return USE_MOCK ? delay(getAppts()) : (await http.get('/appointments')).data; },
  async availability({ date, barberId }) {
    if (USE_MOCK) {
      const ids = barberId === 'any' ? BARBERS.map((b) => b.id) : [barberId];
      return delay(mockSlots().map((time) => ({ time, available: !isPastSlot(date, time) && ids.some((id) => !isBusy(id, date, time)) })));
    }
    return (await http.get('/appointments/availability', { params: { date, barberId } })).data; // -> [{ time, available }]
  },
  // Só serviço, barbeiro, data e hora: nome, telefone e preço o backend tira da conta e do banco.
  async create({ serviceId, barberId, date, time }) {
    if (USE_MOCK) {
      const service = SERVICES.find((s) => s.id === serviceId);
      const ids = barberId === 'any' ? BARBERS.map((b) => b.id) : [barberId];
      const bid = ids.find((id) => !isBusy(id, date, time));
      if (!bid) throw new Error('Este horário acabou de ser reservado. Escolha outro.');
      const barber = BARBERS.find((b) => b.id === bid);
      const me = read(USER_KEY, {});
      const appt = { id: `a${Date.now()}`, serviceId, date, time, barberId: bid, serviceName: service.name, barberName: barber.name, price: service.price, duration: service.duration, status: 'confirmed', clientName: me.name, clientPhone: me.phone, googleSynced: !!read(gkey(bid), {}).connected };
      write('barber_mock_appts', [...getAppts(), appt]);
      write('barber_mock_notifs', [{ id: `n${Date.now()}`, barberId: bid, createdAt: new Date().toISOString(), status: 'sent', message: `Novo agendamento: ${me.name} - ${service.name} - ${formatDateBR(date)} às ${time}.` }, ...read('barber_mock_notifs', [])]);
      return delay(appt);
    }
    return (await http.post('/appointments', { serviceId, barberId, date, time })).data;
  },
  async cancel(id) {
    if (USE_MOCK) { write('barber_mock_appts', getAppts().map((a) => (a.id === id ? { ...a, status: 'cancelled' } : a))); return delay({ id }); }
    return (await http.patch(`/appointments/${id}/cancel`)).data;
  },
  async history() { return USE_MOCK ? delay(HISTORY) : (await http.get('/history')).data; },
};

/* ---------- Painel do barbeiro ---------- */
const me = () => read(USER_KEY, {}).barberId;
export const barberApi = {
  async agenda(date) {
    if (USE_MOCK) return delay({
      appointments: getAppts().filter((a) => a.barberId === me() && a.date === date && a.status !== 'cancelled'),
      blocks: read('barber_mock_blocks', []).filter((b) => b.barberId === me() && b.date === date),
    });
    return (await http.get('/barber/agenda', { params: { date } })).data; // -> { appointments, blocks }
  },
  async setStatus(id, status) { // 'completed' | 'no_show' | 'cancelled'
    if (USE_MOCK) { write('barber_mock_appts', getAppts().map((a) => (a.id === id ? { ...a, status } : a))); return delay({ id }); }
    return (await http.patch(`/barber/appointments/${id}/status`, { status })).data;
  },
  async block({ date, time, reason }) {
    if (USE_MOCK) { write('barber_mock_blocks', [...read('barber_mock_blocks', []), { id: `b${Date.now()}`, barberId: me(), date, time, reason }]); return delay({}); }
    return (await http.post('/barber/blocks', { date, time, reason })).data;
  },
  async unblock(id) {
    if (USE_MOCK) { write('barber_mock_blocks', read('barber_mock_blocks', []).filter((b) => b.id !== id)); return delay({}); }
    return (await http.delete(`/barber/blocks/${id}`)).data;
  },
  async notifications() {
    if (USE_MOCK) return delay(read('barber_mock_notifs', []).filter((n) => n.barberId === me()));
    return (await http.get('/barber/notifications')).data; // [{ id, createdAt, message, status }]
  },
  async googleStatus() {
    if (USE_MOCK) return delay({ configured: true, ...read(gkey(me()), { connected: false }) });
    return (await http.get('/barber/google')).data; // -> { connected, email, configured }
  },
  async googleConnect() {
    if (USE_MOCK) { write(gkey(me()), { connected: true, email: `${me()}@gmail.com` }); return delay({}); }
    const { url } = (await http.post('/barber/google/connect')).data; // backend devolve a URL de consentimento do Google
    window.location.href = url; // depois do consentimento o backend redireciona para /painel?google=connected
  },
  async googleDisconnect() {
    if (USE_MOCK) { localStorage.removeItem(gkey(me())); return delay({}); }
    return (await http.delete('/barber/google')).data;
  },
};

/* ---------- Administração ---------- */
export const adminApi = {
  async overview() {
    if (USE_MOCK) {
      const a = getAppts(), today = toISODate(new Date()), month = today.slice(0, 7);
      const inMonth = a.filter((x) => x.date.startsWith(month) && x.date <= today);
      const count = (s) => inMonth.filter((x) => x.status === s).length;
      return delay({
        clients: 1, barbers: BARBERS.length,
        appointments: { today: a.filter((x) => x.date === today && x.status !== 'cancelled').length, next7Days: a.filter((x) => x.status === 'confirmed' && x.date >= today && x.date <= days(7)).length, month: { confirmed: count('confirmed'), completed: count('completed'), no_show: count('no_show'), cancelled: count('cancelled') } },
        completedServicesMonth: inMonth.filter((x) => x.status === 'completed').reduce((s, x) => s + x.price, 0),
        period: { from: `${month}-01`, to: today },
      });
    }
    return (await http.get('/admin/overview')).data;
  },
};
