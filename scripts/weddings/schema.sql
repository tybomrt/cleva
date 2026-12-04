-- Base des « dossiers » (mariages personnalisés des pages d'énigme /m/).
-- Hébergée sur Neon (projet cleva-dossiers). Aucune de ces données n'est dans le dépôt.
-- Ce fichier peut être relancé sans risque sur une base existante (tout est « IF NOT EXISTS »).
--
-- Cycle de vie d'un mariage (règles dans api/_lib/admin-core.mjs) :
--   actif   : archived_at vide et échéance (expires_at) pas passée → reconnu par les pages d'énigme ;
--   archivé : à l'échéance (tâche quotidienne) ou à la main → plus reconnu, photos plus servies ;
--   supprimé définitivement 1 an après archived_at (tâche quotidienne), ou à la main depuis les archives.

CREATE TABLE IF NOT EXISTS weddings (
  id              text PRIMARY KEY,          -- 22 caractères aléatoires (128 bits), jamais devinable
  wedding_date    date NOT NULL,
  expires_at      date NOT NULL,             -- échéance : reconnu jusqu'au soir de ce jour (par défaut mariage + 30 j)
  archived_at     timestamptz,               -- vide = actif
  marie1_prenom   text NOT NULL,
  marie1_nom      text NOT NULL,
  marie2_prenom   text NOT NULL,
  marie2_nom      text NOT NULL,
  temoin1_prenom  text NOT NULL,
  temoin2_prenom  text NOT NULL,
  marie1_genre    text CHECK (marie1_genre IN ('f', 'h')),   -- f = femme, h = homme : accorde les textes du jeu
  marie2_genre    text CHECK (marie2_genre IN ('f', 'h')),   -- (vide = accord du personnage par défaut)
  temoin1_genre   text CHECK (temoin1_genre IN ('f', 'h')),
  temoin2_genre   text CHECK (temoin2_genre IN ('f', 'h')),
  cles            text[] NOT NULL,           -- [prénom1, nom1, prénom2, nom2] normalisés, pour la recherche
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS weddings_cles_idx ON weddings USING gin (cles);

-- Migration (novembre 2026) d'une base créée avant l'échéance et l'archivage : sans perte.
ALTER TABLE weddings ADD COLUMN IF NOT EXISTS expires_at date;
ALTER TABLE weddings ADD COLUMN IF NOT EXISTS archived_at timestamptz;
UPDATE weddings SET expires_at = wedding_date + 30 WHERE expires_at IS NULL;
ALTER TABLE weddings ALTER COLUMN expires_at SET NOT NULL;
-- Migration (novembre 2026) : genre de chaque personne.
ALTER TABLE weddings ADD COLUMN IF NOT EXISTS marie1_genre text CHECK (marie1_genre IN ('f', 'h'));
ALTER TABLE weddings ADD COLUMN IF NOT EXISTS marie2_genre text CHECK (marie2_genre IN ('f', 'h'));
ALTER TABLE weddings ADD COLUMN IF NOT EXISTS temoin1_genre text CHECK (temoin1_genre IN ('f', 'h'));
ALTER TABLE weddings ADD COLUMN IF NOT EXISTS temoin2_genre text CHECK (temoin2_genre IN ('f', 'h'));

-- Migration (décembre 2026) : dossier rempli par le client sur /commande. Le mariage est relié à sa commande
-- (vide = ajouté dans l'admin) ; les témoins sont facultatifs (vides = prénoms et photos du jeu par défaut).
ALTER TABLE weddings ADD COLUMN IF NOT EXISTS order_number text;
CREATE UNIQUE INDEX IF NOT EXISTS weddings_order_number_idx ON weddings (order_number);
ALTER TABLE weddings ALTER COLUMN temoin1_prenom DROP NOT NULL;
ALTER TABLE weddings ALTER COLUMN temoin2_prenom DROP NOT NULL;

CREATE TABLE IF NOT EXISTS wedding_photos (
  wedding_id  text NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  role        text NOT NULL CHECK (role IN ('marie1', 'marie2', 'temoin1', 'temoin2')),
  jpeg        bytea NOT NULL,                -- 144 × 144 px
  PRIMARY KEY (wedding_id, role)
);

-- Essais de l'écran de sélection, pour limiter le nombre de tentatives par adresse IP.
-- L'IP n'est jamais stockée en clair : seulement une empreinte (SHA-256 salée).
CREATE TABLE IF NOT EXISTS dossier_attempts (
  ip_hash  text NOT NULL,
  at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dossier_attempts_idx ON dossier_attempts (ip_hash, at);

-- Sessions de la page d'administration. Seule l'empreinte du jeton est gardée (pas le jeton lui-même).
CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash  text PRIMARY KEY,
  expires_at  timestamptz NOT NULL
);

-- Copie réduite des commandes de cleva gestion (NAS), pour la page /commande. Écrite seulement par le NAS.
-- Aucune donnée client en clair : l'e-mail n'y est que sous forme d'empreinte.
CREATE TABLE IF NOT EXISTS order_status (
  number        text PRIMARY KEY,                -- CLV-…
  email_hash    text NOT NULL,                   -- HMAC-SHA256(ORDER_EMAIL_KEY, e-mail normalisé), hex
  status        text NOT NULL CHECK (status IN ('TO_PREPARE', 'PREPARING', 'SENT')),
  wedding_date  date,                            -- vide si inconnue
  box_count     int  NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
-- Rôle du NAS (à créer une fois dans la console Neon, mot de passe jamais dans le dépôt) :
--   CREATE ROLE cleva_gestion LOGIN PASSWORD '…';
--   GRANT SELECT, INSERT, UPDATE, DELETE ON order_status TO cleva_gestion;

-- Espace « Livraison » de /commande (décembre 2026) : code à 6 chiffres envoyé par mail, puis accès de 2 h pour voir et
-- modifier l'adresse de livraison (dans la base de cleva gestion). Seulement des empreintes, jamais le code ni le jeton.
CREATE TABLE IF NOT EXISTS delivery_codes (
  number        text PRIMARY KEY,               -- CLV-…
  code_hash     text,                           -- HMAC du code ; vide une fois utilisé
  expires_at    timestamptz NOT NULL,           -- 15 minutes après l'envoi
  attempts      int NOT NULL DEFAULT 0,         -- 5 erreurs : code bloqué
  window_start  timestamptz NOT NULL,           -- 3 envois par heure au plus
  window_sends  int NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS delivery_sessions (
  token_hash  text PRIMARY KEY,                 -- SHA-256 du jeton donné à la page
  number      text NOT NULL,
  expires_at  timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS delivery_sessions_expires_idx ON delivery_sessions (expires_at);
