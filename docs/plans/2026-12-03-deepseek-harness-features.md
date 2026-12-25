# Plan: fonctionnalités essentielles de DeepSeek Harness dans ThinnyTT

Branche: `feat/dsh-harness-features`. Date: 2026-12-03.

## 1. Objectif

Reprendre les fonctionnalités essentielles de [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (`dsh`, MIT, "everything is a plugin") et porter dans ThinnyTT celles qui ont un sens au niveau d'un orchestrateur d'agents externes (Claude Code, ZCode, Hermes, ACP), sans reprendre sa boucle de modèle ni son framework de plugins.

## 2. Ce que fait dsh (source: `docs/` du dépôt, version du 2026-12-03)

dsh est un harness complet: il fait tourner son propre modèle, ses outils, son sandbox et sa persistance d'événements. Ses sous-systèmes se répartissent en six familles:

- Boucle et contexte: `core` (agent loop), `llm-streaming`, `compaction`, `token-meter`, `spill`, `system-prompt`, `slots`, `scope`.
- Outils et sécurité: `tools`, `approval`, `permission-presets`, `sandbox`, `user-questions`, `shell`, `filesystem`, `subprocess`, `worktrees`, `lsp`, `terminal`, `ptc-runtime`.
- Extension: `mcp`, `skills`, `extensions`, `commands`, `settings`, `credentials`, `goal`, `plan`, `todo`, `deliverables`, `workflow`, `feedback`.
- Automatisation: `jobs`, `schedule`, `subagent`, `agent-team`, `webhook`, `im`, `forge`, `liveshare`.
- Données de session: `session`, `session-query`, `session-title`, `session-telemetry`, `workspace`, `storage`, `persistence`.
- Clients: `web`, `sidebar-right` (onglets par session), `read-aloud`, `voice-input`, `computer-use`, `browser-use`, `attachment`.

## 3. Correspondance

| Sous-système dsh | Décision | Où |
|---|---|---|
| `todo`, `plan`, `subagent`, `user-questions` | Porté | F1 |
| `deliverables` | Porté | F2 |
| `spill` | Porté | F3 |
| `goal` | Porté | F4 |
| `token-meter`, `session-telemetry` | Porté | F5 |
| `schedule` | Porté | F6 |
| `commands` | Porté | F7 |
| `session-query` | Porté | F8 |
| `skills` | Porté | F9 |
| `sidebar-right` | Porté (onglets de l'inspecteur) | F1, F2, F4, F5 |
| `approval` | Déjà présent (cartes d'approbation, hooks Claude, permission ACP) | existant |
| `jobs` | Déjà présent sous forme de sessions en arrière-plan (état en direct, annulation) | existant |
| `worktrees`, `workspace` | Déjà présent (`useWorktree`, projets) | existant |
| `subagent` (arbre d'activation), `agent-team`, `workflow` | Partiellement présent (missions de l'assistant, cartes "Agent invoqué"); le DAG d'équipe n'est pas porté | F1 pour la liste |
| `voice-input`, `read-aloud`, `computer-use` | Déjà présent (voix native, assistant de Computer Use) | existant |
| `credentials` | Déjà respecté (clés lues dans l'environnement uniquement) | existant |
| `compaction`, `system-prompt`, `slots`, `scope`, `core`, `llm-streaming` | Écarté: internes de la boucle de modèle, l'agent piloté les possède déjà | non porté |
| `sandbox`, `permission-presets` | Écarté dans cette passe: chaque CLI a ses propres drapeaux, et les sessions Claude sont lancées en accès complet par choix de l'utilisateur | non porté |
| `tools`, `shell`, `filesystem`, `subprocess`, `terminal`, `lsp`, `ptc-runtime` | Écarté: ce sont les outils du harness, fournis ici par les agents pilotés | non porté |
| `mcp` | Écarté dans cette passe: l'inventaire exigerait de lire des fichiers de configuration qui contiennent des clés en clair | non porté |
| `extensions`, boot, `storage`, `persistence`, `typert`, `settings` | Écarté: architecture propre à dsh; les adaptateurs et la commande ACP couvrent l'extensibilité de ThinnyTT | non porté |
| `webhook`, `im`, `ssh`, `forge`, `liveshare`, `account`, `office-kit`, `browser-use`, `attachment`, `translation`, `feedback`, `session-title`, `session-reference` | Écarté dans cette passe: sans objet pour un poste local seul, ou déjà couvert (le fil de l'assistant tient lieu de messagerie) | non porté |

## 4. Périmètre retenu

### F1. Onglet Tâches (`todo`, `plan`, `subagent`, `user-questions`)
Dérivé du transcript, sans nouvelle table.
- Liste de tâches: fusion par contenu des appels d'outil `TodoWrite` (et variantes), statut `pending`, `in_progress`, `completed`.
- Plans: un appel `ExitPlanMode` devient une carte "Plan" dans le tour, avec le texte du plan.
- Questions: un appel `AskUserQuestion` devient une carte "Question" (question, options), complétée par la réponse de l'outil.
- Agents invoqués: liste des appels de catégorie agent avec état et durée.
- Interface: onglet "Tâches" de l'inspecteur (À faire, Agents invoqués, Plans).

### F2. Livrables (`deliverables`)
- Fin de tour: carte "Fichiers modifiés" (chemins écrits ou édités pendant le tour, ouverture dans Finder).
- Onglet "Diff": liste des fichiers touchés par la session avec lignes ajoutées et retirées (`git diff --numstat`), avant le diff complet.

### F3. Sorties complètes (`spill`)
- Table `spills`. La sortie d'un outil plus longue que la limite affichée (1 200 caractères) est conservée en entier (256 Ko maximum); le message garde un aperçu et reçoit `spillId` et `spillBytes`.
- Route `GET /api/sessions/:id/spills/:spillId` (vérifie l'appartenance à la session).
- Interface: bouton "Sortie complète" sur la carte de l'outil.

### F4. Objectif de session (`goal`)
- Table `session_goals`: objectif, phase `active`, `paused`, `blocked`, `complete`, tours entamés, plafond de tours (10 par défaut).
- À la fin d'un tour réussi, si la phase est `active` et que la réponse ne contient pas le marqueur `OBJECTIF_ATTEINT`, l'orchestrateur lance un tour de continuation (tour N sur plafond). Marqueur présent: phase `complete`. Plafond atteint: phase `blocked` (code `round-cap`). Tour en erreur: pas de continuation.
- Routes `PUT`, `DELETE /api/sessions/:id/goal`, `POST .../goal/pause`, `.../goal/resume`. Événement `session.goal.updated`.
- Interface: onglet "Contexte" (objectif, phase, tours, Pause, Reprendre, Terminer, Supprimer) et commande `/goal`.

### F5. Jauge d'usage (`token-meter`, `session-telemetry`)
- Les adaptateurs remontent l'usage d'un tour quand l'agent le publie (jetons d'entrée, de sortie, de cache, coût, modèle). Table `turn_usage`.
- Détail de session: totaux et dernière requête. Interface: bloc "Usage" de l'onglet "Contexte". Aucune estimation inventée: sans donnée, la jauge l'indique.

### F6. Tâches planifiées (`schedule`)
- Table `schedules` et `schedule_runs` (20 exécutions conservées par tâche).
- Rythmes: `once` (à une heure donnée), `every` (toutes les N minutes), `daily` (heure locale), `weekly` (jours ISO et heure locale).
- Cible: une nouvelle session par exécution, ou une session réutilisée (si elle occupée, l'exécution est marquée `skipped`).
- Un contrôle toutes les 20 secondes dans le démon; une seule exécution de rattrapage après une interruption.
- Routes `GET`, `POST /api/schedules`, `PATCH`, `DELETE /api/schedules/:id`, `POST /api/schedules/:id/run`, `GET /api/schedules/:id/runs`. Événement `schedule.updated`.
- Interface: vue "Planifiées" (liste, prochaine exécution, activer, lancer maintenant, supprimer, création).

### F7. Commandes du compositeur (`commands`)
- `parseCommand`: `/nom reste du texte`. Registre: `goal`, `pause`, `resume`, `stop`, `retry`, `archive`, `close`, `help`.
- Route `POST /api/sessions/:id/commands`: exécutée sans tour de modèle, tracée par une note système.
- Interface: suggestions quand le texte commence par `/`, exécution directe.

### F8. Recherche (`session-query`)
- `GET /api/search?q=`: titres, résumés et messages (insensible à la casse ASCII, extraits).
- Interface: champ de recherche au-dessus de la liste des sessions, résultats avec extrait, ouverture de la session.

### F9. Compétences (`skills`)
- Détection des dossiers de compétences (projet `.claude/skills`, `.agents/skills`; utilisateur `~/.claude/skills`, `~/.agents/skills`, `~/.zcode/skills`), nom et description lus dans l'en-tête de `SKILL.md`.
- Route `GET /api/skills?cwd=`. Interface: section "Compétences" des réglages, par origine.

## 5. Étapes

1. Types partagés, schéma et migrations (toutes les tables), tests de base.
2. F3, F5: adaptateurs et orchestrateur (sortie complète, usage).
3. F4: objectif et boucle de continuation, tests avec adaptateur factice.
4. F7, F8: commandes et recherche.
5. F6: calcul des occurrences, ordonnanceur, routes, tests.
6. F9: détection des compétences.
7. Interface: F1, F2, F3, F4, F5, F7, F8, F6, F9, i18n FR et EN, CSS.
8. Vérification: typecheck, tests unitaires, démon isolé, contrôles en direct, détecteur impeccable, `DESIGN.md`, `README.md`, `build:app`, relance, nettoyage.

## 6. Contraintes

- Les 16 règles UI globales s'appliquent (pas de Lucide, pas d'emoji dans les titres, pas de flou d'arrière-plan, bordures neutres, 200 ms maximum, pas de tiret cadratin, etc.). Rayon de 4 px, surfaces opaques.
- Aucune clé en clair dans le source, les exemples ou les tests. Requêtes serveur en http ou https uniquement, avec validation de l'hôte.
- Computer Use reste en accès complet.
- Le commit reste bloqué par le portail Mimosa: la tentative du 2026-12-03 en fin de passe a été refusée (51 constats hauts, 24 moyens, couverture incomplète), sans rien écrire dans le dépôt. Les onze premiers constats affichés portent sur l'URL de synthèse vocale (ligne 108 de `packages/daemon/src/voice.ts`) et sur des appels à `requestJson` de `packages/ui/src/api.ts` (45 sites, requêtes du navigateur vers le démon, origine imposée par `resolveApiUrl`). Le dépôt n'a donc toujours aucun commit: le travail vit dans l'arbre de travail de la branche `feat/dsh-harness-features` et dans la sauvegarde `~/.thinnytt/backups/thinnytt-tree-2026-12-03-dsh-features.tar.gz`.

## 7. Écart entre le plan et la réalisation

Décisions prises pendant l'implémentation, quand le plan rencontrait le code ou l'agent réel.

- F1: la liste de tâches lit aussi le protocole numéroté de Claude Code (`TaskCreate` puis `TaskUpdate` avec `taskId`), découvert lors d'un tour réel: la version installée ne fait plus de `TodoWrite`. Le plan et les questions sont lus dans l'onglet Tâches plutôt que comme des cartes dans le tour.
- F2: les livrables sont lus dans le diff unifié déjà transmis par le démon (analyse côté interface), et non par un `git diff --numstat` supplémentaire. La liste se place en tête de l'onglet Diff; il n'y a pas de carte de fin de tour dans le transcript.
- F4: une action « +10 tours » lève le plafond d'un objectif bloqué; une route `POST .../goal/complete` marque l'objectif atteint à la main.
- F5: aucun adaptateur ne publie le nom du modèle dans l'enregistrement d'usage du tour; la jauge ne l'invente pas.
- F6: le rythme s'ancre sur l'occurrence précédente (un retard ne le décale pas); un changement de rythme le fait repartir du moment du changement; une exécution manuelle ne déplace pas l'occurrence prévue. Le contrôle périodique n'est lancé que par le démon (option `scheduler`).
- F7: une commande peut s'exécuter pendant un tour (par exemple `/stop`); Entrée complète un nom entamé et exécute un nom complet.
- F8: index de texte FTS5 avec retrait des diacritiques (« vérification » trouve « verification »); les mots trouvés sont marqués `[[...]]` dans l'extrait et surlignés par l'interface.
- F9: à nom égal, une compétence du projet masque celle de l'utilisateur.

## 8. Vérification (2026-12-03)

- Typecheck des trois paquets, 109 tests unitaires (17 fichiers: 76 côté démon et partagé, 33 côté interface), build de l'interface et 6 tests e2e du bundle.
- Démon isolé (port 47399, base jetable) et interface contrôlée au navigateur: menu de commandes, `/help` sans tour de modèle, onglets Tâches, Diff (livrables), Contexte (objectif, consommation), sortie complète d'un appel d'outil, recherche, vue Planifiées (création, exécution immédiate, historique), compétences dans les réglages.
- Deux tours Claude réels: la consommation remontée par l'agent s'affiche (jetons d'entrée, de sortie, de cache, coût); la boucle d'objectif s'arrête sur le marqueur écrit par l'agent (objectif borné à un tour).
- `impeccable detect` sur les fichiers d'interface modifiés: deux avertissements, tous deux sur des arrondis déjà présents dans la feuille de style (2 px et 6 px), hors de la partie ajoutée.
