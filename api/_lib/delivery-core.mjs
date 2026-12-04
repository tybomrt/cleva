// Espace « Livraison » de /commande — règles pures, testées par tests/livraison.test.mjs.
// Le client demande un code (envoyé à l'e-mail de la commande), le tape, et reçoit un jeton valable 2 h qui lui permet
// de voir et modifier nom, adresse et téléphone de livraison, tant que la commande n'est pas envoyée.
// Ni le code ni le jeton ne sont stockés en clair : seulement leur empreinte.
import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto';
import { sameHash } from './order-core.mjs';

export const CODE_MINUTES = 15;
export const MAX_ATTEMPTS = 5;
export const MAX_SENDS = 3; // codes par commande et par heure
export const SESSION_HOURS = 2;
// Mêmes limites que cleva gestion (modules/commandes/limits.ts).
const MAX_NAME = 200, MAX_ADDRESS = 500, MAX_PHONE = 40;

export function newCode() { return String(randomInt(0, 1_000_000)).padStart(6, '0'); }
export function codeHash(number, code, key) {
  return createHmac('sha256', key).update('code-livraison|' + number + '|' + code).digest('hex');
}

// row : { code_hash, expires_at (ms), attempts } | null → 'ok' | 'faux' | 'expire' | 'bloque' | 'aucun'
export function checkCode(row, code, number, key, nowMs) {
  if (!row || !row.code_hash) return 'aucun';
  if (row.attempts >= MAX_ATTEMPTS) return 'bloque';
  if (nowMs > row.expires_at) return 'expire';
  const typed = String(code || '').replace(/\s/g, '');
  return /^\d{6}$/.test(typed) && sameHash(row.code_hash, codeHash(number, typed, key)) ? 'ok' : 'faux';
}

// Fenêtre d'envoi : { start (ms), sends } | null → { ok, window } (window : la fenêtre à enregistrer si ok).
export function sendAllowed(window, nowMs) {
  if (!window || nowMs - window.start >= 3600e3) return { ok: true, window: { start: nowMs, sends: 1 } };
  if (window.sends >= MAX_SENDS) return { ok: false };
  return { ok: true, window: { start: window.start, sends: window.sends + 1 } };
}

export function newSessionToken() { return randomBytes(32).toString('base64url'); }
export function sessionHash(token) { return createHash('sha256').update('livraison|' + token).digest('base64url'); }

// Saisie du client → { ok: true, d: { name, address, phone } } ou { ok: false }.
export function validateDelivery(b) {
  const x = b && typeof b === 'object' ? b : {};
  const name = typeof x.nom === 'string' ? x.nom.trim().replace(/\s+/g, ' ') : '';
  const address = typeof x.adresse === 'string'
    ? x.adresse.replace(/\r\n?/g, '\n').split('\n').map((l) => l.trim().replace(/\s+/g, ' ')).filter(Boolean).join('\n') : '';
  const phone = typeof x.telephone === 'string' ? x.telephone.trim().replace(/\s+/g, ' ') : '';
  // Pas de message ici : la page n'en affiche qu'un (« Nom et adresse obligatoires. ») et bloque longueurs et caractères
  // directement dans les champs.
  if (!name || !address || name.length > MAX_NAME || address.length > MAX_ADDRESS ||
      phone.length > MAX_PHONE || !/^[0-9+().\- ]*$/.test(phone)) return { ok: false };
  return { ok: true, d: { name, address, phone } };
}

// « camille@example.com » → « c•••••e@example.com » : on montre à qui le code est parti, sans tout dévoiler.
export function maskEmail(email) {
  const [user, domain] = String(email).trim().toLowerCase().split('@');
  if (!domain) return '';
  if (user.length <= 2) return user.charAt(0) + '•'.repeat(user.length - 1) + '@' + domain;
  return user.charAt(0) + '•'.repeat(user.length - 2) + user.charAt(user.length - 1) + '@' + domain;
}

// Ce que la page reçoit.
export function publicDelivery(order) {
  return {
    nom: order.name || '', adresse: order.address || '', telephone: order.phone || '',
    // Plus modifiable une fois la commande partie, annulée, ou son annulation demandée.
    modifiable: (order.status === 'TO_PREPARE' || order.status === 'PREPARING') && !order.cancel_requested_at,
    modifie_le: order.customer_edited_at || null,
  };
}

// Le mail du code (texte seul : lisible partout).
export function codeMail(code) {
  return {
    subject: 'Votre code cleva. : ' + code,
    text: 'Votre code : ' + code + '\n\nValable ' + CODE_MINUTES + ' minutes. Si vous n’avez rien demandé, ignorez ce mail.\n\nTybo, de cleva.\n',
  };
}
