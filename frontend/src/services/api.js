import axios from 'axios';
import { SHOP, SERVICES, BARBERS, GALLERY } from '../data/shop';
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
const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const fromMin = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const mockDuration = (ids = []) => ids.reduce((s, id) => s + (SERVICES.find((x) => x.id === id)?.duration ?? 0), 0) || SHOP.stepMinutes;

const seedAppointments = () => [
  { id: 'a1', services: [{ id: 'combo', name: 'Cabelo e barba', price: 80, duration: 75 }], serviceId: 'combo', serviceName: 'Cabelo e barba', barberId: 'rafael', barberName: 'Rafael', date: days(1), time: '15:00', endTime: '16:15', price: 80, duration: 75, status: 'confirmed', clientName: 'Cliente Teste', clientPhone: '11988887777', googleSynced: false },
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
const cross = (s, e, s2, e2) => s < e2 && s2 < e;
const isBusy = (bid, date, start, end) =>
  getAppts().some((a) => a.barberId === bid && a.date === date && a.status !== 'cancelled' && cross(start, end, toMin(a.time), toMin(a.time) + a.duration)) ||
  read('barber_mock_blocks', []).some((b) => b.barberId === bid && b.date === date && cross(start, end, toMin(b.start), toMin(b.end)));
// Mesma regra do backend, simplificada (sem almoço nem exceções): janelas livres entre os compromissos do barbeiro;
// em cada uma, o início exato (fim do anterior), os minutos múltiplos de stepMinutes e o último encaixe.
const mockStarts = (bid, date, duration, from) => {
  const day = SHOP.week[new Date(`${date}T12:00:00`).getDay()];
  if (!day.open) return [];
  const busy = [
    ...getAppts().filter((a) => a.barberId === bid && a.date === date && a.status !== 'cancelled').map((a) => [toMin(a.time), toMin(a.time) + a.duration]),
    ...read('barber_mock_blocks', []).filter((b) => b.barberId === bid && b.date === date).map((b) => [toMin(b.start), toMin(b.end)]),
  ].sort((a, b) => a[0] - b[0]);
  const close = toMin(day.closeTime), step = SHOP.stepMinutes, out = [];
  let cursor = Math.max(toMin(day.openTime), from);
  for (const [s, e] of [...busy, [close, close]]) {
    const last = Math.min(s, close) - duration;
    if (last >= cursor) {
      out.push(cursor, last);
      for (let m = Math.ceil(cursor / step) * step; m < last; m += step) out.push(m);
    }
    cursor = Math.max(cursor, e);
  }
  return out;
};
const getAppts = () => { if (!read('barber_mock_appts', null)) write('barber_mock_appts', seedAppointments()); return read('barber_mock_appts', []); };
const isPastSlot = (date, start) => { const now = new Date(); return date < toISODate(now) || (date === toISODate(now) && start <= now.getHours() * 60 + now.getMinutes()); };

/* ---------- Dados públicos da barbearia ---------- */
export const shopApi = {
  async info() { return USE_MOCK ? delay(SHOP) : (await http.get('/shop')).data; },
  async services() { return USE_MOCK ? delay(SERVICES) : (await http.get('/services')).data; },
  async barbers() { return USE_MOCK ? delay(BARBERS.map(({ id, name, role, kids = false }) => ({ id, name, role, kids }))) : (await http.get('/barbers')).data; },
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
  async register({ name, email, phone, password, acceptsPromos }) {
    if (USE_MOCK) {
      if ((password || '').length < 4) throw new Error('A senha precisa ter pelo menos 4 caracteres.');
      return delay({ token: 'mock.jwt.token', user: mockUser(email, { name, phone }) });
    }
    return (await http.post('/auth/register', { name, email, phone, password, acceptsPromos: !!acceptsPromos })).data;
  },
  // Recuperação de senha em 3 passos. No modo simulado o código é sempre 123456.
  async forgotPassword(email) {
    if (USE_MOCK) return delay({ message: 'Modo simulado: use o código 123456.', expiresInMinutes: 15, resendAfterSeconds: 60 });
    return (await http.post('/auth/password/forgot', { email })).data; // -> { message, expiresInMinutes, resendAfterSeconds }
  },
  async verifyResetCode(email, code) {
    if (USE_MOCK) { if (code !== '123456') throw new Error('Código inválido ou expirado. Confira o e-mail ou peça um novo código.'); return delay({ resetToken: `mock-${email}` }); }
    return (await http.post('/auth/password/verify', { email, code })).data; // -> { resetToken }
  },
  async resetPassword({ resetToken, password, confirmPassword }) {
    if (USE_MOCK) return delay({ token: 'mock.jwt.token', user: mockUser(resetToken.replace(/^mock-/, '')) });
    return (await http.post('/auth/password/reset', { resetToken, password, confirmPassword })).data; // -> { token, user }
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
  async deleteAccount(data) { return (await http.post('/users/me/delete', data)).data; },
  async uploadAvatar(file, dataUrl) {
    if (USE_MOCK) { write(USER_KEY, { ...read(USER_KEY, {}), avatar: dataUrl }); return delay({ avatar: dataUrl }); }
    const form = new FormData(); form.append('avatar', file);
    return (await http.post('/users/me/avatar', form)).data; // -> { avatar: url }
  },
};

/* ---------- Agendamentos ---------- */
export const appointmentApi = {
  async list() { return USE_MOCK ? delay(getAppts()) : (await http.get('/appointments')).data; },
  // A disponibilidade depende da duração total dos serviços escolhidos.
  async availability({ date, barberId, serviceIds }) {
    if (USE_MOCK) {
      const ids = barberId === 'any' ? BARBERS.map((b) => b.id) : [barberId];
      const duration = mockDuration(serviceIds);
      const now = new Date(), step = SHOP.stepMinutes;
      const from = date === toISODate(now) ? Math.ceil((now.getHours() * 60 + now.getMinutes() + 1) / step) * step : 0;
      const starts = [...new Set(ids.flatMap((id) => mockStarts(id, date, duration, from)))].sort((a, b) => a - b);
      return delay(starts.filter((m) => !isPastSlot(date, m)).map((m) => ({ time: fromMin(m), endTime: fromMin(m + duration) })));
    }
    // -> só os inícios válidos: [{ time, endTime }]
    return (await http.get('/appointments/availability', { params: { date, barberId, serviceIds: serviceIds?.join(',') } })).data;
  },
  // Barbeiros livres para começar neste horário (o cliente escolhe o horário antes do barbeiro).
  async barbersAt({ date, time, serviceIds }) {
    if (USE_MOCK) {
      const duration = mockDuration(serviceIds), start = toMin(time);
      return delay(BARBERS.filter((b) => !isBusy(b.id, date, start, start + duration)).map(({ id, name, role, kids = false }) => ({ id, name, role, kids })));
    }
    return (await http.get('/appointments/barbers-at', { params: { date, time, serviceIds: serviceIds?.join(',') } })).data; // -> [{ id, name, role, kids }]
  },
  // Adulto + crianças no mesmo horário, cada um com o seu barbeiro (as crianças com quem corta infantil).
  async familyAvailability({ date, serviceIds, kidsServiceId, kids }) {
    if (USE_MOCK) throw new Error('Indisponível no modo simulado.');
    return (await http.get('/appointments/family/availability', { params: { date, serviceIds: serviceIds?.join(',') || undefined, kidsServiceId, kids } })).data; // -> [{ time, endTime, kidsEndTime? }]
  },
  async familyBarbersAt({ date, time, serviceIds, kidsServiceId, kids }) {
    return (await http.get('/appointments/family/barbers-at', { params: { date, time, serviceIds: serviceIds?.join(',') || undefined, kidsServiceId, kids } })).data; // -> { parent: [...], kids: [...] }
  },
  async createFamily(body) { return (await http.post('/appointments/family', body)).data; }, // -> { appointments: [...] }
  // Primeiro horário livre a partir de hoje (para sugerir quando o dia escolhido não tem vaga).
  async nextAvailable({ barberId, serviceIds }) {
    if (USE_MOCK) return delay(null);
    return (await http.get('/appointments/next-available', { params: { barberId, serviceIds: serviceIds?.join(',') } })).data; // -> { date, time, endTime, barberId, barberName } | null
  },
  // Só serviços, barbeiro, data e hora: nome, telefone, preço e duração o backend tira da conta e do banco.
  // Cupom: o servidor confere de novo na hora de agendar (validade, limite e um uso por cliente).
  async couponPreview({ code, serviceIds }) {
    if (USE_MOCK) throw new Error('Cupons não estão disponíveis no modo simulado.');
    return (await http.post('/appointments/coupon', { code, serviceIds })).data; // -> { code, label, subtotal, discount, total, applies, message? }
  },
  async create({ serviceIds, barberId, date, time, couponCode }) {
    if (USE_MOCK) {
      const chosen = serviceIds.map((id) => SERVICES.find((s) => s.id === id));
      const duration = mockDuration(serviceIds), start = toMin(time);
      const ids = barberId === 'any' ? BARBERS.map((b) => b.id) : [barberId];
      const bid = ids.find((id) => !isBusy(id, date, start, start + duration));
      if (!bid) throw new Error('Este horário acabou de ser reservado. Escolha outro.');
      const barber = BARBERS.find((b) => b.id === bid);
      const me = read(USER_KEY, {});
      const serviceName = chosen.map((s) => s.name).join(' + ');
      const appt = { id: `a${Date.now()}`, services: chosen.map(({ id, name, price, duration: d }) => ({ id, name, price, duration: d })), serviceId: chosen[0].id, serviceName, date, time, endTime: fromMin(start + duration), barberId: bid, barberName: barber.name, price: chosen.reduce((s, x) => s + x.price, 0), duration, status: 'confirmed', clientName: me.name, clientPhone: me.phone, googleSynced: !!read(gkey(bid), {}).connected };
      write('barber_mock_appts', [...getAppts(), appt]);
      write('barber_mock_notifs', [{ id: `n${Date.now()}`, barberId: bid, createdAt: new Date().toISOString(), status: 'sent', message: `Novo agendamento: ${me.name} - ${serviceName} - ${formatDateBR(date)} às ${time}.` }, ...read('barber_mock_notifs', [])]);
      return delay(appt);
    }
    return (await http.post('/appointments', { serviceIds, barberId, date, time, ...(couponCode && { couponCode }) })).data;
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
    if (USE_MOCK) {
      const day = SHOP.week[new Date(`${date}T12:00:00`).getDay()];
      return delay({
        appointments: getAppts().filter((a) => a.barberId === me() && a.date === date && a.status !== 'cancelled').sort((a, b) => a.time.localeCompare(b.time)),
        blocks: read('barber_mock_blocks', []).filter((b) => b.barberId === me() && b.date === date),
        hours: day.open ? { ...day, reason: null } : { open: false, reason: 'Fechado' },
      });
    }
    return (await http.get('/barber/agenda', { params: { date } })).data; // -> { appointments, blocks, hours }
  },
  async setStatus(id, status) { // 'completed' | 'no_show' | 'cancelled'
    if (USE_MOCK) { write('barber_mock_appts', getAppts().map((a) => (a.id === id ? { ...a, status } : a))); return delay({ id }); }
    return (await http.patch(`/barber/appointments/${id}/status`, { status })).data;
  },
  async block({ date, start, end, reason }) { // intervalo "HH:mm"–"HH:mm"
    if (USE_MOCK) {
      if (isBusy(me(), date, toMin(start), toMin(end))) throw new Error('Já existe agendamento ou bloqueio nesse intervalo.');
      write('barber_mock_blocks', [...read('barber_mock_blocks', []), { id: `b${Date.now()}`, barberId: me(), date, start, end, reason }]); return delay({});
    }
    return (await http.post('/barber/blocks', { date, start, end, reason })).data;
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
  // Comissões do próprio barbeiro (só leitura).
  async commissions(params) {
    if (USE_MOCK) return delay({ commissions: [], totals: { pending: 0, paid: 0, all: 0 }, period: params });
    return (await http.get('/barber/commissions', { params })).data;
  },
  // Folga num dia: bloqueia o expediente inteiro dele.
  async dayOff(date, reason) { if (USE_MOCK) throw new Error('Indisponível no modo simulado.'); return (await http.post('/barber/day-off', { date, reason })).data; },
  // Horário semanal do próprio barbeiro. body: { days: [7 dias] } ou { followShop: true }.
  async hours() { if (USE_MOCK) throw new Error('Indisponível no modo simulado.'); return (await http.get('/barber/hours')).data; },
  async saveHours(body) { return (await http.put('/barber/hours', body)).data; },
  // Previsão da semana e do mês: quanto recebe se concluir os agendamentos confirmados que faltam.
  async forecast() {
    if (USE_MOCK) { const p = { appointments: 0, gross: 0, commission: null, from: toISODate(new Date()), to: toISODate(new Date()) }; return delay({ week: p, month: p }); }
    return (await http.get('/barber/commissions/forecast')).data;
  },
};

/* ---------- Galeria pública ---------- */
export const galleryApi = {
  async list() {
    if (USE_MOCK) return delay(GALLERY.map((g, i) => ({ id: `g${i}`, alt: g.alt, url: g.src, thumbUrl: g.src })));
    return (await http.get('/gallery')).data; // -> [{ id, alt, url, thumbUrl, width, height }]
  },
};

/* ---------- Imagens e galeria (admin) ---------- */
const noMock = () => { throw new Error('Envio de imagens não está disponível no modo simulado.'); };
export const MAX_IMAGE_MB = 5; // mesmo limite do backend
export const mediaApi = {
  // onProgress(0..100) durante o envio. Devolve { id, url, thumbUrl, width, height }.
  async upload(file, purpose, onProgress) {
    if (USE_MOCK) noMock();
    const form = new FormData(); form.append('purpose', purpose); form.append('image', file);
    return (await http.post('/admin/media', form, { timeout: 120000, onUploadProgress: (e) => e.total && onProgress?.(Math.round((e.loaded / e.total) * 100)) })).data;
  },
  // Só apaga se nenhum item usa a imagem (o backend confere).
  async remove(id) { if (USE_MOCK) noMock(); return (await http.delete(`/admin/media/${id}`)).data; },
};
export const adminGalleryApi = {
  async list() { if (USE_MOCK) noMock(); return (await http.get('/admin/gallery')).data; },
  async create(data) { if (USE_MOCK) noMock(); return (await http.post('/admin/gallery', data)).data; },
  async update(id, data) { if (USE_MOCK) noMock(); return (await http.patch(`/admin/gallery/${id}`, data)).data; },
  async remove(id) { if (USE_MOCK) noMock(); return (await http.delete(`/admin/gallery/${id}`)).data; },
  async reorder(ids) { if (USE_MOCK) noMock(); return (await http.put('/admin/gallery/order', { ids })).data; },
};

/* ---------- Cardápio e eventos ---------- */
export const contentApi = {
  // Modo simulado: sem dados de exemplo (as seções ficam ocultas, como num site novo).
  async menu() { return USE_MOCK ? delay([]) : (await http.get('/menu')).data; },
  async events() { return USE_MOCK ? delay({ upcoming: [], past: [] }) : (await http.get('/events')).data; },
};
export const adminMenuApi = {
  async list() { if (USE_MOCK) noMock(); return (await http.get('/admin/menu')).data; },
  async createCategory(name) { return (await http.post('/admin/menu/categories', { name })).data; },
  async updateCategory(id, data) { return (await http.patch(`/admin/menu/categories/${id}`, data)).data; },
  async removeCategory(id) { return (await http.delete(`/admin/menu/categories/${id}`)).data; },
  async orderCategories(ids) { return (await http.put('/admin/menu/categories/order', { ids })).data; },
  async createItem(data) { return (await http.post('/admin/menu/items', data)).data; },
  async updateItem(id, data) { return (await http.patch(`/admin/menu/items/${id}`, data)).data; },
  async removeItem(id) { return (await http.delete(`/admin/menu/items/${id}`)).data; },
  async orderItems(categoryId, ids) { return (await http.put(`/admin/menu/categories/${categoryId}/items/order`, { ids })).data; },
};
export const adminEventsApi = {
  async list() { if (USE_MOCK) noMock(); return (await http.get('/admin/events')).data; },
  async create(data) { return (await http.post('/admin/events', data)).data; },
  async update(id, data) { return (await http.patch(`/admin/events/${id}`, data)).data; },
  async remove(id) { return (await http.delete(`/admin/events/${id}`)).data; },
};

/* ---------- Loja ---------- */
export const storeApi = {
  // Modo simulado: loja vazia (sem produtos de exemplo).
  async products(filters = {}) {
    if (USE_MOCK) return delay({ products: [], facets: { categories: [], sizes: [], colors: [] } });
    return (await http.get('/store/products', { params: filters })).data; // -> { products, facets }
  },
  async product(id) { if (USE_MOCK) throw new Error('Produto não encontrado.'); return (await http.get(`/store/products/${id}`)).data; },
  // O servidor recalcula preço e disponibilidade; o navegador só manda variante e quantidade.
  async quote(items) {
    if (USE_MOCK) return delay({ lines: items.map((i) => ({ ...i, error: 'Loja indisponível no modo simulado.', maxQty: 0 })), total: 0, ok: false });
    return (await http.post('/store/cart/quote', { items: items.map(({ variantId, qty }) => ({ variantId, qty })) })).data;
  },
};
export const adminProductsApi = {
  async list() { if (USE_MOCK) noMock(); return (await http.get('/admin/products')).data; },
  async create(data) { return (await http.post('/admin/products', data)).data; },
  async update(id, data) { return (await http.patch(`/admin/products/${id}`, data)).data; },
  async remove(id) { return (await http.delete(`/admin/products/${id}`)).data; },
};

/* ---------- Compra e pedidos ---------- */
const noMockPay = () => { throw new Error('Pagamentos não estão disponíveis no modo simulado.'); };
// Inscrições em eventos: mesma cobrança Pix do Asaas da loja (QR Code e copia e cola no site).
export const registrationsApi = {
  async info(eventId) { if (USE_MOCK) noMockPay(); return (await http.get(`/events/${eventId}/registration-info`)).data; },
  async register(eventId, { participantName, artistName, phone, notes, idempotencyKey, cpf }) {
    if (USE_MOCK) noMockPay();
    return (await http.post(`/events/${eventId}/registrations`, { participantName, artistName: artistName || undefined, phone, notes: notes || undefined, idempotencyKey, cpf: cpf || undefined })).data;
  },
  async list() { if (USE_MOCK) return delay([]); return (await http.get('/event-registrations')).data; },
  async get(id) { if (USE_MOCK) noMockPay(); return (await http.get(`/event-registrations/${id}`)).data; },
  async refresh(id) { return (await http.post(`/event-registrations/${id}/refresh`)).data; }, // o servidor consulta o Asaas
  async pix(id) { return (await http.get(`/event-registrations/${id}/pix`)).data; },
  async cancel(id) { return (await http.post(`/event-registrations/${id}/cancel`)).data; },
};
export const adminRegistrationsApi = {
  async list(eventId, status) { if (USE_MOCK) noMock(); return (await http.get(`/admin/events/${eventId}/registrations`, { params: status ? { status } : {} })).data; },
  async refresh(id) { return (await http.post(`/admin/event-registrations/${id}/refresh`)).data; },
  async cancel(id) { return (await http.post(`/admin/event-registrations/${id}/cancel`)).data; },
  async refund(id) { return (await http.post(`/admin/event-registrations/${id}/refund`)).data; },
};

export const ordersApi = {
  async checkoutInfo() { if (USE_MOCK) return delay({ enabled: false, needsCpf: true, reservationMinutes: 30 }); return (await http.get('/store/checkout/info')).data; },
  // idempotencyKey: a mesma tentativa nunca gera dois pedidos (clique duplo, conexão que caiu e voltou).
  async checkout({ items, idempotencyKey, cpf, phone }) {
    if (USE_MOCK) noMockPay();
    return (await http.post('/store/checkout', { items: items.map(({ variantId, qty }) => ({ variantId, qty })), idempotencyKey, cpf: cpf || undefined, phone: phone || undefined })).data;
  },
  async list() { if (USE_MOCK) return delay([]); return (await http.get('/store/orders')).data; },
  async get(id) { if (USE_MOCK) noMockPay(); return (await http.get(`/store/orders/${id}`)).data; },
  async refresh(id) { return (await http.post(`/store/orders/${id}/refresh`)).data; }, // o servidor consulta o Asaas
  async pix(id) { return (await http.get(`/store/orders/${id}/pix`)).data; },
  async cancel(id) { return (await http.post(`/store/orders/${id}/cancel`)).data; },
};
export const adminOrdersApi = {
  async list(status) { if (USE_MOCK) noMockPay(); return (await http.get('/admin/orders', { params: status ? { status } : {} })).data; },
  async setStatus(id, status) { return (await http.patch(`/admin/orders/${id}/status`, { status })).data; },
  async refresh(id) { return (await http.post(`/admin/orders/${id}/refresh`)).data; },
  // Estorno integral pelo Asaas; restock devolve as peças ao estoque.
  async refund(id, restock) { return (await http.post(`/admin/orders/${id}/refund`, { restock })).data; },
};

/* ---------- Plano VIP ---------- */
export const vipApi = {
  async plans() { return USE_MOCK ? delay([]) : (await http.get('/vip/plans')).data; },
  async me() { if (USE_MOCK) return delay({ subscription: null, needsCpf: true, enabled: false }); return (await http.get('/vip/me')).data; },
  async subscribe({ planId, cpf, phone }) { if (USE_MOCK) noMockPay(); return (await http.post('/vip/subscribe', { planId, cpf: cpf || undefined, phone: phone || undefined })).data; },
  async refresh() { return (await http.post('/vip/me/refresh')).data; }, // o servidor consulta o Asaas
  async pix() { return (await http.get('/vip/me/pix')).data; },
  async cancel() { return (await http.post('/vip/me/cancel')).data; },
};
export const adminVipApi = {
  async plans() { if (USE_MOCK) noMock(); return (await http.get('/admin/vip/plans')).data; },
  async createPlan(data) { return (await http.post('/admin/vip/plans', data)).data; },
  async updatePlan(id, data) { return (await http.patch(`/admin/vip/plans/${id}`, data)).data; },
  async removePlan(id) { return (await http.delete(`/admin/vip/plans/${id}`)).data; },
  async subscriptions(filters = {}) { return (await http.get('/admin/vip/subscriptions', { params: filters })).data; },
  async subscription(id) { return (await http.get(`/admin/vip/subscriptions/${id}`)).data; },
  async refresh(id) { return (await http.post(`/admin/vip/subscriptions/${id}/refresh`)).data; },
  async cancel(id) { return (await http.post(`/admin/vip/subscriptions/${id}/cancel`)).data; },
};

/* ---------- Financeiro ---------- */
export const adminFinanceApi = {
  async summary(params) { if (USE_MOCK) noMock(); return (await http.get('/admin/finance/summary', { params })).data; },
  async sync() { return (await http.post('/admin/finance/sync')).data; },
  // Fechamento de caixa: period = day | week | month; date = qualquer dia do período.
  async cashClosing(params) { return (await http.get('/admin/finance/cash-closing', { params })).data; },
  async cashClosingCsv(params) { return (await http.get('/admin/finance/cash-closing/export', { params, responseType: 'blob' })).data; },
  async entries(params) { return (await http.get('/admin/finance/entries', { params })).data; },
  async createEntry(data) { return (await http.post('/admin/finance/entries', data)).data; },
  async updateEntry(id, data) { return (await http.patch(`/admin/finance/entries/${id}`, data)).data; },
  async cancelEntry(id, reason) { return (await http.post(`/admin/finance/entries/${id}/cancel`, { reason })).data; },
  async rules() { return (await http.get('/admin/finance/commission-rules')).data; },
  async saveRule(data) { return (await http.put('/admin/finance/commission-rules', data)).data; },
  async removeRule(id) { return (await http.delete(`/admin/finance/commission-rules/${id}`)).data; },
  async commissions(params) { return (await http.get('/admin/finance/commissions', { params })).data; },
  async payCommissions(data) { return (await http.post('/admin/finance/commissions/pay', data)).data; },
  async cancelCommission(id, reason) { return (await http.post(`/admin/finance/commissions/${id}/cancel`, { reason })).data; },
  async payouts() { return (await http.get('/admin/finance/payouts')).data; },
};

/* ---------- Cadastros do admin ---------- */
// CRM: públicos e campanhas.
export const crmApi = {
  async segments(days) { return (await http.get('/admin/crm/segments', { params: { days } })).data; },
  async segment(id, days) { return (await http.get(`/admin/crm/segments/${id}`, { params: { days } })).data; },
  async segmentCsv(id, days) { return (await http.get(`/admin/crm/segments/${id}/export`, { params: { days }, responseType: 'blob' })).data; },
  async settings() { return (await http.get('/admin/crm/settings')).data; },
  async saveSettings(data) { return (await http.put('/admin/crm/settings', data)).data; },
  async campaigns() { return (await http.get('/admin/crm/campaigns')).data; },
  async createCampaign(data) { return (await http.post('/admin/crm/campaigns', data)).data; },
  async campaignAction(id, action) { return (await http.post(`/admin/crm/campaigns/${id}/${action}`)).data; },
};

export const adminManageApi = {
  async services() { if (USE_MOCK) noMock(); return (await http.get('/admin/services')).data; },
  async createService(data) { return (await http.post('/admin/services', data)).data; },
  async updateService(id, data) { return (await http.patch(`/admin/services/${id}`, data)).data; },
  async orderServices(ids) { return (await http.put('/admin/services/order', { ids })).data; },
  async barbers() { if (USE_MOCK) noMock(); return (await http.get('/admin/barbers')).data; },
  async createBarber(data) { return (await http.post('/admin/barbers', data)).data; },
  async updateBarber(id, data) { return (await http.patch(`/admin/barbers/${id}`, data)).data; },
  async linkAccount(id, email) { return (await http.put(`/admin/barbers/${id}/account`, { email })).data; },
  async unlinkAccount(id) { return (await http.delete(`/admin/barbers/${id}/account`)).data; },
  async removeBarber(id) { return (await http.delete(`/admin/barbers/${id}`)).data; },
  async restoreBarber(id) { return (await http.post(`/admin/barbers/${id}/restore`)).data; },
  async clients(params) { if (USE_MOCK) noMock(); return (await http.get('/admin/clients', { params })).data; },
  async client(id) { return (await http.get(`/admin/clients/${id}`)).data; },
  // Desconto da mensagem de retorno (15 dias): { percent, days }.
  async returnPromo() { return (await http.get('/admin/settings/return-promo')).data; },
  async saveReturnPromo(percent) { return (await http.put('/admin/settings/return-promo', { percent })).data; },
  async appointments(params) { if (USE_MOCK) noMock(); return (await http.get('/admin/appointments', { params })).data; },
  async cancelAppointment(id) { return (await http.patch(`/admin/appointments/${id}/cancel`)).data; },
  // Horário semanal de um barbeiro (o dono também edita).
  async barberHours(id) { return (await http.get(`/admin/barbers/${id}/hours`)).data; },
  async saveBarberHours(id, body) { return (await http.put(`/admin/barbers/${id}/hours`, body)).data; },
  // Só o dono conclui, ao receber no caixa. Sem forma: fica a receber. Também corrige a forma depois.
  async completeAppointment(id, method) { return (await http.post(`/admin/appointments/${id}/complete`, method ? { method } : {})).data; },
  // Comanda: serviços a mais e itens vendidos entram junto com a conclusão (tudo ou nada).
  async closeComanda(id, body) { return (await http.post(`/admin/appointments/${id}/complete`, body)).data; },
  async comandaOf(id) { return (await http.get(`/admin/appointments/${id}/comanda`)).data; },
  async editComanda(id, body) { return (await http.put(`/admin/appointments/${id}/comanda`, body)).data; },
  async comandaCatalog() { return (await http.get('/admin/comanda/catalog')).data; },
  // Venda no balcão sem atendimento (produto, avulso, plano VIP).
  async createSale(body) { return (await http.post('/admin/sales', body)).data; },
  async walkIn(body) { return (await http.post('/admin/walk-in', body)).data; },
  async walkInPreview(body) { return (await http.post('/admin/walk-in/preview', body)).data; },
  async admins() { if (USE_MOCK) noMock(); return (await http.get('/admin/team/admins')).data; },
  async addAdmin(email) { return (await http.post('/admin/team/admins', { email })).data; },
  async removeAdmin(userId) { return (await http.delete(`/admin/team/admins/${userId}`)).data; },
};

/* ---------- Recepção ---------- */
// Administrador e barbeiros: buscar ou cadastrar o cliente, confirmar o contato por código e agendar por ele.
const noMockReception = () => { throw new Error('A recepção não está disponível no modo simulado.'); };
export const receptionApi = {
  async vipPreview(body) { return (await http.post('/reception/vip-preview', body)).data; },
  async search(q) { if (USE_MOCK) noMockReception(); return (await http.get('/reception/clients', { params: { q } })).data; },
  async create(data) { if (USE_MOCK) noMockReception(); return (await http.post('/reception/clients', data)).data; }, // 409 com existingId: o e-mail já é de um cliente
  async update(id, data) { return (await http.put(`/reception/clients/${id}`, data)).data; },
  async sendCode(id) { return (await http.post(`/reception/clients/${id}/code`)).data; }, // -> { whatsapp, email, expiresInMinutes, resendAfterSeconds }
  async verify(id, code) { return (await http.post(`/reception/clients/${id}/verify`, { code })).data; },
  async couponPreview({ userId, code, serviceIds }) { return (await http.post('/reception/coupon', { userId, code, serviceIds })).data; },
  async book(body) { return (await http.post('/reception/appointments', body)).data; },
};

// Cupons de desconto (administrador).
export const couponsApi = {
  async list() { if (USE_MOCK) throw new Error('Cupons não estão disponíveis no modo simulado.'); return (await http.get('/admin/coupons')).data; },
  async create(data) { return (await http.post('/admin/coupons', data)).data; },
  async update(id, data) { return (await http.patch(`/admin/coupons/${id}`, data)).data; },
  async remove(id) { await http.delete(`/admin/coupons/${id}`); },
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
  // Horário de funcionamento (só no backend real: no modo simulado é fixo em data/shop.js).
  async schedule() { return USE_MOCK ? delay({ stepMinutes: SHOP.stepMinutes, week: SHOP.week, exceptions: [] }) : (await http.get('/admin/schedule')).data; },
  async saveWeek(days) {
    if (USE_MOCK) throw new Error('No modo simulado o horário não pode ser alterado.');
    return (await http.put('/admin/schedule/week', { days })).data; // -> { week, conflicts }
  },
  async saveException(date, data) {
    if (USE_MOCK) throw new Error('No modo simulado o horário não pode ser alterado.');
    return (await http.put(`/admin/schedule/exceptions/${date}`, data)).data; // -> { exception, conflicts }
  },
  async deleteException(date) {
    if (USE_MOCK) throw new Error('No modo simulado o horário não pode ser alterado.');
    return (await http.delete(`/admin/schedule/exceptions/${date}`)).data;
  },
};
