import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { config } from './config.js';
import { prisma } from './db.js';
import { errorHandler, notFound } from './middleware/errors.js';
import { authRouter } from './routes/auth.js';
import { socialRouter } from './routes/social.js';
import { usersRouter } from './routes/users.js';
import { UPLOAD_DIR } from './services/storage.js';
import { appointmentsRouter } from './routes/appointments.js';
import { barberRouter } from './routes/barber.js';
import { adminRouter } from './routes/admin.js';
import { passwordRouter } from './routes/password.js';
import { mediaRouter } from './routes/media.js';
import { adminContentRouter, publicContentRouter } from './routes/content.js';
import { adminStoreRouter, storeRouter } from './routes/store.js';
import { adminOrdersRouter, customerOrdersRouter, webhookRouter } from './routes/orders.js';
import { adminRegistrationsRouter, customerRegistrationsRouter } from './routes/eventRegistrations.js';
import { adminVipRouter, vipRouter } from './routes/vip.js';
import { adminFinanceRouter, barberFinanceRouter } from './routes/finance.js';
import { adminManageRouter } from './routes/adminManage.js';
import { crmRouter } from './routes/crm.js';
import { receptionRouter } from './routes/reception.js';
import { adminCouponsRouter } from './routes/coupons.js';
import { serializeAsset } from './services/media.js';
import { publicBarber } from './lib/serialize.js';
import { byPriority } from './services/scheduling.js';
import { paymentsConfigured } from './services/paymentProvider.js';
import { publicSchedule } from './services/hours.js';

export const app = express();
app.disable('x-powered-by');
app.set('trust proxy', config.TRUST_PROXY); // >0 só se houver proxy confiável na frente (nginx, etc.)

app.use(helmet());
app.use(cors({ origin: config.FRONTEND_URL, methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], allowedHeaders: ['Content-Type', 'Authorization'], maxAge: 600 }));
app.use(express.json({ limit: '50kb' }));
app.use(cookieParser());

// Imagens: precisam poder ser exibidas pelo front (outra origem). O nome é aleatório e nunca muda de conteúdo: cache longo.
app.use('/uploads', (req, res, next) => { res.set('Cross-Origin-Resource-Policy', 'cross-origin'); next(); },
  express.static(UPLOAD_DIR, { index: false, dotfiles: 'deny', maxAge: '365d', immutable: true }));

app.get('/health', async (req, res) => { await prisma.$queryRaw`SELECT 1`; res.json({ ok: true }); });
// Diagnóstico do TRUST_PROXY em produção: devolve a quem chama o próprio IP, como o servidor o vê.
// Se não bater com o seu IP real (ex.: mostra um IP interno do provedor), ajuste TRUST_PROXY.
app.get('/health/ip', (req, res) => res.json({ ip: req.ip }));

const api = express.Router();
// Limite geral folgado: uma página do site faz ~8 chamadas e o Wi-Fi da barbearia junta vários clientes num IP só.
// Login, cadastro, agendamento, pagamento e upload têm limites próprios bem mais rígidos.
api.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 1500, standardHeaders: true, legacyHeaders: false, message: { message: 'Muitas requisições. Aguarde um pouco.' } }));

// Dados públicos da barbearia: o front lê daqui em vez de manter uma cópia fixa no código.
// Horário por dia da semana e exceções vêm do banco (editáveis no painel do admin).
api.get('/shop', async (req, res) => {
  const { week, exceptions } = await publicSchedule();
  res.json({
    name: config.SHOP_NAME, address: config.SHOP_ADDRESS, whatsapp: config.SHOP_WHATSAPP || null,
    onlinePayments: paymentsConfigured(), // sem Asaas: loja, VIP e eventos pagos só na barbearia
    bookingWindowDays: config.BOOKING_WINDOW_DAYS, timezone: config.TZ_SHOP, stepMinutes: config.SLOT_STEP_MINUTES,
    cancelLimitMinutes: config.CLIENT_CANCEL_MIN_MINUTES, // cliente cancela pelo site até esse prazo antes do horário
    week, exceptions,
  });
});
// Galeria pública: só fotos ativas, na ordem definida pelo admin. Lida a cada visita (sem republicar o site).
api.get('/gallery', async (req, res) => {
  const items = await prisma.galleryItem.findMany({ where: { active: true }, include: { asset: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
  // id do item (não o da imagem) vem por último para não ser sobrescrito
  res.set('Cache-Control', 'no-cache').json(items.map((g) => ({ ...serializeAsset(g.asset), id: g.id, alt: g.alt, kind: g.kind.toLowerCase() })));
});
api.get('/services', async (req, res) => {
  const list = await prisma.service.findMany({ where: { active: true }, orderBy: { sortOrder: 'asc' } });
  res.json(list.map((s) => ({ id: s.id, name: s.name, description: s.description, price: s.priceCents / 100, duration: s.duration, kids: s.kids, includes: s.includes })));
});
api.get('/barbers', async (req, res) => {
  const list = await prisma.barber.findMany({ where: { active: true }, orderBy: [{ priority: 'asc' }, { name: 'asc' }], include: { user: { select: { avatarUrl: true } } } });
  // Inclui quem não aparece no agendamento (online: false): os painéis usam esta lista para comissões e filtros.
  // O agendamento (site e recepção) usa as rotas da agenda, que já deixam ele de fora.
  res.json(list.sort(byPriority).map((b) => ({ ...publicBarber(b), online: b.onlineBooking })));
});
api.use('/', publicContentRouter); // GET /api/menu e /api/events
api.use('/', customerRegistrationsRouter); // inscrição em eventos (cliente logado)
api.use('/store', storeRouter); // loja: catálogo e carrinho
api.use('/store', customerOrdersRouter); // compra e pedidos do cliente
api.use('/webhooks', webhookRouter);
api.use('/vip', vipRouter);
api.use('/auth/password', passwordRouter);
api.use('/auth', authRouter);
api.use('/auth', socialRouter);
api.use('/users', usersRouter);
api.use('/barber', barberFinanceRouter); // /barber/commissions
api.use('/barber', barberRouter);
api.use('/admin', adminRouter);
api.use('/admin', mediaRouter);
api.use('/admin', adminContentRouter);
api.use('/admin', adminRegistrationsRouter);
api.use('/admin', adminStoreRouter);
api.use('/admin', adminOrdersRouter);
api.use('/admin', adminVipRouter);
api.use('/admin', adminFinanceRouter);
api.use('/admin', crmRouter);
api.use('/admin', adminManageRouter);
api.use('/admin', adminCouponsRouter);
api.use('/reception', receptionRouter); // balcão: administrador e barbeiros
api.use('/', appointmentsRouter);

app.use('/api', api);
app.use(notFound);
app.use(errorHandler);
