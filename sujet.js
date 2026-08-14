/**
 * SUIVI DE SUJETS — Brief matinal
 * -------------------------------
 * Rattache chaque information du jour à un sujet suivi dans le temps.
 * Tourne APRÈS analyserDate, dans le même déclencheur (~8h30).
 * Coût : 1 appel Gemini par jour.
 *
 * Dépend de : FUSEAU, DOSSIER_ARCHIVES, getOuCreerDossier_ (archivage.gs),
 *             appelGemini (Code.gs), ouvrirIndex_ (analyse.gs).
 */

const MODELE_SUJETS   = 'gemini-3.6-flash';
const JOURS_DORMANT   = 14;   // ouvert  → dormant
const JOURS_CLOS      = 45;   // dormant → clos
const IMPORTANCE_MINI = 3;    // on ne suit pas le bruit de fond


// ─── Point d'entrée ──────────────────────────────────────────────────

function suiviQuotidien() {
  suivreSujets(Utilities.formatDate(new Date(), FUSEAU, 'yyyy-MM-dd'));
}


/**
 * Rattache les informations d'une date aux sujets suivis.
 * Idempotent : si la date a déjà des mentions, on ne fait rien.
 * @param {string} date - format AAAA-MM-JJ
 */
function suivreSujets(date) {
  try {
    const fSujets   = feuilleSujets_();
    const fMentions = feuilleMentions_();
    if (!fSujets || !fMentions) {
      Logger.log('Sujets : classeur index introuvable (ID_FEUILLE_INDEX).');
      return;
    }

    if (dateDejaTraitee_(fMentions, date)) {
      Logger.log('Sujets : ' + date + ' déjà traitée — ignorée.');
      return;
    }

    // 1. Les informations du jour
    const points = pointsDuJour_(date);
    if (!points.length) {
      Logger.log('Sujets : aucune information exploitable pour ' + date);
      return;
    }

    // 2. Vieillissement des statuts avant de choisir les candidats
    majStatuts_(fSujets, date);

    // 3. Les sujets encore vivants
    const sujets  = chargerSujets_(fSujets);
    const vivants = sujets.filter(function (s) { return s.statut !== 'clos'; });

    // 4. L'appel Gemini
    const rattachements = rattacherPoints_(points, vivants);
    if (!rattachements.length) {
      Logger.log('Sujets : aucun rattachement rendu — rien écrit.');
      return;
    }

    // 5. Écriture
    ecrireRattachements_(fSujets, fMentions, date, points, sujets, rattachements);

  } catch (e) {
    Logger.log('ERREUR suivi sujets ' + date + ' : ' + e);
  }
}


// ─── Lecture de l'archive ────────────────────────────────────────────

function pointsDuJour_(date) {
  const dossier = getOuCreerDossier_(DOSSIER_ARCHIVES);
  const it = dossier.getFilesByName(date + '.json');
  if (!it.hasNext()) return [];

  let env;
  try {
    env = JSON.parse(it.next().getBlob().getDataAsString());
  } catch (e) {
    Logger.log('Sujets : archive illisible — ' + e);
    return [];
  }

  const out = [];
  ((env.donnees && env.donnees.themes) || []).forEach(function (t) {
    (t.points || []).forEach(function (p) {
      const imp = p.importance || 1;
      if (imp < IMPORTANCE_MINI) return;
      out.push({
        titre:     p.titre || '',
        detail:    p.detail || '',
        categorie: t.categorie || 'Non classé',
        importance: imp,
        entites:   p.entites || []
      });
    });
  });
  return out;
}


// ─── L'appel Gemini ──────────────────────────────────────────────────

function rattacherPoints_(points, vivants) {
  const SCHEMA = {
    type: 'OBJECT',
    properties: {
      rattachements: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            point:    { type: 'INTEGER' },
            sujet_id: { type: 'STRING' },
            libelle:  { type: 'STRING' }
          },
          required: ['point', 'sujet_id', 'libelle']
        }
      }
    },
    required: ['rattachements']
  };

  const listePoints = points.map(function (p, i) {
    return '[' + i + '] (' + p.categorie + ') ' + p.titre + ' — ' + p.detail;
  }).join('\n');

  const listeSujets = vivants.length
    ? vivants.map(function (s) {
        return s.id + ' | ' + s.libelle + ' (dernière mention : ' + s.derniere + ')';
      }).join('\n')
    : '(aucun sujet suivi pour l\'instant)';

  const brut = appelGemini(
    'Tu tiens le fil des sujets d\'une veille quotidienne, en français.\n\n' +
    'SUJETS DÉJÀ SUIVIS :\n' + listeSujets + '\n\n' +
    'INFORMATIONS DU JOUR :\n' + listePoints + '\n\n' +
    'Pour CHAQUE information, dis à quel sujet elle appartient.\n\n' +
    'sujet_id : l\'identifiant d\'un sujet existant ci-dessus (ex. S003) si ' +
    'l\'information est un nouvel épisode de cette même histoire. Sinon, ' +
    'écris exactement NOUVEAU.\n' +
    'libelle : si sujet_id vaut NOUVEAU, propose un libellé court (3 à 6 mots) ' +
    'qui nommera ce sujet durablement. Si tu rattaches à un sujet existant, ' +
    'recopie son libellé à l\'identique.\n' +
    'point : le numéro entre crochets.\n\n' +
    'RÈGLES :\n' +
    '- Un sujet est une histoire qui dure, pas une catégorie. ' +
    '"Procès antitrust de Google" est un sujet ; "Politique & régulation" ' +
    'n\'en est pas un.\n' +
    '- Le libellé doit rester valable dans six mois. Évite "hier", ' +
    '"cette semaine", "nouveau".\n' +
    '- Rattache dès que c\'est la suite de la même affaire, même si l\'angle ' +
    'diffère. Deux informations sur le même acteur mais sur des affaires ' +
    'sans rapport sont DEUX sujets distincts.\n' +
    '- Si deux informations du jour inaugurent le même sujet nouveau, ' +
    'donne-leur le MÊME libellé.\n' +
    '- Traite les ' + points.length + ' informations, sans en oublier.',
    MODELE_SUJETS,
    SCHEMA
  );

  if (!brut || !brut.trim()) {
    Logger.log('Sujets : réponse vide.');
    return [];
  }

  try {
    const d = JSON.parse(brut.replace(/```json/gi, '').replace(/```/g, '').trim());
    return (d.rattachements || []).filter(function (r) {
      return points[r.point] !== undefined;
    });
  } catch (e) {
    Logger.log('Sujets : JSON illisible — ' + e);
    return [];
  }
}


// ─── Écriture ────────────────────────────────────────────────────────

function ecrireRattachements_(fSujets, fMentions, date, points, sujets, rattachements) {
  // Index des sujets connus, par id
  const parId = {};
  sujets.forEach(function (s) { parId[s.id] = s; });

  // Index des libellés créés pendant CETTE exécution, pour ne pas
  // fabriquer deux sujets quand deux infos inaugurent la même histoire.
  const nouveauxParLibelle = {};

  let compteur = sujets.reduce(function (max, s) {
    const n = parseInt(String(s.id).replace(/\D/g, ''), 10);
    return isNaN(n) ? max : Math.max(max, n);
  }, 0);

  const lignesSujets   = [];   // à ajouter dans Sujets
  const lignesMentions = [];   // à ajouter dans Mentions
  const touches        = {};   // id → nb de mentions du jour

  rattachements.forEach(function (r) {
    const p = points[r.point];
    const libelle = (r.libelle || '').trim() || p.titre;
    let id = String(r.sujet_id || '').trim();

    if (id === 'NOUVEAU' || !parId[id]) {
      // Sujet nouveau — sauf s'il vient d'être créé dans cette exécution
      const cle = libelle.toLowerCase();
      if (nouveauxParLibelle[cle]) {
        id = nouveauxParLibelle[cle];
      } else {
        compteur += 1;
        id = 'S' + ('000' + compteur).slice(-3);
        nouveauxParLibelle[cle] = id;
        lignesSujets.push([id, libelle, p.categorie, date, date, 0, 'ouvert']);
        parId[id] = { id: id, libelle: libelle, ligne: null };
      }
    }

    touches[id] = (touches[id] || 0) + 1;
    lignesMentions.push([date, id, p.titre, p.categorie, p.importance]);
  });

  if (lignesSujets.length) {
    fSujets.getRange(fSujets.getLastRow() + 1, 1,
                     lignesSujets.length, 7).setValues(lignesSujets);
  }
  if (lignesMentions.length) {
    fMentions.getRange(fMentions.getLastRow() + 1, 1,
                       lignesMentions.length, 5).setValues(lignesMentions);
  }

  // Mise à jour des compteurs et des dates sur toutes les fiches touchées
  const toutes = chargerSujets_(fSujets);
  toutes.forEach(function (s) {
    if (!touches[s.id]) return;
    fSujets.getRange(s.ligne, 5).setValue(date);
    fSujets.getRange(s.ligne, 6).setValue((s.nb || 0) + touches[s.id]);
    fSujets.getRange(s.ligne, 7).setValue('ouvert');
  });

  Logger.log('Sujets ' + date + ' : ' + lignesMentions.length + ' mention(s), ' +
             lignesSujets.length + ' sujet(s) créé(s), ' +
             Object.keys(touches).length + ' sujet(s) touché(s).');
}


// ─── Vieillissement des statuts ──────────────────────────────────────

function majStatuts_(fSujets, date) {
  const sujets = chargerSujets_(fSujets);
  if (!sujets.length) return;

  const auJour = new Date(date + 'T12:00:00');
  let changes = 0;

  sujets.forEach(function (s) {
    if (s.statut === 'clos' || !s.derniere) return;
    const jours = Math.floor(
      (auJour - new Date(String(s.derniere) + 'T12:00:00')) / 86400000);
    let nouveau = s.statut;
    if (jours >= JOURS_CLOS)         nouveau = 'clos';
    else if (jours >= JOURS_DORMANT) nouveau = 'dormant';
    else                             nouveau = 'ouvert';
    if (nouveau !== s.statut) {
      fSujets.getRange(s.ligne, 7).setValue(nouveau);
      changes += 1;
    }
  });

  if (changes) Logger.log('Sujets : ' + changes + ' statut(s) mis à jour.');
}


// ─── Feuilles et lecture ─────────────────────────────────────────────

function feuilleSujets_() {
  const ss = ouvrirIndex_();
  if (!ss) return null;
  let f = ss.getSheetByName('Sujets');
  if (!f) {
    f = ss.insertSheet('Sujets');
    f.appendRow(['id', 'libelle', 'categorie', 'cree_le',
                 'derniere_mention', 'nb_mentions', 'statut']);
    f.setFrozenRows(1);
  }
  return f;
}

function feuilleMentions_() {
  const ss = ouvrirIndex_();
  if (!ss) return null;
  let f = ss.getSheetByName('Mentions');
  if (!f) {
    f = ss.insertSheet('Mentions');
    f.appendRow(['date', 'id_sujet', 'titre', 'categorie', 'importance']);
    f.setFrozenRows(1);
  }
  return f;
}

function chargerSujets_(f) {
  if (f.getLastRow() < 2) return [];
  return f.getRange(2, 1, f.getLastRow() - 1, 7).getValues()
    .map(function (l, i) {
      return {
        id: String(l[0]).trim(),
        libelle: String(l[1]),
        categorie: String(l[2]),
        derniere: l[4] instanceof Date
          ? Utilities.formatDate(l[4], FUSEAU, 'yyyy-MM-dd')
          : String(l[4]).trim(),
        nb: Number(l[5]) || 0,
        statut: String(l[6]).trim() || 'ouvert',
        ligne: i + 2
      };
    })
    .filter(function (s) { return s.id; });
}

function dateDejaTraitee_(fMentions, date) {
  if (fMentions.getLastRow() < 2) return false;
  const col = fMentions.getRange(2, 1, fMentions.getLastRow() - 1, 1).getValues();
  return col.some(function (l) {
    const v = l[0] instanceof Date
      ? Utilities.formatDate(l[0], FUSEAU, 'yyyy-MM-dd')
      : String(l[0]).trim();
    return v === date;
  });
}


// ─── Rejeu sur l'historique ──────────────────────────────────────────

/**
 * Rattache les archives passées, de la plus ancienne à la plus récente.
 * L'ordre chronologique est impératif : les sujets doivent naître avant
 * qu'on puisse y rattacher la suite.
 * Coût : 1 appel Gemini par date non encore traitée.
 */
function rejouerSujets() {
  const dossier = getOuCreerDossier_(DOSSIER_ARCHIVES);
  const fichiers = dossier.getFiles();
  const dates = [];

  while (fichiers.hasNext()) {
    const nom = fichiers.next().getName();
    if (/^\d{4}-\d{2}-\d{2}\.json$/.test(nom)) dates.push(nom.replace('.json', ''));
  }

  dates.sort();
  Logger.log(dates.length + ' archive(s) candidate(s).');
  dates.forEach(function (d, i) {
    suivreSujets(d);
    if (i < dates.length - 1) Utilities.sleep(6000);
  });
  Logger.log('Rejeu sujets terminé.');
}

function rattraperSujets13() {
  suivreSujets('2026-08-13');
}