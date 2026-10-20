import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import { prisma } from '../db.js';
import { config, isProd } from '../config.js';
import { signState, signToken, verifyState } from '../lib/jwt.js';

export const socialRouter = Router();

const providers = {
  google: {
    id: config.GOOGLE_CLIENT_ID, secret: config.GOOGLE_CLIENT_SECRET, scope: 'openid email profile',
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth', tokenUrl: 'https://oauth2.googleapis.com/token',
    async profile(token) {
      const p = await getJson('https://openidconnect.googleapis.com/v1/userinfo', token);
      return { id: p.sub, email: p.email, verified: p.email_verified === true, name: p.name, avatar: p.picture };
    },
  },
  github: {
    id: config.GITHUB_CLIENT_ID, secret: config.GITHUB_CLIENT_SECRET, scope: 'read:user user:email',
    authUrl: 'https://github.com/login/oauth/authorize', tokenUrl: 'https://github.com/login/oauth/access_token',
    async profile(token) {
      const p = await getJson('https://api.github.com/user', token);
      const emails = await getJson('https://api.github.com/user/emails', token);
      const main = emails.find((e) => e.primary && e.verified);
      return { id: String(p.id), email: main?.email, verified: !!main, name: p.name || p.login, avatar: p.avatar_url };
    },
  },
  facebook: {
    id: config.FACEBOOK_CLIENT_ID, secret: config.FACEBOOK_CLIENT_SECRET, scope: 'email,public_profile',
    authUrl: 'https://www.facebook.com/v19.0/dialog/oauth', tokenUrl: 'https://graph.facebook.com/v19.0/oauth/access_token',
    async profile(token) {
      const p = await getJson('https://graph.facebook.com/me?fields=id,name,email', token);
      return { id: p.id, email: p.email, verified: false, name: p.name }; // Facebook não garante e-mail verificado
    },
  },
};

async function getJson(url, token) {
  const r = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'User-Agent': 'barbearia-api' }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`${url} respondeu ${r.status}`);
  return r.json();
}

const redirectUri = (name) => `${config.API_PUBLIC_URL}/api/auth/${name}/callback`;
const fail = (res, msg) => res.redirect(`${config.FRONTEND_URL}/login?error=${encodeURIComponent(msg)}`);
const cookieOpts = { httpOnly: true, sameSite: 'lax', secure: isProd, path: '/api/auth' };

socialRouter.get('/:provider', (req, res) => {
  const p = providers[req.params.provider];
  if (!p) return res.status(404).json({ message: 'Provedor desconhecido.' });
  if (!p.id || !p.secret) return fail(res, 'Login social ainda não configurado neste servidor.');
  const nonce = randomBytes(16).toString('hex'); // amarra o fluxo a este navegador (anti login-CSRF)
  res.cookie('oauth_n', nonce, { ...cookieOpts, maxAge: 10 * 60 * 1000 });
  const q = new URLSearchParams({
    client_id: p.id, redirect_uri: redirectUri(req.params.provider), response_type: 'code', scope: p.scope,
    state: signState({ n: nonce, p: req.params.provider }, 'oauth-login'),
  });
  res.redirect(`${p.authUrl}?${q}`);
});

socialRouter.get('/:provider/callback', async (req, res) => {
  const name = req.params.provider;
  const p = providers[name];
  if (!p) return res.status(404).end();
  try {
    if (req.query.error) return fail(res, 'Login cancelado.');
    const st = verifyState(String(req.query.state || ''), 'oauth-login');
    if (st.p !== name || !req.cookies?.oauth_n || st.n !== req.cookies.oauth_n) throw new Error('state inválido');
    res.clearCookie('oauth_n', cookieOpts);

    const t = await fetch(p.tokenUrl, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ client_id: p.id, client_secret: p.secret, code: String(req.query.code), redirect_uri: redirectUri(name), grant_type: 'authorization_code' }),
      signal: AbortSignal.timeout(10000),
    });
    const tok = await t.json();
    if (!t.ok || !tok.access_token) throw new Error('troca de código falhou');

    const prof = await p.profile(tok.access_token);
    if (!prof.id || !prof.email) return fail(res, `Seu ${name} não compartilhou um e-mail. Use e-mail e senha.`);
    const email = prof.email.toLowerCase();

    let user;
    const link = await prisma.socialAccount.findUnique({ where: { provider_providerId: { provider: name, providerId: prof.id } }, include: { user: { include: { barber: true } } } });
    if (link) user = link.user;
    else {
      const existing = await prisma.user.findUnique({ where: { email }, include: { barber: true } });
      if (existing && !prof.verified) return fail(res, 'Já existe uma conta com este e-mail. Entre com a senha ou com o provedor original.');
      if (existing) {
        // Se a conta antiga nunca teve o e-mail verificado, quem criou pode não ser o dono do e-mail:
        // removemos a senha e derrubamos sessões antigas para impedir "pré-sequestro" da conta.
        const data = existing.emailVerified ? {} : { emailVerified: true, passwordHash: null, tokenVersion: { increment: 1 } };
        user = await prisma.user.update({ where: { id: existing.id }, data, include: { barber: true } });
      } else {
        user = await prisma.user.create({
          data: { name: (prof.name || email.split('@')[0]).slice(0, 80), email, emailVerified: prof.verified, avatarUrl: prof.avatar?.startsWith('https://') ? prof.avatar : null },
          include: { barber: true },
        });
      }
      await prisma.socialAccount.create({ data: { provider: name, providerId: prof.id, userId: user.id } });
    }
    // Token no fragmento (#) da URL: não vai para logs de servidor nem para o header Referer.
    res.redirect(`${config.FRONTEND_URL}/auth/callback#token=${signToken(user)}`);
  } catch (e) {
    console.error('[social]', name, e.message);
    fail(res, `Não foi possível entrar com ${name}. Tente novamente.`);
  }
});
