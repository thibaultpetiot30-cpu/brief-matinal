/**
 * SITE DE CONSULTATION — Brief matinal
 * ------------------------------------
 * Nécessite archivage.gs (getOuCreerDossier_, DOSSIER_ARCHIVES, FUSEAU)
 * et analyse.gs (ouvrirIndex_).
 * Le fichier HTML associé doit s'appeler exactement "page".
 */

function doGet() {
  return HtmlService.createHtmlOutputFromFile('page')
    .setTitle('Brief matinal')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}


/**
 * Renvoie toutes les archives au client, sous forme de chaîne JSON.
 * @param {string} code - code d'accès
 * @param {string} lang - 'en' pour la version anglaise, sinon le français
 *
 * Une journée sans bloc anglais est servie en français : mieux vaut du
 * français lisible qu'une journée vide en attendant le rattrapage.
 */
function apiCharger(code, lang) {
  if (!codeOk_(code)) return JSON.stringify({ erreur: 'code' });

  const en = (lang === 'en');
  const dossier = getOuCreerDossier_(DOSSIER_ARCHIVES);
  const fichiers = dossier.getFiles();
  const jours = [];

  while (fichiers.hasNext()) {
    const f = fichiers.next();
    if (!/^\d{4}-\d{2}-\d{2}\.json$/.test(f.getName())) continue;

    try {
      const e = JSON.parse(f.getBlob().getDataAsString());

      // Le bloc anglais range analyse et verdicts en son sein ;
      // l'enveloppe française les porte à sa racine.
      const trad = en && e.donnees_en && (e.donnees_en.themes || []).length
        ? e.donnees_en : null;

      const d = trad || e.donnees || {};

      jours.push({
        date: e.date || f.getName().replace('.json', ''),
        newsletters: e.newsletters || [],
        accroche: d.accroche || '',
        themes: d.themes || [],
        evenements: d.evenements || [],
        surveiller: (e.donnees && e.donnees.surveiller) || [],
        analyse: trad ? (trad.analyse || null) : (e.analyse || null),
        verdicts: trad ? (trad.verdicts || e.verdicts || null) : (e.verdicts || null),
        traduit: !!trad
      });
    } catch (err) {
      Logger.log('Archive illisible ignorée : ' + f.getName() + ' — ' + err);
    }
  }

  jours.sort(function (a, b) { return a.date < b.date ? 1 : -1; });
  return JSON.stringify(jours);
}


/**
 * Sujets actifs sur une période, avec leur chronologie.
 * @param {number} jours - profondeur en jours (0 = tout l'historique)
 */
function chargerSujets(jours, code) {
  if (!codeOk_(code)) return '[]';

  try {
    const ss = ouvrirIndex_();
    if (!ss) return '[]';
    const fS = ss.getSheetByName('Sujets');
    const fM = ss.getSheetByName('Mentions');
    if (!fS || !fM || fS.getLastRow() < 2 || fM.getLastRow() < 2) return '[]';

    // Borne de période
    let borne = '';
    if (jours && jours > 0) {
      const d = new Date();
      d.setDate(d.getDate() - jours);
      borne = Utilities.formatDate(d, FUSEAU, 'yyyy-MM-dd');
    }

    // Mentions groupées par sujet
    const parSujet = {};
    fM.getRange(2, 1, fM.getLastRow() - 1, 5).getValues().forEach(function (l) {
      const date = l[0] instanceof Date
        ? Utilities.formatDate(l[0], FUSEAU, 'yyyy-MM-dd') : String(l[0]).trim();
      if (!date || (borne && date < borne)) return;
      const id = String(l[1]).trim();
      if (!id) return;
      if (!parSujet[id]) parSujet[id] = [];
      parSujet[id].push({
        date: date,
        titre: String(l[2]),
        categorie: String(l[3]),
        importance: Number(l[4]) || 1
      });
    });

    // Fiches, enrichies de leur chronologie
    const out = [];
    fS.getRange(2, 1, fS.getLastRow() - 1, 7).getValues().forEach(function (l) {
      const id = String(l[0]).trim();
      const mentions = parSujet[id];
      if (!id || !mentions || mentions.length < 2) return;  // 1 mention = pas un fil

      mentions.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
      out.push({
        id: id,
        libelle: String(l[1]),
        categorie: String(l[2]),
        statut: String(l[6]).trim() || 'ouvert',
        nb: mentions.length,
        debut: mentions[0].date,
        derniere: mentions[mentions.length - 1].date,
        mentions: mentions
      });
    });

    out.sort(function (a, b) {
      if (b.nb !== a.nb) return b.nb - a.nb;
      return a.derniere < b.derniere ? 1 : -1;
    });

    return JSON.stringify(out.slice(0, 8));

  } catch (e) {
    Logger.log('chargerSujets : ' + e);
    return '[]';
  }
}

/** Vérifie le code d'accès. Sans propriété définie, le site reste ouvert. */
function codeOk_(code) {
  const attendu = PropertiesService.getScriptProperties().getProperty('CODE_ACCES');
  if (!attendu) return true;
  return String(code || '').trim() === String(attendu).trim();
}

/**
 * Adresse publique du site (URL /exec du déploiement). Le logo du site
 * s'en sert pour recharger la page entière : la page vit dans un cadre
 * servi par Google, un simple location.reload() ne rechargerait que lui.
 * Rien de confidentiel : c'est l'adresse que le visiteur a déjà ouverte.
 */
function urlSite() {
  try {
    return ScriptApp.getService().getUrl() || '';
  } catch (e) {
    return '';
  }
}