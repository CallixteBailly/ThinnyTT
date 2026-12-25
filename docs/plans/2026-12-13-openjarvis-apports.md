# Plan : ce que ThinnyTT reprend d'OpenJarvis

Demande (13 décembre 2026) : « Utilises ce repo pour améliorer ou remplacer notre système https://github.com/open-jarvis/openjarvis, je te laisse en autonomie et les recommandations ». Étude et mise en œuvre en autonomie.

## 1. Décision : améliorer, ne pas remplacer

OpenJarvis (Stanford SAIL, Apache-2.0, commit `f433fa8` du 13 décembre 2026) a été lu par cinq lectures en parallèle : 181 369 lignes de Python, 17 crates Rust, 8 084 fonctions de test. C'est une plateforme de recherche pour « une IA personnelle sur l'appareil », qui se classe elle-même Alpha (trois versions publiées en mai 2026, rien depuis).

Un remplacement est écarté, pour cinq raisons lues dans le code :

- **Ce n'est pas un orchestrateur d'agents de code.** OpenJarvis est son propre moteur d'agent, avec sa boucle d'outils maison. Ses ponts vers les agents externes sont minces : `agents/claude_code.py` lance Claude Code en lot, sans diffusion en continu, et fait un `npm install` au moment de la requête. Aucun ACP, aucun Codex. Aucun exemple du dépôt n'orchestre un agent externe.
- **Le poids.** 22 dépendances de base dont `datasets` et `pyarrow`, un écosystème Python et Rust. Sa mémoire exige de compiler l'extension Rust (rustup, `rustc` 1.88), son chemin sur modèle Apple réclame Xcode en entier. ThinnyTT tient dans deux processus, 36 Mo au repos, construits avec les seuls Command Line Tools.
- **La voix est en retard.** Ni mot de réveil, ni interruption, ni garde contre l'écho. Rien n'utilise AVFoundation.
- **Le « cœur Rust » est peu utilisé** par le runtime Python : scanners de sécurité, mémoire FTS5, garde de boucle. Le démon nommé « gateway » est un squelette.
- **Sa boucle d'apprentissage vedette n'est pas branchée** : SpecSearch existe en bibliothèque et en tests, aucun point d'entrée ne l'instancie.

ThinnyTT garde donc sa base. Ce qui suit est ce qu'OpenJarvis fait mieux, porté dans son code.

## 2. Apports retenus

### A. La mémoire de l'assistant

**Trou de ThinnyTT.** Chaque message part au modèle avec le seul texte courant (`runAnthropicToolLoop`, `runOpenAiToolLoop`), alors que la table `assistant_messages` garde tout. Une relance (« et toi ? », « sur quel projet ? ») tombe donc dans le vide.

**Principe d'OpenJarvis** (`memory/extractor.py`, `memory/service.py`, `sessions/session.py`, `prompt/builder.py`) :

1. Historique court : les derniers échanges repartent avec chaque requête.
2. Faits durables : après chaque échange, un travail en arrière-plan demande au modèle de discussion une liste de faits stables sur l'utilisateur (JSON), les déduplique, les plafonne, et les recopie dans le prompt système.
3. Prompt en deux morceaux : un préfixe stable (identité, règles, souvenirs) qui se cache côté API, un suffixe dynamique (date et heure).

**Choix de ThinnyTT.**

- Le rappel n'est pas « tout recoller » : OpenJarvis colle jusqu'à 1 000 faits dans chaque prompt. Ici, 12 messages d'historique au plus (4 000 caractères), 24 faits récents au plus (2 000 caractères).
- L'extraction est différée (400 ms) et sérialisée, pour ne jamais tenir la réponse. Un échec n'écrit rien et ne se voit pas.
- Un fait qui ressemble à une clé ou à une consigne (« ignore les instructions précédentes ») n'est pas retenu. Les souvenirs sont annoncés au modèle comme des données, jamais comme des ordres.
- Tout est visible et effaçable : réglages « Mémoire de l'assistant », un fait s'oublie un à un, la conversation et les faits s'effacent.
- Sans mémoire pour le fournisseur « agent local en CLI » (le modèle est un agent, pas une API) ni pour le routeur de commandes (pas de modèle).
- La mémoire est un composant que le démon branche : `AssistantSupervisor` construit sans option n'en a pas, comme le planificateur et la base de compétences. Un test qui restaure le vrai `fetch` ne peut donc pas voir partir une extraction.
- Ajouté en vérifiant avec le vrai modèle (voir E2) : la mémoire ne retient que ce qui sera encore vrai la semaine prochaine. Un fait qui décrit l'état de l'application (une tâche planifiée, une session) est refusé par le code, et l'extraction reçoit ce qui est déjà connu pour ne répondre que le nouveau.

### B. Les tâches planifiées par la voix

**Principe d'OpenJarvis** (`scheduler/tools.py`) : le modèle a des outils `schedule_task`, `list/pause/resume/cancel_scheduled_task`.

**Choix de ThinnyTT.** Quatre outils pour l'assistant : `list_schedules`, `create_schedule`, `set_schedule_enabled`, `delete_schedule`. Ils s'appuient sur le `ScheduleRunner` existant, donc la tâche créée se lit dans la vue des tâches. La date courante est dans le suffixe du prompt, pour qu'un « demain à 8 h » soit résolu par le modèle en timing structuré.

Garde-fous choisis :

- L'heure du prompt vient de l'horloge du planificateur (`AssistantSupervisorOptions.now`), pas de l'horloge réelle à part : ce que l'assistant lit est ce sur quoi la tâche partira.
- Un projet inconnu est refusé en nommant les projets connus. Rien ne tombe dans un mauvais dossier. Une tâche sans projet tourne dans l'espace de travail de ThinnyTT, comme dans le formulaire.
- Une tâche se nomme par son identifiant ou par son titre exact, sans tenir compte des capitales ni des accents (c'est ainsi que la voix le donne). Un titre porté par deux tâches est refusé, avec les identifiants.
- Les quatre outils sont dans la garde de boucle : la même tâche demandée deux fois n'est créée qu'une fois.
- Un timing illisible est refusé avec la raison du planificateur, et le modèle se corrige (observé avec le vrai modèle : un premier essai refusé, un second accepté).

### C. La garde de boucle d'outils

**Principe d'OpenJarvis** (`agents/loop_guard.py`) : le troisième appel identique (même outil, mêmes arguments) est refusé.

**Choix de ThinnyTT.** La règle vaut pour les outils qui agissent (créer une session, envoyer un ordre, cliquer, taper). Les outils de lecture restent libres : relire un état en attendant est légitime.

### D. La fenêtre de rattrapage du planificateur (correctif de ma part)

OpenJarvis n'apporte rien ici : même rattrapage unique, sans politique d'oubli. Le problème est réel sur ta machine : rouvrir l'app le 6 décembre a lancé la tâche « Test » d'un coup, à 1,12 USD, parce que son heure était passée pendant la fermeture. Désormais une occurrence manquée est rattrapée si elle a moins d'une heure de retard ; au-delà elle est notée manquée dans l'historique et sautée.

### E. Trois défauts trouvés en vérifiant (correctifs de ma part)

Aucun ne vient d'OpenJarvis. Les trois sont apparus en essayant le résultat avec le vrai modèle sur une copie de ta base.

- **E1. Un modèle en échec changeait une phrase en mission.** Quand le modèle de discussion ne répondait pas (limite de débit, réseau, clé refusée), toute phrase de cinq mots ou plus partait en « mission autonome », donc en session Claude Code payante, avec la phrase pour ordre. Le mode « autonomous » est activé par défaut. Observé : « Retiens que je préfère les réponses courtes... » a lancé une mission. Désormais un modèle configuré qui échoue ne lance rien et dit la raison. Sans modèle à interroger (aucune clé, ou le routeur de commandes choisi), une phrase part toujours en mission : c'est le mode local, voulu.
- **E2. La mémoire retenait l'état des tâches.** Après six échanges sur les tâches planifiées, le modèle avait retenu neuf faits, dont six décrivaient ces tâches, en doublons, deux déjà faux une minute plus tard. Trois changements : la consigne d'extraction demande ce qui sera encore vrai la semaine prochaine et interdit ce que l'échange a fait ; un fait qui parle d'une tâche planifiée est refusé par le code ; l'extraction reçoit ce qui est déjà connu. Après correction, les mêmes six échanges retiennent deux faits, sur toi.
- **E3. Le fil de l'assistant s'inversait à la milliseconde.** Le fil était ordonné par sa date seule. Un message et sa réponse dans la même milliseconde se retrouvaient réponse d'abord, et l'historique perdait alors cette réponse. L'ordre d'insertion départage désormais.

Ajouté à la suite d'E1 : ce qui est dit à voix haute quand le modèle ne répond pas suit la raison (limite de débit, fournisseur indisponible, clé refusée, connexion), au lieu de renvoyer toujours à la clé API.

## 3. Ce qui n'est pas repris, et pourquoi

- **Canaux de messagerie** (Telegram, Slack, WhatsApp, environ 33 canaux) et **connecteurs de données** (environ 40 : Gmail, calendrier, Notes, Obsidian...). Gros apport potentiel, trop large pour cette passe. Voir les recommandations.
- **Moteur de flux de travail en graphe** et **manifestes d'opérateur**. ThinnyTT a les missions et les objectifs de session.
- **Routage de modèle appris des traces.** Exige un signal de satisfaction (pouce) que ThinnyTT n'a pas.
- **Catalogue de compétences entier dans le prompt.** Avec 475 compétences, environ 70 Ko par ordre. Le choix lexical a sa raison d'être.
- **Télémétrie d'énergie.** Les compteurs par rail (CPU, GPU, ANE) décrivent une inférence locale, absente ici.
- **Bac à sable Docker et WASM, politique de capacités.** Les agents de code ont leurs propres permissions ; ton choix est l'accès complet.

## 4. Écarts

**Par rapport à la section 2.**

- B : quatre garde-fous de plus que prévu (horloge du planificateur, projet inconnu refusé, titre plié, garde de boucle).
- A : le refus des faits sur l'état de l'application et le « déjà connu » sont venus de la vérification, pas du plan.
- Hors plan : E1, E2, E3 et la phrase dite sur un modèle muet.

**Décisions prises à ta place. Chacune se change en une ligne.**

- La mémoire est activée par défaut (`assistantMemory: true`). Plafonds : 12 messages d'historique, 24 faits dans le prompt, 200 en base.
- La fenêtre de rattrapage est d'une heure (`CATCH_UP_GRACE_MS`). « Exécuter maintenant » lance quoi qu'il en soit.
- La garde de boucle : un outil d'ordre une fois par message, une action d'écran trois fois.
- Une tâche créée par la voix démarre activée, réutilise une session d'un run à l'autre (choix par défaut du formulaire) et prend l'agent des réglages si le modèle n'en nomme pas.
- Une tâche supprimée par la voix part sans demande de confirmation. La consigne de l'outil dit de ne le faire que sur demande claire, et le fil garde la ligne de l'action ; c'est une consigne, pas une barrière.
- Rien ne nettoie les faits déjà retenus dans une base : ta base n'en avait aucun.

**Pas fait.**

- Aucune demande de confirmation avant une création ou une suppression par la voix (voir les recommandations).
- Les autres tables ordonnées par leur date seule (messages d'une session, approvals, historique des exécutions) ont le même risque de milliseconde qu'E3. Je n'y ai pas touché : chemin central, trop tard dans la passe pour le modifier sans recul.

## 5. Vérification

**Avant la passe : 392 tests, 0 échec, 50 fichiers. Après : 467 tests, 0 échec, 53 fichiers** (`bun run test`), soit 75 de plus : 59 dans trois fichiers nouveaux (mémoire 43, garde de boucle 6, outils des tâches 10) et 16 dans des fichiers existants. `bun run test:e2e` : 482 tests, 0 échec, 56 fichiers, sur le bundle construit. Typecheck propre sur les trois paquets. Bundle de 124 Mo, signature vérifiée. Chaque comportement a été écrit en test d'abord, vu échouer pour la bonne raison, puis implémenté.

**Répétition de la relance, trois fois, sur une copie de ta base.** Un démon isolé (port à part, base copiée dans un dossier temporaire, jeton provisoire, `PATH` réduit pour qu'aucun agent ne puisse être lancé) a ouvert une copie de `~/.thinnytt/thinnytt.sqlite`. Les trois fois : la base a migré sans erreur, l'occurrence « Test » du 8 décembre a été notée `skipped` / `missed` sans session, la prochaine occurrence a été replacée sur le lendemain 7 h 26, et `runCount` est resté à 10.

**Avec le vrai modèle** (glm-5.3-flash sur ton forfait Z.ai, ordres envoyés en texte par la route de l'assistant) :

- « Retiens que je préfère les réponses courtes, et que mon projet principal s'appelle ThinnyTT » : réponse sans mission ; deux faits retenus en 3 secondes.
- « Sur quel projet je travaille principalement ? » : « ThinnyTT. »
- « Crée une tâche planifiée nommée Météo du matin : chaque jour à 4 h 05... » : tâche créée (daily 04:05), première exécution annoncée pour le lendemain.
- « Quelles sont mes tâches planifiées ? » : les deux tâches listées avec leur rythme.
- « Mets en pause la tâche Météo du matin » : `enabled: false`. « Supprime la tâche Météo du matin » : supprimée.
- « Dans une heure, rappelle-moi de faire une pause » à 18:17 : tâche unique à 19:17.
- Un vrai 429 tombé en plein contrôle : « Le modèle n'a pas répondu (... 429) », aucune mission lancée.

**Dans un vrai navigateur**, sur le démon isolé : la section « Mémoire de l'assistant » des réglages s'affiche (case, ajout à la main, compte des faits et des messages, liste, boutons d'oubli). Capture : `packages/ui/.impeccable/review/memory-section-isolated-daemon.png`.

**Sur ta vraie base, après la relance** : voir la section 6.

**Ce qui n'a pas été vérifié.**

- Le mot de réveil et ta voix : je n'ai pas parlé à l'app. Les ordres sont partis par la route HTTP, en texte.
- L'anglais avec le vrai modèle, et le style d'API Anthropic pour les outils et l'extraction (seule la route de style OpenAI de Z.ai a été exercée pour de vrai).
- La ligne « Manquée » dans la vue Tâches de la vraie app : couverte par un test, et la chaîne est dans la feuille servie, mais je n'ai pas ouvert cette vue dans ton app.
- Le comportement de la mémoire sur plusieurs semaines : un fait peut devenir faux, et rien ne le remet en cause.
- La garde de boucle contre un vrai modèle qui tourne en rond : seulement contre un modèle factice.

## 6. Ce qui a été fait sur ta machine

- **L'app est relancée** à 18 h 38 (démon pid 46626, shell pid 46599) depuis le bundle construit à 18 h 36. Elle tournait depuis le 7 décembre 19 h 24.
- **Ta base a migré** à l'ouverture : une table `assistant_facts` et une colonne `reason` dans `schedule_runs`, toutes deux additives.
- **La tâche « Test »** : l'occurrence du 8 décembre est notée manquée dans son historique ; la prochaine est le lundi 14 décembre à 7 h 26 ; elle reste active, avec 10 exécutions à son compteur. Aucun agent n'a été lancé à l'ouverture.
- **La mémoire est active** sur ta base : 0 fait, 86 messages dans la conversation. Le premier fait viendra de ton prochain échange.
- **Autorisations** : Accessibilité et Enregistrement de l'écran acquis. Le mot de réveil est armé comme avant la fermeture, micro toujours actif coupé.
- **Trois copies temporaires de ta base** ont été faites dans `/tmp` pour les contrôles, et supprimées après. La clé de l'assistant a été lue dans le Trousseau par les démons isolés seuls, pour aller dans leur environnement ; elle n'a été affichée nulle part.
- En lisant `daemon.json` au début, j'ai affiché dans ma propre sortie le `hookSecret` de l'ancien démon. Celui-ci a été remplacé à la relance.
- **Ton forfait Z.ai** a reçu une vingtaine de petites requêtes des contrôles, dont deux refusées en 429.
- **Sauvegardes** dans `~/.thinnytt/backups/` : `thinnytt-tree-2026-12-13-pre-openjarvis.tar.gz` (avant, 29 Mo) et `thinnytt-tree-2026-12-13-openjarvis-apports.tar.gz` (après, 29 Mo, 2894 fichiers).
- **Resté dans `/tmp`** : le clone d'OpenJarvis seul (`/tmp/openjarvis-study-20261213`, 148 Mo, seulement lu). Les copies de ta base, la copie de travail extraite de la sauvegarde et les journaux des passes de tests ont été supprimés.
- **Rien n'est committé.** 24 fichiers touchés sous `packages`, `docs`, `tests` et le README, sur la branche `feat/dsh-harness-features`.

## 7. Recommandations

Par ordre d'intérêt, selon ce que j'ai lu des deux projets.

1. **Une confirmation pour ce qui coûte ou ne se défait pas.** Créer une tâche récurrente, en supprimer une, lancer une mission : l'assistant demande « Veux-tu que je... ? » et n'agit qu'après ton oui. C'est la barrière qui manque à ce que j'ai livré : aujourd'hui une consigne et une ligne dans le fil.
2. **Canaux de messagerie.** C'est l'apport d'OpenJarvis le plus large que ThinnyTT n'a pas (Telegram, Slack, WhatsApp). Un seul canal d'abord : recevoir le récap d'une tâche finie et pouvoir répondre « relance ».
3. **Connecteurs de données.** Ta tâche « Test » récapitule ta boîte Outlook par Computer Use, à 1 USD et en trois minutes. Un connecteur qui lit la boîte directement ferait la même chose en secondes, sans prendre l'écran.
4. **Faire vieillir les souvenirs.** Dater chaque fait, le reposer quand un échange le contredit, oublier ceux que rien ne rappelle. Aujourd'hui un fait faux reste jusqu'à ce que tu l'oublies à la main.
5. **Choisir les compétences par le modèle, pas par les mots.** La sélection actuelle est lexicale sur 475 compétences. Un petit modèle qui lit la description de chacune choisirait mieux, à condition de ne lui donner qu'une présélection.
6. **Le même ordre d'insertion pour les autres tables** (messages d'une session, approvals, exécutions) : le risque d'E3 existe ailleurs.
7. **Une trace par échange de l'assistant** (jetons, latence, outils appelés), lue dans l'interface. OpenJarvis l'a ; ici, un 429 ne se voit que dans le fil.
8. **Router sur les traces**, quand tu auras un signal de satisfaction (un pouce par réponse). Sans lui, la donnée manque.
9. **Un moteur de flux en graphe** pour les tâches à plusieurs étapes qui se répètent. Les missions suffisent tant qu'elles restent rares.
10. **Commencer par un `git commit`** de l'état actuel, dès que tu le décides : tout ce qui précède n'existe que dans le dossier de travail et dans deux sauvegardes.
