// Tests du bouton « Annuler la commande » de /commande : une demande d'annulation (Tybo rembourse à la main dans Stripe).
// Lancer : npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeOrderHandler, makeRetractionMatcher } from '../api/_lib/order-handlers.mjs';
import { linkToken, publicOrder } from '../api/_lib/order-core.mjs';
import { publicDelivery } from '../api/_lib/delivery-core.mjs';
import { memoryStore } from '../api/_lib/dossier-core.mjs';

const KEY = 'cle-de-test';
const T0 = Date.parse('2026-12-04T10:00:00Z');

// Comme la base : la demande n'est enregistrée qu'une fois (avant l'envoi pour une annulation, après pour une
// rétractation), et la commande passe alors d'elle-même en « Annulée » (règle de la base, voir cleva gestion).
function fakeRequestCancel(order) {
  return async (n, reason, source = 'client') => {
    const allowed = source === 'retractation' ? ['SENT'] : ['TO_PREPARE', 'PREPARING'];
    if (order.cancel_requested_at || !allowed.includes(order.status)) return false;
    order.cancel_requested_at = new Date(T0).toISOString();
    order.cancel_reason = reason;
    order.cancel_source = source;
    order.status = 'CANCELLED';
    return true;
  };
}

function env(status = 'PREPARING', cancel = null) {
  const order = { number: 'CLV-2607G68J', email: 'Camille@Example.com', status, wedding_date: '2027-06-12', box_count: 8,
    name: 'Camille Exemple', address: '1 rue Inventée', phone: '', customer_edited_at: null, cancel_requested_at: cancel };
  const mails = [];
  const h = makeOrderHandler({
    findOrder: async (n) => (n === order.number ? { ...order } : null),
    findClientDossier: async () => null,
    saveClientDossier: async () => {},
    requestCancel: fakeRequestCancel(order),
    sendCancel: async (o, reason, source) => { mails.push(o.number + ' | ' + reason + (source === 'retractation' ? ' | rétractation' : '')); },
    rateStore: memoryStore(),
    ipHash: (ip) => 'h:' + ip,
    emailKey: () => KEY,
    now: () => T0,
  });
  const call = async (body) => {
    const r = { statusCode: 0, headers: {}, body: '' };
    r.setHeader = (k, v) => { r.headers[k.toLowerCase()] = v; };
    r.end = (b) => { r.body = String(b); };
    await h({ method: 'POST', body, headers: { 'x-forwarded-for': '1.2.3.4' } }, r);
    return JSON.parse(r.body);
  };
  return { order, mails, call };
}
const AUTH = { numero: 'CLV-2607G68J', email: 'camille@example.com' };
const RAISON = { raison: 'annule' };
const LIEN = { lien: 'CLV-2607G68J.' + linkToken('CLV-2607G68J', KEY) };

test('la commande affichée dit si une annulation a été demandée', async () => {
  const e = env('PREPARING', '2026-12-03T09:00:00.000Z');
  const r = await e.call(AUTH);
  assert.equal(r.order.annulation_demandee, '2026-12-03T09:00:00.000Z');
  assert.equal((await env().call(AUTH)).order.annulation_demandee, null);
});

test('annuler avant l’envoi : demande enregistrée, mails partis, commande renvoyée à jour', async () => {
  for (const status of ['TO_PREPARE', 'PREPARING']) {
    const e = env(status);
    const r = await e.call({ ...AUTH, action: 'annuler', ...RAISON });
    assert.equal(r.status, 'ok', status);
    assert.equal(r.order.annulation_demandee, new Date(T0).toISOString());
    assert.deepEqual(e.mails, ['CLV-2607G68J | Le mariage est annulé']);
    assert.equal(e.order.cancel_reason, 'Le mariage est annulé');
  }
});

test('annuler avec le lien de suivi fonctionne aussi', async () => {
  const e = env();
  assert.equal((await e.call({ ...LIEN, action: 'annuler', ...RAISON })).status, 'ok');
  assert.equal(e.mails.length, 1);
});

test('annuler deux fois : un seul mail, même réponse', async () => {
  const e = env();
  await e.call({ ...AUTH, action: 'annuler', ...RAISON });
  const r = await e.call({ ...AUTH, action: 'annuler', ...RAISON });
  assert.equal(r.status, 'ok');
  assert.equal(e.mails.length, 1);
});

test('commande envoyée, annulée ou remboursée : pas d’annulation possible, aucun mail', async () => {
  const refunded = env('REFUNDED');
  assert.equal((await refunded.call({ ...AUTH, action: 'annuler', ...RAISON })).status, 'annulee');
  assert.equal(refunded.mails.length, 0);
  const sent = env('SENT');
  assert.equal((await sent.call({ ...AUTH, action: 'annuler', ...RAISON })).status, 'envoyee');
  const cancelled = env('CANCELLED');
  assert.equal((await cancelled.call({ ...AUTH, action: 'annuler', ...RAISON })).status, 'annulee');
  assert.equal(sent.mails.length + cancelled.mails.length, 0);
  assert.equal(sent.order.cancel_requested_at, null);
});

test('mauvais e-mail : rien n’est annulé', async () => {
  const e = env();
  assert.equal((await e.call({ ...AUTH, email: 'autre@example.com', action: 'annuler', ...RAISON })).status, 'none');
  assert.equal(e.order.cancel_requested_at, null);
});

test('adresse plus modifiable une fois l’annulation demandée ou la commande annulée', () => {
  const base = { name: 'A', address: 'B', phone: '', customer_edited_at: null };
  assert.equal(publicDelivery({ ...base, status: 'PREPARING', cancel_requested_at: null }).modifiable, true);
  assert.equal(publicDelivery({ ...base, status: 'PREPARING', cancel_requested_at: '2026-12-03T09:00:00.000Z' }).modifiable, false);
  assert.equal(publicDelivery({ ...base, status: 'CANCELLED', cancel_requested_at: null }).modifiable, false);
  assert.equal(publicDelivery({ ...base, status: 'REFUNDED', cancel_requested_at: null }).modifiable, false);
});

test('raison obligatoire, parmi les 5 proposées : sinon rien n’est annulé', async () => {
  for (const raison of [undefined, '', 'nimportequoi', 42]) {
    const e = env();
    assert.equal((await e.call({ ...AUTH, action: 'annuler', raison })).status, 'invalid', String(raison));
    assert.equal(e.order.cancel_requested_at, null);
    assert.equal(e.mails.length, 0);
  }
});

test('les 5 raisons, et la précision gardée seulement pour « Autre »', async () => {
  const attendu = {
    annule: 'Le mariage est annulé', reporte: 'Le mariage est reporté', boites: 'Le nombre de boîtes n’est pas le bon',
    interet: 'Le produit ne m’intéresse plus', autre: 'Autre',
  };
  for (const [raison, texte] of Object.entries(attendu)) {
    const e = env();
    await e.call({ ...AUTH, action: 'annuler', raison, precision: raison === 'autre' ? '' : 'ignoré' });
    assert.equal(e.order.cancel_reason, texte, raison);
  }
  const e = env();
  await e.call({ ...AUTH, action: 'annuler', raison: 'autre', precision: '  Trouvé  moins cher\n ailleurs ' });
  assert.equal(e.order.cancel_reason, 'Autre : Trouvé moins cher ailleurs');
});

test('précision trop longue (plus de 500 caractères) → refusée', async () => {
  const e = env();
  assert.equal((await e.call({ ...AUTH, action: 'annuler', raison: 'autre', precision: 'x'.repeat(501) })).status, 'invalid');
  assert.equal(e.order.cancel_requested_at, null);
});

test('la page reçoit la date de commande (pour la frise)', () => {
  const o = publicOrder({ number: 'CLV-2607G68J', status: 'PREPARING', wedding_date: null, box_count: 8, ordered_at: '2026-11-28T13:32:00Z' });
  assert.equal(o.ordered_at, '2026-11-28T13:32:00Z');
  assert.equal(publicOrder({ number: 'CLV-2607G68J', status: 'PREPARING', box_count: 8 }).ordered_at, null);
});

test('annuler : la commande renvoyée est « Annulée » (la base l’y fait passer)', async () => {
  const e = env();
  const r = await e.call({ ...AUTH, action: 'annuler', ...RAISON });
  assert.equal(r.order.status, 'CANCELLED');
  assert.equal(r.order.annulation_origine, 'client');
});

test('la page reçoit l’origine de l’annulation et la date du remboursement', () => {
  const base = { number: 'CLV-2607G68J', box_count: 8 };
  const o = publicOrder({ ...base, status: 'REFUNDED', cancel_source: 'retractation', refunded_at: '2026-12-20T10:00:00Z' });
  assert.equal(o.annulation_origine, 'retractation');
  assert.equal(o.rembourse_le, '2026-12-20T10:00:00Z');
  const p = publicOrder({ ...base, status: 'PREPARING' });
  assert.equal(p.annulation_origine, null);
  assert.equal(p.rembourse_le, null);
});

test('se rétracter après l’envoi : enregistré, mails partis, commande « Annulée »', async () => {
  const e = env('SENT');
  const r = await e.call({ ...AUTH, action: 'retracter' });
  assert.equal(r.status, 'ok');
  assert.equal(r.order.status, 'CANCELLED');
  assert.equal(r.order.annulation_origine, 'retractation');
  assert.deepEqual(e.mails, ['CLV-2607G68J | Rétractation | rétractation']);
  // Deux clics : un seul mail.
  await e.call({ ...AUTH, action: 'retracter' });
  assert.equal(e.mails.length, 1);
});

test('se rétracter avant l’envoi ou après une annulation : refusé, aucun mail', async () => {
  for (const [status, attendu] of [['PREPARING', 'pas-envoyee'], ['TO_PREPARE', 'pas-envoyee'], ['CANCELLED', 'annulee'], ['REFUNDED', 'annulee']]) {
    const e = env(status);
    assert.equal((await e.call({ ...AUTH, action: 'retracter' })).status, attendu, status);
    assert.equal(e.mails.length, 0);
  }
});

test('formulaire de rétractation public : numéro + e-mail de la commande → passée en « Annulée »', async () => {
  const order = { number: 'CLV-2607G68J', email: 'Camille@Example.com', status: 'SENT', cancel_requested_at: null };
  const match = makeRetractionMatcher({
    findOrder: async (n) => (n === order.number ? { ...order } : null),
    requestCancel: fakeRequestCancel(order),
    emailKey: () => KEY,
  });
  assert.equal(await match({ numero: 'clv 2607g68j', email: 'autre@example.com' }), false);
  assert.equal(await match({ numero: 'CLV-2607G68K', email: 'camille@example.com' }), false);
  assert.equal(await match({ numero: '', email: 'camille@example.com' }), false);
  assert.equal(order.status, 'SENT');
  assert.equal(await match({ numero: 'clv 2607g68j', email: ' camille@example.com ' }), true);
  assert.equal(order.status, 'CANCELLED');
  assert.equal(order.cancel_source, 'retractation');
  assert.equal(await match({ numero: 'CLV-2607G68J', email: 'camille@example.com' }), false); // déjà fait
});

test('formulaire de rétractation public : commande pas encore envoyée → rien ne change (Tybo traite le mail)', async () => {
  const order = { number: 'CLV-2607G68J', email: 'camille@example.com', status: 'PREPARING', cancel_requested_at: null };
  const match = makeRetractionMatcher({
    findOrder: async () => ({ ...order }), requestCancel: fakeRequestCancel(order), emailKey: () => KEY,
  });
  assert.equal(await match({ numero: 'CLV-2607G68J', email: 'camille@example.com' }), false);
  assert.equal(order.status, 'PREPARING');
});
