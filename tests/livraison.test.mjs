// Tests de l'espace « Livraison » de /commande : code par mail, puis voir et modifier nom, adresse, téléphone.
// Lancer : npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codeHash, checkCode, sendAllowed, validateDelivery, maskEmail, MAX_SENDS } from '../api/_lib/delivery-core.mjs';
import { makeOrderHandler } from '../api/_lib/order-handlers.mjs';
import { linkToken } from '../api/_lib/order-core.mjs';
import { memoryStore } from '../api/_lib/dossier-core.mjs';

const KEY = 'cle-de-test';
const T0 = Date.parse('2026-12-04T10:00:00Z');

test('code : bon code accepté, mauvais refusé, expiré après 15 min, bloqué après 5 erreurs', () => {
  const row = { code_hash: codeHash('CLV-2607G68J', '123456', KEY), expires_at: T0 + 15 * 60e3, attempts: 0 };
  assert.equal(checkCode(row, '123456', 'CLV-2607G68J', KEY, T0), 'ok');
  assert.equal(checkCode(row, ' 123 456 ', 'CLV-2607G68J', KEY, T0), 'ok'); // espaces tolérés
  assert.equal(checkCode(row, '654321', 'CLV-2607G68J', KEY, T0), 'faux');
  assert.equal(checkCode(row, '123456', 'CLV-2608K17T', KEY, T0), 'faux'); // code d'une autre commande
  assert.equal(checkCode(row, '123456', 'CLV-2607G68J', KEY, T0 + 16 * 60e3), 'expire');
  assert.equal(checkCode({ ...row, attempts: 5 }, '123456', 'CLV-2607G68J', KEY, T0), 'bloque');
  assert.equal(checkCode(null, '123456', 'CLV-2607G68J', KEY, T0), 'aucun');
});

test('envois : 3 par heure au plus, puis de nouveau possible', () => {
  let row = null;
  for (let i = 0; i < MAX_SENDS; i++) {
    const r = sendAllowed(row, T0 + i * 60e3);
    assert.equal(r.ok, true);
    row = r.window;
  }
  assert.equal(sendAllowed(row, T0 + 10 * 60e3).ok, false);
  assert.equal(sendAllowed(row, T0 + 61 * 60e3).ok, true);
});

test('livraison : nom et adresse obligatoires, téléphone facultatif, longueurs limitées', () => {
  const ok = validateDelivery({ nom: '  Camille Exemple ', adresse: ' 1 rue Inventée\r\n00000 Ville-Test ', telephone: '06 00 00 00 00' });
  assert.deepEqual(ok, { ok: true, d: { name: 'Camille Exemple', address: '1 rue Inventée\n00000 Ville-Test', phone: '06 00 00 00 00' } });
  assert.equal(validateDelivery({ nom: 'A', adresse: 'B', telephone: '' }).ok, true);
  for (const bad of [
    { nom: '', adresse: '1 rue', telephone: '' },
    { nom: 'A', adresse: '  ', telephone: '' },
    { nom: 'A'.repeat(201), adresse: '1 rue', telephone: '' },
    { nom: 'A', adresse: 'x'.repeat(501), telephone: '' },
    { nom: 'A', adresse: '1 rue', telephone: '06 🤭' },
  ]) assert.equal(validateDelivery(bad).ok, false, JSON.stringify(bad));
});

test('e-mail masqué pour l’affichage', () => {
  assert.equal(maskEmail('camille@example.com'), 'c•••••e@example.com');
  assert.equal(maskEmail('al@example.com'), 'a•@example.com');
});

/* ---------- Serveur ---------- */

function env(status = 'PREPARING') {
  const order = { number: 'CLV-2607G68J', email: 'Camille@Example.com', status, wedding_date: '2027-06-12', box_count: 8,
    name: 'Camille Exemple', address: '1 rue Inventée\n00000 Ville-Test', phone: '', customer_edited_at: null };
  const codes = new Map(), sessions = new Map(), sent = [];
  let now = T0;
  const h = makeOrderHandler({
    findOrder: async (n) => (n === order.number ? order : null),
    findClientDossier: async () => null,
    saveClientDossier: async () => {},
    codeStore: { get: async (n) => codes.get(n) || null, put: async (n, row) => { codes.set(n, row); } },
    sessionStore: {
      create: async (hash, n, exp) => { sessions.set(hash, { n, exp }); },
      find: async (hash, at) => { const s = sessions.get(hash); return s && s.exp > at ? s.n : null; },
    },
    updateDelivery: async (n, d) => { Object.assign(order, d, { customer_edited_at: new Date(now).toISOString() }); },
    sendCode: async (email, code) => { sent.push({ email, code }); },
    rateStore: memoryStore(),
    ipHash: (ip) => 'h:' + ip,
    emailKey: () => KEY,
    now: () => now,
  });
  const call = async (body) => {
    const r = { statusCode: 0, headers: {}, body: '' };
    r.setHeader = (k, v) => { r.headers[k.toLowerCase()] = v; };
    r.end = (b) => { r.body = String(b); };
    await h({ method: 'POST', body, headers: { 'x-forwarded-for': '1.2.3.4' } }, r);
    return JSON.parse(r.body);
  };
  return { order, sent, call, wait: (ms) => { now += ms; } };
}
const AUTH = { numero: 'CLV-2607G68J', email: 'camille@example.com' };
const LIEN = { lien: 'CLV-2607G68J.' + linkToken('CLV-2607G68J', KEY) };

test('code demandé avec numéro + e-mail → envoyé à l’e-mail de la commande, affiché masqué', async () => {
  const e = env();
  const r = await e.call({ ...AUTH, action: 'livraison-code' });
  assert.equal(r.status, 'ok');
  assert.equal(r.envoye_a, 'c•••••e@example.com');
  assert.equal(e.sent.length, 1);
  assert.equal(e.sent[0].email, 'Camille@Example.com');
  assert.match(e.sent[0].code, /^\d{6}$/);
});

test('code demandé avec le lien : envoyé à l’e-mail de la commande, sans rien demander', async () => {
  const e = env();
  const r = await e.call({ ...LIEN, action: 'livraison-code' });
  assert.equal(r.status, 'ok');
  assert.equal(r.envoye_a, 'c•••••e@example.com');
  assert.equal(e.sent.length, 1);
  assert.equal(e.sent[0].email, 'Camille@Example.com');
});

test('un e-mail envoyé avec la demande ne change pas le destinataire du code', async () => {
  const e = env();
  assert.equal((await e.call({ ...LIEN, action: 'livraison-code', email: 'pirate@example.com' })).status, 'ok');
  assert.equal(e.sent[0].email, 'Camille@Example.com');
});

test('4e code dans l’heure → « attendre », rien d’envoyé', async () => {
  const e = env();
  for (let i = 0; i < 3; i++) assert.equal((await e.call({ ...AUTH, action: 'livraison-code' })).status, 'ok');
  assert.equal((await e.call({ ...AUTH, action: 'livraison-code' })).status, 'trop-de-codes');
  assert.equal(e.sent.length, 3);
});

test('bon code → jeton + livraison ; le jeton seul suffit ensuite pour relire', async () => {
  const e = env();
  await e.call({ ...AUTH, action: 'livraison-code' });
  const v = await e.call({ ...AUTH, action: 'livraison-verifier', code: e.sent[0].code });
  assert.equal(v.status, 'ok');
  assert.match(v.jeton, /^[A-Za-z0-9_-]{32,}$/);
  assert.deepEqual(v.livraison, { nom: 'Camille Exemple', adresse: '1 rue Inventée\n00000 Ville-Test', telephone: '', modifiable: true, modifie_le: null });
  const r = await e.call({ ...AUTH, action: 'livraison', jeton: v.jeton });
  assert.equal(r.livraison.nom, 'Camille Exemple');
});

test('mauvais code → « code-faux », le code n’est plus utilisable après 5 erreurs', async () => {
  const e = env();
  await e.call({ ...AUTH, action: 'livraison-code' });
  const faux = e.sent[0].code === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) assert.equal((await e.call({ ...AUTH, action: 'livraison-verifier', code: faux })).status, 'code-faux');
  assert.equal((await e.call({ ...AUTH, action: 'livraison-verifier', code: e.sent[0].code })).status, 'code-bloque');
});

test('jeton absent, faux ou expiré → « jeton » (redemander un code)', async () => {
  const e = env();
  assert.equal((await e.call({ ...AUTH, action: 'livraison' })).status, 'jeton');
  assert.equal((await e.call({ ...AUTH, action: 'livraison', jeton: 'x'.repeat(43) })).status, 'jeton');
  await e.call({ ...AUTH, action: 'livraison-code' });
  const { jeton } = await e.call({ ...AUTH, action: 'livraison-verifier', code: e.sent[0].code });
  e.wait(3 * 3600e3);
  assert.equal((await e.call({ ...AUTH, action: 'livraison', jeton })).status, 'jeton');
});

test('modifier : enregistré, date de modification renvoyée ; refusé une fois la commande envoyée', async () => {
  const e = env();
  await e.call({ ...AUTH, action: 'livraison-code' });
  const { jeton } = await e.call({ ...AUTH, action: 'livraison-verifier', code: e.sent[0].code });
  const m = await e.call({ ...AUTH, action: 'livraison-modifier', jeton, nom: 'Camille E.', adresse: '3 rue Neuve\n00000 Ville', telephone: '0600000000' });
  assert.equal(m.status, 'ok');
  assert.equal(e.order.address, '3 rue Neuve\n00000 Ville');
  assert.ok(m.livraison.modifie_le);
  assert.equal((await e.call({ ...AUTH, action: 'livraison-modifier', jeton, nom: '', adresse: 'x', telephone: '' })).status, 'invalid');
  e.order.status = 'SENT';
  assert.equal((await e.call({ ...AUTH, action: 'livraison-modifier', jeton, nom: 'X', adresse: 'Y', telephone: '' })).status, 'envoyee');
  assert.equal(e.order.name, 'Camille E.');
});

test('le jeton d’une commande ne vaut pas pour une autre', async () => {
  const e = env();
  await e.call({ ...AUTH, action: 'livraison-code' });
  const { jeton } = await e.call({ ...AUTH, action: 'livraison-verifier', code: e.sent[0].code });
  // Même jeton, autre commande (inconnue ici) : la commande n'est même pas trouvée.
  assert.equal((await e.call({ numero: 'CLV-2608K17T', email: 'camille@example.com', action: 'livraison', jeton })).status, 'none');
});
