// Tests du dossier de jeu rempli par le client sur /commande (« Personnaliser le jeu ») : règles et réponses du serveur.
// Lancer : npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateClientDossier, parsePhotos, clientDossier } from '../api/_lib/client-dossier.mjs';
import { emailHash } from '../api/_lib/order-core.mjs';
import { makeOrderHandler } from '../api/_lib/order-handlers.mjs';
import { memoryStore } from '../api/_lib/dossier-core.mjs';

const TODAY = '2026-12-03';
const NOW = Date.parse('2026-12-03T10:00:00Z');
const KEY = 'cle-de-test';
// Un vrai petit JPEG (en-tête + segment APP1 « EXIF » à retirer + début d'image).
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x04, 0x45, 0x58, 0xff, 0xda, 0x00, 0x02, 0x11, 0x22, 0xff, 0xd9]);
const JPEG_URL = 'data:image/jpeg;base64,' + JPEG.toString('base64');

const MARIES = {
  wedding_date: '2027-06-12',
  marie1_prenom: ' Camille ', marie1_nom: 'Dupont', marie1_genre: 'f',
  marie2_prenom: 'Alex', marie2_nom: 'Martin', marie2_genre: 'h',
};

test('validation : mariés complets, sans témoins → accepté, témoins vides', () => {
  const r = validateClientDossier(MARIES, TODAY);
  assert.equal(r.ok, true);
  assert.equal(r.w.marie1_prenom, 'Camille');
  assert.equal(r.w.temoin1_prenom, null);
  assert.equal(r.w.temoin1_genre, null);
  assert.equal(r.w.expires_at, '2027-07-12');
  assert.deepEqual(r.w.cles, ['camille', 'dupont', 'alex', 'martin']);
});

test('validation : témoin avec prénom → il / elle obligatoire', () => {
  assert.equal(validateClientDossier({ ...MARIES, temoin1_prenom: 'Sam' }, TODAY).ok, false);
  const r = validateClientDossier({ ...MARIES, temoin1_prenom: 'Sam', temoin1_genre: 'h' }, TODAY);
  assert.equal(r.w.temoin1_prenom, 'Sam');
  assert.equal(r.w.temoin1_genre, 'h');
});

test('validation : témoin sans prénom → son genre est ignoré', () => {
  const r = validateClientDossier({ ...MARIES, temoin2_prenom: '  ', temoin2_genre: 'f' }, TODAY);
  assert.equal(r.w.temoin2_genre, null);
});

test('validation : refus (marié incomplet, date absente ou passée, trop long)', () => {
  for (const bad of [
    { ...MARIES, marie2_nom: '' },
    { ...MARIES, marie1_genre: '' },
    { ...MARIES, wedding_date: '' },
    { ...MARIES, wedding_date: '2026-12-02' },
    { ...MARIES, marie1_prenom: 'x'.repeat(61) },
  ]) assert.equal(validateClientDossier(bad, TODAY).ok, false, JSON.stringify(bad));
});

test('photos : JPEG accepté (métadonnées retirées), autre chose refusé', () => {
  const r = parsePhotos({ marie1: JPEG_URL, temoin2: null });
  assert.equal(r.ok, true);
  assert.deepEqual(Object.keys(r.photos), ['marie1']);
  assert.ok(!r.photos.marie1.includes(Buffer.from('EX')));
  assert.equal(parsePhotos({ marie1: 'data:image/png;base64,iVBORw0KGgo=' }).ok, false);
  assert.equal(parsePhotos({ inconnu: JPEG_URL }).ok, true); // rôle inconnu : ignoré
  assert.deepEqual(parsePhotos({ inconnu: JPEG_URL }).photos, {});
});

test('vue client : données, photos en data URL, verrouillé après la date', () => {
  const row = { ...validateClientDossier(MARIES, TODAY).w, archived_on: null };
  const v = clientDossier(row, { marie2: JPEG }, TODAY);
  assert.equal(v.data.marie1_prenom, 'Camille');
  assert.equal(v.data.temoin1_prenom, '');
  assert.equal(v.photos.marie2, JPEG_URL);
  assert.equal(v.locked, false);
  assert.equal(clientDossier(row, {}, '2027-06-13').locked, true);
  assert.equal(clientDossier({ ...row, archived_on: '2026-12-01' }, {}, TODAY).locked, true);
});

/* ---------- Serveur (POST /api/commande) ---------- */

const ORDER = { number: 'CLV-2607G68J', email_hash: emailHash('camille@example.com', KEY), status: 'PREPARING', wedding_date: null, box_count: 8 };

function env() {
  const saved = new Map(); // numéro → { row, photos }
  const h = makeOrderHandler({
    findOrder: async (n) => (n === ORDER.number ? ORDER : null),
    findClientDossier: async (n) => saved.get(n) || null,
    saveClientDossier: async (n, w, photos) => {
      const prev = saved.get(n);
      saved.set(n, { row: { ...w, archived_on: prev ? prev.row.archived_on : null }, photos });
    },
    rateStore: memoryStore(),
    ipHash: (ip) => 'h:' + ip,
    emailKey: () => KEY,
    now: () => NOW,
  });
  return { saved, call: (body) => call(h, body) };
}
async function call(h, body) {
  const r = { statusCode: 0, headers: {}, body: '' };
  r.setHeader = (k, v) => { r.headers[k.toLowerCase()] = v; };
  r.end = (b) => { r.body = String(b); };
  await h({ method: 'POST', body, headers: { 'x-forwarded-for': '1.2.3.4' } }, r);
  return { status: r.statusCode, json: JSON.parse(r.body) };
}
const AUTH = { numero: 'CLV-2607G68J', email: 'camille@example.com' };

test('consultation : sans dossier enregistré → dossier null', async () => {
  const r = await env().call(AUTH);
  assert.equal(r.json.status, 'ok');
  assert.equal(r.json.dossier, null);
});

test('sauvegarde puis consultation : on retrouve les données et les photos', async () => {
  const e = env();
  const s = await e.call({ ...AUTH, dossier: MARIES, photos: { marie1: JPEG_URL } });
  assert.equal(s.json.status, 'ok');
  assert.equal(s.json.dossier.data.marie2_nom, 'Martin');
  const r = await e.call(AUTH);
  assert.equal(r.json.dossier.data.marie1_prenom, 'Camille');
  assert.ok(r.json.dossier.photos.marie1.startsWith('data:image/jpeg;base64,'));
});

test('sauvegarde : mauvais e-mail → « none », rien d’enregistré', async () => {
  const e = env();
  const r = await e.call({ ...AUTH, email: 'pirate@example.com', dossier: MARIES });
  assert.equal(r.json.status, 'none');
  assert.equal(e.saved.size, 0);
});

test('sauvegarde : formulaire incomplet → « invalid » avec un message', async () => {
  const e = env();
  const r = await e.call({ ...AUTH, dossier: { ...MARIES, marie1_nom: '' } });
  assert.equal(r.json.status, 'invalid');
  assert.match(r.json.error, /nom/);
  assert.equal(e.saved.size, 0);
});

test('sauvegarde : photo refusée → « invalid »', async () => {
  const r = await env().call({ ...AUTH, dossier: MARIES, photos: { marie1: 'data:image/jpeg;base64,AAAA' } });
  assert.equal(r.json.status, 'invalid');
});

test('sauvegarde : mariage passé ou archivé → « locked », rien de modifié', async () => {
  const e = env();
  await e.call({ ...AUTH, dossier: MARIES });
  e.saved.get(ORDER.number).row.archived_on = '2026-12-01';
  const r = await e.call({ ...AUTH, dossier: { ...MARIES, marie1_prenom: 'Autre' } });
  assert.equal(r.json.status, 'locked');
  assert.equal(e.saved.get(ORDER.number).row.marie1_prenom, 'Camille');
});

test('admin : un dossier client sans témoins reste modifiable', async () => {
  const { validateWedding } = await import('../api/_lib/admin-core.mjs');
  const r = validateWedding({ ...MARIES, temoin1_prenom: '', temoin2_prenom: '' }, TODAY);
  assert.equal(r.ok, true);
  assert.equal(r.w.temoin1_prenom, null);
  assert.equal(r.w.temoin2_genre, null);
  assert.equal(validateWedding({ ...MARIES, temoin1_prenom: 'Sam' }, TODAY).ok, false); // prénom sans genre
});

test('validation : emojis, chiffres et symboles refusés dans les prénoms et noms', () => {
  for (const [champ, v] of [['marie1_prenom', 'Camille🤭'], ['marie2_nom', 'Martin2'], ['marie1_nom', 'Du@pont'], ['temoin1_prenom', 'Sam ✨']]) {
    const r = validateClientDossier({ ...MARIES, temoin1_genre: 'h', [champ]: v }, TODAY);
    assert.equal(r.ok, false, v);
    assert.match(r.error, /lettres/, v);
  }
});

test('validation : accents, tirets, apostrophes et espaces acceptés', () => {
  const r = validateClientDossier({ ...MARIES, marie1_prenom: 'Jean-Éric', marie1_nom: 'D’Artagnan', marie2_nom: "Le Floc'h", temoin1_prenom: 'Zoë Anaïs', temoin1_genre: 'f' }, TODAY);
  assert.equal(r.ok, true, r.error);
});
