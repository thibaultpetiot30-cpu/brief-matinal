/**
 * etf.gs — Cotations des ETF suivis, pour le bandeau « Mes ETF » du site.
 *
 * Source : API « chart » de Yahoo Finance (sans clé), interrogée en
 * parallèle pour tous les symboles. Les symboles sont au format Yahoo
 * (ceux de l'app Bourse de l'iPhone) : .PA = Euronext Paris, .L = Londres.
 *
 * Résultat mis en cache 2 minutes (CacheService) : tous les visiteurs
 * partagent le même relevé, Yahoo n'est pas sollicité à chaque visite.
 * Les échecs ne sont pas mis en cache, pour pouvoir réessayer.
 *
 * Aucun appel Gemini, aucun déclencheur : appelé à la demande par le
 * site (donc toute modification exige un nouveau déploiement).
 */

/** Liste des ETF suivis, dans l'ordre d'affichage. À modifier ici. */
var ETF_SUIVIS = [
  'CW8.PA',   // Amundi MSCI World
  'ESE.PA',   // BNP Paribas Easy S&P 500
  'CC1U.L',   // Amundi MSCI China Tech
  'ETZ.PA',   // BNP Paribas Easy Stoxx Europe 600
  'PANX.PA',  // Amundi PEA US Tech Screened
  'PAEEM.PA', // Amundi PEA Émergents
  'RS2K.PA',  // Amundi Russell 2000
  'KRW.PA'    // Amundi MSCI Korea
];

var ETF_CACHE_S = 120;   // durée du cache, en secondes
var ETF_POINTS  = 48;    // points gardés pour la mini-courbe

/** Appelée par le site. Renvoie toujours une chaîne JSON. */
function chargerETF(code) {
  try {
    if (!codeOk_(code)) return JSON.stringify({ erreur: 'code', lignes: [] });

    var cache = CacheService.getScriptCache();
    var memo = cache.get('etf_direct');
    if (memo) return memo;

    var requetes = ETF_SUIVIS.map(function (s) {
      return {
        url: 'https://query1.finance.yahoo.com/v8/finance/chart/' +
             encodeURIComponent(s) + '?range=1d&interval=5m',
        muteHttpExceptions: true,
        headers: { 'User-Agent': 'Mozilla/5.0' }
      };
    });
    var reponses = UrlFetchApp.fetchAll(requetes);

    var lignes = [];
    reponses.forEach(function (r, i) {
      try {
        if (r.getResponseCode() !== 200) return;
        var res = JSON.parse(r.getContentText()).chart.result[0];
        var m = res.meta || {};
        var px = Number(m.regularMarketPrice);
        var veille = Number(m.chartPreviousClose || m.previousClose);
        if (!px) return;

        var q = (res.indicators && res.indicators.quote && res.indicators.quote[0]) || {};
        var fermetures = (q.close || []).filter(function (x) { return x !== null && x !== undefined; });

        lignes.push({
          s: ETF_SUIVIS[i],
          nom: m.shortName || m.longName || ETF_SUIVIS[i],
          nomLong: m.longName || m.shortName || '',
          px: px,
          veille: veille || null,
          var: veille ? (px / veille - 1) * 100 : null,
          devise: m.currency || '',
          heure: m.regularMarketTime ? m.regularMarketTime * 1000 : null,
          serie: echantillonETF_(fermetures, ETF_POINTS)
        });
      } catch (e) {
        // Un symbole illisible n'empêche pas les autres de s'afficher.
      }
    });

    var sortie = JSON.stringify({ maj: Date.now(), lignes: lignes });
    if (lignes.length) cache.put('etf_direct', sortie, ETF_CACHE_S);
    return sortie;
  } catch (e) {
    return JSON.stringify({ lignes: [], erreur: String(e) });
  }
}

/** Réduit une série à n points régulièrement espacés (le dernier est gardé). */
function echantillonETF_(serie, n) {
  if (serie.length <= n) return serie.map(arrondirETF_);
  var sortie = [];
  for (var k = 0; k < n; k++) {
    sortie.push(arrondirETF_(serie[Math.round(k * (serie.length - 1) / (n - 1))]));
  }
  return sortie;
}

function arrondirETF_(x) { return Math.round(Number(x) * 1000) / 1000; }

/** À lancer à la main depuis l'éditeur pour vérifier que Yahoo répond. */
function testerETF() {
  CacheService.getScriptCache().remove('etf_direct');
  var d = JSON.parse(chargerETF(PropertiesService.getScriptProperties().getProperty('CODE_ACCES') || ''));
  Logger.log((d.lignes || []).length + ' / ' + ETF_SUIVIS.length + ' ETF lus' +
             (d.erreur ? ' — erreur : ' + d.erreur : ''));
  (d.lignes || []).forEach(function (l) {
    Logger.log(l.s + '  ' + l.px + ' ' + l.devise + '  ' +
               (l.var === null ? '—' : l.var.toFixed(2) + ' %') + '  (' + l.serie.length + ' points)');
  });
}
