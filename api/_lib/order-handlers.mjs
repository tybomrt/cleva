// Fonction « Suivre ma commande » (api/commande.mjs et serveur local scripts/dev-server.mjs).
// POST { numero, email } → { status: 'ok', order } | { status: 'none' } | { status: 'wait' } (429)
// Mauvais e-mail, numéro inconnu ou mal formé : toujours la même réponse « none », pour ne rien révéler.
import { createRateLimiter } from './dossier-core.mjs';
import { send, readBody, clientIp } from './handlers.mjs';
import { normalizeOrderNumber, normalizeEmail, emailHash, sameHash, publicOrder } from './order-core.mjs';

// deps : { findOrder(number) → { number, email_hash, status, wedding_date, box_count } | null,
//          rateStore, ipHash(ip), emailKey() → string, now?() }
export function makeOrderHandler(deps) {
  const now = deps.now || Date.now;
  const limiter = createRateLimiter({ store: deps.rateStore, now });
  return async function handler(req, res) {
    if (req.method !== 'POST') return send(res, 405, { status: 'error' });
    try {
      const key = String(deps.emailKey() || '').trim(); // un retour à la ligne copié avec la clé ne doit rien casser
      if (!key) throw new Error('ORDER_EMAIL_KEY manquant');
      // Compteur séparé de celui de l'écran « Retrouver le dossier » (même table d'essais).
      if (!(await limiter.hit(deps.ipHash('commande|' + clientIp(req))))) return send(res, 429, { status: 'wait' });
      const b = await readBody(req);
      const number = normalizeOrderNumber(b.numero);
      const email = normalizeEmail(b.email);
      const row = number && email ? await deps.findOrder(number) : null;
      if (!row || !sameHash(row.email_hash, emailHash(email, key))) return send(res, 200, { status: 'none' });
      return send(res, 200, { status: 'ok', order: publicOrder(row) });
    } catch (e) {
      console.error('commande', e && e.message);
      return send(res, 500, { status: 'error' });
    }
  };
}
