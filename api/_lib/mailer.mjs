// Mails de /commande par la boîte OVH de cleva-games.fr (mêmes réglages SMTP_* que api/subscribe.js) : code de l'espace
// « Livraison », et demande d'annulation (à Tybo + accusé de réception au client, obligatoire « sans délai »,
// article L.221-21 du Code de la consommation). Sans SMTP_HOST (en local) : rien n'est envoyé, tout va dans la console.
import nodemailer from 'nodemailer';
import { codeMail } from './delivery-core.mjs';

function transport() {
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT) || 465,
    secure: Number(process.env.SMTP_PORT) !== 587,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD },
  });
}
const FROM = () => '"cleva." <' + process.env.SMTP_USER + '>';
const CONTACT = () => process.env.CONTACT_EMAIL || 'contact@cleva-games.fr';

export async function sendCode(email, code) {
  const m = codeMail(code);
  if (!process.env.SMTP_HOST) {
    console.log('[local] code livraison pour ' + email + ' : ' + code);
    return;
  }
  await transport().sendMail({ from: FROM(), to: email, subject: m.subject, text: m.text });
}

// order : { number, email, box_count } ; reason : la raison choisie (« Autre : … » si précisée)
export async function sendCancel(order, reason, source = 'client') {
  const boites = order.box_count + ' boîte' + (order.box_count > 1 ? 's' : '');
  const retractation = source === 'retractation';
  const pourTybo = retractation ? {
    subject: 'Rétractation : ' + order.number,
    text: 'Le client se rétracte pour la commande ' + order.number + ' (' + boites + ', ' + order.email + '), depuis cleva-games.fr.\n\n' +
      'La commande est passée en « Annulée » dans cleva gestion. Envoyez-lui l’adresse de retour ; au retour des boîtes, ' +
      'remboursez dans Stripe sous 14 jours, puis passez-la en « Remboursée ».\n',
  } : {
    subject: 'Annulation : ' + order.number,
    text: 'Le client annule la commande ' + order.number + ' (' + boites + ', ' + order.email + ').\n\nRaison : ' + reason +
      '\n\nLa commande est passée en « Annulée » dans cleva gestion. Remboursez dans Stripe sous 14 jours, puis passez-la en « Remboursée ».\n',
  };
  const pourClient = retractation ? {
    subject: 'Rétractation de votre commande cleva. ' + order.number,
    text: 'Bonjour,\n\nNous avons bien reçu votre rétractation pour la commande ' + order.number +
      ' (ce mail vaut accusé de réception). On vous écrit avec l’adresse de retour des boîtes ; le remboursement suit leur réception.\n\nTybo, de cleva.\n',
  } : {
    subject: 'Annulation de votre commande cleva. ' + order.number,
    text: 'Bonjour,\n\nNous avons bien reçu votre demande d’annulation de la commande ' + order.number +
      '. Le remboursement arrive sous 14 jours, sur le moyen de paiement utilisé.\n\nTybo, de cleva.\n',
  };
  if (!process.env.SMTP_HOST) {
    console.log('[local] ' + (retractation ? 'rétractation ' : 'annulation ') + order.number + ' (' + reason + ') : mail à ' + CONTACT() + ' et accusé de réception à ' + order.email);
    return;
  }
  const t = transport();
  await t.sendMail({ from: FROM(), to: CONTACT(), replyTo: order.email, ...pourTybo });
  await t.sendMail({ from: FROM(), to: order.email, ...pourClient });
}
