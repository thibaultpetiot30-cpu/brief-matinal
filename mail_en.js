/**
 * mail_en.gs — version anglaise du mail du matin.
 *
 * Appelé par synthetiserBrief (extraction.gs) juste avant l'envoi : un appel
 * Gemini traduit le brief en mémoire, sans rien écrire sur Drive. L'archive
 * (env.donnees) reste en français, et env.donnees_en continue d'être produit
 * par traduireDuJour à 11h, une fois l'analyse du jour faite.
 *
 * En cas d'échec de la traduction, synthetiserBrief envoie le mail en
 * français, comme avant : le brief ne doit jamais sauter pour ça.
 */

// 'en' : mail en anglais. 'fr' : retour au mail français d'origine.
const LANGUE_MAIL = 'en';

const MOIS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
                 'August', 'September', 'October', 'November', 'December'];
const JOURS_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** « Sunday 1 November 2026 », indépendant de la langue du compte. */
function dateLongueEn_(dateRef) {
  const a = Number(Utilities.formatDate(dateRef, FUSEAU, 'yyyy'));
  const m = Number(Utilities.formatDate(dateRef, FUSEAU, 'M')) - 1;
  const j = Number(Utilities.formatDate(dateRef, FUSEAU, 'd'));
  const js = Number(Utilities.formatDate(dateRef, FUSEAU, 'u')) % 7;   // 1 = lundi … 7 = dimanche
  return JOURS_EN[js] + ' ' + j + ' ' + MOIS_EN[m] + ' ' + a;
}

/**
 * Traduit accroche, thèmes, points et « à surveiller ».
 * Renvoie un objet de même forme que le brief, ou null si l'appel échoue.
 * Tout élément manquant dans la réponse garde sa valeur française.
 */
function traduireMail_(data, budgetMs) {
  const charge = {
    accroche: data.accroche || '',
    themes: (data.themes || []).map(function (th, i) {
      return {
        i: i,
        nom: th.nom || '',
        points: (th.points || []).map(function (p, k) {
          return { i: k, titre: p.titre || '', detail: p.detail || '' };
        })
      };
    }),
    surveiller: (data.surveiller || []).map(function (s, i) {
      return { i: i, texte: s };
    })
  };

  const consigne =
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

  const schema = {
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
      surveiller: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: { i: { type: 'INTEGER' }, texte: { type: 'STRING' } },
          required: ['i', 'texte']
        }
      }
    },
    required: ['accroche', 'themes']
  };

  const brut = appelGemini(consigne, MODELE_SYNTHESE, schema, budgetMs);
  if (!brut || !brut.trim()) return null;

  const texte = brut.replace(/```json/gi, '').replace(/```/g, '').trim();
  let trad;
  try {
    trad = JSON.parse(texte);
  } catch (e) {
    try {
      trad = JSON.parse(reparerJson(texte));
      Logger.log('Traduction du mail — JSON tronqué, réparé partiellement.');
    } catch (e2) {
      Logger.log('Traduction du mail — JSON illisible : ' + e2);
      return null;
    }
  }
  if (!trad || !(trad.themes || []).length) return null;

  // Recollage par indice : ce qui manque reste en français.
  const parIndice = function (liste) {
    const m = {};
    (liste || []).forEach(function (x) { if (x && x.i != null) m[x.i] = x; });
    return m;
  };
  const mTh = parIndice(trad.themes);
  const mSv = parIndice(trad.surveiller);

  return {
    accroche: trad.accroche || data.accroche || '',
    themes: (data.themes || []).map(function (th, i) {
      const tt = mTh[i] || {};
      const mPt = parIndice(tt.points);
      return {
        nom: tt.nom || th.nom,
        points: (th.points || []).map(function (p, k) {
          const tp = mPt[k] || {};
          return {
            titre: tp.titre || p.titre,
            detail: tp.detail || p.detail,
            sources: p.sources || []
          };
        })
      };
    }),
    surveiller: (data.surveiller || []).map(function (s, i) {
      return (mSv[i] && mSv[i].texte) || s;
    })
  };
}

/** Même mise en page que construireHtml (Code.gs), libellés en anglais. */
function construireHtmlEn_(d, mails, dateRef) {
  let h = '';

  h += '<div style="background:' + C_FOND + ';padding:24px 12px;font-family:' +
       "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif" + ';">';
  h += '<div style="max-width:680px;margin:0 auto;background:' + C_CARTE +
       ';border-radius:10px;overflow:hidden;border:1px solid ' + C_BORD + ';">';

  h += '<div style="background:' + C_ENTETE + ';padding:26px 30px;">' +
       '<div style="color:#8fa3c4;font-size:11px;letter-spacing:2px;text-transform:uppercase;">' +
       echapper(dateLongueEn_(dateRef)) + '</div>' +
       '<div style="color:#ffffff;font-size:26px;font-weight:700;margin-top:6px;">Morning Brief</div>' +
       '<div style="color:#c3cfe2;font-size:14px;margin-top:10px;line-height:1.5;">' +
       echapper(d.accroche || '') + '</div>' +
       '<div style="margin-top:18px;"><a href="' + URL_SITE + '" ' +
       'style="display:inline-block;background:' + C_ACCENT + ';color:#ffffff;font-size:13px;' +
       'font-weight:600;text-decoration:none;padding:10px 18px;border-radius:6px;">' +
       'Archives and trends &rarr;</a></div></div>';

  if (d.themes && d.themes.length) {
    h += '<div style="padding:16px 30px;background:#fbfcfd;border-bottom:1px solid ' + C_BORD + ';">';
    d.themes.forEach(function (th, i) {
      h += '<span style="display:inline-block;background:#eef1f6;color:' + C_ENTETE +
           ';font-size:12px;font-weight:600;padding:5px 11px;border-radius:20px;margin:3px 6px 3px 0;">' +
           (i + 1) + '. ' + echapper(th.nom) + '</span>';
    });
    h += '</div>';
  }

  (d.themes || []).forEach(function (th, i) {
    h += '<div style="padding:26px 30px 6px 30px;">';
    h += '<div style="border-left:4px solid ' + C_ACCENT + ';padding-left:12px;margin-bottom:16px;">' +
         '<span style="color:' + C_ACCENT + ';font-size:12px;font-weight:700;">' +
         (i + 1 < 10 ? '0' : '') + (i + 1) + '</span>' +
         '<div style="color:' + C_ENTETE + ';font-size:19px;font-weight:700;">' +
         echapper(th.nom) + '</div></div>';

    (th.points || []).forEach(function (p) {
      h += '<div style="margin-bottom:16px;padding-bottom:16px;border-bottom:1px solid #f0f2f5;">' +
           '<div style="color:' + C_TEXTE + ';font-size:15px;font-weight:600;margin-bottom:5px;">' +
           echapper(p.titre) + '</div>' +
           '<div style="color:#374151;font-size:14px;line-height:1.65;">' +
           echapper(p.detail) + '</div>';
      if (p.sources && p.sources.length) {
        h += '<div style="margin-top:7px;">';
        p.sources.forEach(function (s) {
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
         'text-transform:uppercase;margin-bottom:10px;">What to watch</div>';
    d.surveiller.forEach(function (s) {
      h += '<div style="color:#5c4200;font-size:14px;line-height:1.6;margin-bottom:7px;">' +
           '&bull;&nbsp; ' + echapper(s) + '</div>';
    });
    h += '</div>';
  }

  h += '<div style="background:#fbfcfd;border-top:1px solid ' + C_BORD + ';padding:20px 30px;">' +
       '<div style="color:' + C_GRIS + ';font-size:11px;font-weight:700;letter-spacing:1px;' +
       'text-transform:uppercase;margin-bottom:10px;">' + mails.length +
       ' newsletters reviewed</div>';
  mails.forEach(function (m) {
    h += '<div style="font-size:13px;line-height:1.6;margin-bottom:3px;">' +
         '<a href="' + m.lien + '" style="color:' + C_ENTETE + ';text-decoration:none;">' +
         echapper(m.nomSource) + '</a>' +
         '<span style="color:#9ca3af;"> — ' + echapper(m.sujet) + '</span></div>';
  });
  h += '</div>';

  h += '</div><div style="text-align:center;color:#9ca3af;font-size:11px;margin-top:14px;">' +
       'Automatically generated &middot; <a href="' + URL_SITE +
       '" style="color:#9ca3af;">browse the archives</a></div></div>';
  return h;
}

/** Version texte brut, pour les messageries qui n'affichent pas le HTML. */
function texteBriefEn_(d) {
  const lignes = ['MORNING BRIEF', '', d.accroche || '', ''];
  (d.themes || []).forEach(function (th, i) {
    lignes.push((i + 1) + '. ' + th.nom.toUpperCase());
    (th.points || []).forEach(function (p) {
      lignes.push('- ' + p.titre);
      lignes.push('  ' + p.detail);
    });
    lignes.push('');
  });
  if ((d.surveiller || []).length) {
    lignes.push('WHAT TO WATCH');
    d.surveiller.forEach(function (s) { lignes.push('- ' + s); });
  }
  return lignes.join('\n');
}
