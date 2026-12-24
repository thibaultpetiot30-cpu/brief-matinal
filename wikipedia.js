/**
 * MODULE WIKIPÉDIA — Brief matinal
 * ---------------------------------
 * Mesure l'attention portée aux entités du brief du jour, via l'API de
 * statistiques de consultation Wikimedia. Ce qui compte n'est pas le
 * volume absolu mais l'écart à la normale d'une entité : une entité qui
 * fait plusieurs fois sa moyenne a débordé hors de son milieu.
 *
 * Les statistiques Wikimedia ne sont disponibles que le lendemain : on
 * mesure donc toujours la veille, comparée à sa moyenne des 30 jours qui
 * la précèdent. Déclencheur dédié 13h-14h, après histoiresDuJour
 * (12h-13h). Aucun appel Gemini.
 */

var WIKI_NB_NOUVELLES_MAX = 8;   // résolutions entité → article neuves par jour
var WIKI_SEUIL_ECART = 1.5;
var WIKI_NB_GARDER = 6;
var WIKI_JOURS_MOYENNE = 30;
var WIKI_JOURS_REPLI = 7;       // âge maximal du relevé montré quand celui du jour manque
// Marque distincte : une entité sans page ne sera pas réinterrogée demain (comme Logos).
var WIKI_PAGE_ABSENTE = '—';
var WIKI_AGENT = 'BriefMatinal/1.0 (usage personnel, non commercial)';

// ============ RÉCUPÉRATION (13h-14h) ============
function attentionDuJour() {
  try {
    var dateJour = Utilities.formatDate(new Date(), FUSEAU, 'yyyy-MM-dd');
    /* entitesDuJour_ vient de hackernews.gs — ne pas la redéclarer. */
    var entites = entitesDuJour_(dateJour);
    if (!entites.length) {
      Logger.log('Wikipédia : aucune entité dans le brief du jour.');
      return;
    }

    var cache = chargerCachePages_();
    var aResoudre = entites.filter(function (e) { return cache[e.nom] === undefined; })
                            .slice(0, WIKI_NB_NOUVELLES_MAX);

    aResoudre.forEach(function (e) {
      var page = resoudreArticle_(e.nom);
      if (page === undefined) return;   // panne passagère : on réessaiera au prochain passage
      enregistrerCachePage_(e.nom, page);
      cache[e.nom] = page || { titre: WIKI_PAGE_ABSENTE, langue: '' };
      Utilities.sleep(250);
    });

    // Toutes les entités du jour avec une page connue, pas seulement les neuves.
    var mesurables = entites
      .map(function (e) { return { nom: e.nom, page: cache[e.nom] }; })
      .filter(function (x) { return x.page && x.page.titre && x.page.titre !== WIKI_PAGE_ABSENTE; });

    if (!mesurables.length) {
      Logger.log('Wikipédia : aucune entité avec page connue.');
      return;
    }

    var veille = new Date();
    veille.setDate(veille.getDate() - 1);
    var timestampVeille = Utilities.formatDate(veille, FUSEAU, 'yyyyMMdd') + '00';

    var debut30 = new Date(veille);
    debut30.setDate(debut30.getDate() - WIKI_JOURS_MOYENNE);
    var debut = Utilities.formatDate(debut30, FUSEAU, 'yyyyMMdd') + '00';

    var requetes = mesurables.map(function (x) {
      return {
        url: 'https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/' +
             x.page.langue + '.wikipedia/all-access/user/' +
             encodeURIComponent(x.page.titre.replace(/ /g, '_')) +
             '/daily/' + debut + '/' + timestampVeille,
        headers: { 'User-Agent': WIKI_AGENT },
        muteHttpExceptions: true
      };
    });
    var reponses = UrlFetchApp.fetchAll(requetes);

    var resultats = [];
    var nbVeille = 0;   // entités dont la veille est bien publiée
    reponses.forEach(function (rep, i) {
      if (rep.getResponseCode() !== 200) return;
      var d;
      try { d = JSON.parse(rep.getContentText()); } catch (e) { return; }
      var items = (d && d.items) || [];
      if (!items.length) return;

      var vuesVeille = null;
      var sommeAvant = 0;
      items.forEach(function (it) {
        if (it.timestamp === timestampVeille) vuesVeille = it.views || 0;
        else sommeAvant += it.views || 0;
      });
      if (vuesVeille === null) return;   // veille pas encore publiée : ce n'est pas « 0 vue »
      nbVeille++;

      // Dénominateur fixe : un jour sans donnée compte pour 0 vue, pas pour rien.
      var moyenne = sommeAvant / WIKI_JOURS_MOYENNE;
      if (moyenne <= 0) return;   // pas de base de comparaison sensée

      var ecart = vuesVeille / moyenne;
      if (ecart <= WIKI_SEUIL_ECART) return;

      var x = mesurables[i];
      resultats.push({
        entite: x.nom,
        vues: vuesVeille,
        moyenne: Math.round(moyenne),
        ecart: Number(ecart.toFixed(2)),
        url: 'https://' + x.page.langue + '.wikipedia.org/wiki/' +
             encodeURIComponent(x.page.titre.replace(/ /g, '_'))
      });
    });

    // Aucune mesure exploitable : on n'écrit rien, le site garde le relevé précédent.
    if (!nbVeille) {
      Logger.log('Wikipédia : chiffres de la veille indisponibles pour les ' +
                 mesurables.length + ' entité(s), aucun relevé écrit.');
      return;
    }

    resultats.sort(function (a, b) { return b.ecart - a.ecart; });
    resultats = resultats.slice(0, WIKI_NB_GARDER);

    var feuille = feuilleAttention_();
    ecraserLignesAttentionDuJour_(feuille, dateJour);
    resultats.forEach(function (r) {
      feuille.appendRow([dateJour, r.entite, r.vues, r.moyenne, r.ecart, r.url]);
      feuille.getRange(feuille.getLastRow(), 1).setNumberFormat('@');
    });

    Logger.log('Wikipédia : ' + resultats.length + ' entité(s) retenue(s) sur ' +
               nbVeille + ' mesurée(s), ' + aResoudre.length + ' résolution(s) neuve(s).');

  } catch (e) {
    Logger.log('ERREUR attentionDuJour : ' + e);
  }
}

function essaiAttention() {
  attentionDuJour();
}

/*** ---------- Résolution entité → article Wikipédia ---------- ***/

/* Trois issues : la page trouvée, null (aucune page, à mémoriser) ou
   undefined (Wikipédia n'a pas répondu, à ne surtout pas mémoriser). */
function resoudreArticle_(nom) {
  var fr = chercherArticle_(nom, 'fr');
  if (fr === null) return undefined;
  if (fr) return { titre: fr, langue: 'fr' };
  var en = chercherArticle_(nom, 'en');
  if (en === null) return undefined;
  if (en) return { titre: en, langue: 'en' };
  return null;
}

/* opensearch fait du préfixe, pas du titre exact : un nom sans page peut
   ramener un article sans rapport (« PitchBook » → « Pitchfork Music
   Festival », vérifié en explorant l'API). On n'accepte que si le titre
   trouvé correspond au nom demandé, casse, accents et ponctuation
   ignorés — sinon l'entité est traitée comme sans page. Renvoie '' quand
   il n'y a pas de page, null quand l'appel a échoué. */
function chercherArticle_(nom, langue) {
  try {
    var url = 'https://' + langue + '.wikipedia.org/w/api.php?action=opensearch&search=' +
              encodeURIComponent(nom) + '&limit=1&namespace=0&format=json';
    var rep = UrlFetchApp.fetch(url, {
      headers: { 'User-Agent': WIKI_AGENT },
      muteHttpExceptions: true
    });
    if (rep.getResponseCode() !== 200) return null;

    var d = JSON.parse(rep.getContentText());
    var titre = (d && d[1] && d[1][0]) || '';
    if (!titre) return '';

    return titresEquivalents_(nom, titre) ? titre : '';
  } catch (e) {
    Logger.log('chercherArticle_ ' + nom + ' (' + langue + ') : ' + e);
    return null;
  }
}

/* Compare deux libellés en ignorant casse, accents et ponctuation — un
   titre proche mais différent (homonyme, résultat de préfixe trop large)
   est écarté plutôt qu'accepté à tort. La classe du regex couvre les
   signes diacritiques combinants Unicode U+0300 à U+036F, isolés par la
   décomposition NFD (même logique que normaliserPourRecoupement_ dans
   hackernews.gs). */
function titresEquivalents_(a, b) {
  var n = function (s) {
    return String(s || '').toLowerCase()
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]/g, '');
  };
  var x = n(a), y = n(b);
  return !!x && x === y;
}

/*** ---------- Cache (onglet « Pages ») ---------- ***/

/* ouvrirIndex_ vient de analyse.js — ne pas le redéclarer. */
function feuillePages_() {
  var ss = ouvrirIndex_();
  if (!ss) throw new Error('Classeur index introuvable.');
  var f = ss.getSheetByName('Pages');
  if (!f) {
    f = ss.insertSheet('Pages');
    f.appendRow(['entite', 'titre', 'langue', 'resolu le']);
    f.setFrozenRows(1);
  }
  return f;
}

function chargerCachePages_() {
  var f = feuillePages_();
  var table = {};
  if (f.getLastRow() < 2) return table;

  f.getRange(2, 1, f.getLastRow() - 1, 3).getValues().forEach(function (l) {
    var e = String(l[0]).trim();
    if (e) table[e] = { titre: String(l[1] || WIKI_PAGE_ABSENTE), langue: String(l[2] || '') };
  });
  return table;
}

function enregistrerCachePage_(entite, page) {
  feuillePages_().appendRow([
    entite,
    page ? page.titre : WIKI_PAGE_ABSENTE,   // mémorise aussi les échecs : on ne réinterroge pas
    page ? page.langue : '',
    Utilities.formatDate(new Date(), FUSEAU, 'yyyy-MM-dd HH:mm')
  ]);
}

/*** ---------- Onglet « Attention » ---------- ***/

function feuilleAttention_() {
  var ss = ouvrirIndex_();
  if (!ss) throw new Error('Classeur index introuvable.');
  var f = ss.getSheetByName('Attention');
  if (!f) {
    f = ss.insertSheet('Attention');
    f.appendRow(['date', 'entite', 'vues', 'moyenne', 'ecart', 'url']);
    f.setFrozenRows(1);
  }
  return f;
}

function ecraserLignesAttentionDuJour_(feuille, dateJour) {
  var n = feuille.getLastRow();
  if (n < 2) return;
  var dates = feuille.getRange(2, 1, n - 1, 1).getValues();
  for (var i = dates.length - 1; i >= 0; i--) {
    /* normaliserDate_ vient de lecture.gs — ne pas la redéclarer. */
    if (normaliserDate_(dates[i][0]) === dateJour) feuille.deleteRow(i + 2);
  }
}

function toutesAttentions_() {
  var f = feuilleAttention_();
  var n = f.getLastRow();
  if (n < 2) return [];
  return f.getRange(2, 1, n - 1, 6).getValues().map(function (l) {
    return {
      date: normaliserDate_(l[0]), entite: l[1], vues: l[2],
      moyenne: l[3], ecart: l[4], url: l[5]
    };
  });
}

/*** ---------- Appel depuis le site ---------- ***/

/* codeOk_ vient de site.gs — ne pas le redéclarer. */
/* Historique complet, pour la fenêtre « Croiser les sources » (calcul de
   couverture par période côté site). */
function chargerAttentionHistorique(code) {
  try {
    if (!codeOk_(code)) return JSON.stringify([]);
    return JSON.stringify(toutesAttentions_().map(function (l) {
      return { date: l.date, entite: l.entite, ecart: l.ecart };
    }));
  } catch (e) {
    Logger.log('chargerAttentionHistorique : ' + e);
    return JSON.stringify([]);
  }
}

/* Relevé du jour, ou à défaut le plus récent des WIKI_JOURS_REPLI derniers
   jours. `jour` porte alors la date mesurée (la veille du relevé) ; il est
   vide pour le relevé du jour, que le site affiche comme « hier ». */
function chargerAttention(code) {
  try {
    if (!codeOk_(code)) return JSON.stringify([]);

    var dateJour = Utilities.formatDate(new Date(), FUSEAU, 'yyyy-MM-dd');
    var limite = new Date();
    limite.setDate(limite.getDate() - WIKI_JOURS_REPLI);
    var dateMin = Utilities.formatDate(limite, FUSEAU, 'yyyy-MM-dd');

    var toutes = toutesAttentions_().filter(function (l) {
      return l.date >= dateMin && l.date <= dateJour;
    });
    if (!toutes.length) return JSON.stringify([]);

    var derniere = toutes.reduce(function (max, l) { return l.date > max ? l.date : max; }, '');
    var lignes = toutes.filter(function (l) { return l.date === derniere; });

    var jour = '';
    if (derniere !== dateJour) {
      var m = derniere.split('-');
      // Midi : à l'abri des changements d'heure.
      var mesure = new Date(Number(m[0]), Number(m[1]) - 1, Number(m[2]) - 1, 12);
      jour = Utilities.formatDate(mesure, FUSEAU, 'yyyy-MM-dd');
    }

    // L'ordre en feuille porte déjà le tri par écart décroissant.
    return JSON.stringify(lignes.map(function (l) {
      return {
        entite: l.entite, vues: l.vues, moyenne: l.moyenne,
        ecart: l.ecart, url: l.url, jour: jour
      };
    }));
  } catch (e) {
    Logger.log('chargerAttention : ' + e);
    return JSON.stringify([]);
  }
}
