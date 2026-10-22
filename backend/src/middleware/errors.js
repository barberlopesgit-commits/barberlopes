import { ZodError } from 'zod';
import { HttpError } from '../lib/errors.js';

export const notFound = (req, res) => res.status(404).json({ message: 'Rota não encontrada.' });

export function errorHandler(err, req, res, next) {
  if (err instanceof HttpError) return res.status(err.status).json({ ...err.extra, message: err.message });
  if (err instanceof ZodError) {
    const i = err.issues[0];
    return res.status(400).json({ message: `Dados inválidos${i?.path?.length ? ` (${i.path.join('.')})` : ''}: ${i?.message}` });
  }
  if (err?.name === 'MulterError') return res.status(400).json({ message: err.code === 'LIMIT_FILE_SIZE' ? 'Imagem muito grande para este envio.' : 'Upload inválido.' });
  if (err?.type === 'entity.too.large') return res.status(413).json({ message: 'Requisição grande demais.' });
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ message: 'JSON inválido.' });
  console.error(err); // detalhes só no log do servidor
  res.status(500).json({ message: 'Erro interno. Tente novamente em instantes.' });
}
