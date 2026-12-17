// Fonction serverless Vercel — formulaire "Prévenez-moi" (logique : _lib/subscribe-core.mjs).
// Ajoute l'inscrit aux prospects de cleva gestion et envoie une notification à contact@cleva-games.fr via le SMTP OVH.

import nodemailer from 'nodemailer';
import { addWaitlistProspect } from './_lib/db.mjs';
import { makeSubscribeHandler } from './_lib/subscribe-core.mjs';

// Exécute la fonction en Europe plutôt qu'aux USA par défaut : le serveur
// SMTP OVH est en France (cf. api/retraction.js pour le détail).
export const config = {
  regions: ['cdg1']
};

async function sendMail(email) {
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT) || 465,
    secure: Number(process.env.SMTP_PORT) !== 587,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASSWORD
    }
  });
  await transporter.sendMail({
    from: '"cleva." <' + process.env.SMTP_USER + '>',
    to: process.env.CONTACT_EMAIL || 'contact@cleva-games.fr',
    replyTo: email,
    subject: 'Nouvelle inscription — Prévenez-moi',
    text: 'Nouvelle inscription à la liste d\'attente via le site (ajoutée aux prospects de cleva gestion).\n\nEmail : ' + email
  });
}

export default makeSubscribeHandler({
  addProspect: addWaitlistProspect,
  sendMail,
  now: () => new Date(),
  log: (message) => console.error(message),
});
