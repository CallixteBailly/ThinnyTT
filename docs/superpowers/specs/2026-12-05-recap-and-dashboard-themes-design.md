# Spécification : récap de fin de tâche et thèmes du tableau de bord

Date : 2026-12-05
Portée : `packages/shared`, `packages/daemon`, `packages/ui`. Rien de natif (Slime, tiroir, shell).
Décisions : prises avec l'utilisateur le 2026-12-05 (questions cadrantes, page de décision, accord sur le design).

## 1. Objectif

1. Quand une tâche lancée sans lui se termine (tâche planifiée, étape de mission de l'assistant), l'utilisateur lit un récap de 3 à 5 lignes en mots simples : ce qui a été fait, le résultat, ce qui demande son attention. Sans nom d'outil, sans chemin, sans étape technique.
2. Le tableau de bord a deux mises en page dans le même style : **Simple** (Bandes de passage, thème par défaut) et **Avancé** (console de mixage enrichie).

## 2. Décisions verrouillées

- Le récap vient d'une **consigne de clôture** ajoutée à l'ordre. Ni réécriture par l'assistant, ni mise en forme seule.
- Seuls les ordres livrés par le planificateur et par la boucle de mission reçoivent la consigne. Un ordre envoyé à la main garde sa réponse directe.
- Structure du thème Simple : Bandes de passage, choisie par l'utilisateur sur la page de décision. Référence `seed:173af02bfc35d87e`, croquis `.impeccable/mocks/decision/simple-signs.html`, contrat dans `packages/ui/.impeccable/surfaces/packages-ui-src-app-tsx.md`.
- Thème affiché à la première ouverture : Simple.

## 3. Le récap

### 3.1 La consigne (démon)

`sendMessageToSession(sessionId, prompt, options)` accepte `options.taskRecap`. Quand il est vrai, une note `RECAP_NOTE` est ajoutée à la fin du texte envoyé à l'agent, après les mémos de compétences et de Computer Use. Le message utilisateur stocké reste l'ordre d'origine.

Texte de la note (en anglais, comme le reste des mémos ; le récap lui-même suit la langue de l'ordre) :

> When the work is done, end your reply with a recap for someone who was away from the screen.
> Write it as a fenced code block whose language is `recap`, in the language of the order above, with 3 to 5 short lines:
> - what was done, in plain words
> - the result
> - what needs the person's attention, if anything
> No tool names, no file paths, no technical steps inside the block. Technical details may follow after the block.

Appelants : `deliverSchedule` (les deux cibles, session reprise ou nouvelle) et la boucle de mission pour chaque ordre d'étape, reprises incluses.

### 3.2 L'analyseur (partagé)

`splitRecap(text)` dans `packages/shared`, exporté pour le démon et l'interface :

- `recap` : le contenu du premier bloc encadré dont la langue est exactement `recap` (sans casse), ou `null`.
- `details` : le texte sans ce bloc.
- `headline` : la première ligne non vide du récap, sans sa puce (`-`, `*`, `1.`), coupée à 140 caractères, ou `null`.

Sans bloc : `{ recap: null, details: text, headline: null }`.

### 3.3 Démon

- `summarizeTurnOutput(text)` : `splitRecap(text).headline`, sinon `truncateSummary(text)`. Les trois adaptateurs l'utilisent pour `TurnResult.summary`, donc pour `lastSummary`. La boucle de mission l'utilise pour `step.lastOutput`.
- `SessionRecord` gagne quatre champs, remplis par le démon :
  - `statusSince` : écrit par `db.updateSession` à chaque changement de `status` (jamais quand le statut ne change pas).
  - `lastTurnMs` : durée du dernier tour, du lancement de l'ordre à sa fin, approbations comprises ; écrit à la fin du tour.
  - `costUsd` : coût cumulé de la session depuis ses usages de tour ; écrit à la fin du tour.
  - `recapAt` : date du dernier récap reçu ; remis à `null` quand un tour finit sans bloc.
- `ScheduleRecord.lastSessionId` : la session de la dernière exécution, pour les deux cibles.
- Migrations additives : `status_since`, `last_turn_ms`, `cost_usd`, `recap_at` sur `sessions`.

### 3.4 Interface

- **Onglet Récap** (premier onglet de l'inspecteur) quand le dernier tour terminé de la session contient un bloc récap et que la session ne tourne pas. Ouvrir une telle session tombe dessus. Un tour qui se termine pendant que la session est ouverte fait apparaître l'onglet sans changer l'onglet courant.
  - Contenu : l'ordre envoyé (deux lignes au plus), l'heure de fin, les lignes du récap en type courant (16 px, la taille du corps de la console) avec une interligne de 1,6, deux boutons secondaires de 24 px : « Voir le détail » (passe à l'onglet Transcript, en bas du fil) et « Copier » (le texte du récap).
  - Une session en échec n'a pas de récap : elle s'ouvre sur son erreur, comme aujourd'hui.
- **Transcript** : un bloc de code de langue `recap` se dessine comme un bloc étiqueté « Récap » en type courant, pas en monospace.
- **Tâches planifiées** : sous la dernière exécution, « Dernier récap : » suivi de la ligne de résumé de la session `lastSessionId`, avec un bouton qui ouvre la session. La ligne dit « Dernier résultat » quand `recapAt` est nul.
- **Repli** : un agent qui ignore la consigne ne produit ni onglet ni ligne de récap ; la session s'ouvre sur son transcript et le tableau de bord montre le début de sa réponse.

## 4. Thème Simple : Bandes de passage

Nouveau composant `SimpleBoard`. Il remplace le jeu de bandes quand `settings.dashboardTheme` vaut `simple`. Le reste de l'écran ne change pas.

- Sessions montrées : les mêmes que les bandes de la console (ouvertes, visibles dans le Slime).
- Groupes dans cet ordre : à valider (`waiting_approval`), en échec (`error`), en cours (`running`). Dans un groupe, la plus récente d'après `statusSince` (à défaut `lastActivityAt`, puis `updatedAt`) vient en tête. L'ordre ne bouge pas tant qu'aucun état ne change.
- Bandeau de 64 px : carré de flèche de 32 px à gauche, de la couleur de l'état dans la liste des sessions (gris `#6f7887` à valider, rouge `#f06a6f` en échec, jaune `#f2b705` en cours) ; temps écoulé depuis `statusSince` en 20 px avec « depuis » dessous ; le titre sur une ligne (16 px, gras, points de suspension) ; une seconde ligne (12 px, gris) : la phrase d'état, puis le projet et l'agent.
  - À valider : « Attend ton accord » suivi du nom de l'outil de l'approbation en attente.
  - En échec : « En échec » suivi du message d'erreur sans son préfixe.
  - En cours : « En cours » suivi de la première ligne de la progression quand elle existe.
- Boutons à droite, toujours visibles : « Ouvrir » ; « Réessayer » en cas d'échec (le mot que la console utilise déjà pour cette action ; le croquis disait « Relancer »). Le bandeau de la session sélectionnée prend le fond actif et la bordure forte.
- Sous les bandeaux, une ligne discrète « 3 terminées · 1 inactive » (groupes non vides seulement). Un clic déplie sur place une ligne par session : carré d'état, titre, ligne de résumé, « il y a », « Ouvrir », « Archiver ». Replié par défaut.
- État vide : « Aucune session ouverte », comme la console.

## 5. Thème Avancé : console enrichie

`ChannelStrip` et son style :

- Bande de 192 px (168 aujourd'hui), titre sur trois lignes.
- Une ligne de résumé sous le titre (12 px, deux lignes) : `lastSummary`, ou la progression pour une session en cours.
- L'état écrit une seule fois. Le mètre reste inchangé.
- Chiffres : activité (« il y a »), durée du dernier tour et coût de la session quand ils existent (format `Intl.NumberFormat` de la langue de l'interface, deux décimales).

## 6. Réglage

- `ThinnySettings.dashboardTheme : DashboardTheme` (`"simple" | "advanced"`), valeur par défaut `"simple"`. `normalizeDashboardTheme` dans le paquet partagé, appliqué par `db.updateSettings` (toute autre valeur donne le défaut).
- Interface : sélecteur segmenté « Simple | Avancé » dans l'en-tête du centre, sur la seule vue du tableau de bord. Un clic envoie `PATCH /api/settings` ; l'événement `settings.updated` change la vue.

## 7. Tests

- Partagé : `splitRecap` (bloc trouvé, puce retirée de la ligne, absence de bloc, clôture mal formée, détail sans le bloc), `normalizeDashboardTheme`.
- Démon : la note ajoutée par `deliverSchedule` et par la boucle de mission, absente d'un ordre manuel ; `summarizeTurnOutput` ; `statusSince` écrit sur changement de statut seulement ; `lastTurnMs`, `costUsd`, `recapAt` à la fin d'un tour ; `lastSessionId` à chaque exécution ; normalisation du réglage.
- Interface : vue Récap (lignes, boutons), onglet présent seulement avec un récap ; `SimpleBoard` (ordre des bandeaux, ligne repliée, boutons) ; chiffres de `ChannelStrip` ; bloc récap dans le transcript ; ligne de récap des tâches planifiées ; clés présentes en français et en anglais.
- Ensemble : `bun run test`, `bun run typecheck`, `impeccable detect --json` sur les fichiers d'interface modifiés, captures à 1440 x 900 des deux thèmes et de l'onglet Récap sur un démon isolé avec des données de démonstration, revue de fin, mise à jour de `DESIGN.md`.
- Sur sa machine : une exécution réelle de la tâche « Test », sur sa parole.

## 8. Hors périmètre

Réécriture du récap par l'assistant, thèmes de couleurs, rail et liste des sessions, ordres tapés à la main, éléments natifs.

## 9. Contraintes

Les 16 règles d'interface de `~/.zcode/AGENTS.md`. Aucun nouveau sondage ni dépendance : tout se calcule sur les sessions ouvertes. Interface en français et en anglais. Construire et relancer l'app se fait sur sa parole seulement.
