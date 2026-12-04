// Erro de digitação no domínio dos e-mails mais comuns (ex.: "@gmail.co", "@gmial.com", "@hotmail.con").
// Devolve o e-mail corrigido, ou null quando o domínio está certo ou não é de um desses provedores.
// Mesma regra no site (frontend/src/services/emailTypo.js), para avisar antes de enviar.
const PROVIDERS = {
  gmail: ['gmail.com'], googlemail: ['googlemail.com'], hotmail: ['hotmail.com', 'hotmail.com.br'], outlook: ['outlook.com', 'outlook.com.br'],
  yahoo: ['yahoo.com.br', 'yahoo.com'], icloud: ['icloud.com'], live: ['live.com'], msn: ['msn.com'], bol: ['bol.com.br'], uol: ['uol.com.br'], terra: ['terra.com.br'],
};

const OTHERS = new Set(['mail', 'email', 'ymail', 'gmx', 'aol', 'zoho', 'proton', 'protonmail', 'rocketmail', 'yandex', 'me', 'mac']);

// Distância de edição com troca de letras vizinhas ("gmial" -> "gmail" = 1).
function distance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

export function emailTypo(email) {
  const at = String(email ?? '').trim().toLowerCase().lastIndexOf('@');
  if (at < 1) return null;
  const local = email.trim().toLowerCase().slice(0, at), domain = email.trim().toLowerCase().slice(at + 1);
  if (Object.values(PROVIDERS).flat().includes(domain)) return null;
  const label = domain.split('.')[0];
  if (OTHERS.has(label)) return null; // provedores de verdade parecidos com os de cima (mail.com, email.com...)
  // Nome curto (bol, uol, msn, live) só vale escrito certo; os maiores aceitam 1 letra errada (2 a partir de 6 letras).
  const name = PROVIDERS[label] ? label : Object.keys(PROVIDERS).find((p) => p.length >= 5 && distance(label, p) <= (p.length >= 6 ? 2 : 1));
  if (!name) return null;
  const valid = PROVIDERS[name];
  const fixed = (domain.endsWith('.br') && valid.find((d) => d.endsWith('.br'))) || valid.find((d) => !d.endsWith('.br')) || valid[0];
  return `${local}@${fixed}`;
}

export const emailTypoMessage = (suggestion) => `Confira o e-mail: você quis dizer ${suggestion}?`;
