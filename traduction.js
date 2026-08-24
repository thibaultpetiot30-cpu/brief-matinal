/**
 * traduction.gs — version anglaise du brief.
 *
 * Un appel Gemini par jour, sur l'archive déjà écrite. Le résultat est
 * rangé sous env.donnees_en, à côté de env.donnees, qui n'est jamais touché.
 *
 * Les catégories et les noms de thèmes restent en français : ils servent de
 * clés aux séries temporelles et au suivi de sujets. Le site les traduit
 * à l'affichage, via son dictionnaire.
 *
 * Déclencheur dédié, 11h-12h : après lectureDuJour (9h-10h) et
 * verdictsHebdo (lundi 10h-11h), et loin du quota du matin.
 */

var TRAD_MODELE = 'gemini-3.6-flash';

/** Point d'entrée du déclencheur. */
function traduireDuJour(arg) {
  // Un déclencheur horaire passe un objet événement en premier argument.
  var date = (typeof arg === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(arg))
    ? arg
    : Utilities.formatDate(new Date(), 'Europe/Paris', 'yyyy-MM-dd');

  try {
    var r = traduireDate(date);
    Logger.log('Traduction ' + date + ' : ' + r);
  } catch (e) {
    Logger.log('Traduction ' + date + ' — échec : ' + e);
  }
}

/**
 * Traduit une journée archivée et réécrit le fichier.
 * Renvoie une chaîne d'état, jamais d'exception vers le déclencheur.
 */
function traduireDate(date) {
  var fichier = fichierArchive_(date);
  if (!fichier) return 'archive absente';

  var env;
  try {
    env = JSON.parse(fichier.getBlob().getDataAsString());
  } catch (e) {
    return 'archive illisible';
  }

  var src = env && env.donnees;
  if (!src || !(src.themes || []).length) return 'archive vide, rien à traduire';

  // Déjà fait : on ne redépense pas un appel.
  if (env.donnees_en && (env.donnees_en.themes || []).length) return 'déjà traduite';

  var charge = chargeATraduire_(src, env);
  var trad = appelTraduction_(charge);

  // Garde-fou : un résultat vide ne doit jamais écraser le fichier.
  if (!trad || !(trad.themes || []).length) return 'réponse vide, archive inchangée';

  env.donnees_en = fusionnerTraduction_(src, trad, env);
  env.traduit_le = new Date().toISOString();

  fichier.setContent(JSON.stringify(env, null, 2));
  return 'traduite (' + (trad.themes || []).length + ' thèmes)';
}

/**
 * Extrait le strict nécessaire. Les noms de thèmes, catégories, dates,
 * entités, sources et importances ne partent pas : ils ne changent pas.
 * Chaque élément porte un indice, pour le recoller au retour.
 */
function chargeATraduire_(src, env) {
  var c = { accroche: src.accroche || '', themes: [], evenements: [] };

  (src.themes || []).forEach(function (th, i) {
    c.themes.push({
      i: i,
      nom: th.nom || '',
      points: (th.points || []).map(function (p, k) {
        return { i: k, titre: p.titre || '', detail: p.detail || '' };
      })
    });
  });

  (src.evenements || []).forEach(function (e, i) {
    c.evenements.push({ i: i, intitule: e.intitule || '' });
  });

  var a = src.analyse || {};

  c.convergences = (a.convergences || []).map(function (l, i) {
    return { i: i, explication: l.explication || '' };
  });

  c.contre_brief = (a.contre_brief || []).map(function (o, i) {
    return { i: i, cible: o.cible || '', argument: o.argument || '' };
  });

  var v = (env.verdicts && env.verdicts.lignes) || [];
  c.verdicts = v.map(function (x, i) {
    return { i: i, cible: x.cible || '', justification: x.justification || '' };
  });

  return c;
}

/** Un seul appel, schéma structuré en sortie. */
function appelTraduction_(charge) {
  var consigne =
    'Traduis en anglais le contenu ci-dessous, extrait d\'une revue de presse ' +
    'quotidienne sur la technologie, la finance et l\'économie.\n\n' +
    'Règles :\n' +
    '- Registre de presse écrite anglophone sérieuse, concis et factuel.\n' +
    '- Les noms propres, marques, produits et sigles restent tels quels.\n' +
    '- Les chiffres, montants, pourcentages et dates gardent leur valeur ; ' +
    'adapte seulement le format (espaces, virgules) à l\'usage anglais.\n' +
    '- Ne résume pas, ne commente pas, n\'ajoute rien.\n' +
    '- Conserve rigoureusement tous les indices "i" tels qu\'ils sont donnés.\n\n' +
    JSON.stringify(charge);

  var schema = {
    type: 'OBJECT',
    properties: {
      accroche: { type: 'STRING' },
      themes: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            i: { type: 'INTEGER' },
            nom: { type: 'STRING' },
            points: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  i: { type: 'INTEGER' },
                  titre: { type: 'STRING' },
                  detail: { type: 'STRING' }
                },
                required: ['i', 'titre', 'detail']
              }
            }
          },
           required: ['i', 'nom', 'points']
        }
      },
      evenements: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: { i: { type: 'INTEGER' }, intitule: { type: 'STRING' } },
          required: ['i', 'intitule']
        }
      },
      convergences: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: { i: { type: 'INTEGER' }, explication: { type: 'STRING' } },
          required: ['i', 'explication']
        }
      },
      contre_brief: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            i: { type: 'INTEGER' },
            cible: { type: 'STRING' },
            argument: { type: 'STRING' }
          },
          required: ['i', 'cible', 'argument']
        }
      },
      verdicts: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            i: { type: 'INTEGER' },
            cible: { type: 'STRING' },
            justification: { type: 'STRING' }
          },
          required: ['i', 'cible', 'justification']
        }
      }
    },
    required: ['accroche', 'themes']
  };

  var brut = appelGemini(consigne, TRAD_MODELE, schema);
  if (!brut || !brut.trim()) return null;

  // Même avec un schéma, la réponse arrive parfois enrobée de ```json.
  var texte = brut.replace(/```json/gi, '').replace(/```/g, '').trim();

  try {
    return JSON.parse(texte);
  } catch (e) {
    // Réponse tronquée : la réparation vaut mieux que rien, la fusion
    // reprendra le français pour tout ce qui manque.
    try {
      var r = JSON.parse(reparerJson(texte));
      Logger.log('Traduction — JSON tronqué, réparé partiellement.');
      return r;
    } catch (e2) {
      Logger.log('Traduction — JSON illisible : ' + e2);
      return null;
    }
  }
}

/**
 * Recolle la traduction sur la structure d'origine. Tout ce qui n'a pas été
 * traduit garde sa valeur française : une réponse partielle dégrade
 * l'affichage, elle ne le casse pas.
 */
function fusionnerTraduction_(src, trad, env) {
  var parIndice = function (liste) {
    var m = {};
    (liste || []).forEach(function (x) { if (x && x.i != null) m[x.i] = x; });
    return m;
  };

  var out = {
    accroche: trad.accroche || src.accroche || '',
    themes: [],
    evenements: [],
    analyse: {}
  };

  var mTh = parIndice(trad.themes);
  (src.themes || []).forEach(function (th, i) {
    var tt = mTh[i] || {};
    var mPt = parIndice(tt.points);
    out.themes.push({
      nom: th.nom,                    // clé de série : jamais traduite
      nom_en: tt.nom || '',           // affichage seul, à côté de la clé
      categorie: th.categorie,        // idem
      points: (th.points || []).map(function (p, k) {
        var tp = mPt[k] || {};
        return {
          titre: tp.titre || p.titre,
          detail: tp.detail || p.detail,
          importance: p.importance,
          entites: p.entites || [],
          sources: p.sources || []
        };
      })
    });
  });

  var mEv = parIndice(trad.evenements);
  (src.evenements || []).forEach(function (e, i) {
    var te = mEv[i] || {};
    out.evenements.push({
      date: e.date,
      intitule: te.intitule || e.intitule,
      confiance: e.confiance,
      source: e.source
    });
  });

  var a = src.analyse || {};

  var mCv = parIndice(trad.convergences);
  out.analyse.convergences = (a.convergences || []).map(function (l, i) {
    var tl = mCv[i] || {};
    return {
      nature: l.nature,               // clé d'affichage : traduite par le site
      force: l.force,
      explication: tl.explication || l.explication,
      titres: l.titres || []          // sert à retrouver le point, pas affiché seul
    };
  });

  var mCb = parIndice(trad.contre_brief);
  out.analyse.contre_brief = (a.contre_brief || []).map(function (o, i) {
    var to = mCb[i] || {};
    return { cible: to.cible || o.cible, argument: to.argument || o.argument };
  });

  // Les images ne portent que des métadonnées Commons : on les reprend telles quelles.
  if (a.images) out.analyse.images = a.images;

  var v = (env.verdicts && env.verdicts.lignes) || [];
  if (v.length) {
    var mVd = parIndice(trad.verdicts);
    out.verdicts = {
      fenetre: (env.verdicts && env.verdicts.fenetre) || '',
      lignes: v.map(function (x, i) {
        var tv = mVd[i] || {};
        return {
          date: x.date,
          verdict: x.verdict,         // clé d'affichage : traduite par le site
          cible: tv.cible || x.cible,
          justification: tv.justification || x.justification
        };
      })
    };
  }

  return out;
}

/**
 * Rattrapage de l'historique. À lancer à la main, quelques jours à la fois :
 * chaque journée coûte un appel, et le quota du matin passe avant.
 * Les journées déjà traduites sont sautées sans consommer d'appel.
 */
function rejouerTraductions() {
  var MAX = 5;   // monte cette valeur seulement si le quota le permet

  var fichiers = getOuCreerDossier_(DOSSIER_ARCHIVES).getFiles();
  var dates = [];

  while (fichiers.hasNext()) {
    var n = fichiers.next().getName();
    var m = n.match(/^(\d{4}-\d{2}-\d{2})\.json$/);
    if (m) dates.push(m[1]);
  }

  dates.sort().reverse();   // les plus récentes d'abord

  var faits = 0;
  for (var i = 0; i < dates.length && faits < MAX; i++) {
    var r;
    try {
      r = traduireDate(dates[i]);
    } catch (e) {
      r = 'échec : ' + e;
    }
    Logger.log(dates[i] + ' → ' + r);
    if (r.indexOf('traduite (') === 0) faits++;
  }

  Logger.log('Terminé : ' + faits + ' traduction(s) sur ' + dates.length + ' archives.');
}

/* Le dossier d'archives est repéré par son nom, pas par un identifiant :
   on passe par la fonction d'archivage.gs. */
function fichierArchive_(date) {
  var it = getOuCreerDossier_(DOSSIER_ARCHIVES).getFilesByName(date + '.json');
  return it.hasNext() ? it.next() : null;
}

/* Essai manuel sur une date précise. Change la date, sélectionne cette
   fonction dans l'éditeur, lance-la, puis regarde les Exécutions. */
function essaiTraduction() {
  Logger.log(traduireDate('2026-08-24'));
}

/* Efface la traduction d'une journée pour la refaire. À utiliser après
   un changement de schéma, jamais en routine : chaque relance coûte un appel. */
function effacerTraduction(date) {
  var fichier = fichierArchive_(date);
  if (!fichier) return 'archive absente';

  var env = JSON.parse(fichier.getBlob().getDataAsString());
  delete env.donnees_en;
  delete env.traduit_le;
  fichier.setContent(JSON.stringify(env, null, 2));
  return 'traduction effacée';
}

function essaiRetraduction() {
  Logger.log(effacerTraduction('2026-08-24'));
  Logger.log(traduireDate('2026-08-24'));
}