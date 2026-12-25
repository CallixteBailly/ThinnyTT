# Plan : deuxième passe, après « oui pour tout mais je veux gardé le computer use »

Demande (13 décembre 2026, `/goal`, mot pour mot) : « oui pour tout mais je veux gardé le computer use ». Elle répond aux six recommandations et aux trois décisions de `2026-12-13-openjarvis-apports.md`.

## 0. Ce que la réserve change

- Computer Use reste, dans les sessions, dans l'assistant et dans les tâches planifiées. Rien de ce qui existe n'est retiré ni coupé.
- La tâche « Test » (Computer Use sur la boîte Outlook) reste active : elle n'est pas mise en pause.
- Le connecteur Outlook vient en plus de Computer Use. Il ne le remplace pas et ne touche pas à la tâche « Test ».

## 1. Reco 6 : commiter l'état actuel

Fait avant tout le reste : `6af972e`, premier commit, 2045 fichiers, branche locale `feat/dsh-harness-features`, aucun distant. Le garde-fou de sécurité n'avait pas pu finir son balayage avant ce commit (sortie trop grosse) : un audit complet est lancé à la suite et son résultat est rendu tel quel.

## 2. Reco 1 : une confirmation avant d'agir

**Portée.** Créer une tâche planifiée, en supprimer une, et lancer une mission depuis une phrase ordinaire (le repli du mode local). Les commandes explicites (« mission autonome : … », « lance Claude sur … ») restent directes : la phrase est l'ordre.

**Règle.** L'accord vient du message de l'utilisateur, jamais du modèle. Un outil en attente ne s'exécute que si le message en cours commence par un mot d'accord. Un modèle qui appelle la confirmation sans accord reçoit un refus et la consigne de demander.

- `create_schedule` et `delete_schedule` ne font que proposer : ils vérifient ce qu'ils peuvent (projet, timing, tâche trouvée), gardent l'action en attente deux minutes, et rendent au modèle une question à poser.
- Nouvel outil `confirm_action` (identifiant, accepté ou refusé). Il n'agit que sur une action en attente encore valide, et seulement si l'utilisateur a commencé son message par un accord.
- « Oui » ou « non » seul, tapé ou dit : traité sans modèle. Un « oui » nu exécute et répond ce qui a été fait ; un « non » nu abandonne. « Oui, plutôt à 8 h » va au modèle, qui peut confirmer ou proposer autre chose.
- Le fil garde une ligne « proposée » puis une ligne « créée » ou « supprimée ».

## 3. Reco 4 : faire vieillir les souvenirs

- Dater : chaque fait garde sa date de première prise et sa date de dernière vue (déjà en base), et l'écran les montre sous le fait.
- Contredire : l'extraction répond désormais un objet à trois listes, `{"add": [...], "seen": [...], "forget": [...]}`. `forget` reprend mot pour mot un fait connu que l'échange rend faux ; il est retiré. L'ancienne forme (une simple liste) reste acceptée, lue comme des faits à ajouter.
- Revoir : un point trouvé en chemin. La « dernière vue » n'existait pas : le modèle avait consigne de ne pas répéter ce qui est connu, donc rien n'était jamais touché et tout serait mort au bout de quatre-vingt-dix jours. La liste `seen` reprend mot pour mot les faits connus que l'échange redit ; leur date de dernière vue avance.
- Limites : un échange oublie cinq faits au plus ; un fait écrit à la main n'est jamais oublié ni daté de nouveau sur la parole du modèle.
- Oublier : avant de répondre, un fait lu dans une conversation dont la dernière vue a plus de 90 jours est oublié.

## 4. Reco 5 : compétences choisies par un modèle

La sélection lexicale garde le rôle de présélection (jusqu'à 12 candidates proches de la meilleure : sur les ordres courants il n'y a souvent qu'une candidate, et le choix par modèle tranche surtout entre quasi-jumelles issues de plusieurs sources). Quand `skillModelChoice` (actif par défaut, case dans les réglages) est coché et qu'au moins deux candidates ressortent, le modèle de l'assistant lit l'ordre et leurs descriptions et en retient une à trois. Sans modèle, en cas d'erreur ou au-delà d'un court délai, l'ordre lexical reste. Une compétence nommée en toutes lettres ou épinglée passe toujours. L'aperçu du compositeur (`GET /api/skills/match`) reste lexical ; le choix retenu s'inscrit dans la note « Skills offered » du transcript.

## 5. Reco 2 : un canal Telegram

Telegram est installé sur la machine (avec Discord et WhatsApp), Slack non.

- Jeton du bot : variable d'environnement `THINNY_TELEGRAM_BOT_TOKEN`, ou enregistré dans le Trousseau macOS (`thinnytt.telegram` / `bot`) depuis les réglages (`ConnectorsSection`), comme la clé de l'assistant. Jamais dans la base, jamais dans un journal ; la forme du jeton est vérifiée avant d'entrer dans l'URL fixe `https://api.telegram.org`.
- Sondage long de `getUpdates`. Seuls les identifiants de conversation autorisés (`telegramChats`) sont servis : un inconnu est ignoré (sans réponse) et signalé dans les réglages, où un bouton « Autoriser » l'ajoute.
- Ce qui part : le récap d'une tâche planifiée quand son exécution se termine (`orchestrator.onScheduledTurn` puis `session.updated`), si le réglage `telegramRecaps` (« Envoyer les récaps des tâches planifiées sur Telegram ») est activé. Un échange tapé à la main dans la session de la tâche n'envoie rien.
- Ce qui entre : « relance » ou « relance <titre> » relance la tâche sans modèle ; tout autre texte va à l'assistant avec `quiet: true` (pas de lecture vocale `assistant.speak` sur le Mac) et sa réponse revient sur Telegram.

**Geste de ta part, une fois :** créer le bot avec BotFather, coller son jeton dans les réglages, lui envoyer un message, puis l'autoriser.

## 6. Reco 3 : un connecteur Outlook, en plus de Computer Use

**Constat.** L'application Outlook n'est pas installée sur ce Mac et Apple Mail n'a aucun compte. La boîte est lue aujourd'hui par Computer Use, dans le Chrome de la session. Une lecture directe ne peut pas réutiliser cette session : ce seraient tes cookies. Elle passe par l'API de Microsoft.

**Choix.** Microsoft Graph avec une connexion OAuth « code d'appareil » (`login.microsoftonline.com/common/oauth2/v2.0/devicecode` et `/token`, `graph.microsoft.com/v1.0/me/mailFolders/inbox/messages`, `Mail.Read offline_access`, `redirect: "error"`) : l'app affiche une adresse et un code dans les réglages (`ConnectorsSection`, avec guide d'inscription intégré), tu te connectes une fois dans ton navigateur, le démon garde le jeton renouvelable encodé `b64:` dans le Trousseau (`thinnytt.outlook` / `refresh`) et le jeton d'accès en mémoire seule. L'approche d'OpenJarvis (IMAP avec un mot de passe d'application) est écartée : Microsoft ne l'accepte plus pour les comptes personnels.

- L'identifiant d'application (UUID Entra) vient d'une variable d'environnement `THINNY_OUTLOOK_CLIENT_ID` ou du Trousseau (`thinnytt.outlook` / `client`), jamais d'un identifiant emprunté à un autre logiciel.
- Outil de l'assistant `read_inbox` (expéditeur, objet, date, aperçu, lu/non lu ; rappelle que Computer Use reste disponible si Outlook n'est pas connecté), routes `GET /api/connectors/outlook`, `PUT|DELETE /api/connectors/outlook/client`, `POST /api/connectors/outlook/signin`, `DELETE /api/connectors/outlook`, `GET /api/connectors/outlook/inbox`.
- La tâche « Test » et Computer Use ne changent pas.

**Gestes de ta part, une fois :** enregistrer une application dans ton compte Microsoft (deux minutes, guide dans les réglages), coller son identifiant, te connecter avec le code affiché.

## 7. Vérification

- **Tests unitaires et e2e :** `bun run test` -> 539 tests verts (59 fichiers), `bun run test:e2e` (`bun test tests`) -> 554 tests verts, 0 échec, 10 507 assertions sur 62 fichiers (dont `tests/e2e-bundle.test.ts`, `tests/native-wake.test.ts`, `tests/native-voice.test.ts`, `assistant-confirmation.test.ts`, `assistant-memory.test.ts`, `skill-choice.test.ts`, `telegram.test.ts`, `outlook-connector.test.ts`, `connectors.test.ts`, `secrets.test.ts`, `settings-panel.test.tsx`, `assistant-thread.test.tsx`, `design-system.test.ts`).
- **Typecheck :** `packages/shared`, `packages/daemon` et tous les fichiers touchés de `packages/ui` passent `tsc` sans erreur. Une seule erreur TypeScript dans le dépôt au moment du relevé : `packages/ui/src/components/SimpleWorkspace.tsx(502,47)`, fichier non suivi créé parallèlement par une autre session (« Modes simple et expert inspirés de nod ») dans le même dépôt, laissé intact.
- **Construction du bundle :** `bun run build:app` réussi (`dist/ThinnyTT.app`, 124 Mo, signature `-` avec exigence d'identifiant fixe `com.thinnytt.app` vérifiée).
- **Pré-vol sur copie isolée de la base réelle** (port 47399, `PATH` réduit `/usr/bin:/bin:/usr/sbin:/sbin`, jeton jetable, `THINNY_SECRETS_STORE=memory`, clé Z.ai depuis le Trousseau sans l'afficher) avec le vrai modèle `glm-5.3-flash` :
  - Confirmation de création et de suppression : `create_schedule` propose « Prévol » sans la créer (`["Test"]`), « oui » nu crée la tâche sur-le-champ sans modèle (`["Test", "Prévol"]`) ; `delete_schedule` propose la suppression sans la supprimer, « oui » nu supprime.
  - Vieillissement de la mémoire avec le vrai modèle : extraction en objet à trois listes vérifiée en conditions réelles : ajout d'un fait (`add`), re-datation d'un fait déjà connu (`seen` : `createdAt 22:17:51Z` -> `updatedAt 22:18:21Z`), oubli d'un fait contredit (`forget` retire le café filtre et ajoute le thé vert).
  - Routes `/api/connectors/telegram`, `/api/connectors/outlook`, `/api/connectors/outlook/inbox` (409 hors connexion) et `/api/computer-use/status` (Accessibilité + Enregistrement d'écran `true`) vérifiées ; copie temporaire supprimée.
- **Vérification en lecture seule sur l'instance relancée** (ThinnyShell PID 30713, thinny-daemon PID 30732, 23:20 CET) : `claude`, `zcode`, `hermes` détectés ; `skillModelChoice: true`, `computerUseEnabled: true`, `alwaysOnMicrophone: false`, Accessibilité et Enregistrement d'écran préservés après rebuild ; tâche « Test » toujours active (`enabled: true`, prochaine exécution `2026-12-14T06:26:00.000Z` = 07:26 CET, `runCount: 10`, non relancée).
- **Ce qui ne peut pas être vérifié sans tes identifiants :** l'échange réel avec `api.telegram.org` (nécessite ton jeton BotFather) et la connexion réelle Microsoft Entra / Graph (nécessite ton inscription d'application et ta connexion navigateur) ; les deux ont été testés bout en bout contre des serveurs simulés.
- **Audit de sécurité Mimosa (scan profond `scan-job-mxm5evuk-be58330b2e191096`, sceau `sha256:171bba13b623ca6e8acd824da0c90b815ffb4acc82abb57f619e3653c5335467`) :** `runStatus: "inconclusive"`, `completeness: "partial"`, preuve statique uniquement (405 fichiers analysés, 9 paquets de dépendances et 0 avis connus, 0 validation dynamique). 115 constats statiques (82 high, 31 medium, 2 low) : 54 high dans `packages/ui/src/api.ts` (requêtes vers les routes locales du démon classées SSRF par l'analyse statique), 45 medium de taint inter-fichiers dans `assistant.ts`/`server.ts`/`orchestrator.ts`, des entrées SQL/commande signalées sur les routes du démon (vérifié à la main : toutes les requêtes SQL de `db.ts` sont paramétrées), `voice.ts:108` (hôte fixe ElevenLabs), et une trentaine de constats dans les scripts tiers vendored sous `skills/` (dont `extract-pptx.py` et `review-with-codex.js`). Aucune affirmation de sécurité absolue ; rapport complet conservé dans `~/.mimosa/security-scans/project-05a2b839ff14df919a1d2fb1/scan-2026-12-13T17-59-57.162Z-00fea1827fdf`.

## 8. Ce qui a été fait sur ta machine

- Premier commit local `6af972e` sur `feat/dsh-harness-features` (aucun distant, aucun push).
- Application reconstruite (`dist/ThinnyTT.app`) et relancée le 13 décembre 2026 à 23:20 CET (ThinnyShell PID 30713, thinny-daemon PID 30732).
- Permissions macOS (Accessibilité, Enregistrement d'écran, Micro, Reconnaissance vocale) conservées sans réinitialisation ; « Micro toujours actif » laissé désactivé ; tâche « Test » laissée active et intacte ; aucune donnée d'une autre app (Hermes, plugin Telegram ZCode, cookies Chrome) n'a été lue ni copiée.
- Sauvegarde de l'arbre dans `~/.thinnytt/backups/thinnytt-tree-2026-12-13-suite-openjarvis.tar.gz`.
- Second commit local sur `feat/dsh-harness-features` regroupant uniquement les fichiers de ce chantier (sans inclure les fichiers non suivis créés parallèlement par l'autre session « Modes simple et expert inspirés de nod »).
