# Plan : cinq plugins comme sources de compétences

Demande : « /goal integre ses plugin aussi », avec cinq dépôts : <https://github.com/morluto/rea>, <https://github.com/tt-a1i/archify>, <https://github.com/volcengine/OpenViking>, <https://github.com/Tencent/WeKnora>, <https://github.com/nexu-io/open-design>.

## 1. Objectif

Ajouter les compétences de ces cinq plugins (tous étiquetés `dsh-plugin`) à la base de ThinnyTT, à côté d'ECC, et les appeler selon les demandes. Un plugin devient une source, avec sa licence, sa version figée et son besoin. Rien n'est installé sur la machine, rien n'est ajouté aux dossiers de compétences des agents, et les serveurs MCP des plugins ne sont pas branchés aux sessions.

## 2. Sources

| id | Dépôt | Licence | Version figée | Compétences | Outil requis |
|---|---|---|---|---|---|
| `rea` | morluto/rea | MIT | tag `rea-agents-7.0.0`, `fc6867c5` | 1 (`reverse-engineer-anything`) | `npx` |
| `archify` | tt-a1i/archify | Apache-2.0, avec `NOTICE` | tag `v3.3.4`, `0bca221f` | 2 (`archify`, `archify-pr`), CLI Node embarqué, 24 Mo | `node` |
| `openviking` | volcengine/OpenViking | Apache-2.0 (dossier `agent-plugins`) | commit `ed367d76` de `main`, plugin 0.2.3 | 8 (`openviking-memory`, `openviking-rule-search`, `openviking-skills`, `ov-experience-memory`, `ov-kanban`, `ov-live-context-arranger`, `ov-memory-troubleshoot`, `ov-resources`) | `openviking-server`, `openviking` ou `ov` |
| `weknora` | Tencent/WeKnora | MIT | tag `v0.9.1`, `71c32af9` | 2 (`weknora-rag-search`, `weknora-shared`) | `weknora` |
| `open-design` | nexu-io/open-design | Apache-2.0 | tag `open-design-v0.27.3`, `2fadcd53` | 169 | `od`, facultatif |

Avec ECC (293), la base compte 475 compétences, 35 Mo.

- **rea** : le dépôt contient six compétences ; les cinq autres servent à développer rea lui-même et sont écartées. Son serveur MCP est `npx -y rea-agents@7.0.0 mcp`.
- **archify** : les compétences de `.agents/skills/` sont marquées `internal: true` et sont écartées. Le CLI est copié avec la compétence, d'où `node` comme seul outil requis.
- **OpenViking** : au dernier tag (`v0.5.7`), le dossier `agent-plugins` n'a pas de fichier de licence Apache ; seul le dépôt racine en a un, sous AGPL-3.0. La copie suit le commit `ed367d76` de `main`, où le plugin porte sa licence Apache-2.0. Seul le plugin est copié, pas le serveur. Son serveur MCP est `node ${PLUGIN_ROOT}/servers/mcp-proxy.mjs`, qui appelle un serveur OpenViking.
- **WeKnora** : le `mcp-server/` Python est annoncé comme obsolète par le dépôt ; les deux compétences pilotent le CLI `weknora`, à compiler en Go.
- **open-design** : `design-templates/` et `design-systems/` sont écartés. Dix compétences déclarent dans leur en-tête un nom différent de leur dossier ; le nom de l'en-tête fait foi. Son serveur MCP est `od mcp --daemon-url http://127.0.0.1:7456`. Six compétences sur 169 contiennent un dossier `scripts/` ou `bin/`.

Le code a été importé en bloc, à une version figée, et non relu ligne par ligne. Le même balayage de motifs limité que pour ECC (téléchargement envoyé à un shell, suppression de la racine ou du dossier personnel, `sudo`, `chmod 777`, `/dev/tcp`, chaînes ressemblant à un secret) trouve deux lignes : le `README.md` d'OpenViking donne une installation par `curl | bash` (ce n'est pas la commande affichée dans les réglages, et l'annonce interdit d'installer), et `ui-animation/scripts/extract_frames.py` d'open-design affiche `sudo apt-get install ffmpeg` comme dépendance Debian. Ce n'est pas un audit complet.

Le contrôle de fin de tâche de Mimosa signale deux lignes de ces copies, laissées telles quelles :

- `openviking/ov-kanban/references/loop.sh:53` évalue par `eval` la variable `OV_KANBAN_CMD`. Par contrat du script (lignes 11 et 12), cette variable d'environnement est la commande d'agent à lancer, avec un emplacement `{PROMPT}` : elle ne vient pas d'un ordre tapé dans ThinnyTT, et le démon n'exécute jamais ce script. À savoir toutefois : son réglage par défaut lance `codex exec --dangerously-bypass-approvals-and-sandbox`, pour des tours d'agent en boucle sans approbation ni bac à sable, et `ov-kanban/SKILL.md` y renvoie (« Unattended loop »). Sur la machine du 3 décembre 2026, `ov` et `codex` sont absents, et la source n'est pas appelée automatiquement sans `ov`.
- `open-design/mcp.json:6` passe `--daemon-url http://127.0.0.1:7456` à un serveur MCP de type `stdio`, le processus local `od`. L'adresse est une boucle locale, celle du démon de l'application OpenDesign, pas un serveur distant. ThinnyTT affiche cette commande dans les réglages et ne s'y connecte pas.

## 3. Conception retenue

1. **Base multi-sources.** Chaque source vit dans `skills/<id>/` avec sa licence et un fichier `SOURCE.json` (id, nom, dépôt, licence, version, tag, commit, date, nombre, description du plugin, besoin). Une compétence est un sous-dossier direct qui contient un `SKILL.md` ; son identité est le `name` de son en-tête.
2. **Porte sur l'appel automatique.** Le démon cherche sur son `PATH` l'un des outils du besoin d'une source (un seul suffit). Une source sans outil requis, ou facultative, est prête. Une source dont l'outil est absent reste consultable et épinglable, mais sort de la sélection automatique. Une compétence nommée en toutes lettres dans l'ordre, ou épinglée sur la session, part quand même.
3. **Annonce.** Sous chaque compétence servie dont l'outil manque, une ligne `Tools not found on this machine: …` ; puis deux consignes : ne rien installer pour un outil absent, appliquer ce que la compétence enseigne sans lui, et dire ce qui manque quand l'ordre ne peut pas aboutir. L'annonce donne le chemin absolu du `SKILL.md`, dont l'agent déduit le dossier de la compétence (et, pour archify, son `bin/archify.mjs`).
4. **Noms qualifiés.** Deux compétences de même nom dans deux sources se distinguent par `source/nom`. Un seul cas : `frontend-slides` (ECC) et `open-design/frontend-slides`. Le nom seul désigne la première source lue, par ordre alphabétique.
5. **Drapeau sur l'outil système.** Le besoin peut ignorer les dossiers système (`/bin`, `/sbin`, `/usr/bin`, `/usr/sbin`) : `od` existe à `/usr/bin/od` (l'outil Unix) et ne doit pas faire croire que l'application OpenDesign est installée.
6. **Chercheur lexical recalibré** pour un catalogue plus grand (`skill-match.ts`) : la part très rare passe de 1 % à 0,5 % (avec 475 compétences, « documentation » seul finissait par désigner `documentation-lookup` sur « rédige le README ») ; douze candidates sont classées ; le lexique français gagne une vingtaine de mots (environ 140) et de nouvelles expressions (rétro-ingénierie, demande de fusion, base de connaissances).
7. **Interface.** Les réglages montrent une ligne par source : nom lié au dépôt (ouvert dans le navigateur par défaut), version, nombre, licence, commit, description, état (« Prêt » ou « Outil absent : … Appel automatique suspendu. »), commande d'installation et serveur MCP déclaré quand il y en a un. La recherche et le sélecteur montrent la source de chaque compétence ; une puce dont l'outil manque porte un drapeau « outil absent ».
8. **Script de synchronisation.** `scripts/sync-skill-sources.mjs <id> <checkout> [--tag <version>]` remplace une source par celle d'un checkout, depuis un registre (`SOURCES`) qui décrit quoi copier, où lire la version et le besoin. `--list` donne les sources connues. Il remplace `sync-ecc-skills.mjs`. Il exige au moins une compétence et un fichier de licence, et signale les noms partagés avec d'autres sources.
9. **Ce qui n'est pas fait.** Les serveurs MCP déclarés par les plugins ne sont pas injectés dans les sessions des agents. Aucun service n'est installé (serveur OpenViking, WeKnora et Docker, application OpenDesign).

## 4. Étapes

1. Lire les cinq dépôts (type, licence, compétences, outils, serveurs MCP), cloner partialement dans des dossiers séparés, figer sur un tag ou un commit.
2. Script de synchronisation multi-sources, puis import des cinq sources.
3. Démon : base multi-sources, détection des outils, porte, noms qualifiés, besoin et MCP dans les routes.
4. Chercheur : lexique, expressions, part très rare, table d'ordres portée à 40.
5. Interface : réglages, recherche, sélecteur, puces, i18n FR/EN, CSS.
6. Tests, démon isolé et navigateur, un tour réel, test de bout en bout sur le bundle, documentation.

## 5. Contraintes

- Les 16 règles d'interface de `~/.zcode/AGENTS.md`.
- Règles Mimosa : aucun identifiant en dur, uniquement `http/https` et refus des adresses locales pour les requêtes du démon (aucune nouvelle requête sortante dans le démon ; les commandes MCP affichées dans les réglages sont du texte).
- Aucun commit (la porte Mimosa refuse toujours le premier commit du dépôt).
- Les clones servent à lire et à copier ; aucun de leurs scripts n'a été exécuté pendant cette intégration.

## 6. Écarts entre le plan et la réalisation

- **Faux positif sur `od`.** Le premier balayage du `PATH` trouvait `/usr/bin/od` et déclarait OpenDesign installée. Les dossiers système sont maintenant ignorés pour cette source.
- **Catalogue plus grand.** Avec 475 compétences, « rédige le README » proposait `documentation-lookup`. La part très rare a été abaissée.
- **Licence d'OpenViking.** Le tag ne portait pas la licence Apache du plugin ; la copie suit un commit de `main`.
- **Script de synchronisation.** Trois défauts vus en essai : le suffixe `*skill` n'était pas retiré, les fichiers liés étaient imbriqués dans un dossier de même nom, et un avertissement de git fuyait sur la sortie d'erreur.
- **Textes de l'interface.** « Outil absent : … » et « Appel automatique suspendu. » se suivaient sans point ; la version s'affichait deux fois quand le tag ne différait que par son `v`.

## 7. Limites assumées

- Le chercheur reste lexical, réglé sur sa propre table de 40 ordres. Ordres jamais vus : « fais un diagramme de l'architecture du daemon » propose `archify`, `hand-drawn-diagrams` et `archify-pr` ; « Rédige un brief de design court… » propose `design-brief` seul ; « réserve un billet de train pour demain » ne propose rien. Il se trompe encore : « rétro-ingénierie de ce binaire » met `returns-reverse-logistics` (archify) en tête, `reverse-engineer-anything` (rea) deuxième. Un ordre réduit à un seul mot (« fais une présentation ») ne sélectionne rien.
- Aucun outil des plugins n'a été exécuté pendant la vérification. archify lance des sous-processus (65 fichiers), ouvre un vrai navigateur pour son contrôle final et fait une vérification de mise à jour par le réseau ; rea télécharge son CLI depuis npm au premier usage. L'agent tourne en accès complet : ces outils partiront à la première commande qui les demande.
- WeKnora et OpenViking ne sont pas appelables automatiquement tant que leur binaire est absent. Les installer est un choix de l'utilisateur, que ThinnyTT ne fait pas à sa place.
- Les descriptions sont en anglais, les annonces à l'agent aussi ; archify et open-design contiennent aussi du chinois.
- L'agent tranche entre les candidates, et une compétence proposée lui coûte la lecture de son `SKILL.md` (celui d'archify est long et renvoie à d'autres fichiers).
- Le serveur OpenViking est sous AGPL-3.0 ; ThinnyTT ne copie que le plugin sous Apache-2.0.

## 8. Vérification (2026-12-03)

- `bun run typecheck` : propre sur les trois paquets.
- `bun test packages/daemon/tests packages/shared/tests packages/ui/tests` : 140 tests, 0 échec, 4174 assertions, dont 15 sur le chercheur (table de 40 ordres, 40/40), 12 sur la base (besoin, porte, outil sur le `PATH`, noms qualifiés, MCP résolu, `/usr/bin/od` ignoré) et 4 côté interface.
- `bun test ./tests/e2e-bundle.test.ts` : 7 tests, 0 échec, 1038 assertions. Le démon du bundle est lancé hors du dépôt avec les six sources dans `Contents/Resources/skills` ; ECC et open-design prêtes, WeKnora et OpenViking sans leur outil, archify et rea selon la présence de `node` et `npx`.
- Démon isolé (port 47399) et navigateur : les six lignes des réglages (état jaune et commande d'installation pour WeKnora et OpenViking, serveur MCP pour rea, OpenViking et open-design), la recherche avec la source de chaque résultat, le sélecteur (« ov-kanban · openviking · Outil absent : … »), la puce épinglée `ov-kanban` avec son drapeau « outil absent », et la barre du compositeur pour un ordre de diagramme.
- Un tour réel avec Claude Code, dossier vide : ordre « Rédige un brief de design court, une dizaine de lignes, pour une application mobile de suivi d'habitudes. Réponds en français dans la conversation, sans créer de fichier. » Le transcript montre la note `Skills offered: design-brief` (source open-design, choisie sans être nommée), la lecture du `SKILL.md`, une réponse au format I-Lang de la compétence, et aucun fichier créé : la compétence prévoit d'écrire deux fichiers, l'ordre a gardé le dernier mot.
- `impeccable detect` sur les fichiers d'interface modifiés : deux avis, tous deux sur des rayons de bordure déjà présents (`console.css` lignes 1240 et 1924), rien dans le code ajouté.
- Non vérifié : le lancement effectif des outils des plugins, le comportement des agents autres que Claude Code, les serveurs MCP.
