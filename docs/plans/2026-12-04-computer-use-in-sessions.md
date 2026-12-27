# Plan : Computer Use détecté par les agents eux-mêmes

Demande : après l'échec de sa tâche planifiée « Test » (« Recap de me email dans outlook », Claude, chaque jour à 07:26, « The folder of the task no longer exists. »), « ça doit tout seul detecté computer use ». Plan approuvé, mis en œuvre le 4 décembre 2026.

## 1. Diagnostic

- **Le dossier.** La tâche lançait Claude dans `brief-lab`, un dossier temporaire (`/private/tmp/thinny-verify/brief-lab`) laissé par une de mes vérifications de la veille et supprimé depuis. Un second projet mort de la même origine traînait : `work`.
- **Personne n'avait l'écran.** Une tâche planifiée est une session d'agent, et aucune session n'atteignait l'écran : Computer Use n'était accessible que par les ordres courts de l'assistant. L'assistant, sans modèle branché sur cette machine (aucune clé API dans l'environnement du démon), ne peut rien détecter.

## 2. Conception

1. **Des outils partagés** (`computer-use-tools.ts`). Les schémas des 14 outils `computer_*` et la validation « nom d'outil et arguments vers une requête » sortent de `assistant.ts`. L'assistant garde son comportement ; ses lots sont désormais validés étape par étape comme les actions simples.
2. **Un socket local dans le démon** (`computer-use-ipc.ts`). `createDaemonServer` écoute `~/.thinnytt/computer-use.sock` (droits 0600, à côté de la base pour un démon isolé) et exécute ce qui lui arrive via le `ComputerUseService` existant. Les actions tournent donc dans le démon comme celles de l'assistant : mêmes gardes (rien quand c'est désactivé, `http`/`https` seulement, aucun identifiant dans une adresse), même fil « Activité Computer Use », même identité macOS pour les permissions.
3. **Un serveur MCP** (`computer-use-mcp.ts`). Le binaire du démon le lance : `thinny-daemon computer-use-mcp --socket <chemin>`. JSON-RPC 2.0 sur stdio, une ligne par message : `initialize`, `ping`, `tools/list`, `tools/call`. Il ne fait que transmettre au socket.
4. **Claude Code reçoit le serveur** (`adapters/claude.ts`, `orchestrator.ts`). À chaque tour, si Computer Use est activé et que l'agent sait démarrer des serveurs MCP, la ligne de commande porte `--mcp-config <json en ligne>` et `--allowedTools mcp__thinnytt`. L'ordre est précédé d'un court mémo (quand s'en servir, comment lire une capture), et le transcript note une fois par session que l'agent a reçu les outils.
5. **Tâches sans projet** (`schedule.ts`, `orchestrator.ts`, `SchedulesPanel.tsx`). Une tâche peut n'avoir ni projet ni dossier : elle tourne dans l'espace de travail de ThinnyTT (`~/.thinnytt/workspace`), sa session reste sous « Aucun projet », et la découverte traite ce dossier comme neutre. La liste des tâches marque « Dossier absent » en rouge pour celle dont le dossier a disparu.
6. **Cartes d'outil.** Les noms `mcp__thinnytt__computer_*` (affichés `mcp:thinnytt/computer_click`) rejoignent la catégorie `computer` du transcript.

## 3. Écarts par rapport au plan approuvé

- **Quatre constructions au lieu d'une.**
  - Le premier vrai tour Claude a montré que le modèle ne recevait aucun outil : le serveur MCP nommait le schéma de chaque outil `input_schema` (écriture de la SDK Python), là où le protocole attend `inputSchema`. Claude Code refusait la liste entière (`tools/list failed`, lisible dans son journal `--debug-file`). Corrigé dans le serveur ; un test unitaire et un test de bout en bout fixent désormais le format du protocole. Mes tests ne l'avaient pas vu parce qu'ils vérifiaient la forme que je produisais.
  - En regardant la vue des tâches sur un démon isolé, « Dossier absent » ne s'affichait pas : l'interface lit les tâches dans l'instantané du démon (`/api/state`), qui les servait sans l'indicateur. Corrigé, et un test unitaire plus un test de bout en bout lisent désormais l'instantané.
  - Un second démon découvrant les sessions de l'espace de travail y créait un projet « workspace ». L'espace de travail du démon installé est maintenant neutre pour tous.
- **Une session restée « en cours »** (hors plan, trouvé pendant la vérification). Ma seconde relance est tombée juste après que tu avais relancé ta tâche : l'agent a été coupé, et la session est restée « en cours » sans processus derrière, car le démon ne fermait jamais une session laissée ainsi par le démon précédent. Ta tâche de 07:26 l'aurait alors sautée (« encore occupée par l'ordre précédent »). Au démarrage, le démon ferme désormais ces sessions en échec, avec une note dans le transcript (« Turn interrupted: ThinnyTT was restarted... ») ; `/retry` ou un nouvel ordre repart. Les sessions que tu lances toi-même ailleurs ne sont pas touchées.
- **Socket laissé par un démon mort.** Le plan prévoyait d'effacer le fichier et de réessayer. Le démon sonde d'abord : un socket servi par un autre démon reste à lui (second démon refusé), un fichier qui n'est pas un socket n'est pas touché. Sans base sur disque (tests), le socket a un dossier temporaire à lui, emporté à l'arrêt.
- **`computer_status`** passe par la table commune des outils. Le nom de l'outil décide toujours de l'action : un argument ne peut pas transformer un appel en demande de permissions système.
- **Carte d'un clic ou d'un défilement** : les coordonnées servent de sujet quand l'appel n'en nomme pas d'autre.
- **Quatre tours Claude réels** pour cette vérification au lieu d'un : le tour qui a révélé le défaut, un tour de débogage (« ABSENT »), un tour depuis les sources validant la correction, et le tour final par ThinnyTT.
- **Ta tâche a tourné deux fois pendant la vérification**, depuis « Exécuter maintenant ». À 19:48 (première construction) : l'agent, sans les outils, est passé par le shell et a conclu qu'il ne pouvait pas faire le résumé. Un peu après 19:56 (deuxième lancement) : coupée par ma relance (voir plus haut). Ce que le premier a appris reste vrai : Microsoft Outlook n'est pas installée sur ce Mac, Mail d'Apple n'a aucun compte configuré, et ta messagerie Outlook vit dans le navigateur (Outlook Web).

## 4. Vérification

- Typecheck des trois paquets : rien à signaler.
- Tests unitaires : 131 (partagé et démon, dont 23 nouveaux) + 44 (interface, dont 2 nouveaux) + 6 natifs.
- Bundle puis ses 8 tests de bout en bout, dont un qui lance le vrai binaire en mode MCP, négocie, liste les 14 outils dans le format du protocole, et remonte jusqu'au vrai helper par le démon (`computer_status`, puis `computer_list_apps` qui retrouve Finder) ; un appel déguisé en demande de permissions est refusé. La tâche sans projet est acceptée et l'état de son dossier se lit dans la liste comme dans l'instantané.
- Vue des tâches regardée sur un démon isolé : « Aucun projet (espace de travail ThinnyTT) » dans la liste des projets, « Espace de travail ThinnyTT » sur la ligne de la tâche, « Dossier absent : <chemin> » en rouge pour un dossier disparu.
- Détection des règles d'interface sur les fichiers modifiés : rien. Aucun tiret cadratin.
- **Sur la machine.** Socket en `srw-------`. Un vrai tour Claude lancé par ThinnyTT depuis l'espace de travail : la session est sous « Aucun projet », le transcript porte la note puis la carte `mcp__thinnytt__computer_list_apps` (succès) et sa réponse, et le fil « Activité Computer Use » montre « Liste des applications, ok, 20 ms ». Après la dernière relance, la session laissée « en cours » est bien fermée en échec avec sa note. Le serveur MCP compilé pèse 31 Mo de mémoire.

## 5. Ce qui a été fait sur ta machine

- Tes deux projets morts (`brief-lab`, `work`) sont supprimés.
- Ta tâche « Test » tourne sans projet : prochaine exécution le 5 décembre à 07:26. Sa session précédente porte l'échec de l'interruption ; la tâche repartira dessus normalement.
- L'app est relancée avec la dernière construction. Mes sessions de vérification sont archivées.

## 6. Ce qui reste à faire sur la machine

1. Rendre à ThinnyTT, dans Réglages Système, Confidentialité et sécurité : **Accessibilité** et **Enregistrement de l'écran** (retirés par la reconstruction). Répondre aussi aux demandes **Microphone** et **Reconnaissance vocale**, qui seront reposées : sans elles, la veille du mot de réveil ne démarre pas.
2. « Exécuter maintenant » sur la tâche. Outlook n'étant pas installée, l'agent passera par Outlook Web dans le navigateur.
3. Ce que je n'ai pas pu vérifier avant cela : la lecture de l'écran et les clics, donc le résumé lui-même.

## 7. Limites

- **Claude Code seul.** Hermes en mode ligne de commande n'accepte aucun réglage MCP par lancement, et la passerelle ACP de ZCode ne déclare que des serveurs MCP HTTP. Leurs sessions restent inchangées.
- **Le routage de l'assistant ne change pas.** Ses ordres courts et ses missions gardent leur logique ; les sessions Claude qu'il lance ont les outils.
- **Redémarrage pendant un tour.** Quitter ThinnyTT ou le relancer pendant qu'un agent travaille coupe cet agent (c'est ce qui est arrivé à ton second lancement). La session est alors fermée en échec au démarrage suivant, avec une note ; l'ordre est à renvoyer.
- Les outils vont à toute session Claude, pas seulement aux tâches planifiées, dans l'esprit de l'accès complet choisi. Computer Use reste activé sans confirmation (`computerUseEnabled`, `computerUseRequireApproval: false`).
- Ton Claude Code garde ses propres serveurs MCP (ceux de tes plugins) : l'agent peut encore les choisir à la place. Le mémo et les descriptions des outils le guident, sans l'y forcer. Exception depuis la section 8 : les serveurs MCP de navigateur sont retirés aux sessions des tâches planifiées.
- Un processus de 31 Mo par session Claude ouverte (le serveur MCP), et environ 150 jetons de mémo par tour.
- Le fichier du socket est créé avec les droits par défaut du système, puis resserré à 0600 aussitôt.
- Après chaque reconstruction de l'app, macOS retire à ThinnyTT ses autorisations : Microphone, Reconnaissance vocale, Accessibilité, Enregistrement de l'écran.
- Aucun commit (la porte Mimosa refuse toujours le premier commit du dépôt).

## 8. Suite du 4 décembre : les tâches planifiées passent par Computer Use

Demande : « Les cron ne doit jamais passé par chrome mcp mais par le computer use tout le temps car ça va utilisé le chrome et les sessions déjà ouvert ». Plan court approuvé : liste de refus, indication dans le formulaire, puis construction et relance.

### Ce qui s'était passé

- L'exécution de 21:01 de la tâche « Test » est passée par le serveur MCP `chrome-devtools` de Claude Code (`list_pages`, `navigate_page`, `take_snapshot`, `click`, `resize_page`) et n'a appelé Computer Use qu'une fois (`computer_list_apps`). Ce serveur est déclaré dans `~/.claude.json`, hors de ThinnyTT : il ouvre son propre Chrome, sans les sessions de l'utilisateur.

### Changements

- **Retrait dur** (`schedule-policy.ts`, `adapters/claude.ts`, `adapters/types.ts`). La session d'une tâche planifiée lance Claude avec `--disallowedTools mcp__chrome-devtools mcp__playwright mcp__puppeteer mcp__browserbase mcp__browser-use` : le client retire ces outils de la liste offerte au modèle. Les autres serveurs MCP de Claude Code restent. Nouvelle capacité `acceptsDeniedTools` sur les adaptateurs (Claude seul) et champ `deniedTools` sur un tour.
- **Mémo** (`computer-use-brief.ts`). Pour une tâche planifiée, cinq lignes de plus : personne au clavier, le web par `computer_*` dans le Chrome de l'utilisateur avec ses sessions, aucun autre navigateur lancé ou piloté depuis le shell.
- **Toute la session** (`orchestrator.ts`). `deliverSchedule` marque la session (`startScheduledOrder`) : chaque tour qui suit, y compris une reprise d'objectif ou un ordre envoyé à la main dans cette session, garde le retrait et le mémo. La marque vit en mémoire : après un redémarrage du démon, elle revient à la prochaine exécution de la tâche.
- **Computer Use désactivé.** Le retrait reste et le transcript le note (`SCHEDULED_BROWSER_NOTE`).
- **Formulaire** (`SchedulesPanel.tsx`, `i18n.ts`). Sous le choix de l'agent, quand il n'est pas Claude : « Seul Claude peut recevoir Computer Use. Avec {agent}, la tâche ne peut pas agir sur l'écran ni dans votre Chrome. »
- ZCode, Hermes et ACP ne changent pas : rien ne peut leur retirer d'outils.

### Vérification

- Tests d'abord : six tests nouveaux côté démon (ligne de commande, vrai adaptateur, mémo, session de tâche, Computer Use désactivé, autres agents) et un côté interface, chacun vu en échec avant le code. Le test de garde des autres agents et celui du vrai adaptateur (`echo` à la place de Claude, qui imprime la ligne lancée) ont été vus en échec en retirant la ligne correspondante dans le démon. `bun run test` : 182 tests, 0 échec. Typecheck des trois paquets : rien.
- Un seul vrai tour Claude, lancé depuis l'espace de travail avec la ligne de commande construite par les fonctions du démon (démon isolé sur le port 47399). L'enregistrement `init` du client liste 69 outils : les 14 `mcp__thinnytt__computer_*`, aucun `mcp__chrome-devtools`, et les serveurs `web-reader`, `web-search-prime`, `zread`, `zai-mcp-server` et `openmotion` toujours là. Aucun outil appelé. Coût : 0,29 USD, 44 s.
- Formulaire regardé sur le démon isolé : rien sous « Claude », l'indication sous « Hermes ».
- À noter : `bun test` sans argument lance aussi les tests des compétences tierces vendées dans `skills/` (121 échecs et 97 erreurs qui ne sont pas ceux de ThinnyTT, et rien d'écrit dans `skills/`). Utiliser `bun run test`.

### Limites

- La liste nomme cinq serveurs connus. Un serveur de navigateur installé plus tard sous un autre nom ne serait bloqué que par le mémo.
- Un navigateur lancé depuis le shell (Playwright, Chrome sans profil) n'est interdit que par le mémo.
- ZCode, Hermes et ACP : ni Computer Use, ni retrait possible.
- Après un redémarrage du démon, un ordre envoyé à la main dans une session de tâche avant sa prochaine exécution n'a pas le retrait.

## 9. Suite du 27 décembre : Computer Use pour ZCode et Hermes

Demande : le formulaire des tâches disait « Seul Claude peut recevoir Computer Use. Avec ZCode, la tâche ne peut pas agir sur l'écran ni dans votre Chrome. »

### Ce qui bloquait

- Les adaptateurs de ZCode et de Hermes déclaraient `mcpServers: false` depuis le 4 décembre, sur deux constats de l'époque : « Hermes en mode ligne de commande n'accepte aucun réglage MCP par lancement » et « la passerelle ACP de ZCode ne déclare que des serveurs MCP HTTP ». Le second est faux avec le pont installé (`zcode-acp-server` 0.100.1), qui accepte des serveurs stdio dans `session/new` et `session/load`. Les deux adaptateurs ne lisaient jamais les serveurs du tour.
- Le formulaire décidait sur le nom de l'agent (`agentType !== "claude"`), jamais sur ce que son adaptateur déclare.
- Hermes : sa ligne de commande ne prend aucun serveur. Sa couche gérée (`HERMES_MANAGED_DIR`) est lue par `hermes mcp list` mais pas par la porte de démarrage d'un tour, qui lit le `config.yaml` brut : essayée sur la machine, la découverte MCP ne démarrait pas et le modèle ne trouvait pas l'outil. Approche écartée. Son pont `hermes acp` enregistre les serveurs de la session, mais valide avec le paquet `acp`, où `env` est une liste obligatoire de paires.

### Changements

- **ZCode** (`adapters/zcode.ts`). Un tour remet les serveurs à son pont dans `session/new` et `session/load`. Sans pont (repli sur la ligne de commande, qui n'a aucun drapeau pour eux), le transcript le dit.
- **Hermes** (`adapters/hermes.ts`). Un tour qui porte des serveurs passe par son pont, qui les enregistre pour la session ; un pont qui ne s'ouvre pas remet le tour à la ligne de commande et le transcript le dit. Les autres tours restent sur la ligne de commande. Une annulation arrivée avant l'ouverture du pont ferme ce pont au lieu d'attendre la fin de la requête.
- **Client ACP** (`adapters/acp-client.ts`). Option `mcpServersWithEnv` : `env` écrit comme une liste vide de paires, pour le pont de Hermes seul. `mcpServersForProtocol` est exportée.
- **Mémos** (`computer-use-brief.ts`, `order-brief.ts`, `orchestrator.ts`). Une ligne dit de chercher les outils quand ils ne sont pas dans la liste : Hermes garde ceux d'un serveur MCP en attente jusqu'à ce que son modèle les demande. Pour une tâche planifiée, « ne sont pas disponibles » n'est dit qu'à un agent dont ThinnyTT peut retirer des outils ; un autre entend « ne les utilisez pas ».
- **Formulaire** (`SchedulesPanel.tsx`, `i18n.ts`). L'indication suit la capacité `mcpServers` de l'agent, lue dans la matrice des agents. Texte : « {agent} ne peut pas recevoir Computer Use. Avec cet agent, la tâche ne peut pas agir sur l'écran ni dans votre Chrome. »
- **Matrice** (`agent-capabilities.test.ts`). Hermes déclare `approvals` et `contextGauge` : son pont demande une autorisation et jauge le contexte.

### Vérification

- Tests d'abord : `computer-use-zcode-hermes.test.ts` (les adaptateurs conduits par des doublures, les mémos, l'orchestrateur) et `schedule-helpers.test.ts` (l'indication), chacun vu en échec avant le code. `bun run test:daemon all` : 2750 tests, 0 échec ; partagé 303 ; interface 1109 avant le rattachement à la branche principale, 1118 après. Typecheck des trois paquets : rien. Règles d'interface : rien.
- Vrais tours, depuis les adaptateurs de ce dossier, avec le serveur MCP du démon en service. ZCode par son pont a appelé `mcp__thinnytt__computer_status` et recopié la réponse du démon (27 s). Hermes par son pont a cherché l'outil, l'a appelé et recopié la même réponse (13 s). Deux tours Hermes sur sa ligne de commande, avant le passage au pont, n'avaient pas l'outil : c'est ce qui a montré la porte de démarrage.
- Paquet de répétition construit depuis la branche rattachée (`e45403f`, `THINNY_BUILD_DIR`) : `test:e2e` 114 tests, 0 échec.
- Fiche avant et après : `docs/sheets/2026-12-27-computer-use-agents/avant-apres.html`.

### Limites

- Le retrait dur des serveurs de navigateur reste propre à Claude : ZCode ne refuse un outil que par son nom exact, jamais un serveur entier, et Hermes n'a aucune liste. Pour eux, le mémo seul.
- ZCode sans pont, Hermes sans pont : pas d'outils, une note dans le transcript.
- Hermes ne dit pas ses jetons sur les tours de son pont (la jauge du contexte seulement), comme ZCode.
- `hermes sessions archive <id>` est refusé par la version installée de Hermes, qui n'accepte que des filtres : l'archivage natif d'une session Hermes ne marche donc pas. Défaut antérieur, non traité ici.
