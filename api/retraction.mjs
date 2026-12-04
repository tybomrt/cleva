// Fonction serverless Vercel — formulaire de rétractation (legal/retractation.html)
// En .mjs (en .js, Vercel la convertit en CommonJS et l'import de api/_lib/ plante au chargement).
//
// Si le numéro de commande (facultatif) et l'e-mail sont ceux d'une commande envoyée, la rétractation est aussi
// enregistrée : la commande passe en « Annulée » dans cleva gestion (api/_lib/order-handlers.mjs, makeRetractionMatcher).
//
// Envoie deux emails via le SMTP OVH de cleva-games.fr :
//   1. la notification de rétractation à contact@cleva-games.fr
//   2. un accusé de réception au client (obligatoire "sans délai",
//      article L221-21 du Code de la consommation)
//
// Variables d'environnement requises (à configurer sur Vercel) :
//   SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD
//   CONTACT_EMAIL (optionnel, défaut : contact@cleva-games.fr)

import nodemailer from 'nodemailer';
import { retractionMatcher } from './_lib/live.mjs';

// Exécute la fonction en Europe plutôt qu'aux USA par défaut : le serveur
// SMTP OVH est en France, chaque aller-retour SMTP traverserait sinon
// l'Atlantique deux fois — c'est ça qui rendait l'envoi lent (plusieurs
// secondes).
export const config = {
  regions: ['cdg1']
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_LEN = { nom: 200, email: 200, numero: 40, commande: 100, reception: 100, message: 2000 };

function clean(value, maxLen) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\r\n]+/g, ' ').trim().slice(0, maxLen);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const body = req.body || {};

  // Piège à bots : champ caché côté formulaire, jamais rempli par un humain.
  if (clean(body.website, 100)) {
    return res.status(200).json({ ok: true });
  }

  const nom = clean(body.nom, MAX_LEN.nom);
  const email = clean(body.email, MAX_LEN.email);
  const numero = clean(body.numero, MAX_LEN.numero);
  const commande = clean(body.commande, MAX_LEN.commande);
  const reception = clean(body.reception, MAX_LEN.reception);
  const message = clean(body.message, MAX_LEN.message);

  if (!nom || !email || !commande || !EMAIL_RE.test(email)) {
    return res.status(400).json({ error: 'Champs requis manquants ou invalides.' });
  }

  const contactEmail = process.env.CONTACT_EMAIL || 'contact@cleva-games.fr';

  // Une panne de la base ne doit jamais empêcher la rétractation (le mail part quand même, Tybo traite à la main).
  let enregistree = false;
  try {
    enregistree = numero ? await retractionMatcher({ numero, email }) : false;
  } catch (err) {
    console.error('retraction match error', err);
  }

  if (!process.env.SMTP_HOST) { // en local : pas de SMTP, les mails sont seulement décrits dans le terminal
    console.log('[local] rétractation (formulaire) ' + (numero || 'sans numéro') + ' : ' + (enregistree ? 'commande passée en « Annulée »' : 'commande non reconnue') + ', mails à ' + contactEmail + ' et ' + email);
    return res.status(200).json({ ok: true });
  }

  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT) || 465,
    secure: Number(process.env.SMTP_PORT) !== 587,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASSWORD
    },
    // Réutilise la même connexion pour les deux emails envoyés ci-dessous
    // au lieu de refaire une poignée de main TLS + authentification pour
    // chacun.
    pool: true,
    maxConnections: 2
  });

  const recap =
    'Nom : ' + nom + '\n' +
    'Email : ' + email + '\n' +
    (numero ? 'Numéro de commande : ' + numero + '\n' : '') +
    'Commande passée le : ' + commande + '\n' +
    (reception ? 'Produit reçu le : ' + reception + '\n' : '') +
    (message ? '\nMessage :\n' + message + '\n' : '');

  try {
    // Les deux emails sont indépendants (destinataires différents) : les
    // envoyer en parallèle plutôt que l'un après l'autre évite de payer
    // deux fois l'aller-retour réseau vers le serveur SMTP.
    const [notifInfo] = await Promise.all([
      transporter.sendMail({
        from: '"cleva." <' + process.env.SMTP_USER + '>',
        to: contactEmail,
        replyTo: email,
        subject: 'Rétractation — ' + nom,
        text: 'Nouvelle demande de rétractation reçue via le site.\n\n' + recap +
          (enregistree
            ? '\nLa commande est passée en « Annulée » dans cleva gestion.\n'
            : '\nCommande non reconnue (numéro absent, faux, ou commande pas encore envoyée) : à traiter à la main dans cleva gestion.\n')
      }),
      transporter.sendMail({
        from: '"cleva." <' + process.env.SMTP_USER + '>',
        to: email,
        subject: 'Confirmation de réception de votre rétractation — cleva.',
        text:
          'Bonjour ' + nom + ',\n\n' +
          'Nous avons bien reçu votre demande de rétractation concernant votre commande ' +
          'du ' + commande + '. Conformément à l\'article L221-21 du Code de la consommation, ' +
          'ce message vaut accusé de réception.\n\n' +
          'Nous revenons vers vous rapidement pour la suite (modalités de retour du produit ' +
          'et remboursement).\n\n' +
          'Récapitulatif de votre demande :\n' + recap +
          '\nL\'équipe cleva.'
      })
    ]);
    console.log('retraction notif email', {
      to: contactEmail,
      messageId: notifInfo.messageId,
      response: notifInfo.response,
      accepted: notifInfo.accepted,
      rejected: notifInfo.rejected
    });

    transporter.close();
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('retraction email error', err);
    transporter.close();
    return res.status(502).json({ error: 'Envoi impossible pour le moment.' });
  }
}
