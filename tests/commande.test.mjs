// Tests de la page « Suivre ma commande » : numéro, empreinte de l'e-mail, réponse du serveur, limite d'essais.
// Lancer : npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeOrderNumber, emailHash } from '../api/_lib/order-core.mjs';
import { makeOrderHandler } from '../api/_lib/order-handlers.mjs';
import { memoryStore } from '../api/_lib/dossier-core.mjs';

const KEY = 'cle-de-test';
const ROW = {
  number: 'CLV-2607G68J', email: 'camille@example.com',
  status: 'PREPARING', wedding_date: '2027-06-12', box_count: 8,
};
const NO_DATE = { ...ROW, number: 'CLV-2608K17T', wedding_date: null };
const ROWS = [ROW, NO_DATE];

function handler(opts = {}) {
  return makeOrderHandler({
    findOrder: async (n) => ROWS.find((r) => r.number === n) || null,
    findClientDossier: async () => null,
    saveClientDossier: async () => {},
    rateStore: memoryStore(),
    ipHash: (ip) => 'h:' + ip,
    emailKey: () => ('key' in opts ? opts.key : KEY),
    now: opts.now,
  });
}
function fakeRes() {
  const r = { statusCode: 0, headers: {}, body: '' };
  r.setHeader = (k, v) => { r.headers[k.toLowerCase()] = v; };
  r.end = (b) => { r.body = b === undefined ? '' : String(b); };
  return r;
}
async function call(h, body, method = 'POST') {
  const res = fakeRes();
  await h({ method, body, headers: { 'x-forwarded-for': '1.2.3.4' } }, res);
  return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null, headers: res.headers };
}

test('numéro : formes tolérées', () => {
  for (const s of ['CLV-2607G68J', 'clv-2607g68j', ' clv 2607 g68j ', '2607G68J', 'CLV2607G68J'])
    assert.equal(normalizeOrderNumber(s), 'CLV-2607G68J', s);
});

test('numéro : formes refusées', () => {
  for (const s of ['CLV-2613G68J', 'CLV-2607I68J', 'CLV-2607G68', '', null, 42])
    assert.equal(normalizeOrderNumber(s), null, String(s));
});

test('empreinte : vecteur commun avec cleva gestion', () => {
  assert.equal(emailHash('  Camille@Example.com ', KEY), 'bd58988971f7bbcbcf7be3a0913adc7048924153dbca361fb5608763e8a01380');
});

test('bon numéro + bon e-mail → statut, sans l’empreinte', async () => {
  const r = await call(handler(), { numero: 'CLV-2607G68J', email: 'camille@example.com' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { status: 'ok', order: { number: 'CLV-2607G68J', status: 'PREPARING', wedding_date: '2027-06-12', box_count: 8, annulation_demandee: null, annulation_origine: null, rembourse_le: null, ordered_at: null }, dossier: null });
  assert.equal(r.headers['cache-control'], 'no-store');
});

test('numéro tapé « 2607g68j » et e-mail en majuscules → reconnu', async () => {
  const r = await call(handler(), { numero: '2607g68j', email: ' CAMILLE@example.com ' });
  assert.equal(r.json.status, 'ok');
});

test('mauvais e-mail, numéro inconnu, numéro mal formé → même réponse', async () => {
  const h = handler();
  const a = await call(h, { numero: 'CLV-2607G68J', email: 'autre@example.com' });
  const b = await call(h, { numero: 'CLV-2601A11A', email: 'camille@example.com' });
  const c = await call(h, { numero: 'n’importe quoi', email: 'camille@example.com' });
  for (const r of [a, b, c]) { assert.equal(r.status, 200); assert.deepEqual(r.json, { status: 'none' }); }
});

test('e-mail vide → même réponse qu’inconnu', async () => {
  const r = await call(handler(), { numero: 'CLV-2607G68J', email: '' });
  assert.deepEqual(r.json, { status: 'none' });
});

test('date inconnue → wedding_date null', async () => {
  const r = await call(handler(), { numero: 'CLV-2608K17T', email: 'camille@example.com' });
  assert.equal(r.json.order.wedding_date, null);
});

test('11e essai en 10 min → 429 wait ; 10 min plus tard → de nouveau permis', async () => {
  let t = 1_000_000;
  const h = handler({ now: () => t });
  for (let i = 0; i < 10; i++) assert.equal((await call(h, { numero: 'x', email: 'y' })).status, 200);
  const blocked = await call(h, { numero: 'CLV-2607G68J', email: 'camille@example.com' });
  assert.equal(blocked.status, 429);
  assert.deepEqual(blocked.json, { status: 'wait' });
  t += 10 * 60 * 1000 + 1;
  assert.equal((await call(h, { numero: 'CLV-2607G68J', email: 'camille@example.com' })).json.status, 'ok');
});

test('GET → 405', async () => {
  assert.equal((await call(handler(), null, 'GET')).status, 405);
});

test('clé vide → 500, jamais de comparaison', async () => {
  const r = await call(handler({ key: '' }), { numero: 'CLV-2607G68J', email: 'camille@example.com' });
  assert.equal(r.status, 500);
  assert.deepEqual(r.json, { status: 'error' });
});

test('clé avec un retour à la ligne (copiée dans Vercel) → reconnue quand même', async () => {
  const r = await call(handler({ key: KEY + '\n' }), { numero: 'CLV-2607G68J', email: 'camille@example.com' });
  assert.equal(r.json.status, 'ok');
});

/* ---------- Lien de suivi signé (mail au client) ---------- */
import { linkToken, parseLink } from '../api/_lib/order-core.mjs';

test('lien : jeton de 22 caractères, propre à chaque commande et à la clé', () => {
  const t = linkToken('CLV-2607G68J', KEY);
  assert.match(t, /^[A-Za-z0-9_-]{22}$/);
  assert.notEqual(t, linkToken('CLV-2608K17T', KEY));
  assert.notEqual(t, linkToken('CLV-2607G68J', 'autre-cle'));
});

test('lien : lecture tolérante (« # » devant, espaces), refus des formes cassées', () => {
  const t = linkToken('CLV-2607G68J', KEY);
  assert.deepEqual(parseLink('#CLV-2607G68J.' + t), { number: 'CLV-2607G68J', token: t });
  assert.deepEqual(parseLink(' CLV-2607G68J.' + t + ' '), { number: 'CLV-2607G68J', token: t });
  for (const s of ['CLV-2607G68J', 'CLV-2607G68J.', 'pas un lien', null, 'CLV-2613G68J.' + t]) assert.equal(parseLink(s), null, String(s));
});

test('lien valide → commande affichée, sans e-mail', async () => {
  const r = await call(handler(), { lien: 'CLV-2607G68J.' + linkToken('CLV-2607G68J', KEY) });
  assert.equal(r.json.status, 'ok');
  assert.equal(r.json.order.number, 'CLV-2607G68J');
});

test('lien : jeton d’une autre commande ou modifié → « none »', async () => {
  const autre = linkToken('CLV-2608K17T', KEY);
  assert.equal((await call(handler(), { lien: 'CLV-2607G68J.' + autre })).json.status, 'none');
  const t = linkToken('CLV-2607G68J', KEY);
  const abime = t.slice(0, -1) + (t.endsWith('A') ? 'B' : 'A');
  assert.equal((await call(handler(), { lien: 'CLV-2607G68J.' + abime })).json.status, 'none');
});

test('lien : vecteur commun avec cleva gestion', () => {
  assert.equal(linkToken('CLV-2607G68J', KEY), 'K2xs7XdoTfhMSovehojM3B');
});
