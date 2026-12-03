// Page « Suivre ma commande » : règles pures (testées par tests/commande.test.mjs).
// Le numéro vient de cleva gestion (« CLV-2607G68J ») ; l'e-mail n'est jamais stocké en clair,
// seulement son empreinte HMAC, calculée à l'identique par cleva gestion (modules/commandes/mirror.ts).
import { createHmac, timingSafeEqual } from 'node:crypto';

// CLV, année et mois, lettre, deux chiffres, lettre (sans I ni O).
const NUMBER_RE = /^CLV-\d{2}(0[1-9]|1[0-2])[A-HJ-NP-Z]\d{2}[A-HJ-NP-Z]$/;

// Tolère minuscules, espaces, tirets, et l'absence de « CLV ». Rend null si ce n'est pas un numéro.
export function normalizeOrderNumber(input) {
  if (typeof input !== 'string') return null;
  const code = input.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^CLV/, '');
  const number = 'CLV-' + code;
  return NUMBER_RE.test(number) ? number : null;
}

export function normalizeEmail(input) {
  return typeof input === 'string' ? input.trim().toLowerCase() : '';
}

export function emailHash(email, key) {
  return createHmac('sha256', key).update(normalizeEmail(email)).digest('hex');
}

export function sameHash(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

// Ce que la page reçoit : jamais l'empreinte.
export function publicOrder(row) {
  return { number: row.number, status: row.status, wedding_date: row.wedding_date || null, box_count: row.box_count };
}

// Lien de suivi envoyé par mail : cleva-games.fr/commande#CLV-2607G68J.<jeton>. Le jeton signe le numéro avec
// ORDER_EMAIL_KEY (calculé à l'identique par cleva gestion, modules/commandes/mirror.ts) : il vaut le numéro + l'e-mail.
// Placé après « # », il n'est jamais envoyé au serveur ni à la mesure d'audience par le navigateur ; la page le lit et
// l'envoie elle-même dans le corps de la requête.
export function linkToken(number, key) {
  return createHmac('sha256', key).update('lien-suivi|' + number).digest('base64url').slice(0, 22); // 132 bits
}

// « #CLV-2607G68J.<jeton> » → { number, token } ou null.
export function parseLink(input) {
  if (typeof input !== 'string') return null;
  const m = input.trim().replace(/^#/, '').match(/^([A-Za-z0-9-]+)\.([A-Za-z0-9_-]{22})$/);
  if (!m) return null;
  const number = normalizeOrderNumber(m[1]);
  return number ? { number, token: m[2] } : null;
}
