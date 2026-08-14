/**
 * MODULE CALENDRIER — Brief matinal
 * ---------------------------------
 * Crée des événements dans un calendrier dédié à partir du champ
 * "evenements" produit par Gemini.
 *
 * À coller dans un nouveau fichier .gs du projet Apps Script.
 * Nécessite que le module archivage.gs soit déjà en place.
 */

// ─── Réglages ────────────────────────────────────────────────────────
const NOM_CALENDRIER = 'Veille';

// Niveaux de confiance qui donnent lieu à un événement.
// Retire 'moyenne' si tu trouves qu'il y a trop de bruit.
const CONFIANCES_RETENUES = ['haute', 'moyenne'];

// Garde-fou : on refuse les dates au-delà de cet horizon (en jours).
const HORIZON_MAX_JOURS = 400;


/**
 * Point d'entrée.
 * @param {Object} donnees - l'objet JSON parsé issu de Gemini
 * @param {Object} [options] - { simulation: true } pour ne rien créer
 */
function synchroniserEvenements(donnees, options) {
  const simulation = !!(options && options.simulation);

  try {
    const evenements = (donnees && donnees.evenements) || [];
    if (!evenements.length) {
      Logger.log('Calendrier : aucun événement annoncé.');
      return;
    }

    Logger.log((simulation ? '--- SIMULATION --- ' : '') +
               'Calendrier : ' + evenements.length + ' événement(s) à examiner.');

    const feuille = simulation ? null : feuilleEvenements_();
    const clesConnues = simulation ? {} : chargerCles_(feuille);
    const calendrier = simulation ? null : getOuCreerCalendrier_();

    let crees = 0, ignores = 0;

    evenements.forEach(function (ev) {
      const verdict = evaluerEvenement_(ev, clesConnues);

      if (!verdict.retenu) {
        Logger.log('  [IGNORÉ] ' + (ev.intitule || '?') +
                   ' — ' + verdict.raison);
        ignores++;
        return;
      }

      if (simulation) {
        Logger.log('  [CRÉERAIT] ' + verdict.date + ' — ' + ev.intitule +
                   ' (confiance ' + ev.confiance + ')');
        crees++;
        return;
      }

      const dateObj = new Date(verdict.date + 'T12:00:00');
      const evt = calendrier.createAllDayEvent(ev.intitule, dateObj, {
        description: construireDescription_(ev)
      });

      feuille.appendRow([
        verdict.cle,
        verdict.date,
        ev.intitule,
        ev.confiance,
        ev.source || '',
        evt.getId(),
        Utilities.formatDate(new Date(), FUSEAU, 'yyyy-MM-dd HH:mm')
      ]);

      clesConnues[verdict.cle] = true;
      Logger.log('  [CRÉÉ] ' + verdict.date + ' — ' + ev.intitule);
      crees++;
    });

    Logger.log('Calendrier : ' + crees + (simulation ? ' à créer, ' : ' créé(s), ') +
               ignores + ' ignoré(s).');
  } catch (e) {
    Logger.log('ERREUR calendrier — le brief est parti normalement. Détail : ' + e);
  }
}


// ─── Décision ────────────────────────────────────────────────────────

function evaluerEvenement_(ev, clesConnues) {
  if (!ev || !ev.intitule || !ev.date) {
    return { retenu: false, raison: 'champ manquant' };
  }

  if (CONFIANCES_RETENUES.indexOf(ev.confiance) === -1) {
    return { retenu: false, raison: 'confiance « ' + ev.confiance + ' »' };
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(ev.date)) {
    return { retenu: false, raison: 'date mal formée : ' + ev.date };
  }

  const cible = new Date(ev.date + 'T12:00:00');
  if (isNaN(cible.getTime())) {
    return { retenu: false, raison: 'date invalide : ' + ev.date };
  }

  const auj = new Date();
  auj.setHours(0, 0, 0, 0);
  const ecartJours = Math.round((cible - auj) / 86400000);

  if (ecartJours < 0) {
    return { retenu: false, raison: 'date passée (' + ev.date + ')' };
  }
  if (ecartJours > HORIZON_MAX_JOURS) {
    return { retenu: false, raison: 'date trop lointaine (' + ev.date + ')' };
  }

  const cle = cleEvenement_(ev.date, ev.intitule);
  if (clesConnues[cle]) {
    return { retenu: false, raison: 'doublon déjà créé' };
  }

  return { retenu: true, date: ev.date, cle: cle };
}


/** Clé de déduplication : insensible à la casse, aux accents et à la ponctuation. */
function cleEvenement_(date, intitule) {
  const normalise = String(intitule)
    .toLowerCase()
    .replace(/[àâä]/g, 'a').replace(/[éèêë]/g, 'e')
    .replace(/[îï]/g, 'i').replace(/[ôö]/g, 'o')
    .replace(/[ùûü]/g, 'u').replace(/ç/g, 'c')
    .replace(/[^a-z0-9]/g, '')
    .substring(0, 50);
  return date + '|' + normalise;
}


function construireDescription_(ev) {
  const lignes = [];
  if (ev.detail) lignes.push(ev.detail);
  lignes.push('');
  lignes.push('Confiance : ' + ev.confiance);
  if (ev.source) lignes.push('Source : ' + ev.source);
  lignes.push('Détecté par le Brief matinal le ' +
              Utilities.formatDate(new Date(), FUSEAU, 'dd/MM/yyyy'));
  return lignes.join('\n');
}


// ─── Accès aux ressources ────────────────────────────────────────────

function getOuCreerCalendrier_() {
  const existants = CalendarApp.getCalendarsByName(NOM_CALENDRIER);
  if (existants.length) return existants[0];

  const cal = CalendarApp.createCalendar(NOM_CALENDRIER, {
    summary: 'Échéances détectées automatiquement dans les newsletters',
    color: CalendarApp.Color.ORANGE
  });
  Logger.log('Calendrier « ' + NOM_CALENDRIER + ' » créé.');
  return cal;
}


function feuilleEvenements_() {
  const id = PropertiesService.getScriptProperties().getProperty('ID_FEUILLE_INDEX');
  if (!id) throw new Error('Feuille index introuvable — lance briefMatinal une fois d\'abord.');

  const ss = SpreadsheetApp.openById(id);
  let f = ss.getSheetByName('Evenements');
  if (!f) {
    f = ss.insertSheet('Evenements');
    f.appendRow(['Clé', 'Date', 'Intitulé', 'Confiance', 'Source', 'ID event', 'Créé le']);
  }
  return f;
}


function chargerCles_(feuille) {
  const cles = {};
  const n = feuille.getLastRow();
  if (n < 2) return cles;
  feuille.getRange(2, 1, n - 1, 1).getValues().forEach(function (l) {
    if (l[0]) cles[String(l[0])] = true;
  });
  return cles;
}


// ─── Simulation ──────────────────────────────────────────────────────

/**
 * Lit la dernière archive JSON du Drive et affiche ce que le script
 * CRÉERAIT, sans rien créer. À lancer plusieurs jours de suite avant
 * de passer en mode réel.
 */
function simulerEvenements() {
  const dossier = getOuCreerDossier_(DOSSIER_ARCHIVES);
  const fichiers = dossier.getFiles();

  let recent = null, dateRecente = '';
  while (fichiers.hasNext()) {
    const f = fichiers.next();
    if (f.getName() > dateRecente) {
      dateRecente = f.getName();
      recent = f;
    }
  }

  if (!recent) {
    Logger.log('Aucune archive trouvée.');
    return;
  }

  Logger.log('Archive lue : ' + recent.getName());
  const enveloppe = JSON.parse(recent.getBlob().getDataAsString());
  synchroniserEvenements(enveloppe.donnees, { simulation: true });
}


/**
 * Supprime tous les événements créés par le script et vide l'historique.
 * Utile si les premiers essais ont produit n'importe quoi.
 */
function purgerCalendrier() {
  const feuille = feuilleEvenements_();
  const n = feuille.getLastRow();
  if (n < 2) { Logger.log('Rien à purger.'); return; }

  const cal = getOuCreerCalendrier_();
  const ids = feuille.getRange(2, 6, n - 1, 1).getValues();
  let supprimes = 0;

  ids.forEach(function (l) {
    if (!l[0]) return;
    try {
      cal.getEventById(String(l[0])).deleteEvent();
      supprimes++;
    } catch (e) { /* déjà supprimé à la main */ }
  });

  feuille.deleteRows(2, n - 1);
  Logger.log(supprimes + ' événement(s) supprimé(s), historique vidé.');
}