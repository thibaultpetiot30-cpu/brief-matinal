/**
 * MODULE BOURSE — Brief matinal
 * ------------------------------
 * Affiche le cours des sociétés cotées citées dans le brief.
 *
 * Deux déclencheurs dédiés :
 *  - resoudreTickers (14h-15h) : 1 appel Gemini au plus, et seulement
 *    s'il y a des entités jamais vues. Associe entité → action.
 *  - coursDuJour (23h-minuit) : 0 appel Gemini. Relève les cours après
 *    la clôture de Paris et de New York.
 *
 * Les cours viennent de GOOGLEFINANCE, évaluée dans le classeur index :
 * ni clé ni quota à gérer, Euronext compris. Google interdit de lire son
 * HISTORIQUE depuis Apps Script (#N/A) : on relève donc le cours du jour
 * et on construit notre propre historique dans l'onglet Cours. La courbe
 * s'allonge d'un point par séance à partir de la mise en service.
 *
 * Installation : lancer une fois installerDeclencheursBourse().
 */

var BOURSE_ENTITES_MAX = 40;      // entités neuves soumises à Gemini par jour
var BOURSE_NON_COTE = '—';        // mémorisé : une entité non cotée le reste
var BOURSE_JOURS_SITE = 45;       // profondeur envoyée au site
var BOURSE_LIGNES_LUES = 4000;    // seule la fin de l'onglet Cours est relue
var BOURSE_ATTENTES = 8;          // nombre de relectures de GOOGLEFINANCE
var BOURSE_ATTENTE_MS = 4000;     // pause entre deux relectures

// ============ RÉSOLUTION ENTITÉ → ACTION (14h-15h) ============
function resoudreTickers() {
  try {
    var dateJour = Utilities.formatDate(new Date(), FUSEAU, 'yyyy-MM-dd');
    /* entitesDuJour_ vient de hackernews.gs — ne pas la redéclarer. */
    var cache = chargerCacheTickers_();
    var neuves = entitesDuJour_(dateJour)
      .map(function (e) { return e.nom; })
      .filter(function (nom) { return cache[cleBourse_(nom)] === undefined; })
      .slice(0, BOURSE_ENTITES_MAX);

    if (!neuves.length) {
      Logger.log('Bourse : aucune entité neuve.');
      return;
    }

    var reponses = demanderTickers_(neuves);
    if (!reponses) return;     // échec Gemini : rien en cache, on réessaiera

    var aVerifier = [];
    var nonCotees = [];
    reponses.forEach(function (r) {
      if (neuves.indexOf(r.entite) === -1) return;
      var ticker = String(r.ticker || '').trim().toUpperCase();
      if (/^[A-Z.]+:[A-Z0-9.\-]+$/.test(ticker)) {
        aVerifier.push({ entite: r.entite, ticker: ticker });
      } else {
        nonCotees.push(r.entite);
      }
    });

    // Gemini peut inventer un symbole : seule une cotation réelle le valide.
    var cotes = aVerifier.length
      ? lireCotations_(aVerifier.map(function (x) { return x.ticker; })) : {};

    var f = feuilleTickers_();
    var horodatage = Utilities.formatDate(new Date(), FUSEAU, 'yyyy-MM-dd HH:mm');
    var valides = 0;

    aVerifier.forEach(function (x) {
      var c = cotes[x.ticker];
      if (!c) {
        // Pas mis en cache : GOOGLEFINANCE a pu simplement échouer ce jour-là.
        Logger.log('Bourse : ' + x.entite + ' → ' + x.ticker + ' sans cotation, ignoré.');
        return;
      }
      f.appendRow([x.entite, x.ticker, c.nom, horodatage]);
      valides++;
    });
    nonCotees.forEach(function (nom) {
      f.appendRow([nom, BOURSE_NON_COTE, '', horodatage]);
    });

    Logger.log('Bourse : ' + neuves.length + ' entité(s) soumise(s), ' + valides +
               ' cotée(s), ' + nonCotees.length + ' non cotée(s).');

  } catch (e) {
    Logger.log('ERREUR resoudreTickers : ' + e);
  }
}

function demanderTickers_(entites) {
  var schema = {
    type: 'ARRAY',
    items: {
      type: 'OBJECT',
      properties: {
        entite: { type: 'STRING' },
        ticker: { type: 'STRING' }
      },
      required: ['entite', 'ticker']
    }
  };

  var consigne =
    'Pour chaque nom ci-dessous, donne le symbole boursier de la société ' +
    'au format Google Finance PLACE:SYMBOLE (exemples : NASDAQ:NVDA, ' +
    'NYSE:IBM, EPA:MC, ETR:SAP, LON:AZN, TYO:7203, HKG:0700).\n' +
    'Règles strictes :\n' +
    '- Choisis la cotation principale de la société.\n' +
    '- Laisse ticker vide pour : une personne, un produit, une filiale, ' +
    'un média, un État, une institution, une société non cotée (OpenAI, ' +
    'Anthropic), ou au moindre doute.\n' +
    '- Une marque peut être rattachée à sa société seulement si elles se ' +
    'confondent dans l\'usage (Google → NASDAQ:GOOGL).\n' +
    '- Recopie chaque nom à l\'identique dans le champ entite.\n\n' +
    'Noms :\n' + entites.join('\n');

  var brut = appelGemini(consigne, MODELE_EXTRACTION, schema);
  if (!brut) {
    Logger.log('Bourse : pas de réponse de Gemini.');
    return null;
  }

  try {
    var liste = JSON.parse(brut);
    return Array.isArray(liste) ? liste : null;
  } catch (e) {
    Logger.log('Bourse : réponse Gemini illisible.');
    return null;
  }
}

// ============ RELEVÉ DES COURS (23h-minuit) ============
function coursDuJour() {
  try {
    var cache = chargerCacheTickers_();
    var vus = {};
    Object.keys(cache).forEach(function (cle) {
      if (cache[cle] !== BOURSE_NON_COTE) vus[cache[cle]] = true;
    });
    var tickers = Object.keys(vus);

    if (!tickers.length) {
      Logger.log('Bourse : aucun ticker connu.');
      return;
    }

    var cotes = lireCotations_(tickers);
    var f = feuilleCours_();
    var lignes = indexerLignesCours_(f);
    var nouvelles = [];
    var majs = 0;

    Object.keys(cotes).forEach(function (ticker) {
      var c = cotes[ticker];
      // La date est celle de la dernière séance, pas celle du relevé :
      // un week-end ou un jour férié ne crée donc pas de faux point.
      if (!c.date) return;
      var ligne = [c.date, ticker, c.prix, c.variation, c.devise];
      var existante = lignes[c.date + '|' + ticker];
      if (existante) {
        // Un lancement manuel en journée ne doit pas figer un cours provisoire.
        f.getRange(existante, 1, 1, ligne.length).setValues([ligne]);
        majs++;
      } else {
        nouvelles.push(ligne);
      }
    });

    if (nouvelles.length) {
      var debut = f.getLastRow() + 1;
      // La colonne date reste du texte : sinon Sheets la convertit en objet Date.
      f.getRange(debut, 1, nouvelles.length, 1).setNumberFormat('@');
      f.getRange(debut, 1, nouvelles.length, nouvelles[0].length).setValues(nouvelles);
    }

    Logger.log('Bourse : ' + nouvelles.length + ' cours ajoutés, ' + majs +
               ' mis à jour, sur ' + tickers.length + ' tickers.');

  } catch (e) {
    Logger.log('ERREUR coursDuJour : ' + e);
  }
}

function indexerLignesCours_(f) {
  var n = f.getLastRow();
  var index = {};
  if (n < 2) return index;
  var premiere = Math.max(2, n - BOURSE_LIGNES_LUES + 1);
  f.getRange(premiere, 1, n - premiere + 1, 2).getValues().forEach(function (l, i) {
    /* normaliserDate_ vient de lecture.gs — ne pas la redéclarer. */
    index[normaliserDate_(l[0]) + '|' + String(l[1]).trim()] = premiere + i;
  });
  return index;
}

// ============ GOOGLEFINANCE ============

/**
 * Évalue GOOGLEFINANCE dans l'onglet CoursCalcul puis relit le résultat.
 * Rend { 'NASDAQ:NVDA': { prix, variation, devise, date, nom } }, sans les
 * symboles qui n'ont pas de cotation.
 */
function lireCotations_(tickers) {
  var f = feuilleCalcul_();
  var attributs = ['price', 'changepct', 'currency', 'tradetime', 'name'];

  f.clearContents();
  f.getRange(1, 1, tickers.length, 1).setNumberFormat('@');
  f.getRange(1, 1, tickers.length, 1).setValues(
    tickers.map(function (x) { return [x]; }));
  f.getRange(1, 2, tickers.length, attributs.length).setFormulas(
    tickers.map(function (x, i) {
      return attributs.map(function (a) {
        return '=IFERROR(GOOGLEFINANCE($A' + (i + 1) + ',"' + a + '"),"")';
      });
    }));
  SpreadsheetApp.flush();

  // Les cellules se remplissent par à-coups : on attend que tout soit
  // arrivé, ou que le nombre de cotations cesse d'augmenter.
  var lignes = [];
  var precedent = -1;
  for (var i = 0; i < BOURSE_ATTENTES; i++) {
    Utilities.sleep(BOURSE_ATTENTE_MS);
    lignes = f.getRange(1, 1, tickers.length, attributs.length + 1).getValues();
    var compte = lignes.filter(function (l) { return typeof l[1] === 'number'; }).length;
    if (compte === tickers.length || (compte > 0 && compte === precedent)) break;
    precedent = compte;
  }

  var out = {};
  lignes.forEach(function (l) {
    if (typeof l[1] !== 'number' || l[1] <= 0) return;
    out[String(l[0]).trim()] = {
      prix: l[1],
      variation: typeof l[2] === 'number' ? l[2] : '',
      devise: String(l[3] || ''),
      date: l[4] instanceof Date
        ? Utilities.formatDate(l[4], FUSEAU, 'yyyy-MM-dd') : '',
      nom: String(l[5] || '')
    };
  });

  f.clearContents();
  return out;
}

/*** ---------- Onglets ---------- ***/

/* ouvrirIndex_ vient de analyse.js — ne pas le redéclarer. */
function feuilleBourse_(nom, entetes) {
  var ss = ouvrirIndex_();
  if (!ss) throw new Error('Classeur index introuvable.');
  var f = ss.getSheetByName(nom);
  if (!f) {
    f = ss.insertSheet(nom);
    if (entetes) {
      f.appendRow(entetes);
      f.setFrozenRows(1);
    }
  }
  return f;
}

function feuilleTickers_() {
  return feuilleBourse_('Tickers', ['entite', 'ticker', 'nom officiel', 'resolu le']);
}

function feuilleCours_() {
  return feuilleBourse_('Cours', ['date', 'ticker', 'prix', 'variation %', 'devise']);
}

function feuilleCalcul_() {
  return feuilleBourse_('CoursCalcul', null);   // brouillon, vidé après chaque lecture
}

/** Même clé des deux côtés : « Open AI » et « OpenAI » sont une seule entité. */
function cleBourse_(nom) {
  return String(nom || '').toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function chargerCacheTickers_() {
  var f = feuilleTickers_();
  var table = {};
  if (f.getLastRow() < 2) return table;

  f.getRange(2, 1, f.getLastRow() - 1, 2).getValues().forEach(function (l) {
    var cle = cleBourse_(l[0]);
    var ticker = String(l[1]).trim();
    if (cle && ticker) table[cle] = ticker;   // la dernière ligne l'emporte
  });
  return table;
}

/*** ---------- Appel depuis le site ---------- ***/

/* codeOk_ vient de site.gs — ne pas le redéclarer. */
/**
 * Rend { tickers: { cle: 'NASDAQ:NVDA' }, series: { 'NASDAQ:NVDA':
 * [[date, prix, variation, devise], ...] } }, dates croissantes.
 */
function chargerCours(code) {
  try {
    if (!codeOk_(code)) return JSON.stringify({ tickers: {}, series: {} });

    var cache = chargerCacheTickers_();
    var tickers = {};
    Object.keys(cache).forEach(function (cle) {
      if (cache[cle] !== BOURSE_NON_COTE) tickers[cle] = cache[cle];
    });

    var d = new Date();
    d.setDate(d.getDate() - BOURSE_JOURS_SITE);
    var borne = Utilities.formatDate(d, FUSEAU, 'yyyy-MM-dd');

    var series = {};
    var f = feuilleCours_();
    var n = f.getLastRow();
    if (n >= 2) {
      var premiere = Math.max(2, n - BOURSE_LIGNES_LUES + 1);
      f.getRange(premiere, 1, n - premiere + 1, 5).getValues().forEach(function (l) {
        var date = normaliserDate_(l[0]);
        var ticker = String(l[1]).trim();
        if (!date || date < borne || !ticker) return;
        if (!series[ticker]) series[ticker] = [];
        series[ticker].push([date, l[2], l[3], l[4]]);
      });
    }

    Object.keys(series).forEach(function (k) {
      series[k].sort(function (a, b) { return a[0] < b[0] ? -1 : 1; });
    });

    return JSON.stringify({ tickers: tickers, series: series });

  } catch (e) {
    Logger.log('chargerCours : ' + e);
    return JSON.stringify({ tickers: {}, series: {} });
  }
}

/*** ---------- Installation et essais ---------- ***/

/** À lancer une seule fois : crée les deux déclencheurs, sans doublon. */
function installerDeclencheursBourse() {
  var existants = ScriptApp.getProjectTriggers().map(function (d) {
    return d.getHandlerFunction();
  });

  if (existants.indexOf('resoudreTickers') === -1) {
    ScriptApp.newTrigger('resoudreTickers').timeBased()
      .everyDays(1).atHour(14).inTimezone(FUSEAU).create();
  }
  if (existants.indexOf('coursDuJour') === -1) {
    ScriptApp.newTrigger('coursDuJour').timeBased()
      .everyDays(1).atHour(23).inTimezone(FUSEAU).create();
  }
  Logger.log('Déclencheurs Bourse en place.');
}

/** Vérifie GOOGLEFINANCE sans appeler Gemini ni écrire dans Cours. */
function essaiCotations() {
  Logger.log(JSON.stringify(lireCotations_(['NASDAQ:NVDA', 'EPA:MC', 'NYSE:XXXXX'])));
}
