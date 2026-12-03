// Dossier de jeu rempli par le client sur /commande (« Personnaliser le jeu ») — règles pures, testées par
// tests/commande-dossier.test.mjs. Le dossier est un mariage de la table weddings, relié à sa commande
// (order_number) : dès qu'il est sauvegardé, le jeu le reconnaît et il apparaît dans l'administration.
// Aucune validation à la main : ce que le client sauvegarde part tel quel dans le jeu.
import { ROLES, weddingKeys } from './dossier-core.mjs';
import { isDate, defaultExpiry, MAX_LEN } from './admin-core.mjs';
import { photoFromBase64 } from './jpeg.mjs';

const T = { marie1: 'marié·e 1', marie2: 'marié·e 2', temoin1: 'témoin 1', temoin2: 'témoin 2' };

// Prénoms et noms : lettres (accents compris), espaces, tirets, apostrophes. Pas d'emoji, de chiffre ni de symbole :
// les mariés doivent pouvoir retaper leurs prénoms et noms pour entrer dans le jeu (« Retrouver le dossier »).
// Même règle dans la page (scripts/commande-dossier.js).
export const NAME_RE = /^[\p{L}\p{M}][\p{L}\p{M} '’\-]*$/u;

function clean(v) { return typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : ''; }

// → { ok: true, w } (colonnes de weddings, témoins à null s'ils ne sont pas donnés) ou { ok: false, error }.
// Mêmes exigences que le formulaire : mariés complets (prénom, nom, il / elle), date à venir ; témoins facultatifs,
// mais un prénom de témoin demande il / elle.
export function validateClientDossier(input, today) {
  const b = input && typeof input === 'object' ? input : {};
  const w = {};
  if (!isDate(b.wedding_date)) return { ok: false, error: 'Il manque la date du mariage.' };
  if (b.wedding_date < today) return { ok: false, error: 'La date du mariage est déjà passée.' };
  w.wedding_date = b.wedding_date;
  for (const r of ROLES) {
    const marie = r.startsWith('marie');
    const prenom = clean(b[r + '_prenom']);
    const nom = marie ? clean(b[r + '_nom']) : '';
    if ([prenom, nom].some((v) => v.length > MAX_LEN)) return { ok: false, error: 'C’est un peu long pour ' + T[r] + ' (60 caractères maximum).' };
    if (!marie && !prenom) { w[r + '_prenom'] = null; w[r + '_genre'] = null; continue; }
    if ([prenom, nom].some((v) => v && !NAME_RE.test(v)))
      return { ok: false, error: 'Pour ' + T[r] + ', des lettres seulement (accents, tirets et apostrophes acceptés).' };
    if (!prenom) return { ok: false, error: 'Il manque le prénom de ' + T[r] + '.' };
    if (marie && !nom) return { ok: false, error: 'Il manque le nom de ' + T[r] + '.' };
    const g = b[r + '_genre'];
    if (g !== 'f' && g !== 'h') return { ok: false, error: 'Choisissez « il » ou « elle » pour ' + T[r] + '.' };
    w[r + '_prenom'] = prenom;
    if (marie) w[r + '_nom'] = nom;
    w[r + '_genre'] = g;
  }
  w.expires_at = defaultExpiry(w.wedding_date);
  w.cles = weddingKeys(w);
  if (w.cles.some((k) => !k)) return { ok: false, error: 'Un prénom ou un nom ne contient que des signes (tirets, apostrophes…).' };
  return { ok: true, w };
}

// Photos envoyées par la page : { rôle: data URL JPEG 144 px | null }. Toutes celles du dossier sont renvoyées à
// chaque sauvegarde : un rôle absent ou null = pas de photo. → { ok: true, photos: { rôle: Buffer } } ou { ok: false }.
export function parsePhotos(input) {
  const photos = {};
  const b = input && typeof input === 'object' ? input : {};
  for (const r of ROLES) {
    if (b[r] == null) continue;
    if (typeof b[r] !== 'string' || !b[r].startsWith('data:image/jpeg;base64,')) return { ok: false };
    const jpeg = photoFromBase64(b[r]);
    if (!jpeg) return { ok: false };
    photos[r] = jpeg;
  }
  return { ok: true, photos };
}

// Ce que la page reçoit : le formulaire tel que sauvegardé, les photos en data URL, et s'il est verrouillé
// (mariage passé, ou archivé : plus rien à modifier).
export function clientDossier(row, photos, today) {
  const data = { wedding_date: row.wedding_date };
  for (const r of ROLES) {
    data[r + '_prenom'] = row[r + '_prenom'] || '';
    if (r.startsWith('marie')) data[r + '_nom'] = row[r + '_nom'] || '';
    data[r + '_genre'] = row[r + '_genre'] || '';
  }
  const out = {};
  for (const r of ROLES) if (photos && photos[r]) out[r] = 'data:image/jpeg;base64,' + photos[r].toString('base64');
  return { data, photos: out, locked: !!row.archived_on || row.wedding_date < today };
}
