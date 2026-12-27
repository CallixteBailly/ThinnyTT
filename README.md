# ThinnyTT

[English](README.md) | [Français](README.fr.md)

**A local macOS app that runs and supervises AI coding agents from one place, by voice or by text, in French and in English.**

![Chat with the assistant: an order given by text, its session at work, an approval to give and a live line](docs/screenshots/en/chat.png)

ThinnyTT drives **Claude Code**, **ZCode**, **Hermes** and any agent that speaks **ACP**. It reads the conversations of **Codex**. It also has an agent of its own, `thinny`, that needs no other tool installed. A floating chibi keeps the open sessions on the desktop. **The assistant** answers in text and out loud, and manages projects, sessions and scheduled tasks.

Everything runs on the Mac: the daemon, the database and the transcripts stay local. Models, agents and connectors call outside only when you configure them.

## Objectives

ThinnyTT is built for one person who runs several AI coding agents in parallel on many local projects, works by voice as much as by keyboard, and looks at the screen in short glances between two tasks.

**The problem.** Each agent has its own terminal, its own transcript and its own way of asking a question. With four or five at work, the state of each one is spread over as many windows: one waits for an approval nobody saw, one failed an hour ago, one finished without telling.

**The goal.** Pilot every agent of the machine from one place: start a conversation, continue one, archive one, follow its progress and give orders without leaving the app you are in. ThinnyTT does its job when you always know, in one glance, what is running, what is waiting and what failed, and can act on it by voice or by text.

**Its place.** A floating companion that carries the open sessions, plus a voice-first assistant that answers out loud and in text. It differs from a control panel in a browser by being local only, driven by voice, and living on the desktop.

**Five principles guide each decision:**

1. **Glanceable first.** The state of every open session reads in under a second, from across the room.
2. **Voice and text are equals.** Anything doable by voice is doable by typing, and answers come in both.
3. **Local and private.** Everything runs on the machine. Secrets come only from the environment or the Keychain.
4. **Light by default.** Nothing is loaded or animated until it is needed.
5. **Plain words.** The interface names things as they are: session, project, running, waiting, failed.

## How it works

| Part | What it is | Where |
| --- | --- | --- |
| The native shell | Objective-C and AppKit. The window, the floating chibi, speech, and a `WKWebView` that holds the console. | `macos/ThinnyShell/` |
| The daemon | Bun and TypeScript. An HTTP and WebSocket server on `127.0.0.1:47321`, the SQLite database, one adapter per agent, the scheduler and the assistant. | `packages/daemon/` |
| The console | React, served by the daemon and drawn in the WebView. | `packages/ui/` |

- The WebView of the console is created when the window opens and destroyed when it closes.
- Agents are command line tools with their own transcripts. ThinnyTT launches them and reads their files; it writes nothing in them.
- Data lives under `~/.thinnytt/`: the database (`thinnytt.sqlite`), the link file of the daemon (`daemon.json`, with its token), the skills and plugins installed from the marketplace, the clock files of the voice and the local voice engine.
- The app builds with the Command Line Tools alone, without Xcode.
- `packages/shared/` holds the types, the HTTP and WebSocket contracts and the registry of the chibis, shared by the daemon and the console.

The [architecture report of the project](docs/architecture/REPORT.md) (in French) describes its modules and entities in detail.

## Features

All screenshots are real captures of the app, version 0.1.0. The console views come from an isolated instance filled with three fictional projects (`atlas-api`, `lumen-website`, `pulse-mobile`) and invented sessions. The floating chibi was captured from a desktop and set on a plain background.

### The floating companion

A chibi stays on the desktop and carries the open sessions: a ring of dots, one per session, coloured by its state, and a count of what it carries. A line above it says how many sessions are active and open. Fourteen chibis are available: five drawn in code, five painted sprite packs and four drawn in pixel art, each pack with an animation for each of the eight states (idle, working, thinking, speaking, needs approval, failed, standby, listening). Left alone, it stirs every 14 to 30 seconds and says a short sentence in a bubble every 26 to 56 seconds and at each event. It is changed from its menu or in Settings > Appearance.

<p align="center">
  <img src="docs/screenshots/chibi.png" alt="The floating chibi on the desktop: a ring of dots, one per session, its badge and the line that counts the active and open sessions" width="188">
</p>

### The assistant, by voice and by text

`Option+Space` starts a voice request. Tap it and the request ends after 1.2 s of silence, or hold the key and release to send. Anything said can be typed in the chat. The assistant answers in text and out loud, in French or in English: ask what is happening, give an order in a project, create or pause a scheduled task, save a memory. Every answer links to the session it is about, and an approval can be given from the chat.

Apple Speech is used by default. A local Qwen3-TTS engine or a cloud provider (Groq, OpenAI, ElevenLabs) can replace the voice. Six clocks are kept for each voice request, and Settings > Voice shows their medians over the last seven days.

### Sessions: what runs, what waits, what failed

- **The Tasks view** lists the sessions at work, the recent ones and the scheduled routines, with one action per line.
- **The page of a session** shows the order, the reasoning of the agent, and each tool call with its input, its output and its duration, plus Tasks, Diff and Context tabs. A follow-up order can be sent with pinned skills.
- **Approvals.** One mode of authorization for every agent, chosen in Settings > Agents or under the composer. "Allow everything", the default, asks nothing. Under "Ask me", a card names the tool and the command before a sensitive action. Allow, deny or open the session.
- **Subagents.** The subagents of a session are listed under it, with their type and their state.
- **Recovery.** A turn is cancelled only when its agent writes nothing for a silence you set (15 minutes by default). An order cut by sleep, a network failure or the limit of the plan is run again once when the cause is gone. A failed session says its cause in plain words, and Retry runs its last order.
- **Sessions started elsewhere.** A session you open in ZCode or Codex appears in the console. A ZCode session at work shows its transcript, read again every four seconds.
- **Titles.** When an agent leaves the start of its first message as a title, the model of the assistant writes one that says the work.

![The Tasks view: sessions at work, recent ones, waiting ones and the scheduled routines](docs/screenshots/en/tasks.png)

<details>
<summary>Three views of a session: its transcript, an approval, its subagents</summary>

![The transcript of a session: the order, the reasoning of the agent and its tool calls with their input and output](docs/screenshots/en/session-transcript.png)

![A session waiting for an approval: the tool, the command, and the buttons Allow and Deny](docs/screenshots/en/session-approval.png)

![A session and its two subagents, one finished and one at work](docs/screenshots/en/session-subagents.png)

</details>

### A report when a task ends, the cause when it fails

When an order ends, its session opens on a **report** written for that order: a headline, what was done, figures before and after, the files that changed and a checklist of what is left for you. When it fails, the session keeps its error until you act, states the cause and, for a limit of the plan, the time it comes back.

<details>
<summary>The report of a finished task and the page of a failed one</summary>

![The report of a finished task: a headline, figures, what changed and a checklist of what is left](docs/screenshots/en/session-report.png)

![A failed session: the cause of the failure in plain words, when the order runs again and the Retry button](docs/screenshots/en/session-error.png)

</details>

### Projects

- **One line per project.** Add a project by its folder, through the folder panel of the Mac, by its path, or by letting ThinnyTT detect the repositories of a folder. Each project has its default agent, its skills, its instructions and its memory.
- **The destinations of a project, the Finder and the removal.** On the card of a project, one line names what a click opens: its addresses first, the ones kept on the project (its production, its staging) then the ones its folder declares, then each server that listens from its folder (`localhost:5173`), and the report of its scheduled tasks. An address and a server open in the browser, a report in ThinnyTT. The addresses kept are kept on the page of the project, under the bar of its local servers. The Projects view ranks the projects by their recent activity and says how long each one has been waiting. Its card shows the folder in the Finder and removes the project from ThinnyTT in two clicks, without touching its folder or its sessions. The `thinnytt://` links of a project and of a report page still open their page in the app, whether the app is already running or not.
- **The addresses found in the folder.** ThinnyTT reads by itself what the folder of a project declares as a production address: the keys that name a site in its files of environment (`PRODUCTION_URL`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_SITE_URL`, `STAGING_URL`...), the `vars` and the routes of a `wrangler`, a `CNAME` file, the configuration of the static site generators, the `homepage` of a `package.json`, the hosts of a Compose file, and the name of the project on Vercel, Firebase, Fly, Heroku or GitHub Pages. A local address, an address with credentials or a key, and any key that names a service (an API, a webhook, a database) are left out. An address built from the name of a platform is shown only once the platform answers; an address written in a file is never contacted. These addresses are read, not changed: an address kept by hand on the project stands in for one that would be found at the same place. On the page of the project, the "Addresses" bar says which file each one comes from.
- **The journal** gathers what was done, what runs and what waits, built from the sessions, the scheduled tasks and the commits.
- **The board** holds actions in four columns (to do, in progress, in review, done). Launch on a card starts a session, and the sessions at work are drawn on it.
- **The report tab** reads the project live: its tree, its stack, the dependencies between its modules, the changelog of its branch sorted by kind, and its branches with their state against the production branch. It writes and refreshes `docs/architecture/REPORT.md` in the project.
- **Local servers.** A bar detects what listens in the folder and offers to launch it when nothing runs.
- **Context** holds the business logic, the schema, the instructions and the models of the project, sent with each of its orders.

![The journal of a project: what is in progress, what waits, what is done](docs/screenshots/en/project-journal.png)

<details>
<summary>The board, the branches, the changelog and the architecture report of a project</summary>

![The board of a project: four columns, a card per action, the sessions at work drawn on it](docs/screenshots/en/project-actions.png)

![The branches of a project: the production branch, the form for a new branch, the local branches with their last commit](docs/screenshots/en/project-branches.png)

![The changelog of a project, one commit per line with its kind](docs/screenshots/en/project-changelog.png)

![The report tab of a project: its summary, the dependencies between its modules, its stack and its tree](docs/screenshots/en/project-report.png)

</details>

### What leaves with an order

The **order preview** shows, before anything runs, the stage read from the order (`#plan`, `#impl`, `#tests`, `#revue`, `#docs`), the model, the specialist, the skills sent and the size of each part of the prompt: the memory, the business logic, the schema, the instructions, the skills and the order itself. The whole prompt can be read.

Skills come from a bundled library of 494 skills from ten pinned sources, from the folders of each project and from those of the user. For each order, a lexical matcher shortlists up to twelve candidates; a skill can be pinned to a session with `/skill <name>` or from the row above the composer.

Each project is configured by its folder. When a folder names a framework the library teaches (React, Next.js, Remix, Preact, Expo, React Native, or Prisma 7 and later), the project works with the general sources, the sources of its framework and its guide; the folder is read when the project is added and at each launch, and a scope set by hand is never touched. The skills of that scope are linked into `.agents/skills` and `.claude/skills` of the project, so the agents launched outside ThinnyTT read them too; the links stay out of the repository. The tab Compétences et agents says where the scope comes from and reads the folder again on demand.

![The order preview: the stage, the model, the skills sent and the size of each part of the prompt](docs/screenshots/en/project-context-preview.png)

<details>
<summary>The context, the skills and the agents of a project</summary>

![The Context tab of a project: its business logic, sent with each of its orders and saved when the field is left](docs/screenshots/en/project-context.png)

![The skills of a project: its sources, their counts and the pinned skills](docs/screenshots/en/project-skills.png)

![The agents of a project: the coding agents detected and the specialists created for it](docs/screenshots/en/project-agents.png)

</details>

### Goals, schedules and budget

- **Goals.** `/goal <objective>` sets the objective of a session. After each successful turn, ThinnyTT sends the goal again until the agent writes `OBJECTIF_ATTEINT` on a line of its own, within limits of rounds, cost and time (10 rounds, USD 5 and 120 minutes by default) and an optional local verifier.
- **Schedules.** A task runs once, at an interval, every day or every week, in a new session or in one it reuses. A task that fell due while the app was closed runs on reopening when less than an hour late. The assistant creates, lists, pauses and deletes tasks by voice or by text.
- **Usage and budget.** The spending of the day and of the month, a forecast for the month, the remaining budget, a monthly limit and a ledger of each turn with its tokens and its cost, exportable as CSV.
- **Commands.** `/goal`, `/pause`, `/resume`, `/stop`, `/retry`, `/skill`, `/close`, `/archive` and `/help` work in the composer of a session.

![Usage and budget: the spending of the month, its forecast, a chart and the ledger of the turns](docs/screenshots/en/usage.png)

### Memory and rules

The assistant keeps memories by area (about you, your preferences, your routines, your lessons) and by stage (mentioned, learned, confirmed, archived). Rules and autonomy hold what you asked once and want kept. Learned skills hold the procedures that worked. Everything is edited, imported and exported as Markdown.

![Memory and rules: four memories with their area, their stage and their date](docs/screenshots/en/memory.png)

### Skills, inventory, marketplace, hooks and commands

- **Inventory.** One page lists every skill, subagent definition, hook, command, plugin and MCP server that Claude Code, ZCode, Hermes, the shared skills folder and each project declare. It is read only, never reads an env block and masks anything that looks like a key.
- **Subagents and specialists.** Create a subagent definition, copy one from a specialist or import it from the inventory. Up to 25 active definitions are passed to Claude Code. Each project has its own specialists.
- **Marketplace.** Search skills.sh or add a plugin marketplace. The preview shows the source, the pinned revision, the files and the scan findings before anything is installed.
- **Hooks and commands.** Rules on eight kinds of event, with four kinds of action and limits per rule. Custom slash commands expand templates with `{args}` or `{1}` to `{9}`.

![The inventory: skills by source, subagent definitions, with a search and filters](docs/screenshots/en/settings-inventory.png)

### Agents, and what each one can do

Five agents can be driven: the built-in `thinny`, Claude Code, ZCode, Hermes and any ACP agent. Codex is read only.

Each adapter declares twelve capabilities, drawn as a matrix in Settings > Agents: finds the sessions of its own tool, continues an earlier session, streams its answer, shows its reasoning, asks before a sensitive action, reports its context use and its tokens, takes the tools of ThinnyTT, honors the tools denied, loads its own skills, runs a scheduled task alone, needs no other tool installed. A dash is a gate closed, not a promise.

The built-in agent is the default. It reads, writes and edits files, lists, searches and runs commands, and on every turn it carries the channel of the daemon: saving a skill, a subagent or a reusable command, the memory, the projects, the schedules, some settings, and the screen tools when Computer Use is on. It asks before leaving the project. It needs a model, by subscription or local.

![The capability matrix: twelve lines, one column per agent, a dot or a dash at each crossing](docs/screenshots/en/agents-matrix.png)

<details>
<summary>The settings of the agents</summary>

![Settings of the agents: default agent, model per agent, compaction, silence before a turn is cancelled, retry of a cut order, programs](docs/screenshots/en/settings-agents.png)

</details>

### Voice, the Mac and the outside world

- **Computer Use.** Three modes: live, dry run (shows the target and posts nothing) and guide (points, circles and draws arrows without ever clicking). A batch stops as soon as you take the keyboard or the mouse back. A click on an element presses through Accessibility when its app is in front, without moving the pointer.
- **Voice shortcuts.** A short spoken order ("scroll down", "next tab", "open Chrome") runs with no model call, in French and in English, while you speak.
- **Readiness.** Settings > Readiness, `bun run doctor` and `GET /api/readiness` say what is missing (a permission, a key, the helper, the link to the Mac app) and which page of System Settings fixes it.
- **Decider.** Four short judgments (is it for me, is it done, is it risky, is the plan stale) come from the model of the assistant, with an offline heuristic as the fallback. A batch stops when the screen no longer matches its plan.
- **Connectors.** Chat through a Telegram bot, read an Outlook inbox, send WhatsApp messages, reach Linear, Notion, n8n and Composio, and the gateway OpenConnector with 1,788 services and 23,306 actions. Keys live in the Keychain or in a local vault.
- **ArtCraft.** The eighteen Crafting Apps of [getartcraft.com](https://getartcraft.com) (PhotoCraft, VectorCraft, DesignCraft, PDFCraft and fourteen others) each ship a helper, `<app>-cli mcp`, that speaks MCP. ThinnyTT finds each app and its helper on the Mac, installs the helper of an app on request from its public release (SHA-256 checked) and removes it, lends the tools to the chat through four discovery tools and to the sessions of the built-in agent (five apps and 80 tools at most). A tool that modifies asks first: the card names the app, the tool, the folder and the input. The folders a call may touch are named in Settings > Plugins, under ArtCraft.
- **From the phone.** Phone access is opt in: pair a device with a temporary six-digit code and revoke it when you want. Name a certificate and its key in the same settings and the built-in listener speaks HTTPS (the phone must trust that certificate); without them it speaks plain HTTP, so keep it on a network you trust. The [Linux notes](scripts/linux/README.md) give a command that writes such a pair. Push notifications are off until you turn them on in the same settings: a paired phone then hears when a session ends, waits for a decision, or a scheduled task fails. The page of the phone must be opened over `https:` for a browser to accept them.

### The pocket: the iPhone, the widget and the watch

The folder `apple/` holds a client for the pocket: a small iPhone application that pairs
with the daemon with the same six digits as the phone access, a widget extension that
draws the glance on the home screen of the iPhone and on the complications of the Apple
Watch, and a small watch application. The token of the device lives in the Keychain; the
phone sends the pairing to the watch over WatchConnectivity, and the watch reads the
glance itself. The core is compiled and tested on the Mac today with `swiftc`, and the
views are compiled for macOS against the real SwiftUI, WidgetKit and AppIntents, to the
end of code generation; nothing is compiled for iOS or for watchOS. The Xcode project is
written by `xcodegen` from `apple/project.yml`; building it on a device waits for Xcode,
which only the owner can add. The steps and the state of what is verified are in
[`apple/README.md`](apple/README.md).

The folder `android/` holds the same client for Android, in three Gradle modules built
with the JDK and the Command Line Tools alone. What it does now:

- The phone application pairs by a link (a QR code and a link on the console) and carries
  four tabs: the glance of the daemon with the approvals that wait, the sessions of the
  Mac with their transcript and an order to send, the scheduled tasks with their runs,
  and the assistant Thinny.
- An approval is answered from the phone, and from the notification itself while the
  application stays closed. A session that ends or fails, an approval that waits and a
  scheduled task that fails each tell it in a notification of its own channel.
- « Surveiller en continu » keeps the link open with the screen off, under a persistent
  notification; the surfaces of Android follow: the widget of the glance, a tile of the
  quick settings and three shortcuts.
- A standalone application for Wear OS reads the sessions and answers an approval from
  the wrist.

The token is sealed under a key of the Android Keystore. The JVM suites, lint and the two
debug APKs run in the continuous integration, and a rehearsal boots emulators to run the
real applications against the real daemon. What the application does, its captures in two
languages by day and by night, and its limits are in [`android/README.md`](android/README.md).

<p>
  <img src="docs/screenshots/android/fr-day/01-home.png" alt="The home of the Android application, the glance and the approvals that wait" width="24%">
  <img src="docs/screenshots/android/fr-day/02-sessions.png" alt="The sessions of the Mac in the Android application" width="24%">
  <img src="docs/screenshots/android/fr-day/05-tasks.png" alt="The scheduled tasks in the Android application" width="24%">
  <img src="docs/screenshots/android/fr-day/07-assistant.png" alt="The assistant Thinny in the Android application" width="24%">
</p>

### Nine themes

Five dark themes (dark, night, slate, forest, plum) and four light ones (light, sepia, glacier, mint). Auto follows the look of the Mac.

![Settings, Appearance: the nine themes as stamps, the fourteen chibis and the animations](docs/screenshots/en/settings-appearance.png)

<p>
  <img src="docs/screenshots/en/chat-light.png" alt="The chat in the light theme" width="49%">
  <img src="docs/screenshots/en/project-actions-light.png" alt="The board of a project in the light theme" width="49%">
</p>

The complete list, with its rules and its limits, is in the [feature inventory](docs/feature-inventory.md).

## Evolution

The design specification is dated December 1, 2026. The first commit is dated December 13, 2026. Since then: more than 250 commits and more than 40 pull requests, all merged into `main`.

| When | What changed | Where |
| --- | --- | --- |
| December 13 | First commit: the console, the floating chibi, the assistant by voice and by text, the sessions of Claude Code, ZCode and Hermes. Same evening: assistant memory, confirmations, Telegram and Outlook. | [6af972e](https://github.com/CallixteBailly/ThinnyTT/commit/6af972e), [0f7f350](https://github.com/CallixteBailly/ThinnyTT/commit/0f7f350) |
| December 14 | Simple and Expert modes, external services (Linear, Notion, n8n, Composio, WhatsApp), the credential vault, the isolated browser. | [5c2c861](https://github.com/CallixteBailly/ThinnyTT/commit/5c2c861) |
| December 15 to 18 | Projects with their own skills, instructions and memory. The journal, the inspection and the architecture report of a project. The live transcript of a session at work in ZCode. The retry of a cut order. Qwen3-TTS as a local voice. Nine colour themes. | [10118dc](https://github.com/CallixteBailly/ThinnyTT/commit/10118dc), [22ceecd](https://github.com/CallixteBailly/ThinnyTT/commit/22ceecd) |
| December 19 | OpenConnector and its 1,788 services. Sessions at work on the board of a project. Business logic and schema of a project. Expert mode closed. Local servers of a project. Motion pass. Settings in a column of pages. Logos of the services. | [#1](https://github.com/CallixteBailly/ThinnyTT/pull/1) to [#9](https://github.com/CallixteBailly/ThinnyTT/pull/9) |
| December 20 | Polish of the whole console: one column, monospace for what is typed or copied, no emoji. A title written by the model for each session. Subagents linked to their mother session. | [#10](https://github.com/CallixteBailly/ThinnyTT/pull/10), [#12](https://github.com/CallixteBailly/ThinnyTT/pull/12) |
| December 21 | The console drawn as an application of the Mac. Subagents read and ranged under their mother session. The inventory of the tools of the agents. Providers with their logos and providers added by hand. Adding a project from the Projects view. | [#13](https://github.com/CallixteBailly/ThinnyTT/pull/13), [#15](https://github.com/CallixteBailly/ThinnyTT/pull/15), [#16](https://github.com/CallixteBailly/ThinnyTT/pull/16), [#18](https://github.com/CallixteBailly/ThinnyTT/pull/18), [#19](https://github.com/CallixteBailly/ThinnyTT/pull/19) |
| December 23 and 24 | Voice shortcuts without a model, and the stop of a batch when the owner takes over. The Codex adapter. Fourteen chibis with an animation per state. Guide, dry run, faster voice, readiness page and decider. The built-in agent and the capability matrix. | [#20](https://github.com/CallixteBailly/ThinnyTT/pull/20) to [#28](https://github.com/CallixteBailly/ThinnyTT/pull/28) |
| December 25 | The built-in agent becomes the default and carries the channel of the daemon on every turn. The chibi lives on its own: gestures and sentences in a bubble. The assistant takes the name of the app: it is called Thinny, in the interface, the code and the documents. | [#29](https://github.com/CallixteBailly/ThinnyTT/pull/29), [#32](https://github.com/CallixteBailly/ThinnyTT/pull/32), [#34](https://github.com/CallixteBailly/ThinnyTT/pull/34) |
| December 25 | The pocket. One preparation of an order and one way to the model; the settings normalized once; commands that run without zsh; a CI on Linux and macOS and a Docker image. The phone speaks to the Mac over HTTPS and reads the glance in one call; the console becomes a phone app under 640 points; a widget on the desktop with the glance of the daemon; push notifications to the paired phone, off until turned on; the Apple project for the iPhone and the watch written and verified without Xcode, with the lead for Android and Wear OS. | [#38](https://github.com/CallixteBailly/ThinnyTT/pull/38) to [#44](https://github.com/CallixteBailly/ThinnyTT/pull/44) |
| December 26 | The pocket on Android: the application of the phone, its widget of the home screen, and the application of the watch with its tile and its complication. Built, tested and linted by the continuous integration; the phone application verified on an emulator, in English and in French. | [#47](https://github.com/CallixteBailly/ThinnyTT/pull/47) |
| December 26 | A review of the design of the console, view by view: the buttons of a line of a field at the height of their field, the chips of a routine at 20 px, the arrows of the month square, a leading of 1.2 for every heading and of 1.5 in the settings, the title of a view on the edge of its column in every view, 16 px under the bar of the sub-tabs of a project, the Marketplace on the rhythm of the settings, and the bubble of a phrase of the chibi held in the column of the sources. | [#49](https://github.com/CallixteBailly/ThinnyTT/pull/49) |
| December 26 | ArtCraft: the eighteen Crafting Apps and their helpers. ThinnyTT finds each app and its helper on the Mac, installs a helper from its public release and removes it, lends the tools of an app to the chat through four discovery tools and to the sessions of the built-in agent, asks before a tool that modifies, and names on a card the app, the tool, the folder and the input. A group of the page Plugins carries the eighteen rows, the folders a call may touch, and their actions. | [#50](https://github.com/CallixteBailly/ThinnyTT/pull/50) |
| December 27 | The mode of authorization: one setting for every agent, "Allow everything" by default, chosen in Settings > Agents or under the composer of the chat. Under "Allow everything", nothing is asked anymore: a request of an agent is allowed at once, the built-in agent runs with no card and a ZCode session runs in yolo. Under "Ask me", the card stays before each sensitive action. The skill base of ThinnyTT is read without asking in both modes, and the key of another tool stays refused without a card. | [#54](https://github.com/CallixteBailly/ThinnyTT/pull/54) |
| December 27 | The projects by activity, with their idle time on each card; two actions per card, Finder and Delete in two clicks, without touching the folder or the sessions; and `thinnytt://` links for a project and for a report, which open their page in the app whether it is already running or not. | [#52](https://github.com/CallixteBailly/ThinnyTT/pull/52) |
| December 27 | The destinations of a project: on its card, a click opens a server that listens from its folder, an address kept on the project or the report of one of its tasks. The addresses are kept on the page of the project. The "Copy link" button goes. | [#65](https://github.com/CallixteBailly/ThinnyTT/pull/65) |
| December 27 | The addresses found in the folder: ThinnyTT reads by itself what a project declares as a production address (files of environment, configurations, Vercel, GitHub Pages, Firebase, Fly, Heroku) and puts them on the card before the local server. An address built from a platform is shown only once the platform answers. | [#71](https://github.com/CallixteBailly/ThinnyTT/pull/71) |
| December 27 | The configuration of a project by its folder: when a project is added and at each launch, ThinnyTT reads what its folder declares (React, Next.js, Remix, Preact, Expo, React Native, Prisma 7 and later) and sets the scope of the project on its own; a scope set by hand is never touched. The skills of that scope are linked into `.agents/skills` and `.claude/skills` of the project, for the agents launched outside ThinnyTT, and stay out of the repository. | [#72](https://github.com/CallixteBailly/ThinnyTT/pull/72) |
| December 27 | The link with the Mac, carried in the pocket: the Android application reads the sessions of the daemon live, sends an order, answers an approval from the phone and from a notification, runs and reads the scheduled tasks, talks to the assistant, and watches continuously under its own notification; the pairing becomes a link beside the widget, the tile of the quick settings and three shortcuts; a Wear OS application reads the sessions and answers an approval from the wrist. The whole is proven on emulators by a rehearsal that runs the real applications against the real daemon, with the captures before and after in two languages, by day and by night. | [feat/link-rehearsal](https://github.com/CallixteBailly/ThinnyTT/tree/feat/link-rehearsal) |

## Roadmap

No dates: the project moves by rounds, each one shipped, verified and merged. What follows is drawn from the open leads of each round.

**Next**

- Voice: verify the guide and the voice rounds on real hardware; stop reading emoji as words; keep two replies from overlapping.
- Computer Use: a safety gate by kind of action, privacy covers, and the selection of a region of the screen.
- Projects: read the architecture report in the console, not only its status; local servers for Docker ports and custom commands.
- Agents: read the running state of Claude Code and Hermes sessions; link the subagents of Claude Code and Hermes to their mother session; a transcript reader for Hermes.

**Then**

- Schedules: skip the model when nothing changed since the last run; a scheduled doctor; open at login.
- The usage and cost of the built-in agent in the ledger.
- A layer of discovery for tools as MCP servers pile up; the tools of ThinnyTT for ZCode sessions.
- A lesson written from a failure into the learned skills.
- The removal of the code of the Expert console.
- The pocket: open `apple/ThinnyTT.xcodeproj` on a machine with Xcode, run the iPhone application and the widget on a real device; run the Android applications on a real phone and on a watch with Wear OS (on the emulators the surfaces ran, a real watch is the hand of the owner), as told in [`android/README.md`](android/README.md).

**Later**

- A screen of its own for the phone; the Mac as a node of a hosted daemon.
- The Linux archive run and verified on a real machine.
- Codex driven, not only read.
- More chibis.
- A complete independent security audit.

## Requirements

- macOS 13 or later, with Apple Command Line Tools (`clang`, `codesign`, `iconutil`). Install them with `xcode-select --install`.
- [Bun](https://bun.sh) 1.2 or later.
- No coding agent is required: the built-in agent runs once a model is configured in Settings > Providers. To drive another tool, install it: Claude Code, Hermes, ZCode with Node.js, or an agent that speaks ACP.
- Optional: the local Qwen3-TTS voices need Apple Silicon, `uv` and about 10.3 GB of free space.

## Build and launch

```sh
git clone https://github.com/CallixteBailly/ThinnyTT.git
cd ThinnyTT
bun install
bun run build:app
open dist/ThinnyTT.app
```

The first time:

1. Grant the macOS permissions asked by the features you use: Microphone, Speech Recognition, Accessibility, Screen Recording.
2. Open Settings > Readiness: it lists what is missing and the page of System Settings that fixes it.
3. Configure a model for the assistant in Settings > Providers. A key saved here lives in the Keychain.
4. Add a project in the Projects view, then give a first order from the chat, or with `Option+Space`.

No API key is needed to start the app. Agent accounts and subscriptions are configured through the agents themselves.

## The widget of the Mac

The app bundles a WidgetKit extension: a small and a medium widget that show the glance of the sessions.

To place it: right click on the desktop, "Edit Widgets", look for ThinnyTT, then add the small or the medium one.

The small widget shows the three counts (running, waiting, failed) and the title of the last result. The medium one lists the sessions at work (four at most, with their agent), the same three counts and the next scheduled run. A tap opens the console on that session. The words follow the language of the system (French or English). The extension reads a glance file the daemon writes into its container: it refreshes when the state changes, and at least every fifteen minutes. A build on a machine without `swiftc` carries no extension, and the build line says so.

## Development

Install the dependencies with `bun install`, then start the daemon and the console in two terminals.

```sh
bun run dev:daemon
```

```sh
bun run dev:ui
```

Vite serves the console at `http://localhost:5173` and proxies the API and WebSocket requests to the daemon on port `47321`.

| Command | Purpose |
| --- | --- |
| `bun run typecheck` | Check all TypeScript workspaces. |
| `bun run test` | Run the daemon, shared and UI tests with Bun. |
| `bun run build:ui` | Build the React console. |
| `bun run build:daemon` | Compile the standalone daemon. |
| `bun run build:app` | Build the macOS app bundle. |
| `bun run test:e2e` | Run the native and bundle integration tests, after building the app. |
| `bun run doctor` | Print the readiness report. |
| `bun run agent check <workspace>` | Run the checks of one workspace (see [the agent commands](.agents/README.md)). |

The [repository guidelines](AGENTS.md) hold the coding, testing and contribution conventions.

## Repository structure

| Path | Contents |
| --- | --- |
| `packages/shared/` | Types, HTTP and WebSocket contracts, the registry of the chibis with their gestures and states. |
| `packages/daemon/` | Bun and TypeScript server, SQLite storage, agent adapters, scheduling and the assistant. |
| `packages/ui/` | React console, components, styles and static assets. |
| `macos/ThinnyShell/` | Native Objective-C shell, desktop companion, speech and the on-demand `WKWebView`. |
| `macos/ThinnyCUA/` | Native helper for Computer Use. |
| `apple/` | The pocket client for iOS and watchOS: the core tested with `swiftc`, the Xcode project described by `project.yml`, the widget and the watch application. |
| `android/` | The pocket client for Android and Wear OS: the core tested on the JVM, the phone application and its widget, the watch application and its tile. |
| `skills/` | Bundled skill sources with their licenses and pinned provenance. |
| `scripts/` | Build scripts and asset tools. |
| `tests/` | Native and bundle integration tests. |
| `docs/` | Usage guide, feature inventory, architecture report, design specifications, plans and screenshots. |

Generated builds and local review captures are excluded from Git.

## Known limits

- The app is built for macOS. The daemon and the console also run on Linux or in a browser (see the [Linux notes](scripts/linux/README.md)), without the floating chibi and Computer Use; that archive has not been verified on a real Linux machine. The container image (`scripts/linux/Dockerfile`) carries `zsh`, `git` and the certificates, and `THINNY_SHELL` names the shell of a machine that has none of the usual ones.
- Codex is read only: ThinnyTT shows its conversations and does not start a session in it.
- The running state of a session started elsewhere is read for ZCode only. The adapters of Claude Code and Hermes read no running state, and Hermes has no transcript reader.
- The fluency of the voice depends on the voices installed on the Mac. Without a Premium or Enhanced voice, the default voice is the one of the system.
- Launching by double-click was seen to leave some Claude sessions hanging. Launching from a terminal works. The cause is not identified.
- The project is young and has not had a complete independent security audit. Its automated audits are inconclusive so far. ThinnyTT launches commands through agents and can drive the Mac when Computer Use is on: review the approvals and the permissions you give it.

## Configuration and documentation

- [Usage guide](docs/usage.md): sessions, goals, scheduling, the chibi, skills, voice, memory and connectors.
- [Feature inventory](docs/feature-inventory.md): every feature with its rules and its limits.
- [Architecture report](docs/architecture/REPORT.md): modules and entities of the project, generated by the daemon (in French).
- [Environment example](.env.example): the optional environment variables. API keys are read from the environment or from the Keychain.
- [Product overview](PRODUCT.md): the intended experience and the product principles.
- [Design reference](DESIGN.md): the decisions of the interface.
- [Linux notes](scripts/linux/README.md): the standalone daemon and the console in a browser. Build an archive with `bash scripts/build-linux.sh`.

## License

The code of ThinnyTT is available under the [MIT License](LICENSE).

Third-party skills and components keep their own licenses: see the license files in their directories and the `SOURCE.json` files under `skills/` for their versions and provenance. The painted chibis are sprites of SpriteCanvas and the pixel art monsters are by LuizMelo, both under the CC0 licence.
