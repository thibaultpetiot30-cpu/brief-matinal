/**
 * MODULE D'ARCHIVAGE — Brief matinal
 * ----------------------------------
 * À coller tel quel à la fin de ton script existant (ou dans un nouveau
 * fichier .gs du même projet Apps Script).
 *
 * Ne modifie rien de ton code actuel. Une seule ligne est à ajouter
 * ailleurs : voir les instructions.
 */

// ─── Réglages ────────────────────────────────────────────────────────
const DOSSIER_ARCHIVES = 'Brief matinal - Archives';
const NOM_FEUILLE_INDEX = 'Brief matinal - Index';
const FUSEAU = 'Europe/Paris';


/**
 * Point d'entrée : archive le brief du jour.
 * @param {Object} donnees - l'objet JSON déjà parsé issu de Gemini
 * @param {Date} [dateRef] - jour à archiver (défaut : aujourd'hui). Permet
 *   à rattraperJour() (extraction.js) d'archiver sous la bonne date au lieu
 *   d'écraser l'archive du jour réel.
 */
function archiverBrief(donnees, mails, dateRef) {
  // Tout est encapsulé : si l'archivage plante, le brief part quand même.
  try {
    if (!donnees) {
      Logger.log('Archivage ignoré : aucune donnée reçue.');
      return;
    }

    const dateJour = Utilities.formatDate(dateRef || new Date(), FUSEAU, 'yyyy-MM-dd');
    const nomFichier = dateJour + '.json';
    const dossier = getOuCreerDossier_(DOSSIER_ARCHIVES);

    const enveloppe = {
      date: dateJour,
      genere_le: new Date().toISOString(),
      version_schema: 1,
      newsletters: (mails || []).map(function (m) {
        return { source: m.nomSource, sujet: m.sujet, lien: m.lien };
      }),
      donnees: donnees
    };
    const contenu = JSON.stringify(enveloppe, null, 2);

    // Si tu relances le script le même jour, on remplace au lieu d'empiler.
    const existants = dossier.getFilesByName(nomFichier);
    while (existants.hasNext()) {
      existants.next().setTrashed(true);
    }

    const fichier = dossier.createFile(nomFichier, contenu, MimeType.PLAIN_TEXT);

    indexerBrief_(dateJour, donnees, contenu.length, fichier.getUrl());

    Logger.log('Archivage OK : ' + nomFichier + ' (' + contenu.length + ' caractères)');
  } catch (e) {
    Logger.log('ERREUR archivage — le brief a quand même été envoyé. Détail : ' + e);
  }
}


// ─── Fonctions internes ──────────────────────────────────────────────

function getOuCreerDossier_(nom) {
  const it = DriveApp.getFoldersByName(nom);
  return it.hasNext() ? it.next() : DriveApp.createFolder(nom);
}


function indexerBrief_(dateJour, donnees, taille, url) {
  const props = PropertiesService.getScriptProperties();
  let id = props.getProperty('ID_FEUILLE_INDEX');
  let ss = null;

  if (id) {
    try {
      ss = SpreadsheetApp.openById(id);
    } catch (e) {
      ss = null; // feuille supprimée ou inaccessible : on en recrée une
    }
  }

  if (!ss) {
    ss = SpreadsheetApp.create(NOM_FEUILLE_INDEX);
    props.setProperty('ID_FEUILLE_INDEX', ss.getId());
    ss.getSheets()[0]
      .appendRow(['Date', 'Nb items', 'Taille JSON', 'Fichier', 'Archivé le']);
    Logger.log('Feuille index créée : ' + ss.getUrl());
  }

  const feuille = ss.getSheets()[0];

  // Une relance le même jour met à jour la ligne au lieu d'en ajouter une.
  const dates = feuille.getRange(1, 1, Math.max(feuille.getLastRow(), 1), 1).getValues();
  let ligneCible = -1;
  for (let i = 1; i < dates.length; i++) {
    const val = dates[i][0];
    const texte = (val instanceof Date)
      ? Utilities.formatDate(val, FUSEAU, 'yyyy-MM-dd')
      : String(val).trim();
    if (texte === dateJour) {
      ligneCible = i + 1;
      break;
    }
  }

  const ligne = [
    dateJour,
    compterItems_(donnees),
    taille,
    url,
    Utilities.formatDate(new Date(), FUSEAU, 'yyyy-MM-dd HH:mm')
  ];

  if (ligneCible > 0) {
    feuille.getRange(ligneCible, 1, 1, ligne.length).setValues([ligne]);
  } else {
    feuille.appendRow(ligne);
  }
}


/**
 * Compte les items du brief sans connaître le schéma exact :
 * on retient le plus grand tableau d'objets trouvé dans la structure.
 * Sera remplacé par un comptage précis à l'étape 2.
 */
function compterItems_(obj) {
  let max = 0;

  function explorer(noeud, profondeur) {
    if (profondeur > 6 || noeud === null || typeof noeud !== 'object') return;

    if (Array.isArray(noeud)) {
      const objets = noeud.filter(function (x) {
        return x !== null && typeof x === 'object';
      });
      if (objets.length > max) max = objets.length;
      noeud.forEach(function (x) { explorer(x, profondeur + 1); });
    } else {
      Object.keys(noeud).forEach(function (k) {
        explorer(noeud[k], profondeur + 1);
      });
    }
  }

  explorer(obj, 0);
  return max;
}


// ─── Test manuel ─────────────────────────────────────────────────────

/**
 * Lance cette fonction une fois depuis l'éditeur pour vérifier que tout
 * fonctionne (autorisations Drive + Sheets, création du dossier, etc.).
 * Elle crée un fichier de test que tu pourras supprimer ensuite.
 */
function testerArchivage() {
  archiverBrief({
    test: true,
    themes: [
      { nom: 'Test', items: [{ titre: 'Item A' }, { titre: 'Item B' }] }
    ]
  });
}
