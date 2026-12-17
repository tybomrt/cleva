// Formulaire « Prévenez-moi » : l'inscrit est ajouté aux prospects de cleva gestion (contact « Inconnu » : le
// formulaire promet un seul mail) et Tybo en reçoit la notification. Les deux sont indépendants : si l'un échoue,
// l'autre suffit ; l'inscription n'échoue que si les deux échouent.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function clean(value, maxLen) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\r\n]+/g, ' ').trim().slice(0, maxLen);
}

/** « Inscrit via « Prévenez-moi » le JJ/MM/AAAA », date de Paris. */
export function waitlistNote(now) {
  const day = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', year: 'numeric' }).format(now);
  return `Inscrit via « Prévenez-moi » le ${day}`;
}

/** deps : addProspect({ email, notes }), sendMail(email), now(), log(message). */
export function makeSubscribeHandler({ addProspect, sendMail, now, log }) {
  return async function handler(req, res) {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const email = clean((req.body || {}).email, 200);
    if (!email || !EMAIL_RE.test(email)) return res.status(400).json({ error: 'Email manquant ou invalide.' });

    const [saved, mailed] = await Promise.allSettled([
      addProspect({ email: email.toLowerCase(), notes: waitlistNote(now()) }),
      sendMail(email),
    ]);
    // Jamais l'adresse dans les journaux : seulement le type d'erreur.
    if (saved.status === 'rejected') log('subscribe prospect error ' + (saved.reason?.name || 'Error'));
    if (mailed.status === 'rejected') log('subscribe email error ' + (mailed.reason?.name || 'Error'));
    if (saved.status === 'rejected' && mailed.status === 'rejected') {
      return res.status(502).json({ error: 'Envoi impossible pour le moment.' });
    }
    return res.status(200).json({ ok: true });
  };
}
