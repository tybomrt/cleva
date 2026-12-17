// Accès à la base des dossiers (Neon Postgres, projet cleva-dossiers).
// DATABASE_URL : variable d'environnement Vercel (et .env en local, jamais commité).
import { neon } from '@neondatabase/serverless';
import { createHash, randomBytes } from 'node:crypto';
import { ID_RE, ROLES } from './dossier-core.mjs';

let sqlFn = null;
export function sql() {
  if (!sqlFn) {
    if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL manquant');
    sqlFn = neon(process.env.DATABASE_URL);
  }
  return sqlFn;
}

// Jour d'archivage (heure de Paris) et échéance, en texte AAAA-MM-JJ : c'est ce qu'attend admin-core.mjs.
const STATUS_COLS = "expires_at::text AS expires_at, ((archived_at AT TIME ZONE 'Europe/Paris')::date)::text AS archived_on";

// Mariages non archivés qui contiennent au moins une des valeurs saisies. Le filtre final
// (échéance passée) et la décision se font ensuite dans handlers.mjs / resolve().
export async function findCandidates(inputs) {
  return sql()(
    `SELECT id, marie1_prenom, marie1_nom, marie2_prenom, marie2_nom, temoin1_prenom, temoin2_prenom, cles, ${STATUS_COLS},
            marie1_genre, marie2_genre, temoin1_genre, temoin2_genre
       FROM weddings WHERE archived_at IS NULL AND cles && $1::text[] LIMIT 50`,
    [inputs],
  );
}

export async function photoRoles(id) {
  const rows = await sql()('SELECT role FROM wedding_photos WHERE wedding_id = $1', [id]);
  return rows.map((r) => r.role);
}

// Photo + état du mariage (handlers.mjs ne la sert que si le mariage est actif).
export async function getPhoto(id, role) {
  if (!ID_RE.test(id) || !ROLES.includes(role)) return null;
  const rows = await sql()(
    `SELECT encode(p.jpeg, 'base64') AS b64, w.expires_at::text AS expires_at,
            ((w.archived_at AT TIME ZONE 'Europe/Paris')::date)::text AS archived_on
       FROM wedding_photos p JOIN weddings w ON w.id = p.wedding_id
      WHERE p.wedding_id = $1 AND p.role = $2`,
    [id, role],
  );
  if (!rows.length) return null;
  return { jpeg: Buffer.from(rows[0].b64, 'base64'), expires_at: rows[0].expires_at, archived_on: rows[0].archived_on };
}

// Commandes : lues directement dans la base de cleva gestion (même projet Neon, schéma « gestion »), avec le rôle
// restreint cleva_site (ORDERS_DATABASE_URL, « …&schema=gestion ») : il ne voit que les colonnes du suivi et de la
// livraison, et ne peut modifier que le nom, l'adresse et le téléphone (droits posés par la migration de cleva gestion).
let ordersFn = null, ordersSchema = null;
function orders() {
  if (!ordersFn) {
    if (!process.env.ORDERS_DATABASE_URL) throw new Error('ORDERS_DATABASE_URL manquant');
    const u = new URL(process.env.ORDERS_DATABASE_URL);
    ordersSchema = u.searchParams.get('schema') || 'gestion';
    if (!/^[a-z_]+$/.test(ordersSchema)) throw new Error('Schéma invalide');
    u.searchParams.delete('schema');
    ordersFn = neon(u.toString());
  }
  return ordersFn;
}
export async function findOrder(number) {
  const q = orders();
  const rows = await q(
    `SELECT "number", "email", "status", "weddingDate" AS wedding_date, "boxCount" AS box_count, "name", "address", "phone",
            to_char("customerEditedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS customer_edited_at,
            to_char("cancelRequestedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS cancel_requested_at,
            "cancelSource" AS cancel_source,
            to_char("refundedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS refunded_at,
            to_char("orderedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS ordered_at
       FROM ${ordersSchema}."Order" WHERE "number" = $1`,
    [number],
  );
  return rows[0] || null;
}
// « Prévenez-moi » : ajoute l'inscrit aux prospects (le rôle du site ne peut qu'ajouter : ni lire, ni modifier). Un
// e-mail déjà présent est laissé tel quel (ON CONFLICT sans colonne : nommer « email » demanderait le droit de lecture).
// Le contact reste « Inconnu » (valeur par défaut de la table).
export async function addWaitlistProspect({ email, notes }) {
  const q = orders();
  await q(
    `INSERT INTO ${ordersSchema}."Prospect" ("id", "email", "notes", "updatedAt")
     VALUES (gen_random_uuid()::text, $1, $2, now()) ON CONFLICT DO NOTHING`,
    [email, notes],
  );
}
// Annulation (source 'client', avant l'envoi, avec sa raison) ou rétractation ('retractation', après l'envoi) :
// enregistrée une seule fois → true si elle vient de l'être. La base fait alors passer la commande en « Annulée »
// (règle de cleva gestion : le rôle du site ne peut pas changer le statut).
export async function requestCancel(number, reason, source = 'client') {
  const q = orders();
  const statuses = source === 'retractation' ? ['SENT'] : ['TO_PREPARE', 'PREPARING'];
  const rows = await q(
    `UPDATE ${ordersSchema}."Order" SET "cancelRequestedAt" = now(), "cancelReason" = $2, "cancelSource" = $3, "updatedAt" = now()
      WHERE "number" = $1 AND "cancelRequestedAt" IS NULL AND "status"::text = ANY($4::text[]) RETURNING 1`,
    [number, reason, source === 'retractation' ? 'retractation' : 'client', statuses],
  );
  return rows.length > 0;
}

export async function updateDelivery(number, d) {
  const q = orders();
  await q(
    `UPDATE ${ordersSchema}."Order" SET "name" = $2, "address" = $3, "phone" = $4, "customerEditedAt" = now(), "updatedAt" = now()
      WHERE "number" = $1`,
    [number, d.name, d.address, d.phone],
  );
}

// Espace « Livraison » : codes envoyés par mail et accès temporaires (empreintes seulement), dans la base du site.
export const codeStore = {
  async get(number) {
    const rows = await sql()(
      `SELECT code_hash, (extract(epoch FROM expires_at) * 1000)::bigint AS expires_at, attempts,
              (extract(epoch FROM window_start) * 1000)::bigint AS window_start, window_sends
         FROM delivery_codes WHERE number = $1`,
      [number],
    );
    if (!rows.length) return null;
    const r = rows[0];
    return { code_hash: r.code_hash, expires_at: Number(r.expires_at), attempts: r.attempts, window: { start: Number(r.window_start), sends: r.window_sends } };
  },
  async put(number, row) {
    await sql()(
      `INSERT INTO delivery_codes (number, code_hash, expires_at, attempts, window_start, window_sends)
       VALUES ($1, $2, to_timestamp($3 / 1000.0), $4, to_timestamp($5 / 1000.0), $6)
       ON CONFLICT (number) DO UPDATE SET code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at,
         attempts = EXCLUDED.attempts, window_start = EXCLUDED.window_start, window_sends = EXCLUDED.window_sends`,
      [number, row.code_hash, row.expires_at, row.attempts, row.window.start, row.window.sends],
    );
  },
};
export const sessionStore = {
  async create(hash, number, expiresMs) {
    await sql()('INSERT INTO delivery_sessions (token_hash, number, expires_at) VALUES ($1, $2, to_timestamp($3 / 1000.0))', [hash, number, expiresMs]);
    if (Math.random() < 0.1) await sql()('DELETE FROM delivery_sessions WHERE expires_at < now()'); // ménage
  },
  async find(hash, nowMs) {
    const rows = await sql()('SELECT number FROM delivery_sessions WHERE token_hash = $1 AND expires_at > to_timestamp($2 / 1000.0)', [hash, nowMs]);
    return rows.length ? rows[0].number : null;
  },
};

// Dossier de jeu rempli par le client (/commande) : le mariage relié à la commande, et ses photos.
export async function findClientDossier(number) {
  const rows = await sql()(
    `SELECT id, wedding_date::text AS wedding_date, marie1_prenom, marie1_nom, marie2_prenom, marie2_nom, temoin1_prenom, temoin2_prenom,
            marie1_genre, marie2_genre, temoin1_genre, temoin2_genre,
            ((archived_at AT TIME ZONE 'Europe/Paris')::date)::text AS archived_on
       FROM weddings WHERE order_number = $1`,
    [number],
  );
  if (!rows.length) return null;
  const ph = await sql()("SELECT role, encode(jpeg, 'base64') AS b64 FROM wedding_photos WHERE wedding_id = $1", [rows[0].id]);
  const photos = {};
  for (const p of ph) photos[p.role] = Buffer.from(p.b64, 'base64');
  return { row: rows[0], photos };
}

// Crée ou met à jour le mariage de la commande. L'échéance ne recule jamais (une prolongation faite dans l'admin
// reste). photos : { rôle: Buffer } = toutes les photos du dossier ; les autres sont retirées.
export async function saveClientDossier(number, w, photos) {
  const rows = await sql()(
    `INSERT INTO weddings (id, order_number, wedding_date, expires_at, marie1_prenom, marie1_nom, marie2_prenom, marie2_nom,
                           temoin1_prenom, temoin2_prenom, cles, marie1_genre, marie2_genre, temoin1_genre, temoin2_genre)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::text[], $12, $13, $14, $15)
     ON CONFLICT (order_number) DO UPDATE SET wedding_date = EXCLUDED.wedding_date,
       expires_at = GREATEST(weddings.expires_at, EXCLUDED.expires_at),
       marie1_prenom = EXCLUDED.marie1_prenom, marie1_nom = EXCLUDED.marie1_nom,
       marie2_prenom = EXCLUDED.marie2_prenom, marie2_nom = EXCLUDED.marie2_nom,
       temoin1_prenom = EXCLUDED.temoin1_prenom, temoin2_prenom = EXCLUDED.temoin2_prenom, cles = EXCLUDED.cles,
       marie1_genre = EXCLUDED.marie1_genre, marie2_genre = EXCLUDED.marie2_genre,
       temoin1_genre = EXCLUDED.temoin1_genre, temoin2_genre = EXCLUDED.temoin2_genre
     RETURNING id`,
    [randomBytes(16).toString('base64url'), number, w.wedding_date, w.expires_at, w.marie1_prenom, w.marie1_nom, w.marie2_prenom,
      w.marie2_nom, w.temoin1_prenom, w.temoin2_prenom, w.cles, w.marie1_genre, w.marie2_genre, w.temoin1_genre, w.temoin2_genre],
  );
  const id = rows[0].id;
  const s = sql();
  const roles = Object.keys(photos);
  await s.transaction([
    s('DELETE FROM wedding_photos WHERE wedding_id = $1 AND NOT (role = ANY($2::text[]))', [id, roles]),
    ...roles.map((r) => s(
      `INSERT INTO wedding_photos (wedding_id, role, jpeg) VALUES ($1, $2, decode($3, 'base64'))
       ON CONFLICT (wedding_id, role) DO UPDATE SET jpeg = EXCLUDED.jpeg`,
      [id, r, photos[r].toString('base64')],
    )),
  ]);
}

// Essais : l'IP n'est jamais stockée en clair.
export function ipHash(ip) {
  return createHash('sha256').update((process.env.DOSSIER_SALT || '') + '|' + ip).digest('base64url').slice(0, 32);
}
export const attemptStore = {
  async count(key, since) {
    const rows = await sql()(
      'SELECT count(*)::int AS n FROM dossier_attempts WHERE ip_hash = $1 AND at > to_timestamp($2 / 1000.0)',
      [key, since],
    );
    return rows[0].n;
  },
  async add(key) {
    await sql()('INSERT INTO dossier_attempts (ip_hash) VALUES ($1)', [key]);
    // Ménage : les essais de plus d'un jour ne servent plus à rien.
    if (Math.random() < 0.05) await sql()("DELETE FROM dossier_attempts WHERE at < now() - interval '1 day'");
  },
};

// Base vue par l'interface d'administration (voir la liste des fonctions en tête de admin-handlers.mjs).
const WEDDING_COLS = `w.id, w.order_number, w.wedding_date::text AS wedding_date, w.marie1_prenom, w.marie1_nom, w.marie2_prenom, w.marie2_nom,
  w.temoin1_prenom, w.temoin2_prenom, w.marie1_genre, w.marie2_genre, w.temoin1_genre, w.temoin2_genre,
  w.cles, w.expires_at::text AS expires_at,
  ((w.archived_at AT TIME ZONE 'Europe/Paris')::date)::text AS archived_on,
  COALESCE((SELECT array_agg(p.role ORDER BY p.role) FROM wedding_photos p WHERE p.wedding_id = w.id), '{}') AS photos`;

export const adminStore = {
  async listWeddings() {
    return sql()(`SELECT ${WEDDING_COLS} FROM weddings w ORDER BY w.wedding_date`);
  },
  async insertWedding(w) {
    await sql()(
      `INSERT INTO weddings (id, wedding_date, expires_at, marie1_prenom, marie1_nom, marie2_prenom, marie2_nom, temoin1_prenom, temoin2_prenom, cles,
                             marie1_genre, marie2_genre, temoin1_genre, temoin2_genre)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::text[], $11, $12, $13, $14)`,
      [w.id, w.wedding_date, w.expires_at, w.marie1_prenom, w.marie1_nom, w.marie2_prenom, w.marie2_nom, w.temoin1_prenom, w.temoin2_prenom, w.cles,
        w.marie1_genre || null, w.marie2_genre || null, w.temoin1_genre || null, w.temoin2_genre || null],
    );
  },
  async updateWedding(id, w) {
    await sql()(
      `UPDATE weddings SET wedding_date = $2, expires_at = $3, marie1_prenom = $4, marie1_nom = $5, marie2_prenom = $6,
         marie2_nom = $7, temoin1_prenom = $8, temoin2_prenom = $9, cles = $10::text[],
         marie1_genre = $11, marie2_genre = $12, temoin1_genre = $13, temoin2_genre = $14 WHERE id = $1`,
      [id, w.wedding_date, w.expires_at, w.marie1_prenom, w.marie1_nom, w.marie2_prenom, w.marie2_nom, w.temoin1_prenom, w.temoin2_prenom, w.cles,
        w.marie1_genre, w.marie2_genre, w.temoin1_genre, w.temoin2_genre],
    );
  },
  async setExpiry(id, date) { await sql()('UPDATE weddings SET expires_at = $2 WHERE id = $1', [id, date]); },
  async archive(id) { await sql()('UPDATE weddings SET archived_at = now() WHERE id = $1 AND archived_at IS NULL', [id]); },
  async restore(id, expires) { await sql()('UPDATE weddings SET archived_at = NULL, expires_at = $2 WHERE id = $1', [id, expires]); },
  async deleteWedding(id) { await sql()('DELETE FROM weddings WHERE id = $1', [id]); }, // photos : ON DELETE CASCADE
  async setPhoto(id, role, jpeg) {
    await sql()(
      `INSERT INTO wedding_photos (wedding_id, role, jpeg) VALUES ($1, $2, decode($3, 'base64'))
       ON CONFLICT (wedding_id, role) DO UPDATE SET jpeg = EXCLUDED.jpeg`,
      [id, role, jpeg.toString('base64')],
    );
  },
  async deletePhoto(id, role) { await sql()('DELETE FROM wedding_photos WHERE wedding_id = $1 AND role = $2', [id, role]); },
  async adminPhoto(id, role) {
    const rows = await sql()("SELECT encode(jpeg, 'base64') AS b64 FROM wedding_photos WHERE wedding_id = $1 AND role = $2", [id, role]);
    return rows.length ? Buffer.from(rows[0].b64, 'base64') : null;
  },
  async createSession(hash, expiresMs) {
    await sql()('INSERT INTO admin_sessions (token_hash, expires_at) VALUES ($1, to_timestamp($2 / 1000.0))', [hash, expiresMs]);
  },
  async sessionValid(hash, nowMs) {
    const rows = await sql()('SELECT 1 FROM admin_sessions WHERE token_hash = $1 AND expires_at > to_timestamp($2 / 1000.0)', [hash, nowMs]);
    return rows.length > 0;
  },
  async deleteSession(hash) { await sql()('DELETE FROM admin_sessions WHERE token_hash = $1', [hash]); },
  async purgeSessions() { await sql()('DELETE FROM admin_sessions WHERE expires_at < now()'); },
  async purgeAttempts() { await sql()("DELETE FROM dossier_attempts WHERE at < now() - interval '1 day'"); },
};
