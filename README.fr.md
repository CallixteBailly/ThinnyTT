# ThinnyTT

[English](README.md) | [Français](README.fr.md)

**Une application macOS locale qui pilote et surveille les agents de code par IA depuis un seul endroit, à la voix ou au clavier, en français et en anglais.**

![Discussion avec l'assistant : un ordre donné au clavier, sa session au travail, un accord à donner et une ligne en direct](docs/screenshots/fr/chat.png)

ThinnyTT pilote **Claude Code**, **ZCode**, **Hermes** et tout agent qui parle **ACP**. Il lit les conversations de **Codex**. Il a aussi son propre agent, `thinny`, qui ne demande aucun autre outil installé. Un chibi flottant garde les sessions ouvertes sur le bureau. **L'assistant** répond par texte et à voix haute, et gère les projets, les sessions et les tâches planifiées.

Tout tourne sur le Mac : le démon, la base et les relevés restent locaux. Les modèles, les agents et les connecteurs n'appellent l'extérieur que lorsque vous les configurez.

## Objectifs

ThinnyTT est fait pour une personne qui fait travailler plusieurs agents de code par IA en parallèle sur de nombreux projets locaux, qui travaille autant à la voix qu'au clavier, et qui regarde l'écran par coups d'œil entre deux tâches.

**Le problème.** Chaque agent a son terminal, son relevé et sa façon de poser une question. Quand quatre ou cinq travaillent en même temps, l'état de chacun est éclaté sur autant de fenêtres : l'un attend un accord que personne n'a vu, l'autre a échoué il y a une heure, un troisième a terminé sans le dire.

**Le but.** Piloter tous les agents de la machine depuis un seul endroit : commencer une conversation, la continuer, l'archiver, suivre son avancement et donner des ordres sans quitter l'application où l'on est. ThinnyTT remplit sa mission quand vous savez toujours, en un coup d'œil, ce qui tourne, ce qui attend et ce qui a échoué, et que vous pouvez agir à la voix ou au clavier.

**Sa place.** Un compagnon flottant qui porte les sessions ouvertes, plus un assistant qui répond d'abord à voix haute et aussi par texte. Il se distingue d'un panneau de contrôle dans un navigateur par trois points : il est seulement local, il se pilote à la voix, et il vit sur le bureau.

**Cinq principes guident chaque décision :**

1. **Lisible en un coup d'œil.** L'état de chaque session ouverte se lit en moins d'une seconde, de l'autre bout de la pièce.
2. **La voix et le texte sont égaux.** Tout ce qui se fait à la voix se fait au clavier, et les réponses arrivent dans les deux.
3. **Local et privé.** Tout tourne sur la machine. Les secrets ne viennent que de l'environnement ou du trousseau.
4. **Léger par défaut.** Rien n'est chargé ni animé avant d'être nécessaire.
5. **Des mots simples.** L'interface nomme les choses comme elles sont : session, projet, en cours, en attente, en échec.

## Comment ça marche

| Partie | Ce que c'est | Où |
| --- | --- | --- |
| La coque native | Objective-C et AppKit. La fenêtre, le chibi flottant, la voix, et une `WKWebView` qui contient la console. | `macos/ThinnyShell/` |
| Le démon | Bun et TypeScript. Un serveur HTTP et WebSocket sur `127.0.0.1:47321`, la base SQLite, un adaptateur par agent, le planificateur et l'assistant. | `packages/daemon/` |
| La console | React, servie par le démon et dessinée dans la WebView. | `packages/ui/` |

- La WebView de la console est créée à l'ouverture de la fenêtre et détruite à sa fermeture.
- Les agents sont des outils en ligne de commande, avec leur propre relevé. ThinnyTT les lance et lit leurs fichiers ; il n'écrit rien chez eux.
- Les données vivent sous `~/.thinnytt/` : la base (`thinnytt.sqlite`), le fichier de lien du démon (`daemon.json`, avec son jeton), les compétences et les plugins installés depuis le marketplace, les relevés d'horloge de la voix et le moteur de voix local.
- L'application se construit avec les Command Line Tools seuls, sans Xcode.
- `packages/shared/` contient les types, les contrats HTTP et WebSocket et le registre des chibis, partagés par le démon et la console.

Le [rapport d'architecture du projet](docs/architecture/REPORT.md) décrit en détail ses modules et ses entités.

## Fonctionnalités

Toutes les captures sont de vraies captures de l'application, version 0.1.0. Les vues de la console viennent d'une instance isolée, remplie de trois projets fictifs (`atlas-api`, `lumen-website`, `pulse-mobile`) et de sessions inventées. Le chibi flottant a été capturé sur un bureau et posé sur un fond uni.

### Le compagnon flottant

Un chibi reste sur le bureau et porte les sessions ouvertes : un anneau de points, un par session, coloré selon son état, et le compte de ce qu'il porte. Une ligne au-dessus de lui dit combien de sessions sont actives et ouvertes. Quatorze chibis sont disponibles : cinq dessinés dans le code, cinq packs de sprites peints et quatre dessinés en pixel art, chaque pack avec une animation pour chacun des huit états (au repos, au travail, en réflexion, parle, validation requise, en échec, en veille, à l'écoute). Laissé seul, il remue toutes les 14 à 30 secondes et dit une courte phrase dans une bulle toutes les 26 à 56 secondes et à chaque événement. Il se change depuis son menu ou dans Réglages > Apparence.

<p align="center">
  <img src="docs/screenshots/chibi.png" alt="Le chibi flottant sur le bureau : un anneau de points, un par session, son badge et la ligne qui compte les sessions actives et ouvertes" width="188">
</p>

### L'assistant, à la voix et au clavier

`Option+Espace` démarre une demande vocale. Tapez-la et la demande s'envoie après 1,2 s de silence, ou maintenez la touche et relâchez pour envoyer. Tout ce qui se dit peut se taper dans la discussion. L'assistant répond par texte et à voix haute, en français ou en anglais : demandez ce qui se passe, donnez un ordre dans un projet, créez ou mettez en pause une tâche planifiée, sauvegardez un souvenir. Chaque réponse mène à la session dont elle parle, et un accord peut se donner depuis la discussion.

La voix d'Apple est utilisée par défaut. Un moteur local Qwen3-TTS ou un fournisseur cloud (Groq, OpenAI, ElevenLabs) peut la remplacer. Six horloges sont gardées pour chaque demande vocale, et Réglages > Voix affiche leurs médianes sur les sept derniers jours.

### Les sessions : ce qui tourne, ce qui attend, ce qui a échoué

- **La vue Tâches** liste les sessions au travail, les récentes et les routines planifiées, avec une action par ligne.
- **La page d'une session** montre l'ordre, le raisonnement de l'agent, et chaque appel d'outil avec son entrée, sa sortie et sa durée, plus les onglets Tâches, Diff et Contexte. Un ordre de suivi peut s'envoyer avec des compétences épinglées.
- **Les accords.** Un seul mode d'autorisation pour tous les agents, choisi dans Réglages > Agents ou sous le compositeur. « Tout autoriser », par défaut, ne demande rien. Sous « Me demander », une carte nomme l'outil et la commande avant une action sensible. Autoriser, refuser ou ouvrir la session.
- **Les sous-agents.** Les sous-agents d'une session sont listés sous elle, avec leur type et leur état.
- **La reprise.** Un tour n'est annulé que lorsque son agent n'écrit rien pendant un silence que vous réglez (15 minutes par défaut). Un ordre coupé par la mise en veille, un réseau tombé ou la limite de l'offre repart une fois quand la cause est passée. Une session en échec dit sa cause en mots simples, et Réessayer rejoue son dernier ordre.
- **Les sessions ouvertes ailleurs.** Une session que vous ouvrez dans ZCode ou Codex apparaît dans la console. Une session ZCode au travail montre son relevé, relu toutes les quatre secondes.
- **Les titres.** Quand un agent laisse le début de son premier message comme titre, le modèle de l'assistant en écrit un qui dit l'ouvrage.

![La vue Tâches : les sessions au travail, les récentes, celles qui attendent et les routines planifiées](docs/screenshots/fr/tasks.png)

<details>
<summary>Trois vues d'une session : son relevé, un accord, ses sous-agents</summary>

![Le relevé d'une session : l'ordre, le raisonnement de l'agent et ses appels d'outil avec leur entrée et leur sortie](docs/screenshots/fr/session-transcript.png)

![Une session qui attend un accord : l'outil, la commande, et les boutons Autoriser et Refuser](docs/screenshots/fr/session-approval.png)

![Une session et ses deux sous-agents, l'un terminé et l'autre au travail](docs/screenshots/fr/session-subagents.png)

</details>

### Un rapport quand une tâche finit, la cause quand elle échoue

Quand un ordre se termine, sa session s'ouvre sur un **rapport** écrit pour cet ordre : un titre, ce qui a été fait, des chiffres avant et après, les fichiers changés et une liste de ce qui reste pour vous. Quand elle échoue, la session garde son erreur jusqu'à ce que vous agissiez, dit sa cause et, pour une limite de l'offre, l'heure de son retour.

<details>
<summary>Le rapport d'une tâche terminée et la page d'une tâche en échec</summary>

![Le rapport d'une tâche terminée : un titre, des chiffres, ce qui a changé et une liste de ce qui reste](docs/screenshots/fr/session-report.png)

![Une session en échec : la cause en mots simples, quand l'ordre repart et le bouton Réessayer](docs/screenshots/fr/session-error.png)

</details>

### Les projets

- **Une ligne par projet.** Ajoutez un projet par son dossier, par le panneau des dossiers du Mac, par son chemin, ou en laissant ThinnyTT détecter les dépôts d'un dossier. Chaque projet a son agent par défaut, ses compétences, ses instructions et sa mémoire.
- **Les destinations d'un projet, le Finder et la suppression.** Sur la carte d'un projet, une ligne nomme ce qu'un clic ouvre : ses adresses d'abord, celles gardées sur le projet (sa production, sa recette) puis celles que son dossier déclare, ensuite chaque serveur qui écoute depuis son dossier (`localhost:5173`), et le rapport de ses tâches planifiées. Une adresse et un serveur s'ouvrent dans le navigateur, un rapport dans ThinnyTT. Les adresses gardées se gardent sur la page du projet, sous la barre des serveurs locaux. La vue Projets range les projets par leur activité récente et dit depuis quand chacun attend. Sa carte montre son dossier dans le Finder et le retire de ThinnyTT en deux clics, sans toucher à son dossier ni à ses sessions. Les liens `thinnytt://` d'un projet et d'une page de rapport ouvrent toujours leur page dans l'app, déjà lancée ou non.
- **Les adresses trouvées dans le dossier.** ThinnyTT lit de lui-même ce que le dossier d'un projet déclare comme adresse de production : les clés qui nomment un site dans ses fichiers d'environnement (`PRODUCTION_URL`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_SITE_URL`, `STAGING_URL`...), les `vars` et les routes d'un `wrangler`, un fichier `CNAME`, la configuration des générateurs de sites statiques, la `homepage` d'un `package.json`, les hôtes d'un Compose, et le nom du projet sur Vercel, Firebase, Fly, Heroku ou GitHub Pages. Une adresse locale, une adresse avec identifiants ou une clé, et toute clé qui nomme un service (une API, un webhook, une base) sont écartées. Une adresse déduite du nom d'une plateforme n'est montrée que si la plateforme répond ; une adresse écrite dans un fichier n'est jamais contactée. Ces adresses se lisent, ne se modifient pas : une adresse gardée à la main sur le projet prend la place de celle qui aurait été trouvée au même endroit. Sur la page du projet, la barre « Adresses » dit de quel fichier chacune vient.
- **Le journal** rassemble ce qui a été fait, ce qui tourne et ce qui attend, à partir des sessions, des tâches planifiées et des commits.
- **Le tableau** range les actions en quatre colonnes (à faire, en cours, en revue, fait). Lancer sur une carte démarre une session, et les sessions au travail y sont dessinées.
- **L'onglet Rapport** lit le projet en direct : son arborescence, sa stack, les dépendances entre ses modules, le changelog de sa branche trié par nature, et ses branches avec leur état face à la branche de production. Il écrit et rafraîchit `docs/architecture/REPORT.md` dans le projet.
- **Les serveurs locaux.** Une barre détecte ce qui écoute dans le dossier et propose de le lancer quand rien ne tourne.
- **Le contexte** garde la logique métier, le schéma, les instructions et les modèles du projet, envoyés avec chacun de ses ordres.

![Le journal d'un projet : ce qui est en cours, ce qui attend, ce qui est fait](docs/screenshots/fr/project-journal.png)

<details>
<summary>Le tableau, les branches, le changelog et le rapport d'architecture d'un projet</summary>

![Le tableau d'un projet : quatre colonnes, une carte par action, les sessions au travail dessinées dessus](docs/screenshots/fr/project-actions.png)

![Les branches d'un projet : la branche de production, le formulaire de nouvelle branche, les branches locales avec leur dernier commit](docs/screenshots/fr/project-branches.png)

![Le changelog d'un projet, un commit par ligne avec sa nature](docs/screenshots/fr/project-changelog.png)

![L'onglet Rapport d'un projet : son résumé, les dépendances entre ses modules, sa stack et son arborescence](docs/screenshots/fr/project-report.png)

</details>

### Ce qui part avec un ordre

L'**aperçu d'un ordre** montre, avant que quoi que ce soit tourne, l'étape lue dans l'ordre (`#plan`, `#impl`, `#tests`, `#revue`, `#docs`), le modèle, le spécialiste, les compétences envoyées et la taille de chaque partie du prompt : la mémoire, la logique métier, le schéma, les instructions, les compétences et l'ordre lui-même. Le prompt complet peut se lire.

Les compétences viennent d'une bibliothèque embarquée de 494 compétences issues de dix sources épinglées, des dossiers de chaque projet et de ceux de l'utilisateur. Pour chaque ordre, un rapprochement lexical retient jusqu'à douze candidates ; une compétence s'épingle à une session avec `/skill <nom>` ou depuis la rangée au-dessus du champ.

Chaque projet se configure par son dossier. Quand un dossier annonce un framework que la bibliothèque enseigne (React, Next.js, Remix, Preact, Expo, React Native, ou Prisma 7 et plus), le projet travaille avec les sources générales, les sources de son framework et son guide ; le dossier est lu à l'ajout du projet puis à chaque lancement, et un périmètre réglé à la main n'est jamais touché. Les compétences de ce périmètre sont reliées dans `.agents/skills` et `.claude/skills` du projet, pour que les agents lancés hors de ThinnyTT les lisent aussi ; les liens restent hors du dépôt. L'onglet Compétences et agents dit d'où vient le périmètre et relit le dossier à la demande.

![L'aperçu d'un ordre : l'étape, le modèle, les compétences envoyées et la taille de chaque partie du prompt](docs/screenshots/fr/project-context-preview.png)

<details>
<summary>Le contexte, les compétences et les agents d'un projet</summary>

![L'onglet Contexte d'un projet : sa logique métier, envoyée avec chacun de ses ordres et enregistrée quand on quitte le champ](docs/screenshots/fr/project-context.png)

![Les compétences d'un projet : ses sources, leurs nombres et les compétences épinglées](docs/screenshots/fr/project-skills.png)

![Les agents d'un projet : les agents de code détectés et les spécialistes créés pour lui](docs/screenshots/fr/project-agents.png)

</details>

### Objectifs, tâches planifiées et budget

- **Les objectifs.** `/goal <objectif>` fixe l'objectif d'une session. Après chaque tour réussi, ThinnyTT renvoie l'objectif jusqu'à ce que l'agent écrive `OBJECTIF_ATTEINT` seul sur une ligne, dans des limites de tours, de coût et de temps (10 tours, 5 USD et 120 minutes par défaut) et avec un vérificateur local facultatif.
- **Les tâches planifiées.** Une tâche tourne une fois, à intervalle, chaque jour ou chaque semaine, dans une nouvelle session ou dans une session réutilisée. Une tâche échue pendant que l'application était fermée part à la réouverture si elle a moins d'une heure de retard. L'assistant crée, liste, met en pause et supprime des tâches à la voix ou au clavier.
- **L'activité et le budget.** La dépense du jour et du mois, une prévision pour la fin du mois, le budget restant, une limite mensuelle et un registre de chaque tour avec ses jetons et son coût, exportable en CSV.
- **Les commandes.** `/goal`, `/pause`, `/resume`, `/stop`, `/retry`, `/skill`, `/close`, `/archive` et `/help` fonctionnent dans le champ d'une session.

![Activité et budget : la dépense du mois, sa prévision, un graphique et le registre des tours](docs/screenshots/fr/usage.png)

### La mémoire et les règles

L'assistant garde des souvenirs par domaine (qui vous êtes, vos préférences, vos routines, vos leçons) et par stade (mentionné, appris, confirmé, archivé). Les règles et l'autonomie retiennent ce que vous avez demandé une fois et voulez garder. Les compétences apprises retiennent les procédures qui ont marché. Tout se modifie, s'importe et s'exporte en Markdown.

![Mémoire et règles : quatre souvenirs avec leur domaine, leur stade et leur date](docs/screenshots/fr/memory.png)

### Compétences, inventaire, marketplace, hooks et commandes

- **L'inventaire.** Une page liste chaque compétence, définition de sous-agent, hook, commande, plugin et serveur MCP que déclarent Claude Code, ZCode, Hermes, le dossier partagé des compétences et chaque projet. Elle est en lecture seule, ne lit jamais un bloc d'environnement et masque tout ce qui ressemble à une clé.
- **Les sous-agents et les spécialistes.** Créez une définition de sous-agent, copiez-en une depuis un spécialiste ou importez-la depuis l'inventaire. Jusqu'à 25 définitions actives sont passées à Claude Code. Chaque projet a ses propres spécialistes.
- **Le marketplace.** Cherchez sur skills.sh ou ajoutez un marketplace de plugins. L'aperçu montre la source, la révision épinglée, les fichiers et les résultats de l'analyse avant toute installation.
- **Les hooks et les commandes.** Des règles sur huit types d'événement, avec quatre types d'action et des limites par règle. Les commandes slash personnalisées déploient des gabarits avec `{args}` ou `{1}` à `{9}`.

![L'inventaire : les compétences par source, les définitions de sous-agents, avec une recherche et des filtres](docs/screenshots/fr/settings-inventory.png)

### Les agents, et ce que chacun sait faire

Cinq agents se pilotent : l'agent intégré `thinny`, Claude Code, ZCode, Hermes et tout agent ACP. Codex est en lecture seule.

Chaque adaptateur déclare douze capacités, dessinées en matrice dans Réglages > Agents : trouve les sessions de son propre outil, reprend une session déjà commencée, donne le texte de sa réponse au fil de l'eau, montre son raisonnement, demande avant une action sensible, dit l'usage de son contexte et ses jetons, prend les outils de ThinnyTT, respecte les outils refusés, charge ses propres compétences, lance seule une tâche planifiée, ne demande aucun autre outil installé. Un tiret est une porte fermée, pas une promesse.

L'agent intégré est celui par défaut. Il lit, écrit et modifie des fichiers, liste, cherche et lance des commandes, et à chaque tour il porte le canal du démon : sauvegarder une compétence, un sous-agent ou une commande réutilisable, la mémoire, les projets, les tâches planifiées, certains réglages, et les outils d'écran quand le contrôle du Mac est allumé. Il demande avant de quitter le projet. Il lui faut un modèle, par abonnement ou local.

![La matrice des capacités : douze lignes, une colonne par agent, un point ou un tiret à chaque croisement](docs/screenshots/fr/agents-matrix.png)

<details>
<summary>Les réglages des agents</summary>

![Réglages des agents : agent par défaut, modèle par agent, compactage, silence avant l'annulation d'un tour, reprise d'un ordre coupé, programmes](docs/screenshots/fr/settings-agents.png)

</details>

### La voix, le Mac et le monde extérieur

- **Le contrôle du Mac (Computer Use).** Trois modes : normal, essai (montre la cible et n'envoie rien) et guide (montre, entoure et dessine des flèches sans jamais cliquer). Une série d'actions s'arrête dès que vous reprenez le clavier ou la souris. Un clic sur un élément passe par Accessibilité quand son application est devant, sans déplacer le pointeur.
- **Les raccourcis vocaux.** Un court ordre dit à voix haute (« Descend », « Onglet suivant », « Ouvre Chrome ») s'exécute sans appel de modèle, en français et en anglais, pendant que vous parlez.
- **La préparation.** Réglages > Préparation, `bun run doctor` et `GET /api/readiness` disent ce qui manque (une permission, une clé, l'aide, le lien avec l'app du Mac) et quelle page des Réglages du Mac le corrige.
- **Le décideur.** Quatre jugements courts (est-ce pour moi, est-ce fini, est-ce risqué, le plan est-il périmé) viennent du modèle de l'assistant, avec une règle hors ligne en repli. Une série d'actions s'arrête quand l'écran ne correspond plus à son plan.
- **Les connecteurs.** Discutez par un bot Telegram, lisez une boîte Outlook, envoyez des messages WhatsApp, atteignez Linear, Notion, n8n et Composio, et la passerelle OpenConnector avec 1 788 services et 23 306 actions. Les clés vivent dans le trousseau ou dans un coffre local.
- **ArtCraft.** Les dix-huit applications d'[getartcraft.com](https://getartcraft.com) (PhotoCraft, VectorCraft, DesignCraft, PDFCraft et quatorze autres) ont chacune un pilote, `<app>-cli mcp`, qui parle MCP. ThinnyTT trouve chaque application et son pilote sur le Mac, installe le pilote d'une application à la demande depuis sa version publique (somme vérifiée) et le retire, prête ses outils au chat par quatre outils de découverte et aux sessions de l'agent intégré (cinq applications et 80 outils au plus). Un outil qui modifie demande d'abord : la carte nomme l'application, l'outil, le dossier et l'entrée. Les dossiers qu'un appel peut toucher se nomment dans Réglages > Plugins, sous ArtCraft.
- **Depuis le téléphone.** L'accès par téléphone se choisit : on appaire un appareil avec un code temporaire à six chiffres et on le révoque quand on veut. Nommez un certificat et sa clé dans les mêmes réglages et l'écouteur intégré parle en HTTPS (le téléphone doit faire confiance à ce certificat) ; sans eux, il parle en HTTP simple, gardez-le sur un réseau auquel vous faites confiance. Une commande qui écrit une telle paire est donnée dans [les notes Linux](scripts/linux/README.md) (en anglais). Les notifications push sont éteintes tant que vous ne les allumez pas dans les mêmes réglages : un téléphone relié est alors prévenu quand une session se termine, attend une décision, ou qu'une tâche planifiée échoue. La page du téléphone doit être ouverte en `https:` pour qu'un navigateur les accepte.

### La poche : l'iPhone, le widget et la montre

Le dossier `apple/` tient un client pour la poche : une petite application d'iPhone qui
s'appaire au démon avec les mêmes six chiffres que l'accès par téléphone, une extension
de widget qui dessine le relevé sur l'écran d'accueil de l'iPhone et sur les
complications de l'Apple Watch, et une petite application de montre. Le jeton de
l'appareil vit dans le trousseau ; le téléphone envoie l'appairage à la montre par
WatchConnectivity, et la montre lit le relevé elle-même. Le noyau est compilé et testé
sur le Mac aujourd'hui avec `swiftc`, et les vues sont compilées pour macOS contre les
vrais SwiftUI, WidgetKit et AppIntents, jusqu'à la génération de code ; rien n'est
compilé pour iOS ni pour watchOS. Le projet Xcode est écrit par `xcodegen` depuis
`apple/project.yml` ; sa construction sur un appareil attend Xcode, ce que seul le
propriétaire peut ajouter. Les étapes et l'état de ce qui est vérifié sont dans
[`apple/README.md`](apple/README.md) (en anglais).

Le dossier `android/` tient le même client pour Android, en trois modules Gradle construits
avec le seul JDK et les Command Line Tools. Ce qu'il fait maintenant :

- L'application de téléphone s'appaire par un lien (un QR code et un lien sur la console)
  et porte quatre onglets : le coup d'œil du démon avec les approbations qui attendent, les
  sessions du Mac avec leur transcription et un ordre à envoyer, les tâches planifiées avec
  leurs passages, et l'assistant Thinny.
- Une approbation se répond depuis le téléphone, et depuis la notification elle-même tant
  que l'application reste fermée. Une session qui se termine ou échoue, une approbation qui
  attend et une tâche planifiée qui échoue le disent chacune dans une notification de son
  canal.
- « Surveiller en continu » garde la liaison ouverte écran éteint, sous une notification
  permanente ; les surfaces d'Android suivent : le widget du coup d'œil, la vignette des
  réglages rapides et trois raccourcis.
- Une application autonome pour Wear OS lit les sessions et répond à une approbation du
  poignet.

Le jeton est scellé sous une clé du magasin de clés d'Android. Les suites JVM, le lint et
les deux APK de débogage tournent dans l'intégration continue, et une répétition démarre
des émulateurs pour faire tourner les vraies applications contre le vrai démon. Ce que
fait l'application, ses captures en deux langues de jour et de nuit, et ses limites sont
dans [`android/README.md`](android/README.md) (en anglais).

<p>
  <img src="docs/screenshots/android/fr-day/01-home.png" alt="L'accueil de l'application Android, le coup d'œil et les approbations qui attendent" width="24%">
  <img src="docs/screenshots/android/fr-day/02-sessions.png" alt="Les sessions du Mac dans l'application Android" width="24%">
  <img src="docs/screenshots/android/fr-day/05-tasks.png" alt="Les tâches planifiées dans l'application Android" width="24%">
  <img src="docs/screenshots/android/fr-day/07-assistant.png" alt="L'assistant Thinny dans l'application Android" width="24%">
</p>

### Neuf thèmes

Cinq thèmes sombres (sombre, nuit, ardoise, forêt, prune) et quatre clairs (clair, sépia, glacier, menthe). Auto suit l'apparence du Mac.

![Réglages, Apparence : les neuf thèmes en timbres, les quatorze chibis et les animations](docs/screenshots/fr/settings-appearance.png)

<p>
  <img src="docs/screenshots/fr/chat-light.png" alt="La discussion dans le thème clair" width="49%">
  <img src="docs/screenshots/fr/project-actions-light.png" alt="Le tableau d'un projet dans le thème clair" width="49%">
</p>

La liste complète, avec ses règles et ses limites, est dans [l'inventaire des fonctionnalités](docs/feature-inventory.md) (en anglais).

## Évolutions

La spécification de design porte la date du 1er décembre 2026. Le premier commit porte celle du 13 décembre 2026. Depuis : plus de 250 commits et plus de 40 pull requests, tous fusionnés dans `main`.

| Quand | Ce qui a changé | Où |
| --- | --- | --- |
| 13 décembre | Premier commit : la console, le chibi flottant, l'assistant à la voix et au clavier, les sessions de Claude Code, ZCode et Hermes. Le soir même : la mémoire de l'assistant, les confirmations, Telegram et Outlook. | [6af972e](https://github.com/CallixteBailly/ThinnyTT/commit/6af972e), [0f7f350](https://github.com/CallixteBailly/ThinnyTT/commit/0f7f350) |
| 14 décembre | Les modes Simple et Expert, les services externes (Linear, Notion, n8n, Composio, WhatsApp), le coffre-fort, le navigateur isolé. | [5c2c861](https://github.com/CallixteBailly/ThinnyTT/commit/5c2c861) |
| 15 au 18 décembre | Les projets avec leurs compétences, leurs instructions et leur mémoire. Le journal, l'inspection et le rapport d'architecture d'un projet. Le relevé en direct d'une session au travail dans ZCode. La reprise d'un ordre coupé. Qwen3-TTS comme voix locale. Neuf thèmes de couleur. | [10118dc](https://github.com/CallixteBailly/ThinnyTT/commit/10118dc), [22ceecd](https://github.com/CallixteBailly/ThinnyTT/commit/22ceecd) |
| 19 décembre | OpenConnector et ses 1 788 services. Les sessions au travail sur le tableau d'un projet. La logique métier et le schéma d'un projet. Le mode Expert fermé. Les serveurs locaux d'un projet. La passe de mouvement. Les réglages en colonne de pages. Les logos des services. | [#1](https://github.com/CallixteBailly/ThinnyTT/pull/1) à [#9](https://github.com/CallixteBailly/ThinnyTT/pull/9) |
| 20 décembre | La finition de toute la console : une seule colonne, du monospace pour ce qui se tape ou se copie, aucun emoji. Un titre écrit par le modèle pour chaque session. Les sous-agents reliés à leur session mère. | [#10](https://github.com/CallixteBailly/ThinnyTT/pull/10), [#12](https://github.com/CallixteBailly/ThinnyTT/pull/12) |
| 21 décembre | La console dessinée comme une application du Mac. Les sous-agents lus et rangés sous leur session mère. L'inventaire des outils des agents. Les fournisseurs avec leurs logos et les fournisseurs ajoutés à la main. L'ajout d'un projet depuis la vue Projets. | [#13](https://github.com/CallixteBailly/ThinnyTT/pull/13), [#15](https://github.com/CallixteBailly/ThinnyTT/pull/15), [#16](https://github.com/CallixteBailly/ThinnyTT/pull/16), [#18](https://github.com/CallixteBailly/ThinnyTT/pull/18), [#19](https://github.com/CallixteBailly/ThinnyTT/pull/19) |
| 23 et 24 décembre | Les raccourcis vocaux sans modèle, et l'arrêt d'une série d'actions quand le propriétaire reprend la main. L'adaptateur Codex. Quatorze chibis avec une animation par état. Le guide, l'essai, une voix plus rapide, la page de préparation et le décideur. L'agent intégré et la matrice des capacités. | [#20](https://github.com/CallixteBailly/ThinnyTT/pull/20) à [#28](https://github.com/CallixteBailly/ThinnyTT/pull/28) |
| 25 décembre | L'agent intégré devient celui par défaut et porte le canal du démon à chaque tour. Le chibi vit tout seul : des gestes et des phrases dans une bulle. L'assistant prend le nom de l'application : il s'appelle Thinny, dans l'interface, le code et les documents. | [#29](https://github.com/CallixteBailly/ThinnyTT/pull/29), [#32](https://github.com/CallixteBailly/ThinnyTT/pull/32), [#34](https://github.com/CallixteBailly/ThinnyTT/pull/34) |
| 25 décembre | La poche. Une seule préparation d'un ordre et une seule voie vers le modèle ; les réglages normalisés une fois ; des commandes qui tournent sans zsh ; une CI sur Linux et macOS et une image Docker. Le téléphone parle au Mac en HTTPS et lit le coup d'œil en un appel ; la console devient une app de téléphone sous 640 points ; un widget sur le bureau avec le coup d'œil du démon ; des notifications push sur le téléphone relié, éteintes tant qu'on ne les allume pas ; le projet Apple pour l'iPhone et la montre écrit et vérifié sans Xcode, avec la piste Android et Wear OS. | [#38](https://github.com/CallixteBailly/ThinnyTT/pull/38) à [#44](https://github.com/CallixteBailly/ThinnyTT/pull/44) |
| 26 décembre | La poche sur Android : l'application de téléphone, son widget de l'écran d'accueil, et l'application de montre avec sa tuile et sa complication. Construites, testées et analysées par l'intégration continue ; l'application de téléphone vérifiée sur un émulateur, en anglais et en français. | [#47](https://github.com/CallixteBailly/ThinnyTT/pull/47) |
| 26 décembre | Une revue de design de la console, vue par vue : les boutons d'une ligne de champ à la hauteur de leur champ, les chips d'une routine à 20 px, les flèches du mois carrées, un interligne de 1,2 pour tous les titres et de 1,5 dans les réglages, le titre d'une vue sur le bord de sa colonne dans chaque vue, 16 px sous la barre des sous-onglets d'un projet, le Marketplace au rythme des réglages, et la bulle d'une phrase du chibi tenue dans la colonne des sources. | [#49](https://github.com/CallixteBailly/ThinnyTT/pull/49) |
| 26 décembre | ArtCraft : les dix-huit applications et leurs pilotes. ThinnyTT trouve chaque application et son pilote sur le Mac, installe un pilote depuis sa version publique et le retire, prête les outils d'une application au chat par quatre outils de découverte et aux sessions de l'agent intégré, demande avant un outil qui modifie, et nomme sur une carte l'application, l'outil, le dossier et l'entrée. Un groupe de la page Plugins porte les dix-huit lignes, les dossiers qu'un appel peut toucher et leurs actions. | [#50](https://github.com/CallixteBailly/ThinnyTT/pull/50) |
| 27 décembre | Le mode d'autorisation : un seul réglage pour tous les agents, « Tout autoriser » par défaut, choisi dans Réglages > Agents ou sous le compositeur du chat. Sous « Tout autoriser », plus rien n'est demandé : une demande d'un agent est accordée tout de suite, l'agent intégré tourne sans carte et une session ZCode roule en yolo. Sous « Me demander », la carte reste avant chaque action sensible. La base de compétences de ThinnyTT est lue sans demander dans les deux modes, et la clé d'un autre outil reste refusée sans carte. | [#54](https://github.com/CallixteBailly/ThinnyTT/pull/54) |
| 27 décembre | Les projets par activité, avec leur temps d'inactivité sur chaque carte ; deux actions par carte, Finder et Supprimer en deux clics, sans toucher au dossier ni aux sessions ; et des liens `thinnytt://` pour un projet et pour un rapport, qui ouvrent leur page dans l'app déjà lancée ou non. | [#52](https://github.com/CallixteBailly/ThinnyTT/pull/52) |
| 27 décembre | Les destinations d'un projet : sur sa carte, un clic ouvre un serveur qui écoute depuis son dossier, une adresse gardée sur le projet ou le rapport d'une de ses tâches. Les adresses se gardent sur la page du projet. Le bouton « Copier le lien » s'en va. | [#65](https://github.com/CallixteBailly/ThinnyTT/pull/65) |
| 27 décembre | Les adresses trouvées dans le dossier : ThinnyTT lit de lui-même ce qu'un projet déclare comme adresse de production (fichiers d'environnement, configurations, Vercel, GitHub Pages, Firebase, Fly, Heroku) et les pose sur la carte avant le serveur local. Une adresse déduite d'une plateforme n'est montrée que si la plateforme répond. | [#71](https://github.com/CallixteBailly/ThinnyTT/pull/71) |
| 27 décembre | La configuration d'un projet par son dossier : à l'ajout d'un projet puis à chaque lancement, ThinnyTT lit ce que son dossier déclare (React, Next.js, Remix, Preact, Expo, React Native, Prisma 7 et plus) et règle seul le périmètre du projet ; un périmètre réglé à la main n'est jamais touché. Les compétences de ce périmètre sont reliées dans `.agents/skills` et `.claude/skills` du projet, pour les agents lancés hors de ThinnyTT, et restent hors du dépôt. | [#72](https://github.com/CallixteBailly/ThinnyTT/pull/72) |
| 27 décembre | La liaison avec le Mac, portée dans la poche : l'application Android lit les sessions du démon en direct, envoie un ordre, répond à une approbation depuis le téléphone et depuis une notification, lance et lit les tâches planifiées, parle à l'assistant, et surveille en continu sous sa propre notification ; l'appairage devient un lien, à côté du widget, de la vignette des réglages rapides et de trois raccourcis ; une application Wear OS lit les sessions et répond à une approbation du poignet. Le tout est prouvé sur émulateurs par une répétition qui fait tourner les vraies applications contre le vrai démon, avec les captures avant et après en deux langues, de jour et de nuit. | [feat/link-rehearsal](https://github.com/CallixteBailly/ThinnyTT/tree/feat/link-rehearsal) |

## Feuille de route

Sans dates : le projet avance par rounds, chacun livré, vérifié et fusionné. Ce qui suit vient des pistes ouvertes de chaque round.

**Ensuite**

- La voix : vérifier les rounds du guide et de la voix sur un vrai matériel ; ne plus lire les emoji comme des mots ; empêcher deux réponses de se chevaucher.
- Le contrôle du Mac : une porte de sûreté par type d'action, des volets de vie privée, et la sélection d'une région de l'écran.
- Les projets : lire le rapport d'architecture dans la console, pas seulement son état ; les serveurs locaux pour les ports Docker et les commandes personnalisées.
- Les agents : lire l'état en cours des sessions de Claude Code et d'Hermes ; relier les sous-agents de Claude Code et d'Hermes à leur session mère ; un lecteur de relevé pour Hermes.

**Puis**

- Les tâches planifiées : passer le modèle quand rien n'a changé depuis la dernière exécution ; un docteur planifié ; l'ouverture à la connexion.
- L'usage et le coût de l'agent intégré dans le registre.
- Une couche de découverte des outils à mesure que les serveurs MCP s'accumulent ; les outils de ThinnyTT pour les sessions ZCode.
- Une leçon écrite depuis un échec vers les compétences apprises.
- Le retrait du code de la console Expert.
- La poche : ouvrir `apple/ThinnyTT.xcodeproj` sur une machine avec Xcode, lancer l'application d'iPhone et le widget sur un vrai appareil ; lancer les applications Android sur un vrai téléphone et sur une montre sous Wear OS (sur les émulateurs les surfaces ont tourné, une vraie montre est la main du propriétaire), comme il est dit dans [`android/README.md`](android/README.md).

**Plus tard**

- Un écran à part pour le téléphone ; le Mac comme nœud d'un démon hébergé.
- L'archive Linux lancée et vérifiée sur une vraie machine.
- Codex piloté, et pas seulement lu.
- D'autres chibis.
- Un audit de sécurité indépendant et complet.

## Prérequis

- macOS 13 ou plus récent, avec les Command Line Tools d'Apple (`clang`, `codesign`, `iconutil`). Installez-les avec `xcode-select --install`.
- [Bun](https://bun.sh) 1.2 ou plus récent.
- Aucun agent de code n'est requis : l'agent intégré tourne dès qu'un modèle est configuré dans Réglages > Fournisseurs. Pour piloter un autre outil, installez-le : Claude Code, Hermes, ZCode avec Node.js, ou un agent qui parle ACP.
- Facultatif : les voix locales Qwen3-TTS demandent une puce Apple Silicon, `uv` et environ 10,3 Go libres.

## Construire et lancer

```sh
git clone https://github.com/CallixteBailly/ThinnyTT.git
cd ThinnyTT
bun install
bun run build:app
open dist/ThinnyTT.app
```

La première fois :

1. Accordez les autorisations de macOS demandées par les fonctions que vous utilisez : microphone, reconnaissance vocale, accessibilité, enregistrement de l'écran.
2. Ouvrez Réglages > Préparation : elle liste ce qui manque et la page des Réglages du Mac qui le corrige.
3. Configurez un modèle pour l'assistant dans Réglages > Fournisseurs. Une clé enregistrée ici vit dans le trousseau.
4. Ajoutez un projet dans la vue Projets, puis donnez un premier ordre depuis la discussion, ou avec `Option+Espace`.

Aucune clé d'API n'est nécessaire pour démarrer l'application. Les comptes et les abonnements des agents se configurent chez les agents eux-mêmes.

## Le widget du Mac

L'app embarque une extension WidgetKit : un widget petit et un widget moyen qui montrent le coup d'oeil des sessions.

Pour le placer : clic droit sur le bureau, « Modifier les widgets », cherchez ThinnyTT, puis ajoutez le petit ou le moyen.

Le petit widget montre les trois compteurs (en cours, en attente, échec) et le titre du dernier résultat. Le moyen liste les sessions en cours (quatre au plus, avec leur agent), les mêmes trois compteurs et la prochaine tâche planifiée. Un appui ouvre la console sur cette session. Les mots suivent la langue du système (français ou anglais). L'extension lit un fichier de coup d'oeil que le démon écrit dans son conteneur : il se rafraîchit quand l'état change, et au moins toutes les quinze minutes. Une construction sur une machine sans `swiftc` n'embarque pas l'extension, et la ligne de construction le dit.

## Développement

Installez les dépendances avec `bun install`, puis démarrez le démon et la console dans deux terminaux.

```sh
bun run dev:daemon
```

```sh
bun run dev:ui
```

Vite sert la console sur `http://localhost:5173` et transmet les requêtes API et WebSocket au démon sur le port `47321`.

| Commande | À quoi elle sert |
| --- | --- |
| `bun run typecheck` | Vérifier tous les espaces de travail TypeScript. |
| `bun run test` | Lancer les tests du démon, de shared et de l'interface avec Bun. |
| `bun run build:ui` | Construire la console React. |
| `bun run build:daemon` | Compiler le démon autonome. |
| `bun run build:app` | Construire le bundle de l'application macOS. |
| `bun run test:e2e` | Lancer les tests d'intégration natifs et de bundle, après la construction de l'app. |
| `bun run doctor` | Afficher le rapport de préparation. |
| `bun run agent check <workspace>` | Lancer les vérifications d'un espace de travail (voir [les commandes d'agent](.agents/README.md)). |

Les [recommandations du dépôt](AGENTS.md) tiennent les conventions de code, de tests et de contribution.

## Structure du dépôt

| Chemin | Contenu |
| --- | --- |
| `packages/shared/` | Les types, les contrats HTTP et WebSocket, le registre des chibis avec leurs gestes et leurs états. |
| `packages/daemon/` | Le serveur Bun et TypeScript, la base SQLite, les adaptateurs des agents, le planificateur et l'assistant. |
| `packages/ui/` | La console React, ses composants, ses styles et ses ressources statiques. |
| `macos/ThinnyShell/` | La coque native en Objective-C, le compagnon de bureau, la voix et la `WKWebView` créée à la demande. |
| `macos/ThinnyCUA/` | L'aide native du contrôle du Mac. |
| `apple/` | Le client de la poche pour iOS et watchOS : le noyau testé avec `swiftc`, le projet Xcode décrit par `project.yml`, le widget et l'application de montre. |
| `android/` | Le client de la poche pour Android et Wear OS : le noyau testé sur la JVM, l'application de téléphone et son widget, l'application de montre et sa tuile. |
| `skills/` | Les sources de compétences embarquées, avec leurs licences et leur provenance épinglée. |
| `scripts/` | Les scripts de construction et les outils d'assets. |
| `tests/` | Les tests d'intégration natifs et de bundle. |
| `docs/` | Le guide d'utilisation, l'inventaire des fonctionnalités, le rapport d'architecture, les spécifications de design, les plans et les captures. |

Les constructions générées et les captures locales de revue sont exclues de Git.

## Limites connues

- L'application est faite pour macOS. Le démon et la console tournent aussi sous Linux ou dans un navigateur (voir [les notes Linux](scripts/linux/README.md)), sans le chibi flottant ni le contrôle du Mac ; cette archive n'a pas été vérifiée sur une vraie machine Linux. L'image de conteneur (`scripts/linux/Dockerfile`) embarque `zsh`, `git` et les certificats, et `THINNY_SHELL` désigne le shell d'une machine qui n'en a aucun des usuels.
- Codex est en lecture seule : ThinnyTT montre ses conversations et ne démarre pas de session dedans.
- L'état en cours d'une session ouverte ailleurs n'est lu que pour ZCode. Les adaptateurs de Claude Code et d'Hermes ne lisent aucun état en cours, et Hermes n'a pas de lecteur de relevé.
- La fluidité de la voix dépend des voix installées sur le Mac. Sans voix Premium ou Améliorée, la voix par défaut est celle du système.
- Un lancement par double clic a laissé certaines sessions Claude suspendues. Un lancement depuis un terminal fonctionne. La cause n'est pas identifiée.
- Le projet est jeune et n'a pas eu d'audit de sécurité indépendant et complet. Ses audits automatisés restent sans conclusion pour l'instant. ThinnyTT lance des commandes par des agents et peut piloter le Mac quand le contrôle du Mac est allumé : relisez les accords et les autorisations que vous lui donnez.

## Configuration et documentation

- [Guide d'utilisation](docs/usage.md) (en anglais) : les sessions, les objectifs, la planification, le chibi, les compétences, la voix, la mémoire et les connecteurs.
- [Inventaire des fonctionnalités](docs/feature-inventory.md) (en anglais) : chaque fonctionnalité avec ses règles et ses limites.
- [Rapport d'architecture](docs/architecture/REPORT.md) : les modules et les entités du projet, généré par le démon.
- [Exemple d'environnement](.env.example) : les variables d'environnement facultatives. Les clés d'API se lisent depuis l'environnement ou le trousseau.
- [Présentation du produit](PRODUCT.md) (en anglais) : l'expérience visée et les principes du produit.
- [Référence de design](DESIGN.md) (en anglais) : les décisions de l'interface.
- [Notes Linux](scripts/linux/README.md) (en anglais) : le démon autonome et la console dans un navigateur. Construisez une archive avec `bash scripts/build-linux.sh`.

## Licence

Le code de ThinnyTT est disponible sous la [licence MIT](LICENSE).

Les compétences et composants tiers gardent leur propre licence : voyez les fichiers de licence dans leurs dossiers et les fichiers `SOURCE.json` sous `skills/` pour leurs versions et leur provenance. Les chibis peints sont des sprites de SpriteCanvas et les monstres en pixel art sont de LuizMelo, tous deux sous licence CC0.
