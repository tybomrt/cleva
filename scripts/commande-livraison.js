// Page « Suivre ma commande » : espace « Livraison » dans l'encart de suivi.
// Fermé au départ : le client demande un code (envoyé d'office à l'e-mail enregistré de la commande, rien à taper), le tape, et voit alors nom, adresse
// et téléphone de livraison, modifiables tant que la commande n'est pas envoyée. Le serveur rend un jeton valable 2 h,
// gardé le temps de l'onglet (sessionStorage), pour ne pas redemander un code à chaque rechargement.
// Affiché par l'événement « commande:affichee » (scripts/commande.js), effacé par « commande:fermee ».
(function () {
  var zone = document.getElementById('livraison');
  if (!zone) return;

  var CLE = 'cleva-livraison-'; // + numéro de commande
  var ATTENTE_RENVOI = 60; // secondes avant de pouvoir redemander un code
  var VALIDITE_CODE = 15; // minutes (comme le serveur)
  var T = {
    tropDeCodes: 'Trop de codes demandés. Réessayez dans une heure.',
    code: 'Code incorrect ou expiré.',
    jeton: 'Accès expiré. Demandez un nouveau code.',
    saisie: 'Nom et adresse obligatoires.',
    erreur: 'Ça n’a pas marché. Réessayez dans quelques minutes.',
  };
  var CHAMP = 'mt-1 w-full rounded-xl border border-line-strong bg-white px-4 text-base focus:outline-none focus:ring-2 focus:ring-primary disabled:bg-lin-100';
  var BOUTON = 'inline-flex items-center rounded-full bg-primary px-6 h-11 font-semibold text-white hover:bg-primary-hover transition-colors disabled:opacity-60';
  var LIEN_BTN = 'text-sm font-semibold text-accent-text underline underline-offset-2 hover:text-ink disabled:opacity-60';

  var auth = null, numero = null, jeton = null;

  function el(tag, classes, text) {
    var e = document.createElement(tag);
    if (classes) e.className = classes;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function memo(v) {
    try { if (v) sessionStorage.setItem(CLE + numero, v); else sessionStorage.removeItem(CLE + numero); } catch (e) { /* tant pis */ }
  }
  // Dernier code envoyé { a: e-mail masqué, t: heure } : après un rechargement, on revient à la saisie du code.
  function envoi(v) {
    try { if (v) sessionStorage.setItem(CLE + 'envoi-' + numero, JSON.stringify(v)); else sessionStorage.removeItem(CLE + 'envoi-' + numero); } catch (e) { /* tant pis */ }
  }
  function dernierEnvoi() {
    try {
      var v = JSON.parse(sessionStorage.getItem(CLE + 'envoi-' + numero));
      return v && Date.now() - v.t < VALIDITE_CODE * 60e3 ? v : null;
    } catch (e) { return null; }
  }
  function appeler(extra) {
    return fetch('/api/commande', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({}, auth, extra)),
    })
      .then(function (r) { return r.json().catch(function () { return { status: 'error' }; }); })
      .catch(function () { return { status: 'error' }; });
  }
  // Ligne de message sous un formulaire : vide et cachée au départ ; montrer(texte, ok) l'affiche.
  // Icônes des bannières (les mêmes que celles du dossier de jeu, scripts/commande-dossier.js).
  var OK = '<svg class="h-5 w-5 shrink-0" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="M6.8 10.2l2.2 2.2 4.2-4.6"/></svg>';
  var ALERTE = '<svg class="h-5 w-5 shrink-0" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M10 3.5l7 12.5H3z" stroke-linejoin="round"/><path d="M10 8.5v3.5M10 14.4v.1"/></svg>';

  // Message sous un formulaire : bannière verte (ok) ou rouge (erreur), comme celles du dossier de jeu.
  // simple : texte seul, sans fond ni marge intérieure (aligné à gauche, sous les cases du code).
  function ligneMessage(f, simple) {
    var m = el('div', 'hidden');
    f.appendChild(m);
    return function montrer(texte, ok) {
      m.textContent = '';
      m.setAttribute('role', ok ? 'status' : 'alert');
      if (simple) {
        m.className = 'mt-2 text-sm ' + (ok ? 'text-ink' : 'text-accent-text');
        m.textContent = texte;
        return;
      }
      m.className = 'mt-3 flex items-center gap-3 rounded-2xl border px-4 py-3 ' +
        (ok ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-red-200 bg-red-50 text-red-900');
      m.innerHTML = ok ? OK : ALERTE;
      m.appendChild(el('p', 'font-semibold', texte));
    };
  }

  function cadre(intro) {
    zone.textContent = '';
    zone.appendChild(el('h3', 'font-display text-2xl', 'Livraison'));
    if (intro) zone.appendChild(el('p', 'mt-1 text-ink-soft', intro));
    return zone;
  }

  // ---------- 1. Fermé : demander un code ----------
  function ferme(erreur) {
    var z = cadre('Pour voir ou modifier votre adresse, recevez un code par mail.');
    var f = el('form', 'mt-4');
    f.noValidate = true;
    var b = el('button', BOUTON, 'Recevoir un code');
    b.type = 'submit';
    f.appendChild(b);
    var montrer = ligneMessage(f);
    if (erreur) montrer(erreur);
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      b.disabled = true;
      appeler({ action: 'livraison-code' }).then(function (d) {
        b.disabled = false;
        if (d.status === 'ok') return saisieCode(d.envoye_a);
        montrer(d.status === 'trop-de-codes' ? T.tropDeCodes : T.erreur);
      });
    });
    z.appendChild(f);
  }

  // ---------- 2. Saisie du code ----------
  // envoyeA : l'e-mail masqué ; envoiMs : heure d'envoi du code (pour le décompte, et pour revenir ici après un
  // rechargement de la page tant que le code est valable).
  function saisieCode(envoyeA, envoiMs) {
    envoiMs = envoiMs || Date.now();
    envoi({ a: envoyeA, t: envoiMs });
    var z = cadre('Code envoyé à ' + envoyeA + '.');
    var f = el('form', 'mt-4');
    f.noValidate = true;
    var titre = el('p', 'text-sm font-semibold', 'Code');
    titre.id = 'livraison-code-titre';
    f.appendChild(titre);
    var montrer = null;
    // La 6e case remplie envoie le code : pas de bouton « Valider ».
    var cases = cases6(function (c) {
      cases.bloquer(true);
      appeler({ action: 'livraison-verifier', code: c }).then(function (d) {
        cases.bloquer(false);
        if (d.status === 'ok') { envoi(null); jeton = d.jeton; memo(jeton); return ouvert(d.livraison); }
        montrer(/^code-/.test(d.status) ? T.code : T.erreur);
        cases.vider();
      });
    });
    f.appendChild(cases.groupe);
    var renvoyer = el('button', LIEN_BTN + ' mt-4 disabled:no-underline disabled:text-ink-soft disabled:opacity-100');
    renvoyer.type = 'button';
    montrer = ligneMessage(f, true); // entre les cases et « Renvoyer un code »
    f.appendChild(renvoyer);
    f.addEventListener('submit', function (e) { e.preventDefault(); });

    // « Renvoyer un code » grisé avec un décompte, puis cliquable.
    var minuteur = null;
    function decompte() {
      if (!renvoyer.isConnected) return clearInterval(minuteur); // écran quitté
      var reste = Math.ceil((envoiMs + ATTENTE_RENVOI * 1000 - Date.now()) / 1000);
      renvoyer.disabled = reste > 0;
      renvoyer.textContent = reste > 0 ? 'Renvoyer un code dans ' + reste + ' s' : 'Renvoyer un code';
      if (reste <= 0) clearInterval(minuteur);
    }
    renvoyer.addEventListener('click', function () {
      renvoyer.disabled = true;
      appeler({ action: 'livraison-code' }).then(function (d) {
        if (d.status === 'ok') return saisieCode(d.envoye_a);
        renvoyer.disabled = false;
        montrer(d.status === 'trop-de-codes' ? T.tropDeCodes : T.erreur);
      });
    });
    z.appendChild(f);
    decompte(); // une fois le lien dans la page (sinon decompte() croit l'écran quitté)
    minuteur = setInterval(decompte, 1000);
    cases.focus();
  }

  // Six cases d'un chiffre : on avance toute seule à la case suivante, Retour arrière revient en arrière, un code collé
  // (ou proposé par le téléphone depuis le SMS / mail) se répartit dans les cases. La 6e case remplie appelle complet(code).
  function cases6(complet) {
    var groupe = el('div', 'mt-1 flex gap-2');
    groupe.setAttribute('role', 'group');
    groupe.setAttribute('aria-labelledby', 'livraison-code-titre');
    var inputs = [];
    for (var n = 0; n < 6; n++) {
      var i = el('input', 'h-12 w-11 rounded-xl border border-line-strong bg-white text-center text-xl font-semibold focus:outline-none focus:ring-2 focus:ring-primary disabled:bg-lin-100');
      i.inputMode = 'numeric';
      i.autocomplete = n === 0 ? 'one-time-code' : 'off';
      i.setAttribute('aria-label', 'Chiffre ' + (n + 1));
      i.maxLength = 6; // plusieurs chiffres d'un coup (remplissage auto, suggestion du clavier) : répartis dans les cases suivantes
      inputs.push(i);
      groupe.appendChild(i);
    }
    function valeur() { return inputs.map(function (i) { return i.value; }).join(''); }
    // Écrit des chiffres à partir de la case k ; renvoie la case où placer le curseur.
    function remplir(k, chiffres) {
      for (var j = 0; j < chiffres.length && k + j < 6; j++) inputs[k + j].value = chiffres[j];
      return Math.min(k + chiffres.length, 5);
    }
    inputs.forEach(function (i, k) {
      i.addEventListener('input', function () {
        var chiffres = i.value.replace(/\D/g, '');
        i.value = '';
        if (!chiffres) return;
        inputs[remplir(k, chiffres)].focus();
        if (/^\d{6}$/.test(valeur())) complet(valeur());
      });
      i.addEventListener('paste', function (e) {
        var chiffres = ((e.clipboardData && e.clipboardData.getData('text')) || '').replace(/\D/g, '');
        if (!chiffres) return;
        e.preventDefault();
        inputs[remplir(chiffres.length >= 6 ? 0 : k, chiffres)].focus();
        if (/^\d{6}$/.test(valeur())) complet(valeur());
      });
      i.addEventListener('keydown', function (e) {
        if (e.key === 'Backspace' && !i.value && k > 0) { inputs[k - 1].value = ''; inputs[k - 1].focus(); e.preventDefault(); }
        else if (e.key === 'ArrowLeft' && k > 0) inputs[k - 1].focus();
        else if (e.key === 'ArrowRight' && k < 5) inputs[k + 1].focus();
      });
      i.addEventListener('focus', function () { i.select(); });
    });
    return {
      groupe: groupe,
      valeur: valeur,
      vider: function () { inputs.forEach(function (i) { i.value = ''; }); inputs[0].focus(); },
      focus: function () { inputs[0].focus(); },
      bloquer: function (oui) { inputs.forEach(function (i) { i.disabled = oui; }); },
    };
  }

  // ---------- 3. Ouvert : voir et modifier ----------
  function ouvert(l, enregistre) {
    if (!l.modifiable) {
      var z = cadre('Commande envoyée à cette adresse :');
      var bloc = el('div', 'mt-3');
      bloc.appendChild(el('p', 'font-semibold', l.nom));
      bloc.appendChild(el('p', 'whitespace-pre-line', l.adresse));
      if (l.telephone) bloc.appendChild(el('p', 'text-ink-soft', l.telephone));
      z.appendChild(bloc);
      return;
    }
    var zone2 = cadre('Modifiable jusqu’à l’envoi.');
    var f = el('form', 'mt-4 space-y-4');
    f.noValidate = true;
    function champ(titre, nom, valeur, opts) {
      var lab = el('label', 'block text-sm font-semibold', titre);
      var i = el(opts.multi ? 'textarea' : 'input', CHAMP + (opts.multi ? ' py-3' : ' h-12'));
      if (opts.multi) i.rows = 3; else i.type = opts.type || 'text';
      i.name = nom; i.value = valeur || ''; i.maxLength = opts.max;
      if (opts.auto) i.autocomplete = opts.auto;
      lab.appendChild(i);
      f.appendChild(lab);
      return i;
    }
    var nom = champ('Destinataire', 'nom', l.nom, { max: 200, auto: 'name' });
    var adresse = champ('Adresse', 'adresse', l.adresse, { max: 500, multi: true, auto: 'street-address' });
    var tel = champ('Téléphone (facultatif)', 'telephone', l.telephone, { max: 40, type: 'tel', auto: 'tel' });
    // Seuls les caractères acceptés par le serveur passent : pas de message d'erreur à prévoir.
    tel.addEventListener('input', function () {
      var propre = tel.value.replace(/[^0-9+().\- ]/g, '');
      if (propre !== tel.value) tel.value = propre;
    });
    var b = el('button', BOUTON, 'Enregistrer');
    b.type = 'submit';
    f.appendChild(b);
    var montrer = ligneMessage(f);
    if (enregistre) montrer('Adresse enregistrée.', true);
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!nom.value.trim() || !adresse.value.trim()) return montrer(T.saisie);
      b.disabled = true;
      appeler({ action: 'livraison-modifier', jeton: jeton, nom: nom.value, adresse: adresse.value, telephone: tel.value })
        .then(function (d) {
          b.disabled = false;
          if (d.status === 'ok') return ouvert(d.livraison, true);
          if (d.status === 'jeton') { jeton = null; memo(null); return ferme(T.jeton); }
          if (d.status === 'envoyee') return recharger(); // partie entre-temps : on affiche l'adresse en lecture seule
          montrer(d.status === 'invalid' ? T.saisie : T.erreur);
        });
    });
    zone2.appendChild(f);
  }

  function recharger() {
    appeler({ action: 'livraison', jeton: jeton }).then(function (d) {
      if (d.status === 'ok') return ouvert(d.livraison);
      jeton = null; memo(null);
      ferme();
    });
  }

  // ---------- Branchement ----------
  document.addEventListener('commande:affichee', function (e) {
    auth = e.detail.auth;
    numero = e.detail.order.number;
    // Commande annulée (ou annulation demandée) : plus rien à livrer, l'espace disparaît.
    if (e.detail.order.status === 'CANCELLED' || e.detail.order.status === 'REFUNDED' || e.detail.order.annulation_demandee) { zone.textContent = ''; zone.classList.add('hidden'); return; }
    try { jeton = sessionStorage.getItem(CLE + numero); } catch (err) { jeton = null; }
    zone.classList.remove('hidden');
    var v = jeton ? null : dernierEnvoi();
    if (jeton) recharger(); else if (v) saisieCode(v.a, v.t); else ferme();
  });
  document.addEventListener('commande:annulation', function () { zone.textContent = ''; zone.classList.add('hidden'); });
  document.addEventListener('commande:fermee', function () {
    if (numero) { memo(null); envoi(null); }
    auth = numero = jeton = null;
    zone.textContent = '';
    zone.classList.add('hidden');
  });
})();
