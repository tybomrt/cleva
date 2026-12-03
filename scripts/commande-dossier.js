// Page « Suivre ma commande » : formulaire du dossier de jeu (prénoms, noms, genres, photos des mariés et des témoins).
// INTERFACE SEULEMENT pour l'instant : l'envoi est simulé (gardé dans ce navigateur), rien ne part au serveur.
// Le bloc reste donc caché sur le site en ligne ; il s'affiche en local, ou avec ?dossier=apercu (?dossier=valide
// pour voir l'état « Validé »). Affiché par l'événement « commande:affichee » envoyé par scripts/commande.js.
(function () {
  var zone = document.getElementById('dossier');
  if (!zone) return;
  var params = new URLSearchParams(location.search);
  var mode = params.get('dossier');
  var local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  if (!local && mode !== 'apercu' && mode !== 'valide') return;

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
    remplir: { badge: 'À remplir', classes: 'bg-brick-200 text-accent-text',
      texte: 'Vos invités vont jouer avec vos prénoms et vos photos : ils les retrouveront dans les messages et les mails du jeu. Remplissez-le quand vous voulez, jusqu’au jour J.' },
    recu: { badge: 'Reçu, on vérifie', classes: 'bg-amber-100 text-amber-900',
      texte: 'Bien reçu ! On relit tout et on vous écrit si quelque chose cloche. Vous pouvez encore le modifier.' },
    valide: { badge: 'Validé', classes: 'bg-emerald-100 text-emerald-900',
      texte: 'C’est dans le jeu. Vous pouvez encore modifier : la nouvelle version repassera par notre petite vérification.' },
    passe: { badge: 'Mariage passé', classes: 'bg-lin-200 text-ink',
      texte: 'Le grand jour est passé : le dossier n’est plus modifiable. On espère que vos invités ont transpiré.' },
  };

  var commande = null;
  var photos = {}; // rôle → data URL JPEG (ou absent)

  function el(tag, classes, text) {
    var e = document.createElement(tag);
    if (classes) e.className = classes;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function cle() { return 'cleva-dossier-apercu:' + commande.number; }
  function lire() { try { return JSON.parse(localStorage.getItem(cle())); } catch (e) { return null; } }
  function aujourdhui() { return new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' }); } // AAAA-MM-JJ

  // ---------- Construction ----------

  function champ(label, name, attrs) {
    var l = el('label', 'block');
    l.appendChild(el('span', 'block text-sm font-semibold', label));
    var i = el('input', 'mt-1 w-full rounded-xl border border-line-strong bg-white px-4 h-12 text-base focus:outline-none focus:ring-2 focus:ring-primary disabled:bg-lin-100');
    i.name = name;
    for (var k in attrs) i.setAttribute(k, attrs[k]);
    l.appendChild(i);
    return l;
  }

  function carte(p) {
    var c = el('fieldset', 'rounded-2xl bg-surface p-4 sm:p-5');
    c.dataset.role = p.role;
    var titre = el('legend', 'float-left w-full font-display text-xl', p.titre[0]);
    titre.dataset.titre = '';
    c.appendChild(titre);

    var genre = el('div', 'clear-left pt-3 flex gap-2');
    genre.setAttribute('role', 'radiogroup');
    genre.setAttribute('aria-label', 'Genre de ' + p.titre[0]);
    [['h', 'Homme'], ['f', 'Femme']].forEach(function (g) {
      var l = el('label', 'cursor-pointer');
      var r = el('input', 'peer sr-only');
      r.type = 'radio'; r.name = p.role + '_genre'; r.value = g[0];
      l.appendChild(r);
      l.appendChild(el('span', 'inline-flex items-center h-10 px-4 rounded-full border border-line-strong text-sm peer-checked:bg-ink peer-checked:text-white peer-checked:border-ink peer-focus-visible:ring-2 peer-focus-visible:ring-primary peer-disabled:opacity-60', g[1]));
      genre.appendChild(l);
    });
    c.appendChild(genre);

    var ligne = el('div', 'mt-4 flex gap-4 items-start');
    var photo = el('div', 'shrink-0 flex flex-col items-center gap-1 w-20');
    photo.dataset.photo = p.role;
    ligne.appendChild(photo);
    var champs = el('div', 'flex-1 min-w-0 grid gap-3');
    champs.appendChild(champ('Prénom', p.role + '_prenom', { maxlength: MAX, autocomplete: 'off', autocapitalize: 'words' }));
    if (p.nom) champs.appendChild(champ('Nom', p.role + '_nom', { maxlength: MAX, autocomplete: 'off', autocapitalize: 'words' }));
    ligne.appendChild(champs);
    c.appendChild(ligne);

    genre.addEventListener('change', function () { majTitre(c, p); });
    return c;
  }

  function majTitre(c, p) {
    var g = (c.querySelector('input[type=radio]:checked') || {}).value;
    c.querySelector('[data-titre]').textContent = g === 'h' ? p.titre[1] : g === 'f' ? p.titre[2] : p.titre[0];
  }

  function construire() {
    zone.textContent = '';
    var tete = el('div', 'flex flex-wrap items-center gap-3');
    tete.appendChild(el('h2', 'font-display text-3xl', 'Le dossier de jeu'));
    var badge = el('span', 'inline-flex items-center h-8 px-3 rounded-full text-sm font-semibold');
    badge.id = 'dossier-badge';
    tete.appendChild(badge);
    zone.appendChild(tete);
    var texte = el('p', 'mt-2 text-ink-soft');
    texte.id = 'dossier-texte';
    zone.appendChild(texte);

    var apercu = el('p', 'mt-4 rounded-xl border border-dashed border-line-strong px-4 py-2 text-sm text-ink-soft',
      'Aperçu : ce formulaire n’enregistre encore rien sur nos serveurs (gardé seulement dans ce navigateur).');
    zone.appendChild(apercu);

    var f = el('form', 'mt-6 grid gap-6');
    f.id = 'dossier-form';
    f.noValidate = true;

    [['maries', 'Les mariés', ''], ['temoins', 'Les témoins', 'Les deux témoins qui ont un rôle dans le jeu.']].forEach(function (g) {
      var s = el('section');
      s.appendChild(el('h3', 'font-semibold text-lg', g[1]));
      if (g[2]) s.appendChild(el('p', 'text-sm text-ink-soft', g[2]));
      var grille = el('div', 'mt-3 grid gap-3 sm:grid-cols-2');
      PERSONNES.filter(function (p) { return p.groupe === g[0]; }).forEach(function (p) { grille.appendChild(carte(p)); });
      s.appendChild(grille);
      f.appendChild(s);
    });

    var date = el('div', 'rounded-2xl bg-surface p-4 sm:p-5 sm:max-w-xs');
    date.appendChild(champ('Date du mariage', 'wedding_date', { type: 'date' }));
    f.appendChild(date);

    f.appendChild(el('p', 'text-sm text-ink-soft',
      'Photos facultatives : sans photo, le jeu affiche l’initiale du prénom. Elles sont recadrées au carré et allégées sur votre appareil. Le genre sert à accorder les textes du jeu (« le marié » ou « la mariée »).'));

    var msg = el('p', 'hidden rounded-xl bg-surface px-4 py-3');
    msg.id = 'dossier-message';
    msg.setAttribute('role', 'alert');
    f.appendChild(msg);

    var bouton = el('button', 'justify-self-start inline-flex items-center rounded-full bg-primary px-7 h-12 font-semibold text-white hover:bg-primary-hover transition-colors disabled:opacity-60');
    bouton.type = 'submit';
    bouton.id = 'dossier-bouton';
    f.appendChild(bouton);

    f.addEventListener('submit', envoyer);
    zone.appendChild(f);
  }

  // ---------- Photos (même recadrage que l'admin) ----------

  function casephoto(role) {
    var slot = zone.querySelector('[data-photo="' + role + '"]');
    var f = document.getElementById('dossier-form');
    var bloque = f.dataset.bloque === '1';
    slot.textContent = '';
    var rond = el('div', 'w-20 h-20 rounded-full bg-white border border-line overflow-hidden flex items-center justify-center text-2xl text-lin-600');
    if (photos[role]) {
      var img = el('img', 'w-full h-full object-cover');
      img.src = photos[role]; img.alt = 'Photo choisie';
      rond.appendChild(img);
    } else {
      var prenom = f.elements[role + '_prenom'].value.trim();
      rond.textContent = prenom ? prenom.charAt(0).toUpperCase() : '?';
      rond.setAttribute('aria-hidden', 'true');
    }
    slot.appendChild(rond);
    if (bloque) return;
    var input = el('input', 'sr-only');
    input.type = 'file'; input.accept = 'image/*'; input.tabIndex = -1;
    input.addEventListener('change', function () { if (input.files[0]) chargerPhoto(role, input.files[0]); });
    slot.appendChild(input);
    var lien = el('button', 'text-sm text-accent-text underline underline-offset-4', photos[role] ? 'Changer' : 'Ajouter une photo');
    lien.type = 'button';
    lien.addEventListener('click', function () { input.click(); });
    slot.appendChild(lien);
    if (photos[role]) {
      var retirer = el('button', 'text-sm text-ink-soft underline underline-offset-4', 'Retirer');
      retirer.type = 'button';
      retirer.addEventListener('click', function () { delete photos[role]; casephoto(role); });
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
    };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      message('Cette photo n’a pas pu être ouverte. Essayez avec une photo en JPG ou PNG (sur ordinateur, les photos d’iPhone au format HEIC ne passent pas).', true);
    };
    img.src = url;
  }

  // ---------- État, remplissage, envoi ----------

  function message(texte, erreur) {
    var m = document.getElementById('dossier-message');
    m.textContent = texte || '';
    m.classList.toggle('hidden', !texte);
    m.classList.toggle('text-accent-text', !!erreur);
    m.classList.toggle('text-emerald-900', !erreur);
  }

  function etat(envoi) {
    var date = (envoi && envoi.data.wedding_date) || commande.wedding_date;
    if (date && date < aujourdhui()) return 'passe';
    if (mode === 'valide') return 'valide';
    return envoi ? 'recu' : 'remplir';
  }

  function afficherEtat(nom) {
    var e = ETATS[nom];
    var badge = document.getElementById('dossier-badge');
    badge.className = 'inline-flex items-center h-8 px-3 rounded-full text-sm font-semibold ' + e.classes;
    badge.textContent = e.badge;
    document.getElementById('dossier-texte').textContent = e.texte;
    var f = document.getElementById('dossier-form');
    var bloque = nom === 'passe';
    f.dataset.bloque = bloque ? '1' : '';
    Array.prototype.forEach.call(f.elements, function (i) { i.disabled = bloque; });
    var bouton = document.getElementById('dossier-bouton');
    bouton.classList.toggle('hidden', bloque);
    bouton.textContent = nom === 'remplir' ? 'Envoyer le dossier' : 'Envoyer les modifications';
    PERSONNES.forEach(function (p) { casephoto(p.role); });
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
      majTitre(f.querySelector('[data-role="' + p.role + '"]'), p);
      // L'initiale suit le prénom tant qu'il n'y a pas de photo.
      f.elements[p.role + '_prenom'].addEventListener('input', function () { if (!photos[p.role]) casephoto(p.role); });
    });
    f.elements.wedding_date.value = d.wedding_date || commande.wedding_date || '';
  }

  // Rend le premier problème (texte + champ à mettre en avant), ou null.
  function verifier(f) {
    for (var i = 0; i < PERSONNES.length; i++) {
      var p = PERSONNES[i];
      var t = p.titre[0];
      if (!f.querySelector('input[name="' + p.role + '_genre"]:checked'))
        return ['Choisissez « Homme » ou « Femme » pour ' + t + '.', f.querySelector('input[name="' + p.role + '_genre"]')];
      if (!f.elements[p.role + '_prenom'].value.trim()) return ['Il manque le prénom de ' + t + '.', f.elements[p.role + '_prenom']];
      if (p.nom && !f.elements[p.role + '_nom'].value.trim()) return ['Il manque le nom de ' + t + '.', f.elements[p.role + '_nom']];
    }
    if (!f.elements.wedding_date.value) return ['Il manque la date du mariage.', f.elements.wedding_date];
    if (f.elements.wedding_date.value < aujourdhui())
      return ['Cette date est déjà passée. Une petite faute de frappe ?', f.elements.wedding_date];
    return null;
  }

  function envoyer(e) {
    e.preventDefault();
    var f = e.target;
    var probleme = verifier(f);
    if (probleme) { message(probleme[0], true); probleme[1].focus(); return; }
    var data = { wedding_date: f.elements.wedding_date.value };
    PERSONNES.forEach(function (p) {
      data[p.role + '_prenom'] = f.elements[p.role + '_prenom'].value.trim();
      if (p.nom) data[p.role + '_nom'] = f.elements[p.role + '_nom'].value.trim();
      data[p.role + '_genre'] = f.querySelector('input[name="' + p.role + '_genre"]:checked').value;
    });
    var bouton = document.getElementById('dossier-bouton');
    bouton.disabled = true;
    // Simulation de l'envoi : un court délai, puis rangé dans ce navigateur.
    setTimeout(function () {
      var envoi = { data: data, photos: photos, at: new Date().toISOString() };
      try { localStorage.setItem(cle(), JSON.stringify(envoi)); } catch (err) { /* aperçu : tant pis */ }
      bouton.disabled = false;
      afficherEtat(etat(envoi));
      message('Dossier envoyé, merci ! On vous prévient s’il manque quelque chose.', false);
      zone.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 600);
  }

  document.addEventListener('commande:affichee', function (ev) {
    commande = ev.detail;
    construire();
    var envoi = lire();
    remplir(envoi);
    afficherEtat(etat(envoi));
    zone.classList.remove('hidden');
    document.getElementById('commande-resultat').classList.add(DEUX_COLONNES);
  });
  document.addEventListener('commande:fermee', function () {
    zone.classList.add('hidden');
    document.getElementById('commande-resultat').classList.remove(DEUX_COLONNES);
    zone.textContent = '';
    commande = null;
  });
})();
