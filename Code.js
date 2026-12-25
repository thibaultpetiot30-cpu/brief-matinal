// ============ CONFIGURATION ============
const CLE_GEMINI = PropertiesService.getScriptProperties().getProperty('CLE_GEMINI');
const LIBELLE      = 'Gumloop';
const DESTINATAIRE = 'thibaultpetiot30@gmail.com';
const URL_SITE = 'https://script.google.com/macros/s/AKfycbxmKdjw5wIx3_UytgL4CaoxOM_d4L-aAcBQQVN-Bo5GFUXQ684XOSwzJerOO9Xf0B72bA/exec';
const MODELE_EXTRACTION = 'gemini-3.5-flash-lite';
const MODELE_SYNTHESE   = 'gemini-3.6-flash';

// Cascade de repli pour appelGemini() : un 503 frappe un modèle précis, pas
// toute l'infrastructure Gemini. Le modèle demandé par l'appelant (ci-dessus)
// reste toujours essayé en premier ; ces replis ne servent qu'après des 503
// répétés sur ce modèle. Noms confirmés via listerModeles() le 2026-10-09.
const MODELES_GEMINI_REPLI = [
  'gemini-3.7-flash',
  'gemini-2.5-flash'
];

// Palette
const C_FOND   = '#f4f6f9';
const C_CARTE  = '#ffffff';
const C_ENTETE = '#16233d';
const C_ACCENT = '#c8102e';
const C_TEXTE  = '#1f2933';
const C_GRIS   = '#6b7280';
const C_BORD   = '#e5e7eb';

const CATEGORIES = [
  'Intelligence artificielle',
  'Tech & produits',
  'Robotique',
  'Startups & financement',
  'Économie & marchés',
  'Entreprises & stratégie',
  'Politique & régulation',
  'Énergie & climat',
  'Science & santé',
  'Médias & culture',
  'Société',
  'Autre'
];

// ============ FONCTION PRINCIPALE ============
function briefMatinal() {
  const mails = recupererMails();
  if (mails.length === 0) { Logger.log('Aucun mail hier.'); return; }
  Logger.log(mails.length + ' newsletters récupérées.');

  const extraits = [];
  mails.forEach((m, i) => {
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
    if (r && r.indexOf('AUCUNE') !== 0) {
      extraits.push('SOURCE : ' + m.nomSource + '\n' + r);
    }
    if (i < mails.length - 1) Utilities.sleep(4000);
  });

  Logger.log(extraits.length + ' extraits exploitables.');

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

const AUJ  = Utilities.formatDate(new Date(), 'Europe/Paris', 'yyyy-MM-dd');
  const HIER = Utilities.formatDate(
    new Date(Date.now() - 86400000), 'Europe/Paris', 'yyyy-MM-dd');

  const brut = appelGemini(
    'Nous sommes le ' + AUJ + '. Ces newsletters ont été publiées le ' + HIER + '.\n\n' +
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
               Utilities.formatDate(new Date(), 'Europe/Paris', 'dd/MM/yyyy'),
      body: 'La synthèse Gemini a échoué ce matin. ' + extraits.length +
            ' extraits étaient pourtant prêts.\n\n' +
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

  MailApp.sendEmail({
    to: DESTINATAIRE,
    subject: 'Brief du ' + Utilities.formatDate(new Date(), 'Europe/Paris', 'dd/MM/yyyy'),
    htmlBody: html,
    body: brut
  });
  Logger.log('Brief envoyé.');
}

// ============ MISE EN PAGE ============
function construireHtml(d, mails) {
  const dateLongue = Utilities.formatDate(new Date(), 'Europe/Paris', 'EEEE d MMMM yyyy');
  let h = '';

  h += '<div style="background:' + C_FOND + ';padding:24px 12px;font-family:' +
       "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif" + ';">';
  h += '<div style="max-width:680px;margin:0 auto;background:' + C_CARTE +
       ';border-radius:10px;overflow:hidden;border:1px solid ' + C_BORD + ';">';

  h += '<div style="background:' + C_ENTETE + ';padding:26px 30px;">' +
       '<div style="color:#8fa3c4;font-size:11px;letter-spacing:2px;text-transform:uppercase;">' +
       echapper(dateLongue) + '</div>' +
       '<div style="color:#ffffff;font-size:26px;font-weight:700;margin-top:6px;">Brief matinal</div>' +
       '<div style="color:#c3cfe2;font-size:14px;margin-top:10px;line-height:1.5;">' +
       echapper(d.accroche || '') + '</div>' +
       '<div style="margin-top:18px;"><a href="' + URL_SITE + '" ' +
       'style="display:inline-block;background:' + C_ACCENT + ';color:#ffffff;font-size:13px;' +
       'font-weight:600;text-decoration:none;padding:10px 18px;border-radius:6px;">' +
       'Archives et tendances &rarr;</a></div></div>';

  if (d.themes && d.themes.length) {
    h += '<div style="padding:16px 30px;background:#fbfcfd;border-bottom:1px solid ' + C_BORD + ';">';
    d.themes.forEach((t, i) => {
      h += '<span style="display:inline-block;background:#eef1f6;color:' + C_ENTETE +
           ';font-size:12px;font-weight:600;padding:5px 11px;border-radius:20px;margin:3px 6px 3px 0;">' +
           (i + 1) + '. ' + echapper(t.nom) + '</span>';
    });
    h += '</div>';
  }

  (d.themes || []).forEach((t, i) => {
    h += '<div style="padding:26px 30px 6px 30px;">';
    h += '<div style="border-left:4px solid ' + C_ACCENT + ';padding-left:12px;margin-bottom:16px;">' +
         '<span style="color:' + C_ACCENT + ';font-size:12px;font-weight:700;">' +
         (i + 1 < 10 ? '0' : '') + (i + 1) + '</span>' +
         '<div style="color:' + C_ENTETE + ';font-size:19px;font-weight:700;">' +
         echapper(t.nom) + '</div></div>';

    (t.points || []).forEach(p => {
      h += '<div style="margin-bottom:16px;padding-bottom:16px;border-bottom:1px solid #f0f2f5;">' +
           '<div style="color:' + C_TEXTE + ';font-size:15px;font-weight:600;margin-bottom:5px;">' +
           echapper(p.titre) + '</div>' +
           '<div style="color:#374151;font-size:14px;line-height:1.65;">' +
           echapper(p.detail) + '</div>';
      if (p.sources && p.sources.length) {
        h += '<div style="margin-top:7px;">';
        p.sources.forEach(s => {
          h += '<span style="display:inline-block;font-size:11px;color:' + C_GRIS +
               ';background:#f3f4f6;padding:2px 8px;border-radius:4px;margin-right:5px;">' +
               echapper(s) + '</span>';
        });
        h += '</div>';
      }
      h += '</div>';
    });
    h += '</div>';
  });

  if (d.surveiller && d.surveiller.length) {
    h += '<div style="margin:10px 30px 26px 30px;background:#fff8e6;border:1px solid #f2e0b0;' +
         'border-radius:8px;padding:18px 20px;">' +
         '<div style="color:#8a6100;font-size:13px;font-weight:700;letter-spacing:1px;' +
         'text-transform:uppercase;margin-bottom:10px;">À surveiller</div>';
    d.surveiller.forEach(s => {
      h += '<div style="color:#5c4200;font-size:14px;line-height:1.6;margin-bottom:7px;">' +
           '&bull;&nbsp; ' + echapper(s) + '</div>';
    });
    h += '</div>';
  }

  h += '<div style="background:#fbfcfd;border-top:1px solid ' + C_BORD + ';padding:20px 30px;">' +
       '<div style="color:' + C_GRIS + ';font-size:11px;font-weight:700;letter-spacing:1px;' +
       'text-transform:uppercase;margin-bottom:10px;">' + mails.length +
       ' newsletters dépouillées</div>';
  mails.forEach(m => {
    h += '<div style="font-size:13px;line-height:1.6;margin-bottom:3px;">' +
         '<a href="' + m.lien + '" style="color:' + C_ENTETE + ';text-decoration:none;">' +
         echapper(m.nomSource) + '</a>' +
         '<span style="color:#9ca3af;"> — ' + echapper(m.sujet) + '</span></div>';
  });
  h += '</div>';

  h += '</div><div style="text-align:center;color:#9ca3af;font-size:11px;margin-top:14px;">' +
       'Généré automatiquement &middot; <a href="' + URL_SITE +
       '" style="color:#9ca3af;">consulter les archives</a></div></div>';
  return h;
}

function echapper(t) {
  return String(t == null ? '' : t)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ============ RÉCUPÉRATION DES MAILS ============
// dateRef : jour de référence ("aujourd'hui" habituellement). Les mails
// recherchés sont ceux reçus la veille de dateRef, pas forcément hier au
// sens réel — c'est ce qui permet à rattraperJour() (extraction.js) de
// retraiter un jour antérieur.
function recupererMails(dateRef) {
  const fmt = d => Utilities.formatDate(d, 'Europe/Paris', 'yyyy/MM/dd');
  const auj = dateRef || new Date();
  const hier = new Date(auj.getTime() - 24 * 60 * 60 * 1000);
  const requete = 'label:' + LIBELLE + ' after:' + fmt(hier) + ' before:' + fmt(auj);

  const fils = GmailApp.search(requete, 0, 50);
  if (fils.length >= 50) {
    Logger.log('ATTENTION : ' + fils.length + ' fils trouvés pour "' + requete +
                '" — plafond de 50 atteint, des newsletters ont pu être omises.');
  }

  const resultat = [];
  fils.forEach(fil => {
    const lien = fil.getPermalink();
    fil.getMessages().forEach(msg => {
      let corps = msg.getPlainBody();
      if (!corps || corps.trim().length < 200) corps = nettoyer(msg.getBody());
      corps = couper(corps);
      if (corps.length > 200) {
        const from = msg.getFrom();
        let nom = (from.match(/^"?([^"<]+?)"?\s*</) || [null, from])[1].trim();
        const reexp = corps.match(/(?:^|\n)\s*(?:De|From)\s*:\s*([^<\n]{2,60}?)\s*</);
        if (reexp) nom = reexp[1].trim();
        let sujet = msg.getSubject() || '';
        sujet = sujet.replace(/^(TR|Fwd|Fw)\s*:\s*/i, '').trim();
        resultat.push({
          nomSource: nom,
          sujet: sujet,
          contenu: corps.substring(0, 25000),
          lien: lien
        });
      }
    });
  });
  return resultat;
}

function nettoyer(html) {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<\/(p|div|tr|h[1-6]|li)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n')
    .trim();
}

function couper(texte) {
  const marqueurs = ['Se désabonner', 'Unsubscribe', 'Vous recevez cet email',
                     'Vous recevez ce mail', 'Gérer vos préférences', 'View in browser'];
  let fin = texte.length;
  marqueurs.forEach(m => {
    const i = texte.indexOf(m);
    if (i > 300 && i < fin) fin = i;
  });
  return texte.substring(0, fin);
}

// ============ APPEL API ============
// budgetMs : garde-temps dynamique pour la boucle de tentatives sur 5xx
// (par défaut 240000 ms). Avant chaque attente, on vérifie que le temps déjà
// écoulé plus l'attente prévue ne dépasse pas ce budget ; si ça dépasse, on
// sort de la boucle pour laisser l'appelant gérer l'échec (ex. reprise
// différée dans extraireNewsletters/synthetiserBrief) plutôt que de risquer
// les 6 minutes d'exécution d'Apps Script.
function appelGemini(prompt, modele, schema, budgetMs) {
  const debut = Date.now();
  const BUDGET_MS = budgetMs || 240000;
  const ATTENTES_MS = [5000, 15000, 40000, 60000];
  const cascade = [modele || MODELE_EXTRACTION].concat(MODELES_GEMINI_REPLI);

  const config = { maxOutputTokens: 60000, temperature: 0.3 };
  if (schema) {
    config.responseMimeType = 'application/json';
    config.responseSchema = schema;
  }

  for (let essai = 0; essai < 5; essai++) {
    const modeleEssai = cascade[Math.min(essai, cascade.length - 1)];
    const url = 'https://generativelanguage.googleapis.com/v1beta/models/' +
                modeleEssai + ':generateContent?key=' + CLE_GEMINI;

    const rep = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: config
      }),
      muteHttpExceptions: true
    });

    const code = rep.getResponseCode();
    if (code === 200) {
      try {
        const c = JSON.parse(rep.getContentText()).candidates[0];
        if (c.finishReason && c.finishReason !== 'STOP') {
          Logger.log('Réponse interrompue : ' + c.finishReason);
        }
        return (c.content.parts || [])
          .filter(p => p.text && !p.thought)
          .map(p => p.text)
          .join('');
      } catch (e) { Logger.log('Lecture impossible : ' + e); return ''; }
    }
    if (code === 429) {
      // Quota journalier : réessayer ne le débloquera pas avant minuit.
      if (essai >= 1) {
        Logger.log('429 persistant — quota journalier probablement atteint.');
        return '';
      }
      Logger.log('Erreur 429 (essai 1/2) — nouvelle tentative.');
      Utilities.sleep(15000);
      continue;
    }
    if (code === 500 || code === 502 || code === 503) {
      if (essai >= ATTENTES_MS.length) {
        Logger.log('Erreur ' + code + ' — 5 tentatives épuisées (modèle ' + modeleEssai + ').');
        break;
      }
      const attente = ATTENTES_MS[essai] + Math.floor(Math.random() * 5000);
      if (Date.now() - debut + attente > BUDGET_MS) {
        Logger.log('Erreur ' + code + ' — budget de ' + BUDGET_MS +
                    ' ms dépassé, abandon pour laisser la reprise différée prendre le relais.');
        break;
      }
      Logger.log('Erreur ' + code + ' (essai ' + (essai + 1) + '/5, modèle ' + modeleEssai +
                  ') — nouvelle tentative dans ' + attente + ' ms.');
      Utilities.sleep(attente);
      continue;
    }
    Logger.log('Erreur ' + code + ' : ' + rep.getContentText());
    return '';
  }
  Logger.log('ÉCHEC après plusieurs essais — cascade ' + cascade.join(' > '));
  return '';
}

// ============ OUTILS ============
function reparerJson(t) {
  const dernier = Math.max(t.lastIndexOf('"}'), t.lastIndexOf('"]'), t.lastIndexOf('}'));
  if (dernier === -1) throw new Error('irréparable');
  let s = t.substring(0, dernier + 1);
  let ouv = 0, crochets = 0, dansChaine = false, echap = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (echap) { echap = false; continue; }
    if (c === '\\') { echap = true; continue; }
    if (c === '"') dansChaine = !dansChaine;
    if (dansChaine) continue;
    if (c === '{') ouv++;
    if (c === '}') ouv--;
    if (c === '[') crochets++;
    if (c === ']') crochets--;
  }
  while (crochets-- > 0) s += ']';
  while (ouv-- > 0) s += '}';
  return s;
}

function listerModeles() {
  const rep = UrlFetchApp.fetch(
    'https://generativelanguage.googleapis.com/v1beta/models?key=' + CLE_GEMINI,
    { muteHttpExceptions: true }
  );
  JSON.parse(rep.getContentText()).models
    .filter(m => (m.supportedGenerationMethods || []).indexOf('generateContent') !== -1)
    .forEach(m => Logger.log(m.name));
}