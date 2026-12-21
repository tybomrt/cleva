// Tests du formulaire « Prévenez-moi » : l'inscrit est ajouté aux prospects de cleva gestion, et Tybo reçoit le mail.
// Lancer : npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeSubscribeHandler, waitlistNote } from '../api/_lib/subscribe-core.mjs';

const NOW = new Date('2026-12-17T23:30:00Z'); // déjà le 18 à Paris

function res() {
  return { code: 0, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
}

function env({ addFails = false, mailFails = false } = {}) {
  const added = [], mails = [];
  const handler = makeSubscribeHandler({
    now: () => NOW,
    addProspect: async (p) => { if (addFails) throw new Error('base injoignable'); added.push(p); },
    sendMail: async (email) => { if (mailFails) throw new Error('smtp'); mails.push(email); },
    log: () => {},
  });
  return { handler, added, mails };
}

test('note : la date du jour à Paris', () => {
  assert.equal(waitlistNote(NOW), 'Inscrit via « Prévenez-moi » le 18/12/2026');
});

test('inscription : prospect ajouté (e-mail en minuscules) et mail envoyé', async () => {
  const { handler, added, mails } = env();
  const r = res();
  await handler({ method: 'POST', body: { email: '  Camille@Example.COM ' } }, r);
  assert.equal(r.code, 200);
  assert.deepEqual(added, [{ email: 'camille@example.com', notes: 'Inscrit via « Prévenez-moi » le 18/12/2026' }]);
  assert.deepEqual(mails, ['Camille@Example.COM']);
});

test("la base ne répond pas : l'inscription marche quand même, le mail part", async () => {
  const { handler, mails } = env({ addFails: true });
  const r = res();
  await handler({ method: 'POST', body: { email: 'camille@example.com' } }, r);
  assert.equal(r.code, 200);
  assert.equal(mails.length, 1);
});

test("le mail ne part pas mais le prospect est enregistré : l'inscription est réussie", async () => {
  const { handler, added } = env({ mailFails: true });
  const r = res();
  await handler({ method: 'POST', body: { email: 'camille@example.com' } }, r);
  assert.equal(r.code, 200);
  assert.equal(added.length, 1);
});

test('ni la base ni le mail : erreur affichée', async () => {
  const { handler } = env({ addFails: true, mailFails: true });
  const r = res();
  await handler({ method: 'POST', body: { email: 'camille@example.com' } }, r);
  assert.equal(r.code, 502);
});

test('e-mail invalide ou mauvaise méthode : rien enregistré, rien envoyé', async () => {
  const { handler, added, mails } = env();
  const r1 = res(), r2 = res();
  await handler({ method: 'POST', body: { email: 'pas-un-mail' } }, r1);
  await handler({ method: 'GET', body: {} }, r2);
  assert.deepEqual([r1.code, r2.code], [400, 405]);
  assert.deepEqual([added.length, mails.length], [0, 0]);
});
