# Rapport d'architecture : ThinnyTT

Rapport généré par ThinnyTT le 2026-12-16T22:51:46.065Z.
Régénération : bouton « Régénérer le rapport » de l'inspection du projet, ou `POST /api/projects/4fc98275-7934-42d6-b06c-0121ef9e11c1/report`.

## Résumé du projet

| Champ | Valeur |
| --- | --- |
| Chemin | `/Users/anthonybailly/Projects/ThinnyTT` |
| Branche git | `feat/dsh-harness-features` |
| Agent par défaut | `claude` |
| Créé le | 2026-12-02T07:39:04.942Z |
| Dernière mise à jour | 2026-12-15T22:09:59.030Z |
| Dossier présent | oui |
| Sessions enregistrées | 220 |

## Stack détectée

### Langages

| Langage | Fichiers |
| --- | --- |
| JavaScript | 290 |
| TypeScript | 285 |
| Objective-C | 20 |
| C | 13 |
| CSS | 6 |
| Shell | 3 |
| HTML | 2 |
| Python | 1 |

### Frameworks et outils

| Nom | Type |
| --- | --- |
| TypeScript | framework |
| React | framework |
| Vite | framework |
| Node.js (package.json) | runtime |
| Bun (bun.lock) | package manager |

## Arborescence du projet

```text
.
├── docs/
│   ├── plans/
│   │   ├── 2026-12-03-deepseek-harness-features.md
│   │   ├── 2026-12-03-ecc-skills-base.md
│   │   ├── 2026-12-03-plugin-sources.md
│   │   ├── 2026-12-04-computer-use-in-sessions.md
│   │   ├── 2026-12-04-voice-wake-word.md
│   │   ├── 2026-12-13-openjarvis-apports.md
│   │   └── 2026-12-13-suite-openjarvis.md
│   └── superpowers/
│       ├── plans/
│       │   ├── 2026-12-05-recap-and-dashboard-themes.md
│       │   ├── 2026-12-16-project-steering-1-rapport.md
│       │   ├── 2026-12-16-project-steering-2-actions.md
│       │   ├── 2026-12-16-project-steering-3-skills-agents.md
│       │   └── 2026-12-16-project-steering-4-context.md
│       └── specs/
│           ├── 2026-12-01-thinnytt-design.md
│           ├── 2026-12-05-recap-and-dashboard-themes-design.md
│           ├── 2026-12-05-session-page-design.md
│           └── 2026-12-16-project-steering-design.md
├── macos/
│   ├── ThinnyCUA/
│   │   └── main.m
│   └── ThinnyShell/
│       ├── src/
│       │   ├── AppDelegate.h
│       │   ├── AppDelegate.m
│       │   ├── DaemonBridge.h
│       │   ├── DaemonBridge.m
│       │   ├── HotkeyManager.h
│       │   ├── HotkeyManager.m
│       │   ├── main.m
│       │   ├── MainWindowController.h
│       │   ├── MainWindowController.m
│       │   ├── SlimeCanvasView.h
│       │   ├── SlimeCanvasView.m
│       │   ├── SlimePanelController.h
│       │   ├── SlimePanelController.m
│       │   ├── ThinnyModels.h
│       │   ├── ThinnyModels.m
│       │   ├── ThinnyQuickButton.h
│       │   ├── ThinnyQuickButton.m
│       │   ├── ThinnyQuickView.h
│       │   ├── ThinnyQuickView.m
│       │   └── ThinnySlime.h
│       │   └── … (7 autres)
│       └── tests/
│           ├── quick-view-main.m
│           ├── slime-main.m
│           ├── voice-recognition-main.m
│           └── wake-phrase-main.m
├── packages/
│   ├── daemon/
│   │   ├── src/
│   │   │   ├── adapters/
│   │   │   ├── assistant-confirmation.ts
│   │   │   ├── assistant-memory.ts
│   │   │   ├── build-stamp.ts
│   │   │   ├── commands.ts
│   │   │   ├── composio-connector.ts
│   │   │   ├── computer-use-brief.ts
│   │   │   ├── computer-use-ipc.ts
│   │   │   ├── computer-use-mcp.ts
│   │   │   ├── computer-use-tools.ts
│   │   │   ├── computer-use.ts
│   │   │   ├── connector-error.ts
│   │   │   ├── connectors.ts
│   │   │   ├── db.ts
│   │   │   ├── git.ts
│   │   │   ├── harness.ts
│   │   │   ├── index.ts
│   │   │   ├── integrations.ts
│   │   │   ├── isolated-browser.ts
│   │   │   └── assistant.ts
│   │   │   └── … (41 autres)
│   │   ├── tests/
│   │   │   ├── support/
│   │   │   ├── acp-client.test.ts
│   │   │   ├── adapters.test.ts
│   │   │   ├── agent-environment.test.ts
│   │   │   ├── assistant-confirmation.test.ts
│   │   │   ├── assistant-memory.test.ts
│   │   │   ├── build-stamp.test.ts
│   │   │   ├── chat-transcript.test.ts
│   │   │   ├── compaction.test.ts
│   │   │   ├── composio-connector.test.ts
│   │   │   ├── computer-use-and-providers.test.ts
│   │   │   ├── computer-use-sessions.test.ts
│   │   │   ├── connectors.test.ts
│   │   │   ├── db.test.ts
│   │   │   ├── discovery-refresh.test.ts
│   │   │   ├── git-branches.test.ts
│   │   │   ├── harness-commands-schedules.test.ts
│   │   │   ├── harness-features.test.ts
│   │   │   ├── integrations-routes.test.ts
│   │   │   └── integrations.test.ts
│   │   │   └── … (48 autres)
│   │   ├── package.json
│   │   └── tsconfig.json
│   ├── shared/
│   │   ├── src/
│   │   │   ├── branches.ts
│   │   │   ├── changelog.ts
│   │   │   ├── index.ts
│   │   │   └── report.ts
│   │   ├── tests/
│   │   │   ├── branches.test.ts
│   │   │   ├── changelog.test.ts
│   │   │   ├── protocol.test.ts
│   │   │   ├── recap.test.ts
│   │   │   └── report.test.ts
│   │   ├── package.json
│   │   └── tsconfig.json
│   └── ui/
│       ├── public/
│       │   ├── apple-touch-icon.png
│       │   ├── icon-192.png
│       │   ├── icon-512.png
│       │   └── manifest.webmanifest
│       ├── scripts/
│       │   └── make-icons.ts
│       ├── src/
│       │   ├── components/
│       │   ├── api.ts
│       │   ├── App.tsx
│       │   ├── console.css
│       │   ├── headSubtitle.ts
│       │   ├── i18n.ts
│       │   ├── integrationsStrings.ts
│       │   ├── journalRefresh.ts
│       │   ├── main.tsx
│       │   ├── nodStrings.ts
│       │   ├── projectTabs.ts
│       │   ├── projectUtils.ts
│       │   ├── reportGraph.ts
│       │   ├── reportRules.ts
│       │   ├── scheduleForm.ts
│       │   ├── scheduleLabels.ts
```

## Dépendances entre modules

Les flèches disent qui importe qui, d'un dossier du projet à l'autre.

```mermaid
graph LR
  packages_daemon["packages/daemon"]
  packages_shared["packages/shared"]
  packages_ui["packages/ui"]
  packages_ui --> packages_shared
  packages_daemon --> packages_shared
```

## Entités principales

| Entité | Type | Fichier |
| --- | --- | --- |
| ThinnyWeakScriptHandler | interface | `macos/ThinnyShell/src/MainWindowController.m` |
| ThinnyDrawerPanel | interface | `macos/ThinnyShell/src/SlimePanelController.m` |
| ThinnyFlippedView | interface | `macos/ThinnyShell/src/SlimePanelController.m` |
| ThinnyQuickRowView | interface | `macos/ThinnyShell/src/SlimePanelController.m` |
| ThinnyRenderJob | interface | `macos/ThinnyShell/src/VoiceController.m` |
| Agreement | type | `packages/daemon/src/assistant-confirmation.ts` |
| ChatTurn | interface | `packages/daemon/src/assistant-memory.ts` |
| FactUpdate | interface | `packages/daemon/src/assistant-memory.ts` |
| BuildStamp | interface | `packages/daemon/src/build-stamp.ts` |
| CommandDescriptor | interface | `packages/daemon/src/commands.ts` |
| ParsedCommand | interface | `packages/daemon/src/commands.ts` |
| SessionCommandResult | interface | `packages/daemon/src/commands.ts` |
| ComposioConnector | class | `packages/daemon/src/composio-connector.ts` |
| ComposioHost | interface | `packages/daemon/src/composio-connector.ts` |
| ComposioConnectorOptions | interface | `packages/daemon/src/composio-connector.ts` |
| ComposioAccount | interface | `packages/daemon/src/composio-connector.ts` |
| ComposioStatus | interface | `packages/daemon/src/composio-connector.ts` |
| ComposioTool | interface | `packages/daemon/src/composio-connector.ts` |
| ComputerUseSocketServer | class | `packages/daemon/src/computer-use-ipc.ts` |
| ComputerUseIpcRequest | interface | `packages/daemon/src/computer-use-ipc.ts` |
| ComputerUseIpcReply | interface | `packages/daemon/src/computer-use-ipc.ts` |
| ComputerUseIpcOutcome | interface | `packages/daemon/src/computer-use-ipc.ts` |
| ComputerUseExecutor | interface | `packages/daemon/src/computer-use-ipc.ts` |
| ConnState | interface | `packages/daemon/src/computer-use-ipc.ts` |
| LineWriter | interface | `packages/daemon/src/computer-use-ipc.ts` |
| SocketReader | interface | `packages/daemon/src/computer-use-ipc.ts` |
| ComputerUseSocketCall | type | `packages/daemon/src/computer-use-mcp.ts` |
| ComputerUseToolSchema | interface | `packages/daemon/src/computer-use-tools.ts` |
| ComputerUseService | class | `packages/daemon/src/computer-use.ts` |
| ComputerUseRunner | type | `packages/daemon/src/computer-use.ts` |
| ConnectorError | class | `packages/daemon/src/connector-error.ts` |
| ServiceRequestOptions | interface | `packages/daemon/src/connector-error.ts` |
| ConnectorsService | class | `packages/daemon/src/connectors.ts` |
| ConnectorStores | interface | `packages/daemon/src/connectors.ts` |
| ConnectorsOptions | interface | `packages/daemon/src/connectors.ts` |
| ApiReply | interface | `packages/daemon/src/connectors.ts` |
| ThinnyDatabase | class | `packages/daemon/src/db.ts` |
| SessionListFilters | interface | `packages/daemon/src/db.ts` |
| UpsertDiscoveredSessionInput | interface | `packages/daemon/src/db.ts` |
| ProjectRow | interface | `packages/daemon/src/db.ts` |

## Diagramme de classes

```mermaid
classDiagram
  class ThinnyWeakScriptHandler {
    <<interface>>
  }
  class ThinnyDrawerPanel {
    <<interface>>
  }
  class ThinnyFlippedView {
    <<interface>>
  }
  class ThinnyQuickRowView {
    <<interface>>
  }
  class ThinnyRenderJob {
    <<interface>>
  }
  class Agreement {
    <<type>>
  }
  class ChatTurn {
    <<interface>>
  }
  class FactUpdate {
    <<interface>>
  }
  class BuildStamp {
    <<interface>>
  }
  class CommandDescriptor {
    <<interface>>
  }
  class ParsedCommand {
    <<interface>>
  }
  class SessionCommandResult {
    <<interface>>
  }
  class ComposioConnector
  class ComposioHost {
    <<interface>>
  }
  class ComposioConnectorOptions {
    <<interface>>
  }
  class ComposioAccount {
    <<interface>>
  }
  class ComposioStatus {
    <<interface>>
  }
  class ComposioTool {
    <<interface>>
  }
  class ComputerUseSocketServer
  class ComputerUseIpcRequest {
    <<interface>>
  }
  class ComputerUseIpcReply {
    <<interface>>
  }
  class ComputerUseIpcOutcome {
    <<interface>>
  }
  class ComputerUseExecutor {
    <<interface>>
  }
  class ConnState {
    <<interface>>
  }
  class LineWriter {
    <<interface>>
  }
  class SocketReader {
    <<interface>>
  }
  class ComputerUseSocketCall {
    <<type>>
  }
  class ComputerUseToolSchema {
    <<interface>>
  }
  class ComputerUseService
  class ComputerUseRunner {
    <<type>>
  }
  class ConnectorError
  class ServiceRequestOptions {
    <<interface>>
  }
  class ConnectorsService
  class ConnectorStores {
    <<interface>>
  }
  class ConnectorsOptions {
    <<interface>>
  }
  class ApiReply {
    <<interface>>
  }
  class ThinnyDatabase
  class SessionListFilters {
    <<interface>>
  }
  class UpsertDiscoveredSessionInput {
    <<interface>>
  }
  class ProjectRow {
    <<interface>>
  }
  ThinnyWeakScriptHandler --|> NSObject : extends
  ThinnyDrawerPanel --|> NSPanel : extends
  ThinnyFlippedView --|> NSView : extends
  ThinnyQuickRowView --|> ThinnyFlippedView : extends
  ThinnyRenderJob --|> NSObject : extends
  ConnectorError --|> Error : extends
  ToolRefusal --|> Error : extends
  DaemonIntegrationTools ..|> IntegrationTools : implements
  ScheduleValidationError --|> Error : extends
  MemorySecretStore ..|> SecretStore : implements
  KeychainSecretStore ..|> SecretStore : implements
  AcpAgentAdapter ..|> AgentAdapter : implements
  ClaudeAdapter ..|> AgentAdapter : implements
  HermesAdapter ..|> AgentAdapter : implements
  ZCodeAdapter ..|> AgentAdapter : implements
  BranchInfo --|> BranchRef : extends
  SkillSourceInfo --|> SkillBaseInfo : extends
  UiSession --|> SessionRecord : extends
  UiDaemonSnapshot --|> Omit : extends
  WhatsAppStatusPayload --|> KeyServiceStatusPayload : extends
  ArchitectureDeltaError --|> Error : extends
  DiagnosticError --|> Error : extends
  PrPackError --|> Error : extends
  OutputPathError --|> Error : extends
  PortablePathError --|> Error : extends
  SvgExportError --|> Error : extends
  WorkflowLayoutFeedback --|> Error : extends
  FileIdentityChangedError --|> Error : extends
  ManifestWithdrawnError --|> Error : extends
  CachePathChangedError --|> Error : extends
  CacheOperationRaceError --|> Error : extends
  OperationFencedError --|> Error : extends
  UpdateContractError --|> Error : extends
  StoryChoreographyError --|> Error : extends
```

## Relations des entités

| De | Relation | Vers |
| --- | --- | --- |
| ThinnyWeakScriptHandler | extends | NSObject |
| ThinnyDrawerPanel | extends | NSPanel |
| ThinnyFlippedView | extends | NSView |
| ThinnyQuickRowView | extends | ThinnyFlippedView |
| ThinnyRenderJob | extends | NSObject |
| ConnectorError | extends | Error |
| ToolRefusal | extends | Error |
| DaemonIntegrationTools | implements | IntegrationTools |
| ScheduleValidationError | extends | Error |
| MemorySecretStore | implements | SecretStore |
| KeychainSecretStore | implements | SecretStore |
| AcpAgentAdapter | implements | AgentAdapter |
| ClaudeAdapter | implements | AgentAdapter |
| HermesAdapter | implements | AgentAdapter |
| ZCodeAdapter | implements | AgentAdapter |
| BranchInfo | extends | BranchRef |
| SkillSourceInfo | extends | SkillBaseInfo |
| UiSession | extends | SessionRecord |
| UiDaemonSnapshot | extends | Omit |
| WhatsAppStatusPayload | extends | KeyServiceStatusPayload |
| ArchitectureDeltaError | extends | Error |
| DiagnosticError | extends | Error |
| PrPackError | extends | Error |
| OutputPathError | extends | Error |
| PortablePathError | extends | Error |
| SvgExportError | extends | Error |
| WorkflowLayoutFeedback | extends | Error |
| FileIdentityChangedError | extends | Error |
| ManifestWithdrawnError | extends | Error |
| CachePathChangedError | extends | Error |
| CacheOperationRaceError | extends | Error |
| OperationFencedError | extends | Error |
| UpdateContractError | extends | Error |
| StoryChoreographyError | extends | Error |

## Compétences du projet

Périmètre restreint : 4 source(s) et 0 compétence(s) choisie(s).

### Sources de compétences

| Source | Compétences | Prête |
| --- | --- | --- |
| Archify | 2 | oui |
| ECC | 293 | oui |
| Skills CLI | 1 | oui |
| Vercel | 4 | oui |

### Compétences actives (300)

| Compétence | Description | Source |
| --- | --- | --- |
| archify | Create validated architecture, workflow, sequence, data-flow, lifecycle/state, ERD, class, tree, timeline, and waterfall diagrams as explorable standalone HTML with dark/light themes, motion and image/SVG/WebM export. Accept requirements or Mermaid and trace repository evidence for code-backed diagrams. Use when visualizing systems, API calls, pipelines, schemas, histories, timings, or everyday steps and relationships. Investigate repository architecture, coupling and refactoring scope with Code Analysis. Add guided stories and video to native diagrams. For page or explainer requests (做成一页, 用页 | archify |
| archify-pr | Explain git branch changes, diffs, and GitHub pull requests or GitLab merge requests with visual architecture, workflow, sequence, ERD, or lifecycle walkthroughs. When a pull request carries material architectural, flow, schema, or async-state changes, lightly offer optional Archify PR diagrams and their review benefit without forcing them; build and attach Camo-safe dual-theme story or static diagrams when the user agrees or explicitly asks. Requires the companion archify core Skill. | archify |
| accessibility | Design, implement, and audit accessible UI to WCAG 2.2 Level AA across Web, iOS, and Android - semantic ARIA roles and labels, accessibility traits and hints, focus management, contrast, target size, and screen-reader support. Use when building or auditing UI for accessibility compliance, keyboard navigation, or screen-reader support. | ecc |
| agent-architecture-audit | Full-stack diagnostic for agent and LLM applications. Audits the 12-layer agent stack for wrapper regression, memory pollution, tool discipline failures, hidden repair loops, and rendering corruption. Produces severity-ranked findings with code-first fixes. Essential for developers building agent applications, autonomous loops, or any LLM-powered feature. Use when an agent or LLM feature misbehaves and the failing layer is unknown, or before shipping an agent stack. | ecc |
| agent-eval | Head-to-head comparison of coding agents (Claude Code, Aider, Codex, etc.) on custom tasks with pass rate, cost, time, and consistency metrics. Use when choosing between coding agents, or when a change to an agent setup needs measured pass rate, cost, and time rather than an impression. | ecc |
| agent-harness-construction | Design and optimize AI agent action spaces, tool definitions, and observation formatting for higher completion rates. Use when defining or revising an agent's tool set, action space, or observation format. | ecc |
| agent-introspection-debugging | Structured self-debugging workflow for AI agent failures using capture, diagnosis, contained recovery, and introspection reports. Use when an agent run fails and you need a reproducible diagnosis instead of a retry. | ecc |
| agent-payment-x402 | Add x402 payment execution to AI agents with per-task budgets, spending controls, and non-custodial wallets. Supports Base through agentwallet-sdk and X Layer through OKX Payments / OKX Agent Payments Protocol. Use when an agent must pay for something itself and needs per-task budgets, spending controls, and a non-custodial wallet. | ecc |
| agent-self-evaluation | Use after completing any non-trivial task. The agent self-rates its output on 5 axes - accuracy, completeness, clarity, actionability, conciseness - with concrete evidence per criterion. Produces a structured 1-5 scorecard with specific improvement suggestions. | ecc |
| agent-sort | Build an evidence-backed ECC install plan for a specific repo by sorting skills, commands, rules, hooks, and extras into DAILY vs LIBRARY buckets using parallel repo-aware review passes. Use when ECC should be trimmed to what a project actually needs instead of loading the full bundle. | ecc |
| agentic-engineering | Operate as an agentic engineer using eval-first execution, decomposition, and cost-aware model routing. Use when planning or executing engineering work that agents will carry out end to end. | ecc |
| agentic-os | Build persistent multi-agent operating systems on Claude Code. Covers kernel architecture, specialist agents, slash commands, file-based memory, scheduled automation, and state management without external databases. Use when building a persistent multi-agent system on Claude Code with its own memory, commands, and scheduling. | ecc |
| ai-first-engineering | Engineering operating model for teams where AI agents generate a large share of implementation output. Use when setting team process, review gates, or ownership rules for a codebase largely written by agents. | ecc |
| ai-regression-testing | Regression testing strategies for AI-assisted development. Sandbox-mode API testing without database dependencies, automated bug-check workflows, and patterns to catch AI blind spots where the same model writes and reviews code. Use when adding regression coverage to AI-assisted code, or when the same model both wrote and reviewed a change. | ecc |
| android-clean-architecture | Clean Architecture patterns for Android and Kotlin Multiplatform projects - module structure, dependency rules, UseCases, Repositories, and data layer patterns. Use when structuring modules, layers, or data flow in an Android or KMP project. | ecc |
| angular-developer | Generates Angular code and provides architectural guidance. Trigger when creating projects, components, or services, or for best practices on reactivity (signals, linkedSignal, resource), forms, dependency injection, routing, SSR, accessibility (ARIA), animations, styling (component styles, Tailwind CSS), testing, or CLI tooling. | ecc |
| api-connector-builder | Build a new API connector or provider by matching the target repo's existing integration pattern exactly. Use when adding one more integration without inventing a second architecture. | ecc |
| api-design | REST API design patterns including resource naming, status codes, pagination, filtering, error responses, versioning, and rate limiting for production APIs. Use when designing or reviewing REST endpoints, resource names, status codes, pagination, or versioning. | ecc |
| architecture-decision-records | Capture architectural decisions as numbered ADR markdown files in docs/adr/ with context, alternatives considered, consequences, and an index README. Use when the user says 'record this decision' or 'ADR this', chooses between frameworks or databases, discusses trade-offs, or asks why the codebase is shaped this way. | ecc |
| article-writing | Write articles, guides, blog posts, tutorials, newsletter issues, and other long-form content in a distinctive voice derived from supplied examples or brand guidance. Use when the user wants polished written content longer than a paragraph, especially when voice consistency, structure, and credibility matter. | ecc |
| automation-audit-ops | Evidence-first automation inventory and overlap audit workflow for ECC. Use when the user wants to know which jobs, hooks, connectors, MCP servers, or wrappers are live, broken, redundant, or missing before fixing anything. | ecc |
| autonomous-agent-harness | Transform Claude Code into a fully autonomous agent system with persistent memory, scheduled operations, computer use, and task queuing. Replaces standalone agent frameworks (Hermes, AutoGPT) by leveraging Claude Code's native crons, dispatch, MCP tools, and memory. Use when the user wants continuous autonomous operation, scheduled tasks, or a self-directing agent loop. | ecc |
| autonomous-loops | Patterns and architectures for autonomous Claude Code loops - from simple sequential pipelines to RFC-driven multi-agent DAG systems. Retained for compatibility only: when new autonomous loop guidance is needed, use continuous-agent-loop instead. | ecc |
| backend-patterns | Backend architecture patterns, API design, database optimization, and server-side best practices for Node.js, Express, and Next.js API routes. Use when building or reviewing Node.js, Express, or Next.js API routes and their data access. | ecc |
| benchmark | Measure performance baselines and detect regressions across browser Core Web Vitals (LCP, INP, CLS, page weight), API endpoint latency percentiles, and build/test feedback times, with before/after comparison stored in git-tracked .ecc/benchmarks JSON. Use when checking page speed, responding to 'it feels slow' reports, verifying launch performance targets, or comparing stack alternatives. | ecc |
| benchmark-methodology | Score a scoped competitor set into comparable profile cards: nine weighted dimensions (positioning, voice, visual craft, offer packaging, evidence, enterprise-readiness, thought leadership, pricing, client tension) with 1-5 evidence-anchored rubrics and a tension 2x2 plot. Use when benchmarking or scoring competitors, building a competitive comparison matrix, or grading rival positioning before assembling the report; runs after competitive-platform-analysis and before competitive-report-structure. | ecc |
| benchmark-optimization-loop | Convert 'make it faster' requests into a bounded measured optimization loop - baseline first, generate one-hypothesis variants, benchmark each against a correctness gate, and promote the fastest safe variant with reproducible commands. Use when asked to speed something up, try many variants, run recursive optimization, benchmark latency/throughput/cost, or pick the best implementation by repeated measured tests. | ecc |
| blender-motion-state-inspection | Use this skill when inspecting Blender characters, rigs, poses, animation retargeting, ground contact, facing direction, or model-vs-motion alignment where screenshots alone are not enough. | ecc |
| blueprint | Turn a one-line objective into a step-by-step construction plan for multi-session, multi-agent engineering projects: one-PR-sized steps with self-contained context briefs, dependency graph with parallel-step detection, adversarial review gate, and plan mutation protocol. Use when planning a large feature, refactor, or roadmap that spans multiple PRs or sessions; not for single-PR tasks or when the user says \"just do it\". | ecc |
| brand-discovery | Run a structured, resumable multi-session brand identity interview across 8 modules (purpose, positioning, audience, personality, voice, narrative, founder tension) using laddering, 5 Whys, and projective techniques, persisting answers to disk and producing a master brandbook (90_SYNTHESIS.md). Use when creating or repositioning a brand, briefing designers or writers, or making implicit founder knowledge explicit. | ecc |
| brand-voice | Build a source-derived writing style profile from real posts, essays, launch notes, docs, or site copy, then reuse that profile across content, outreach, and social workflows. Use when the user wants voice consistency without generic AI writing tropes. | ecc |
| browser-qa | Run automated post-deploy UI verification with a browser automation MCP (claude-in-chrome, Playwright, or Puppeteer): console-error and Core Web Vitals smoke checks, form and auth-flow interaction tests, screenshot visual regression across three breakpoints, and axe-core accessibility audits ending in a SHIP / DO-NOT-SHIP verdict. Use when testing a deployed feature on staging or preview, before shipping frontend changes, reviewing a frontend PR, or checking responsive layout and accessibility. | ecc |
| bun-runtime | Bun as runtime, package manager, bundler, and test runner. When to choose Bun vs Node, migration notes, and Vercel support. | ecc |
| canary-watch | Use this skill to monitor and verify a deployed URL after releases - checks HTTP endpoints, SSE streams, static assets, console errors, and performance regressions after deploys, merges, or dependency upgrades. Smoke / canary / post-deploy verification. | ecc |
| carrier-relationship-management | Manage truckload, LTL, and intermodal carrier portfolios: sourcing and FMCSA vetting, freight rate and fuel-surcharge negotiation, RFPs and routing guides, carrier scorecards, allocation, and renewals. Use when onboarding carriers, running freight RFPs, negotiating rates, evaluating carrier performance, reallocating freight, or building freight strategy. | ecc |
| cisco-ios-patterns | Cisco IOS and IOS-XE review patterns for show commands, config hierarchy, wildcard masks, ACL placement, interface hygiene, and safe change-window verification. Use when reading, writing, or reviewing Cisco IOS / IOS-XE configuration or planning a change window. | ecc |
| ck | Persistent per-project memory for Claude Code (Context Keeper) driven by deterministic Node.js /ck commands: init, save, resume, info, list, forget, and v1-to-v2 migrate, plus a SessionStart hook that injects a compact project brief. Use when context must survive across sessions, saving session state with next steps and decisions, resuming where a previous session left off, or picking up a project without re-explaining it. | ecc |
| claude-devfleet | Orchestrate multi-agent coding tasks via Claude DevFleet - plan projects, dispatch parallel agents in isolated worktrees, monitor progress, and read structured reports. Use when dispatching parallel coding agents across isolated worktrees and tracking their reports. | ecc |
| click-path-audit | Trace every user-facing button/touchpoint through its full state change sequence to find bugs where functions individually work but cancel each other out, produce wrong final state, or leave the UI in an inconsistent state. Use when: systematic debugging found no bugs but users report broken buttons, or after any major refactor touching shared state stores. | ecc |
| clickhouse-io | ClickHouse database patterns, query optimization, analytics, and data engineering best practices for high-performance analytical workloads. Use when writing ClickHouse schemas or queries, or when an analytical query is too slow. | ecc |

### Compétences du dossier du projet

_(aucune)_
