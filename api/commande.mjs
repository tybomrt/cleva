// Fonction serverless Vercel — page « Suivre ma commande » (/commande).
// POST { numero, email } → { status: 'ok', order } | { status: 'none' } | { status: 'wait' }
// Toute la logique est dans api/_lib/ (testée par tests/commande.test.mjs).
// Variables d'environnement : DATABASE_URL (Neon, projet cleva-dossiers), ORDER_EMAIL_KEY, DOSSIER_SALT.
import { orderHandler } from './_lib/live.mjs';

// Au plus près de la base Neon (Francfort).
export const config = { regions: ['fra1'] };

export default orderHandler;
