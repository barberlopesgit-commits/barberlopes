import { prisma } from '../db.js';
import { verifyToken } from '../lib/jwt.js';
import { HttpError } from '../lib/errors.js';

export async function requireAuth(req, res, next) {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
  if (!m) throw new HttpError(401, 'Faça login para continuar.');
  let payload;
  try { payload = verifyToken(m[1]); } catch { throw new HttpError(401, 'Sessão expirada. Entre novamente.'); }
  const user = await prisma.user.findUnique({ where: { id: payload.sub }, include: { barber: true } });
  // tokenVersion permite invalidar sessões antigas (troca de senha, "sair de todos os aparelhos")
  if (!user || user.tokenVersion !== payload.tv) throw new HttpError(401, 'Sessão expirada. Entre novamente.');
  req.user = user;
  next();
}

export function requireBarber(req, res, next) {
  if (req.user.role !== 'BARBER' || !req.user.barber) throw new HttpError(403, 'Acesso restrito a barbeiros.');
  req.barber = req.user.barber;
  next();
}

// Administrador é um perfil próprio (sem agenda). A checagem vale sempre no servidor, não só no menu do front.
export function requireAdmin(req, res, next) {
  if (req.user.role !== 'ADMIN') throw new HttpError(403, 'Acesso restrito ao administrador.');
  next();
}
