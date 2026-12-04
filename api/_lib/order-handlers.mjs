// Fonction « Suivre ma commande » (api/commande.mjs et serveur local scripts/dev-server.mjs).
// Chaque appel s'identifie par { numero, email } ou { lien } (« CLV-….<jeton> » du lien de suivi, voir order-core.mjs),
// revérifiés à chaque fois. Puis, selon la demande :
//   (rien de plus)        → { status: 'ok', order, dossier } (dossier : null s'il n'est pas encore rempli)
//   dossier: {…}          → sauvegarde le dossier de jeu → { status: 'ok', order, dossier } | 'invalid' | 'locked'
//   'livraison-code'      → envoie un code à l'e-mail enregistré de la commande (jamais à un autre)
//                           → { status: 'ok', envoye_a } | 'trop-de-codes'
//   'livraison-verifier'  { code } → { status: 'ok', jeton, livraison } | 'code-faux' | 'code-expire' | 'code-bloque' | 'code-aucun'
//   'livraison'           { jeton } → { status: 'ok', livraison } | 'jeton'
//   'livraison-modifier'  { jeton, nom, adresse, telephone } → { status: 'ok', livraison } | 'jeton' | 'invalid' | 'envoyee'
//   'annuler'             { raison, precision? } → demande d'annulation (avant l'envoi seulement ; Tybo rembourse à la main dans Stripe) :
//                           enregistrée une fois, mail à Tybo + accusé de réception au client
//                           → { status: 'ok', order } | 'invalid' (raison absente ou inconnue) | 'envoyee' | 'annulee'
//   'retracter'           rétractation après l'envoi (14 jours après réception, CGV article 6), sans raison : enregistrée une
//                           fois, mêmes mails → { status: 'ok', order } | 'pas-envoyee' | 'annulee'
// Dans les deux cas, la base fait passer la commande en « Annulée » (le site n'a pas le droit de changer le statut).
// Sinon : { status: 'none' } (mauvais e-mail, numéro inconnu ou mal formé : toujours la même réponse) | 'wait' (429).
import { createRateLimiter } from './dossier-core.mjs';
import { send, readBody, clientIp } from './handlers.mjs';
import { normalizeOrderNumber, normalizeEmail, emailHash, sameHash, publicOrder, parseLink, linkToken, cancelReason } from './order-core.mjs';
import { validateClientDossier, parsePhotos, clientDossier } from './client-dossier.mjs';
import { todayParis } from './admin-core.mjs';
import {
  newCode, codeHash, checkCode, sendAllowed, newSessionToken, sessionHash, validateDelivery, maskEmail, publicDelivery,
  CODE_MINUTES, SESSION_HOURS,
} from './delivery-core.mjs';

const MAX_BODY = 600 * 1024; // 4 photos de ~10 ko en base64 : large marge
const ACTIONS = ['livraison-code', 'livraison-verifier', 'livraison', 'livraison-modifier', 'annuler', 'retracter'];
const ANNULEE = ['CANCELLED', 'REFUNDED'];

// deps : { findOrder(number) → { number, email, status, wedding_date, box_count, name, address, phone, customer_edited_at } | null,
//          findClientDossier(number), saveClientDossier(number, w, photos),
//          codeStore: { get(number) → { code_hash, expires_at, attempts, window } | null, put(number, row) },
//          sessionStore: { create(hash, number, expiresMs), find(hash, nowMs) → number | null },
//          updateDelivery(number, { name, address, phone }), sendCode(email, code),
//          requestCancel(number, raison, source = 'client' | 'retractation') → true si la demande vient d'être
//            enregistrée (false si déjà faite, ou mauvais statut : avant l'envoi pour 'client', après pour 'retractation'),
//          sendCancel(order, raison, source),
//          rateStore, ipHash(ip), emailKey() → string, now?() }
export function makeOrderHandler(deps) {
  const now = deps.now || Date.now;
  const limiter = createRateLimiter({ store: deps.rateStore, now });
  // Sauvegardes et livraison : compteur à part et plus large (un client peut enregistrer souvent).
  const actionLimiter = createRateLimiter({ store: deps.rateStore, now, limit: 30 });
  return async function handler(req, res) {
    if (req.method !== 'POST') return send(res, 405, { status: 'error' });
    try {
      const key = String(deps.emailKey() || '').trim(); // un retour à la ligne copié avec la clé ne doit rien casser
      if (!key) throw new Error('ORDER_EMAIL_KEY manquant');
      const b = await readBody(req, MAX_BODY);
      const action = ACTIONS.includes(b.action) ? b.action : null;
      const saving = b.dossier !== undefined;
      // Compteurs séparés de celui de l'écran « Retrouver le dossier » (même table d'essais).
      const ok = saving || action
        ? await actionLimiter.hit(deps.ipHash('commande-save|' + clientIp(req)))
        : await limiter.hit(deps.ipHash('commande|' + clientIp(req)));
      if (!ok) return send(res, 429, { status: 'wait' });

      // Identification : lien signé, ou numéro + e-mail (comparés par empreinte, à temps constant).
      const lien = b.lien !== undefined ? parseLink(b.lien) : null;
      let row = null;
      if (lien) {
        if (sameHash(lien.token, linkToken(lien.number, key))) row = await deps.findOrder(lien.number);
      } else {
        const number = normalizeOrderNumber(b.numero);
        const email = normalizeEmail(b.email);
        const found = number && email ? await deps.findOrder(number) : null;
        if (found && sameHash(emailHash(found.email, key), emailHash(email, key))) row = found;
      }
      if (!row) return send(res, 200, { status: 'none' });
      const number = row.number;
      const t = now();

      if (action === 'annuler') {
        if (row.status === 'SENT') return send(res, 200, { status: 'envoyee' });
        // Deuxième clic après une annulation réussie : même réponse que la première fois.
        if (ANNULEE.includes(row.status)) return send(res, 200, row.cancel_source === 'client' ? { status: 'ok', order: publicOrder(row) } : { status: 'annulee' });
        if (!row.cancel_requested_at) {
          const r = cancelReason(b.raison, b.precision);
          if (!r.ok) return send(res, 200, { status: 'invalid' });
          // Un seul mail même si le client clique deux fois (la base ne l'enregistre qu'une fois).
          if (await deps.requestCancel(number, r.text, 'client')) await deps.sendCancel(row, r.text, 'client');
        }
        return send(res, 200, { status: 'ok', order: publicOrder(await deps.findOrder(number)) });
      }
      if (action === 'retracter') {
        if (ANNULEE.includes(row.status)) return send(res, 200, row.cancel_source === 'retractation' ? { status: 'ok', order: publicOrder(row) } : { status: 'annulee' });
        if (row.status !== 'SENT') return send(res, 200, { status: 'pas-envoyee' });
        if (await deps.requestCancel(number, null, 'retractation')) await deps.sendCancel(row, 'Rétractation', 'retractation');
        return send(res, 200, { status: 'ok', order: publicOrder(await deps.findOrder(number)) });
      }
      if (action === 'livraison-code') {
        const prev = await deps.codeStore.get(number);
        const w = sendAllowed(prev && prev.window, t);
        if (!w.ok) return send(res, 200, { status: 'trop-de-codes' });
        const code = newCode();
        await deps.codeStore.put(number, { code_hash: codeHash(number, code, key), expires_at: t + CODE_MINUTES * 60e3, attempts: 0, window: w.window });
        await deps.sendCode(row.email, code);
        return send(res, 200, { status: 'ok', envoye_a: maskEmail(row.email) });
      }
      if (action === 'livraison-verifier') {
        const c = await deps.codeStore.get(number);
        const r = checkCode(c, b.code, number, key, t);
        if (r === 'faux') await deps.codeStore.put(number, { ...c, attempts: c.attempts + 1 });
        if (r !== 'ok') return send(res, 200, { status: 'code-' + r });
        await deps.codeStore.put(number, { ...c, code_hash: null }); // un code ne sert qu'une fois
        const jeton = newSessionToken();
        await deps.sessionStore.create(sessionHash(jeton), number, t + SESSION_HOURS * 3600e3);
        return send(res, 200, { status: 'ok', jeton, livraison: publicDelivery(row) });
      }
      if (action === 'livraison' || action === 'livraison-modifier') {
        const valid = typeof b.jeton === 'string' && b.jeton.length >= 32 &&
          (await deps.sessionStore.find(sessionHash(b.jeton), t)) === number;
        if (!valid) return send(res, 200, { status: 'jeton' });
        if (action === 'livraison') return send(res, 200, { status: 'ok', livraison: publicDelivery(row) });
        if (row.status === 'SENT') return send(res, 200, { status: 'envoyee' });
        if (!publicDelivery(row).modifiable) return send(res, 200, { status: 'annulee' });
        const v = validateDelivery(b);
        if (!v.ok) return send(res, 200, { status: 'invalid' });
        await deps.updateDelivery(number, v.d);
        return send(res, 200, { status: 'ok', livraison: publicDelivery(await deps.findOrder(number)) });
      }

      const today = todayParis(t);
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

// Formulaire de rétractation public (legal/retractation.html, api/retraction.mjs) : si le numéro et l'e-mail donnés sont
// ceux d'une commande envoyée, la rétractation est enregistrée (la commande passe en « Annulée » dans gestion).
// → true si elle vient de l'être ; false sinon (rien ne change : Tybo traite le mail à la main).
// deps : { findOrder, requestCancel, emailKey }
export function makeRetractionMatcher(deps) {
  return async function match({ numero, email }) {
    const key = String(deps.emailKey() || '').trim();
    const number = normalizeOrderNumber(numero);
    const mail = normalizeEmail(email);
    if (!key || !number || !mail) return false;
    const row = await deps.findOrder(number);
    if (!row || row.status !== 'SENT' || !sameHash(emailHash(row.email, key), emailHash(mail, key))) return false;
    return deps.requestCancel(number, null, 'retractation');
  };
}
