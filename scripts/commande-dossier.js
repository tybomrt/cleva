// Page « Suivre ma commande » : formulaire du dossier de jeu (prénoms, noms, genres, photos des mariés et des témoins).
// « Sauvegarder » envoie tout à /api/commande (avec le numéro et l'e-mail, revérifiés par le serveur) : le mariage est
// enregistré dans la base des dossiers, reconnu aussitôt par le jeu et visible dans l'administration.
// Aucune vérification à la main : ce qui est sauvegardé part tel quel dans le jeu. Deux états seulement : à remplir
// (badge « X / 5 rempli ») et mariage passé (verrouillé). Affiché par l'événement « commande:affichee » (scripts/commande.js).
(function () {
  var zone = document.getElementById('dossier');
  if (!zone) return;

  // Grand écran : suivi à gauche, dossier à droite (seulement quand le dossier est là).
  var DEUX_COLONNES = 'lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]';
  var SIZE = 144; // comme l'admin : photo carrée 144 px, en JPEG
  var MAX = 60;
  var PERSONNES = [
    { role: 'marie1', groupe: 'maries', titre: ['Marié·e 1', 'Le marié', 'La mariée'], nom: true },
    { role: 'marie2', groupe: 'maries', titre: ['Marié·e 2', 'Le marié', 'La mariée'], nom: true },
    { role: 'temoin1', groupe: 'temoins', titre: ['Témoin 1', 'Le témoin', 'La témoin'], nom: false },
    { role: 'temoin2', groupe: 'temoins', titre: ['Témoin 2', 'Le témoin', 'La témoin'], nom: false },
  ];
  var ETATS = {
    remplir: { badge: 'À remplir', classes: 'bg-brick-200 text-accent-text' },
    passe: { badge: 'Mariage passé', classes: 'bg-lin-200 text-ink' },
  };


  var commande = null;
  var auth = null; // { numero, email } ou { lien } de la commande affichée
  var photos = {}; // rôle → data URL JPEG (ou absent)

  function el(tag, classes, text) {
    var e = document.createElement(tag);
    if (classes) e.className = classes;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function aujourdhui() { return new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' }); } // AAAA-MM-JJ

  // ---------- Construction ----------

  // Astérisque des champs obligatoires (expliqué sous le sous-titre du dossier).
  function etoile() {
    var e = el('span', 'text-accent-text', ' *');
    e.setAttribute('aria-hidden', 'true');
    return e;
  }

  function champ(label, name, attrs, obligatoire) {
    var l = el('label', 'block');
    var titre = el('span', 'block text-sm font-semibold', label);
    if (obligatoire) titre.appendChild(etoile());
    l.appendChild(titre);
    var i = el('input', 'mt-1 w-full rounded-xl border border-line-strong bg-white px-4 h-12 text-base focus:outline-none focus:ring-2 focus:ring-primary disabled:bg-lin-100');
    i.name = name;
    for (var k in attrs) i.setAttribute(k, attrs[k]);
    if (obligatoire) i.setAttribute('aria-required', 'true');
    l.appendChild(i);
    return l;
  }

  // Une ligne par personne (et une pour la date) : un résumé cliquable, et un panneau qui se déplie en dessous.
  // Une seule ligne ouverte à la fois.
  function ligne(cle, rendrePanneau) {
    var li = el('li');
    li.dataset.ligne = cle;
    // Toute la tête de ligne ouvre / ferme ; le chevron pivote quand la ligne est ouverte.
    var tete = el('div', 'flex items-center gap-4 p-4 sm:px-6 cursor-pointer');
    var avatar = el('span', 'shrink-0 w-12 h-12 rounded-full overflow-hidden flex items-center justify-center font-semibold');
    avatar.dataset.avatar = '';
    avatar.setAttribute('aria-hidden', 'true');
    tete.appendChild(avatar);
    var textes = el('div', 'flex-1 min-w-0');
    var titre = el('p', 'text-xs text-ink-soft');
    titre.dataset.titre = '';
    textes.appendChild(titre);
    var resume = el('p', 'truncate');
    resume.dataset.resume = '';
    textes.appendChild(resume);
    tete.appendChild(textes);
    var ok = el('span', 'hidden shrink-0 w-6 h-6 rounded-full bg-emerald-600 text-white flex items-center justify-center');
    ok.dataset.ok = '';
    ok.innerHTML = '<svg class="h-3 w-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 6.5l2.2 2.2L9.5 3.8"/></svg>';
    tete.appendChild(ok);
    var ko = el('span', 'hidden shrink-0 w-6 h-6 rounded-full bg-red-600 text-white flex items-center justify-center');
    ko.dataset.erreur = '';
    ko.innerHTML = '<svg class="h-3.5 w-3.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 2.8v4"/><path d="M6 9.2v.1"/></svg>';
    ko.setAttribute('role', 'img');
    ko.setAttribute('aria-label', 'À compléter');
    tete.appendChild(ko);
    var action = el('button', 'shrink-0 -m-2 p-2 rounded-full text-ink-soft hover:text-ink transition-colors');
    action.type = 'button';
    action.dataset.action = '';
    action.setAttribute('aria-expanded', 'false');
    action.innerHTML = '<svg class="h-5 w-5 transition-transform" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 7.5l5 5 5-5"/></svg>';
    tete.appendChild(action);
    tete.addEventListener('click', function () {
      if (zone.querySelector('form').dataset.bloque === '1') return;
      ouvrir(li.classList.contains('ouverte') ? null : cle);
    });
    li.appendChild(tete);

    var panneau = el('div', 'hidden px-4 sm:px-6 pb-6');
    panneau.dataset.panneau = '';
    rendrePanneau(panneau);
    li.appendChild(panneau);
    return li;
  }

  function panneauPersonne(p) {
    return function (panneau) {
      var champs = el('div', 'grid gap-4 min-w-0');
      var noms = el('div', p.nom ? 'grid gap-3 sm:grid-cols-2' : 'grid gap-3 sm:max-w-xs');
      var oblig = p.groupe === 'maries'; // mariés obligatoires ; témoins facultatifs
      noms.appendChild(champ('Prénom', p.role + '_prenom', { maxlength: MAX, autocomplete: 'off', autocapitalize: 'words' }, oblig));
      if (p.nom) noms.appendChild(champ('Nom', p.role + '_nom', { maxlength: MAX, autocomplete: 'off', autocapitalize: 'words' }, oblig));
      champs.appendChild(noms);
      // Photo : un simple champ avec bouton. Elle s'affiche dans la pastille de la ligne (pas de second aperçu ici).
      var photo = el('div', 'flex flex-wrap items-center gap-x-3 gap-y-2');
      photo.dataset.photo = p.role;
      champs.appendChild(photo);
      // Le jeu a seulement besoin de savoir s'il écrit « il » ou « elle » (h / f, comme dans l'admin) : on ne demande que ça.
      var bloc = el('div', 'flex flex-wrap items-center gap-x-3 gap-y-2'); // question et boutons sur la même ligne (passent dessous si trop étroit)
      var question = el('p', 'text-sm font-semibold');
      question.id = 'dossier-q-' + p.role;
      question.dataset.question = '';
      bloc.appendChild(question);
      var genre = el('div', 'flex gap-2');
      genre.setAttribute('role', 'radiogroup');
      genre.setAttribute('aria-labelledby', question.id);
      [['h', 'il'], ['f', 'elle']].forEach(function (g) {
        var l = el('label', 'cursor-pointer');
        var r = el('input', 'peer sr-only');
        r.type = 'radio'; r.name = p.role + '_genre'; r.value = g[0];
        l.appendChild(r);
        l.appendChild(el('span', 'inline-flex items-center justify-center min-w-[4.5rem] h-10 px-4 rounded-full border border-line-strong bg-white text-sm peer-checked:bg-ink peer-checked:text-white peer-checked:border-ink peer-focus-visible:ring-2 peer-focus-visible:ring-primary peer-disabled:opacity-60', g[1]));
        genre.appendChild(l);
      });
      bloc.appendChild(genre);
      champs.appendChild(bloc);
      panneau.appendChild(champs);
    };
  }

  function panneauDate(panneau) {
    var d = el('div', 'sm:max-w-xs');
    d.appendChild(champ('Date du mariage', 'wedding_date', { type: 'date' }, true));
    panneau.appendChild(d);
  }

  function construire() {
    zone.textContent = '';
    // Grand écran : même hauteur que le titre de la carte de suivi (bordure 1 px + p-8).
    var tete = el('div', 'flex flex-wrap items-center gap-3 lg:pt-[33px]');
    tete.appendChild(el('h2', 'font-display text-xl sm:text-2xl lg:text-3xl', 'Personnaliser le jeu'));
    var badge = el('span', 'inline-flex items-center h-8 px-3 rounded-full text-sm font-semibold');
    badge.id = 'dossier-badge';
    tete.appendChild(badge);
    zone.appendChild(tete);

    var f = el('form', 'mt-6');
    f.id = 'dossier-form';
    f.noValidate = true;

    var liste = el('ul', 'rounded-3xl border border-line-strong divide-y divide-line overflow-hidden');
    liste.appendChild(ligne('date', panneauDate));
    PERSONNES.forEach(function (p) { liste.appendChild(ligne(p.role, panneauPersonne(p))); });
    f.appendChild(liste);

    // Légende des astérisques : sous la liste, juste au-dessus de « Sauvegarder ».
    var legende = el('p', 'mt-3 text-sm text-ink-soft');
    legende.appendChild(document.createTextNode('Les champs marqués d’un'));
    legende.appendChild(etoile());
    legende.appendChild(document.createTextNode(' sont obligatoires.'));
    f.appendChild(legende);

    var msg = el('div', 'mt-4 empty:hidden'); // bannière de retour (sauvegardé / il manque…), même composant que celles du haut
    msg.id = 'dossier-message';
    msg.setAttribute('role', 'alert');
    f.appendChild(msg);

    var bouton = el('button', 'mt-6 inline-flex items-center rounded-full bg-primary px-7 h-12 font-semibold text-white hover:bg-primary-hover transition-colors disabled:opacity-60');
    bouton.type = 'submit';
    bouton.id = 'dossier-bouton';
    f.appendChild(bouton);

    f.addEventListener('submit', envoyer);
    f.addEventListener('input', majTout);
    f.addEventListener('change', majTout);
    zone.appendChild(f);
  }

  function ouvrir(cle) {
    Array.prototype.forEach.call(zone.querySelectorAll('[data-ligne]'), function (li) {
      var ouverte = li.dataset.ligne === cle;
      li.classList.toggle('ouverte', ouverte);
      li.classList.toggle('bg-surface/60', ouverte);
      li.querySelector('[data-panneau]').classList.toggle('hidden', !ouverte);
      li.querySelector('[data-action]').setAttribute('aria-expanded', String(ouverte));
    });
    majTout();
  }

  // ---------- Résumés des lignes ----------

  function genreDe(f, role) { return (f.querySelector('input[name="' + role + '_genre"]:checked') || {}).value; }

  function personneComplete(f, p) {
    return !!genreDe(f, p.role) && !!f.elements[p.role + '_prenom'].value.trim() &&
      (!p.nom || !!f.elements[p.role + '_nom'].value.trim());
  }

  function majLigne(f, li, complete, titre, resume, avatar, obligatoire) {
    var t = li.querySelector('[data-titre]');
    t.textContent = titre;
    if (obligatoire) t.appendChild(etoile()); // visible même ligne pliée
    var r = li.querySelector('[data-resume]');
    r.textContent = resume || 'Pas encore rempli';
    r.className = 'truncate ' + (resume ? 'font-semibold' : 'text-ink-soft');
    li.querySelector('[data-ok]').classList.toggle('hidden', !complete);
    var a = li.querySelector('[data-avatar]');
    a.textContent = '';
    a.className = 'shrink-0 w-12 h-12 rounded-full overflow-hidden flex items-center justify-center font-semibold ' +
      (avatar.plein ? 'bg-primary text-white'
        : avatar.trait ? 'bg-white border border-line-strong text-ink' // rempli, sans fond (date)
        : 'bg-white border-2 border-dashed border-line-strong text-ink-soft'); // pointillés = pas encore rempli
    if (avatar.photo) {
      var img = el('img', 'w-full h-full object-cover');
      img.src = avatar.photo; img.alt = '';
      a.appendChild(img);
    } else if (avatar.svg) {
      a.innerHTML = avatar.svg;
    } else {
      a.textContent = avatar.texte;
    }
    var action = li.querySelector('[data-action]');
    var bloque = f.dataset.bloque === '1';
    var ouverte = li.classList.contains('ouverte');
    action.classList.toggle('hidden', bloque);
    action.querySelector('svg').classList.toggle('rotate-180', ouverte);
    action.setAttribute('aria-label', (ouverte ? 'Fermer : ' : (resume ? 'Modifier : ' : 'Remplir : ')) + titre);
    li.querySelector('div').classList.toggle('cursor-pointer', !bloque);
  }

  var CALENDRIER = '<svg class="h-5 w-5" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><rect x="3" y="4.5" width="14" height="12" rx="2"/><path d="M3 8.5h14M7 3v3M13 3v3"/></svg>';

  function majTout() {
    var f = document.getElementById('dossier-form');
    if (!f) return;
    var faits = 0;
    PERSONNES.forEach(function (p, i) {
      var li = zone.querySelector('[data-ligne="' + p.role + '"]');
      var g = genreDe(f, p.role);
      var prenom = f.elements[p.role + '_prenom'].value.trim();
      var nom = p.nom ? f.elements[p.role + '_nom'].value.trim() : '';
      var complete = personneComplete(f, p);
      if (complete) faits++;
      majLigne(f, li, complete, (g === 'h' ? p.titre[1] : g === 'f' ? p.titre[2] : p.titre[0]) + (p.groupe === 'temoins' ? ' · facultatif' : ''),
        (prenom + ' ' + nom).trim(),
        { photo: photos[p.role], plein: !!prenom || !!photos[p.role], texte: prenom ? prenom.charAt(0).toUpperCase() : String(i + 1) },
        p.groupe === 'maries');
      var q = li.querySelector('[data-question]');
      q.textContent = 'Dans le jeu, on parle ' +
        (!prenom ? 'de cette personne' : (/^[aeiouyhàâäéèêëîïôöûüœ]/i.test(prenom) ? 'd’' : 'de ') + prenom) + ' avec'; // d’Alex, de Camille
      if (p.groupe === 'maries') q.appendChild(etoile());
      q.appendChild(document.createTextNode(' :'));
    });
    var date = f.elements.wedding_date.value;
    if (date) faits++;
    majLigne(f, zone.querySelector('[data-ligne="date"]'), !!date, 'Date du mariage', date ? dateLongue(date) : '',
      { svg: CALENDRIER, trait: !!date }, true);
    var badge = document.getElementById('dossier-badge');
    if (badge.dataset.etat === 'remplir') badge.textContent = faits + ' / 5 rempli';
    appliquerErreurs(f);
    majBannieres(f);
  }

  // ---------- Bannières « il manque… » ----------
  // Date ou mariés incomplets : les invités ne pourront pas retrouver le dossier, donc pas de jeu.
  // Témoins ou photos manquants : le jeu se rabat sur des prénoms / photos génériques.

  function nomDe(f, p) {
    var prenom = f.elements[p.role + '_prenom'].value.trim();
    if (prenom) return prenom;
    var g = genreDe(f, p.role);
    var t = g === 'h' ? p.titre[1] : g === 'f' ? p.titre[2] : p.titre[0];
    return t.charAt(0).toLowerCase() + t.slice(1);
  }
  function de(nom) { return (/^[aeiouyhàâäéèêëîïôöûüœ]/i.test(nom) ? 'd’' : 'de ') + nom; }
  function liste(mots) { return mots.length < 2 ? mots.join('') : mots.slice(0, -1).join(', ') + ' et ' + mots[mots.length - 1]; }
  var ALERTE = '<svg class="h-5 w-5 shrink-0 mt-0.5" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M10 3.5l7 12.5H3z" stroke-linejoin="round"/><path d="M10 8.5v3.5M10 14.4v.1"/></svg>';
  var INFO = '<svg class="h-5 w-5 shrink-0 mt-0.5" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="M10 9v4.5M10 6.4v.1"/></svg>';

  function banniere(icone, classes, titre, texte) {
    var b = el('div', 'flex gap-3 rounded-2xl border px-4 py-3 ' + classes);
    b.innerHTML = icone;
    var t = el('div', 'min-w-0');
    t.appendChild(el('p', 'font-semibold', titre));
    t.appendChild(el('p', 'text-sm', texte));
    b.appendChild(t);
    return b;
  }

  // Une seule bannière, choisie à l'arrivée sur la page (arrivee = true). Pendant la saisie, elle peut seulement se mettre
  // à jour ou disparaître quand ce qu'elle signale est réglé : jamais en apparaître une, ni passer de l'une à l'autre.
  var banniereAffichee = null; // 'essentiel' | 'generique' | null

  function majBannieres(f, arrivee) {
    // Les bannières sont en haut de la page (templates/pages/commande.html), au-dessus du suivi et du dossier.
    var zoneB = document.getElementById('dossier-bannieres');
    var dateManque = !f.elements.wedding_date.value, maries = [], temoins = [], sansPhoto = [];
    PERSONNES.forEach(function (p) {
      var complete = personneComplete(f, p);
      if (p.groupe === 'maries' && !complete) maries.push(nomDe(f, p));
      if (p.groupe === 'temoins' && !complete) temoins.push(nomDe(f, p));
      // Photo : seulement pour une personne déjà nommée (une personne vide sera de toute façon générique).
      if (!photos[p.role] && f.elements[p.role + '_prenom'].value.trim()) sansPhoto.push(nomDe(f, p));
    });
    var generique = [];
    if (temoins.length) generique.push(temoins.length === 2 ? 'les deux témoins' : temoins[0]);
    if (sansPhoto.length) generique.push(sansPhoto.length === 1 ? 'la photo ' + de(sansPhoto[0]) : 'les photos ' + de(liste(sansPhoto)));
    var essentiel = dateManque || maries.length > 0;

    if (f.dataset.bloque === '1') banniereAffichee = null;
    else if (arrivee) banniereAffichee = essentiel ? 'essentiel' : generique.length ? 'generique' : null;
    else if ((banniereAffichee === 'essentiel' && !essentiel) || (banniereAffichee === 'generique' && !generique.length)) banniereAffichee = null;

    zoneB.textContent = '';
    if (banniereAffichee === 'essentiel') {
      var manque = [];
      if (dateManque) manque.push('la date du mariage');
      var deuxVides = PERSONNES.every(function (p) { return p.groupe !== 'maries' || !f.elements[p.role + '_prenom'].value.trim(); });
      if (maries.length) manque.push(deuxVides ? 'les infos des mariés' : 'des infos sur ' + liste(maries));
      zoneB.appendChild(banniere(ALERTE, 'border-red-200 bg-red-50 text-red-900',
        'Informations de jeu manquantes',
        'Il manque ' + liste(manque) + '. Sans ces informations, vos invités ne pourront pas accéder aux plateformes du jeu, et donc pas jouer.'));
    } else if (banniereAffichee === 'generique') {
      zoneB.appendChild(banniere(INFO, 'border-amber-200 bg-amber-50 text-amber-900',
        'Toutes les infos ne sont pas remplies',
        'Il manque ' + liste(generique) + '. Sans ces informations, le jeu utilisera des données génériques à la place.'));
    }
  }


  function dateLongue(d) {
    return new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  }

  // ---------- Photos (même recadrage que l'admin) ----------

  function casephoto(role) {
    var slot = zone.querySelector('[data-photo="' + role + '"]');
    var bloque = document.getElementById('dossier-form').dataset.bloque === '1';
    slot.textContent = '';
    slot.classList.toggle('hidden', bloque);
    if (bloque) return;
    slot.appendChild(el('span', 'text-sm font-semibold', 'Photo'));
    var input = el('input', 'sr-only');
    input.type = 'file'; input.accept = 'image/*'; input.tabIndex = -1;
    input.addEventListener('change', function () { if (input.files[0]) chargerPhoto(role, input.files[0]); });
    slot.appendChild(input);
    var choisir = el('button', 'inline-flex items-center h-10 px-4 rounded-full border border-line-strong bg-white text-sm hover:bg-surface transition-colors',
      photos[role] ? 'Changer la photo' : 'Choisir une photo');
    choisir.type = 'button';
    choisir.addEventListener('click', function () { input.click(); });
    slot.appendChild(choisir);
    if (photos[role]) {
      var retirer = el('button', 'text-sm text-ink-soft underline underline-offset-4', 'Retirer');
      retirer.type = 'button';
      retirer.addEventListener('click', function () { delete photos[role]; casephoto(role); majTout(); });
      slot.appendChild(retirer);
    }
  }

  function chargerPhoto(role, file) {
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      var side = Math.min(img.naturalWidth, img.naturalHeight);
      var c = document.createElement('canvas');
      c.width = SIZE; c.height = SIZE;
      var ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, SIZE, SIZE);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, SIZE, SIZE);
      URL.revokeObjectURL(url);
      photos[role] = c.toDataURL('image/jpeg', 0.85);
      casephoto(role);
      majTout();
    };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      message('Photo illisible', 'Essayez avec une photo en JPG ou PNG (sur ordinateur, les photos d’iPhone au format HEIC ne passent pas).', true);
    };
    img.src = url;
  }

  // ---------- État, remplissage, envoi ----------

  var OK = '<svg class="h-5 w-5 shrink-0 mt-0.5" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="M6.8 10.2l2.2 2.2 4.2-4.6"/></svg>';

  // Retour après « Sauvegarder » ou une photo refusée, sous forme de bannière (rouge = erreur, verte = c'est fait).
  var messageErreur = false;
  function message(titre, texte, erreur) {
    var m = document.getElementById('dossier-message');
    m.textContent = '';
    messageErreur = false; // remis à true par envoyer() pour la bannière « Pas encore sauvegardé »
    if (!titre) return;
    m.appendChild(erreur
      ? banniere(ALERTE, 'border-red-200 bg-red-50 text-red-900', titre, texte)
      : banniere(OK, 'border-emerald-200 bg-emerald-50 text-emerald-900', titre, texte));
  }

  function etat(envoi) {
    if (envoi && envoi.locked) return 'passe';
    var date = (envoi && envoi.data.wedding_date) || commande.wedding_date;
    if (date && date < aujourdhui()) return 'passe';
    return 'remplir';
  }

  function afficherEtat(nom) {
    var e = ETATS[nom];
    var badge = document.getElementById('dossier-badge');
    badge.className = 'inline-flex items-center h-8 px-3 rounded-full text-sm font-semibold ' + e.classes;
    badge.textContent = e.badge;
    badge.dataset.etat = nom;
    var f = document.getElementById('dossier-form');
    var bloque = nom === 'passe';
    f.dataset.bloque = bloque ? '1' : '';
    Array.prototype.forEach.call(f.elements, function (i) { i.disabled = bloque; });
    var bouton = document.getElementById('dossier-bouton');
    bouton.classList.toggle('hidden', bloque);
    bouton.textContent = 'Sauvegarder';
    PERSONNES.forEach(function (p) { casephoto(p.role); });
    if (bloque) ouvrir(null);
    majTout();
  }

  function remplir(envoi) {
    var f = document.getElementById('dossier-form');
    var d = envoi ? envoi.data : {};
    photos = envoi ? Object.assign({}, envoi.photos) : {};
    PERSONNES.forEach(function (p) {
      f.elements[p.role + '_prenom'].value = d[p.role + '_prenom'] || '';
      if (p.nom) f.elements[p.role + '_nom'].value = d[p.role + '_nom'] || '';
      Array.prototype.forEach.call(f.querySelectorAll('input[name="' + p.role + '_genre"]'), function (r) {
        r.checked = r.value === d[p.role + '_genre'];
      });
    });
    f.elements.wedding_date.value = d.wedding_date || commande.wedding_date || '';
  }

  // Prénoms et noms : lettres (accents compris), espaces, tirets, apostrophes ; pas d'emoji ni de symbole, pour que les
  // mariés puissent les retaper à l'entrée du jeu. Même règle sur le serveur (api/_lib/client-dossier.mjs).
  var NOM_RE = /^[\p{L}\p{M}][\p{L}\p{M} '’\-]*$/u;
  function nomInvalide(v) { return !!v && !NOM_RE.test(v); }

  // Tous les problèmes du formulaire : [{ role, name, msg }] (name = nom du champ, ou role + '_genre' pour il / elle).
  function erreurs(f) {
    var liste = [];
    var d = f.elements.wedding_date.value;
    if (!d) liste.push({ role: 'date', name: 'wedding_date', msg: 'Il manque la date du mariage.' });
    else if (d < aujourdhui()) liste.push({ role: 'date', name: 'wedding_date', msg: 'Cette date est déjà passée. Une petite faute de frappe ?' });
    PERSONNES.forEach(function (p) {
      var t = p.titre[0];
      // Témoins facultatifs (prénoms génériques à la place) ; mais un prénom donné demande « il » ou « elle ».
      if (p.groupe === 'temoins' && !f.elements[p.role + '_prenom'].value.trim()) return;
      var prenom = f.elements[p.role + '_prenom'].value.trim();
      var nom = p.nom ? f.elements[p.role + '_nom'].value.trim() : '';
      var signes = ' : des lettres seulement (accents, tirets et apostrophes acceptés).';
      if (!prenom) liste.push({ role: p.role, name: p.role + '_prenom', msg: 'Il manque le prénom de ' + t + '.' });
      else if (nomInvalide(prenom)) liste.push({ role: p.role, name: p.role + '_prenom', msg: 'Prénom de ' + t + signes });
      if (p.nom && !nom) liste.push({ role: p.role, name: p.role + '_nom', msg: 'Il manque le nom de ' + t + '.' });
      else if (nomInvalide(nom)) liste.push({ role: p.role, name: p.role + '_nom', msg: 'Nom de ' + t + signes });
      if (!genreDe(f, p.role)) liste.push({ role: p.role, name: p.role + '_genre', msg: 'Choisissez « il » ou « elle » pour ' + t + '.' });
    });
    return liste;
  }

  // Après un « Sauvegarder » refusé, les erreurs restent signalées (et se mettent à jour à chaque saisie) :
  // rond rouge « ! » sur la ligne pliée, champ en rouge. Elles s'effacent au fur et à mesure qu'on corrige.
  var montrerErreurs = false;
  var ROUGE = ['!border-red-500', 'bg-red-50'];

  function appliquerErreurs(f) {
    var liste = montrerErreurs ? erreurs(f) : [];
    var noms = liste.map(function (e) { return e.name; });
    var roles = liste.map(function (e) { return e.role; });
    var champs = ['wedding_date'];
    PERSONNES.forEach(function (p) { champs.push(p.role + '_prenom'); if (p.nom) champs.push(p.role + '_nom'); });
    champs.forEach(function (n) {
      var i = f.elements[n], ko = noms.indexOf(n) >= 0;
      ROUGE.forEach(function (c) { i.classList.toggle(c, ko); });
      i.previousSibling.classList.toggle('text-red-700', ko); // libellé
      if (ko) i.setAttribute('aria-invalid', 'true'); else i.removeAttribute('aria-invalid');
    });
    PERSONNES.forEach(function (p) {
      var ko = noms.indexOf(p.role + '_genre') >= 0;
      Array.prototype.forEach.call(f.querySelectorAll('input[name="' + p.role + '_genre"] + span'), function (sp) {
        ROUGE.forEach(function (c) { sp.classList.toggle(c, ko); });
      });
      document.getElementById('dossier-q-' + p.role).classList.toggle('text-red-700', ko);
    });
    Array.prototype.forEach.call(zone.querySelectorAll('[data-ligne]'), function (li) {
      var ko = roles.indexOf(li.dataset.ligne) >= 0;
      li.querySelector('[data-erreur]').classList.toggle('hidden', !ko);
      if (ko) li.querySelector('[data-ok]').classList.add('hidden');
    });
    // La bannière « Pas encore sauvegardé » suit les corrections, et s'efface quand tout est corrigé.
    if (messageErreur) {
      if (liste.length) { message('Pas encore sauvegardé', texteErreurs(liste), true); messageErreur = true; }
      else message('');
    }
    return liste;
  }

  function texteErreurs(liste) {
    return liste.length === 1 ? liste[0].msg : 'Il reste ' + liste.length + ' informations à compléter, signalées en rouge.';
  }


  function envoyer(e) {
    e.preventDefault();
    var f = e.target;
    montrerErreurs = true;
    var liste = appliquerErreurs(f);
    if (liste.length) {
      message('Pas encore sauvegardé', texteErreurs(liste), true);
      messageErreur = true;
      return;
    }
    montrerErreurs = false;
    var data = { wedding_date: f.elements.wedding_date.value };
    PERSONNES.forEach(function (p) {
      data[p.role + '_prenom'] = f.elements[p.role + '_prenom'].value.trim();
      if (p.nom) data[p.role + '_nom'] = f.elements[p.role + '_nom'].value.trim();
      data[p.role + '_genre'] = (f.querySelector('input[name="' + p.role + '_genre"]:checked') || {}).value || '';
    });
    var bouton = document.getElementById('dossier-bouton');
    bouton.disabled = true;
    bouton.textContent = 'Sauvegarde…';
    function fin(titre, texte, erreur) {
      bouton.disabled = false;
      bouton.textContent = 'Sauvegarder';
      message(titre, texte, erreur);
      zone.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    fetch('/api/commande', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({}, auth, { dossier: data, photos: photos })), // auth : numéro + e-mail, ou lien
    })
      .then(function (r) { return r.json().catch(function () { return { status: 'error' }; }); })
      .then(function (r) {
        if (r.status === 'ok' && r.dossier) {
          ouvrir(null);
          remplir(r.dossier);
          afficherEtat(etat(r.dossier));
          return fin('Dossier sauvegardé', 'C’est dans le jeu. Vous pouvez revenir le modifier quand vous voulez.', false);
        }
        if (r.status === 'invalid') return fin('Pas encore sauvegardé', r.error, true);
        if (r.status === 'locked') { afficherEtat('passe'); return fin('Plus modifiable', 'Le mariage est passé : le dossier est verrouillé.', true); }
        if (r.status === 'wait') return fin('Pas encore sauvegardé', 'Beaucoup de sauvegardes d’un coup : réessayez dans 10 minutes.', true);
        fin('Pas encore sauvegardé', 'Petit souci de notre côté. Réessayez dans un instant, ou écrivez-nous à contact@cleva-games.fr.', true);
      })
      .catch(function () { fin('Pas encore sauvegardé', 'Pas de connexion ? Vérifiez votre réseau et réessayez.', true); });
  }

  document.addEventListener('commande:affichee', function (ev) {
    // Commande annulée (ou annulation demandée) : plus de jeu à personnaliser, le dossier et ses bannières disparaissent.
    var o = ev.detail.order;
    if (o.status === 'CANCELLED' || o.status === 'REFUNDED' || o.annulation_demandee) {
      zone.classList.add('hidden');
      zone.textContent = '';
      document.getElementById('commande-resultat').classList.remove(DEUX_COLONNES);
      document.getElementById('dossier-bannieres').textContent = '';
      banniereAffichee = null;
      document.dispatchEvent(new CustomEvent('suivi:plier', { detail: false }));
      return;
    }
    commande = ev.detail.order;
    auth = ev.detail.auth;
    construire();
    var envoi = ev.detail.dossier; // { data, photos, locked } ou null
    remplir(envoi);
    afficherEtat(etat(envoi));
    majBannieres(document.getElementById('dossier-form'), true); // la bannière se décide ici, à l'arrivée seulement
    // Mobile : la carte de suivi se replie s'il reste des infos de jeu à remplir (même décision que la bannière).
    document.dispatchEvent(new CustomEvent('suivi:plier', { detail: !!banniereAffichee }));
    zone.classList.remove('hidden');
    document.getElementById('commande-resultat').classList.add(DEUX_COLONNES);
  });
  document.addEventListener('commande:fermee', function () {
    zone.classList.add('hidden');
    document.getElementById('commande-resultat').classList.remove(DEUX_COLONNES);
    zone.textContent = '';
    document.getElementById('dossier-bannieres').textContent = '';
    banniereAffichee = null;
    commande = null;
    auth = null;
  });
})();
