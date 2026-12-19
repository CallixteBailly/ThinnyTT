# The settings in a column of pages: design

Date: 2026-12-19. Status: decided in autonomy, under the standing grant on ThinnyTT (build, deploy and relaunch without asking at each step). One round, shipped in one piece.

## Request

Verbatim, 2026-12-19:

> Utilises les même vocabulaire que les settings de T3 ou passeo et separe de la même maniere pour que les gens ne ce perde pas dans les reglages et tout les settings doit être dispobible et bien split

## How it is read

| What he asks | What existed | What this round does |
|---|---|---|
| The words of the settings of T3 Code or Paseo | Ten tabs in a wrapping row: Général, Assistant, Clés API, Voix, Agents, Compétences, Projets, Contrôle du Mac, Messages, Services externes. | Fifteen pages with the names both apps share where they have the page (General, Appearance, Voice, Providers, Notifications, Projects, Plugins, Browser, Devices), else the name of one of them (Secrets, Usage, More), else the name ThinnyTT already had (Assistant, Compétences, Contrôle du Mac). |
| The same separation, so that nobody gets lost | One flat row of ten, four of them holding two subjects each. | A column of pages in four groups, with a search at its top, as T3 Code draws it: Préférences, Agents, Connexions, Plus. |
| Every setting available, well split | Four settings had no door in the settings: the programs that launch the agents, the standing instructions and the writing style, the monthly limit and the alert per task, the quiet hours. | Each has its page. The views that already showed them (Activité et budget, Mémoire et règles) keep their controls: the same setting through a second door, never another value. |

## Facts the design rests on

Read in the source of `pingdotgg/t3code` and `getpaseo/paseo` on 2026-12-19.

- **T3 Code** draws its settings as a vertical sidebar with a search at its top (`Search settings`, `No settings found`), in five groups: Preferences (General, Appearance, Chat, Keybindings, Voice), Agents (Providers, Scheduled tasks), Code (Projects), Connections (Environments, Secrets), More (Maintenance, About). A row of a result names the page that holds it; choosing it opens the page.
- **Paseo** draws a vertical sidebar in two groups, without a search: This device (General, Appearance, Notifications, About) and Host (Providers, Agent profiles, Projects, Workspaces, Voice, Usage, Plugins, Devices, Daemon). A sub-page has a back button.
- In ThinnyTT, before this round: `agentBinaries` was read by the daemon with no control in the console; `standingInstruction`, `writingStyle`, `quietHours*` were set in Mémoire et règles alone; `monthlyBudgetUsd`, `taskCheckInUsd` in Activité et budget alone.
- A page that holds two subjects makes its own rows twice as long to find: Messages held Telegram, WhatsApp and Outlook; Contrôle du Mac held Computer Use, the isolated browser and the passwords; Général held the colours, the language, the agent of a new session and the phone.

## Where each page comes from

| Page (FR / EN) | Group | T3 Code | Paseo | ThinnyTT before |
|---|---|---|---|---|
| Général / General | Préférences | General | General | Général (language alone) |
| Apparence / Appearance | Préférences | Appearance | Appearance | Général |
| Voix / Voice | Préférences | Voice | Voice | Voix |
| Notifications | Préférences | (Notifications, in General) | Notifications | Messages (Telegram, WhatsApp) |
| Fournisseurs / Providers | Agents | Providers | Providers | Assistant (model, key) and Clés API (BYOK) |
| Assistant | Agents | (Agent profiles) | Agent profiles | Assistant |
| Agents | Agents | (Threads, Scheduled tasks) | Agent profiles | Agents, and the agent of a new session (Général) |
| Compétences / Skills | Agents | (Tools) | Tools & prompts | Compétences |
| Projets / Projects | Agents | Projects | Projects, Workspaces | Projets |
| Plugins | Connexions | (conditional Tools) | Plugins | Services externes, and Outlook (Messages) |
| Contrôle du Mac / Mac control | Connexions | (Devices) | (Devices) | Contrôle du Mac (Computer Use) |
| Navigateur / Browser | Connexions | Browser | (none) | Contrôle du Mac |
| Coffre-fort / Secrets | Connexions | Secrets | (none) | Contrôle du Mac |
| Appareils / Devices | Connexions | Devices | Devices | Général |
| Usage | Plus | (none) | Usage | Activité et budget (a view, not a setting page) |

## Decisions taken in his place, and where to change each

| Decision | Why | Where to change it |
|---|---|---|
| A search at the top of the column | T3 Code has one, Paseo none. Fifteen pages need it: a reader who looks for "Telegram" should not have to know it sits under Notifications. | `SettingsNav` (`SettingsPanel.tsx`), `searchSettings` and the words of each page (`settings/settingsNav.ts`). |
| A search by the beginning of a word, in both languages | A request read as a substring answered `rapide` to `api`. A page is found when every word of the request begins a word of the page, accents and case aside; a page whose name answers comes first. | `searchSettings` (`settingsNav.ts`). |
| Four groups: Préférences, Agents, Connexions, Plus | The groups of T3 Code, with the two that hold nothing here left out (More kept for Usage alone). Paseo's This device / Host says nothing to a reader who owns one Mac. | `SETTINGS_GROUPS` (`settingsNav.ts`); the words `groupPreferences`, `groupAgents`, `groupConnections`, `groupMore` (`settingsStrings.ts`). |
| No page About | The version is in the sheet of the app; a page that holds one line is a page to skip. | Add a page to `SETTINGS_GROUPS`, `TAB_LABEL`, `WORDS`, and its pane in `SettingsPanel.tsx`. |
| The agent of a new session sits with the agents | It says which agent launches, like the models and the programs do. | First group of `settings/AgentsPane.tsx`. |
| The key of the assistant joins the keys of the providers, under Fournisseurs | The key opens the model: both are what answers the assistant. | `ProvidersPane` (`settings/SettingsPages.tsx`), `settings/AssistantModelPane.tsx`. |
| Outlook sits in Plugins with the services outside | It is an account the assistant acts on, as Linear or n8n are; the automatic preparation that reads the inbox follows it. | `PluginsPane` (`SettingsPages.tsx`), `MessagesPane` and its `parts`. |
| The isolated browser and the passwords have their own pages | T3 Code sets Browser and Secrets apart; with Computer Use they made one page of three subjects. | `BrowserPane`, `VaultPane`, `MacControlPane`. |
| What could be set nowhere has its page | "Tout les settings doit être disponible." The views that showed them keep their controls: a second door. | `AgentsPane` (Programmes), `settings/AssistantRulesGroup.tsx`, `settings/UsagePane.tsx`. |
| The column is a navigation, not a row of tabs | Fifteen pages that open in place are a navigation, as in both apps: `nav`, `aria-current="page"`, one stop of the keyboard, the arrows walk the pages shown. | `SettingsNav` (`SettingsPanel.tsx`). |
| Under `879px` of the area of the view, the column comes back above the pages | The window of the app goes down to `900 x 600`: the column would leave no room to the rows. | The container query at the end of `settings-nav.css`. |

## What is not covered, and why

- The Expert console: its mode is closed by a flag since 2026-12-19; the settings mounted as its centre view take the same column.
- `slimeVisible` is a command of the menu of the shell, `voiceHotkey` and `remoteAccessPort` are read by nothing in the console: they are not pages.
- The daemon changes in one place only: the English sentence of the OpenConnector gate (`packages/shared`), which names the page Plugins now. A card created before keeps its sentence and is still read in French.

## Testing

Read on a clean export of the tree of the commit, away from the folder another session was writing in: 667 tests of the interface, the types of the interface, of the shared package and of the daemon clean, the 28 tests of the policy of OpenConnector.

- `tests/settings-nav.test.tsx`: the four groups and their fifteen pages, the names in both languages, one page open and one stop of the keyboard, the search field, the results and their words, the empty state, the search by beginning of word, the arrows.
- `tests/settings-pages.test.tsx`: fifteen pages with no form; the rows each page owns and no other page shows; what each page holds and in which order; the four settings that had no page.
- `tests/settings-panel.test.tsx`, `settings-byok.test.tsx`, `appearance-group.test.tsx`, `phone-group.test.tsx`: the pages that moved, the dots, the key of the assistant.
- Before and after on two rehearsal consoles, control by control: the 138 labels of the rows of before are all found after (145 rows before, 155 after); the two groups renamed are followed (`Modèle et accès` to `Assistant`, `Fournisseurs` to `Clés API`).
