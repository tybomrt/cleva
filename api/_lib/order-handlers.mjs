// Fonction « Suivre ma commande » (api/commande.mjs et serveur local scripts/dev-server.mjs).
// POST { numero, email } ou { lien }         → { status: 'ok', order, dossier } (dossier : null s'il n'est pas encore rempli)
// POST { numero, email, dossier, photos }   → sauvegarde le dossier de jeu → { status: 'ok', order, dossier }
//                                             | { status: 'invalid', error } | { status: 'locked' } (mariage passé)
// { lien } = « CLV-….<jeton> » du lien de suivi envoyé par mail (voir order-core.mjs), à la place de numéro + e-mail.
// Sinon : { status: 'none' } | { status: 'wait' } (429). Numéro et e-mail sont revérifiés à chaque appel.
// Mauvais e-mail, numéro inconnu ou mal formé : toujours la même réponse « none », pour ne rien révéler.
import { createRateLimiter } from './dossier-core.mjs';
import { send, readBody, clientIp } from './handlers.mjs';
import { normalizeOrderNumber, normalizeEmail, emailHash, sameHash, publicOrder, parseLink, linkToken } from './order-core.mjs';
import { validateClientDossier, parsePhotos, clientDossier } from './client-dossier.mjs';
import { todayParis } from './admin-core.mjs';

const MAX_BODY = 600 * 1024; // 4 photos de ~10 ko en base64 : large marge

// deps : { findOrder(number) → { number, email_hash, status, wedding_date, box_count } | null,
//          findClientDossier(number) → { row, photos: { rôle: Buffer } } | null,
//          saveClientDossier(number, w, photos),
//          rateStore, ipHash(ip), emailKey() → string, now?() }
export function makeOrderHandler(deps) {
  const now = deps.now || Date.now;
  const limiter = createRateLimiter({ store: deps.rateStore, now });
  // Sauvegardes : compteur à part et plus large (un client peut sauvegarder souvent).
  const saveLimiter = createRateLimiter({ store: deps.rateStore, now, limit: 30 });
  return async function handler(req, res) {
    if (req.method !== 'POST') return send(res, 405, { status: 'error' });
    try {
      const key = String(deps.emailKey() || '').trim(); // un retour à la ligne copié avec la clé ne doit rien casser
      if (!key) throw new Error('ORDER_EMAIL_KEY manquant');
      const b = await readBody(req, MAX_BODY);
      const saving = b.dossier !== undefined;
      // Compteurs séparés de celui de l'écran « Retrouver le dossier » (même table d'essais).
      const ok = saving
        ? await saveLimiter.hit(deps.ipHash('commande-save|' + clientIp(req)))
        : await limiter.hit(deps.ipHash('commande|' + clientIp(req)));
      if (!ok) return send(res, 429, { status: 'wait' });
      const lien = b.lien !== undefined ? parseLink(b.lien) : null;
      let row = null;
      if (lien) {
        if (sameHash(lien.token, linkToken(lien.number, key))) row = await deps.findOrder(lien.number);
      } else {
        const number = normalizeOrderNumber(b.numero);
        const email = normalizeEmail(b.email);
        const found = number && email ? await deps.findOrder(number) : null;
        if (found && sameHash(found.email_hash, emailHash(email, key))) row = found;
      }
      if (!row) return send(res, 200, { status: 'none' });
      const number = row.number;
      const today = todayParis(now());
      let found = await deps.findClientDossier(number);
      if (saving) {
        if (found && clientDossier(found.row, {}, today).locked) return send(res, 200, { status: 'locked' });
        const v = validateClientDossier(b.dossier, today);
        if (!v.ok) return send(res, 200, { status: 'invalid', error: v.error });
        const p = parsePhotos(b.photos);
        if (!p.ok) return send(res, 200, { status: 'invalid', error: 'Une photo n’a pas pu être enregistrée. Essayez de la choisir à nouveau.' });
        await deps.saveClientDossier(number, v.w, p.photos);
        found = await deps.findClientDossier(number);
      }
      return send(res, 200, {
        status: 'ok', order: publicOrder(row), dossier: found ? clientDossier(found.row, found.photos, today) : null,
      });
    } catch (e) {
      console.error('commande', e && e.message);
      return send(res, 500, { status: 'error' });
    }
  };
}
