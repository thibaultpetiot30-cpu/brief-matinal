/**
 * MODULE GITHUB — Brief matinal
 * -------------------------------
 * Mesure l'activité réelle des dépôts GitHub correspondant aux entités
 * du brief du jour. Beaucoup de projets sont annoncés comme ouverts sans
 * que le code bouge : le bloc trie par silence, les dépôts dont la
 * dernière version publiée est la plus ancienne remontent en premier.
 * C'est un contrôle factuel, pas un palmarès.
 *
 * Déclencheur dédié 14h-15h, après attentionDuJour (13h-14h). Aucun
 * appel Gemini.
 */

var GH_CATEGORIES_ELIGIBLES = ['Intelligence artificielle', 'Tech & produits', 'Robotique'];
var GH_NB_NOUVELLES_MAX = 5;   // résolutions entité → dépôt neuves par jour
var GH_NB_GARDER = 5;
var GH_JOURS_COMMITS = 30;
// Marque distincte : une entité sans dépôt ne sera pas réinterrogée demain (comme Pages).
var GH_DEPOT_ABSENT = '—';

// ============ RÉCUPÉRATION (14h-15h) ============
function depotsDuJour() {
  try {
    var jeton = PropertiesService.getScriptProperties().getProperty('CLE_GITHUB');
    if (!jeton) { Logger.log('GitHub : CLE_GITHUB absente.'); return; }

    var dateJour = Utilities.formatDate(new Date(), FUSEAU, 'yyyy-MM-dd');
    var entites = entitesParCategorie_(dateJour, GH_CATEGORIES_ELIGIBLES);
    if (!entites.length) {
      Logger.log('GitHub : aucune entité éligible dans le brief du jour.');
      return;
    }

    var cache = chargerCacheDepots_();
    var aResoudre = entites.filter(function (e) { return cache[e.nom] === undefined; })
                            .slice(0, GH_NB_NOUVELLES_MAX);

    aResoudre.forEach(function (e) {
      var depot = resoudreDepot_(e.nom, jeton);
      enregistrerCacheDepot_(e.nom, depot);
      cache[e.nom] = depot || { owner: GH_DEPOT_ABSENT, repo: '' };
      Utilities.sleep(1000);   // la recherche GitHub est limitée à 10 requêtes/minute
    });

    var mesurables = entites
      .map(function (e) { return { nom: e.nom, depot: cache[e.nom] }; })
      .filter(function (x) { return x.depot && x.depot.owner && x.depot.owner !== GH_DEPOT_ABSENT; });

    if (!mesurables.length) {
      Logger.log('GitHub : aucune entité avec dépôt connu.');
      return;
    }

    var depuis = new Date();
    depuis.setDate(depuis.getDate() - GH_JOURS_COMMITS);
    var depuisIso = depuis.toISOString();

    // Trois appels par dépôt (release, contributeurs, commits), rassemblés
    // en un seul aller-retour parallèle.
    var requetes = [];
    mesurables.forEach(function (x) {
      var base = 'https://api.github.com/repos/' + x.depot.owner + '/' + x.depot.repo;
      requetes.push({ url: base + '/releases/latest', headers: enTeteGithub_(jeton), muteHttpExceptions: true });
      requetes.push({ url: base + '/contributors?per_page=1&anon=false', headers: enTeteGithub_(jeton), muteHttpExceptions: true });
      requetes.push({
        url: base + '/commits?since=' + encodeURIComponent(depuisIso) + '&per_page=100',
        headers: enTeteGithub_(jeton), muteHttpExceptions: true
      });
    });
    var reponses = UrlFetchApp.fetchAll(requetes);

    var partiels = [];     // une entrée par dépôt mesurable
    var aCompleter = [];   // dépôts dont les commits dépassent 100 sur la période

    mesurables.forEach(function (x, i) {
      var repRelease = reponses[i * 3];
      var repContrib = reponses[i * 3 + 1];
      var repCommits = reponses[i * 3 + 2];

      if (repRelease.getResponseCode() !== 200) return;   // pas de version publiée : rien à comparer
      var release;
      try { release = JSON.parse(repRelease.getContentText()); } catch (e) { return; }
      if (!release || !release.published_at) return;

      var jours = Math.floor((Date.now() - new Date(release.published_at).getTime()) / 86400000);
      var contributeurs = compterContributeurs_(repContrib);

      var itemsCommits = [];
      if (repCommits.getResponseCode() === 200) {
        try { itemsCommits = JSON.parse(repCommits.getContentText()); } catch (e) { itemsCommits = []; }
      }

      var entree = {
        entite: x.nom, owner: x.depot.owner, repo: x.depot.repo,
        jours: jours, contributeurs: contributeurs, commits: itemsCommits.length
      };
      partiels.push(entree);

      // Plus de 100 commits sur la période : la page 1 ne donne qu'un plancher.
      var dernierePageCommits = repCommits.getResponseCode() === 200 ? dernierePage_(repCommits) : 0;
      if (dernierePageCommits > 1) {
        aCompleter.push({ entree: entree, page: dernierePageCommits, owner: x.depot.owner, repo: x.depot.repo });
      }
    });

    // Second aller-retour, uniquement pour les dépôts qui en ont besoin :
    // le compte exact vient de la dernière page de commits.
    if (aCompleter.length) {
      var requetesSuite = aCompleter.map(function (c) {
        return {
          url: 'https://api.github.com/repos/' + c.owner + '/' + c.repo +
               '/commits?since=' + encodeURIComponent(depuisIso) + '&per_page=100&page=' + c.page,
          headers: enTeteGithub_(jeton), muteHttpExceptions: true
        };
      });
      var reponsesSuite = UrlFetchApp.fetchAll(requetesSuite);
      aCompleter.forEach(function (c, i) {
        var rep = reponsesSuite[i];
        if (rep.getResponseCode() !== 200) return;
        var items;
        try { items = JSON.parse(rep.getContentText()); } catch (e) { items = []; }
        c.entree.commits = (c.page - 1) * 100 + items.length;
      });
    }

    partiels.sort(function (a, b) { return b.jours - a.jours; });
    partiels = partiels.slice(0, GH_NB_GARDER);

    var feuille = feuilleActivite_();
    ecraserLignesActiviteDuJour_(feuille, dateJour);
    partiels.forEach(function (p) {
      var url = 'https://github.com/' + p.owner + '/' + p.repo;
      feuille.appendRow([dateJour, p.entite, p.jours, p.commits, p.contributeurs, url]);
      feuille.getRange(feuille.getLastRow(), 1).setNumberFormat('@');
    });

    Logger.log('GitHub : ' + partiels.length + ' dépôt(s) retenu(s) sur ' +
               mesurables.length + ' mesuré(s), ' + aResoudre.length + ' résolution(s) neuve(s).');

  } catch (e) {
    Logger.log('ERREUR depotsDuJour : ' + e);
  }
}

function essaiActivite() {
  depotsDuJour();
}

/*** ---------- Entités éligibles du brief ---------- ***/

/* Même traversée que entitesDuJour_ (hackernews.gs), restreinte aux
   thèmes des catégories admises : ailleurs le taux de correspondance
   avec un dépôt GitHub serait trop mauvais. */
function entitesParCategorie_(dateJour, categories) {
  try {
    /* fichierArchive_ vient de traduction.gs — ne pas la redéclarer. */
    var fichier = fichierArchive_(dateJour);
    if (!fichier) return [];

    var env = JSON.parse(fichier.getBlob().getDataAsString());
    var donnees = env.donnees;
    if (!donnees) return [];

    var vues = {};
    var out = [];
    (donnees.themes || []).forEach(function (th) {
      if (categories.indexOf(th.categorie) === -1) return;
      (th.points || []).forEach(function (p) {
        (p.entites || []).forEach(function (e) {
          /* normaliserPourRecoupement_ vient de hackernews.gs — ne pas la redéclarer. */
          var norm = normaliserPourRecoupement_(e);
          if (!norm || vues[norm]) return;
          vues[norm] = true;
          out.push({ nom: e, norm: norm });
        });
      });
    });
    return out;
  } catch (e) {
    Logger.log('entitesParCategorie_ : ' + e);
    return [];
  }
}

/*** ---------- Résolution entité → dépôt GitHub ---------- ***/

function enTeteGithub_(jeton) {
  return {
    Authorization: 'Bearer ' + jeton,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'BriefMatinal/1.0 (usage personnel, non commercial)'
  };
}

/* La recherche GitHub accepte tout dépôt dont le nom CONTIENT le terme :
   « Ramp » ramène aussi bien la fintech qu'une bibliothèque Python
   homonyme (kvh/ramp, compte personnel, sans rapport — vérifié en
   explorant l'API). On n'accepte qu'un résultat dont le nom du dépôt ou
   le compte propriétaire correspond exactement à l'entité, et seulement
   sous un compte Organisation : un dépôt personnel homonyme est écarté
   même à nom égal. */
function resoudreDepot_(nom, jeton) {
  try {
    var url = 'https://api.github.com/search/repositories?q=' +
              encodeURIComponent(nom) + '+in:name&sort=stars&order=desc&per_page=10';
    var rep = UrlFetchApp.fetch(url, { headers: enTeteGithub_(jeton), muteHttpExceptions: true });
    if (rep.getResponseCode() !== 200) return null;

    var d = JSON.parse(rep.getContentText());
    var items = (d && d.items) || [];

    var trouve = items.filter(function (it) {
      return it.owner && it.owner.type === 'Organization' &&
             (depotEquivalent_(nom, it.name) || depotEquivalent_(nom, it.owner.login));
    })[0];

    return trouve ? { owner: trouve.owner.login, repo: trouve.name } : null;
  } catch (e) {
    Logger.log('resoudreDepot_ ' + nom + ' : ' + e);
    return null;
  }
}

/* Compare deux libellés en ignorant casse, accents et ponctuation — une
   quasi-correspondance (pluriel, variante) est traitée comme une
   absence, jamais acceptée par approximation. */
function depotEquivalent_(a, b) {
  var n = function (s) {
    return String(s || '').toLowerCase()
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]/g, '');
  };
  var x = n(a), y = n(b);
  return !!x && x === y;
}

/*** ---------- Mesures GitHub ---------- ***/

/* Avec per_page=1, le numéro de la dernière page indiqué dans l'en-tête
   Link est directement le nombre total d'éléments — sans avoir à tous
   les récupérer. */
function compterContributeurs_(rep) {
  if (rep.getResponseCode() !== 200) return 0;
  var derniere = dernierePage_(rep);
  if (derniere) return derniere;
  try {
    var items = JSON.parse(rep.getContentText());
    return Array.isArray(items) ? items.length : 0;
  } catch (e) {
    return 0;
  }
}

/* Numéro de la dernière page depuis l'en-tête Link (pagination GitHub),
   0 s'il n'y en a qu'une. */
function dernierePage_(rep) {
  var h = rep.getHeaders();
  var lien = h['Link'] || h['link'] || '';
  var m = lien.match(/[?&]page=(\d+)>;\s*rel="last"/);
  return m ? Number(m[1]) : 0;
}

/*** ---------- Cache (onglet « Depots ») ---------- ***/

/* ouvrirIndex_ vient de analyse.js — ne pas le redéclarer. Modèle exact
   de feuillePages_ dans wikipedia.js. */
function feuilleDepots_() {
  var ss = ouvrirIndex_();
  if (!ss) throw new Error('Classeur index introuvable.');
  var f = ss.getSheetByName('Depots');
  if (!f) {
    f = ss.insertSheet('Depots');
    f.appendRow(['entite', 'owner', 'repo', 'resolu le']);
    f.setFrozenRows(1);
  }
  return f;
}

function chargerCacheDepots_() {
  var f = feuilleDepots_();
  var table = {};
  if (f.getLastRow() < 2) return table;

  f.getRange(2, 1, f.getLastRow() - 1, 3).getValues().forEach(function (l) {
    var e = String(l[0]).trim();
    if (e) table[e] = { owner: String(l[1] || GH_DEPOT_ABSENT), repo: String(l[2] || '') };
  });
  return table;
}

function enregistrerCacheDepot_(entite, depot) {
  feuilleDepots_().appendRow([
    entite,
    depot ? depot.owner : GH_DEPOT_ABSENT,   // mémorise aussi les échecs : on ne réinterroge pas
    depot ? depot.repo : '',
    Utilities.formatDate(new Date(), FUSEAU, 'yyyy-MM-dd HH:mm')
  ]);
}

/*** ---------- Onglet « Activite » ---------- ***/

function feuilleActivite_() {
  var ss = ouvrirIndex_();
  if (!ss) throw new Error('Classeur index introuvable.');
  var f = ss.getSheetByName('Activite');
  if (!f) {
    f = ss.insertSheet('Activite');
    f.appendRow(['date', 'entite', 'jours', 'commits', 'contributeurs', 'url']);
    f.setFrozenRows(1);
  }
  return f;
}

function ecraserLignesActiviteDuJour_(feuille, dateJour) {
  var n = feuille.getLastRow();
  if (n < 2) return;
  var dates = feuille.getRange(2, 1, n - 1, 1).getValues();
  for (var i = dates.length - 1; i >= 0; i--) {
    /* normaliserDate_ vient de lecture.gs — ne pas la redéclarer. */
    if (normaliserDate_(dates[i][0]) === dateJour) feuille.deleteRow(i + 2);
  }
}

function toutesActivites_() {
  var f = feuilleActivite_();
  var n = f.getLastRow();
  if (n < 2) return [];
  return f.getRange(2, 1, n - 1, 6).getValues().map(function (l) {
    return {
      date: normaliserDate_(l[0]), entite: l[1], jours: l[2],
      commits: l[3], contributeurs: l[4], url: l[5]
    };
  });
}

/*** ---------- Appel depuis le site ---------- ***/

/* codeOk_ vient de site.gs — ne pas le redéclarer. */
/* Historique complet, pour la fenêtre « Croiser les sources » (calcul de
   couverture par période côté site). */
function chargerActiviteHistorique(code) {
  try {
    if (!codeOk_(code)) return JSON.stringify([]);
    return JSON.stringify(toutesActivites_().map(function (l) {
      return { date: l.date, entite: l.entite, jours: l.jours, url: l.url };
    }));
  } catch (e) {
    Logger.log('chargerActiviteHistorique : ' + e);
    return JSON.stringify([]);
  }
}

function chargerActivite(code) {
  try {
    if (!codeOk_(code)) return JSON.stringify([]);

    var dateJour = Utilities.formatDate(new Date(), FUSEAU, 'yyyy-MM-dd');
    var lignes = toutesActivites_().filter(function (l) { return l.date === dateJour; });

    // L'ordre en feuille porte déjà le tri par silence décroissant.
    return JSON.stringify(lignes.map(function (l) {
      return { entite: l.entite, jours: l.jours, commits: l.commits, contributeurs: l.contributeurs, url: l.url };
    }));
  } catch (e) {
    Logger.log('chargerActivite : ' + e);
    return JSON.stringify([]);
  }
}
