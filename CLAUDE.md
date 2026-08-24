Contexte projet — Brief matinal
Ce que c'est
Système de veille automatisé sur Google Apps Script. Lit les newsletters Gmail (libellé Gumloop), les synthétise via Gemini, envoie un mail quotidien et alimente un site de consultation. Je suis novice : j'ai besoin d'instructions pas à pas avec l'emplacement exact des modifications (fichier + fonction + lignes à chercher), et de blocs de code complets plutôt que de diffs partiels.
Architecture
Code.gs, archivage.gs, calendrier.gs, site.gs, page.html, analyse.gs, sujet.gs, verdicts.gs, contexte.gs, lecture.gs, logos.gs
Règle intouchable : briefMatinal() n'est jamais modifié. Toute nouveauté tourne dans un déclencheur postérieur, sous try/catch.
Déclencheurs
Heure	Fonction	Appels Gemini
7h56	briefMatinal → mail + archive Drive + calendrier	2
8h-9h	analyseQuotidienne → analyserDate puis suivreSujets	4
9h-10h	lectureDuJour	1
Lundi 10h-11h	verdictsHebdo	1/semaine
Modèles : gemini-3.5-flash-lite (extraction, sujets, contexte), gemini-3.6-flash (synthèse, analyse, lecture). Rien le soir : le quota du lendemain matin en dépend.
Propriétés du script
CLE_GEMINI, ID_FEUILLE_INDEX, CODE_ACCES, LOGO_SECRET, LOGO_PUBLIC, CTX_COMPTEUR
Version control
clasp v3 + Node v24 installés, dossier local ~/brief-matinal, dépôt GitHub public brief-matinal. Routine : cd ~/brief-matinal && clasp pull && git add . && git commit -m "…" && git push. L'éditeur Apps Script reste la source de vérité ; clasp push écrase le distant, à n'utiliser que si l'édition se fait en local. Claude Code web agit sur GitHub uniquement → il faut ensuite git pull + clasp push sur le Mac. Le déploiement passe toujours par crayon → Version : nouvelle.
Fonctionnalités
Serveur — convergences et contre-brief (analyse.gs), images Wikimedia avec métadonnées Commons (cache Images, 9 colonnes), anti-répétition de l'image de tête sur 30 jours (ordonnerHero_, herosRecents_), suivi de sujets (onglets Sujets/Mentions, statuts ouvert → dormant 14j → clos 45j), verdicts hebdo, fiches de contexte d'entités à la demande (contexte.gs, cache Contextes, plafond 12/jour), lecture du jour (lecture.gs, cache Lectures, couverture via Open Library puis Google Books), résolution entité → domaine via Logo.dev Search (logos.gs, cache Logos).
Site — bandeau défilant des titres du jour ; bande rouge verticale « À savoir » sur l'image de tête, dépliant description, crédit, date et lien Commons ; encart « Lecture du jour » ; entités soulignées en rouge ouvrant une fiche de contexte ; étiquettes d'entités avec logos ; recherche plein texte ; favoris en cartes dépliables ; compteur d'éditions non lues ; navigation clavier ←/→ entre journées avec encart flottant (IntersectionObserver, délai 250 ms) ; échéances en aperçu (5 max, groupées par horizon, délais relatifs, lien vers le calendrier 18 mois) ; fils suivis ouvrant une fenêtre modale avec frise chronologique groupée par mois et bandeau de 4 statistiques ; recentrage de la colonne de lecture quand le rail s'épuise (.cols.seul, seuils 100/160) ; sommaire collant ; mode sombre ; lecture vocale ; wordmark ASCII animé.
localStorage : bm_mode, bm_code, bm_lus, bm_favs.
Leçons retenues
Espace de noms global partagé entre .gs : ne jamais redéclarer DOSSIER_ARCHIVES, FUSEAU, etc.
L'archive Drive a sa matière sous env.donnees, pas à la racine
Sheets convertit les dates en objets Date : setNumberFormat('@') + normalisation
Un déclencheur horaire passe un objet événement en premier argument — tester typeof x === 'string'
Ne jamais mettre les échecs en cache si on veut pouvoir réessayer
textContent d'un élément contenant une vignette inclut le texte de repli : stocker dans des data-*
429 = quota journalier, abandon après 2 essais ; 5xx = surcharge, réessai légitime
JSON toujours renvoyé en chaîne depuis Apps Script vers le site
overflow-x: hidden sur html ou body casse position: sticky — le poser sur .wrap en overflow-x: clip
Site bloqué sur « Chargement des archives » = SyntaxError, presque toujours une accolade manquante ; ouvrir la console du navigateur pour la ligne
Quand une fonction perd son accolade fermante, tout le code suivant s'y retrouve enfermé
À faire
Vérifier la normalisation des entités (« OpenAI » vs « Open AI », « Nvidia » vs « NVIDIA » — onglet Logos)
Arbitrer la taxonomie (« Science & santé » marginale, 1 occurrence)
Version mobile : débordement horizontal non résolu — la page glisse latéralement sur iPhone. Diagnostic non abouti (console Safari). Correctifs partiels appliqués : .hero-i { overflow: hidden }, .navj { max-width: calc(100vw - 24px) }, filtres et boutons resserrés en dessous de 900px
Vider l'onglet Images (garder la ligne d'en-tête) pour que les métadonnées Commons soient récupérées
Corriger les domaines douteux dans Logos (apollo.de, bitdeer.vip)
Vérifier pourquoi verdictsHebdo a produit ses verdicts un mercredi alors que le déclencheur est réglé le lundi
« Dernier verdict connu » : le site ne montre l'onglet Verdicts que sur la date exacte de génération — remonter à l'archive la plus récente qui en contient
Ensuite (non commencé)
Brief prédictif hebdomadaire (feuille Predictions) · tendances hebdo/mensuelles · angles morts · fichier de statistiques pré-calculé vers 60-90 jours · version MP3 de la lecture vocale · filtre par entité · rail qui se vide en bas de page (arbitrage reporté) · retrait éventuel de la languette latérale « Échéances », redondante depuis l'aperçu.
Point de vigilance : briefMatinal prend déjà 177 s pour 15 newsletters. La limite des 6 minutes sera la première contrainte atteinte si le volume croît ; la parade identifiée est le découpage en plusieurs déclencheurs successifs.

## Version anglaise

Bascule FR/EN par bouton dans la barre. Trois couches :

- **Habillage** : dictionnaire `DICO` dans page.html, indexé sur le texte
  français exact. La fonction `t()` renvoie l'anglais, ou le texte d'origine
  si la clé manque. Les éléments statiques mémorisent leur français dans
  `data-fr` au premier passage (voir `traduireStatique()`).
- **Chaînes composées** : `fr_en(fr, en)` là où le dictionnaire ne peut pas
  indexer (pluriels, nombres interpolés).
- **Contenu** : `traduction.gs`, un appel Gemini par jour à 11h-12h, résultat
  rangé sous `env.donnees_en` dans l'archive Drive. `env.donnees` n'est
  jamais touché.

Règles :
- Les catégories et les noms de thèmes servent de clés (séries temporelles,
  vignettes Wikimedia, suivi de sujets). `nom` et `categorie` restent en
  français dans les données. Les catégories sont traduites à l'affichage
  via `DICO` ; les noms de thèmes ont un champ séparé `nom_en`.
- Le menu `selCat` porte le français en `value`, l'anglais en `textContent`.
- Piège récurrent : `t` est aussi le nom de paramètre de nombreuses boucles
  `forEach(function (t) {...})`. Renommer en `th` avant d'appeler `t()` dedans.
- localStorage : `bm_lang`.
- `rejouerTraductions()` rattrape l'historique, 5 journées par lancement.
- `effacerTraduction(date)` force une retraduction après changement de schéma.