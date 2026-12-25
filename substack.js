/**
 * substack.gs — le brief anglais du matin, prêt à coller dans Substack.
 *
 * Même texte que le mail du matin, sans les sources, sans la liste des
 * newsletters et sans aucun lien (Gmail et site sont privés).
 *
 * synthetiserBrief (extraction.gs) appelle programmerSubstack_ une fois le
 * mail parti : le texte déjà traduit est posé sur Drive et un déclencheur
 * à usage unique lance envoyerSubstack une minute plus tard. Aucun appel
 * Gemini, et un échec ici ne touche jamais le brief.
 */

// false : ne plus recevoir ce mail.
const SUBSTACK_ACTIF = true;
const SUBSTACK_PREFIXE = 'substack-';

/** Prépare l'envoi. Ne lève jamais d'erreur vers synthetiserBrief. */
function programmerSubstack_(briefEn, mails, dateJour) {
  if (!SUBSTACK_ACTIF || !briefEn) return;
  try {
    const dossier = getOuCreerDossier_(DOSSIER_ARCHIVES);
    const nom = SUBSTACK_PREFIXE + dateJour + '.json';
    const anciens = dossier.getFilesByName(nom);
    while (anciens.hasNext()) anciens.next().setTrashed(true);

    dossier.createFile(nom, JSON.stringify({
      date: dateJour,
      brief: briefEn,
      sources: (mails || []).map(function (m) { return m.nomSource; })
    }), MimeType.PLAIN_TEXT);

    supprimerDeclencheursSubstack_();
    ScriptApp.newTrigger('envoyerSubstack').timeBased().after(60 * 1000).create();
  } catch (e) {
    Logger.log('Substack : préparation en échec, brief non concerné : ' + e);
  }
}

// ============ DÉCLENCHEUR À USAGE UNIQUE ============
/** Envoie chaque texte en attente, puis supprime son fichier. */
function envoyerSubstack() {
  try {
    supprimerDeclencheursSubstack_();
    const fichiers = getOuCreerDossier_(DOSSIER_ARCHIVES).getFiles();
    let envoyes = 0;
    while (fichiers.hasNext()) {
      const f = fichiers.next();
      if (!/^substack-\d{4}-\d{2}-\d{2}\.json$/.test(f.getName())) continue;
      const p = JSON.parse(f.getBlob().getDataAsString());
      const titre = 'Morning Brief — ' + dateLongueEn_(new Date(p.date + 'T12:00:00'));
      MailApp.sendEmail({
        to: DESTINATAIRE,
        subject: '[Substack] ' + titre,
        htmlBody: htmlSubstack_(p.brief, titre, sourcesCitees_(p.brief, p.sources)),
        body: titre + '\n\n' + texteBriefEn_(p.brief)
      });
      f.setTrashed(true);
      envoyes++;
    }
    Logger.log('Substack : ' + envoyes + ' texte(s) envoyé(s).');
  } catch (e) {
    Logger.log('ERREUR envoyerSubstack : ' + e);
  }
}

function supprimerDeclencheursSubstack_() {
  ScriptApp.getProjectTriggers().forEach(function (d) {
    if (d.getHandlerFunction() === 'envoyerSubstack') ScriptApp.deleteTrigger(d);
  });
}

/** Newsletters encore nommées dans le texte lui-même (mot entier). */
function sourcesCitees_(brief, sources) {
  const texte = ' ' + texteBriefEn_(brief).toLowerCase().replace(/[^a-z0-9à-ÿ]+/g, ' ') + ' ';
  const vues = {};
  return (sources || []).filter(function (s) {
    const cle = String(s || '').toLowerCase().replace(/[^a-z0-9à-ÿ]+/g, ' ').trim();
    if (cle.length < 3 || vues[cle]) return false;
    vues[cle] = true;
    return texte.indexOf(' ' + cle + ' ') !== -1;
  });
}

/** Titres, gras et listes simples : Substack les garde au collage. */
function htmlSubstack_(d, titre, citees) {
  let h = '<div style="max-width:680px;font-family:Georgia,serif;font-size:16px;line-height:1.6;">';

  h += '<div style="font-family:Arial,sans-serif;font-size:13px;background:#fff8e6;padding:14px 16px;">' +
       '<b>Titre :</b> ' + echapper(titre) + '<br>' +
       '<b>Sous-titre :</b> ' + echapper(d.accroche || '') + '<br><br>' +
       (citees.length
         ? '<b>À vérifier :</b> le texte cite encore ' + echapper(citees.join(', ')) + '.<br><br>'
         : '') +
       'Relis, puis copie tout ce qui suit la ligne dans Substack.</div><hr>';

  (d.themes || []).forEach(function (th) {
    h += '<h2>' + echapper(th.nom) + '</h2>';
    (th.points || []).forEach(function (p) {
      h += '<p><strong>' + echapper(p.titre) + '</strong></p><p>' + echapper(p.detail) + '</p>';
    });
  });

  if ((d.surveiller || []).length) {
    h += '<h2>What to watch</h2><ul>' + d.surveiller.map(function (s) {
      return '<li>' + echapper(s) + '</li>';
    }).join('') + '</ul>';
  }
  return h + '</div>';
}
