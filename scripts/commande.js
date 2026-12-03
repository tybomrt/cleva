// Page « Suivre ma commande » : envoie numéro + e-mail à /api/commande et affiche le résultat.
(function () {
  var form = document.getElementById('commande-form');
  if (!form) return;
  var bouton = document.getElementById('commande-bouton');
  var message = document.getElementById('commande-message');
  var resultat = document.getElementById('commande-resultat');
  var ORDRE = ['TO_PREPARE', 'PREPARING', 'SENT'];
  var TEXTES = {
    TO_PREPARE: ['Commande bien reçue', 'On l’a dans nos tablettes. Prochaine étape : on prépare vos boîtes.'],
    PREPARING: ['On prépare vos boîtes', 'Énigmes, cadenas, petites attentions : tout est en train d’être assemblé avec soin.'],
    SENT: ['C’est parti !', 'Vos boîtes ont quitté le studio'],
  };
  var ERREURS = {
    none: 'On ne trouve pas cette commande. Vérifiez le numéro (dans le mail qu’on vous a envoyé) et l’e-mail utilisé pour payer.',
    wait: 'Beaucoup d’essais d’un coup : réessayez dans 10 minutes.',
    error: 'Petit souci de notre côté. Réessayez dans un instant, ou écrivez-nous à contact@cleva-games.fr.',
  };

  // Environnement de test (local, ou ?dossier=… dans l'adresse) : la dernière commande affichée est retenue, pour ne
  // pas revenir au formulaire à chaque rechargement. Jamais sur le site en ligne.
  var TEST = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) || new URLSearchParams(location.search).has('dossier');
  var MEMOIRE = 'cleva-commande-test';

  function el(id) { return document.getElementById(id); }
  function erreur(texte) {
    message.textContent = texte;
    message.classList.toggle('hidden', !texte);
  }
  function dateLongue(d) {
    return new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  }

  function afficher(o) {
    var t = TEXTES[o.status] || TEXTES.TO_PREPARE;
    el('commande-r-numero').textContent = o.number;
    el('commande-titre').textContent = 'Commande ' + o.number;
    el('commande-autre').classList.remove('hidden');
    el('commande-r-titre').textContent = t[0];
    el('commande-r-texte').textContent = t[1];
    var rang = ORDRE.indexOf(o.status);
    Array.prototype.forEach.call(resultat.querySelectorAll('[data-etape]'), function (li, i) {
      var barre = li.querySelector('[data-barre]');
      barre.classList.toggle('bg-primary', i <= rang);
      barre.classList.toggle('bg-line-strong', i > rang);
      li.classList.toggle('font-semibold', i === rang);
      if (i === rang) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
    });
    el('commande-r-date-bloc').classList.toggle('hidden', !o.wedding_date);
    el('commande-r-date').textContent = o.wedding_date ? dateLongue(o.wedding_date) : '';
    el('commande-r-boites').textContent = o.box_count + (o.box_count > 1 ? ' boîtes' : ' boîte');
    form.classList.add('hidden');
    resultat.classList.remove('hidden');
    document.dispatchEvent(new CustomEvent('commande:affichee', { detail: o }));
    if (TEST) try { localStorage.setItem(MEMOIRE, JSON.stringify(o)); } catch (e) { /* tant pis */ }
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var numero = form.numero.value.trim();
    var email = form.email.value.trim();
    if (!numero || !email) return erreur('Il nous faut le numéro de commande et l’e-mail.');
    erreur('');
    bouton.disabled = true;
    fetch('/api/commande', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ numero: numero, email: email }),
    })
      .then(function (r) { return r.json().catch(function () { return { status: 'error' }; }); })
      .then(function (data) {
        if (data.status === 'ok') afficher(data.order);
        else erreur(ERREURS[data.status] || ERREURS.error);
      })
      .catch(function () { erreur(ERREURS.error); })
      .then(function () { bouton.disabled = false; });
  });

  el('commande-autre').addEventListener('click', function () {
    resultat.classList.add('hidden');
    form.classList.remove('hidden');
    el('commande-titre').textContent = 'Ma commande';
    el('commande-autre').classList.add('hidden');
    document.dispatchEvent(new CustomEvent('commande:fermee'));
    try { localStorage.removeItem(MEMOIRE); } catch (e) { /* tant pis */ }
    form.reset();
    form.numero.focus();
  });

  if (TEST) {
    var retenue = null;
    try { retenue = JSON.parse(localStorage.getItem(MEMOIRE)); } catch (e) { /* rien */ }
    if (retenue && retenue.number) afficher(retenue);
  }
})();
