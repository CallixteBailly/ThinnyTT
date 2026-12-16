# ThinnyTT

Orchestrateur IA macOS ultra-leger, sans Xcode, avec avatar Slime flottant, pilotage vocal FR/EN hybride et fenetre complete inspiree de T3 Code a la demande.

Pilote **Claude Code**, **ZCode**, **Hermes** et tout agent compatible **ACP (Agent Client Protocol)** depuis un seul poste de commande local, avec un superviseur autonome **Jarvis** qui repond en voix et en texte.

## Architecture

- `packages/shared` : types TypeScript partages, protocole HTTP/WebSocket et machine a etats du Slime.
- `packages/daemon` : control plane local Bun/TypeScript (SQLite WAL, client ACP JSON-RPC 2.0, adaptateurs Claude Code / ZCode / Hermes, auto-decouverte lecture seule, serveur hooks local, superviseur autonome Jarvis FR/EN, pont vocal cloud optionnel).
- `packages/ui` : interface complete T3-like (projets, conversations, console Jarvis voix+texte, diffs git, archives, reglages), chargee a la demande dans `WKWebView`.
- `macos/ThinnyShell` : shell natif macOS en Objective-C ARC compile avec `clang` (Command Line Tools uniquement, zero Xcode) :
  - Slime flottant `NSPanel` transparent toujours visible (tous Spaces / plein ecran) portant les sessions actives et non fermees.
  - Menu bar (`NSStatusItem`) + raccourci clavier global `Option+Space`.
  - Audio et voix natifs Apple (`AVAudioEngine`, `SFSpeechRecognizer` FR/EN, `AVSpeechSynthesizer` avec interruption instantanee) + bascule cloud optionnelle.
  - Micro toujours actif avec mot de réveil (« hello <nom> »), en veille sur l'appareil tant que personne n'appelle.
  - Fenetre principale `WKWebView` creee a l'ouverture et detruite a la fermeture (0 Mo WebKit au repos).

## Prerequis (sans Xcode)

- macOS avec Apple Command Line Tools (`xcode-select --install`, `clang`, `iconutil`, `codesign`)
- [Bun](https://bun.sh) (>= 1.2)
- Au moins un agent local installe (`claude`, `hermes`, et/ou `ZCode.app` + `node`)

## Construction du bundle `.app` (sans Xcode)

```bash
bun install
bash scripts/build-app.sh
open dist/ThinnyTT.app
```

## Fonctionnalites de la console (inspecteur de session)

L'inspecteur ouvre quatre onglets sur la session selectionnee:

- **Transcript** : la conversation (raisonnement, appels d'outils, reponses). La sortie d'un appel d'outil trop longue pour sa carte se lit en entier (« Sortie complète »).
- **Taches** : la liste de taches ecrite par l'agent (`TodoWrite`, ou `TaskCreate` et `TaskUpdate` de Claude Code), le plan propose, les questions posees et les agents invoques.
- **Diff** : les livrables (fichiers modifies, lignes ajoutees et retirees) puis le diff git complet.
- **Contexte** : l'objectif de la session et la consommation remontee par l'agent (jetons d'entree, de sortie, de cache, cout), sans estimation inventee.

**Objectif de session.** Un objectif donne (formulaire de l'onglet Contexte ou commande `/goal <objectif>`) est repropose a l'agent a la fin de chaque tour reussi jusqu'a ce qu'il ecrive `OBJECTIF_ATTEINT` sur une ligne, dans la limite d'un nombre de tours (10 par defaut, relevable de 10 en 10). Pause, reprise et arret restent possibles a tout moment.

**Redémarrage.** Une session que ThinnyTT a lancée et qui tournait quand le démon s'est arrêté (app quittée, relance, plantage) est fermée en échec au démarrage suivant, avec une note dans son transcript : l'agent qui la faisait avancer n'existe plus. Renvoie l'ordre, ou `/retry`. Une tâche planifiée qui réutilise cette session peut ainsi repartir.

**Commandes du compositeur.** Un texte qui commence par `/` est execute par le demon sans tour de modele: `/goal`, `/pause`, `/resume`, `/stop`, `/retry [ordre]`, `/skill <nom>`, `/skill off <nom>`, `/close`, `/archive`, `/help`. Les commandes sont suggerees a la frappe.

**Recherche.** Le champ au-dessus de la liste des sessions cherche dans les titres, resumes et transcripts de toutes les sessions, sans tenir compte des accents.

**Taches planifiees.** L'entree horloge du rail ouvre la liste des ordres envoyes a heure fixe (une fois, a intervalle regulier, chaque jour, chaque semaine), dans une nouvelle session ou toujours la meme, avec l'historique des executions.

**Rattrapage des tâches planifiées.** Une tâche dont l'heure est passée pendant que ThinnyTT était fermé est rattrapée si elle a moins d'une heure de retard. Au-delà, l'exécution est notée « Manquée » dans l'historique, avec l'heure prévue : rien n'est lancé, et le rythme reprend sur l'occurrence suivante. « Exécuter maintenant » lance la tâche quel que soit le retard.

**Tâches planifiées par la voix.** Demande-le à l'assistant : « chaque matin à 7 h 26, résume mes mails », « quelles sont mes tâches ? », « mets en pause la tâche Test », « supprime la tâche Test ». Créer ou supprimer une tâche passe par une proposition : rien ne change avant que tu dises « oui » (en un mot, traité sans modèle, ou au début de ta réponse suivante). La tâche créée est celle du formulaire : elle se lit et se corrige dans la vue des tâches, et le fil de l'assistant garde une ligne « proposée » puis « créée » ou « supprimée ». Le prompt porte la date et l'heure courantes, sur l'horloge du planificateur, pour qu'un « demain à 8 h » soit résolu. Un projet inconnu est refusé en nommant les projets connus ; une tâche sans projet tourne dans l'espace de travail de ThinnyTT. Une tâche se nomme par son identifiant ou par son titre, sans tenir compte des capitales ni des accents ; un titre porté par deux tâches est refusé.

**Tâches sans projet.** Une tâche peut ne viser aucun projet : elle tourne alors dans l'espace de travail de ThinnyTT (`~/.thinnytt/workspace`), et sa session reste groupée sous « Aucun projet ». C'est le choix qui convient à un ordre qui concerne une application plutôt qu'un dossier. Une tâche dont le dossier a disparu le montre dans la liste (« Dossier absent ») au lieu d'échouer seulement au moment de son exécution.

**Computer Use dans les sessions.** Tant que Computer Use est activé dans les réglages, chaque session Claude Code reçoit les outils `computer_*` (ouvrir une application ou une page, lire l'interface, chercher un élément, capturer l'écran, cliquer, taper, taper une touche, faire défiler, lot d'actions) par un serveur MCP que le démon lance et qui lui parle sur un socket local (`~/.thinnytt/computer-use.sock`, réservé à l'utilisateur). L'agent décide lui-même de s'en servir quand l'ordre le demande : une tâche planifiée, un ordre du compositeur ou une session lancée par Jarvis. Chaque action apparaît comme une carte d'outil dans le transcript et dans le fil « Activité Computer Use ». Les actions s'exécutent dans le démon, avec les mêmes gardes que Jarvis : rien quand Computer Use est désactivé, `http`/`https` seulement pour les adresses, aucun identifiant dans une adresse, et jamais de demande de permissions système depuis un appel d'outil. Hermes et ZCode ne reçoivent pas ces outils.

**Tâches planifiées et navigateur.** Une tâche planifiée atteint le web par Computer Use seul. Pour la session de la tâche, nouvelle ou réutilisée, Claude Code est lancé sans les serveurs MCP de navigateur connus (`chrome-devtools`, `playwright`, `puppeteer`, `browserbase`, `browser-use`) : le client les retire de la liste d'outils offerte au modèle, tandis que les autres serveurs MCP de Claude Code restent. L'ordre est précédé d'un mémo qui dit que le web passe par `computer_*`, dans ton Chrome avec tes onglets et tes sessions, et qui interdit de lancer un autre navigateur depuis le shell. La règle vaut pour chaque tour de cette session. Si Computer Use est désactivé, le retrait reste et le transcript le note. ZCode, Hermes et ACP ne peuvent ni recevoir Computer Use ni se voir retirer des outils : le formulaire des tâches le rappelle sous le choix de l'agent.

**Competences.** Les reglages listent les competences lues dans les dossiers `skills` de `.claude`, `.agents` et `.zcode` (projet et dossier personnel), avec leur description.

**Base de compétences.** Le dépôt embarque dix sources de compétences dans `skills/<id>/`, chacune avec sa licence, sa version et son commit figés dans `SOURCE.json` : [ECC](https://github.com/affaan-m/ECC) (293 compétences, MIT), [open-design](https://github.com/nexu-io/open-design) (169, Apache-2.0), [Expo](https://github.com/expo/skills) (10, MIT), [OpenViking](https://github.com/volcengine/OpenViking) (8, Apache-2.0), [archify](https://github.com/tt-a1i/archify) (2, Apache-2.0), [WeKnora](https://github.com/Tencent/WeKnora) (2, MIT), [Vercel](https://github.com/vercel-labs/agent-skills) (4, MIT), [Prisma](https://github.com/prisma/skills) (4, MIT), [rea](https://github.com/morluto/rea) (1, MIT) et [Skills CLI](https://github.com/vercel-labs/skills) (1, MIT), 494 au total. De ces quatre sources ne sont gardés que des guides : sont laissées de côté celles qui téléchargent leurs règles à chaque usage, qui déploient tout le dossier du projet, qui cherchent des jetons dans des fichiers `.env`, qui installent des outils ou des compétences tierces sur la machine, et, pour Expo, celles qui font passer l'agent par `@expo/agent-cli` (un paquet npm non versionné, dont la commande `install` relie aussi des compétences aux agents). Deux compétences EAS restent (soumission en magasin, mise en ligne) : elles conduisent les commandes de ton compte Expo par `eas-cli`. `find-skills` (Skills CLI) sert à chercher une compétence sur skills.sh et à la juger avant de l'installer. À chaque ordre, une présélection lexicale retient jusqu'à 12 candidates proches de la meilleure, puis (si le réglage « Laisser le modèle de l'assistant choisir les compétences » est actif et qu'un modèle est configuré) le modèle de l'assistant en choisit une à trois ; sans modèle, en cas d'échec ou de délai dépassé, l'ordre lexical reste. Les compétences retenues sont annoncées à l'agent en tête du prompt : noms, descriptions et chemin de leur `SKILL.md`. L'agent lit celles qui conviennent et les suit ; l'ordre garde le dernier mot. Une compétence nommée en toutes lettres dans l'ordre passe toujours en tête. Deux compétences de même nom se distinguent par leur source (`frontend-slides` pour ECC, `open-design/frontend-slides` pour open-design). L'aperçu dans le compositeur reste lexical, et le choix final apparaît dans la note « Skills offered » du transcript.

**Porte sur l'appel automatique.** Une source dont l'outil est absent du `PATH` du démon (WeKnora sans `weknora`, OpenViking sans `openviking-server`) reste consultable et épinglable, mais sort de la sélection automatique. Une compétence nommée en toutes lettres ou épinglée part quand même, avec la ligne « Tools not found on this machine » et la consigne de ne rien installer. open-design est optionnelle : sans `od`, ses compétences restent appelées. Les réglages montrent une ligne par source (dépôt, version, nombre, licence, commit, état, commande d'installation, serveur MCP déclaré). `bun scripts/sync-skill-sources.mjs <id> <checkout> [--tag <version>]` remplace une source par celle d'un checkout, `--list` donne les sources connues. Les serveurs MCP des plugins ne sont pas injectés dans les sessions des agents, et aucun de leurs services n'est installé.

La ligne « Compétences » au-dessus du champ d'ordre montre ce qui sera annoncé : une compétence proposée s'écarte pour cet ordre, une compétence s'épingle sur la session (bouton « Épingler » ou `/skill <nom>`) et part alors avec chaque ordre. Dans la session d'un projet, la ligne suit le périmètre du projet (réglages, onglet Projets) : ses compétences seules y sont toujours, sans bouton puisqu'elles se règlent sur le projet, et les compétences proposées n'y sont cherchées que dans les dépôts cochés pour lui. Les réglages montrent les sources, une recherche, et permettent de couper l'appel automatique.

**Inspection d'un projet et rapport d'architecture.** Le troisième onglet d'un projet, « Inspection », rassemble ce que le démon sait de lui : son résumé (chemin, branche git, agent par défaut, dates, dossier présent ou non), toutes ses sessions (agent, statut, coût, dates, les archivées incluses) et ce qu'il travaille avec dans la base de compétences (périmètre ouvert ou restreint, sources prêtes, compétences actives, compétences du dossier du projet). À l'enregistrement d'un nouveau projet, un rapport d'architecture est écrit dans son dossier, à `docs/architecture/REPORT.md` : arborescence, stack détectée (langages, frameworks, outils), entités et relations, deux diagrammes Mermaid (classes, dépendances entre modules) et compétences actives. Le rapport se régénère à la demande (bouton de l'inspection, ou `POST /api/projects/<id>/report`) ; un dossier absent n'est jamais écrit, et l'inspection le dit. Le rapport est un survol du dossier sans modèle : il se lit comme une première approche, pas comme une vérité.

## Voix

- **Une seule lecture.** Chaque réponse est lue une fois : dans l'app, par le shell natif sur l'événement `jarvis.speak` ; dans un navigateur seul, par la page. Le même identifiant de réponse sert aux deux, en sorte que le chemin qui arrive en second ne relit rien.
- **L'assistant ne s'écoute pas.** Le micro reste coupé du début à la fin d'une réponse parlée, et non après sa première phrase : le synthétiseur se dit « silencieux » entre deux phrases d'une même réponse, alors les phrases restant à lire sont comptées. Une réponse interrompue s'arrête avec la phrase en cours. En seconde barrière, le démon ignore un ordre vocal qui répète un morceau d'au moins 24 caractères d'une réponse que l'assistant vient de prononcer, et le dit dans le fil sans le lire à voix haute ; un ordre tapé au clavier passe toujours. Appelé par son nom sans ordre (« hello <nom> », ou le nom seul), l'assistant répond « Oui ? » et n'envoie rien.
- **Nom de l'assistant** (réglages, 24 caractères au plus) : le nom des textes de l'interface, des menus, des prompts et du mot de réveil. « Comment tu t'appelles » est répondu par ce nom, sans modèle.
- **Micro toujours actif** : le micro reste armé entre les ordres, coupé le temps des réponses. Seul, chaque phrase est un ordre. Pendant la veille comme pendant un ordre, le Slime réagit à la voix (anneau et bouche) dès qu'un son assez fort arrive, et reste immobile au repos.
- **Réveiller par « hello <nom> »** (sous « Micro toujours actif ») : rien n'est envoyé avant le mot de réveil. `hello`, `bonjour`, `salut`, `hey` ou `ok` suivi du nom réveille, accents et lettres approchées tolérés ; le nom seul ne réveille pas. Un son confirme le réveil, l'ordre part après 1,8 s de silence, et appelé sans ordre l'assistant répond « Oui ? ». Après une réponse, une relance est acceptée sans mot de réveil pendant 20 s, puis la veille revient. `Option+Space` prend un ordre sans passer par le mot de réveil ; pendant une écoute, il revient en veille sans envoyer.
- **Sur l'appareil ou chez Apple.** La veille utilise le modèle de reconnaissance installé sur le Mac quand il en existe un (sur le Mac de mesure, macOS 26.3.1 : l'anglais `en-US` seul), et rien ne quitte la machine tant que personne n'appelle. L'ordre, lui, est reconnu dans la langue réglée, par les serveurs d'Apple si le modèle de cette langue n'est pas sur l'appareil.
- **Auto-test** : `open "thinnytt://wake-test"` dit « hello <nom> » une fois dans les haut-parleurs et dit si l'assistant s'est réveillé (dans le tiroir et sous le Slime). Le résultat dit aussi quand la veille n'a pas pu démarrer (micro ou reconnaissance vocale refusée), et ce que la veille a reconnu quand elle a entendu autre chose que la phrase.
- **Journal** : `~/.thinnytt/logs/voice.log` garde les changements d'état et les erreurs de la voix, jamais ce que le micro a entendu.
- **Signature et autorisations.** Le script signe l'app à la volée, avec une exigence d'identification fixe (`identifier "com.thinnytt.app"`), pour que macOS reconnaisse l'app d'une construction à l'autre et ne redemande pas ses autorisations (Microphone, Reconnaissance vocale, Accessibilité, Enregistrement de l'écran). La première construction signée ainsi les demande une dernière fois, dans Réglages Système, Confidentialité et sécurité ; vérifié sur le Mac de mesure, où deux constructions suivantes n'ont rien redemandé. `THINNY_CODESIGN_IDENTITY="<certificat>"` signe avec un certificat du trousseau à la place : identité plus forte, puisque l'exigence porte alors sur le certificat.

## Developpement local

```bash
bun install
bun test
bash scripts/dev.sh
```

## Discuter avec l'assistant

Sans modèle derrière lui, l'assistant ne discute pas : il répond qu'aucun modèle n'est configuré et ne traite que des commandes. Pour lui donner un modèle, enregistre une clé API dans les Réglages (champ « Clé API de l'assistant », sous le fournisseur). La clé va dans le Trousseau macOS ; le démon la lit à son démarrage, ne la montre jamais et ne la transmet pas aux agents qu'il lance. Une variable d'environnement (`JARVIS_LLM_API_KEY`, `ZAI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`) donnée au lancement sert avant. Sans URL API, la clé enregistrée et une clé `ZAI_API_KEY` vont au forfait coding de Z.ai ; une URL API désigne un autre fournisseur. Quand le modèle ne répond pas, l'assistant le dit avec la raison au lieu de réciter ses commandes, et ne lance rien : une phrase dite pendant une panne du modèle, une limite de débit ou une clé refusée ne devient pas une mission d'agent. Sans modèle à interroger (aucune clé, ou le routeur de commandes choisi), une phrase d'au moins cinq mots qui n'est pas une commande connue propose une mission autonome d'une étape et attend un « oui » (les ordres explicites « mission autonome : … » restent directs).

**Confirmation avant d'agir.** Créer une tâche planifiée, en supprimer une ou lancer une mission depuis une phrase ordinaire passe par une proposition gardée deux minutes en mémoire. L'accord est lu uniquement dans le message de l'utilisateur (jamais sur l'initiative du modèle) : un « oui » ou « non » nu exécute ou abandonne sur-le-champ sans rappeler le modèle.

**Mémoire de l'assistant.** L'assistant relit les derniers échanges de la conversation (12 messages au plus), donc une relance (« et toi ? », « sur quel projet ? ») trouve son sens. Après une réponse, sans la faire attendre, il met à jour ce qu'il retient à ton sujet : il ajoute les faits nouveaux (`add`), re-date ceux que l'échange confirme (`seen`) et retire ceux que l'échange contredit (`forget`, cinq au plus par échange). 24 faits au plus vont dans le prompt, 200 au plus restent en base. Un fait lu en conversation et non revu depuis 90 jours est oublié automatiquement avant de répondre ; un fait écrit à la main n'est jamais oublié ni re-daté par le modèle. Un texte qui ressemble à une clé, à un mot de passe ou à une consigne n'est jamais retenu, et les souvenirs sont donnés au modèle comme des données, jamais comme des ordres. Les réglages « Mémoire de l'assistant » montrent chaque fait avec ses dates (« su depuis le … », « revu le … »), distinguent ceux écrits à la main, et permettent d'en garder un, d'en oublier un, d'oublier la conversation ou tout oublier. Mémoire coupée : ni l'historique ni les faits ne partent au modèle, et les faits restent en base jusqu'à ce que tu les oublies. Un échange passé avec l'option « agent local en CLI » n'est pas retenu.

**Répétitions du modèle.** Un outil qui agit (créer une session, envoyer un ordre, créer ou supprimer une tâche) ne s'exécute qu'une fois par message pour les mêmes arguments : au-delà l'appel est refusé et le modèle est prié de répondre avec ce qu'il a. Une action d'écran (une touche, un défilement) peut se répéter trois fois. Les outils qui ne font que lire restent libres, puisque relire un état en attendant est légitime.

## Canal Telegram et connecteur Outlook

**Telegram.** Un bot Telegram (créé via BotFather) se branche dans les Réglages : le jeton va dans le Trousseau macOS (`thinnytt.telegram` / `bot`, ou variable `THINNY_TELEGRAM_BOT_TOKEN`). Le démon interroge `api.telegram.org` par sondage long et ne répond qu'aux conversations explicitement autorisées (une conversation inconnue est ignorée et listée dans les réglages pour autorisation). Si « Envoyer les récaps des tâches planifiées sur Telegram » est coché, le récap d'une tâche planifiée part vers les conversations autorisées à la fin de son tour. Dans le sens entrant, « relance » ou « relance <titre> » relance la tâche sans modèle ; tout autre texte va à l'assistant en mode silencieux (sans lecture vocale sur le Mac) et la réponse revient sur Telegram.

**Outlook (Microsoft Graph), en plus de Computer Use.** Connecteur en lecture seule de la boîte de réception (`Mail.Read`, OAuth 2.0 code d'appareil) qui s'ajoute à Computer Use sans rien lui retirer ni toucher aux tâches planifiées existantes. L'identifiant d'application Microsoft (UUID créé dans ton propre compte Entra, jamais emprunté à un autre outil) va dans le Trousseau (`thinnytt.outlook` / `client`, ou `THINNY_OUTLOOK_CLIENT_ID`). Après connexion dans le navigateur avec le code affiché dans les réglages, le jeton renouvelable reste dans le Trousseau (`thinnytt.outlook` / `refresh`). L'assistant dispose alors de l'outil `read_inbox` (et le démon de `GET /api/connectors/outlook/inbox`) ; si Outlook n'est pas connecté, Computer Use reste disponible.

## Variables d'environnement optionnelles

Voir `.env.example`. Aucune clé n'est requise pour démarrer en mode local (voix Apple Silicon + routeur FR/EN + CLI locaux). Les clés API ne sont lues que depuis les variables d'environnement ou le Trousseau macOS.
