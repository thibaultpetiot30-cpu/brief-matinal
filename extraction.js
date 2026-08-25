/**
 * EXTRACTION EN DEUX TEMPS — Brief matinal
 * -----------------------------------------
 * briefMatinal() (Code.js) dépassait les 6 minutes d'Apps Script avec
 * 22 newsletters, en pleine extraction : aucun mail, aucune archive.
 *
 * Ce fichier découpe le travail en deux déclencheurs :
 *   - extraireNewsletters()  7h50 — récupère les mails, appelle Gemini
 *     newsletter par newsletter, écrit le résultat dans un fichier
 *     temporaire Drive (extraits-AAAA-MM-JJ.json).
 *   - synthetiserBrief()     8h05 — lit ce fichier, fait la synthèse,
 *     envoie le mail, archive, synchronise le calendrier, puis supprime
 *     le fichier temporaire.
 *
 * briefMatinal() reste intacte dans Code.js, sans déclencheur : secours
 * manuel en cas de souci sur cette chaîne.
 */

// ============ EXTRACTION (7h50) ============
function extraireNewsletters() {
  const debut = Date.now();
  const LIMITE_MS = 4.5 * 60 * 1000; // garde-temps avant la limite des 6 min

  try {
    const dateJour = Utilities.formatDate(new Date(), FUSEAU, 'yyyy-MM-dd');
    const nomFichier = 'extraits-' + dateJour + '.json';
    const dossier = getOuCreerDossier_(DOSSIER_ARCHIVES);

    const mails = recupererMails();

    if (mails.length === 0) {
      Logger.log('Extraction : aucun mail à traiter.');
      ecrireExtraits_(dossier, nomFichier, {
        date: dateJour,
        genere_le: new Date().toISOString(),
        total: 0,
        traites: 0,
        mails: [],
        extraits: []
      });
      return;
    }

    Logger.log('Extraction : ' + mails.length + ' newsletters récupérées.');

    const extraits = [];
    let traites = 0;

    for (let i = 0; i < mails.length; i++) {
      if (Date.now() - debut > LIMITE_MS) {
        Logger.log('Garde-temps atteint (4 min 30) — arrêt après ' +
                    traites + '/' + mails.length + ' newsletters.');
        break;
      }

      const m = mails[i];
      const r = appelGemini(
        'Newsletter reçue.\nSource : ' + m.nomSource +
        '\nSujet : ' + m.sujet + '\n\nContenu :\n' + m.contenu +
        '\n\nExtrais TOUTES les informations factuelles de cette newsletter, sous forme de puces. ' +
        'Sois exhaustif : entre 5 et 15 puces selon la richesse du contenu, ne sacrifie aucune ' +
        'information substantielle. ' +
        'Chaque puce fait 1 à 3 phrases et conserve impérativement les chiffres, montants, dates, ' +
        'noms d\'entreprises, de personnes, de produits et de modèles. ' +
        'Conserve les explications et le contexte quand la newsletter en donne, pas seulement ' +
        'l\'annonce brute. ' +
        'Ignore uniquement les publicités, sponsors, appels à l\'action et auto-promotion. ' +
        'Si le mail n\'apporte aucune information, réponds exactement : AUCUNE.',
        MODELE_EXTRACTION
      );
      traites++;
      if (r && r.indexOf('AUCUNE') !== 0) {
        extraits.push('SOURCE : ' + m.nomSource + '\n' + r);
      }

      if (i < mails.length - 1 && Date.now() - debut <= LIMITE_MS) {
        Utilities.sleep(2000);
      }
    }

    Logger.log(extraits.length + ' extraits exploitables sur ' +
                traites + '/' + mails.length + ' newsletters traitées.');

    ecrireExtraits_(dossier, nomFichier, {
      date: dateJour,
      genere_le: new Date().toISOString(),
      total: mails.length,
      traites: traites,
      mails: mails.slice(0, traites).map(function (m) {
        return { nomSource: m.nomSource, sujet: m.sujet, lien: m.lien };
      }),
      extraits: extraits
    });

  } catch (e) {
    Logger.log('ERREUR extraireNewsletters : ' + e);
  }
}

function ecrireExtraits_(dossier, nomFichier, contenuObjet) {
  const existants = dossier.getFilesByName(nomFichier);
  while (existants.hasNext()) {
    existants.next().setTrashed(true);
  }
  dossier.createFile(nomFichier, JSON.stringify(contenuObjet, null, 2), MimeType.PLAIN_TEXT);
  Logger.log('Fichier d\'extraits écrit : ' + nomFichier);
}

function essaiExtraction() {
  extraireNewsletters();
}


// ============ SYNTHÈSE (8h05) ============
function synthetiserBrief() {
  try {
    const dateJour = Utilities.formatDate(new Date(), FUSEAU, 'yyyy-MM-dd');
    const nomFichier = 'extraits-' + dateJour + '.json';
    const dossier = getOuCreerDossier_(DOSSIER_ARCHIVES);
    const existants = dossier.getFilesByName(nomFichier);

    if (!existants.hasNext()) {
      Logger.log('Synthèse annulée : fichier d\'extraits introuvable (' + nomFichier + ').');
      MailApp.sendEmail({
        to: DESTINATAIRE,
        subject: 'Brief matinal indisponible — ' +
                 Utilities.formatDate(new Date(), FUSEAU, 'dd/MM/yyyy'),
        body: 'Le fichier d\'extraits ' + nomFichier + ' est introuvable dans le dossier "' +
              DOSSIER_ARCHIVES + '". L\'extraction n\'a probablement pas eu lieu ce matin.\n\n' +
              'Relance essaiExtraction() depuis l\'éditeur si besoin.'
      });
      return;
    }

    const fichier = existants.next();
    let paquet;
    try {
      paquet = JSON.parse(fichier.getBlob().getDataAsString());
    } catch (e) {
      Logger.log('Fichier d\'extraits illisible : ' + e);
      MailApp.sendEmail({
        to: DESTINATAIRE,
        subject: 'Brief matinal indisponible — ' +
                 Utilities.formatDate(new Date(), FUSEAU, 'dd/MM/yyyy'),
        body: 'Le fichier d\'extraits ' + nomFichier + ' est illisible (JSON invalide).'
      });
      return;
    }

    const mails = paquet.mails || [];
    const extraits = paquet.extraits || [];
    const traites = paquet.traites || 0;
    const total = paquet.total || 0;

    if (extraits.length === 0) {
      Logger.log('Synthèse annulée : aucun extrait exploitable dans ' + nomFichier + '.');
      MailApp.sendEmail({
        to: DESTINATAIRE,
        subject: 'Brief matinal indisponible — ' +
                 Utilities.formatDate(new Date(), FUSEAU, 'dd/MM/yyyy'),
        body: 'Le fichier d\'extraits ' + nomFichier + ' ne contient aucun extrait exploitable (' +
              traites + '/' + total + ' newsletters traitées).'
      });
      return;
    }

    const SCHEMA = {
      type: 'OBJECT',
      properties: {
        accroche: { type: 'STRING' },
        themes: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              nom:       { type: 'STRING' },
              categorie: { type: 'STRING', enum: CATEGORIES },
              points: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    titre:      { type: 'STRING' },
                    detail:     { type: 'STRING' },
                    entites:    { type: 'ARRAY', items: { type: 'STRING' } },
                    importance: { type: 'INTEGER' },
                    sources:    { type: 'ARRAY', items: { type: 'STRING' } }
                  },
                  required: ['titre', 'detail', 'entites', 'importance']
                }
              }
            },
            required: ['nom', 'categorie', 'points']
          }
        },
        evenements: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              date:      { type: 'STRING' },
              intitule:  { type: 'STRING' },
              detail:    { type: 'STRING' },
              confiance: { type: 'STRING', enum: ['haute', 'moyenne', 'speculative'] },
              source:    { type: 'STRING' }
            },
            required: ['date', 'intitule', 'confiance']
          }
        },
        surveiller: { type: 'ARRAY', items: { type: 'STRING' } }
      },
      required: ['accroche', 'themes', 'evenements', 'surveiller']
    };

    const HIER = Utilities.formatDate(new Date(Date.now() - 86400000), FUSEAU, 'yyyy-MM-dd');

    const brut = appelGemini(
      'Nous sommes le ' + dateJour + '. Ces newsletters ont été publiées le ' + HIER + '.\n\n' +
      'Voici les extraits de ' + extraits.length + ' newsletters.\n\n' +
      extraits.join('\n\n---\n\n') +
      '\n\nProduis un brief matinal détaillé, en français.\n' +
      'Regroupe par thème, jamais par source. Fusionne les doublons en gardant la version la plus riche.\n' +
      'Entre 4 et 7 thèmes. Chaque thème contient entre 3 et 10 points.\n' +
      'Chaque point : un titre court, puis un détail de 2 à 4 phrases contenant tous les chiffres, ' +
      'noms et éléments de contexte disponibles. Ne compresse pas : ce brief doit dispenser de lire ' +
      'les newsletters d\'origine.\n' +
      'Le champ "sources" contient uniquement des noms de sources, courts, sans le sujet du mail.\n\n' +
      'CATEGORIE : pour chaque thème, choisis obligatoirement une valeur dans cette liste, ' +
      'sans jamais l\'inventer ni la reformuler : ' + CATEGORIES.join(' | ') + '. ' +
      'N\'utilise "Autre" que si aucune ne convient vraiment.\n' +
      'ENTITES : pour chaque point, liste les noms propres centraux (entreprises, produits, ' +
      'personnes, institutions), 1 à 5 maximum, sous leur forme la plus courante et constante ' +
      'd\'un jour à l\'autre. Pas de nom commun, pas de concept.\n' +
      'IMPORTANCE : note chaque point de 1 (anecdotique) à 5 (majeur, structurant pour le secteur). ' +
      'Sois sélectif, un 5 doit rester rare.\n' +
      'EVENEMENTS : relève toute échéance future annoncée dans les newsletters (publication de ' +
      'résultats, sortie de produit, vote, conférence, décision attendue...). Convertis toute date ' +
      'relative en date absolue au format AAAA-MM-JJ, en te basant sur le ' + HIER + '. ' +
      '"jeudi prochain" doit devenir une vraie date. ' +
      'confiance = "haute" si la date est explicite et certaine, "moyenne" si elle est déduite ' +
      'ou approximative, "speculative" si c\'est une attente sans date ferme. ' +
      'N\'invente jamais de date : si aucune échéance n\'est mentionnée, renvoie un tableau vide.',
      MODELE_SYNTHESE,
      SCHEMA
    );

    if (!brut || !brut.trim()) {
      Logger.log('Synthèse vide — brief non envoyé.');
      MailApp.sendEmail({
        to: DESTINATAIRE,
        subject: 'Brief matinal indisponible — ' +
                 Utilities.formatDate(new Date(), FUSEAU, 'dd/MM/yyyy'),
        body: 'La synthèse Gemini a échoué ce matin. ' + extraits.length +
              ' extraits étaient pourtant prêts (' + traites + '/' + total + ' newsletters).\n\n' +
              'Ouvre les journaux d\'exécution pour voir le code d\'erreur.'
      });
      return;
    }

    let data = null;
    const texte = brut.replace(/```json/gi, '').replace(/```/g, '').trim();
    try {
      data = JSON.parse(texte);
    } catch (e) {
      try {
        data = JSON.parse(reparerJson(texte));
        Logger.log('JSON tronqué, réparé partiellement.');
      } catch (e2) {
        Logger.log('JSON illisible, envoi en texte brut.');
      }
    }

    archiverBrief(data, mails);
    synchroniserEvenements(data);

    const html = data
      ? construireHtml(data, mails)
      : '<pre style="font-family:monospace;white-space:pre-wrap">' + echapper(brut) + '</pre>';

    const partiel = traites < total;
    const sujet = 'Brief du ' + Utilities.formatDate(new Date(), FUSEAU, 'dd/MM/yyyy') +
                  (partiel ? ' (partiel : ' + traites + '/' + total + ' newsletters)' : '');

    MailApp.sendEmail({
      to: DESTINATAIRE,
      subject: sujet,
      htmlBody: html,
      body: brut
    });
    Logger.log('Brief envoyé' + (partiel ? ' (partiel).' : '.'));

    fichier.setTrashed(true);
    Logger.log('Fichier d\'extraits supprimé : ' + nomFichier);

  } catch (e) {
    Logger.log('ERREUR synthetiserBrief : ' + e);
  }
}

function essaiSynthese() {
  synthetiserBrief();
}
