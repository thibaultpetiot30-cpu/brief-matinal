/**
 * MODULE HACKER NEWS — Brief matinal
 * -----------------------------------
 * Récupère les histoires les mieux classées de Hacker News (API Firebase
 * publique, sans clé) et recoupe leurs titres avec les entités du brief
 * du jour, pour repérer ce qui fait aussi l'actualité côté tech grand
 * public.
 *
 * Déclencheur dédié 12h-13h, après traduireDuJour (11h-12h).
 */

var HN_NB_CANDIDATS = 50;
var HN_NB_GARDER = 8;
// Titre sentinelle de la ligne de cache qui porte les entités sans écho.
var HN_TITRE_META_SANS_ECHO = '__SANS_ECHO__';

// ============ RÉCUPÉRATION (12h-13h) ============
function histoiresDuJour() {
  try {
    var repIndex = UrlFetchApp.fetch(
      'https://hacker-news.firebaseio.com/v0/topstories.json',
      { muteHttpExceptions: true }
    );
    if (repIndex.getResponseCode() !== 200) {
      Logger.log('Hacker News : index inaccessible (' + repIndex.getResponseCode() + ').');
      return;
    }

    var ids;
    try {
      ids = JSON.parse(repIndex.getContentText());
    } catch (e) {
      Logger.log('Hacker News : index illisible.');
      return;
    }
    if (!Array.isArray(ids) || ids.length === 0) {
      Logger.log('Hacker News : aucun identifiant reçu.');
      return;
    }
    ids = ids.slice(0, HN_NB_CANDIDATS);

    // Un appel par histoire : on les parallélise pour tenir dans les 6 min.
    var requetes = ids.map(function (id) {
      return {
        url: 'https://hacker-news.firebaseio.com/v0/item/' + id + '.json',
        muteHttpExceptions: true
      };
    });
    var reponses = UrlFetchApp.fetchAll(requetes);

    var histoires = [];
    reponses.forEach(function (rep) {
      if (rep.getResponseCode() !== 200) return;
      var d;
      try { d = JSON.parse(rep.getContentText()); } catch (e) { return; }
      // Un item mort ou supprimé renvoie null ; un sondage/commentaire n'a pas sa place ici.
      if (!d || d.type !== 'story' || !d.title) return;

      histoires.push({
        titre: d.title,
        url: d.url || ('https://news.ycombinator.com/item?id=' + d.id),
        discussion: 'https://news.ycombinator.com/item?id=' + d.id,
        score: d.score || 0,
        commentaires: d.descendants || 0,
        horodatage: d.time ? new Date(d.time * 1000).toISOString() : '',
        entite: ''
      });
    });

    if (histoires.length === 0) {
      Logger.log('Hacker News : aucune histoire exploitable, rien écrit.');
      return;
    }

    var dateJour = Utilities.formatDate(new Date(), FUSEAU, 'yyyy-MM-dd');
    var entites = entitesDuJour_(dateJour);

    // Le recoupement porte sur les 50 candidats, pas seulement les 8 retenus :
    // sinon une entité couverte par une histoire écartée semblerait « sans écho ».
    var entitesTrouvees = {};
    if (entites.length) {
      histoires.forEach(function (h) {
        var titreNorm = normaliserPourRecoupement_(h.titre);
        entites.forEach(function (ent) {
          if (motCommun_(titreNorm, ent.norm)) {
            entitesTrouvees[ent.nom] = true;
            if (!h.entite) h.entite = ent.nom;
          }
        });
      });
    }
    var sansEcho = entites
      .map(function (ent) { return ent.nom; })
      .filter(function (nom) { return !entitesTrouvees[nom]; });

    // Les recoupées passent devant, chaque groupe trié par score.
    var recoupees = histoires.filter(function (h) { return h.entite; })
      .sort(function (a, b) { return b.score - a.score; });
    var autres = histoires.filter(function (h) { return !h.entite; })
      .sort(function (a, b) { return b.score - a.score; });
    var retenues = recoupees.concat(autres).slice(0, HN_NB_GARDER);

    var feuille = feuilleActus_();
    ecraserLignesActusDuJour_(feuille, dateJour);
    retenues.forEach(function (h) {
      feuille.appendRow([dateJour, h.titre, h.url, h.discussion, h.score,
                          h.commentaires, h.horodatage, h.entite || '']);
      // La colonne date reste du texte : sinon Sheets la convertit en objet Date.
      feuille.getRange(feuille.getLastRow(), 1).setNumberFormat('@');
    });
    // Ligne de cache dédiée : la colonne "entite" y porte tout le tableau
    // JSON des entités sans écho, calculé sur les 50 candidats, pas sur les
    // 8 retenus. Repérée par son titre sentinelle, effacée comme les autres
    // lignes du jour par ecraserLignesActusDuJour_.
    feuille.appendRow([dateJour, HN_TITRE_META_SANS_ECHO, '', '', 0, 0, '',
                        JSON.stringify(sansEcho)]);
    feuille.getRange(feuille.getLastRow(), 1).setNumberFormat('@');

    Logger.log('Hacker News : ' + retenues.length + ' histoires retenues (' +
               recoupees.length + ' recoupée(s) sur ' + histoires.length +
               ', ' + sansEcho.length + ' entité(s) sans écho).');

  } catch (e) {
    Logger.log('ERREUR histoiresDuJour : ' + e);
  }
}

function essaiActus() {
  histoiresDuJour();
}

/*** ---------- Recoupement avec l'archive du jour ---------- ***/

/* fichierArchive_ vient de traduction.gs — ne pas le redéclarer. */
function entitesDuJour_(dateJour) {
  try {
    var fichier = fichierArchive_(dateJour);
    if (!fichier) return [];

    var env = JSON.parse(fichier.getBlob().getDataAsString());
    var donnees = env.donnees;
    if (!donnees) return [];

    var vues = {};
    var out = [];
    (donnees.themes || []).forEach(function (th) {
      (th.points || []).forEach(function (p) {
        (p.entites || []).forEach(function (e) {
          var norm = normaliserPourRecoupement_(e);
          if (!norm || vues[norm]) return;
          vues[norm] = true;
          out.push({ nom: e, norm: norm });
        });
      });
    });
    return out;
  } catch (e) {
    Logger.log('entitesDuJour_ : ' + e);
    return [];
  }
}

/* Même logique que normaliser() côté site : minuscule, accents retirés.
   La classe du regex couvre les signes diacritiques combinants Unicode
   U+0300 à U+036F, isolés par la décomposition NFD. */
function normaliserPourRecoupement_(s) {
  return String(s || '').toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/* Recherche l'entité comme mot entier, pas comme simple sous-chaîne
   (« IA » ne doit pas matcher à l'intérieur de « social »). */
function motCommun_(titreNorm, entiteNorm) {
  if (!entiteNorm) return false;
  var echappe = entiteNorm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  var motif = new RegExp('(^|[^a-z0-9])' + echappe + '([^a-z0-9]|$)');
  return motif.test(titreNorm);
}

/*** ---------- Onglet « Actus » ---------- ***/

/* ouvrirIndex_ vient de analyse.js — ne pas le redéclarer. */
function feuilleActus_() {
  var ss = ouvrirIndex_();
  if (!ss) throw new Error('Classeur index introuvable.');
  var f = ss.getSheetByName('Actus');
  if (!f) {
    f = ss.insertSheet('Actus');
    f.appendRow(['date', 'titre', 'url', 'discussion', 'score',
                 'commentaires', 'horodatage', 'entite']);
    f.setFrozenRows(1);
  }
  return f;
}

function ecraserLignesActusDuJour_(feuille, dateJour) {
  var n = feuille.getLastRow();
  if (n < 2) return;
  var dates = feuille.getRange(2, 1, n - 1, 1).getValues();
  for (var i = dates.length - 1; i >= 0; i--) {
    var v = dates[i][0];
    // normaliserDate_ vient de lecture.gs — ne pas la redéclarer.
    var texte = normaliserDate_(v);
    if (texte === dateJour) feuille.deleteRow(i + 2);
  }
}

function toutesActus_() {
  var f = feuilleActus_();
  var n = f.getLastRow();
  if (n < 2) return [];
  var largeur = Math.max(f.getLastColumn(), 8);
  return f.getRange(2, 1, n - 1, largeur).getValues().map(function (l) {
    return {
      date: normaliserDate_(l[0]), titre: l[1], url: l[2], discussion: l[3],
      score: l[4], commentaires: l[5], horodatage: l[6], entite: l[7] || ''
    };
  });
}

/*** ---------- Appel depuis le site ---------- ***/

/* codeOk_ vient de site.gs — ne pas le redéclarer. */
/* Historique complet (pas seulement le jour courant), pour la fenêtre
   « Croiser les sources » : elle calcule elle-même sa couverture par
   période côté site. */
function chargerActusHistorique(code) {
  try {
    if (!codeOk_(code)) return JSON.stringify([]);
    var lignes = toutesActus_().filter(function (l) { return l.titre !== HN_TITRE_META_SANS_ECHO; });
    return JSON.stringify(lignes.map(function (l) {
      return { date: l.date, entite: l.entite || '', score: l.score };
    }));
  } catch (e) {
    Logger.log('chargerActusHistorique : ' + e);
    return JSON.stringify([]);
  }
}

function chargerActus(code) {
  try {
    if (!codeOk_(code)) return JSON.stringify({ erreur: 'acces' });

    var dateJour = Utilities.formatDate(new Date(), FUSEAU, 'yyyy-MM-dd');
    var lignes = toutesActus_().filter(function (l) { return l.date === dateJour; });

    var meta = lignes.filter(function (l) { return l.titre === HN_TITRE_META_SANS_ECHO; })[0];
    var histoires = lignes.filter(function (l) { return l.titre !== HN_TITRE_META_SANS_ECHO; });

    var sansEcho = [];
    if (meta) {
      try { sansEcho = JSON.parse(meta.entite || '[]'); } catch (e) {}
    }

    // L'ordre en feuille porte déjà le tri voulu (recoupées, puis score) :
    // on ne le retouche pas ici.
    return JSON.stringify({
      histoires: histoires.map(function (l) {
        return {
          titre: l.titre, url: l.url, discussion: l.discussion,
          score: l.score, commentaires: l.commentaires,
          horodatage: l.horodatage, entite: l.entite
        };
      }),
      sansEcho: sansEcho
    });
  } catch (e) {
    Logger.log('chargerActus : ' + e);
    return JSON.stringify({ histoires: [], sansEcho: [] });
  }
}
