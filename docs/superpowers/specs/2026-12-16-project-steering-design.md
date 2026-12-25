# Project steering: design

Date: 2026-12-16. Status: decided in autonomy, on the word of the owner ("Choisi les recommandations en autonomie"). Nothing is built yet. The implementation plans are four, one per part that ships on its own, in this order (each uses what the ones before built): `docs/superpowers/plans/2026-12-16-project-steering-1-rapport.md` (the tabs, Rapport, branches, the build stamp), `2026-12-16-project-steering-2-actions.md` (actions and their board), `2026-12-16-project-steering-3-skills-agents.md` (skills and agents), `2026-12-16-project-steering-4-context.md` (instructions, preview, models by stage).

## Request

Verbatim, 2026-12-16, with `$using-superpowers`:

> Choisi les recommandations en autonomie
>
> Je veux voir le rapport visuelement sans forcement aller dans un fichier ou autre, un schema et un change log clair, les branches et gestions des branches et ce qui est en production
>
> Je veux voir tout les skills utilisé et les agents aussi  et même les gérer ou adapté
>
> je veux voir le context prompt global du project mais aussi les models définis pour chaque plan implementaiton Tests review etc
>
> pouvoir définir les actions mais aussi un kanban des avancements
>
> je te laisse faire un plan complet utilises plusieurs agents

## How it is read

| What he asks | What exists today | What this design adds |
|---|---|---|
| See the report visually: a schema and a clear changelog | The report is a Markdown file (`docs/architecture/REPORT.md`) with two Mermaid blocks. The console shows only whether it exists and its path (`ProjectInspect.tsx:121-137`). The generator builds a structured form and drops it (`project-report.ts:759`, `:772`). "Changelog" is the English label of the journal: 15 commits over 60 days, no type, no body (`git.ts:203-223`). | A Rapport tab. The report is built from the folder and drawn in the console: dependencies diagram, stack, collapsible tree, entities. A changelog is read from git, typed and grouped by day. |
| Branches, their management, what is in production | The current branch alone. Nothing lists branches. Nothing knows a production branch. Nothing identifies the commit of the running app (`server.ts:101`, a fixed version). | A branch list with ahead and behind, a production reference per project, guarded actions (create, switch, push, delete a merged branch, fetch), and for ThinnyTT itself the build in service. |
| All the skills used and the agents too, managed or adapted | A scope per project (sources and single skills, chosen in the settings). A read-only list in the inspection. No usage recorded. A specialist: tier, model, forget and wake; mission, instructions, triggers and skills cannot be changed (`server.ts:1186-1192`); none is created by hand. | Per project: skills offered and skills really opened, read from the transcripts; a skill read in full; a skill set aside; a note adapting a skill to the project. Specialists editable and creatable by hand. |
| The global context prompt of the project; the model of each stage | An order is one text of five blocks (specialist, skills, project memory, Computer Use, closing note), assembled in `sendMessageToSession` (`orchestrator.ts:1084-1122`). No text of the owner enters it. The model of a turn: specialist, session, agent setting (`orchestrator.ts:1261-1263`). | Project instructions briefed with every order. A preview of the assembled order. The files the agent loads itself, shown. A model per stage (plan, implementation, tests, review, docs) and per tool, the stage read from the order. |
| Define actions; a kanban of progress | The journal lists sessions, scheduled tasks, missions and commits. Nothing can be planned. | Actions of a project on a board of four columns, launched as sessions, following them. |

## Facts the design rests on

Read in the tree on 2026-12-16 (branch `feat/dsh-harness-features`):

- The project view has three tabs: journal, sessions, inspect (`ProjectView.tsx:27`). The Simple shows the journal alone (`SimpleProjects.tsx:49`).
- The console has no graph library, no icon library (hand-drawn SVG in `Icons.tsx`), and one Markdown engine (`streamdown`). Its guards refuse a raw colour outside `:root`, a border that is not neutral, a duration over 200 ms, a lift or a reveal on hover, an em dash, `lucide`, `backdrop-filter` (`packages/ui/tests/design-system.test.ts`).
- The live channel is a WebSocket (`/ws`). The journal is read again at most every 3 s on session, schedule and mission events (`App.tsx:110-159`).
- `buildProjectReport` returns `{ markdown, stack, modules, edges, entities, relations }`; `edges` carry a weight the Mermaid drops (`project-report.ts:136-144`).
- `git.ts` is the only file that runs git (`runGit`, `git.ts:17-62`, a watchdog of 10 s, never throws).
- ThinnyTT has one branch, local and remote: `feat/dsh-harness-features`, two commits ahead of its remote. There is no `main`. Five commits in all, no tag.
- The bundle in service is mixed (daemon of 15:28, interface of 13:54) and carries no commit. `scripts/build-app.sh` writes its Info.plist from a heredoc (`:132-185`).
- An order's blocks, in order: specialist, skills, project memory, Computer Use, closing note. AGENTS.md and CLAUDE.md are left to each agent CLI.
- The model of a turn is passed to the adapter on every turn (`StartTurnOptions.model`, `orchestrator.ts:1273`): claude `--model`, zcode `--model` or `ZCODE_MODEL`, hermes `--model`.
- Each order leaves a transcript note `Skills offered: a, b` (`orchestrator.ts:1137`). Each tool call stores the files it touched (`messages.file_paths`, `extractToolFilePaths`, `adapters/types.ts:499`).
- The phone writes neither settings nor secrets (`isRemotePathAllowed`, `remote-access.ts:40-51`).

## Approaches considered

### The schema

- **A. The structured report, drawn in SVG without a dependency (chosen).** The daemon already computes modules, edges with their weights, entities and relations. Serve them; draw them with a small layered layout written in the project. Light by default (PRODUCT.md), in the tokens of the console, nothing to load until the tab opens.
- B. Render the Mermaid of the file with mermaid.js. One source of truth, but about 3 MB of script and a look of its own to restyle, for a module diagram of three nodes on ThinnyTT.
- C. A graph library (React Flow and a layout engine). Polished pan and zoom, for a dependency that weighs more than the whole console and a second visual language.

### The changelog

- **A. Git history, typed and grouped (chosen).** Read from `git log`, the type read from the subject (conventional commits), grouped by day, merge commits hidden. Always true, nothing to maintain.
- B. A generated `CHANGELOG.md`. One more file to keep in each project, false the day a commit forgets its type.
- C. Built from the recaps of the sessions. True only for what ThinnyTT launched.

### Production

- **A. A reference per project, and a build stamp for ThinnyTT (chosen).** The reference resolves by itself (head of the remote, then `main`, then `master`, then the followed branch) and can be fixed by hand. The build script writes its commit and its date in the bundle, so the app can say what runs against what was built.
- B. Tags and releases. He has no tag, and a tag says nothing of the app in service.
- C. `main` by convention. It does not exist in his repository.

### The context prompt

- **A. Instructions kept by ThinnyTT and briefed with every order, with a preview (chosen).** One text per project, in the base, seen before it is sent.
- B. Write `AGENTS.md` in the folder. It would edit his projects and speak only to the agents that read that file.
- C. The global standing instruction. One text for sixteen projects.

### Models per stage

- **A. A model per stage, per tool, per project, applied where the model of the turn is decided (chosen).** One line in an existing precedence; the adapters do not change.
- B. A session per stage. An order would leave the session it was typed in.
- C. A specialist per stage. The specialists follow lines of work, not steps of a task.

### Actions and their kanban

- **A. A table of actions and a board (chosen).** Planned by hand or by voice, launched as sessions, following them.
- B. Scheduled tasks. They repeat; an action is done once.
- C. The journal. It tells what happened, never what is planned.

### Navigation

- **A. Tabs on the project, the same components in both experiences (chosen).** Six tabs, each with one job, as the settings have one tab per job.
- B. A centre view of its own. One more place to look for a project.
- C. Everything folded into the journal. It would stop being read at a glance.

## The design

### Navigation

A project opens on six tabs, in the Expert (`ProjectView`) and in the Simple (the project screen of `SimpleProjects`):

| Tab | French | English | Holds |
|---|---|---|---|
| `journal` | Journal | Journal | The journal of today, unchanged, with one line more: the count of open actions. |
| `report` | Rapport | Report | Schéma, Changelog, Branches (a second segmented row). |
| `actions` | Actions | Actions | Kanban, Liste. |
| `team` | Compétences et agents | Skills and agents | Skills, then agents. |
| `context` | Contexte | Context | Instructions, preview of an order, files the agent loads, models per stage. |
| `sessions` | Sessions | Sessions | The table of the sessions (Expert alone). |

- `ProjectTabBar` holds the tabs and their state; `ProjectTabBody` draws the tab shown (`projectTabs.ts` names them). Each tab reads its own data there (`useProjectRead`), except the journal: the shell reads it as today (`useProjectJournal`) and hands the result to the body. `ProjectView` (Expert) and `SimpleProjects` (Simple) wrap both in their own header. The Simple does not show `sessions`.
- The tab resets to `journal` when the project changes (during render, never in an effect).
- Each tab reads its own data when it is shown. Today `useProjectInspection` is read even while the journal is shown (`ProjectView.tsx:46-49`): it stops.
- The tab `inspect` disappears. Its summary grid goes to the head of Rapport; its skills go to Compétences et agents; its list of sessions duplicated the tab Sessions and is not kept. `ProjectInspect.tsx` and `useProjectInspection.ts` are deleted; the route `/api/projects/:id/inspect` stays: it feeds the head of Rapport.
- In English the journal tab is labelled "Changelog" today. It becomes "Journal": the word goes to the list of commits.

### Rapport

#### The head

The summary grid of the inspection (path, branch, agent, created, updated, sessions), then a line on the report: its date and whether the file on disk still matches the folder ("à jour" or "antérieur à l'état du dossier"), the buttons `Régénérer le rapport` and `Actualiser`, and the path of the file in a faint line.

#### Schéma

The daemon builds the report from the folder on each reading of the tab (a walk capped at 800 files, as the file is written today), and answers:

```ts
interface ProjectReportView {
  status: ProjectReportStatus;        // present, file, generatedAt: as today
  stale: boolean;                     // the file on disk differs from what the folder gives now
  build: ProjectReportBuildView | null;
}
interface ProjectReportBuildView {
  stack: ReportStack;                 // languages with their file counts, tools
  tree: ReportTreeNode;                // one root, named "."
  modules: Array<{ name: string }>;
  edges: Array<{ from: string; to: string; weight: number }>;
  entities: ReportEntity[];
  relations: ReportRelation[];
  scannedFiles: number;
  capped: boolean;                    // the walk stopped at its cap
}
interface ReportTreeNode {
  name: string;
  kind: "dir" | "file";
  children?: ReportTreeNode[];
  more?: number;                      // entries of this folder not kept
}
```

- `stale` compares the architecture alone: the text from the line `## Stack détectée` to the end, in the file and in the build. The summary table (its count of sessions, its dates) is left out, so a new session does not make the file look old.
- The tree comes from the names of the folder alone (`readdirSync`), as the text block does today. The walk of files (stack, entities, modules) is unchanged. Known limits stay: the report of ThinnyTT ends its walk inside `skills/`.
- `buildProjectTree` becomes two functions: `buildProjectTreeNodes(path)` (depth 5, 40 entries kept per folder, the ignore rules of today) and `renderProjectTree(nodes)` (depth 3, 20 entries, 140 lines: the text of the file, identical to today's).

What the section shows, from top to bottom:

1. **Dépendances entre modules**: a layered graph, left to right. A module is a box with its name; an arrow says who imports whom; its stroke grows with the weight (1 px, then one more up to 4). Hover or focus a module: its arrows stay, the others fade to a quarter of their ink, and a line under the graph reads "Dépend de : a, b" and "Utilisé par : c". One module or none: an empty state says so.
2. **Stack**: the languages as rows (name, a neutral bar proportional to the largest count, the count), the tools as a table (name, kind). When `capped`, a line says the analysis stopped at its cap and the figures do not cover the whole folder.
3. **Arborescence**: the tree, folders open down to depth 2, each with a disclosure triangle and the count of what it holds.
4. **Entités**: the count ("40 entités, 33 relations"), a search by name, chips of kind (Tout, classe, interface, type...), the graph of the relations from top to bottom (an entity the relations name without declaring it is drawn in a fainter stroke), then the table (name, kind, file).

The graph is drawn by one component, `LayeredGraph`, on a pure layout (`reportGraph.ts`): layers by longest path, cycles set aside for the layering and still drawn, four sweeps of barycenter for the order, nodes stacked with a gap of 16 px and columns of 48 px, edges as curves with an arrowhead. `extends` is solid, `implements` dashed, a reference a plain line. Its height is capped at 520 px, then it scrolls. Its colours are the tokens of the console: a box on `--console-strip` with a `--console-line-strong` stroke, arrows in `--console-text-faint`, the yellow of the console on keyboard focus alone. No transition over 150 ms, no lift.

#### Changelog

Read from git on the opening of the section:

```ts
interface ProjectChangelog {
  isRepo: boolean;
  branch: string | null;
  head: CommitRef | null;             // hash, short, subject, at
  production: { ref: string; source: ProductionSource; head: CommitRef | null } | null;
  upstream: string | null;            // origin/<branch> when the current branch follows one
  toShip: number | null;              // commits of the branch not in production
  behind: number | null;              // commits of production not in the branch
  unpushed: number | null;            // commits of the branch not in its remote
  diff: { files: number; insertions: number; deletions: number } | null;   // production...HEAD
  total: number;
  commits: ChangelogCommit[];         // 200 at the most, the newest first
}
interface ChangelogCommit {
  hash: string; short: string; subject: string; rawSubject: string;
  type: CommitType | null; scope: string | null; breaking: boolean;   // breaking: a `!` before the colon
  author: string; at: string; body: string;
  merge: boolean; unpushed: boolean; toShip: boolean;   // toShip: not in production
}
type CommitType = "feat" | "fix" | "docs" | "refactor" | "test" | "chore" | "perf" | "build" | "ci" | "style" | "revert";
```

- A summary band: the branch, how many commits, the production reference and what is left to ship, how many are not pushed. Without a production reference: "Aucune branche de production", and a link to Branches.
- A list grouped by day (Aujourd'hui, Hier, then the date), the newest first. A line: the type in plain words (Ajout, Correction, Documentation, Refonte, Tests, Maintenance, Performances, Intégration, Style, Annulation; nothing for an untyped commit), the subject without its type and scope, the short hash, when, and the mark "non poussé" when it applies.
- A click opens the entry: author, date, scope, body.
- Chips filter by type. Merge commits are hidden and counted ("2 fusions masquées", one click shows them).
- The type is read from the subject: `feat(scope): subject`, `fix!: subject`. Commits beyond 200 are counted ("et N autres").
- The journal keeps its own "Fait" list: nothing moves there.

#### Branches and production

```ts
interface ProjectBranches {
  isRepo: boolean;
  current: string | null;
  dirty: { modified: number; added: number; deleted: number } | null;
  production: { ref: string | null; source: ProductionSource | null; explicit: boolean; head: CommitRef | null };
  local: BranchInfo[];
  remote: BranchInfo[];                // origin/* without HEAD, 60 at the most
  merged: string[];                    // local branches already in production, the production branch apart
  remoteUrl: string | null;
  pullRequestUrl: string | null;       // GitHub or GitLab alone, null elsewhere
  inService: InServiceBuild | null;    // for the project the running app was built from, alone
  canSwitch: { ok: boolean; busySessions: number };
}
interface BranchInfo {
  name: string; isCurrent: boolean; isProduction: boolean;
  head: CommitRef | null; upstream: string | null; ahead: number | null; behind: number | null;
  merged: boolean | null;
}
interface InServiceBuild {
  commit: string | null; commitAt: string | null; builtAt: string | null; dirty: boolean | null;
  commitsSince: number | null;
}
type ProductionSource = "setting" | "main" | "master" | "remote-head" | "upstream";
```

**The production reference.** `productionBranch` on the project, empty by default. Resolved in this order: the reference fixed by hand; the head of the remote (`origin/HEAD`); the first of `origin/main`, `main`, `origin/master`, `master` that exists; the remote followed by the current branch; none. On ThinnyTT today that gives `origin/feat/dsh-harness-features`, with two commits to ship.

**What the section shows.**

- **Production**: the reference and where it comes from, its head, "N à mettre en production" (a click filters the changelog), "N en avance sur la branche", and a select to fix another reference or to return to automatic.
- **En service sur ce Mac**, for ThinnyTT alone: the date of the build, its commit, whether files were modified when it was built, and how many commits came since.
- **Nouvelle branche**: a name and a starting point (the current branch, the production, another local branch). **Actualiser** runs a fetch.
- **Branches locales**: one row each. Name in monospace; the marks "courante", "production", "fusionnée dans la production" (the production branch never wears the last one: it is what the others are held against); the remote it follows and its ahead and behind; its last commit. Actions, always visible: `Activer`, `Pousser`, `Supprimer` (a merged branch alone, never the current nor the production one, in two clicks), and `Demande de fusion` (opens the compare page of GitHub or GitLab in the browser; never a merge from the app).
- **Branches distantes**, folded: a name and its last commit; `Suivre` creates the local branch that follows it.

**The guards.** The daemon, never the interface alone, refuses:

- `Activer`, `Nouvelle branche` and `Suivre` while a session of the folder is at work (`running` or `waiting_approval`, neither closed nor archived): 409, and the interface names the sessions.
- A name that is not a branch name (letters, digits, `_`, `.`, `/`, `-`; never `..`, never a leading dash, 80 characters at the most).
- The deletion of the current branch, of the production branch, or of one not merged (git refuses the last by itself with `-d`).
- Everything from a phone (below).

A failure of git (no network, no right, a conflict of the working tree) is shown as git says it, under the section. A push is one click; a deletion is two.

#### In service: the build stamp

- `scripts/build-app.sh` writes `Contents/Resources/build.json`: `{ commit, commitAt, builtAt, sourcePath, dirty, version }`, read by `bun -e` from the sources at build time.
- The daemon reads it at start (`build-stamp.ts`: next to its binary, then `THINNY_BUILD_STAMP` for the tests) and `/health` answers `build`.
- The branches of the project whose folder is the one the app was built from carry `inService`; `commitsSince` counts the commits after the one of the build.

### Actions

```ts
type ActionStatus = "todo" | "doing" | "review" | "done";

interface ProjectAction {
  id: string; projectId: string; title: string; details: string;
  status: ActionStatus;
  stage: WorkStage | null;            // the stage of its orders, when it has one
  branch: string | null;
  sessionId: string | null;           // the session that carries it
  position: number;                   // its place in its column
  createdAt: string; updatedAt: string; doneAt: string | null;
}
```

- **Create** by hand (a title in one line at the head of the board; details, stage and branch in its editor) or by voice (`create_action`).
- **Launch** (`Lancer`): the first time, a session opens in the project with the action as its order (title, details, and the tag of its stage when it has one) and the action passes to En cours. The next times, the order goes to its session again. The card is placed in its column before the order leaves: an agent that answers at once finds it there.
- **Guards of a launch**: a second launch of the same card while one is in flight is refused (409), as a launch while its session is at work. A launch whose order did not leave restores the cards as they were and closes the session it opened itself (a reused session stays). A daemon restarted between the placing of the card and its order leaves a card En cours on a session at rest: the next launch sends the order to that session, and no second session opens.
- **Follow**: before the actions of a project are read or answered, the daemon aligns each one on its session. An action En cours passes to En revue when its session ended its turn without error and that end came since the launch (a session already at rest before it moves nothing), or when the session is closed or archived. An action En revue passes to Fait when its session is closed or archived. A session in error leaves its action En cours: the card shows the state of the session, and the retry stays on the page of the session.
- **By hand**: a card moves by drag and drop (the drag and drop of the browser, no library) or by its menu `Déplacer vers`. En revue has `Marquer fait`.
- **Columns**: À faire, En cours, En revue, Fait. Fait keeps its last 30 actions and says how many more. Four columns in a row, two under 980 px of centre, one under 640.
- **Card**: title, two lines of details, the stage and the branch as neutral chips, the dot and the time of its session, and its actions: `Lancer`, `Ouvrir`, `Modifier`, `Supprimer` (two clicks).
- **List**: the same actions in one table, by status.
- **The journal** says at its head: "Actions : 2 à faire, 1 en cours, 1 en revue", and one click opens the tab. The line comes only on a project with an open action: an empty board is reached by its tab.
- **The launch of a scheduled task, a mission, an order typed in a session** creates no action: an action is planned, never inferred.
- **Sessions on the board (2026-12-19)**: since most work is launched without a card, the board also stands the sessions of the project that no action carries, and creates none. A session at work, waiting for an agreement or to resume stands in `En cours`, after the cards of actions, one that runs first. A session at rest that began and stayed open stands in `En revue`, six at most, then one line counts the rest and opens the section Sessions. A session opened and never used stands nowhere. A session carried by an action is not drawn twice: the card of its action wears the state of the session.

### Skills

**Used.** Nothing is recorded. The daemon reads the transcripts of the project when the tab is shown:

- *offered*: the notes `Skills offered: ...` of its orders (a skill briefed with an order);
- *opened*: the files of its tool calls under the folder of a skill (the agent read the skill, or a file of its folder).

```ts
interface ProjectSkillUsage { offered: SkillUseStat[]; opened: SkillUseStat[] }
interface SkillUseStat {
  name: string; source: string | null;   // null: a skill of the folder of the project
  path?: string;                         // where a skill of the folder stands
  count: number; sessions: number; lastUsedAt: string | null;
}
```

The history exists from the first day: the last 40 sessions of the project are read. A line at the head says what the two words mean.

**Read.** `Lire` opens the SKILL.md of a skill in the console, rendered as Markdown. A skill of the base is found by its name; a skill of the folder by its path, which must be one the daemon listed.

**Set aside.** The scope of a project gains `excluded`: skills its orders never call on by their words, though their source is chosen or the scope is open. A skill named in full in an order still goes, and a pinned skill too: the hand of the owner wins.

**Adapt.** The scope gains `notes`: a note by skill name, 500 characters at the most, briefed under the line of its skill ("For this project: ..."). A note goes through the gate of a memory note (`isSafeFact`: no key, no password, no order in disguise). A file of the base is never edited: the next sync of the sources would erase it.

**The section, from top to bottom**: Utilisées dans ce projet (offered and opened, each list by its count); Ce que le projet appelle (the sources with their switches and the pinned skills, as the settings tab Projets shows them today, plus Écartées with `Rétablir`); Toutes les compétences (a search of the base, each result with its state for this project: épinglée, écartée, hors périmètre, disponible, and its actions); Compétences du dossier (the skills of the folder alone: `listSkills` reads those of the home too, and they are not the project's).

The editor of the scope is one component, `SkillScopeEditor`, used by this tab and by the settings tab Projets. Its list of results, `SkillSearchList`, is drawn apart so that a static render can test it.

### Agents

- **Agents de code**: one line each (Claude, ZCode, Hermes, ACP: the names the console gives them today), installed or not, and the model the settings give it; `Changer dans les réglages` opens the settings on their tab.
- **Les agents de ce projet**: the specialists, those invited by its sessions first (how many sessions, when the last time), then the others.
- **Manage** (the list of the settings tab Agents gains the same):
  - `Modifier`: name, line of work, mission, instructions, triggers (chips), skills (chips typed by name: a name that is not in the base refuses the save).
  - `Nouvel agent`: the same form empty. A name and at least one trigger are required. It is created on standby.
  - The tier and the model stay as they are. `Oublier` and `Réveiller` stay. There is no hard delete: forgetting is the way out, as today.
- The route of the list says, for a project, how many sessions each specialist took.

### Context

#### Project instructions

- A text by project, `instructions`, 4000 characters at the most, empty by default.
- Briefed with every order of the project, right inside the block of the project memory (the memory stays the outermost thing the agent reads):

```
[ThinnyTT project instructions]
How to work in this project, as its owner wrote it.
<text>
[/ThinnyTT project instructions]
```

- The editor saves as the field is left (as a field of the settings), with its count.
- A text that gives away a key is refused (`givesAwaySecret`: the two checks of a secret of `isSafeFact`, split from its third; the instructions are the owner's, an order in disguise is his to give here).

#### Preview of an order

- The owner types an order; the daemon answers the blocks exactly as `sendMessageToSession` sends them. The assembly moves to a pure module, `order-brief.ts` (`buildOrder`), that answers the prompt and the list of its blocks (name, side, size); the real path and the preview call it. One test proves that an order without instructions and without a tag leaves exactly as before.
- The blocks, as the agent reads them: Computer Use, project memory, project instructions, skills, specialist, the order, the closing note. The memory stays the first thing read.
- The preview never calls a model, creates no session and writes no message. It reads what the turn reads: the specialist the session keeps (the turn matches no trigger when it sends, `orchestrator.ts:1077-1083`; without a session, none), the skills as the turn chooses them (pinned on the session, of the project, by the words of the order).
- Shown: the stage and the model that will run (and where that model comes from: the stage, a specialist, the session, the settings of the tool, the default of the tool), the specialist, the skills with their reason (pinned, project, named, words, specialist), then each block with its size, and the whole prompt folded under `Le prompt complet`. The call takes `{ order, sessionId?, agentType? }`.

#### Files the agent loads itself

- `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` at the root of the folder: present or absent, their size and date, `Lire` (rendered as Markdown; the text is read by its own route, the name being one of the three).
- ThinnyTT shows them and never writes them. A line says which agent reads which (CLAUDE.md by Claude Code, AGENTS.md by ZCode).

#### Models per stage

```ts
type WorkStage = "plan" | "implementation" | "tests" | "review" | "docs";
type StageModels = Partial<Record<AgentType, Partial<Record<WorkStage, string>>>>;
```

- `stageModels` on the project: a model by stage and by tool (claude, zcode, hermes, acp). Nothing set: "Comme la session", and nothing changes.
- **The stage of an order** is read in this order: a tag at its head (`#plan`, `#impl`, `#tests`, `#revue`, `#docs`, and their English and French forms), else its words (the first 240 characters, accents folded: revue, then tests, then documentation, then planification), else implementation. The tag is removed before the order is sent; the transcript keeps the order as it was typed. A tag that names no stage stays (it may be the number of an issue), and a tag alone stays too. The word of the stage is shown in the composer while the order is typed, with the model that will run.
- **The model of a turn** becomes: the stage, else a specialist, else the session, else the setting of the tool, else the default of the tool. The choice of a stage is the most precise choice of the owner for that order, so it comes first; a specialist still yields to a model fixed by hand, as today (`orchestrator.ts:1037`).
- The turn leaves a note in the transcript when the stage chose its model ("Stage: review, model: opus").
- A scheduled task, a mission and a goal round go through the same line: their orders have a stage too.
- **The table**: a row per stage (its name and its tag), a column per tool, a select per cell ("Comme la session", then the models of the catalog of the tool; a model kept that the tool no longer lists stays offered). Saved as it is changed.

### Simple mode

The project screen of the Simple wraps the same `ProjectTabs`, without the tab Sessions. The cards of the board and the rows of the lists are the same.

## Data

### Columns of `projects` (added by `initProjectColumns()`, an `ALTER TABLE` each that tolerates its own presence)

| Column | Content |
|---|---|
| `instructions` | the instructions of the project: `TEXT NOT NULL DEFAULT ''` |
| `production_branch` | the production reference fixed by hand, or NULL |
| `stage_models_json` | `StageModels` as JSON: `TEXT NOT NULL DEFAULT '{}'` |

### A table

```sql
CREATE TABLE IF NOT EXISTS project_actions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'todo',
  stage TEXT,
  branch TEXT,
  session_id TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  done_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_project_actions_open ON project_actions (project_id, status, position);
```

Deleting a project deletes its actions (the foreign key is on, `db.ts:831`). The column `session_id` carries no foreign key, as `sessions.mission_id` does not: a session that is gone leaves its action, and its link is cleared the next time the actions are aligned.

### The scope of a project

```ts
interface ProjectSkillScope {
  sources: string[];
  skills: string[];
  excluded?: string[];                 // 40 at the most
  notes?: Record<string, string>;      // 12 notes at the most, 500 characters each
}
```

Both are absent on a record written before: every reader tolerates their absence. `PATCH /api/projects/:id/skills` becomes partial: a key left out is left as it is, so the settings tab (which sends `sources` and `skills`) never erases an exclusion or a note.

## Routes

All under `/api`, all behind the token of the daemon.

| Method and path | Does |
|---|---|
| `GET /api/projects/:id/report` | The report built from the folder: status, `stale`, the structured build. |
| `GET /api/projects/:id/changelog` | The changelog of git. |
| `GET /api/projects/:id/branches` | The branches, the production reference, what can be done. |
| `PATCH /api/projects/:id` | `instructions`, `productionBranch`, `stageModels`: each key present is written. |
| `POST /api/projects/:id/branches` | Creates a branch from a starting point and activates it. |
| `POST /api/projects/:id/branches/switch` | Activates a local branch, or follows a remote one. |
| `POST /api/projects/:id/branches/push` | Pushes a branch and sets its remote. |
| `DELETE /api/projects/:id/branches/:name` | Deletes a local merged branch. |
| `POST /api/projects/:id/branches/fetch` | Fetches the remote. |
| `GET /api/projects/:id/actions` | The actions of a project, aligned on their sessions first. |
| `POST /api/projects/:id/actions` | Creates an action. |
| `PATCH /api/actions/:id` | Its title, details, stage, branch. |
| `POST /api/actions/:id/move` | Its status and its place. |
| `DELETE /api/actions/:id` | Deletes it. |
| `POST /api/actions/:id/launch` | Opens or reuses its session and sends its order. |
| `GET /api/projects/:id/skills/usage` | Offered and opened. |
| `GET /api/projects/:id/skills/content` | The text of a skill (`?name=` in the base, `?path=` in the folder). |
| `PATCH /api/projects/:id/skills` | The scope, in part or whole (existing route, widened). |
| `POST /api/specialists` | Creates a specialist by hand. |
| `PATCH /api/specialists/:id` | Existing route, widened to domain, mission, instructions, triggers, skills. |
| `GET /api/specialists?project=<id>` | Existing route; adds the use per project. |
| `POST /api/projects/:id/preview-order` | An order as the agent will read it: stage, model and its source, specialist, skills and their reason, the blocks, the whole prompt. Writes nothing. |
| `GET /api/projects/:id/context-files` | The files the agent loads itself: there or not, size, date. |
| `GET /api/projects/:id/context-files/:name` | The text of one of the three files (64 KB at the most). |
| The tools of the assistant | `list_actions`, `create_action`, `move_action`. |

A refused write answers 400 (a bad value), 404 (no such project, action or specialist) or 409 (a guard: sessions at work, a protected branch), always `{ error }`.

Two events join `ServerEvent`: `project_action.updated` and `project_action.deleted`. The interface reads the actions again when they come, and with the journal (the session events move the cards).

## Rules, each a pure function with its test

| Function | Package | Rule |
|---|---|---|
| `parseCommitSubject` | shared | `feat(ui): subject`, `fix!: subject`, `subject`: type, scope, breaking, subject. |
| `parseGitLogDetailed` | shared | The output of `git log` split on its separators; a merge from its second parent. |
| `parseGitForEachRef` | shared | The output of `for-each-ref`: name, head, date, remote, ahead and behind, current. |
| `pickProductionRef` | shared | The order of resolution above. |
| `isValidBranchName` | shared | The name a branch may have. |
| `branchBusySessions` | shared | The sessions that keep a folder from switching. |
| `pullRequestUrl` | shared | The compare page of GitHub, the new merge request of GitLab, else null. |
| `nextActionStatus`, `actionOrder`, `alignActions`, `placeAction`, `countActions` | shared | An action follows its session; the order of its launch; the board after a move. |
| `detectStage`, `parseStageTag`, `normalizeStageModels`, `stageModelsFor`, `pickTurnModel`, `stageHintOf` | shared | The stage of an order; the models of a stage; the model of a turn; what the composer shows. |
| `reportSignature` | daemon | The architecture alone, for `stale`. |
| `buildProjectTreeNodes`, `renderProjectTree` | daemon | The tree as nodes; the text of the file, unchanged. |
| `skillUsageOf` | daemon | Offered from the notes, opened from the files. |
| `heldOut`, `mergeProjectSkills` | daemon | A skill set aside for a project, unless named or pinned; the scope after a partial change. |
| `buildProjectInstructionsBrief`, `buildOrder` | daemon | The block of the instructions; the prompt of an order and its blocks. |
| `layoutGraph` | ui | The layered layout of a graph. |
| `commitBucket`, `visibleCommits`, `groupCommitsByDay` | ui | The changelog filtered and grouped by day. |
| `dropMove` | ui | The move a drop computes. |
| `chipsOf`, `skillState` | ui | The chips of a line typed; the state of a skill for a project. |
| `orderSpecialists` | ui | The specialists of a project, those its sessions invited first. |

## Errors

- A folder that is gone: Rapport says so with the line the console already has ("Le dossier de ce projet n'existe plus."), as the inspection did; Changelog and Branches say nothing else.
- A folder without git: `isRepo: false`, and an empty state in each section.
- Git that fails: its message, cut at 300 characters, in a line under the section.
- A preview without an order: 400.
- Instructions that give away a key: 400, and the registered text stays.
- A read of a skill that is not in the base, or of a path the daemon did not list: 404.
- A context file that is not there, or a name that is not one of the three: 404.

## What a phone may do

A phone reads everything and writes the actions (create, move, launch: following a project away from the Mac is what the phone is for). The preview of an order is a read: its `POST` is allowed. It never writes the branches, the instructions, the models, the scope of the skills nor a specialist: `isRemotePathAllowed` refuses them as it refuses the settings.

## Testing

- Each rule is written with its test first, in a table of cases built from real texts (French and English orders for the stages; real `git log` outputs for the commits).
- The routes are proven on the server of `project-routes.test.ts` (an in-memory base, the quiet adapters). The branches are proven on a repository made for the test: `git init`, two branches, a bare remote in the folder of the test, so a push runs with no network.
- The interface is proven by static rendering in a `LangProvider`, as its tests are; the layout of the graph by its function alone (no two boxes overlap, every arrow joins its boxes); the drag and drop by its handler alone (the move a drop computes), since no engine runs in a test; the line of the composer by the function that computes it (`stageHintOf`) and by a look at the console.
- **Before a part is called made, its builders run on the real paths** (ThinnyTT, `anyDash`, `wag3s-b2b`), read-only from `bun -e` in their package: a suite green on a sample said nothing of a real folder once already.
- Each part ends green: the typecheck of the three packages, their tests run from their own folder, the bundle built, `tests/e2e-bundle.test.ts` by absolute path (8 green).

## Deployment

One deployment at the end of each of the four parts, under the rule of 2026-12-05 (build, deploy and relaunch without asking): no session driven by the daemon running or waiting; `startedAt` of `daemon.json` and the date of the bundle read first, since other sessions build too; the bundle copied to `dist/backup/ThinnyTT-before-<part>-<date>.app`; the daemon and the interface replaced, signed, opened; `/health`, the assets served, the new strings in the script served and the 8 tests of the bundle verified. Nothing is committed: the commit stays his.

## Decisions taken in his place, and where to change each

1. **Six tabs, the tab Inspection dissolved.** Order and names: `projectTabs.ts` (`PROJECT_TABS`).
2. **The journal tab is "Journal" in English too.** `projectJournalTab`, `journalUnavailable` in `i18n.ts`; `projectsOpen`, `projectsUnreadable` in `nodStrings.ts`.
3. **The schema is drawn from the structured report, without a library.** To draw the Mermaid of the file instead: replace `LayeredGraph` by a lazy renderer; the route stays.
4. **The changelog is git, grouped by day, merges hidden.** Chips and grouping in `ChangelogView.tsx`.
5. **Production is a reference that resolves by itself.** The order: `pickProductionRef`. To fix it per project: the select of the section Branches.
6. **Branch actions: create, switch, push, delete merged, fetch. No merge, no pull request from the app.** The routes of `server.ts`.
7. **The model of a stage comes before the specialist, the session and the tool.** `sendMessageToSession`, one line. To have a session win: test the session before the stage.
8. **The stage is read from a tag, else the words, else implementation.** `stages.ts`. A wrong guess costs a model, never a result: the stage is shown before the order is sent.
9. **No tool switch per stage.** The model belongs to the tool of the session; another tool is another session.
10. **The instructions live in ThinnyTT and AGENTS.md is never written.** `project-scope.ts`, `buildProjectInstructionsBrief`.
11. **"Used" is opened by a tool call; "offered" is briefed.** Both are read from the transcripts, nothing is recorded. `skill-usage.ts`.
12. **An exclusion never beats a skill named in full nor a pinned one.** `heldOut`.
13. **An adaptation is a note; a file of the base is never edited.** `buildSkillsBrief`.
14. **A specialist is editable and creatable, never deleted outright.** `SpecialistForm.tsx`, the routes of the specialists.
15. **An action has four columns and follows its session: En cours, then En revue, then Fait when the session closes.** `nextActionStatus`.
16. **The kanban drags with the browser, and every card has its menu to move.** `ActionsBoard.tsx`, `actionsBoard.ts`.
17. **New strings are written in plain UTF-8.** The file holds both today (75 lines with a raw accent, 234 with an escape); no line is rewritten.
18. **A phone writes the actions and nothing else of this design.** `isRemotePathAllowed`.
19. **Nothing committed; a deployment per part.**
20. **The instructions stand between the memory and the skills; the memory stays the first thing read.** `buildOrder` (`order-brief.ts`). To put them elsewhere: the order of the steps in that function.
21. **The preview reads the specialist the session keeps; it matches no trigger.** `previewOrder` (`orchestrator.ts`), as the turn does. To match by triggers there: call `this.specialists.route(order)`.
22. **A tag that names no stage stays in the order.** `parseStageTag` (`stages.ts`).
23. **Only the skills of the folder of a project count as its own.** The filter `origin === "project"` in `skillUsageOf` and `skillContentOf`.
24. **The use of the skills is read on the last 40 sessions of the project.** `SKILL_USAGE_SESSIONS_MAX` (`orchestrator.ts`).
25. **The instructions refuse a key alone, not an order in disguise.** `givesAwaySecret` (`assistant-memory.ts`).

## Out of scope

- Editing a file of the skill base, or the AGENTS.md of a project, through the app.
- Merging, opening a pull request, deleting a remote branch, forcing a push, stashing, tagging.
- Another tool per stage.
- The agents declared as files in `~/.zcode/agents` and `~/.claude/agents`: they belong to each CLI.
- A release or a tag as production; deploying another project from ThinnyTT.
- The caps of the walk of the report (it ends inside `skills/` on ThinnyTT): the quality of the report is another subject.
- A layout of its own for the phone on the new tabs.

## Leads left open

- The module diagram of ThinnyTT has three nodes: the imports of the native shell are not read.
- An action from the list of to-dos of a report page, in one click.
- The stage read by the assistant instead of by words.
- The agents declared as files, listed read-only.
- A model per stage for the assistant itself (it has one model for every job of the daemon today).
