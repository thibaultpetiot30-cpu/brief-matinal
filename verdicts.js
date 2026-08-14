/**
 * CONTRE-BRIEF RÉTROSPECTIF — Brief matinal
 * -----------------------------------------
 * Une fois par semaine : reprend les objections des jours passés et
 * demande ce que les faits survenus depuis en ont dit.
 * Coût : 1 appel Gemini par semaine.
 *
 * Dépend de : FUSEAU, DOSSIER_ARCHIVES, getOuCreerDossier_ (archivage.gs),
 *             appelGemini (Code.gs).
 */

const MODELE_VERDICTS = 'gemini-3.6-flash';
const FENETRE_VERDICTS = 7;    // jours d'objections à réexaminer
const MIN_OBJECTIONS   = 3;    // en dessous, ça ne vaut pas un appel


// ─── Point d'entrée du déclencheur hebdomadaire ──────────────────────

function verdictsHebdo() {
  rendreVerdicts(Utilities.formatDate(new Date(), FUSEAU, 'yyyy-MM-dd'));
}


/**
 * Réexamine les objections des FENETRE_VERDICTS jours précédant `date`
 * à la lumière des informations parues depuis, et écrit le résultat
 * dans l'archive de `date` sous la clé "verdicts".
 * @param {string} date - format AAAA-MM-JJ
 */
function rendreVerdicts(date) {
  try {
    const dossier = getOuCreerDossier_(DOSSIER_ARCHIVES);

    // 1. Les archives de la fenêtre, de la plus ancienne à la plus récente
    const jours = archivesRecentes_(dossier, date, FENETRE_VERDICTS);
    if (jours.length < 2) {
      Logger.log('Verdicts : moins de 2 archives dans la fenêtre — abandon.');
      return;
    }

    // 2. Les objections déjà rendues
    const objections = [];
    jours.forEach(function (j) {
      ((j.env.analyse && j.env.analyse.contre_brief) || []).forEach(function (o) {
        objections.push({ date: j.date, cible: o.cible, argument: o.argument });
      });
    });
    if (objections.length < MIN_OBJECTIONS) {
      Logger.log('Verdicts : ' + objections.length + ' objection(s) — trop peu.');
      return;
    }

    // 3. Les informations de la période, pour trancher
    const infos = [];
    jours.forEach(function (j) {
      ((j.env.donnees && j.env.donnees.themes) || []).forEach(function (t) {
        (t.points || []).forEach(function (p) {
          infos.push(j.date + ' · ' + (p.titre || '') + ' — ' + (p.detail || ''));
        });
      });
    });

    // 4. L'appel
    const verdicts = jugerObjections_(objections, infos);
    if (!verdicts.length) {
      Logger.log('Verdicts : aucun verdict rendu — archive laissée intacte.');
      return;
    }

    // 5. Écriture dans l'archive du jour
    const it = dossier.getFilesByName(date + '.json');
    if (!it.hasNext()) { Logger.log('Verdicts : aucune archive pour ' + date); return; }
    const fichier = it.next();

    let env;
    try {
      env = JSON.parse(fichier.getBlob().getDataAsString());
    } catch (e) {
      Logger.log('Verdicts : archive illisible — ' + e);
      return;
    }

    env.verdicts = {
      genere_le: new Date().toISOString(),
      fenetre: jours[0].date + ' → ' + jours[jours.length - 1].date,
      lignes: verdicts
    };

    fichier.setContent(JSON.stringify(env, null, 2));

    const compte = {};
    verdicts.forEach(function (v) { compte[v.verdict] = (compte[v.verdict] || 0) + 1; });
    Logger.log('Verdicts écrits pour ' + date + ' : ' + verdicts.length + ' — ' +
               JSON.stringify(compte));

  } catch (e) {
    Logger.log('ERREUR verdicts ' + date + ' : ' + e);
  }
}


// ─── L'appel Gemini ──────────────────────────────────────────────────

function jugerObjections_(objections, infos) {
  const SCHEMA = {
    type: 'OBJECT',
    properties: {
      verdicts: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            objection:     { type: 'INTEGER' },
            verdict:       { type: 'STRING',
                             enum: ['confirmee', 'infirmee', 'sans_suite'] },
            justification: { type: 'STRING' }
          },
          required: ['objection', 'verdict', 'justification']
        }
      }
    },
    required: ['verdicts']
  };

  const listeObj = objections.map(function (o, i) {
    return '[' + i + '] ' + o.date + ' — cible : ' + o.cible +
           '\n     objection : ' + o.argument;
  }).join('\n\n');

  const listeInfos = infos.join('\n');

  const brut = appelGemini(
    'Tu reviens sur les objections formulées par un sceptique au fil des ' +
    'derniers jours, en français.\n\n' +
    'OBJECTIONS À RÉEXAMINER :\n' + listeObj + '\n\n' +
    'INFORMATIONS PARUES SUR LA PÉRIODE :\n' + listeInfos + '\n\n' +
    'Pour CHAQUE objection, dis ce que les faits survenus depuis en ont fait.\n\n' +
    'verdict :\n' +
    '- "confirmee" : une information postérieure donne raison au sceptique ' +
    '(la promesse n\'a pas été tenue, le chiffre a été démenti, l\'effet ' +
    'annoncé ne s\'est pas produit)\n' +
    '- "infirmee" : une information postérieure donne tort au sceptique ' +
    '(la preuve manquante est arrivée, l\'annonce s\'est concrétisée)\n' +
    '- "sans_suite" : rien dans les informations ci-dessus ne permet de ' +
    'trancher\n\n' +
    'justification : UNE phrase. Si le verdict est "confirmee" ou "infirmee", ' +
    'elle doit désigner l\'information précise qui tranche, en la citant par ' +
    'son titre. Si le verdict est "sans_suite", dis en une phrase ce qu\'il ' +
    'faudrait apprendre pour pouvoir trancher.\n\n' +
    'objection : le numéro entre crochets.\n\n' +
    'RÈGLE ESSENTIELLE : "sans_suite" est un verdict parfaitement légitime, ' +
    'et ce sera souvent le bon. Ne force jamais un verdict tranché à partir ' +
    'd\'un rapprochement vague ou d\'une ressemblance de sujet. Il faut une ' +
    'information postérieure qui porte réellement sur le point contesté. ' +
    'Dans le doute, réponds "sans_suite".\n' +
    'N\'invente aucun fait extérieur à la liste ci-dessus.\n' +
    'Traite les ' + objections.length + ' objections, sans en oublier.',
    MODELE_VERDICTS,
    SCHEMA
  );

  if (!brut || !brut.trim()) { Logger.log('Verdicts : réponse vide.'); return []; }

  let d;
  try {
    d = JSON.parse(brut.replace(/```json/gi, '').replace(/```/g, '').trim());
  } catch (e) {
    Logger.log('Verdicts : JSON illisible — ' + e);
    return [];
  }

  return (d.verdicts || [])
    .filter(function (v) { return objections[v.objection] !== undefined; })
    .map(function (v) {
      const o = objections[v.objection];
      return {
        date: o.date,
        cible: o.cible,
        argument: o.argument,
        verdict: v.verdict,
        justification: v.justification
      };
    })
    .sort(function (a, b) {
      // Les verdicts tranchés d'abord, les "sans suite" en fin de liste.
      const rang = { confirmee: 0, infirmee: 1, sans_suite: 2 };
      if (rang[a.verdict] !== rang[b.verdict]) return rang[a.verdict] - rang[b.verdict];
      return a.date < b.date ? -1 : 1;
    });
}


// ─── Outils ──────────────────────────────────────────────────────────

/**
 * Les N archives les plus récentes jusqu'à `date` incluse,
 * triées de la plus ancienne à la plus récente.
 */
function archivesRecentes_(dossier, date, n) {
  const fichiers = dossier.getFiles();
  const noms = [];

  while (fichiers.hasNext()) {
    const nom = fichiers.next().getName();
    if (!/^\d{4}-\d{2}-\d{2}\.json$/.test(nom)) continue;
    const d = nom.replace('.json', '');
    if (d <= date) noms.push(d);
  }

  noms.sort();
  const retenus = noms.slice(-n);

  const out = [];
  retenus.forEach(function (d) {
    const it = dossier.getFilesByName(d + '.json');
    if (!it.hasNext()) return;
    try {
      out.push({ date: d, env: JSON.parse(it.next().getBlob().getDataAsString()) });
    } catch (e) {
      Logger.log('Verdicts : archive ' + d + ' illisible — ignorée.');
    }
  });
  return out;
}