// Page « Suivre ma commande » : envoie numéro + e-mail à /api/commande et affiche le résultat.
(function () {
  var form = document.getElementById('commande-form');
  if (!form) return;
  var bouton = document.getElementById('commande-bouton');
  var message = document.getElementById('commande-message');
  var resultat = document.getElementById('commande-resultat');
  var derniereAuth = null; // pour réafficher la commande après une annulation
  var ORDRE = ['TO_PREPARE', 'PREPARING', 'SENT'];
  var ERREURS = {
    none: 'On ne trouve pas cette commande. Vérifiez le numéro (dans le mail qu’on vous a envoyé) et l’e-mail utilisé pour payer.',
    wait: 'Beaucoup d’essais d’un coup : réessayez dans 10 minutes.',
    lien: 'Ce lien de suivi ne fonctionne pas (peut-être coupé en le copiant). Entrez votre numéro de commande et l’e-mail utilisé.',
    error: 'Petit souci de notre côté. Réessayez dans un instant, ou écrivez-nous à contact@cleva-games.fr.',
  };

  // Environnement de test (local seulement) : le numéro et l'e-mail de la dernière commande
  // affichée sont retenus, pour ne pas revenir au formulaire à chaque rechargement. Jamais sur le site en ligne.
  var TEST = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  var MEMOIRE = 'cleva-commande-test';

  function el(id) { return document.getElementById(id); }

  // Carte de suivi repliable, sur mobile seulement (grand écran : toujours dépliée).
  var GRAND = window.matchMedia('(min-width: 1024px)');
  function plierSuivi(plie) {
    el('commande-suivi-corps').classList.toggle('max-lg:hidden', plie);
    el('commande-r-resume').classList.toggle('max-lg:block', plie);
    el('commande-suivi-chevron').classList.toggle('rotate-180', !plie);
    el('commande-suivi-bouton').setAttribute('aria-expanded', String(!plie));
  }
  el('commande-suivi-bouton').addEventListener('click', function () {
    if (GRAND.matches) return;
    plierSuivi(el('commande-suivi-bouton').getAttribute('aria-expanded') === 'true');
  });
  // Envoyé par commande-dossier.js à l'arrivée : true s'il reste des infos de jeu à remplir.
  document.addEventListener('suivi:plier', function (ev) { plierSuivi(!!ev.detail); });
  function erreur(texte) {
    message.textContent = texte;
    message.classList.toggle('hidden', !texte);
  }
  // « 28 novembre 2026 à 14:32 », heure de Paris.
  function dateHeure(iso) {
    var d = new Date(iso);
    return 'le ' + d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris' }) +
      ' à ' + d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
  }
  // Date d'envoi estimée, tant que la commande n'est pas partie. Pour l'instant la même pour tout le monde (premières
  // commandes) ; le serveur pourra en donner une par commande (estimated_ship_date) quand on saura la calculer.
  var ENVOI_ESTIME = '2027-01-11';

  function jourMois(d) { return dateLongue(d).replace(/ \d{4}$/, ''); } // « 11 janvier »

  // Jour en France d'une date ISO avec heure : « 4 décembre 2026 ».
  function jourParis(iso) {
    return new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris' });
  }

  // Frise d'une commande annulée : reçue → annulée (ou rétractation reçue) → remboursement : prévu avant J+14 pour une
  // annulation, à réception des boîtes pour une rétractation ; « Remboursée le … » une fois passée en « Remboursée »
  // dans cleva gestion.
  function friseAnnulee(o) {
    var rembourse = o.status === 'REFUNDED';
    var retractation = o.annulation_origine === 'retractation';
    var avant = o.annulation_demandee ? jourParis(new Date(Date.parse(o.annulation_demandee) + 14 * 864e5).toISOString()) : '';
    var etapes = [
      { nom: 'Commande reçue', quand: o.ordered_at ? dateHeure(o.ordered_at) : '', faite: true },
      { nom: retractation ? 'Rétractation reçue' : 'Commande annulée', quand: o.annulation_demandee ? 'le ' + jourParis(o.annulation_demandee) : '', faite: true },
      rembourse
        ? { nom: 'Remboursée', quand: o.rembourse_le ? 'le ' + jourParis(o.rembourse_le) : '', faite: true }
        : { nom: retractation ? 'Remboursement à réception des boîtes' : (avant ? 'Remboursement prévu avant le ' + avant : 'Remboursement en cours'), quand: '', faite: false },
    ];
    var ol = document.createElement('ol');
    ol.id = 'commande-frise-annulee';
    ol.className = 'mt-6';
    ol.setAttribute('aria-label', 'Étapes de l’annulation');
    etapes.forEach(function (e, i) {
      var li = document.createElement('li');
      li.className = 'relative flex gap-4' + (i < etapes.length - 1 ? ' pb-6' : '');
      if (i < etapes.length - 1) {
        var trait = document.createElement('span');
        trait.className = 'absolute left-[9px] top-7 bottom-0 w-0.5 ' + (etapes[i + 1].faite ? 'bg-emerald-600' : 'bg-line-strong');
        trait.setAttribute('aria-hidden', 'true');
        li.appendChild(trait);
      }
      var point = document.createElement('span');
      point.setAttribute('aria-hidden', 'true');
      point.className = 'relative mt-1 h-5 w-5 shrink-0 rounded-full border-2 flex items-center justify-center ' +
        (e.faite ? 'bg-emerald-600 border-emerald-600' : 'bg-primary border-primary');
      point.innerHTML = e.faite
        ? '<svg class="h-3 w-3 text-white" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.5l2.2 2.2L9.5 3.8"/></svg>'
        : '<span class="absolute inset-0 rounded-full bg-primary opacity-60 motion-safe:animate-ping"></span>';
      li.appendChild(point);
      var texte = document.createElement('div');
      var nom = document.createElement('p');
      nom.className = i === etapes.length - 1 ? 'font-semibold' : 'text-ink-soft';
      nom.textContent = e.nom;
      texte.appendChild(nom);
      if (e.quand) {
        var q = document.createElement('p');
        q.className = 'text-sm text-ink-soft';
        q.textContent = e.quand;
        texte.appendChild(q);
      }
      li.appendChild(texte);
      if (i === etapes.length - 1) li.setAttribute('aria-current', 'step');
      ol.appendChild(li);
    });
    return ol;
  }

  function dateLongue(d) {
    return new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  }

  // Environnement de test : tant que le serveur ne fournit ni l'heure de commande, ni la date d'envoi, ni le lien de
  // suivi, on montre des valeurs d'exemple pour voir le rendu. Jamais sur le site en ligne.
  function avecExemples(o) {
    if (!TEST) return o;
    var x = Object.assign({}, o);
    if (!x.ordered_at) x.ordered_at = '2026-11-28T13:32:00Z';
    if (x.status === 'SENT' && !x.sent_at) x.sent_at = '2026-12-02';
    if (x.status === 'SENT' && !x.tracking_url) x.tracking_url = 'https://www.laposte.fr/outils/suivre-vos-envois';
    return x;
  }

  // o : la commande ; dossier : le dossier de jeu sauvegardé (ou null) ; auth : { numero, email }, gardés en mémoire
  // pour les sauvegardes du dossier (le serveur les revérifie à chaque fois).
  function afficher(o, dossier, auth) {
    o = avecExemples(o);
    // Le numéro ne se coupe jamais au tiret (mobile).
    var titre = el('commande-titre');
    var num = document.createElement('span');
    num.className = 'whitespace-nowrap';
    num.textContent = o.number;
    titre.textContent = 'Commande ';
    titre.appendChild(num);
    el('commande-autre').classList.remove('hidden');
    var n = o.box_count || 0;
    el('commande-boites-nombre').textContent = n + (n > 1 ? ' boîtes' : ' boîte');
    el('commande-boites').classList.toggle('hidden', !n || o.status === 'CANCELLED' || o.status === 'REFUNDED' || !!o.annulation_demandee);
    derniereAuth = auth;
    // Commande annulée (ou annulation demandée) : le suivi seul, centré et plus large ; ni « Commande », ni
    // « Livraison », ni dossier de jeu (chaque script se masque de lui-même).
    var annulee = o.status === 'CANCELLED' || o.status === 'REFUNDED' || !!o.annulation_demandee;
    el('commande-annonce').textContent = '';
    var frise = resultat.querySelector('[aria-label="Étapes de la commande"]');
    frise.classList.toggle('hidden', annulee);
    var ancienne = el('commande-frise-annulee');
    if (ancienne) ancienne.remove();
    if (annulee) frise.parentNode.insertBefore(friseAnnulee(o), frise);
    var carte = resultat.firstElementChild;
    ['lg:sticky', 'lg:top-[296px]'].forEach(function (c) { carte.classList.toggle(c, !annulee); });
    ['w-full', 'max-w-2xl', 'mx-auto'].forEach(function (c) { carte.classList.toggle(c, annulee); });
    var rang = ORDRE.indexOf(o.status);
    var estime = o.status !== 'SENT' ? (o.estimated_ship_date || ENVOI_ESTIME) : '';
    var quand = { TO_PREPARE: o.ordered_at ? dateHeure(o.ordered_at) : '', SENT: o.sent_at ? 'le ' + dateLongue(o.sent_at) : '' };
    Array.prototype.forEach.call(resultat.querySelectorAll('[data-etape]'), function (li, i) {
      // Réalisée : les étapes passées, et l'étape actuelle si c'est un fait accompli (reçue, envoyée).
      // En cours : seulement « En préparation » tant que la commande n'est pas partie.
      var enCours = i === rang && li.dataset.etape === 'PREPARING';
      var faite = i < rang || (i === rang && !enCours);
      var aVenir = !faite && !enCours;
      var point = li.querySelector('[data-point]');
      point.classList.toggle('bg-emerald-600', faite);
      point.classList.toggle('border-emerald-600', faite);
      point.classList.toggle('bg-primary', enCours);
      point.classList.toggle('border-primary', enCours);
      point.classList.toggle('bg-white', aVenir);
      point.classList.toggle('border-line-strong', aVenir);
      li.querySelector('[data-check]').classList.toggle('hidden', !faite);
      li.querySelector('[data-pulse]').classList.toggle('hidden', !enCours); // pulsation de l'étape en cours
      var trait = li.querySelector('[data-trait]');
      if (trait) {
        trait.classList.toggle('bg-emerald-600', i < rang);
        trait.classList.toggle('bg-line-strong', i >= rang);
      }
      var nom = li.querySelector('[data-nom]');
      // Tant que ce n'est pas parti, l'étape « Envoyée » annonce directement la date estimée.
      if (li.dataset.etape === 'SENT') nom.textContent = !faite && estime ? 'Envoi prévu le ' + jourMois(estime) : 'Envoyée';
      nom.classList.toggle('text-ink-soft', aVenir);
      nom.classList.toggle('font-semibold', i === rang);
      var q = li.querySelector('[data-quand]');
      if (q) {
        var texte = faite ? quand[li.dataset.etape] : '';
        q.textContent = texte;
        q.classList.toggle('hidden', !texte);
      }
      if (i === rang) { li.setAttribute('aria-current', 'step'); el('commande-r-resume').textContent = nom.textContent +
        (estime ? ' · envoi prévu le ' + jourMois(estime) : ''); }
      else li.removeAttribute('aria-current');
    });
    var suivi = el('commande-r-suivi');
    var lien = o.status === 'SENT' && /^https:\/\//.test(o.tracking_url || '') ? o.tracking_url : '';
    suivi.href = lien || '#';
    suivi.classList.toggle('hidden', !lien);
    if (annulee) el('commande-r-resume').textContent = o.status === 'REFUNDED' ? 'Remboursée' : 'Annulée';
    plierSuivi(false); // dépliée par défaut ; commande-dossier.js la replie s'il reste des infos de jeu à remplir
    form.classList.add('hidden');
    resultat.classList.remove('hidden');
    document.dispatchEvent(new CustomEvent('commande:affichee', { detail: { order: o, dossier: dossier || null, auth: auth } }));
    if (TEST) try { localStorage.setItem(MEMOIRE, JSON.stringify(auth)); } catch (e) { /* tant pis */ }
  }

  // auth : { numero, email } (formulaire) ou { lien } (lien de suivi du mail).
  function chercher(auth) {
    erreur('');
    bouton.disabled = true;
    fetch('/api/commande', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(auth),
    })
      .then(function (r) { return r.json().catch(function () { return { status: 'error' }; }); })
      .then(function (data) {
        if (data.status === 'ok') afficher(data.order, data.dossier, auth);
        else {
          if (auth.lien) try { sessionStorage.removeItem(LIEN); } catch (e) { /* rien */ }
          erreur(auth.lien && data.status === 'none' ? ERREURS.lien : ERREURS[data.status] || ERREURS.error);
        }
      })
      .catch(function () { erreur(ERREURS.error); })
      .then(function () { bouton.disabled = false; });
  }

  // Annulation faite (scripts/commande-annulation.js) : on réaffiche la commande à jour, suivi seul.
  document.addEventListener('commande:annulation', function (e) { afficher(e.detail.order, null, derniereAuth); });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var numero = form.numero.value.trim();
    var email = form.email.value.trim();
    if (!numero || !email) return erreur('Il nous faut le numéro de commande et l’e-mail.');
    chercher({ numero: numero, email: email });
  });

  el('commande-autre').addEventListener('click', function () {
    resultat.classList.add('hidden');
    form.classList.remove('hidden');
    el('commande-titre').textContent = 'Ma commande';
    el('commande-autre').classList.add('hidden');
    document.dispatchEvent(new CustomEvent('commande:fermee'));
    try { localStorage.removeItem(MEMOIRE); sessionStorage.removeItem(LIEN); } catch (e) { /* tant pis */ }
    form.reset();
    form.numero.focus();
  });

  // Lien de suivi du mail : cleva-games.fr/commande#CLV-….<jeton>. On l'efface aussitôt de la barre d'adresse (rien à
  // partager par erreur dans une capture ou un copier-coller) ; il reste le temps de l'onglet, pour les rechargements.
  var LIEN = 'cleva-commande-lien';
  var lien = /^#CLV-[A-Za-z0-9]+\.[A-Za-z0-9_-]{22}$/.test(location.hash) ? location.hash.slice(1) : null;
  if (lien) {
    history.replaceState(null, '', location.pathname + location.search);
    try { sessionStorage.setItem(LIEN, lien); } catch (e) { /* rien */ }
  } else {
    try { lien = sessionStorage.getItem(LIEN); } catch (e) { /* rien */ }
  }
  if (lien) chercher({ lien: lien });
  else if (TEST) {
    var retenue = null;
    try { retenue = JSON.parse(localStorage.getItem(MEMOIRE)); } catch (e) { /* rien */ }
    if (retenue && retenue.numero && retenue.email) chercher(retenue);
  }
})();
