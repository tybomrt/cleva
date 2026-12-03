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
