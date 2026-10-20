import jwt from 'jsonwebtoken';
import { config } from '../config.js';

const base = { algorithm: 'HS256', issuer: 'barbearia-api' };
export const signToken = (user) =>
  jwt.sign({ tv: user.tokenVersion }, config.JWT_SECRET, { ...base, audience: 'barbearia-web', subject: user.id, expiresIn: config.JWT_EXPIRES_IN });
export const verifyToken = (t) =>
  jwt.verify(t, config.JWT_SECRET, { algorithms: ['HS256'], issuer: 'barbearia-api', audience: 'barbearia-web' });

// "state" dos fluxos OAuth: assinado, de curta duração e com finalidade própria (não serve como token de login).
export const signState = (payload, purpose) => jwt.sign(payload, config.JWT_SECRET, { ...base, audience: purpose, expiresIn: '10m' });
export const verifyState = (t, purpose) =>
  jwt.verify(t, config.JWT_SECRET, { algorithms: ['HS256'], issuer: 'barbearia-api', audience: purpose });
