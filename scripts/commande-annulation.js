// Page « Suivre ma commande » : annulation et rétractation.
// Tout en bas de l'encart de suivi : avant l'envoi, bouton texte rouge « Annuler ma commande » ; après l'envoi,
// « Me rétracter » (14 jours après réception, CGV article 6). Dans les deux cas la commande passe en « Annulée » dans
// cleva gestion (règle de la base) ; Tybo rembourse dans Stripe puis la passe en « Remboursée ».
// Le bouton ouvre un écran à part (même adresse) : raison obligatoire parmi 5 (« Autre » sans précision = pas de
// justification), puis « Annuler la commande ». La demande part à /api/commande (mail à Tybo avec la raison + accusé de
// réception au client) ; Tybo rembourse à la main dans Stripe et passe la commande en « Annulée » dans gestion.
// Une fois annulée, scripts/commande.js réaffiche la commande (suivi seul, centré) sur l'événement « commande:annulation ».
(function () {
  var zone = document.getElementById('commande-annulation');
  var ecran = document.getElementById('commande-annuler');
  var resultat = document.getElementById('commande-resultat');
  if (!zone || !ecran || !resultat) return;

  var CONTACT = 'contact@cleva-games.fr';
  // Mêmes codes que le serveur (api/_lib/order-core.mjs, CANCEL_REASONS).
  var RAISONS = [
    ['annule', 'Le mariage est annulé'],
    ['reporte', 'Le mariage est reporté'],
    ['boites', 'Le nombre de boîtes n’est pas le bon'],
    ['interet', 'Le produit ne m’intéresse plus'],
    ['autre', 'Autre'],
  ];
  var CHAMP = 'mt-1 w-full rounded-xl border border-line-strong bg-white px-4 text-base focus:outline-none focus:ring-2 focus:ring-primary';
  var ROUGE_TEXTE = 'font-semibold text-red-700 hover:text-red-800 hover:underline underline-offset-2 disabled:opacity-60';
  var ROUGE_PLEIN = 'inline-flex items-center rounded-full bg-red-700 px-6 h-11 font-semibold text-white hover:bg-red-800 transition-colors disabled:opacity-60';
  var LIEN_BTN = 'text-sm font-semibold text-accent-text underline underline-offset-2 hover:text-ink';
  var INFO = '<svg class="h-5 w-5 shrink-0 mt-0.5" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="M10 9v4.5M10 6.4v.1"/></svg>';
  var BOUTON_INFO = 'mt-3 inline-flex items-center rounded-full border border-blue-300 bg-white px-4 h-10 text-sm font-semibold text-blue-900 hover:bg-blue-100 transition-colors';
  var OK = '<svg class="h-5 w-5 shrink-0" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="M6.8 10.2l2.2 2.2 4.2-4.6"/></svg>';
  var ALERTE = '<svg class="h-5 w-5 shrink-0" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M10 3.5l7 12.5H3z" stroke-linejoin="round"/><path d="M10 8.5v3.5M10 14.4v.1"/></svg>';

  var auth = null;

  function el(tag, classes, text) {
    var e = document.createElement(tag);
    if (classes) e.className = classes;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  // Bannière verte (ok) ou rouge, comme celles du dossier de jeu et de l'espace Livraison.
  function banniere(texte, ok) {
    var b = el('div', 'flex items-center gap-3 rounded-2xl border px-4 py-3 ' +
      (ok ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-red-200 bg-red-50 text-red-900'));
    b.setAttribute('role', ok ? 'status' : 'alert');
    b.innerHTML = ok ? OK : ALERTE;
    b.appendChild(el('p', 'font-semibold', texte));
    return b;
  }

  // ---------- Bas de l'encart de suivi ----------
  function afficher(o) {
    zone.textContent = '';
    zone.classList.add('hidden');
    if (o.status === 'CANCELLED' || o.status === 'REFUNDED' || o.annulation_demandee) return; // suivi seul (commande.js)
    if (o.status === 'SENT') {
      var r = el('button', ROUGE_TEXTE, 'Me rétracter');
      r.type = 'button';
      r.addEventListener('click', ouvrirRetractation);
      zone.appendChild(r);
    } else {
      var b = el('button', ROUGE_TEXTE, 'Annuler ma commande');
      b.type = 'button';
      b.addEventListener('click', ouvrir);
      zone.appendChild(b);
    }
    zone.classList.remove('hidden');
  }

  // ---------- Écran « Annuler ma commande » ----------
  function ouvrir() {
    ecran.textContent = '';
    var carte = el('div', 'rounded-3xl bg-white border border-line-strong px-5 py-5 sm:px-8 sm:py-8');
    carte.appendChild(el('h2', 'font-display text-2xl sm:text-3xl', 'Annuler ma commande'));
    var f = el('form', 'mt-6');
    f.noValidate = true;

    var lab = el('label', 'block text-sm font-semibold', 'Raison');
    var choix = el('select', CHAMP + ' h-12');
    choix.name = 'raison';
    choix.required = true;
    var vide = el('option', '', 'Choisir une raison');
    vide.value = ''; vide.disabled = true; vide.selected = true;
    choix.appendChild(vide);
    RAISONS.forEach(function (r) { var o = el('option', '', r[1]); o.value = r[0]; choix.appendChild(o); });
    lab.appendChild(choix);
    f.appendChild(lab);

    // Mariage reporté / mauvais nombre de boîtes : bandeau « Pas besoin d'annuler » (même style que les bannières
    // d'information du dossier de jeu), avec de quoi ajuster la commande à la place.
    var ajuster = el('div', 'hidden mt-4');
    f.appendChild(ajuster);
    function proposer(raison) {
      ajuster.textContent = '';
      ajuster.classList.toggle('hidden', raison !== 'reporte' && raison !== 'boites');
      if (ajuster.classList.contains('hidden')) return;
      var b = el('div', 'flex gap-3 rounded-2xl border border-blue-200 bg-blue-50 px-4 py-3 text-blue-900');
      b.innerHTML = INFO;
      var t = el('div', 'min-w-0');
      t.appendChild(el('p', 'font-semibold', 'Pas besoin d’annuler'));
      if (raison === 'reporte') {
        t.appendChild(el('p', 'text-sm', 'Changez vous-même la date du mariage dans «\u00a0Personnaliser le jeu\u00a0», ligne «\u00a0Date du mariage\u00a0».'));
        var modifierDate = el('button', BOUTON_INFO, 'Modifier la date du mariage');
        modifierDate.type = 'button';
        modifierDate.addEventListener('click', function () {
          fermer();
          var ligne = document.querySelector('#dossier [aria-label$="Date du mariage"]'); // « Modifier : Date du mariage »
          if (ligne) { ligne.scrollIntoView({ block: 'center' }); ligne.click(); }
        });
        t.appendChild(modifierDate);
      } else {
        t.appendChild(el('p', 'text-sm', 'Écrivez-nous à ' + CONTACT + ' : on ajuste le nombre de boîtes de votre commande.'));
        var ecrire = el('a', BOUTON_INFO, 'Nous écrire');
        ecrire.href = 'mailto:' + CONTACT;
        t.appendChild(ecrire);
      }
      b.appendChild(t);
      ajuster.appendChild(b);
    }

    var labP = el('label', 'hidden mt-4 block text-sm font-semibold', 'Précisez (facultatif)');
    var precision = el('textarea', CHAMP + ' py-3');
    precision.name = 'precision'; precision.rows = 3; precision.maxLength = 500;
    labP.appendChild(precision);
    f.appendChild(labP);

    var message = el('div', 'hidden mt-4');
    f.appendChild(message);

    var ligne = el('div', 'mt-6 flex flex-wrap items-center gap-4');
    var envoyer = el('button', ROUGE_PLEIN, 'Annuler la commande');
    envoyer.type = 'submit';
    var retour = el('button', LIEN_BTN, 'Retour');
    retour.type = 'button';
    ligne.appendChild(envoyer);
    ligne.appendChild(retour);
    f.appendChild(ligne);
    carte.appendChild(f);
    ecran.appendChild(carte);

    function erreur(texte) {
      message.textContent = '';
      message.appendChild(banniere(texte, false));
      message.classList.remove('hidden');
    }
    choix.addEventListener('change', function () {
      proposer(choix.value);
      labP.classList.toggle('hidden', choix.value !== 'autre');
      message.classList.add('hidden');
    });
    retour.addEventListener('click', fermer);
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!choix.value) return erreur('Choisissez une raison.');
      envoyer.disabled = true;
      fetch('/api/commande', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({}, auth, {
          action: 'annuler', raison: choix.value, precision: choix.value === 'autre' ? precision.value : '',
        })),
      })
        .then(function (r) { return r.json().catch(function () { return { status: 'error' }; }); })
        .catch(function () { return { status: 'error' }; })
        .then(function (d) {
          envoyer.disabled = false;
          if (d.status === 'ok') {
            fermer();
            document.dispatchEvent(new CustomEvent('commande:annulation', { detail: { order: d.order } }));
            var annonce = document.getElementById('commande-annonce');
            if (annonce) {
              annonce.textContent = '';
              var b = banniere('Commande annulée. Remboursement sous 14 jours.', true);
              b.classList.add('mt-6');
              annonce.appendChild(b);
            }
            return;
          }
          if (d.status === 'invalid') return erreur('Choisissez une raison.');
          if (d.status === 'envoyee') return erreur('La commande est déjà partie : utilisez le formulaire de rétractation.');
          erreur('Ça n’a pas marché. Réessayez dans quelques minutes.');
        });
    });

    resultat.classList.add('hidden');
    var bannieres = document.getElementById('dossier-bannieres');
    if (bannieres) bannieres.classList.add('hidden');
    ecran.classList.remove('hidden');
    window.scrollTo(0, 0);
    choix.focus();
  }

  // ---------- Écran « Me rétracter » (après l'envoi) ----------
  function ouvrirRetractation() {
    ecran.textContent = '';
    var carte = el('div', 'rounded-3xl bg-white border border-line-strong px-5 py-5 sm:px-8 sm:py-8');
    carte.appendChild(el('h2', 'font-display text-2xl sm:text-3xl', 'Me rétracter'));
    carte.appendChild(el('p', 'mt-4', 'Vous avez 14 jours après réception pour changer d’avis, sans vous justifier.'));
    carte.appendChild(el('p', 'mt-2 text-ink-soft', 'Renvoyez ensuite les boîtes dans leur état d’origine (retour à vos frais) : on vous rembourse à leur réception.'));
    var message = el('div', 'hidden mt-4');
    carte.appendChild(message);
    var ligne = el('div', 'mt-6 flex flex-wrap items-center gap-4');
    var envoyer = el('button', ROUGE_PLEIN, 'Me rétracter');
    envoyer.type = 'button';
    var retour = el('button', LIEN_BTN, 'Retour');
    retour.type = 'button';
    ligne.appendChild(envoyer);
    ligne.appendChild(retour);
    carte.appendChild(ligne);
    ecran.appendChild(carte);

    function erreur(texte) {
      message.textContent = '';
      message.appendChild(banniere(texte, false));
      message.classList.remove('hidden');
    }
    retour.addEventListener('click', fermer);
    envoyer.addEventListener('click', function () {
      envoyer.disabled = true;
      fetch('/api/commande', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({}, auth, { action: 'retracter' })),
      })
        .then(function (r) { return r.json().catch(function () { return { status: 'error' }; }); })
        .catch(function () { return { status: 'error' }; })
        .then(function (d) {
          envoyer.disabled = false;
          if (d.status === 'ok') {
            fermer();
            document.dispatchEvent(new CustomEvent('commande:annulation', { detail: { order: d.order } }));
            var annonce = document.getElementById('commande-annonce');
            if (annonce) {
              annonce.textContent = '';
              var b = banniere('Rétractation enregistrée. On vous écrit pour le retour des boîtes.', true);
              b.classList.add('mt-6');
              annonce.appendChild(b);
            }
            return;
          }
          erreur('Ça n’a pas marché. Réessayez dans quelques minutes.');
        });
    });

    resultat.classList.add('hidden');
    var bannieres = document.getElementById('dossier-bannieres');
    if (bannieres) bannieres.classList.add('hidden');
    ecran.classList.remove('hidden');
    window.scrollTo(0, 0);
    envoyer.focus();
  }

  function fermer() {
    ecran.classList.add('hidden');
    ecran.textContent = '';
    resultat.classList.remove('hidden');
    var bannieres = document.getElementById('dossier-bannieres');
    if (bannieres) bannieres.classList.remove('hidden');
  }

  document.addEventListener('commande:affichee', function (e) {
    auth = e.detail.auth;
    afficher(e.detail.order);
  });
  document.addEventListener('commande:fermee', function () {
    auth = null;
    zone.textContent = '';
    zone.classList.add('hidden');
    fermer();
    resultat.classList.add('hidden'); // commande.js rouvre le formulaire de recherche
    var annonce = document.getElementById('commande-annonce');
    if (annonce) annonce.textContent = '';
  });
})();
