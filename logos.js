/*** logos.gs — résolution entité → domaine via Logo.dev, avec cache ***/

/**
 * Résout les entités inconnues et renvoie la table complète au site.
 * Renvoie TOUJOURS une chaîne JSON : { "OpenAI": "openai.com", ... }
 */
function chargerLogos(code, entites) {
  try {
    if (!codeOk_(code)) return JSON.stringify({});

    var table = chargerCacheLogos_();

    // Le site envoie les entités qu'il affiche ; on ne résout que les neuves.
    var liste = [];
    try { liste = JSON.parse(entites || '[]'); } catch (e) {}

    var neuves = liste.filter(function (e) {
      return e && table[e] === undefined;
    }).slice(0, 12);   // plafond par appel : on lisse la charge

    neuves.forEach(function (e) {
      var d = resoudreDomaine_(e);
      enregistrerCacheLogo_(e, d);
      table[e] = d;
      Utilities.sleep(250);
    });

    // Les échecs sont stockés en '—' ; le site n'a pas à les connaître.
    var sortie = {};
    Object.keys(table).forEach(function (k) {
      if (table[k] && table[k] !== '—') sortie[k] = table[k];
    });

    return JSON.stringify({
      cle: PropertiesService.getScriptProperties().getProperty('LOGO_PUBLIC') || '',
      domaines: sortie
    });

  } catch (e) {
    Logger.log('chargerLogos : ' + e);
    return JSON.stringify({ cle: '', domaines: {} });
  }
}

/** Interroge la Search API. Rend '' si aucune correspondance sûre. */
function resoudreDomaine_(nom) {
  try {
    var cle = PropertiesService.getScriptProperties().getProperty('LOGO_SECRET');
    if (!cle) { Logger.log('LOGO_SECRET absente.'); return ''; }

    var url = 'https://api.logo.dev/search?strategy=match&is_profane=false&q=' +
              encodeURIComponent(nom);

    var rep = UrlFetchApp.fetch(url, {
      headers: { Authorization: 'Bearer ' + cle },
      muteHttpExceptions: true
    });

    if (rep.getResponseCode() !== 200) {
      Logger.log('Logo.dev ' + nom + ' : code ' + rep.getResponseCode());
      return '';
    }

    var res = JSON.parse(rep.getContentText());
    if (!res.length || !res[0].domain) return '';

    // Garde-fou : « Jensen Huang » ne doit pas ramener une société homonyme.
    // On n'accepte que si le nom renvoyé ressemble vraiment à la demande.
    if (!nomsProches_(nom, res[0].name)) {
      Logger.log('Logo.dev ' + nom + ' → ' + res[0].name + ' : écarté.');
      return '';
    }

    return res[0].domain;

  } catch (e) {
    Logger.log('resoudreDomaine_ ' + nom + ' : ' + e);
    return '';
  }
}

/** Compare deux noms en ignorant casse, accents, espaces et ponctuation. */
function nomsProches_(a, b) {
  var n = function (s) {
    return String(s || '').toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]/g, '');
  };
  var x = n(a), y = n(b);
  if (!x || !y) return false;
  return x === y || y.indexOf(x) === 0 || x.indexOf(y) === 0;
}

/*** ---------- Cache (onglet « Logos ») ---------- ***/

function feuilleLogos_() {
  var ss = ouvrirIndex_();
  if (!ss) throw new Error('Classeur index introuvable.');
  var f = ss.getSheetByName('Logos');
  if (!f) {
    f = ss.insertSheet('Logos');
    f.appendRow(['entite', 'domaine', 'resolu le']);
    f.setFrozenRows(1);
  }
  return f;
}

function chargerCacheLogos_() {
  var f = feuilleLogos_();
  var table = {};
  if (f.getLastRow() < 2) return table;

  f.getRange(2, 1, f.getLastRow() - 1, 2).getValues().forEach(function (l) {
    var e = String(l[0]).trim();
    if (e) table[e] = String(l[1] || '—');
  });
  return table;
}

function enregistrerCacheLogo_(entite, domaine) {
  feuilleLogos_().appendRow([
    entite,
    domaine || '—',     // mémorise aussi les échecs : on ne réinterroge pas
    Utilities.formatDate(new Date(), FUSEAU, 'yyyy-MM-dd HH:mm')
  ]);
}

/*** ---------- Essais ---------- ***/

function testLogos() {
  ['OpenAI', 'Nvidia', 'PitchBook', 'AWS', 'Jensen Huang'].forEach(function (e) {
    Logger.log(e + ' → ' + (resoudreDomaine_(e) || 'rien'));
  });
}

function testCles() {
  var p = PropertiesService.getScriptProperties();
  Logger.log('PUBLIC : ' + (p.getProperty('LOGO_PUBLIC') || 'ABSENTE'));
  Logger.log('SECRET : ' + (p.getProperty('LOGO_SECRET') ? 'présente' : 'ABSENTE'));
  Logger.log(chargerLogos(p.getProperty('CODE_ACCES'), '["Nvidia","OpenAI"]'));
}