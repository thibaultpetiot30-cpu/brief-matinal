/*** lecture.gs — une lecture par jour, en écho à l'actualité ***/

// DOSSIER_ARCHIVES et FUSEAU viennent d'archivage.gs — ne pas les redéclarer.
var MODELE_LECTURE = 'gemini-3.6-flash';

var DOMAINES = [
  'Philosophie', 'Sociologie', 'Histoire', 'Économie', 'Sciences',
  'Mathématiques', 'Anthropologie', 'Psychologie', 'Essai politique',
  'Littérature', 'Technique & société'
];

/**
 * Point d'entrée du déclencheur. À appeler APRÈS analyserDate.
 */
function lectureDuJour(dateISO) {
  // Un déclencheur horaire passe un objet événement en argument : on ne le
  // garde que s'il ressemble vraiment à une date.
  var date = (typeof dateISO === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateISO))
    ? dateISO
    : Utilities.formatDate(new Date(), FUSEAU, 'yyyy-MM-dd');

  if (lireLecture_(date)) {
    Logger.log('Lecture déjà choisie pour le ' + date);
    return;
  }

  var archive = lireArchive_(date);
  if (!archive) { Logger.log('Aucune archive pour le ' + date); return; }

  var passe = historiqueLectures_();
  var livre = choisirLivre_(archive, passe);
  if (!livre || !livre.titre) { Logger.log('Aucune lecture proposée.'); return; }

  // Garde-fou : le modèle se répète parfois malgré la consigne.
  var cle = normaliserTitre_(livre.titre);
  var deja = passe.some(function (l) { return normaliserTitre_(l.titre) === cle; });
  if (deja) {
    Logger.log('Doublon rejeté : ' + livre.titre);
    return;
  }

  ecrireLecture_(date, livre);
  Logger.log('Lecture du ' + date + ' : ' + livre.titre + ' — ' + livre.auteur);
}

/*** ---------- Lecture de l'archive du jour ---------- ***/

function lireArchive_(date) {
  try {
    var dossier = getOuCreerDossier_(DOSSIER_ARCHIVES);
    var it = dossier.getFilesByName(date + '.json');
    if (!it.hasNext()) return null;

    var env = JSON.parse(it.next().getBlob().getDataAsString());
    // La matière utile est sous « donnees », comme dans analyserDate.
    return env.donnees || null;
  } catch (e) {
    Logger.log('lireArchive_ : ' + e);
    return null;
  }
}

/*** ---------- Onglet « Lectures » ---------- ***/

function feuilleLectures_() {
  var ss = ouvrirIndex_();
  if (!ss) throw new Error('Classeur index introuvable.');
  var f = ss.getSheetByName('Lectures');
  if (!f) {
    f = ss.insertSheet('Lectures');
    f.appendRow(['date', 'titre', 'auteur', 'annee', 'domaine',
                 'resume', 'points', 'echo']);
    f.setFrozenRows(1);
  }
  return f;
}

function normaliserTitre_(t) {
  return String(t || '').toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

/** Sheets convertit les dates en objets Date : on renormalise en AAAA-MM-JJ. */
function normaliserDate_(v) {
  if (v instanceof Date) {
    return Utilities.formatDate(v, FUSEAU, 'yyyy-MM-dd');
  }
  return String(v || '').trim().slice(0, 10);
}

function toutesLectures_() {
  var f = feuilleLectures_();
  var n = f.getLastRow();
  if (n < 2) return [];
  var largeur = Math.max(f.getLastColumn(), 9);
  return f.getRange(2, 1, n - 1, largeur).getValues().map(function (l) {
    return {
      date: normaliserDate_(l[0]), titre: l[1], auteur: l[2], annee: l[3],
      domaine: l[4], resume: l[5], points: l[6], echo: l[7],
      couverture: (l[8] && l[8] !== '—') ? String(l[8]) : ''
    };
  });
}

function lireLecture_(date) {
  var t = toutesLectures_().filter(function (l) { return l.date === date; });
  return t.length ? t[0] : null;
}

/** Les 40 dernières, suffisant pour l'anti-doublon sans gonfler le prompt. */
function historiqueLectures_() {
  return toutesLectures_().slice(-40);
}

function ecrireLecture_(date, livre) {
  var f = feuilleLectures_();
  if (f.getLastColumn() < 9) f.getRange(1, 9).setValue('couverture');

  var couv = '';
  try { couv = couvertureLivre_(livre.titre, livre.auteur); } catch (e) {}

  f.appendRow([
    date, livre.titre, livre.auteur, livre.annee || '', livre.domaine || '',
    livre.resume || '',
    JSON.stringify(livre.points || []),
    JSON.stringify(livre.echo || []),
    couv || '—'
  ]);
  // La colonne date reste du texte : sinon Sheets la convertit en objet Date.
  f.getRange(f.getLastRow(), 1).setNumberFormat('@');
}

/*** ---------- Appel Gemini ---------- ***/

function choisirLivre_(archive, passe) {
  var SCHEMA = {
    type: 'OBJECT',
    properties: {
      titre:   { type: 'STRING' },
      auteur:  { type: 'STRING' },
      annee:   { type: 'STRING' },
      domaine: { type: 'STRING', enum: DOMAINES },
      resume:  { type: 'STRING' },
      points:  { type: 'ARRAY', items: { type: 'STRING' } },
      echo: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            info:    { type: 'STRING' },
            lecture: { type: 'STRING' }
          },
          required: ['info', 'lecture']
        }
      }
    },
    required: ['titre', 'auteur', 'domaine', 'resume', 'points', 'echo']
  };

  // Matière du jour : titres et accroche suffisent, inutile d'envoyer tout le détail.
  var matiere = (archive.themes || []).map(function (t) {
    return '— ' + t.nom + ' (' + (t.categorie || '') + ') : ' +
      (t.points || []).slice(0, 4).map(function (p) { return p.titre; }).join(' ; ');
  }).join('\n');

  var titresVus = passe.map(function (l) {
    return l.titre + ' (' + l.auteur + ')';
  }).join(' | ') || 'aucun';

  var domainesRecents = passe.slice(-3).map(function (l) { return l.domaine; })
    .filter(Boolean);

  var invite =
    'Voici l\'actualité du jour, telle qu\'elle apparaît dans un brief de veille :\n\n' +
    (archive.accroche ? archive.accroche + '\n\n' : '') + matiere + '\n\n' +
    'Propose UN livre à lire aujourd\'hui.\n\n' +
    'Le livre doit offrir un pas de côté, pas un commentaire de l\'actualité. ' +
    'Il éclaire une question de fond que cette actualité soulève sans la nommer : ' +
    'le pouvoir, l\'attention, le hasard, la décision, la mesure, l\'autorité, ' +
    'la technique, la rareté, la croyance, l\'échelle. ' +
    'Un ouvrage exigeant mais accessible, disponible en français, ' +
    'écrit avant l\'actualité qu\'il éclaire. Évite les livres de management, ' +
    'de développement personnel, et les essais d\'actualité récents.\n\n' +
    'DÉJÀ PROPOSÉS, à ne jamais reprendre : ' + titresVus + '\n' +
    (domainesRecents.length
      ? 'DOMAINES DES DERNIERS JOURS, à éviter aujourd\'hui : ' +
        domainesRecents.join(', ') + '\n'
      : '') +
    '\nresume : 3 à 5 phrases — la thèse du livre et sa manière de procéder. ' +
    'Pas de superlatif, pas de quatrième de couverture.\n' +
    'points : 3 à 5 notions ou arguments centraux, formulés en une ligne chacun.\n' +
    'echo : 2 à 3 objets. Pour chacun, "info" reprend une information ' +
    'précise du brief ci-dessus, et "lecture" explique en deux ou trois phrases ' +
    'ce que le livre permet d\'en penser autrement. Aucune complaisance : ' +
    'si le rapprochement est faible, dis en quoi le livre déplace la question ' +
    'plutôt que d\'y répondre.';

  var brut = appelGemini(invite, MODELE_LECTURE, SCHEMA);
  if (!brut || !brut.trim()) return null;

  try {
    return JSON.parse(brut.replace(/```json/gi, '').replace(/```/g, '').trim());
  } catch (e) {
    Logger.log('choisirLivre_ : JSON illisible — ' + e);
    return null;
  }
}

/*** ---------- Service au site ---------- ***/

function chargerLecture(date, code) {
  try {
    if (!codeOk_(code)) return JSON.stringify({ erreur: 'acces' });
    var l = lireLecture_(date);
    if (!l) return JSON.stringify(null);

    var points = [], echo = [];
    try { points = JSON.parse(l.points || '[]'); } catch (e) {}
    try { echo   = JSON.parse(l.echo   || '[]'); } catch (e) {}

    return JSON.stringify({
      titre: l.titre, auteur: l.auteur, annee: l.annee,
      domaine: l.domaine, resume: l.resume, points: points, echo: echo,
      couverture: l.couverture || ''
    });
  } catch (e) {
    Logger.log('chargerLecture : ' + e);
    return JSON.stringify(null);
  }
}

/**
 * Toutes les lectures déjà proposées, pour la bibliothèque du site.
 * Version allégée (sans résumé ni points) : la fiche complète d'un
 * jour reste servie par chargerLecture(). Plus récente en premier.
 * Appelée par le site : toute modification exige un déploiement.
 */
function chargerLectures(code) {
  try {
    if (!codeOk_(code)) return JSON.stringify([]);
    var liste = toutesLectures_()
      .filter(function (l) { return l.date && l.titre; })
      .map(function (l) {
        return {
          date: l.date, titre: String(l.titre), auteur: String(l.auteur || ''),
          annee: l.annee ? String(l.annee) : '', domaine: String(l.domaine || ''),
          couverture: l.couverture || ''
        };
      });
    liste.sort(function (a, b) { return a.date < b.date ? 1 : (a.date > b.date ? -1 : 0); });
    return JSON.stringify(liste);
  } catch (e) {
    Logger.log('chargerLectures : ' + e);
    return JSON.stringify([]);
  }
}

/*** ---------- Rattrapage manuel ---------- ***/

/** Comble les jours sans lecture, du plus ancien au plus récent. */
function rejouerLectures(nbMax) {
  var dossier = getOuCreerDossier_(DOSSIER_ARCHIVES);
  var it = dossier.getFiles();
  var dates = [];

  while (it.hasNext()) {
    var m = it.next().getName().match(/^(\d{4}-\d{2}-\d{2})\.json$/);
    if (m) dates.push(m[1]);
  }
  dates.sort();

  var faits = 0;
  var plafond = nbMax || 4;   // 4 appels : on reste sous les 6 minutes
  for (var i = 0; i < dates.length && faits < plafond; i++) {
    if (lireLecture_(dates[i])) continue;
    lectureDuJour(dates[i]);
    faits++;
    Utilities.sleep(4000);
  }
  Logger.log('Rattrapage : ' + faits + ' lecture(s) ajoutée(s).');
}

function testService() {
  var code = PropertiesService.getScriptProperties().getProperty('CODE_ACCES');
  var date = Utilities.formatDate(new Date(), FUSEAU, 'yyyy-MM-dd');
  Logger.log(chargerLecture(date, code));
}

function corrigerFormatDates() {
  var f = feuilleLectures_();
  if (f.getLastRow() < 2) return;
  var plage = f.getRange(2, 1, f.getLastRow() - 1, 1);
  var vals = plage.getValues().map(function (l) { return [normaliserDate_(l[0])]; });
  plage.setNumberFormat('@');
  plage.setValues(vals);
  Logger.log('Colonne date normalisée : ' + vals.length + ' ligne(s).');
}

/*** ---------- Couverture (Open Library, sans clé) ---------- ***/

/**
 * Cherche la couverture en trois passes : Open Library par titre+auteur,
 * puis Google Books (API publique, sans clé pour la recherche simple),
 * puis Open Library par titre seul. Rend '' si rien.
 */
function couvertureLivre_(titre, auteur) {
  var u = couvOpenLibrary_(titre, auteur);
  if (u) return u;

  u = couvGoogleBooks_(titre, auteur);
  if (u) return u;

  return couvOpenLibrary_(titre, '');
}

function couvOpenLibrary_(titre, auteur) {
  try {
    var url = 'https://openlibrary.org/search.json?title=' +
      encodeURIComponent(titre) +
      (auteur ? '&author=' + encodeURIComponent(auteur) : '') +
      '&fields=cover_i&limit=5';

    var rep = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    if (rep.getResponseCode() !== 200) return '';

    var docs = JSON.parse(rep.getContentText()).docs || [];
    for (var i = 0; i < docs.length; i++) {
      if (docs[i].cover_i) {
        return 'https://covers.openlibrary.org/b/id/' + docs[i].cover_i + '-L.jpg';
      }
    }
    return '';
  } catch (e) {
    Logger.log('couvOpenLibrary_ : ' + e);
    return '';
  }
}

/** Google Books : bien meilleur que Open Library sur le fonds français. */
function couvGoogleBooks_(titre, auteur) {
  try {
    var q = 'intitle:' + titre + (auteur ? '+inauthor:' + auteur : '');
    var url = 'https://www.googleapis.com/books/v1/volumes?q=' +
      encodeURIComponent(q) + '&maxResults=5&country=FR';

    var rep = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    if (rep.getResponseCode() !== 200) return '';

    var items = JSON.parse(rep.getContentText()).items || [];
    for (var i = 0; i < items.length; i++) {
      var liens = (items[i].volumeInfo || {}).imageLinks;
      if (liens && (liens.thumbnail || liens.smallThumbnail)) {
        // On passe en https et on retire le rognage par défaut.
        return String(liens.thumbnail || liens.smallThumbnail)
          .replace(/^http:/, 'https:')
          .replace('&edge=curl', '')
          .replace('zoom=1', 'zoom=2');
      }
    }
    return '';
  } catch (e) {
    Logger.log('couvGoogleBooks_ : ' + e);
    return '';
  }
}

/** Ajoute la couverture aux lignes qui n'en ont pas encore. */
function completerCouvertures() {
  var f = feuilleLectures_();
  var n = f.getLastRow();
  if (n < 2) { Logger.log('Aucune lecture.'); return; }

  // La colonne 9 accueille la couverture ; on l'ajoute si elle manque.
  if (f.getLastColumn() < 9) f.getRange(1, 9).setValue('couverture');

  var lignes = f.getRange(2, 1, n - 1, 9).getValues();
  var faites = 0;

  for (var i = 0; i < lignes.length; i++) {
    if (lignes[i][8]) continue;                 // déjà renseignée
    var u = couvertureLivre_(lignes[i][1], lignes[i][2]);
    f.getRange(i + 2, 9).setValue(u || '—');    // '—' mémorise l'échec
    if (u) faites++;
    Utilities.sleep(600);
  }
  Logger.log(faites + ' couverture(s) trouvée(s).');
}

function reessayerCouvertures() {
  var f = feuilleLectures_();
  var n = f.getLastRow();
  if (n < 2) return;

  var lignes = f.getRange(2, 1, n - 1, 9).getValues();
  var faites = 0;
  for (var i = 0; i < lignes.length; i++) {
    // On repasse sur les vides ET sur les échecs mémorisés.
    if (lignes[i][8] && lignes[i][8] !== '—') continue;
    var u = couvertureLivre_(lignes[i][1], lignes[i][2]);
    f.getRange(i + 2, 9).setValue(u || '—');
    if (u) faites++;
    Utilities.sleep(600);
  }
  Logger.log(faites + ' couverture(s) récupérée(s) au second passage.');
}