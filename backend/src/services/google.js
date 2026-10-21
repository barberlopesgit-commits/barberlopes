import { prisma } from '../db.js';
import { config } from '../config.js';
import { decrypt, encrypt } from '../lib/crypto.js';
import { fromMin, longDate } from '../lib/time.js';
import { serviceNames } from '../lib/serialize.js';
import { nationalPhone } from '../lib/phone.js';

const REDIRECT = `${config.API_PUBLIC_URL}/api/barber/google/callback`;
const SCOPE = 'openid email https://www.googleapis.com/auth/calendar.events';
export const googleConfigured = () => !!(config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET);

export function authUrl(state) {
  const p = new URLSearchParams({
    client_id: config.GOOGLE_CLIENT_ID, redirect_uri: REDIRECT, response_type: 'code', scope: SCOPE,
    access_type: 'offline', prompt: 'consent', state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

const tokenCall = async (params) => {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: config.GOOGLE_CLIENT_ID, client_secret: config.GOOGLE_CLIENT_SECRET, ...params }),
    signal: AbortSignal.timeout(10000),
  });
  return { ok: r.ok, data: await r.json().catch(() => ({})) };
};

export async function exchangeCode(code) {
  const { ok, data } = await tokenCall({ code, redirect_uri: REDIRECT, grant_type: 'authorization_code' });
  if (!ok || !data.refresh_token) throw new Error('Google não devolveu autorização offline');
  const email = JSON.parse(Buffer.from(data.id_token.split('.')[1], 'base64url').toString()).email;
  return { refreshToken: data.refresh_token, email };
}

const cache = new Map(); // barberId -> { token, exp }
async function accessToken(barber) {
  const hit = cache.get(barber.id);
  if (hit && hit.exp > Date.now() + 30000) return hit.token;
  const { ok, data } = await tokenCall({ refresh_token: decrypt(barber.googleRefreshTokenEnc), grant_type: 'refresh_token' });
  if (!ok) {
    if (data.error === 'invalid_grant') await prisma.barber.update({ where: { id: barber.id }, data: { googleRefreshTokenEnc: null, googleEmail: null } }); // barbeiro revogou o acesso
    throw new Error(`Falha ao renovar token do Google (${data.error || 'erro'})`);
  }
  cache.set(barber.id, { token: data.access_token, exp: Date.now() + data.expires_in * 1000 });
  return data.access_token;
}

const EVENTS = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
const end = (a) => `${a.date}T${fromMin(a.endMin)}:00`;

export async function syncCreate(a) {
  if (!a.barber.googleRefreshTokenEnc) return;
  const token = await accessToken(a.barber);
  const r = await fetch(EVENTS, {
    method: 'POST', signal: AbortSignal.timeout(10000),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      summary: `${serviceNames(a)} - ${a.user.name}`,
      description: `Cliente: ${a.user.name}\nCelular: ${nationalPhone(a.user.phone) || '-'}\nServiços: ${serviceNames(a)}\nDia: ${longDate(a.date)}\nHora: ${a.time} às ${fromMin(a.endMin)}`,
      location: config.SHOP_ADDRESS || undefined,
      start: { dateTime: `${a.date}T${a.time}:00`, timeZone: config.TZ_SHOP },
      end: { dateTime: end(a), timeZone: config.TZ_SHOP },
      reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 30 }] },
    }),
  });
  if (!r.ok) throw new Error(`Google Calendar respondeu ${r.status}`);
  const { id } = await r.json();
  await prisma.appointment.update({ where: { id: a.id }, data: { googleEventId: id } });
}

export async function syncDelete(a) {
  if (!a.googleEventId || !a.barber.googleRefreshTokenEnc) return;
  const token = await accessToken(a.barber);
  const r = await fetch(`${EVENTS}/${encodeURIComponent(a.googleEventId)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000) });
  if (!r.ok && r.status !== 404 && r.status !== 410) throw new Error(`Google Calendar respondeu ${r.status}`);
  await prisma.appointment.update({ where: { id: a.id }, data: { googleEventId: null } });
}

export async function saveConnection(barberId, { refreshToken, email }) {
  await prisma.barber.update({ where: { id: barberId }, data: { googleRefreshTokenEnc: encrypt(refreshToken), googleEmail: email } });
  cache.delete(barberId);
}

export async function disconnect(barber) {
  if (barber.googleRefreshTokenEnc) {
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(decrypt(barber.googleRefreshTokenEnc))}`, { method: 'POST', signal: AbortSignal.timeout(10000) }).catch(() => {});
  }
  await prisma.barber.update({ where: { id: barber.id }, data: { googleRefreshTokenEnc: null, googleEmail: null } });
  cache.delete(barber.id);
}
