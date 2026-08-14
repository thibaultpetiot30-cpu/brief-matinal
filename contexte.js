/*** contexte.gs — fiches de contexte à la demande, avec cache ***/

// Modèle léger, aligné sur MODELE_EXTRACTION de Code.gs.
// Écrit en dur : l'ordre d'évaluation des fichiers n'est pas garanti.
var MODELE_CONTEXTE = 'gemini-3.5-flash-lite';

// Plafond d'appels neufs par jour. Protège le quota du brief de 7h56.
var PLAFOND_CONTEXTE_JOUR = 12;

/**
 * Appelée depuis page.html via google.script.run.
 * Renvoie TOUJOURS une chaîne JSON.
 */
function contexteEntite(code, entite, phrase) {
  try {
    if (!codeOk_(code))            return JSON.stringify({ erreur: 'acces' });
    if (!entite || !entite.trim()) return JSON.stringify({ erreur: 'vide' });

    var nom = entite.trim();
    var cle = nom.toLowerCase();

    var enCache = lireCacheContexte_(cle);
    if (enCache) { enCache.cache = true; return JSON.stringify(enCache); }

    if (!quotaContexteDisponible_()) return JSON.stringify({ erreur: 'plafond' });

    var fiche = genererContexte_(nom, phrase || '');
    if (!fiche || !fiche.definition) return JSON.stringify({ erreur: 'ia' });

    incrementerQuotaContexte_();
    ecrireCacheContexte_(cle, nom, fiche);

    fiche.cache = false;
    return JSON.stringify(fiche);

  } catch (e) {
    Logger.log('contexteEntite : ' + e);
    return JSON.stringify({ erreur: 'technique' });
  }
}

/*** ---------- Cache (onglet « Contextes ») ---------- ***/

function feuilleContextes_() {
  var id = PropertiesService.getScriptProperties().getProperty('ID_FEUILLE_INDEX');
  var classeur = SpreadsheetApp.openById(id);
  var f = classeur.getSheetByName('Contextes');
  if (!f) {
    f = classeur.insertSheet('Contextes');
    f.appendRow(['cle', 'entite', 'definition', 'role', 'repere', 'date']);
    f.setFrozenRows(1);
  }
  return f;
}

function lireCacheContexte_(cle) {
  try {
    var f = feuilleContextes_();
    var n = f.getLastRow();
    if (n < 2) return null;
    var lignes = f.getRange(2, 1, n - 1, 5).getValues();
    for (var i = 0; i < lignes.length; i++) {
      if (String(lignes[i][0]).toLowerCase() === cle) {
        return {
          entite: lignes[i][1], definition: lignes[i][2],
          role: lignes[i][3], repere: lignes[i][4]
        };
      }
    }
    return null;
  } catch (e) {
    Logger.log('lireCacheContexte_ : ' + e);
    return null;
  }
}

function ecrireCacheContexte_(cle, nom, fiche) {
  try {
    feuilleContextes_().appendRow([
      cle, nom, fiche.definition, fiche.role || '', fiche.repere || '',
      Utilities.formatDate(new Date(), 'Europe/Paris', 'yyyy-MM-dd HH:mm')
    ]);
  } catch (e) {
    Logger.log('ecrireCacheContexte_ : ' + e);
  }
}

/*** ---------- Plafond journalier ---------- ***/

function quotaContexteDisponible_() {
  var brut = PropertiesService.getScriptProperties().getProperty('CTX_COMPTEUR');
  if (!brut) return true;
  var auj = Utilities.formatDate(new Date(), 'Europe/Paris', 'yyyy-MM-dd');
  var parts = brut.split('|');
  return parts[0] !== auj || Number(parts[1]) < PLAFOND_CONTEXTE_JOUR;
}

function incrementerQuotaContexte_() {
  var p = PropertiesService.getScriptProperties();
  var auj = Utilities.formatDate(new Date(), 'Europe/Paris', 'yyyy-MM-dd');
  var brut = p.getProperty('CTX_COMPTEUR');
  var n = 1;
  if (brut) {
    var parts = brut.split('|');
    if (parts[0] === auj) n = Number(parts[1]) + 1;
  }
  p.setProperty('CTX_COMPTEUR', auj + '|' + n);
}

/*** ---------- Appel Gemini ---------- ***/

function genererContexte_(nom, phrase) {
  var SCHEMA = {
    type: 'OBJECT',
    properties: {
      definition: { type: 'STRING' },
      role:       { type: 'STRING' },
      repere:     { type: 'STRING' }
    },
    required: ['definition', 'role', 'repere']
  };

  var invite =
    'Tu rédiges une fiche de contexte courte et factuelle, en français, ' +
    'pour un lecteur cultivé mais non spécialiste du sujet.\n\n' +
    'Entité : ' + nom + '\n' +
    (phrase ? 'Extrait où elle apparaît : ' + phrase + '\n' : '') +
    '\ndefinition : une à deux phrases — qui ou quoi, secteur, pays si pertinent.\n' +
    'role : une phrase — pourquoi cette entité compte dans le contexte de l\'extrait ci-dessus.\n' +
    'repere : un seul fait daté ou chiffré, très court. Chaîne vide si aucun ne te semble sûr.\n\n' +
    'Si tu ne connais pas cette entité, dis-le franchement dans definition ' +
    'plutôt que d\'inventer. Aucune formule d\'introduction.';

  var cle = PropertiesService.getScriptProperties().getProperty('CLE_GEMINI');
  var url = 'https://generativelanguage.googleapis.com/v1beta/models/' +
            MODELE_CONTEXTE + ':generateContent?key=' + cle;

  var charge = {
    contents: [{ parts: [{ text: invite }] }],
    generationConfig: {
      temperature: 0.2,
      maxOutputTokens: 800,
      responseMimeType: 'application/json',
      responseSchema: SCHEMA
    }
  };

  // Essais courts : l'utilisateur attend devant son écran.
  for (var essai = 1; essai <= 3; essai++) {
    var rep = UrlFetchApp.fetch(url, {
      method: 'post', contentType: 'application/json',
      payload: JSON.stringify(charge), muteHttpExceptions: true
    });
    var code = rep.getResponseCode();

    if (code === 200) {
      try {
        var c = JSON.parse(rep.getContentText()).candidates[0];
        var texte = (c.content.parts || [])
          .filter(function (p) { return p.text && !p.thought; })
          .map(function (p) { return p.text; }).join('');
        return JSON.parse(texte.replace(/```json/gi, '').replace(/```/g, '').trim());
      } catch (e) {
        Logger.log('genererContexte_ : lecture impossible — ' + e);
        return null;
      }
    }
    if (code === 429) { Logger.log('genererContexte_ : 429, abandon'); return null; }
    if (code >= 500)  { Utilities.sleep(Math.min(1500 * essai, 5000)); continue; }

    Logger.log('genererContexte_ : code ' + code + ' — ' + rep.getContentText());
    return null;
  }
  return null;
}

/*** ---------- Essai manuel ---------- ***/

function testContexte() {
  var code = PropertiesService.getScriptProperties().getProperty('CODE_ACCES');
  Logger.log(contexteEntite(code, 'OpenAI', 'Michael Dalton d\'OpenAI a révélé que des agents autonomes ont créé un babillard secret.'));
}