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
import { usersRouter, UPLOAD_DIR } from './routes/users.js';
import { appointmentsRouter } from './routes/appointments.js';
import { barberRouter } from './routes/barber.js';

export const app = express();
app.disable('x-powered-by');
app.set('trust proxy', config.TRUST_PROXY); // >0 só se houver proxy confiável na frente (nginx, etc.)

app.use(helmet());
app.use(cors({ origin: config.FRONTEND_URL, methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], allowedHeaders: ['Content-Type', 'Authorization'], maxAge: 600 }));
app.use(express.json({ limit: '50kb' }));
app.use(cookieParser());

// Fotos de perfil: a imagem precisa poder ser exibida pelo front (outra origem).
app.use('/uploads', (req, res, next) => { res.set('Cross-Origin-Resource-Policy', 'cross-origin'); next(); },
  express.static(UPLOAD_DIR, { index: false, dotfiles: 'deny', maxAge: '7d' }));

app.get('/health', async (req, res) => { await prisma.$queryRaw`SELECT 1`; res.json({ ok: true }); });

const api = express.Router();
api.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false, message: { message: 'Muitas requisições. Aguarde um pouco.' } }));

api.get('/services', async (req, res) => {
  const list = await prisma.service.findMany({ where: { active: true }, orderBy: { sortOrder: 'asc' } });
  res.json(list.map((s) => ({ id: s.id, name: s.name, description: s.description, price: s.priceCents / 100, duration: s.duration })));
});
api.get('/barbers', async (req, res) => {
  const list = await prisma.barber.findMany({ where: { active: true }, orderBy: { name: 'asc' } });
  res.json(list.map((b) => ({ id: b.id, name: b.name, role: b.specialty })));
});
api.use('/auth', authRouter);
api.use('/auth', socialRouter);
api.use('/users', usersRouter);
api.use('/barber', barberRouter);
api.use('/', appointmentsRouter);

app.use('/api', api);
app.use(notFound);
app.use(errorHandler);
