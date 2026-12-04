// Les fonctions branchées sur la vraie base (Vercel et serveur local).
import { makeDossierHandler, makePhotoHandler } from './handlers.mjs';
import { makeAdminHandler, makeCronHandler } from './admin-handlers.mjs';
import { makeOrderHandler, makeRetractionMatcher } from './order-handlers.mjs';
import { sendCode, sendCancel } from './mailer.mjs';
import { findCandidates, photoRoles, getPhoto, attemptStore, ipHash, adminStore, findOrder, findClientDossier, saveClientDossier, updateDelivery, requestCancel, codeStore, sessionStore } from './db.mjs';

export const dossierHandler = makeDossierHandler({ findCandidates, photoRoles, rateStore: attemptStore, ipHash });
export const photoHandler = makePhotoHandler({ getPhoto });
export const adminHandler = makeAdminHandler({
  store: adminStore, rateStore: attemptStore, ipHash,
  password: () => process.env.ADMIN_PASSWORD || '',
});
export const cronHandler = makeCronHandler({ store: adminStore, secret: () => process.env.CRON_SECRET || '' });
export const orderHandler = makeOrderHandler({
  findOrder, findClientDossier, saveClientDossier, updateDelivery, requestCancel, codeStore, sessionStore, sendCode, sendCancel,
  rateStore: attemptStore, ipHash,
  emailKey: () => process.env.ORDER_EMAIL_KEY || '',
});
export const retractionMatcher = makeRetractionMatcher({
  findOrder, requestCancel, emailKey: () => process.env.ORDER_EMAIL_KEY || '',
});
