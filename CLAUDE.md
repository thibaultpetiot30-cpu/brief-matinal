## Ce que c'est

Système de veille automatisé sur Google Apps Script. Lit les newsletters
Gmail (libellé Gumloop), les synthétise via Gemini, envoie un mail
quotidien et alimente un site de consultation. Je suis novice : j'ai
besoin d'instructions pas à pas avec l'emplacement exact des
modifications (fichier + fonction + lignes à chercher), et de blocs de
code complets plutôt que de diffs partiels.

Règle intouchable : `briefMatinal()` (Code.gs) n'est jamais modifiée —
elle sert de secours manuel, sans déclencheur. Toute nouveauté tourne
dans son propre déclencheur, sous try/catch.

## Architecture

- **Code.gs** — configuration partagée (`CLE_GEMINI`, `CATEGORIES`,
  modèles), `recupererMails()`, `appelGemini()`, `construireHtml()`,
  `reparerJson()` ; `briefMatinal()` intacte mais sans déclencheur.
- **extraction.gs** — la chaîne du matin, scindée en deux :
  `extraireNewsletters()` (7h50, appelle Gemini newsletter par
  newsletter, garde-temps 4 min 30, écrit `extraits-AAAA-MM-JJ.json`
  sur Drive) puis `synthetiserBrief()` (8h05, synthèse, mail, archive,
  calendrier, supprime le fichier temporaire).
- **archivage.gs** — `DOSSIER_ARCHIVES`, `FUSEAU`, `archiverBrief()`,
  feuille index (« Brief matinal - Index »).
- **calendrier.gs** — `synchroniserEvenements()`, calendrier « Veille »,
  horizon de création 400 jours, dédoublonnage par clé date+intitulé.
- **analyse.gs** — `analyserDate()` (convergences, contre-brief, images
  Wikimedia/Commons) ; `ouvrirIndex_()` — racine partagée du classeur
  index, utilisée par tous les modules à cache.
- **sujet.gs** — `suivreSujets()`, onglets Sujets/Mentions, statuts
  ouvert → dormant (14 j) → clos (45 j), importance mini 3 pour suivre
  un point.
- **verdicts.gs** — `rendreVerdicts()`, réexamine les objections des 7
  derniers jours, écrit dans l'archive du jour d'exécution (pas celle
  du lundi visé).
- **contexte.gs** — `contexteEntite()`, fiches à la demande, cache
  Contextes, plafond 12 fiches neuves par jour (`CTX_COMPTEUR`).
- **lecture.gs** — `lectureDuJour()`, cache Lectures, couverture via
  Open Library puis Google Books, anti-doublon sur les 40 dernières
  lectures.
- **logos.gs** — `chargerLogos()` à la demande depuis le site,
  résolution entité → domaine via Logo.dev Search, cache Logos (les
  échecs y sont aussi stockés, volontairement), plafond 12 entités
  neuves par appel.
- **traduction.gs** — `traduireDuJour()`, un appel Gemini par jour,
  résultat sous `env.donnees_en` ; `rejouerTraductions()` (5
  jours/lancement), `effacerTraduction(date)`.
- **hackernews.gs** — `histoiresDuJour()`, API Firebase Hacker News (pas
  de clé), 50 candidats → recoupement avec les entités du brief du jour
  → 8 retenues ; cache Actus + une ligne meta par jour portant les
  entités sans écho.
- **bourse.gs** — `resoudreTickers()` (entité → action, Gemini, onglet
  Tickers, non-cotées mémorisées sous `'—'`), `coursDuJour()`
  (GOOGLEFINANCE évaluée dans l'onglet brouillon CoursCalcul, historique
  maison dans l'onglet Cours), `chargerCours()` pour le site.
- **etf.gs** — `chargerETF()` à la demande depuis le site : cotations
  des ETF de `ETF_SUIVIS` (symboles Yahoo, ex. `CW8.PA`) via l'API
  chart de Yahoo Finance (sans clé, `UrlFetchApp.fetchAll`), cache
  2 min (CacheService, clé `etf_direct`, échecs non cachés), mini-série
  de 48 points ; `testerETF()` à lancer à la main pour vérifier.
- **pistes.gs** — `pistesDuJour()` : `evaluerPistes_()` (résultats à 7 et
  30 jours, en euros, contre CW8) puis `proposerPistes_()` (3 pistes en
  semaine, liste fermée `PISTES_CATALOGUE` + actions du brief +
  `ETF_SUIVIS`, chaque symbole vérifié sur Yahoo). Onglet Pistes : une
  piste publiée n'est jamais réécrite. Départ = clôture de la séance
  suivant la publication. `chargerPistes()` pour le site. Puis
  `suivrePistes_()` : 100 € fictifs par piste sans revendre, valeur à ce
  jour (3 dernières colonnes de Pistes) et onglet Suivi (une ligne par
  séance, jamais réécrite, jours manqués rattrapés). `chargerSuivi()`.
- **substack.gs** — brief anglais du matin sans sources ni liens, dans un
  second mail à coller dans Substack. `synthetiserBrief()` appelle
  `programmerSubstack_()` après l'envoi, qui crée un déclencheur à usage
  unique (`envoyerSubstack`, 0 Gemini). `SUBSTACK_ACTIF` pour couper.
- **site.gs** — `doGet()`, `apiCharger()`, `chargerSujets()`,
  `codeOk_()`.
- **page.html** — toute l'interface (HTML + CSS + JS), un seul fichier.
- **appsscript.json** — fuseau Europe/Paris, webapp public
  (`executeAs: USER_DEPLOYING`, `access: ANYONE_ANONYMOUS`).

## Déclencheurs

| Heure | Fonction | Appels Gemini |
|---|---|---|
| 7h50 | `extraireNewsletters` | 1 par newsletter (variable — 22 newsletters = 22 appels) |
| 8h05 | `synthetiserBrief` | 1 |
| ~8h30 | `analyseQuotidienne` (`analyserDate` puis `suivreSujets`) | ≤ 4 : convergences, contre-brief, choix d'image (sauté si les deux précédents sont vides), sujets |
| 9h-10h | `lectureDuJour` | 1 (0 si une lecture existe déjà pour la date) |
| 11h-12h | `traduireDuJour` | 1 (0 si déjà traduit) |
| 12h-13h | `histoiresDuJour` | 0 — API Hacker News + lecture de l'archive du jour, pas de Gemini |
| 14h-15h | `resoudreTickers` | 1 (0 si aucune entité neuve) |
| 15h-16h | `pistesDuJour` | 1 en semaine (0 le week-end ou si déjà publiées) |
| 23h-minuit | `coursDuJour` | 0 — GOOGLEFINANCE uniquement |
| Lundi 10h-11h | `verdictsHebdo` | 1/semaine (sauté si < 2 archives dans la fenêtre ou < 3 objections) |

`briefMatinal` n'a pas de déclencheur. `contexteEntite` et
`chargerLogos` ne sont pas sur des déclencheurs horaires : ils tournent
à la demande, appelés par le site.

Modèles : `gemini-3.5-flash-lite` (extraction, contexte) ;
`gemini-3.6-flash` (synthèse, analyse, **sujets**, lecture, verdicts,
traduction). Rien le soir côté Gemini : le quota du lendemain matin en
dépend (`coursDuJour` tourne à 23h, mais sans Gemini).

## Propriétés du script

`CLE_GEMINI`, `ID_FEUILLE_INDEX`, `CODE_ACCES`, `LOGO_SECRET`,
`LOGO_PUBLIC`, `CTX_COMPTEUR`.

## Version control et déploiement

clasp v3 + Node v24 installés, dossier local `~/brief-matinal`, dépôt
GitHub public brief-matinal. Routine : `cd ~/brief-matinal && clasp
pull && git add . && git commit -m "…" && git push`. L'éditeur Apps
Script reste la source de vérité ; `clasp push` écrase le distant, à
n'utiliser que si l'édition se fait en local. Claude Code web agit sur
GitHub uniquement → il faut ensuite `git pull` + `clasp push` sur le
Mac.

`clasp push` seul suffit pour tout module serveur (.gs) : les
déclencheurs exécutent toujours le code Head. Il ne suffit **pas** dès
que `page.html` ou une fonction appelée depuis le site (`site.gs`,
`chargerActus`, `chargerLogos`, `chargerLecture`, `chargerLectures`, `chargerETF`, `chargerPistes`, `chargerSuivi`, `contexteEntite`,
etc.) change : le site tourne sur la version déployée, pas sur le
Head. Dans ce cas, après `clasp push` : crayon → Version : nouvelle,
sinon les visiteurs continuent de voir l'ancienne page.

## Fonctionnalités serveur

Convergences et contre-brief (analyse.gs) ; images Wikimedia avec
métadonnées Commons (cache Images, 9 colonnes, seuls les succès sont
mis en cache) ; anti-répétition de l'image de tête sur 30 jours
(`ordonnerHero_`, `herosRecents_`) ; suivi de sujets (onglets
Sujets/Mentions, statuts ouvert → dormant 14j → clos 45j, le site n'en
retient que les 8 plus actifs) ; verdicts hebdo ; fiches de contexte
d'entités à la demande (cache Contextes, plafond 12/jour) ; lecture du
jour (cache Lectures, couverture via Open Library puis Google Books) ;
résolution entité → domaine via Logo.dev Search (cache Logos, plafond
12 entités neuves par appel) ; version anglaise du brief un appel par
jour (`env.donnees_en`, `env.donnees` jamais touché) ; recoupement
Hacker News (50 candidats, 8 retenus, entités sans écho calculées sur
les 50).

Catégories et noms de thèmes restent en français dans les données : ce
sont des clés (séries temporelles, vignettes Wikimedia, suivi de
sujets, recoupement Hacker News). Les catégories sont traduites à
l'affichage via `DICO` ; les thèmes portent un champ séparé `nom_en`.

## Fonctionnalités site

Bandeau défilant des titres du jour ; bande rouge verticale « À
savoir » sur l'image de tête, dépliant description, crédit, date et
lien Commons ; encart « Lecture du jour » ; entités soulignées en
rouge ouvrant une fiche de contexte ; étiquettes d'entités avec logos ;
recherche plein texte ; favoris en cartes dépliables ; compteur
d'éditions non lues ; navigation clavier ←/→ entre journées avec
encart flottant (IntersectionObserver, rechargement différé de 250 ms) ;
cours des sociétés citées (étiquettes, bloc « Marchés du jour », courbe
dans la fiche de contexte, dernière séance connue à la date du brief) ;
échéances en aperçu (5 max, groupées par horizon, délais relatifs,
lien vers le calendrier — grille de 18 mois glissants côté site, alors
que le serveur ne crée jamais d'événement au-delà de 400 jours,
~13 mois) ; fils suivis ouvrant une fenêtre modale avec frise
chronologique groupée par mois et bandeau de 4 statistiques ; bloc
« Ce qui monte » (Hacker News), masqué sans données, ouvrant au clic
sur son titre une fenêtre modale sur le même modèle que les fils
suivis — section Recoupements (histoire ↔ entité ↔ point du brief,
clic → saute au point via `allerAuTitre()`), Angles morts (histoires
sans recoupement), Sans écho (entités du brief absentes des 50
candidats) ; recentrage de la colonne de lecture quand le rail
s'épuise (`.cols.seul`, seuils 100/160) ; sommaire collant ; mode
sombre ; lecture vocale ; wordmark ASCII animé ; bascule FR/EN
(dictionnaire `DICO` + `t()` pour le texte statique mémorisé dans
`data-fr`, `fr_en(fr, en)` pour les chaînes composées avec
interpolation).

localStorage : `bm_mode`, `bm_code`, `bm_lus`, `bm_favs`, `bm_lang`.

## Leçons retenues

Espace de noms global partagé entre .gs : ne jamais redéclarer
`DOSSIER_ARCHIVES`, `FUSEAU`, etc.
L'archive Drive a sa matière sous `env.donnees`, pas à la racine.
Sheets convertit les dates en objets Date : `setNumberFormat('@')` +
normalisation à la lecture.
Un déclencheur horaire passe un objet événement en premier argument —
tester `typeof x === 'string'`.
Ne jamais mettre les échecs en cache si on veut pouvoir réessayer —
**sauf Logos**, qui les cache exprès sous `'—'` : un domaine mal
résolu ne se corrigera pas tout seul le lendemain, autant ne pas
réinterroger l'API pour rien.
`textContent` d'un élément contenant une vignette inclut le texte de
repli : stocker dans des `data-*`.
429 = quota journalier, abandon après 2 essais ; 5xx = surcharge,
réessai légitime.
JSON toujours renvoyé en chaîne depuis Apps Script vers le site.
`overflow-x: hidden` sur `html` ou `body` casse `position: sticky` —
le poser sur `.wrap` en `overflow-x: clip`.
Site bloqué sur « Chargement des archives » = SyntaxError, presque
toujours une accolade manquante ; ouvrir la console du navigateur pour
la ligne.
Quand une fonction perd son accolade fermante, tout le code suivant
s'y retrouve enfermé.
Piège récurrent : `t` est le nom de la fonction de traduction
**et** le paramètre de nombreuses boucles `forEach(function (t)
{...})`. Renommer en `th` avant d'appeler `t()` dans la boucle.
`clasp push` seul recharge les modules serveur (le Head) mais pas la
page servie au public : toute modification de `page.html` ou d'une
fonction appelée par le site exige en plus un déploiement (crayon →
Version : nouvelle).
Google interdit de lire l'historique GOOGLEFINANCE depuis Apps Script
(#N/A) : seul le cours du moment est lisible, d'où l'historique maison
de l'onglet Cours, daté par `tradetime` et non par le jour du relevé.
Recouper un titre avec une entité par sous-chaîne (`indexOf`) fait
remonter des faux positifs (« IA » trouvé dans « social ») : comparer
par mot entier (bornes `[^a-z0-9]` autour du motif), pas par simple
inclusion.

## À faire

Vérifier la normalisation des entités (« OpenAI » vs « Open AI »,
« Nvidia » vs « NVIDIA » — onglet Logos ; la clé de cache n'est pas
normalisée, contrairement à la comparaison `nomsProches_` utilisée au
moment de la résolution).
Arbitrer la taxonomie (« Science & santé » marginale, 1 occurrence).
Version mobile : débordement horizontal non résolu — la page glisse
latéralement sur iPhone. Diagnostic non abouti (console Safari).
Correctifs partiels toujours en place : `.hero-i { overflow: hidden }`,
`.navj { max-width: calc(100vw - 24px) }`, filtres et boutons
resserrés en dessous de 900px.
Vider l'onglet Images (garder la ligne d'en-tête) pour que les
métadonnées Commons soient récupérées.
Corriger les domaines douteux dans Logos (apollo.de, bitdeer.vip).
Vérifier pourquoi `verdictsHebdo` a produit ses verdicts un mercredi
alors que le déclencheur est réglé le lundi.
« Dernier verdict connu » : `apiCharger` (site.gs) ne lit `verdicts`
que dans l'archive exacte du jour — le site ne montre l'onglet
Verdicts que sur la date exacte de génération. Remonter à l'archive la
plus récente qui en contient.
Le calendrier du site affiche toujours 18 mois glissants, mais le
serveur ne crée jamais d'événement au-delà de 400 jours (~13 mois) :
les derniers mois de la grille sont structurellement vides. Arbitrer
entre allonger l'horizon serveur ou raccourcir l'affichage.
Surveiller le temps d'exécution d'`analyseQuotidienne` (jusqu'à 4
appels Gemini séquentiels + plusieurs requêtes Wikipédia/Commons par
thème) : c'est le prochain candidat à dépasser 6 minutes si le volume
de newsletters continue de croître, sur le modèle de ce qui a motivé
le découpage de `briefMatinal`.

## Ensuite (non commencé)

Brief prédictif hebdomadaire (feuille Predictions) · tendances
hebdo/mensuelles · angles morts · fichier de statistiques pré-calculé
vers 60-90 jours · version MP3 de la lecture vocale · filtre par
entité · rail qui se vide en bas de page (arbitrage reporté) · retrait
éventuel de la languette latérale « Échéances », redondante depuis
l'aperçu.
