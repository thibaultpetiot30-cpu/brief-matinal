/**
 * MODULE D'ANALYSE — Brief matinal
 * ---------------------------------
 * Tourne APRÈS l'envoi du mail (déclencheur séparé, ~8h30).
 * Ne réécrit que l'archive du jour : le mail n'est jamais impacté.
 * Réutilise FUSEAU, DOSSIER_ARCHIVES et getOuCreerDossier_ (archivage.gs)
 * ainsi que appelGemini (Code.gs).
 */

const MODELE_ANALYSE = 'gemini-3.6-flash';

// ─── Point d'entrée du déclencheur ───────────────────────────────────
function analyseQuotidienne() {
  const date = Utilities.formatDate(new Date(), FUSEAU, 'yyyy-MM-dd');
  analyserDate(date);

  // Le suivi de sujets ne doit jamais emporter l'analyse.
  try {
    suivreSujets(date);
  } catch (e) {
    Logger.log('Suivi de sujets en échec (ignoré) : ' + e);
  }
}
/**
 * Analyse l'archive d'une date donnée. Rejouable autant de fois qu'on veut.
 * @param {string} date - format AAAA-MM-JJ
 */
function analyserDate(date) {
  try {
    const dossier = getOuCreerDossier_(DOSSIER_ARCHIVES);
    const it = dossier.getFilesByName(date + '.json');
    if (!it.hasNext()) { Logger.log('Aucune archive pour ' + date); return; }
    const fichier = it.next();

    let env;
    try {
      env = JSON.parse(fichier.getBlob().getDataAsString());
    } catch (e) {
      Logger.log('Archive illisible : ' + e);
      return;
    }

    const points = aplatirPoints_(env);
    if (points.length < 3) {
      Logger.log('Seulement ' + points.length + ' point(s) — analyse ignorée.');
      return;
    }

    const liste = points.map(function (p, i) {
      return '[' + i + '] (' + p.categorie + ') ' + p.titre + ' — ' + p.detail;
    }).join('\n');

    // Les deux analyses de fond, d'abord. Elles priment sur tout le reste.
    const convergences = chercherConvergences_(liste, points);
    const contreBrief  = ecrireContreBrief_(liste);

    if (!convergences.length && !contreBrief.length) {
      Logger.log('Analyse vide (quota ou panne) — archive laissée intacte.');
      return;
    }

    // Les images sont un bonus : leur panne ne doit rien emporter.
    let images = [];
    try {
      images = chercherImages_(env) || [];
    } catch (e) {
      Logger.log('Images en échec (ignoré) : ' + e);
    }

    env.analyse = {
      genere_le: new Date().toISOString(),
      nb_points: points.length,
      convergences: convergences,
      contre_brief: contreBrief,
      images: images
    };

    fichier.setContent(JSON.stringify(env, null, 2));
    Logger.log('Analyse écrite pour ' + date + ' : ' +
               convergences.length + ' convergence(s), ' +
               contreBrief.length + ' angle(s), ' +
               images.length + ' image(s).');
  } catch (e) {
    Logger.log('ERREUR analyse ' + date + ' : ' + e);
  }
}


// ─── Convergences ────────────────────────────────────────────────────

function chercherConvergences_(liste, points) {
  const SCHEMA = {
    type: 'OBJECT',
    properties: {
      liens: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            points:      { type: 'ARRAY', items: { type: 'INTEGER' } },
            nature:      { type: 'STRING',
                           enum: ['cause', 'renforce', 'tension', 'meme_acteur'] },
            explication: { type: 'STRING' },
            force:       { type: 'INTEGER' }
          },
          required: ['points', 'nature', 'explication', 'force']
        }
      }
    },
    required: ['liens']
  };

  const brut = appelGemini(
    'Voici les informations d\'une veille du jour, numérotées.\n\n' + liste +
    '\n\nCherche les LIENS NON ÉVIDENTS entre ces informations, en français.\n\n' +
    'Un lien intéressant relie des informations qui appartiennent à des sujets ' +
    'différents. Deux informations sur le même sujet ne forment PAS un lien : ' +
    'c\'est du regroupement thématique banal, déjà fait ailleurs.\n\n' +
    'nature :\n' +
    '- "cause" : une information explique ou provoque l\'autre\n' +
    '- "renforce" : deux signaux indépendants qui vont dans le même sens\n' +
    '- "tension" : deux informations qui vont dans des sens opposés, ou dont ' +
    'les implications se contredisent\n' +
    '- "meme_acteur" : un même acteur apparaît dans deux contextes distincts, ' +
    'et le rapprochement éclaire sa stratégie\n\n' +
    'force : 1 (rapprochement plausible) à 5 (lien fort et éclairant).\n' +
    'explication : UNE phrase, concrète, qui dit ce que le rapprochement ' +
    'apprend. Pas de généralité du type "ces sujets sont liés au numérique".\n' +
    'points : les numéros entre crochets, 2 ou 3 par lien.\n\n' +
    'RÈGLE ESSENTIELLE : tu as le droit de ne rien trouver. Si aucun lien ' +
    'solide n\'existe, renvoie une liste vide. Ne complète jamais pour ' +
    'atteindre un quota. Maximum 5 liens, et uniquement ceux de force >= 3.',
    MODELE_ANALYSE,
    SCHEMA
  );

  if (!brut || !brut.trim()) { Logger.log('Convergences : réponse vide.'); return []; }

  let d;
  try {
    d = JSON.parse(brut.replace(/```json/gi, '').replace(/```/g, '').trim());
  } catch (e) {
    Logger.log('Convergences : JSON illisible — ' + e);
    return [];
  }

  return (d.liens || [])
    .filter(function (l) {
      // On écarte les liens dont les numéros ne correspondent à rien.
      return Array.isArray(l.points) && l.points.length >= 2 &&
             l.points.every(function (i) { return points[i] !== undefined; });
    })
    .map(function (l) {
      return {
        nature: l.nature,
        force: l.force || 3,
        explication: l.explication,
        // On fige les titres : le site n'a pas à retrouver les numéros.
        titres: l.points.map(function (i) {
          return { titre: points[i].titre, categorie: points[i].categorie };
        })
      };
    })
    .sort(function (a, b) { return b.force - a.force; });
}


// ─── Contre-brief ────────────────────────────────────────────────────

function ecrireContreBrief_(liste) {
  const SCHEMA = {
    type: 'OBJECT',
    properties: {
      angles: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            cible:    { type: 'STRING' },
            argument: { type: 'STRING' }
          },
          required: ['cible', 'argument']
        }
      }
    },
    required: ['angles']
  };

  const brut = appelGemini(
    'Voici les informations d\'une veille du jour.\n\n' + liste +
    '\n\nJoue le rôle du sceptique de service, en français.\n\n' +
    'Identifie 2 à 4 informations qui méritent d\'être nuancées, et pour ' +
    'chacune écris l\'objection la plus solide.\n\n' +
    'cible : le titre exact de l\'information visée.\n' +
    'argument : 2 à 3 phrases.\n\n' +
    'Vise en priorité : les annonces sans preuve vérifiable, les chiffres ' +
    'communiqués par la partie intéressée, les effets présentés comme ' +
    'acquis alors qu\'ils sont attendus, les promesses déjà faites par le ' +
    'passé sans suite, les échantillons trop petits.\n\n' +
    'DEUX INTERDITS :\n' +
    '1. N\'invente aucun fait extérieur. Argumente uniquement à partir de ce ' +
    'qui est écrit ci-dessus, ou de ce qui manque visiblement.\n' +
    '2. Pas de prudence générique. "Il faudra rester vigilant" ou "l\'avenir ' +
    'dira" ne valent rien. Chaque argument doit désigner précisément ce qui ' +
    'cloche.\n\n' +
    'Si une information est solide, ne la cible pas. Mieux vaut 2 objections ' +
    'nettes que 4 tièdes.',
    MODELE_ANALYSE,
    SCHEMA
  );

  if (!brut || !brut.trim()) { Logger.log('Contre-brief : réponse vide.'); return []; }

  try {
    const d = JSON.parse(brut.replace(/```json/gi, '').replace(/```/g, '').trim());
    return d.angles || [];
  } catch (e) {
    Logger.log('Contre-brief : JSON illisible — ' + e);
    return [];
  }
}


// ─── Outils ──────────────────────────────────────────────────────────

function aplatirPoints_(env) {
  const out = [];
  const themes = (env.donnees && env.donnees.themes) || [];
  themes.forEach(function (t) {
    (t.points || []).forEach(function (p) {
      out.push({
        titre: p.titre || '',
        detail: p.detail || '',
        categorie: t.categorie || 'Non classé'
      });
    });
  });
  return out;
}


// ─── Rejeu sur l'historique ──────────────────────────────────────────

/**
 * Analyse toutes les archives qui n'ont pas encore de bloc "analyse".
 * À lancer une fois pour rattraper l'historique existant.
 * Prudence : consomme du quota Gemini (2 appels par jour d'archive).
 */
function rejouerAnalyses() {
  const dossier = getOuCreerDossier_(DOSSIER_ARCHIVES);
  const fichiers = dossier.getFiles();
  const dates = [];

  while (fichiers.hasNext()) {
    const f = fichiers.next();
    const nom = f.getName();
    if (!/^\d{4}-\d{2}-\d{2}\.json$/.test(nom)) continue;
    try {
      if (JSON.parse(f.getBlob().getDataAsString()).analyse) continue;
    } catch (e) { continue; }
    dates.push(nom.replace('.json', ''));
  }

  dates.sort();
  Logger.log(dates.length + ' archive(s) à analyser.');
  dates.forEach(function (d, i) {
    analyserDate(d);
    if (i < dates.length - 1) Utilities.sleep(6000);
  });
  Logger.log('Rejeu terminé.');
}

// ═══════════════════════════════════════════════════════════════
//  IMAGES — Wikimedia Commons (libre de droits, avec crédit)
// ═══════════════════════════════════════════════════════════════

// Une image de tête, puis une vignette par thème. Le nombre de thèmes
// varie de 4 à 7 : on demande large, les échecs se filtrent d'eux-mêmes.
const NB_IMAGES = 8;

/**
 * Choisit les thèmes les plus lourds, demande à Gemini le sujet
 * Wikipédia le plus illustratif, puis récupère l'image principale.
 * Rend un tableau vide plutôt qu'une image approximative.
 */
function chercherImages_(env) {
  const themes = (env.donnees && env.donnees.themes) || [];
  if (!themes.length) return [];

  // Les thèmes qui pèsent le plus : somme des importances.
  const classes = themes.map(function (t) {
    const poids = (t.points || []).reduce(function (s, p) {
      return s + (p.importance || 1);
    }, 0);
    const ent = [];
    (t.points || []).forEach(function (p) {
      (p.entites || []).forEach(function (e) { if (ent.indexOf(e) === -1) ent.push(e); });
    });
    return { nom: t.nom, poids: poids, entites: ent.slice(0, 6) };
  }).sort(function (a, b) { return b.poids - a.poids; });

  const SCHEMA = {
    type: 'OBJECT',
    properties: {
      sujets: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            theme: { type: 'STRING' },
            titre_wikipedia: { type: 'STRING' }
          },
          required: ['theme', 'titre_wikipedia']
        }
      }
    },
    required: ['sujets']
  };

  const liste = classes.map(function (t) {
    return '- Thème : ' + t.nom + '\n  Entités : ' + (t.entites.join(', ') || '—');
  }).join('\n');

  const brut = appelGemini(
    'Voici des thèmes d\'une veille quotidienne.\n\n' + liste +
    '\n\nPour chaque thème, donne le titre EXACT d\'un article Wikipédia ' +
    'francophone dont l\'image principale illustrerait bien le sujet.\n\n' +
    'Privilégie dans cet ordre : l\'entreprise ou l\'institution centrale, ' +
    'la personne centrale, le produit, à défaut le concept technique.\n' +
    'Exemples de bons titres : "OpenAI", "Nvidia", "Banque centrale européenne", ' +
    '"Centre de données".\n\n' +
    'Le titre doit correspondre à un article qui existe réellement sur ' +
    'fr.wikipedia.org. N\'invente jamais un titre plausible. ' +
    'Si tu n\'es pas certain qu\'un article existe, réponds exactement ' +
    'AUCUN dans titre_wikipedia.\n' +
    'Recopie le champ "theme" à l\'identique.',
    MODELE_ANALYSE,
    SCHEMA
  );

  if (!brut || !brut.trim()) return [];

  let d;
  try {
    d = JSON.parse(brut.replace(/```json/gi, '').replace(/```/g, '').trim());
  } catch (e) {
    Logger.log('Images : JSON illisible — ' + e);
    return [];
  }

Logger.log('Sujets proposés : ' + JSON.stringify(d.sujets));

  const cache = chargerCacheImages_();
  const out = [];

  (d.sujets || []).forEach(function (s) {
    const titre = (s.titre_wikipedia || '').trim();
    if (!titre || titre === 'AUCUN') return;

    let img = cache[titre];
    if (img === undefined) {
      img = imageWikipedia_(titre);
      enregistrerCacheImage_(titre, img);
      Utilities.sleep(400);
    }
    Logger.log('  ' + titre + ' → ' + (img && img.url ? 'OK' : 'rien'));
    if (img && img.url) {
      out.push({
        theme: s.theme,
        titre_wiki: titre,
        url: img.url,
        credit: img.credit,
        licence: img.licence
      });
    }
  });

  return out;
}


/**
 * Interroge Wikipédia (fr, repli en) : image principale + crédit.
 * Rend null si l'article ou l'image n'existe pas.
 */
function imageWikipedia_(titre) {
  const langues = ['fr', 'en'];

  for (let i = 0; i < langues.length; i++) {
    try {
      const url = 'https://' + langues[i] + '.wikipedia.org/w/api.php' +
        '?action=query&format=json&redirects=1&prop=pageimages' +
        '&piprop=thumbnail%7Cname&pithumbsize=900' +
        '&titles=' + encodeURIComponent(titre);

      const rep = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
      if (rep.getResponseCode() !== 200) continue;

      const pages = JSON.parse(rep.getContentText()).query.pages;
      const cle = Object.keys(pages)[0];
      if (cle === '-1') continue;

      const page = pages[cle];
      if (!page.thumbnail || !page.thumbnail.source) continue;

      return {
        url: page.thumbnail.source,
        credit: creditCommons_(page.pageimage),
        licence: ''
      };
    } catch (e) {
      Logger.log('Wikipédia (' + langues[i] + ') ' + titre + ' : ' + e);
    }
  }
  return null;
}


/** Récupère auteur et licence du fichier sur Commons. */
function creditCommons_(nomFichier) {
  if (!nomFichier) return '';
  try {
    const url = 'https://commons.wikimedia.org/w/api.php' +
      '?action=query&format=json&prop=imageinfo&iiprop=extmetadata' +
      '&titles=' + encodeURIComponent('File:' + nomFichier);

    const rep = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    if (rep.getResponseCode() !== 200) return '';

    const pages = JSON.parse(rep.getContentText()).query.pages;
    const cle = Object.keys(pages)[0];
    const meta = pages[cle].imageinfo[0].extmetadata;

    const auteur = meta.Artist ? String(meta.Artist.value)
      .replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().substring(0, 70) : '';
    const lic = meta.LicenseShortName ? meta.LicenseShortName.value : '';

    return [auteur, lic].filter(String).join(' · ') || 'Wikimedia Commons';
  } catch (e) {
    return 'Wikimedia Commons';
  }
}


// ─── Cache dans le classeur index ────────────────────────────────────

function ouvrirIndex_() {
  const id = PropertiesService.getScriptProperties().getProperty('ID_FEUILLE_INDEX');
  if (!id) return null;
  try { return SpreadsheetApp.openById(id); } catch (e) { return null; }
}

function feuilleImages_() {
  const ss = ouvrirIndex_();
  if (!ss) return null;
  let f = ss.getSheetByName('Images');
  if (!f) {
    f = ss.insertSheet('Images');
    f.appendRow(['Titre Wikipédia', 'URL image', 'Crédit', 'Résolu le']);
  }
  return f;
}

function chargerCacheImages_() {
  const f = feuilleImages_();
  const cache = {};
  if (!f || f.getLastRow() < 2) return cache;

  f.getRange(2, 1, f.getLastRow() - 1, 3).getValues().forEach(function (l) {
    const titre = String(l[0]).trim();
    // Seuls les succès sont mis en cache : un échec doit pouvoir être retenté.
    if (titre && l[1]) {
      cache[titre] = { url: String(l[1]), credit: String(l[2]), licence: '' };
    }
  });
  return cache;
}

function enregistrerCacheImage_(titre, img) {
  const f = feuilleImages_();
  // On n'écrit que les succès : un échec sera retenté un autre jour.
  if (!f || !img || !img.url) return;
  f.appendRow([
    titre, img.url, img.credit,
    Utilities.formatDate(new Date(), FUSEAU, 'yyyy-MM-dd HH:mm')
  ]);
}