# Project steering, part 3: Skills and agents (what the project used, what it calls on, its agents) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A tab Compétences et agents on a project: the skills it used, the ones it calls on (and those set aside), a search of the whole base, the skills of its folder, each skill readable and adaptable by a note; and its agents, editable or created by hand.

**Architecture:** Nothing new is recorded: the use of the skills is computed when the tab is shown, from the transcripts the daemon already keeps. The scope of a project gains `excluded` and `notes`. The table of the specialists has every column needed: the writes open, behind the guards. One editor of the scope serves this tab and the settings.

**Tech Stack:** Bun, TypeScript, React 19, SQLite through `bun:sqlite`. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-16-project-steering-design.md` (read: Skills, Agents, The scope of a project in Data, the routes of the skills and the specialists, What a phone may do). It comes after plans 1 and 2: it uses their tabs, reading hook, test server, and strings of the editor.

## Global Constraints

The Global Constraints of plan 1 apply in full. Three more:

- A file of the skill base is never edited: the next sync of the sources would erase it. An adaptation is a note of the project, briefed under the line of its skill.
- A note goes through the gate of a memory note (`isSafeFact`, `packages/daemon/src/assistant-memory.ts:146`): no key, no password, no order in disguise.
- A phone never writes the scope of the skills nor a specialist.

## Files

| File | Does |
|---|---|
| `packages/shared/src/index.ts` | `ProjectSkillScope.excluded?` and `.notes?`; `SkillUseStat`, `ProjectSkillUsage`; `use?` on `SpecialistsOverview`. |
| `packages/daemon/src/project-scope.ts` | `normalizeProjectSkills` keeps the two keys; `heldOut`, `skillNote`, `mergeProjectSkills`. |
| `packages/daemon/src/skill-base.ts` | `buildSkillsBrief` carries the notes. |
| `packages/daemon/src/skill-usage.ts` (new) | `skillUsageOf`: offered and opened. |
| `packages/daemon/src/orchestrator.ts` | `skillUsageOf`, `skillContentOf`, `createSpecialistByHand`. |
| `packages/daemon/src/db.ts` | `updateSpecialist` widened. |
| `packages/daemon/src/server.ts`, `remote-access.ts` | The routes; the refusals of the phone. |
| `packages/daemon/tests/skill-usage.test.ts`, `project-skills-routes.test.ts`, `specialists-routes.test.ts` (new) | The rules, the routes. |
| `packages/ui/src/components/SkillScopeEditor.tsx` (new) | The editor of the scope and the list of a search, shared. |
| `packages/ui/src/components/report/SkillsSection.tsx`, `AgentsSection.tsx`, `SpecialistForm.tsx`, `TeamTab.tsx` (new) | The tab. |
| `packages/ui/src/components/settings/ProjectsPane.tsx`, `SpecialistsGroup.tsx` | Use the shared pieces. |
| `packages/ui/src/components/report/ProjectTabBody.tsx`, `packages/ui/src/components/ProjectView.tsx`, `SimpleProjects.tsx`, `packages/ui/src/App.tsx`, `api.ts`, `i18n.ts`, `console.css` | The wiring, the client, the strings, the styles. |

---

### Task 1: The scope of a project grows: set aside, notes

**Files:**
- Modify: `packages/shared/src/index.ts` (`ProjectSkillScope`), `packages/daemon/src/project-scope.ts` (`normalizeProjectSkills` line 38, `skillInScope` line 65), `packages/daemon/src/skill-base.ts` (`buildSkillsBrief` lines 44-71), `packages/daemon/src/orchestrator.ts` (the call of `buildSkillsBrief` in `sendMessageToSession`, near line 1506 today (inside `sendMessageToSession`, declared at line 1445); the loop of the automatic choice in `lexicalSkillsForOrder` (the function at line 2510, its loop at 2521))
- Test: the test file of `project-scope.ts` and the one of `skill-base.ts` (extend both)

**Interfaces:**
- Produces: `ProjectSkillScope.excluded?: string[]`, `.notes?: Record<string, string>`; `PROJECT_EXCLUDED_MAX = 40`, `PROJECT_NOTE_MAX = 12`, `PROJECT_NOTE_CHARS = 500`; `heldOut(skill, scope)`, `skillNote(scope, name)`, `mergeProjectSkills(current, patch)`; `buildSkillsBrief(skills, order, missing, notes?)`.

- [ ] **Step 1: Write the failing tests**

In the test file of `project-scope.ts` (add `heldOut`, `mergeProjectSkills`, `skillNote` to its import):

```ts
describe("the scope of a project: set aside and notes", () => {
  test("keeps what was set aside and the notes, within their caps, and leaves them out when there are none", () => {
    expect(normalizeProjectSkills({ sources: ["ecc"], skills: ["tdd-workflow"], excluded: [" redis-caching ", "redis-caching", 7], notes: { "react-testing": "  Test the hooks first. ", "": "x", "tdd-workflow": 5 } })).toEqual({
      sources: ["ecc"],
      skills: ["tdd-workflow"],
      excluded: ["redis-caching"],
      notes: { "react-testing": "Test the hooks first." },
    });
    expect(normalizeProjectSkills({ sources: ["ecc"], skills: [] })).toEqual({ sources: ["ecc"], skills: [] });
    expect(normalizeProjectSkills({ skills: [], notes: { a: "x".repeat(600) } })!.notes!.a).toHaveLength(500);
    expect(normalizeProjectSkills("not json")).toEqual({ sources: [], skills: [] });
  });

  test("sets a skill aside for the words of the orders, never for a skill named in full nor a pinned one", () => {
    const open = { sources: [], skills: [], excluded: ["redis-caching"] };
    expect(heldOut({ name: "redis-caching" }, open)).toBe(true);
    expect(heldOut({ name: "redis-caching", named: true }, open)).toBe(false);
    expect(heldOut({ name: "react-testing" }, open)).toBe(false);
    expect(skillInScope({ name: "redis-caching", source: "beta" }, open)).toBe(false);
    expect(skillInScope({ name: "redis-caching", source: "beta", named: true }, open)).toBe(true);
    const closed = { sources: ["beta"], skills: ["redis-caching"], excluded: ["react-testing"] };
    expect(skillInScope({ name: "react-testing", source: "beta" }, closed)).toBe(false);
    expect(skillInScope({ name: "redis-caching", source: "beta" }, closed)).toBe(true);
    expect(skillNote(closed, "react-testing")).toBeNull();
    expect(skillNote({ ...closed, notes: { "redis-caching": "Use it for the sessions." } }, "redis-caching")).toBe("Use it for the sessions.");
  });

  test("merges a partial change: each key present is replaced, a key left out is left as it is", () => {
    const current = { sources: ["ecc"], skills: ["tdd-workflow"], excluded: ["redis-caching"], notes: { "react-testing": "Hooks first." } };
    expect(mergeProjectSkills(current, { sources: ["beta"], skills: [] })).toEqual({ sources: ["beta"], skills: [], excluded: ["redis-caching"], notes: { "react-testing": "Hooks first." } });
    expect(mergeProjectSkills(current, { excluded: [] })).toEqual({ sources: ["ecc"], skills: ["tdd-workflow"], notes: { "react-testing": "Hooks first." } });
    expect(mergeProjectSkills(current, { notes: { "tdd-workflow": "Red, green, refactor." } })).toEqual({ sources: ["ecc"], skills: ["tdd-workflow"], excluded: ["redis-caching"], notes: { "tdd-workflow": "Red, green, refactor." } });
  });
});
```

In the test file of `skill-base.ts`:

```ts
describe("the brief of the skills with the notes of a project", () => {
  test("briefs the note of the owner under the SKILL.md line of its skill, and nothing under the others", () => {
    const skills = [
      { name: "redis-caching", description: "Caching patterns with Redis", source: "alpha", dir: "/base/alpha/redis-caching", file: "/base/alpha/redis-caching/SKILL.md", hasScripts: false },
      { name: "react-testing", description: "Testing React components", source: "beta", dir: "/base/beta/react-testing", file: "/base/beta/react-testing/SKILL.md", hasScripts: false },
    ];
    const brief = buildSkillsBrief(skills, "Add a cache.", new Map(), { "redis-caching": "Use it for the sessions." });
    const lines = brief.split("\n");
    const at = lines.findIndex((line) => line.includes("SKILL.md: /base/alpha/redis-caching/SKILL.md"));
    expect(lines[at + 1]).toBe("   For this project: Use it for the sessions.");
    expect(brief.match(/For this project:/g)?.length).toBe(1);
    expect(buildSkillsBrief(skills, "Add a cache.", new Map())).not.toContain("For this project:");
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `bun test ./packages/daemon/tests/project-scope.test.ts ./packages/daemon/tests/skill-base.test.ts`
Expected: FAIL (`heldOut` is not exported).

- [ ] **Step 3: The type and the rules**

In `packages/shared/src/index.ts`, in `ProjectSkillScope`:

```ts
  /** Skills its orders never call on by their words, though their source is chosen or the scope is open. */
  excluded?: string[];
  /** A note by skill name, briefed with the skill for this project. */
  notes?: Record<string, string>;
```

In `packages/daemon/src/project-scope.ts`:

```ts
export const PROJECT_EXCLUDED_MAX = 40;
export const PROJECT_NOTE_MAX = 12;
export const PROJECT_NOTE_CHARS = 500;

/** The notes as they are kept: a text by skill name, both cut short, the empty ones left out. */
function cleanNotes(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const notes: Record<string, string> = {};
  for (const [name, text] of Object.entries(raw as Record<string, unknown>)) {
    const key = name.trim().slice(0, NAME_MAX);
    const value = typeof text === "string" ? text.trim().slice(0, PROJECT_NOTE_CHARS) : "";
    if (key && value) notes[key] = value;
    if (Object.keys(notes).length >= PROJECT_NOTE_MAX) break;
  }
  return Object.keys(notes).length > 0 ? notes : undefined;
}
```

The two early answers of `normalizeProjectSkills` stay as they are. Its last lines become:

```ts
  const excluded = cleanNames(record.excluded, PROJECT_EXCLUDED_MAX);
  const notes = cleanNotes(record.notes);
  return {
    sources: cleanNames(record.sources, PROJECT_SOURCES_MAX),
    skills: cleanNames(record.skills, PROJECT_SKILLS_MAX),
    ...(excluded.length > 0 ? { excluded } : {}),
    ...(notes ? { notes } : {}),
  };
```

After `scopeIsOpen`:

```ts
/**
 * Whether a skill was set aside for a project: its orders never call on it by their words. A
 * skill named in full in an order still goes, and a pinned one too: the hand of the owner wins.
 */
export function heldOut(skill: { name: string; named?: boolean }, scope: ProjectSkillScope): boolean {
  return !skill.named && Boolean(scope.excluded?.includes(skill.name));
}

/** The note of the owner on a skill for a project. Null when there is none. */
export function skillNote(scope: ProjectSkillScope, name: string): string | null {
  return scope.notes?.[name] || null;
}

/** The scope after a partial change: each key present is replaced, a key left out is left as it is. */
export function mergeProjectSkills(current: ProjectSkillScope, patch: Record<string, unknown>): ProjectSkillScope {
  return normalizeProjectSkills({
    sources: "sources" in patch ? patch.sources : current.sources,
    skills: "skills" in patch ? patch.skills : current.skills,
    excluded: "excluded" in patch ? patch.excluded : (current.excluded ?? []),
    notes: "notes" in patch ? patch.notes : (current.notes ?? {}),
  });
}
```

The first line of `skillInScope` becomes `if (heldOut(skill, scope)) return false;`, so the real path of an order (`skillsForOrder`, which asks `skillInScope`) passes a skill set aside over. The automatic choice of `SkillBase` (`candidates`, `select`) never asks `skillInScope`: what the interface shows before an order is sent (`lexicalSkillsForOrder`, `orchestrator.ts:2510`) applies the exclusion itself, below. The pinned ones and those of the scope are attached before it: the hand of the owner wins.

In `packages/daemon/src/skill-base.ts`, `buildSkillsBrief` takes a fourth argument and one line by skill:

```ts
export function buildSkillsBrief(
  skills: readonly BaseSkill[],
  order: string,
  missing: ReadonlyMap<string, readonly string[]> = new Map(),
  notes: Readonly<Record<string, string>> = {},
): string {
  const lines = skills.flatMap((skill, rank) => [
    `${rank + 1}. ${skill.name}: ${skill.description}`,
    `   SKILL.md: ${skill.file}`,
    ...(notes[skill.name] ? [`   For this project: ${notes[skill.name]}`] : []),
    ...(missing.has(skill.name) ? [`   Tools not found on this machine: ${(missing.get(skill.name) ?? []).join(", ")}`] : []),
  ]);
```

In `packages/daemon/src/orchestrator.ts` (the call of `buildSkillsBrief`, near line 1506 today), the call becomes:

```ts
        ? buildSkillsBrief(attached, withSpecialist, this.skillBase.missingTools(attached), this.scopeOf(session)?.notes ?? {})
```

And in the same file, in `lexicalSkillsForOrder` (at `orchestrator.ts:2521`, the loop `for (const selected of this.skillBase.select(order, undefined, project))`), the loop of the automatic choice becomes:

```ts
    if (autoSelect && this.db.getSettings().skillAutoSelect) {
      // A skill the owner set aside for a project is never called on by the words of an order; named in full, it still goes.
      // The candidates are read, not the selection: alone they say whether the order named the skill.
      for (const selected of this.skillBase.candidates(order, project).slice(0, MAX_SELECTED)) {
        if (project && heldOut(selected, project)) continue;
        const skill = this.skillBase.find(selected.name);
        if (skill && !skipped.includes(skill.name)) attached.set(skill.name, skill);
      }
    }
```

(`select` answers bare skills and loses `named`; `candidates` answers `SkillCandidate`, which keeps it. `MAX_SELECTED` comes from `./skill-match` and is the cap `select` applied; `heldOut` is added to the import of `./project-scope`.)

- [ ] **Step 4: Run the tests**

Run: `bun test ./packages/daemon/tests/project-scope.test.ts ./packages/daemon/tests/skill-base.test.ts ./packages/daemon/tests/orchestrator-projects.test.ts`
Expected: PASS.
Run: `bun run typecheck`
Expected: clean.

---

### Task 2: What the project used, read from its transcripts

**Files:**
- Create: `packages/daemon/src/skill-usage.ts`
- Modify: `packages/shared/src/index.ts` (after `ProjectSkillScope`), `packages/daemon/src/orchestrator.ts` (after `projectReportOf`)
- Test: `packages/daemon/tests/skill-usage.test.ts` (create)

**Interfaces:**
- Produces (shared): `SkillUseStat`, `ProjectSkillUsage`.
- Produces (daemon): `skillUsageOf({ messages, base, local })`; `orchestrator.skillUsageOf(projectId)`; 40 sessions read at the most.

- [ ] **Step 1: Write the failing test**

Create `packages/daemon/tests/skill-usage.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { skillUsageOf } from "../src/skill-usage";

const base = [
  { name: "redis-caching", source: "alpha", dir: "/base/alpha/redis-caching" },
  { name: "react-testing", source: "beta", dir: "/base/beta/react-testing" },
];
const local = [{ name: "deploy-notes", path: "/proj/.claude/skills/deploy-notes" }];

describe("what a project made of the skills", () => {
  test("counts as offered the skills of the notes, once by note and by session", () => {
    const usage = skillUsageOf({
      base,
      local,
      messages: [
        { sessionId: "s1", role: "system", content: "Skills offered: redis-caching, react-testing", createdAt: "2026-12-16T10:00:00.000Z" },
        { sessionId: "s1", role: "system", content: "Skills offered: redis-caching", createdAt: "2026-12-16T11:00:00.000Z" },
        { sessionId: "s2", role: "system", content: "Skills offered: redis-caching", createdAt: "2026-12-16T09:00:00.000Z" },
        { sessionId: "s2", role: "system", content: "Skills offered: no-such-skill" },
        { sessionId: "s2", role: "user", content: "Skills offered: redis-caching" },
      ],
    });
    expect(usage.offered).toEqual([
      { name: "redis-caching", source: "alpha", count: 3, sessions: 2, lastUsedAt: "2026-12-16T11:00:00.000Z" },
      // A skill the base no longer holds stays in the history, without a source.
      { name: "no-such-skill", source: null, count: 1, sessions: 1, lastUsedAt: null },
      { name: "react-testing", source: "beta", count: 1, sessions: 1, lastUsedAt: "2026-12-16T10:00:00.000Z" },
    ]);
    expect(usage.opened).toEqual([]);
  });

  test("counts as opened the files of the tool calls under a skill, of the base or of the folder", () => {
    const usage = skillUsageOf({
      base,
      local,
      messages: [
        { sessionId: "s1", role: "assistant", filePaths: ["/base/alpha/redis-caching/SKILL.md", "/proj/src/index.ts", "/base/alpha/redis-caching/scripts/evict.sh"], createdAt: "2026-12-16T10:00:00.000Z" },
        { sessionId: "s2", role: "assistant", filePaths: ["/base/alpha/redis-caching/SKILL.md", "/proj/.claude/skills/deploy-notes/SKILL.md"] },
        { sessionId: "s2", role: "assistant", filePaths: ["/base/alpha/redis-caching-other/file.md"] },
        { sessionId: "s2", role: "assistant" },
      ],
    });
    expect(usage.opened).toEqual([
      { name: "redis-caching", source: "alpha", count: 3, sessions: 2, lastUsedAt: "2026-12-16T10:00:00.000Z" },
      { name: "deploy-notes", source: null, path: "/proj/.claude/skills/deploy-notes", count: 1, sessions: 1, lastUsedAt: null },
    ]);
    expect(usage.offered).toEqual([]);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test ./packages/daemon/tests/skill-usage.test.ts`
Expected: FAIL (cannot find `../src/skill-usage`).

- [ ] **Step 3: The types and the rule**

In `packages/shared/src/index.ts`, after `ProjectSkillScope`:

```ts
/** How much a project used one skill. */
export interface SkillUseStat {
  name: string;
  /** Null for a skill of the folder of the project. */
  source: string | null;
  /** Where the skill of the folder stands. Absent for a skill of the base. */
  path?: string;
  count: number;
  sessions: number;
  lastUsedAt: string | null;
}

/** What a project made of the skills, read from its transcripts when the tab is shown. */
export interface ProjectSkillUsage {
  /** The skills briefed with its orders. */
  offered: SkillUseStat[];
  /** The skills whose files its agents opened. */
  opened: SkillUseStat[];
}
```

Create `packages/daemon/src/skill-usage.ts`:

```ts
/**
 * What a project made of the skills, read from the transcripts the daemon keeps. Offered: the
 * notes its orders left. Opened: the files of its tool calls under the folder of a skill. Pure:
 * the orchestrator reads the base and gives the messages.
 */
import { sep } from "node:path";
import type { ProjectSkillUsage, SkillUseStat } from "@thinnytt/shared";
import { SKILL_NOTE_PREFIX } from "./skill-base";

export interface UsageMessage {
  sessionId: string;
  role: string;
  // absent on a message that carries only paths
  content?: string;
  filePaths?: string[] | null;
  createdAt?: string;
}

interface Tally {
  name: string;
  source: string | null;
  path?: string;
  count: number;
  sessions: Set<string>;
  lastUsedAt: string | null;
}

type Tallies = Map<string, Tally>;

function bump(map: Tallies, key: string, name: string, source: string | null, sessionId: string, at: string | undefined, path?: string): void {
  const item = map.get(key) ?? { name, source, ...(path ? { path } : {}), count: 0, sessions: new Set<string>(), lastUsedAt: null };
  item.count += 1;
  item.sessions.add(sessionId);
  if (at && (!item.lastUsedAt || at > item.lastUsedAt)) item.lastUsedAt = at;
  map.set(key, item);
}

function listed(map: Tallies): SkillUseStat[] {
  return Array.from(map.values())
    .map(({ sessions, ...rest }) => ({ ...rest, sessions: sessions.size }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** Whether a path is a folder itself or something inside it. */
function under(path: string, folder: string): boolean {
  return path === folder || path.startsWith(folder.endsWith(sep) ? folder : `${folder}${sep}`);
}

export function skillUsageOf(input: {
  messages: readonly UsageMessage[];
  base: ReadonlyArray<{ name: string; source: string; dir: string }>;
  local: ReadonlyArray<{ name: string; path: string }>;
}): ProjectSkillUsage {
  const offered: Tallies = new Map();
  const opened: Tallies = new Map();
  for (const message of input.messages) {
    if (message.role === "system" && message.content.startsWith(SKILL_NOTE_PREFIX)) {
      for (const name of message.content.slice(SKILL_NOTE_PREFIX.length).split(",").map((item) => item.trim()).filter(Boolean)) {
        bump(offered, name, name, input.base.find((skill) => skill.name === name)?.source ?? null, message.sessionId, message.createdAt);
      }
    }
    for (const file of message.filePaths ?? []) {
      const ofBase = input.base.find((skill) => under(file, skill.dir));
      if (ofBase) {
        bump(opened, ofBase.name, ofBase.name, ofBase.source, message.sessionId, message.createdAt);
        continue;
      }
      // The path of a skill of the folder may be its folder or its SKILL.md.
      const ofFolder = input.local.find((skill) => under(file, skill.path) || under(skill.path, file));
      if (ofFolder) bump(opened, `local:${ofFolder.name}`, ofFolder.name, null, message.sessionId, message.createdAt, ofFolder.path);
    }
  }
  return { offered: listed(offered), opened: listed(opened) };
}
```

- [ ] **Step 4: The orchestrator reads the transcripts**

In `packages/daemon/src/orchestrator.ts`, after `projectReportOf` (with `skillUsageOf as computeSkillUsage` imported from `./skill-usage`, and the type `ProjectSkillUsage`):

```ts
  /** Sessions of a project whose transcripts are read for what it made of the skills. */
  private static readonly SKILL_USAGE_SESSIONS_MAX = 40;

  /**
   * What a project made of the skills: offered and opened, read from the transcripts of its last
   * sessions. Nothing is recorded: the history exists from the first day. Null when the project
   * is not there.
   */
  public skillUsageOf(projectId: string): ProjectSkillUsage | null {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    const messages = this.db
      .listSessions({ projectId })
      .slice(0, ThinnyOrchestrator.SKILL_USAGE_SESSIONS_MAX)
      .flatMap((session) =>
        this.db.listMessages(session.id).map((message) => ({
          sessionId: session.id,
          role: message.role,
          content: message.content,
          filePaths: message.filePaths,
          createdAt: message.createdAt,
        })),
      );
    return computeSkillUsage({
      messages,
      base: this.skillBase.list().map((skill) => ({ name: skill.name, source: skill.source, dir: skill.dir })),
      // The skills of the folder alone: listSkills reads those of the home too, and they are not this project's.
      local: listSkills(project.path).filter((skill) => skill.origin === "project").map((skill) => ({ name: skill.name, path: skill.path })),
    });
  }
```

`listSessions` answers the most recent first (`ORDER BY updated_at DESC`, `db.ts:1510`). The filter on `origin` is the one `inspectProject` already applies (orchestrator.ts:1042).

- [ ] **Step 5: Run the tests**

Run: `bun test ./packages/daemon/tests/skill-usage.test.ts`
Expected: PASS (2 tests).
Run: `bun run typecheck`
Expected: clean.

---

### Task 3: The routes of the skills: usage, reading, a partial scope

**Files:**
- Modify: `packages/daemon/src/server.ts` (the block of `PATCH .../skills` lines 892-905, and two routes before it), `packages/daemon/src/orchestrator.ts` (`skillContentOf`), `packages/daemon/src/remote-access.ts`, `packages/daemon/tests/remote-access.test.ts`
- Test: `packages/daemon/tests/project-skills-routes.test.ts` (create)

**Interfaces:**
- Produces: `GET /api/projects/:id/skills/usage` answering `{ usage }`; `GET /api/projects/:id/skills/content?name=` or `?path=` answering `{ skill: { name, source, path, content } }`, or 404; `PATCH /api/projects/:id/skills` partial; `orchestrator.skillContentOf(projectId, query)`.

- [ ] **Step 1: Write the failing test**

Create `packages/daemon/tests/project-skills-routes.test.ts`:

```ts
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { ProjectRecord, ProjectSkillUsage } from "@thinnytt/shared";
import { startQuietServer, type QuietServer } from "./support/quietServer";

/** A base of two sources with one skill each, as project-routes.test.ts makes one. */
function twoSkillBase(): string {
  const dir = mkdtempSync(join(tmpdir(), "thinny-skills-routes-"));
  const skills = [
    ["alpha", "redis-caching", "Caching patterns with Redis for session storage"],
    ["beta", "react-testing", "Testing React components with a testing library"],
  ] as const;
  for (const [source, name, description] of skills) {
    mkdirSync(join(dir, source, name), { recursive: true });
    writeFileSync(join(dir, source, "SOURCE.json"), JSON.stringify({ id: source, name: source }));
    writeFileSync(join(dir, source, name, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`);
  }
  return dir;
}

describe("the routes of the skills", () => {
  let server: QuietServer | null = null;
  afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test("answers what the project used: offered from the notes, opened from the files of a skill of its folder", async () => {
    server = await startQuietServer();
    const { record } = server.project("alpha");
    mkdirSync(join(record.path, ".claude", "skills", "deploy-notes"), { recursive: true });
    writeFileSync(join(record.path, ".claude", "skills", "deploy-notes", "SKILL.md"), "---\nname: deploy-notes\ndescription: How to deploy\n---\n");
    const { session } = await server.orchestrator.createSession({ projectId: record.id, agentType: "claude", title: "One" });
    server.db.addMessage({ sessionId: session.id, role: "system", content: "Skills offered: redis-caching" });
    server.db.addMessage({ sessionId: session.id, role: "assistant", content: "", filePaths: [join(record.path, ".claude", "skills", "deploy-notes", "SKILL.md")] });
    const { usage } = (await (await server.call("GET", `/api/projects/${record.id}/skills/usage`)).json()) as { usage: ProjectSkillUsage };
    expect(usage.offered).toEqual([{ name: "redis-caching", source: null, count: 1, sessions: 1, lastUsedAt: expect.any(String) }]);
    expect(usage.opened).toMatchObject([{ name: "deploy-notes", source: null, count: 1, sessions: 1 }]);
    expect((await server.call("GET", "/api/projects/no-such-project/skills/usage")).status).toBe(404);
  });

  test("reads a skill of the base by its name and one of the folder by a listed path, nothing else", async () => {
    server = await startQuietServer({ skillBaseDir: twoSkillBase() });
    const { record, path } = server.project("beta");
    mkdirSync(join(path, ".claude", "skills", "deploy-notes"), { recursive: true });
    writeFileSync(join(path, ".claude", "skills", "deploy-notes", "SKILL.md"), "---\nname: deploy-notes\ndescription: How to deploy\n---\n\n# Deploy\n");
    const byName = await server.call("GET", `/api/projects/${record.id}/skills/content?name=react-testing`);
    expect(byName.status).toBe(200);
    expect(((await byName.json()) as { skill: { name: string; source: string | null } }).skill).toMatchObject({ name: "react-testing", source: "beta" });
    expect((await server.call("GET", `/api/projects/${record.id}/skills/content?name=no-such-skill`)).status).toBe(404);
    expect((await server.call("GET", `/api/projects/${record.id}/skills/content?path=${encodeURIComponent("/etc/passwd")}`)).status).toBe(404);
    const local = await server.call("GET", `/api/projects/${record.id}/skills/content?path=${encodeURIComponent(join(path, ".claude", "skills", "deploy-notes"))}`);
    expect(local.status).toBe(200);
    expect(((await local.json()) as { skill: { name: string; content: string } }).skill).toMatchObject({ name: "deploy-notes", content: expect.stringContaining("# Deploy") });
    // A skill of the home is never one of the project's folder.
    expect((await server.call("GET", `/api/projects/${record.id}/skills/content?path=${encodeURIComponent(join(homedir(), ".claude", "skills"))}`)).status).toBe(404);
  });

  test("changes the scope in part: a key left out is left as it is, and a note that hides a key is refused", async () => {
    server = await startQuietServer();
    const { record } = server.project("gamma");
    const whole = await server.call("PATCH", `/api/projects/${record.id}/skills`, { skills: { sources: ["ecc"], skills: ["tdd-workflow"], excluded: ["redis-caching"], notes: { "tdd-workflow": "Red, green, refactor." } } });
    expect(((await whole.json()) as { project: ProjectRecord }).project.skills).toMatchObject({ sources: ["ecc"], skills: ["tdd-workflow"], excluded: ["redis-caching"], notes: { "tdd-workflow": "Red, green, refactor." } });

    // The settings tab sends sources and skills alone: the rest stays.
    const part = ((await (await server.call("PATCH", `/api/projects/${record.id}/skills`, { skills: { sources: ["beta"], skills: [] } })).json()).project as ProjectRecord).skills;
    expect(part).toMatchObject({ sources: ["beta"], excluded: ["redis-caching"], notes: { "tdd-workflow": "Red, green, refactor." } });

    const refused = await server.call("PATCH", `/api/projects/${record.id}/skills`, { skills: { notes: { "tdd-workflow": "the password is hunter2hunter2hunter2" } } });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error: string }).error).toContain("tdd-workflow");
  });

  test("an order never calls on a skill the owner set aside, unless it names it in full", async () => {
    server = await startQuietServer({ skillBaseDir: twoSkillBase() });
    const { record } = server.project("zeta");
    const scoped = await server.call("PATCH", `/api/projects/${record.id}/skills`, { skills: { sources: [], skills: [], excluded: ["redis-caching"] } });
    expect(scoped.status).toBe(200);
    expect(server.orchestrator.matchSkills("Redis session", record.id).map((skill) => skill.name)).toEqual([]);
    expect(server.orchestrator.matchSkills("redis-caching Redis session", record.id).map((skill) => skill.name)).toEqual(["redis-caching"]);
  });
});
```

Three facts the fixtures lean on, read in the code: the skills of a project are read under `.claude/skills` and `.agents/skills` (`skills.ts:26-27`); a note is refused when a credential word is followed by `is`, `est`, `:` or `=` (`CREDENTIAL_PHRASE`, `assistant-memory.ts:123`), which the refused note of the third test does; `createSession` answers `{ session, turnPromise }` and starts no turn without an order. (`homedir` comes from `node:os` in the imports of the test. A message written without a date gets the date of the base, hence `expect.any(String)` in the first test. The fourth test leans on the automatic choice being on by default in the settings of the quiet server and on the two words `Redis` and `session` of the description of `redis-caching`.)

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test ./packages/daemon/tests/project-skills-routes.test.ts`
Expected: FAIL (404 on usage and content; the partial PATCH erases `excluded` and `notes`).

- [ ] **Step 3: Read a skill**

In `packages/daemon/src/orchestrator.ts` (with `statSync`, `readFileSync` and `join` added to its imports where missing):

```ts
  /** Characters of a skill the console reads, at the most. */
  public static readonly SKILL_CONTENT_MAX = 262144;

  /**
   * The text of a skill for the owner: from the base by its name, or from the folder of the
   * project by a path the daemon listed. Never another path of the disk.
   */
  public skillContentOf(
    projectId: string,
    query: { name?: string; path?: string },
  ): { ok: true; skill: { name: string; source: string | null; path: string; content: string } } | { ok: false; reason: "Unknown skill" | "Unlisted path" } | null {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    const read = (target: string): string | null => {
      try {
        const file = statSync(target).isDirectory() ? join(target, "SKILL.md") : target;
        return readFileSync(file, "utf8").slice(0, ThinnyOrchestrator.SKILL_CONTENT_MAX);
      } catch {
        return null;
      }
    };
    if (query.name) {
      const skill = this.skillBase.find(query.name);
      const content = skill ? read(skill.file) : null;
      return content === null ? { ok: false, reason: "Unknown skill" } : { ok: true, skill: { name: skill!.name, source: skill!.source, path: skill!.file, content } };
    }
    if (query.path) {
      const listed = listSkills(project.path).find((skill) => skill.origin === "project" && skill.path === query.path);
      const content = listed ? read(listed.path) : null;
      return content === null ? { ok: false, reason: "Unlisted path" } : { ok: true, skill: { name: listed!.name, source: null, path: listed!.path, content } };
    }
    return { ok: false, reason: "Unknown skill" };
  }
```

- [ ] **Step 4: The routes**

In `packages/daemon/src/server.ts`, before the block of `PATCH .../skills` (line 893), and the block itself replaced:

```ts
  // What a project made of the skills, and the text of one of them
  const skillUsageMatch = pathname.match(/^\/api\/projects\/([^/]+)\/skills\/usage$/);
  if (method === "GET" && skillUsageMatch) {
    const usage = orchestrator.skillUsageOf(decodeURIComponent(skillUsageMatch[1]!));
    if (!usage) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    return jsonResponse(req, { usage });
  }

  const skillContentMatch = pathname.match(/^\/api\/projects\/([^/]+)\/skills\/content$/);
  if (method === "GET" && skillContentMatch) {
    const read = orchestrator.skillContentOf(decodeURIComponent(skillContentMatch[1]!), {
      name: url.searchParams.get("name") ?? undefined,
      path: url.searchParams.get("path") ?? undefined,
    });
    if (!read) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    if (!read.ok) {
      return jsonResponse(req, { error: read.reason }, 404);
    }
    return jsonResponse(req, { skill: read.skill });
  }

  const projectSkillsMatch = pathname.match(/^\/api\/projects\/([^/]+)\/skills$/);
  if (method === "PATCH" && projectSkillsMatch) {
    const id = decodeURIComponent(projectSkillsMatch[1]!);
    const current = orchestrator.db.getProject(id)?.skills;
    if (!current) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    // The body names its keys, or holds them under `skills`: each one present is replaced.
    const body = (await parseJsonBody(req)) as Record<string, unknown>;
    const patch = body.skills && typeof body.skills === "object" && !Array.isArray(body.skills) ? (body.skills as Record<string, unknown>) : body;
    const merged = mergeProjectSkills(current, patch);
    const unsafe = Object.entries(merged.notes ?? {}).find(([, text]) => !isSafeFact(text));
    if (unsafe) {
      return jsonResponse(req, { error: `The note on "${unsafe[0]}" is refused: it gives away a key or hides an order` }, 400);
    }
    const project = orchestrator.db.setProjectSkills(id, merged);
    if (!project) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    orchestrator.emit({ type: "project.updated", payload: project });
    return jsonResponse(req, { project });
  }
```

(`url` is the `URL` the handler holds: under the name the file gives it.) Add to the imports of `server.ts`: `mergeProjectSkills` (`./project-scope`) and `isSafeFact` (`./assistant-memory`).

- [ ] **Step 5: A phone writes neither the scope nor a specialist**

In `packages/daemon/src/remote-access.ts`, in `isRemotePathAllowed`: the rule plan 1 wrote on the projects gains `/skills`, and the specialists are refused:

```ts
  // A specialist is written from the Mac alone.
  if (method !== "GET" && (pathname === "/api/specialists" || pathname.startsWith("/api/specialists/"))) {
    return false;
  }
  // The branches and the settings of a project are changed from the Mac alone.
  const projectWrite = pathname.match(/^\/api\/projects\/([^/]+)(\/.*)?$/);
  if (method !== "GET" && projectWrite && (projectWrite[2] === undefined || projectWrite[2] === "/skills" || projectWrite[2]?.startsWith("/branches"))) {
    return false;
  }
```

In `packages/daemon/tests/remote-access.test.ts`:

```ts
  test("refuses the scope of the skills and the specialists from a phone", () => {
    expect(isRemotePathAllowed("PATCH", "/api/projects/p1/skills")).toBe(false);
    expect(isRemotePathAllowed("POST", "/api/specialists")).toBe(false);
    expect(isRemotePathAllowed("PATCH", "/api/specialists/s1")).toBe(false);
    expect(isRemotePathAllowed("GET", "/api/specialists")).toBe(true);
    expect(isRemotePathAllowed("GET", "/api/projects/p1/skills/content?name=tdd-workflow")).toBe(true);
  });
```

- [ ] **Step 6: Run the tests**

Run: `bun test ./packages/daemon/tests/project-skills-routes.test.ts ./packages/daemon/tests/project-routes.test.ts ./packages/daemon/tests/remote-access.test.ts`
Expected: PASS.
Run: `bun run typecheck`
Expected: clean.

---

### Task 4: The specialists written by hand, and their use per project

**Files:**
- Modify: `packages/daemon/src/db.ts` (`updateSpecialist` lines 3198-3220), `packages/daemon/src/orchestrator.ts` (`createSpecialistByHand`), `packages/daemon/src/server.ts` (lines 1325-1363: the comment at 1325, the GET at 1329, the PATCH at 1345), `packages/shared/src/index.ts` (`SpecialistsOverview`)
- Test: `packages/daemon/tests/specialists-routes.test.ts` (create)

**Interfaces:**
- Produces: `db.updateSpecialist` widened; `orchestrator.createSpecialistByHand(input)`; `SpecialistsOverview.use?`; `POST /api/specialists`; `PATCH /api/specialists/:id` widened; `GET /api/specialists?project=<id>` with `use`.

- [ ] **Step 1: Write the failing test**

Create `packages/daemon/tests/specialists-routes.test.ts`:

```ts
import { afterEach, describe, expect, test } from "bun:test";
import type { SpecialistAgent, SpecialistsOverview } from "@thinnytt/shared";
import { startQuietServer, type QuietServer } from "./support/quietServer";

describe("the specialists written by hand", () => {
  let server: QuietServer | null = null;
  afterEach(async () => {
    await server?.stop();
    server = null;
  });
  const created = async (body: Record<string, unknown>) =>
    ((await (await server!.call("POST", "/api/specialists", body)).json()) as { specialist: SpecialistAgent }).specialist;

  test("creates one on standby, with a name and at least one trigger", async () => {
    server = await startQuietServer();
    const first = await created({ name: "Reviewer", domain: "Quality", mission: "Review a pull request", instructions: "Read the diff first.", triggers: ["review", "revue"], skills: [] });
    expect(first).toMatchObject({ name: "Reviewer", domain: "Quality", mission: "Review a pull request", instructions: "Read the diff first.", triggers: ["review", "revue"], state: "standby", tier: "balanced" });

    expect((await server!.call("POST", "/api/specialists", { name: "  ", triggers: ["x"] })).status).toBe(400);
    expect((await server!.call("POST", "/api/specialists", { name: "Lonely", triggers: [] })).status).toBe(400);
    const second = await created({ name: "Reviewer", triggers: ["r"] });
    expect(second.id).not.toBe(first.id);
  });

  test("changes what a specialist is by hand, and says how much a project used each one", async () => {
    server = await startQuietServer();
    const first = await created({ name: "Reviewer", triggers: ["review"] });
    const changed = ((await (await server!.call("PATCH", `/api/specialists/${first.id}`, { mission: "Review two", instructions: "Diff, then tests.", triggers: ["review", "pull request"], domain: "Reviews" })).json()) as { specialist: SpecialistAgent }).specialist;
    expect(changed).toMatchObject({ mission: "Review two", instructions: "Diff, then tests.", triggers: ["review", "pull request"], domain: "Reviews", name: "Reviewer", tier: "balanced" });
    expect((await server!.call("PATCH", "/api/specialists/no-such-one", { mission: "x" })).status).toBe(404);

    // A skill that is not in the base is refused by name, as it is on creation.
    const unknownSkill = await server!.call("PATCH", `/api/specialists/${first.id}`, { skills: ["no-such-skill-at-all"] });
    expect(unknownSkill.status).toBe(400);
    expect(((await unknownSkill.json()) as { error: string }).error).toBe("Unknown skill: no-such-skill-at-all");

    const { record } = server.project("delta");
    const one = await server.orchestrator.createSession({ projectId: record.id, agentType: "claude", title: "One" });
    server.db.setSessionSpecialistId(one.session.id, first.id);
    await server.orchestrator.createSession({ projectId: record.id, agentType: "claude", title: "Two" });
    const overview = (await (await server!.call("GET", `/api/specialists?project=${record.id}`)).json()) as SpecialistsOverview;
    expect(overview.use).toEqual([{ specialistId: first.id, sessions: 1, lastAt: expect.any(String) }]);
    expect(((await (await server!.call("GET", "/api/specialists")).json()) as SpecialistsOverview).use).toBeUndefined();
  });
});
```

(`setSessionSpecialistId`, `db.ts:3236`, is how a session records the specialist it invoked; `updateSession` does not take the field.)

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test ./packages/daemon/tests/specialists-routes.test.ts`
Expected: FAIL (404 or 405 on `POST /api/specialists`; the PATCH ignores its new keys).

- [ ] **Step 3: The base, the orchestrator, the routes**

In `packages/daemon/src/db.ts`, `updateSpecialist` widened:

```ts
  /** Changes a specialist, most often by hand. A key left out is left as it is. */
  public updateSpecialist(
    id: string,
    patch: {
      name?: string;
      model?: string;
      tier?: AgentTier;
      retiredAt?: string | null;
      domain?: string;
      mission?: string;
      instructions?: string;
      triggers?: readonly string[];
      skills?: readonly string[];
    },
  ): SpecialistAgent | null {
    const row = this.db.query<SpecialistRow, [string]>("SELECT * FROM specialists WHERE id = ?").get(id);
    if (!row) return null;
    // Forgetting dates the row; waking it clears the date. Untouched, the row keeps what it has.
    const retiredAt = patch.retiredAt === undefined ? row.retired_at : patch.retiredAt === null ? null : patch.retiredAt;
    const tier = patch.tier !== undefined && AGENT_TIERS.includes(patch.tier) ? patch.tier : row.tier;
    const words = (value: readonly string[] | undefined, kept: string): string =>
      value === undefined ? kept : JSON.stringify(value.map((item) => item.trim().slice(0, 80)).filter(Boolean).slice(0, 20));
    this.db
      .query("UPDATE specialists SET name = ?, model = ?, tier = ?, retired_at = ?, domain = ?, mission = ?, instructions = ?, triggers_json = ?, skills_json = ?, updated_at = ? WHERE id = ?")
      .run(
        patch.name?.trim() ? patch.name.trim().slice(0, 80) : row.name,
        typeof patch.model === "string" ? patch.model.trim().slice(0, 80) : row.model,
        tier,
        retiredAt,
        patch.domain?.trim() ? patch.domain.trim().slice(0, 80) : row.domain,
        typeof patch.mission === "string" ? patch.mission.trim().slice(0, 2000) : row.mission,
        typeof patch.instructions === "string" ? patch.instructions.trim().slice(0, 8000) : row.instructions,
        words(patch.triggers, row.triggers_json),
        words(patch.skills, row.skills_json),
        new Date().toISOString(),
        id,
      );
    return this.getSpecialist(id);
  }
```

In `packages/shared/src/index.ts`, `SpecialistsOverview` gains:

```ts
  /** How much the project named in the request used each specialist. Absent without a project. */
  use?: Array<{ specialistId: string; sessions: number; lastAt: string | null }>;
```

In `packages/daemon/src/orchestrator.ts`, above the class and on it:

```ts
/** A name as a slug: lowercase, without its accents, its signs become dashes. */
function slugOf(name: string): string {
  return (
    name
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "agent"
  );
}
```

```ts
  /**
   * A specialist written by hand: a name and at least one trigger are needed, and its skills
   * must be in the base. It is created on standby, with the tier and the model by default.
   */
  public createSpecialistByHand(input: {
    name: string;
    domain?: string;
    mission?: string;
    instructions?: string;
    triggers?: readonly string[];
    skills?: readonly string[];
  }): { ok: true; specialist: SpecialistAgent } | { ok: false; error: string } {
    const name = input.name.trim().slice(0, 80);
    if (!name) return { ok: false, error: "A name is needed" };
    const triggers = (input.triggers ?? []).map((trigger) => trigger.trim().slice(0, 80)).filter(Boolean);
    if (triggers.length === 0) return { ok: false, error: "At least one trigger is needed" };
    const skills: string[] = [];
    for (const raw of input.skills ?? []) {
      const skill = this.skillBase.find(raw.trim());
      if (!skill) return { ok: false, error: `Unknown skill: ${raw.trim()}` };
      skills.push(skill.name);
    }
    const base = slugOf(name);
    let slug = base;
    for (let attempt = 2; attempt < 20; attempt += 1) {
      try {
        const specialist = this.db.createSpecialist({
          slug,
          name,
          domain: input.domain?.trim().slice(0, 80) || name,
          mission: input.mission?.trim().slice(0, 2000),
          instructions: input.instructions?.trim().slice(0, 8000),
          triggers,
          skills,
          runtime: null,
          tier: "balanced",
          createdFrom: "by hand",
        });
        return { ok: true, specialist };
      } catch {
        // The slug is taken: the next one is tried.
        slug = `${base}-${attempt}`;
      }
    }
    return { ok: false, error: "The specialist could not be created" };
  }
```

In `packages/daemon/src/server.ts`, the block of the specialists (lines 1325-1363: the comment at 1325, the GET at 1329, the PATCH at 1345). `GET` reads the project asked:

```ts
  if (method === "GET" && pathname === "/api/specialists") {
    const settings = orchestrator.db.getSettings();
    const projectId = url.searchParams.get("project");
    const use = new Map<string, { specialistId: string; sessions: number; lastAt: string | null }>();
    for (const session of projectId ? orchestrator.db.listSessions({ projectId }) : []) {
      if (!session.specialistId) continue;
      const item = use.get(session.specialistId) ?? { specialistId: session.specialistId, sessions: 0, lastAt: null };
      const at = session.lastActivityAt ?? session.updatedAt;
      item.sessions += 1;
      if (at && (!item.lastAt || at > item.lastAt)) item.lastAt = at;
      use.set(session.specialistId, item);
    }
    return jsonResponse(req, {
      specialists: orchestrator.specialists.list(true),
      enabled: settings.specialistAgents,
      modelChoice: settings.specialistModelChoice,
      models: {
        claude: [...toolModels("claude")],
        zcode: [...toolModels("zcode")],
        hermes: [...toolModels("hermes")],
        acp: [],
      },
      ...(projectId ? { use: Array.from(use.values()) } : {}),
    } satisfies SpecialistsOverview);
  }

  // A specialist written by hand
  if (method === "POST" && pathname === "/api/specialists") {
    const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
    const list = (value: unknown): string[] | undefined => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : undefined);
    const body = (await parseJsonBody(req)) as Record<string, unknown>;
    const outcome = orchestrator.createSpecialistByHand({
      name: text(body.name) ?? "",
      domain: text(body.domain),
      mission: text(body.mission),
      instructions: text(body.instructions),
      triggers: list(body.triggers),
      skills: list(body.skills),
    });
    if (!outcome.ok) {
      return jsonResponse(req, { error: outcome.error }, 400);
    }
    return jsonResponse(req, { specialist: outcome.specialist });
  }
```

And in the `PATCH` of one specialist, after the lines that read `name`, `model`, `tier` and `retired`:

```ts
    if (typeof body.domain === "string") patch.domain = body.domain;
    if (typeof body.mission === "string") patch.mission = body.mission;
    if (typeof body.instructions === "string") patch.instructions = body.instructions;
    if (Array.isArray(body.triggers)) patch.triggers = body.triggers.filter((item): item is string => typeof item === "string");
    // A skill named here must be in the base, as on creation.
    if (Array.isArray(body.skills)) {
      patch.skills = body.skills.filter((item): item is string => typeof item === "string");
      const unknown = patch.skills.find((name) => !orchestrator.skillBase.find(name.trim()));
      if (unknown !== undefined) return jsonResponse(req, { error: `Unknown skill: ${unknown.trim()}` }, 400);
    }
```

The comment above the block, which says that none of these routes writes a specialist, is replaced by: « The owner reads the list, changes a specialist by hand, writes a new one, or forgets it. »

- [ ] **Step 4: Run the tests**

Run: `bun test ./packages/daemon/tests/specialists-routes.test.ts ./packages/daemon/tests/specialists.test.ts`
Expected: PASS (the second file under the name it has, the one that covers the registry today).
Run: `bun run typecheck`
Expected: clean.

---

### Task 5: The editor of the scope, shared

**Files:**
- Create: `packages/ui/src/components/SkillScopeEditor.tsx`
- Modify: `packages/ui/src/components/settings/ProjectsPane.tsx` (and the type of its prop `skillSources`, widened to `readonly SkillSourceInfo[]`), `i18n.ts`, `console.css`
- Modify: `packages/ui/tests/settings-projects.test.tsx`
- Test: `packages/ui/tests/skill-scope-editor.test.tsx` (create)

**Interfaces:**
- Consumes: `ProjectSkillScope` (Task 1), `api.setProjectSkills` (`api.ts:519`).
- Produces: `chipsOf(text)`, `skillState(skill, scope)`, `SkillSearchList` (shown as it is), `SkillScopeEditor` (`projectId`, `scope`, `sources`, `baseSkills`, `onSearchSkills?`, `onSaved?`, `onRead?`).

- [ ] **Step 1: Write the failing test**

Create `packages/ui/tests/skill-scope-editor.test.tsx`:

```tsx
import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { BaseSkill, ProjectSkillScope, SkillSourceInfo } from "@thinnytt/shared";
import { LangProvider } from "../src/i18n";
import { SkillScopeEditor, SkillSearchList, chipsOf, skillState } from "../src/components/SkillScopeEditor";

const skill = (name: string, source: string): BaseSkill =>
  ({ name, description: `${name} in short`, source, dir: `/base/${source}/${name}`, file: `/base/${source}/${name}/SKILL.md`, hasScripts: false } as BaseSkill);
const source = (id: string): SkillSourceInfo => ({ id, name: id, description: null, requirement: null, mcp: null, ready: true } as unknown as SkillSourceInfo);
const render = (element: React.ReactElement) => renderToStaticMarkup(createElement(LangProvider, { lang: "fr" }, element)).replaceAll("&#x27;", "'");

describe("the editor of the scope", () => {
  test("splits the words of a line into chips", () => {
    expect(chipsOf("review, revue  pull-request,,")).toEqual(["review", "revue", "pull-request"]);
    expect(chipsOf("")).toEqual([]);
  });

  test("names the state of a skill for a project", () => {
    const scope: ProjectSkillScope = { sources: ["ecc"], skills: ["tdd-workflow"], excluded: ["redis-caching"] };
    expect(skillState(skill("tdd-workflow", "ecc"), scope)).toBe("pinned");
    expect(skillState(skill("redis-caching", "beta"), scope)).toBe("excluded");
    expect(skillState(skill("git-hooks", "beta"), scope)).toBe("out");
    expect(skillState(skill("brainstorming", "ecc"), scope)).toBe("open");
  });

  test("shows the sources with their switches, the skills pinned, and those set aside with a way back", () => {
    const html = render(createElement(SkillScopeEditor, { projectId: "p", scope: { sources: ["ecc"], skills: ["tdd-workflow"], excluded: ["redis-caching"] }, sources: [source("ecc"), source("beta")], baseSkills: [skill("tdd-workflow", "ecc"), skill("redis-caching", "beta")] }));
    expect(html).toContain("Épinglées");
    expect(html).toContain("tdd-workflow");
    expect(html).toContain("Écartées");
    expect(html).toContain("redis-caching");
    expect(html).toContain("Rétablir");
  });

  test("lists the results of a search with the state and the action of each", () => {
    const noop = () => undefined;
    const html = render(
      createElement(SkillSearchList, {
        results: [skill("git-hooks", "beta"), skill("brainstorming", "ecc"), skill("redis-caching", "beta")],
        scope: { sources: ["ecc"], skills: [], excluded: ["redis-caching"] },
        onChange: noop,
        onRead: undefined,
        onNote: noop,
      }),
    );
    expect(html).toContain("hors périmètre");
    expect(html).toContain("écartée");
    expect(html).toContain("disponible");
    expect(html.match(/Écarter/g)?.length).toBe(1);
    expect(html.match(/Épingler/g)?.length).toBe(1);
    expect(html.match(/Rétablir/g)?.length).toBe(1);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test ./packages/ui/tests/skill-scope-editor.test.tsx`
Expected: FAIL (cannot find the component).

- [ ] **Step 3: The component**

Create `packages/ui/src/components/SkillScopeEditor.tsx`. The sources, the search and the state `sent` are those of `ProjectsPane.tsx` today (lines 29 to 165: `EMPTY_SCOPE`, `saveScope`, the search through `onSearchSkills`, `capSkills`): their markup moves here, and the pane keeps the rest (the list of the projects, the memory).

```tsx
import React, { useEffect, useState } from "react";
import type { BaseSkill, ProjectRecord, ProjectSkillScope, SkillSourceInfo } from "@thinnytt/shared";
import { api } from "../api";
import { labelColon, useLang, useT } from "../i18n";
import { capSkills } from "../skillTools";

const SEARCH_RESULTS = 12;
const SEARCH_DEBOUNCE_MS = 200;

/** The chips of a line typed by the owner: split on commas and spaces, the empty ones left out, without doubles. */
export function chipsOf(text: string): string[] {
  const chips: string[] = [];
  for (const word of text.split(/[\s,]+/)) {
    const chip = word.trim();
    if (chip && !chips.includes(chip)) chips.push(chip);
  }
  return chips;
}

export type SkillState = "pinned" | "excluded" | "out" | "open";

/** The state of a skill of the base for a project. */
export function skillState(skill: { name: string; source: string }, scope: ProjectSkillScope): SkillState {
  if (scope.skills.includes(skill.name)) return "pinned";
  if (scope.excluded?.includes(skill.name)) return "excluded";
  if (scope.sources.length > 0 && !scope.sources.includes(skill.source)) return "out";
  return "open";
}

const STATE_KEYS = { pinned: "skillsStatePinned", excluded: "skillsStateExcluded", out: "skillsStateOut", open: "skillsStateOpen" } as const;

const SkillLine: React.FC<{
  name: string;
  description?: string | null;
  state: string;
  action: { label: string; run: () => void };
  onRead?: () => void;
  onNote?: () => void;
}> = ({ name, description, state, action, onRead, onNote }) => {
  const t = useT();
  return (
    <li className="skse-row">
      <div className="skse-main">
        <span className="brs-name">{name}</span>
        {description ? <span className="skse-desc">{description}</span> : null}
      </div>
      <span className="skse-state">{state}</span>
      {onRead ? (
        <button type="button" className="mini-btn" onClick={onRead}>
          {t("skillsRead")}
        </button>
      ) : null}
      {onNote ? (
        <button type="button" className="mini-btn" onClick={onNote}>
          {t("skillsNoteLabel")}
        </button>
      ) : null}
      <button type="button" className="mini-btn" onClick={action.run}>
        {action.label}
      </button>
    </li>
  );
};

export interface SkillSearchListProps {
  results: readonly BaseSkill[];
  scope: ProjectSkillScope;
  /** The change of scope the action of a skill asks. */
  onChange: (change: Partial<ProjectSkillScope>) => void;
  onRead?: (skill: BaseSkill) => void;
  onNote?: (skill: BaseSkill) => void;
}

/** The results of a search of the base, each with its state for the project and what may be done with it. */
// As written: the table below is wrong and is kept as it was planned. A skill "out" or "open" carries TWO actions,
// "Épingler" then "Écarter"; a pinned skill "Désépingler" alone; a set-aside skill "Rétablir" alone. See "As written".
export const SkillSearchList: React.FC<SkillSearchListProps> = ({ results, scope, onChange, onRead, onNote }) => {
  const t = useT();
  return (
    <ul className="skse-list">
      {results.map((skill) => {
        const state = skillState(skill, scope);
        const out = (name: string) => (scope.excluded ?? []).filter((item) => item !== name);
        const action = {
          pinned: { label: t("skillsUnpin"), run: () => onChange({ skills: scope.skills.filter((item) => item !== skill.name) }) },
          excluded: { label: t("skillsRestore"), run: () => onChange({ excluded: out(skill.name) }) },
          out: { label: t("skillsExclude"), run: () => onChange({ excluded: [...(scope.excluded ?? []), skill.name] }) },
          open: { label: t("skillsPin"), run: () => onChange({ skills: [...scope.skills, skill.name] }) },
        }[state];
        return <SkillLine key={skill.name} name={skill.name} description={skill.description} state={t(STATE_KEYS[state])} action={action} onRead={onRead ? () => onRead(skill) : undefined} onNote={onNote ? () => onNote(skill) : undefined} />;
      })}
    </ul>
  );
};

export interface SkillScopeEditorProps {
  projectId: string;
  /** The scope as it is registered. */
  scope: ProjectSkillScope;
  sources: readonly SkillSourceInfo[];
  baseSkills: readonly BaseSkill[];
  /** Searches the base. Absent: no search is offered. */
  onSearchSkills?: (query: string) => Promise<BaseSkill[]>;
  /** The project as the daemon answered it after a change. */
  onSaved?: (project: ProjectRecord) => void;
  /** Opens a skill to be read, and lets a note be written on one. Absent in the settings. */
  onRead?: (skill: BaseSkill) => void;
}

/** What a project calls on in the skill base: its sources, its pinned skills, those set aside, and the whole base to search. */
export const SkillScopeEditor: React.FC<SkillScopeEditorProps> = ({ projectId, scope, sources, baseSkills, onSearchSkills, onSaved, onRead }) => {
  const t = useT();
  const lang = useLang();
  const [skillQuery, setSkillQuery] = useState("");
  const [results, setResults] = useState<BaseSkill[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const [noteText, setNoteText] = useState("");
  // The scope shown: the one sent while the daemon answers, then the one it answered.
  const [sent, setSent] = useState<{ id: string; at: string | null; skills: ProjectSkillScope } | null>(null);
  const shown: ProjectSkillScope = sent?.id === projectId && sent.at === null ? sent.skills : scope;

  // The search of the base: the effect of ProjectsPane.tsx (lines 124-154) moves here, with setResults as its setter and setSkillMessage(...) become setFailure(...).
  useEffect(() => {
    // ... (moved unchanged)
  }, [skillQuery, onSearchSkills, t]);

  const save = (change: Partial<ProjectSkillScope>) => {
    const next: ProjectSkillScope = { sources: shown.sources, skills: shown.skills, ...(shown.excluded ? { excluded: shown.excluded } : {}), ...(shown.notes ? { notes: shown.notes } : {}), ...change };
    setSent({ id: projectId, at: null, skills: next });
    setFailure(null);
    api.setProjectSkills(projectId, next).then(
      (res) => {
        setSent({ id: projectId, at: res.project.updatedAt, skills: res.project.skills ?? next });
        onSaved?.(res.project);
      },
      (err) => {
        setSent(null);
        setFailure(err instanceof Error ? err.message : String(err));
      },
    );
  };
  const toggleSource = (id: string) => save({ sources: shown.sources.includes(id) ? shown.sources.filter((item) => item !== id) : [...shown.sources, id] });
  const pinned = baseSkills.filter((skill) => shown.skills.includes(skill.name));
  const setAside = baseSkills.filter((skill) => shown.excluded?.includes(skill.name));
  const found = capSkills(results ?? [], SEARCH_RESULTS).shown;
  const action = (label: string, run: () => void) => ({ label, run });

  return (
    <div className="skse">
      {failure ? <p className="journal-empty t-error">{failure}</p> : null}
      <section className="journal-section" aria-labelledby="skse-sources">
        <h2 id="skse-sources" className="journal-head">{t("inspectSourcesHead")}</h2>
        <ul className="skse-list">
          {sources.map((item) => (
            <li key={item.id} className="skse-row">
              <label className="skse-switch">
                <input type="checkbox" checked={shown.sources.includes(item.id)} onChange={() => toggleSource(item.id)} />
                <span>{item.name}</span>
              </label>
              {!item.ready ? <span className="report-count">{t("skillsSourceNotReady")}</span> : null}
            </li>
          ))}
        </ul>
      </section>

      <section className="journal-section" aria-labelledby="skse-pinned">
        <h2 id="skse-pinned" className="journal-head">{t("skillsPinnedHead")}<span className="report-count">{pinned.length}</span></h2>
        {pinned.length === 0 ? <p className="journal-empty">{t("reportNone")}</p> : null}
        <ul className="skse-list">
          {pinned.map((skill) => (
            <SkillLine
              key={skill.name}
              name={skill.name}
              description={skill.description}
              state={t(STATE_KEYS.pinned)}
              action={action(t("skillsUnpin"), () => save({ skills: shown.skills.filter((item) => item !== skill.name) }))}
              onRead={onRead ? () => onRead(skill) : undefined}
              onNote={() => setNoteFor(skill.name)}
            />
          ))}
        </ul>
      </section>

      <section className="journal-section" aria-labelledby="skse-excluded">
        <h2 id="skse-excluded" className="journal-head">{t("skillsExcludedHead")}<span className="report-count">{setAside.length}</span></h2>
        {setAside.length === 0 ? <p className="journal-empty">{t("reportNone")}</p> : null}
        <ul className="skse-list">
          {setAside.map((skill) => (
            <SkillLine
              key={skill.name}
              name={skill.name}
              description={skill.description}
              state={t(STATE_KEYS.excluded)}
              action={action(t("skillsRestore"), () => save({ excluded: (shown.excluded ?? []).filter((item) => item !== skill.name) }))}
            />
          ))}
        </ul>
      </section>

      {onSearchSkills ? (
        <section className="journal-section" aria-labelledby="skse-all">
          <h2 id="skse-all" className="journal-head">{t("skillsAllHead")}</h2>
          <input type="search" className="report-search" value={skillQuery} placeholder={t("skillsSearchPlaceholder")} aria-label={t("skillsAllHead")} onChange={(event) => setSkillQuery(event.target.value)} />
          {results && found.length === 0 ? <p className="journal-empty">{t("reportNone")}</p> : null}
          <SkillSearchList results={found} scope={shown} onChange={save} onRead={onRead} onNote={(skill) => setNoteFor(skill.name)} />
        </section>
      ) : null}

      {noteFor ? (
        <section className="journal-section" aria-labelledby="skse-note">
          <h2 id="skse-note" className="journal-head">{t("skillsNoteLabel")}{labelColon(lang)}{noteFor}</h2>
          <textarea className="skse-note" value={noteText} maxLength={500} rows={3} placeholder={t("skillsNotePlaceholder")} onChange={(event) => setNoteText(event.target.value)} />
          <div className="kcard-actions">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                const notes = { ...(shown.notes ?? {}) };
                if (noteText.trim()) notes[noteFor] = noteText.trim();
                else delete notes[noteFor];
                save({ notes });
                setNoteFor(null);
                setNoteText("");
              }}
            >
              {t("skillsNoteSave")}
            </button>
            <button
              type="button"
              className="mini-btn"
              onClick={() => {
                setNoteFor(null);
                setNoteText("");
              }}
            >
              {t("actionCancel")}
            </button>
          </div>
        </section>
      ) : null}
    </div>
  );
};
```

The effect marked "moved unchanged" is the one of `ProjectsPane.tsx` (lines 120-154): paste its body, with `setResults` as its setter and `setSkillMessage(...)` become `setFailure(...)`. The note is prefilled with the one already written (`setNoteText(shown.notes?.[skill.name] ?? "")` where `setNoteFor` is called). In `packages/ui/src/components/ProjectsPane.tsx` (under `components/settings/`), the markup that moved is replaced by `<SkillScopeEditor projectId={project.id} scope={project.skills ?? EMPTY_SCOPE} sources={skillSources} baseSkills={skillBase} onSearchSkills={onSearchSkills} onSaved={...} />`, fed with what the pane already reads; the prop `skillSources` of the pane is widened to `readonly SkillSourceInfo[]` (App already holds that type, and SettingsPanel already passes it down); the pane has no `onRead` to give, and the prop is optional, so it is left out. Its test, `packages/ui/tests/settings-projects.test.tsx`, stays green: where it asserted a detail of the former markup (the ids and the checked state of the source switches, `skill-chip`, `skill-chip-name`, the aria-label of a remove button, the counts of a source, the placeholder of the search), the same fact is asserted on the markup of the editor (its `skse-switch` and its label, its unpin buttons and their labels, the placeholder from the key `skillsSearchPlaceholder`).

- [ ] **Step 4: The strings and the styles**

In `packages/ui/src/i18n.ts` (`dict.fr`, then `dict.en`):

| key | fr | en |
|---|---|---|
| `skillsPinnedHead` | Épinglées | Pinned |
| `skillsExcludedHead` | Écartées | Set aside |
| `skillsSourceNotReady` | outil absent | tool missing |
| `skillsAllHead` | Toutes les compétences | All the skills |
| `skillsSearchPlaceholder` | Chercher dans la base | Search the base |
| `skillsStatePinned` | épinglée | pinned |
| `skillsStateExcluded` | écartée | set aside |
| `skillsStateOut` | hors périmètre | out of scope |
| `skillsStateOpen` | disponible | available |
| `skillsPin` | Épingler | Pin |
| `skillsUnpin` | Désépingler | Unpin |
| `skillsExclude` | Écarter | Set aside |
| `skillsRestore` | Rétablir | Restore |
| `skillsRead` | Lire | Read |
| `skillsNoteLabel` | Note pour ce projet | Note for this project |
| `skillsNotePlaceholder` | Comment l'utiliser dans ce projet | How to use it in this project |
| `skillsNoteSave` | Enregistrer la note | Save the note |

(`inspectSourcesHead` exists.) Append to `packages/ui/src/console.css`:

```css
/* ============ The skills of a project: the editor of the scope, the use, the agents ============ */
.skse { display: flex; flex-direction: column; gap: var(--sp-4); }
.skse-list { list-style: none; margin: 0; padding: 0; }
.skse-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2) var(--sp-4); padding: var(--sp-2) 0; border-bottom: 1px solid var(--console-line); }
.skse-row:last-child { border-bottom: 0; }
.skse-main { display: flex; flex-direction: column; flex: 1 1 240px; min-width: 0; }
.skse-desc { font-size: var(--fs-12); color: var(--console-text-muted); }
.skse-state { font-size: var(--fs-12); color: var(--console-text-muted); }
.skse-switch { display: flex; align-items: center; gap: var(--sp-2); font-size: var(--fs-14); color: var(--console-text); }
.skse-note { width: 100%; min-height: 72px; padding: var(--sp-2); background: var(--console-well); border: 1px solid var(--console-line-strong); border-radius: var(--radius); color: var(--console-text); font: inherit; resize: vertical; }
```

- [ ] **Step 5: Run the tests**

Run: `bun test ./packages/ui/tests/skill-scope-editor.test.tsx ./packages/ui/tests/design-system.test.ts` and `packages/ui/tests/settings-projects.test.tsx`
Expected: PASS.
Run: `bun run typecheck`
Expected: clean.

---

### Task 6: The tab: the skills

**Files:**
- Create: `packages/ui/src/components/report/SkillsSection.tsx`
- Modify: `packages/ui/src/api.ts`, `i18n.ts`, `console.css`
- Test: `packages/ui/tests/skills-section.test.tsx` (create)

**Interfaces:**
- Consumes: `SkillScopeEditor` (Task 5), the routes of Task 3, `api.getSkillBase(query)` (`api.ts:867`), `api.listSkills(cwd)` (`api.ts:857`).
- Produces: `api.getProjectSkillUsage(id)`, `api.readProjectSkill(id, query)`; `SkillsUsed`, `SkillReader`, `SkillsSection`.

- [ ] **Step 1: Write the failing test**

Create `packages/ui/tests/skills-section.test.tsx`:

```tsx
import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ProjectSkillUsage, SkillUseStat } from "@thinnytt/shared";
import { LangProvider } from "../src/i18n";
import { SkillsUsed, SkillReader } from "../src/components/report/SkillsSection";

const stat = (name: string, extra: Partial<SkillUseStat> = {}): SkillUseStat => ({ name, source: "alpha", count: 2, sessions: 1, lastUsedAt: "2026-12-16T10:00:00.000Z", ...extra });
const usage: ProjectSkillUsage = { offered: [stat("redis-caching"), stat("react-testing", { count: 1 })], opened: [stat("redis-caching", { count: 5 })] };
const render = (lang: "fr" | "en", element: ReactElement) => renderToStaticMarkup(createElement(LangProvider, { lang }, element));

describe("what the project used", () => {
  test("lists the skills offered and those opened, with their counts", () => {
    const html = render("fr", createElement(SkillsUsed, { usage, onRead: () => undefined }));
    expect(html).toContain("Utilisées dans ce projet");
    expect(html).toContain("Proposées avec un ordre");
    expect(html).toContain("Ouvertes par l'agent");
    expect(html).toContain("react-testing");
    expect(html).toContain("5 fois dans 1 session(s)");
  });
  test("says so when nothing was used yet", () => {
    expect(render("en", createElement(SkillsUsed, { usage: { offered: [], opened: [] }, onRead: () => undefined }))).toContain("None yet");
  });
});

describe("reading a skill", () => {
  test("renders its text as Markdown and names it", () => {
    const html = render("fr", createElement(SkillReader, { skill: { name: "redis-caching", source: "alpha", path: "/base/SKILL.md", content: "# Cache\n\nUse Redis." }, onClose: () => undefined }));
    expect(html).toContain("redis-caching");
    expect(html).toContain("<h1");
    expect(html).toContain("Use Redis.");
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test ./packages/ui/tests/skills-section.test.tsx`
Expected: FAIL (cannot find the component).

- [ ] **Step 3: The client and the component**

In `packages/ui/src/api.ts`, after `setProjectSkills` (line 519), with `ProjectSkillUsage` added to the import of `@thinnytt/shared`:

```ts
  /** What one project made of the skills: offered with its orders, opened by its agents. */
  async getProjectSkillUsage(id: string): Promise<{ usage: ProjectSkillUsage }> {
    return requestJson<{ usage: ProjectSkillUsage }>(`/api/projects/${encodeURIComponent(id)}/skills/usage`);
  },

  /** The text of a skill: from the base by its name, from the folder of the project by a listed path. */
  async readProjectSkill(
    id: string,
    query: { name?: string; path?: string },
  ): Promise<{ skill: { name: string; source: string | null; path: string; content: string } }> {
    const qs = query.name ? `name=${encodeURIComponent(query.name)}` : `path=${encodeURIComponent(query.path ?? "")}`;
    return requestJson(`/api/projects/${encodeURIComponent(id)}/skills/content?${qs}`);
  },
```

Create `packages/ui/src/components/report/SkillsSection.tsx`:

```tsx
import React, { useCallback, useState } from "react";
import type { BaseSkill, ProjectRecord, ProjectSkillUsage, SkillSourceInfo, SkillSummary, SkillUseStat } from "@thinnytt/shared";
import { api } from "../../api";
import { labelColon, useLang, useT } from "../../i18n";
import { formatRelativeTime } from "../../projectUtils";
import { useProjectRead } from "../../useProjectRead";
import { ChatMarkdown } from "../chat/ChatMarkdown";
import { SkillScopeEditor } from "../SkillScopeEditor";

export interface SkillRead {
  name: string;
  source: string | null;
  path: string;
  content: string;
}

/** A skill open in the console: its text as Markdown. */
export const SkillReader: React.FC<{ skill: SkillRead; onClose: () => void }> = ({ skill, onClose }) => {
  const t = useT();
  return (
    <section className="journal-section skread" aria-labelledby="skread">
      <h2 id="skread" className="journal-head">
        {skill.name}
        {skill.source ? <span className="report-count">{skill.source}</span> : null}
        <button type="button" className="mini-btn" onClick={onClose}>
          {t("skillsReadClose")}
        </button>
      </h2>
      <p className="report-path">{skill.path}</p>
      <ChatMarkdown text={skill.content} className="skread-body" />
    </section>
  );
};

const UsedList: React.FC<{ id: string; title: string; stats: SkillUseStat[]; nowMs: number; onRead: (stat: SkillUseStat) => void }> = ({ id, title, stats, nowMs, onRead }) => {
  const t = useT();
  const lang = useLang();
  return (
    <section className="journal-section" aria-labelledby={id}>
      <h3 id={id} className="journal-subhead">
        {title}
        <span className="report-count">{stats.length}</span>
      </h3>
      {stats.length === 0 ? <p className="journal-empty">{t("reportNone")}</p> : null}
      <ul className="skse-list">
        {stats.map((stat) => (
          <li key={stat.name} className="skse-row">
            <div className="skse-main">
              <span className="brs-name">{stat.name}</span>
              {stat.source ? <span className="skse-desc">{stat.source}</span> : null}
            </div>
            <span className="skse-state">
              {t("skillsUsedTimes", { count: stat.count, sessions: stat.sessions })}
              {stat.lastUsedAt ? ` · ${formatRelativeTime(stat.lastUsedAt, lang, nowMs)}` : ""}
            </span>
            <button type="button" className="mini-btn" onClick={() => onRead(stat)}>
              {t("skillsRead")}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
};

/** What the project used, read from its transcripts: offered with its orders, opened by its agents. */
export const SkillsUsed: React.FC<{ usage: ProjectSkillUsage; onRead: (stat: SkillUseStat) => void }> = ({ usage, onRead }) => {
  const t = useT();
  const nowMs = Date.now();
  return (
    <section className="journal-section" aria-labelledby="skused">
      <h2 id="skused" className="journal-head">{t("skillsUsedHead")}</h2>
      <p className="skse-state">{t("skillsUsedHint")}</p>
      {usage.offered.length === 0 && usage.opened.length === 0 ? <p className="journal-empty">{t("skillsUsedNone")}</p> : null}
      <UsedList id="skused-offered" title={t("skillsUsedOffered")} stats={usage.offered} nowMs={nowMs} onRead={onRead} />
      <UsedList id="skused-opened" title={t("skillsUsedOpened")} stats={usage.opened} nowMs={nowMs} onRead={onRead} />
    </section>
  );
};

/** The skills of the tab Compétences et agents: what the project used, what it calls on, its folder. */
export const SkillsSection: React.FC<{ project: ProjectRecord; refreshKey: number; onProject: (project: ProjectRecord) => void }> = ({ project, refreshKey, onProject }) => {
  const t = useT();
  const [reading, setReading] = useState<SkillRead | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const readUsage = useCallback((id: string) => api.getProjectSkillUsage(id).then((res) => res.usage), []);
  const usage = useProjectRead(project.id, refreshKey, readUsage, { minIntervalMs: 30_000 });
  // The base and its sources: the answer of getSkillBase carries both.
  const readBase = useCallback(async (id: string) => {
    const res = await api.getSkillBase("");
    return { sources: res.sources, skills: res.skills };
  }, []);
  const base = useProjectRead(project.id, refreshKey, readBase, { minIntervalMs: 60_000 });
  // The folder alone: listSkills answers the skills of the home too.
  const readLocal = useCallback((id: string) => api.listSkills(project.path).then((res) => res.skills.filter((skill) => skill.origin === "project")), [project.path]);
  const local = useProjectRead(project.id, refreshKey, readLocal, { minIntervalMs: 60_000 });

  const read = (target: { name?: string; path?: string }) => {
    setFailure(null);
    api.readProjectSkill(project.id, target).then(
      (res) => setReading(res.skill),
      (err) => setFailure(err instanceof Error ? err.message : String(err)),
    );
  };
  const search = async (query: string): Promise<BaseSkill[]> => (await api.getSkillBase(query)).skills.slice(0, 12);

  return (
    <div className="skse">
      {failure ? <p className="journal-empty t-error">{failure}</p> : null}
      {usage.data ? <SkillsUsed usage={usage.data} onRead={(stat) => read(stat.source ? { name: stat.name } : { path: stat.path ?? "" })} /> : usage.error ? <p className="journal-empty t-error">{t("skillsUnavailable")}</p> : null}
      {reading ? <SkillReader skill={reading} onClose={() => setReading(null)} /> : null}
      {base.data ? (
        <SkillScopeEditor
          key={project.id}
          projectId={project.id}
          scope={project.skills ?? { sources: [], skills: [] }}
          sources={base.data.sources}
          baseSkills={base.data.skills}
          onSearchSkills={search}
          onSaved={onProject}
          onRead={(skill) => read({ name: skill.name })}
        />
      ) : null}
      <section className="journal-section" aria-labelledby="sklocal">
        <h2 id="sklocal" className="journal-head">{t("skillsLocalHead")}</h2>
        {local.data && local.data.length > 0 ? (
          <ul className="skse-list">
            {local.data.map((skill: SkillSummary) => (
              <li key={skill.path} className="skse-row">
                <div className="skse-main">
                  <span className="brs-name">{skill.name}</span>
                  {skill.description ? <span className="skse-desc">{skill.description}</span> : null}
                </div>
                <button type="button" className="mini-btn" onClick={() => read({ path: skill.path })}>
                  {t("skillsRead")}
                </button>
              </li>
            ))}
          </ul>
        ) : local.error ? (
          <p className="journal-empty t-error">{t("skillsUnavailable")}</p>
        ) : (
          <p className="journal-empty">{t("skillsLocalNone")}</p>
        )}
      </section>
    </div>
  );
};
```

`SkillBaseResponse` (`api.ts:348`) is `{ sources: SkillSourceInfo[]; skills: BaseSkill[] }`: the two lists are read under these names, and the props of the editor take them as they are.

- [ ] **Step 4: The strings and the styles**

In `packages/ui/src/i18n.ts` (`dict.fr`, then `dict.en`):

| key | fr | en |
|---|---|---|
| `skillsUsedHead` | Utilisées dans ce projet | Used in this project |
| `skillsUsedHint` | Proposées : passées avec un ordre. Ouvertes : lues par l'agent. | Offered: briefed with an order. Opened: read by the agent. |
| `skillsUsedOffered` | Proposées avec un ordre | Offered with an order |
| `skillsUsedOpened` | Ouvertes par l'agent | Opened by the agent |
| `skillsUsedNone` | Aucune pour l'instant : cela se remplit au fil des ordres. | None yet: this fills as orders run. |
| `skillsUsedTimes` | {count} fois dans {sessions} session(s) | {count} time(s) in {sessions} session(s) |
| `skillsReadClose` | Fermer | Close |
| `skillsLocalHead` | Compétences du dossier | Skills of the folder |
| `skillsLocalNone` | Aucune compétence dans le dossier du projet. | No skill in the folder of the project. |
| `skillsUnavailable` | Les compétences n'ont pas pu être lues. | The skills could not be read. |

Append to `packages/ui/src/console.css`:

```css
.skread-body { font-size: var(--fs-14); }
```

- [ ] **Step 5: Run the tests**

Run: `bun test ./packages/ui/tests/skills-section.test.tsx ./packages/ui/tests/design-system.test.ts`
Expected: PASS.
Run: `bun run typecheck`
Expected: clean.

---

### Task 7: The tab: the agents

**Files:**
- Create: `packages/ui/src/components/report/AgentsSection.tsx`, `SpecialistForm.tsx`
- Modify: `packages/ui/src/api.ts`, `packages/ui/src/components/settings/SpecialistsGroup.tsx`, `i18n.ts`, `console.css`
- Test: `packages/ui/tests/agents-section.test.tsx` (create)

**Interfaces:**
- Consumes: the routes of Task 4.
- Produces: `api.getSpecialists(projectId?)`, `api.createSpecialist(input)`, `api.updateSpecialist(id, patch)` widened; `SpecialistForm`; `orderSpecialists`, `AgentsView`, `AgentsSection`.

- [ ] **Step 1: Write the failing test**

Create `packages/ui/tests/agents-section.test.tsx`:

```tsx
import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SpecialistAgent, SpecialistsOverview } from "@thinnytt/shared";
import { LangProvider } from "../src/i18n";
import { AgentsView, orderSpecialists } from "../src/components/report/AgentsSection";
import { SpecialistForm } from "../src/components/report/SpecialistForm";

const specialist = (id: string, name: string, extra: Partial<SpecialistAgent> = {}): SpecialistAgent => ({
  id, name, domain: "Quality", mission: "Review", instructions: "", triggers: ["review"], skills: [], runtime: null, model: "", tier: "balanced",
  state: "standby", runs: 0, failures: 0, costUsd: 0, lastRunAt: null, createdFrom: "", createdAt: "", updatedAt: "", ...extra,
});
const noop = () => undefined;

describe("the agents of a project", () => {
  test("come with those invited by its sessions first, by how much they worked", () => {
    const ordered = orderSpecialists([specialist("a", "Writer"), specialist("b", "Reviewer"), specialist("c", "Tester")], [
      { specialistId: "c", sessions: 3, lastAt: "2026-12-16T10:00:00.000Z" },
      { specialistId: "b", sessions: 1, lastAt: "2026-12-15T10:00:00.000Z" },
    ]);
    expect(ordered.map((item) => item.specialist.id)).toEqual(["c", "b", "a"]);
  });

  test("are drawn with their use, the tools with their model, and the button of a new one", () => {
    const html = renderToStaticMarkup(
      createElement(
        LangProvider,
        { lang: "fr" },
        createElement(AgentsView, {
          overview: {
            specialists: [specialist("b", "Reviewer"), specialist("a", "Writer")],
            enabled: true,
            modelChoice: true,
            models: { claude: ["opus"], zcode: ["glm-5.4"], hermes: [], acp: [] },
            use: [{ specialistId: "b", sessions: 2, lastAt: "2026-12-16T10:00:00.000Z" }],
          } satisfies SpecialistsOverview,
          agents: [
            { agentType: "claude", installed: true, binaryPath: "/a", acpAvailable: false, version: "1" },
            { agentType: "hermes", installed: false, binaryPath: null, acpAvailable: false, version: null },
          ] as never,
          agentModels: { claude: "opus", zcode: "", hermes: "", acp: "" } as never,
          error: null,
          onEdit: noop,
          onNew: noop,
          onOpenSettings: noop,
        }),
      ),
    ).replaceAll("&#x27;", "'");
    expect(html).toContain("Agents de code");
    expect(html).toContain("Claude");
    expect(html).toContain("Hermes");
    expect(html).toContain("non installé");
    expect(html).toContain("Les agents de ce projet");
    expect(html).toContain("2 session(s)");
    expect(html.indexOf("Reviewer")).toBeLessThan(html.indexOf("Writer"));
    expect(html).toContain("Nouvel agent");
  });

  test("draw the form of a specialist empty, and filled for one known", () => {
    const draw = (known?: SpecialistAgent) =>
      renderToStaticMarkup(createElement(LangProvider, { lang: "fr" }, createElement(SpecialistForm, { specialist: known, onSave: noop, onCancel: noop })));
    expect(draw()).toContain("Créer");
    expect(draw(specialist("b", "Reviewer", { triggers: ["review", "revue"] }))).toContain("revue");
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test ./packages/ui/tests/agents-section.test.tsx`
Expected: FAIL (cannot find the modules).

- [ ] **Step 3: The client**

In `packages/ui/src/api.ts`: `getSpecialists` (line 1071) takes an optional project, `updateSpecialist` (line 1076) the keys of Task 4, and a `createSpecialist` stands after them:

```ts
  async getSpecialists(projectId?: string): Promise<SpecialistsOverview> {
    return requestJson<SpecialistsOverview>(`/api/specialists${projectId ? `?project=${encodeURIComponent(projectId)}` : ""}`);
  },
```

```ts
  /** Writes a specialist by hand: it starts on standby. */
  async createSpecialist(input: { name: string; domain?: string; mission?: string; instructions?: string; triggers?: string[]; skills?: string[] }): Promise<{ specialist: SpecialistAgent }> {
    return requestJson<{ specialist: SpecialistAgent }>("/api/specialists", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
```

`updateSpecialist` keeps its former parameters and gains `domain?: string; mission?: string; instructions?: string; triggers?: string[]; skills?: string[]`, each sent when it is defined (its former callers send `tier` and `model`: they keep working).

Create `packages/ui/src/components/report/SpecialistForm.tsx`:

```tsx
import React, { useState } from "react";
import type { SpecialistAgent } from "@thinnytt/shared";
import { useT } from "../../i18n";
import { chipsOf } from "../SkillScopeEditor";

export interface SpecialistInput {
  name: string;
  domain: string;
  mission: string;
  instructions: string;
  triggers: string[];
  skills: string[];
}

/** A line of chips: typed, added with Enter, removed by a click. */
const Chips: React.FC<{ label: string; items: string[]; placeholder: string; onChange: (items: string[]) => void }> = ({ label, items, placeholder, onChange }) => {
  const t = useT();
  const [text, setText] = useState("");
  const add = () => {
    const added = chipsOf(text).filter((chip) => !items.includes(chip));
    if (added.length > 0) onChange([...items, ...added]);
    setText("");
  };
  return (
    <div className="skse-row">
      <span className="skse-state">{label}</span>
      <div className="chips">
        {items.map((item) => (
          <span key={item} className="kchip">
            {item}
            <button type="button" className="chip-x" aria-label={`${t("specialistRemoveChip")} ${item}`} onClick={() => onChange(items.filter((kept) => kept !== item))}>
              x
            </button>
          </span>
        ))}
        <input
          className="chip-input"
          value={text}
          placeholder={placeholder}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === ",") {
              event.preventDefault();
              add();
            }
          }}
          onBlur={add}
        />
      </div>
    </div>
  );
};

export interface SpecialistFormProps {
  /** The specialist changed. Absent: a new one. */
  specialist?: SpecialistAgent;
  onSave: (input: SpecialistInput) => void;
  onCancel: () => void;
}

/** What a specialist is: written by hand, new or changed. The tier and the model stay as they are. */
export const SpecialistForm: React.FC<SpecialistFormProps> = ({ specialist, onSave, onCancel }) => {
  const t = useT();
  const [name, setName] = useState(specialist?.name ?? "");
  const [domain, setDomain] = useState(specialist?.domain ?? "");
  const [mission, setMission] = useState(specialist?.mission ?? "");
  const [instructions, setInstructions] = useState(specialist?.instructions ?? "");
  const [triggers, setTriggers] = useState<string[]>(specialist?.triggers ?? []);
  const [skills, setSkills] = useState<string[]>(specialist?.skills ?? []);
  const valid = name.trim().length > 0 && triggers.length > 0;

  return (
    <form
      className="kedit"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) onSave({ name: name.trim(), domain: domain.trim(), mission, instructions, triggers, skills });
      }}
    >
      <label className="brs-field">
        <span>{t("specialistName")}</span>
        <input className="report-search" value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      <label className="brs-field">
        <span>{t("specialistDomain")}</span>
        <input className="report-search" value={domain} onChange={(event) => setDomain(event.target.value)} />
      </label>
      <label className="brs-field">
        <span>{t("specialistMission")}</span>
        <textarea value={mission} rows={2} onChange={(event) => setMission(event.target.value)} />
      </label>
      <label className="brs-field">
        <span>{t("specialistInstructions")}</span>
        <textarea value={instructions} rows={4} onChange={(event) => setInstructions(event.target.value)} />
      </label>
      <Chips label={t("specialistTriggers")} items={triggers} placeholder={t("specialistTriggerPlaceholder")} onChange={setTriggers} />
      <Chips label={t("specialistSkills")} items={skills} placeholder={t("specialistTriggerPlaceholder")} onChange={setSkills} />
      {triggers.length === 0 ? <span className="brs-hint">{t("specialistTriggerNeeded")}</span> : null}
      <div className="kcard-actions">
        <button type="submit" className="btn btn-sm" disabled={!valid}>
          {specialist ? t("actionSave") : t("specialistCreate")}
        </button>
        <button type="button" className="mini-btn" onClick={onCancel}>
          {t("actionCancel")}
        </button>
      </div>
    </form>
  );
};
```

The skills are chips typed by name, as the triggers are: the base holds 494 of them and the owner knows the ones he wants.

Create `packages/ui/src/components/report/AgentsSection.tsx`:

```tsx
import React, { useCallback, useState } from "react";
import type { AgentAvailability, AgentModelMap, SpecialistAgent, SpecialistsOverview } from "@thinnytt/shared";
import { api } from "../../api";
import { labelColon, useLang, useT } from "../../i18n";
import { AGENT_LABELS, formatRelativeTime } from "../../projectUtils";
import { useProjectRead } from "../../useProjectRead";
import { SpecialistForm, type SpecialistInput } from "./SpecialistForm";

/** The specialists of a project: those its sessions invited first, by how much they worked, then the others. */
export function orderSpecialists(
  specialists: readonly SpecialistAgent[],
  use: ReadonlyArray<{ specialistId: string; sessions: number; lastAt: string | null }> = [],
): Array<{ specialist: SpecialistAgent; sessions: number; lastAt: string | null }> {
  const of = new Map(use.map((item) => [item.specialistId, item]));
  return specialists
    .map((specialist) => ({ specialist, sessions: of.get(specialist.id)?.sessions ?? 0, lastAt: of.get(specialist.id)?.lastAt ?? null }))
    .sort((a, b) => b.sessions - a.sessions || (b.lastAt ?? "").localeCompare(a.lastAt ?? "") || a.specialist.name.localeCompare(b.specialist.name));
}

export interface AgentsViewProps {
  overview: SpecialistsOverview | null;
  error: string | null;
  agents: readonly AgentAvailability[];
  agentModels: AgentModelMap;
  onEdit: (specialist: SpecialistAgent) => void;
  onNew: () => void;
  onOpenSettings: (tab: string) => void;
}

/** The agents drawn: the tools of the Mac, then the specialists of the project. */
export const AgentsView: React.FC<AgentsViewProps> = ({ overview, error, agents, agentModels, onEdit, onNew, onOpenSettings }) => {
  const t = useT();
  const lang = useLang();
  const nowMs = Date.now();
  const ordered = orderSpecialists(overview?.specialists ?? [], overview?.use);
  return (
    <>
      <section className="journal-section" aria-labelledby="agcode">
        <h2 id="agcode" className="journal-head">{t("codeAgentsHead")}</h2>
        <ul className="skse-list">
          {agents.map((agent) => (
            <li key={agent.agentType} className="skse-row">
              <span className="brs-name">{AGENT_LABELS[agent.agentType]}</span>
              <span className="skse-state">{agent.installed ? t("codeAgentInstalled") : t("codeAgentMissing")}</span>
              <span className="skse-desc">
                {t("codeAgentModel")}
                {labelColon(lang)}
                {agentModels[agent.agentType]?.trim() || t("codeAgentModelNone")}
              </span>
              <button type="button" className="mini-btn" onClick={() => onOpenSettings("agents")}>
                {t("codeAgentChange")}
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section className="journal-section" aria-labelledby="agproj">
        <h2 id="agproj" className="journal-head">
          {t("projectAgentsHead")}
          <span className="report-count">{ordered.length}</span>
        </h2>
        {error ? <p className="journal-empty t-error">{t("skillsUnavailable")}</p> : null}
        {ordered.length === 0 && !error ? <p className="journal-empty">{t("projectAgentsNone")}</p> : null}
        <ul className="skse-list">
          {ordered.map(({ specialist, sessions, lastAt }) => (
            <li key={specialist.id} className="skse-row">
              <div className="skse-main">
                <span className="brs-name">{specialist.name}</span>
                <span className="skse-desc">{specialist.domain} · {specialist.mission || specialist.triggers.join(", ")}</span>
                <span className="skse-state">
                  {t("projectAgentsSessions", { n: sessions })}
                  {lastAt ? ` · ${formatRelativeTime(lastAt, lang, nowMs)}` : ""}
                  {specialist.state === "retired" ? ` · ${t("projectAgentRetired")}` : ""}
                </span>
              </div>
              <button type="button" className="mini-btn" onClick={() => onEdit(specialist)}>
                {t("actionEdit")}
              </button>
            </li>
          ))}
        </ul>
        <div className="kcard-actions">
          <button type="button" className="btn btn-sm" onClick={onNew}>
            {t("specialistNew")}
          </button>
        </div>
      </section>
    </>
  );
};

export interface AgentsSectionProps {
  project: { id: string };
  refreshKey: number;
  agents: readonly AgentAvailability[];
  agentModels: AgentModelMap;
  onOpenSettings: (tab: string) => void;
}

/** The agents of the tab Compétences et agents: read, drawn, and managed. */
export const AgentsSection: React.FC<AgentsSectionProps> = ({ project, refreshKey, agents, agentModels, onOpenSettings }) => {
  const t = useT();
  const [editing, setEditing] = useState<SpecialistAgent | "new" | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const read = useCallback((id: string) => api.getSpecialists(id), []);
  const { data, error, again } = useProjectRead(project.id, refreshKey, read, { minIntervalMs: 15_000 });

  const save = (input: SpecialistInput, id?: string) => {
    setFailure(null);
    (id ? api.updateSpecialist(id, input) : api.createSpecialist(input)).then(
      () => {
        setEditing(null);
        again();
      },
      (err) => setFailure(err instanceof Error ? err.message : String(err)),
    );
  };

  return (
    <div className="skse">
      {failure ? <p className="journal-empty t-error">{failure}</p> : null}
      <AgentsView
        overview={data ?? null}
        error={error}
        agents={agents}
        agentModels={agentModels}
        onEdit={setEditing}
        onNew={() => setEditing("new")}
        onOpenSettings={onOpenSettings}
      />
      {editing ? (
        <section className="journal-section" aria-labelledby="agedit">
          <h2 id="agedit" className="journal-head">{editing === "new" ? t("specialistNew") : t("actionEdit")}</h2>
          <SpecialistForm
            key={editing === "new" ? "new" : editing.id}
            specialist={editing === "new" ? undefined : editing}
            onSave={(input) => save(input, editing === "new" ? undefined : editing.id)}
            onCancel={() => setEditing(null)}
          />
        </section>
      ) : null}
    </div>
  );
};
```

`useT` is imported beside `labelColon` in this file.

In `packages/ui/src/components/settings/SpecialistsGroup.tsx`, add to each `SpecialistItem` a `mini-btn` `Modifier` (the key `actionEdit`) that opens the shared `SpecialistForm` for that specialist, and under the list a button `specialistNew` that opens it empty; the tier and the model stay edited by their `ConsoleSelect` where they are; `api.updateSpecialist` carries the new keys. Its test stays green.

- [ ] **Step 4: The strings and the styles**

In `packages/ui/src/i18n.ts` (`dict.fr`, then `dict.en`):

| key | fr | en |
|---|---|---|
| `codeAgentsHead` | Agents de code | Code agents |
| `codeAgentInstalled` | installé | installed |
| `codeAgentMissing` | non installé | not installed |
| `codeAgentModel` | Modèle | Model |
| `codeAgentModelNone` | Réglage de l'outil | Default of the tool |
| `codeAgentChange` | Changer dans les réglages | Change in the settings |
| `projectAgentsHead` | Les agents de ce projet | The agents of this project |
| `projectAgentsSessions` | {n} session(s) | {n} session(s) |
| `projectAgentRetired` | oublié | forgotten |
| `projectAgentsNone` | Aucun agent n'a encore travaillé sur ce projet. | No agent has worked on this project yet. |
| `specialistNew` | Nouvel agent | New agent |
| `specialistName` | Nom | Name |
| `specialistDomain` | Domaine | Line of work |
| `specialistMission` | Mission | Mission |
| `specialistInstructions` | Instructions | Instructions |
| `specialistTriggers` | Déclencheurs | Triggers |
| `specialistTriggerPlaceholder` | Un mot ou une expression, puis Entrée | A word or a phrase, then Enter |
| `specialistSkills` | Compétences | Skills |
| `specialistRemoveChip` | Retirer | Remove |
| `specialistCreate` | Créer | Create |
| `specialistTriggerNeeded` | Au moins un déclencheur est nécessaire. | At least one trigger is needed. |

Append to `packages/ui/src/console.css`:

```css
.chips { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-1); flex: 1 1 240px; }
.chip-x { margin-left: var(--sp-1); padding: 0; background: transparent; border: 0; color: var(--console-text-muted); cursor: pointer; }
.chip-input { width: 160px; height: 24px; padding: 0 var(--sp-1); background: transparent; border: 0; border-bottom: 1px solid var(--console-line-strong); color: var(--console-text); font: inherit; font-size: var(--fs-12); }
```

- [ ] **Step 5: Run the tests**

Run: `bun test ./packages/ui/tests/agents-section.test.tsx ./packages/ui/tests/design-system.test.ts`
Expected: PASS.
Run: `bun run typecheck`
Expected: clean.

---

### Task 8: The tab in the body of the project

**Files:**
- Create: `packages/ui/src/components/report/TeamTab.tsx`
- Modify: `packages/ui/src/components/report/ProjectTabBody.tsx`, `packages/ui/src/components/ProjectView.tsx`, `packages/ui/src/components/SimpleProjects.tsx`, `packages/ui/src/App.tsx`
- Test: `packages/ui/tests/project-tabs.test.tsx` (extend)

- [ ] **Step 1: Write the failing test**

In `packages/ui/tests/project-tabs.test.tsx` (with `PENDING_TABS` imported from the body):

```tsx
  test("leaves the tab Contexte alone to the plan that fills it", () => {
    expect(PENDING_TABS).toEqual(["context"]);
  });
```

- [ ] **Step 2: Run it to verify it fails**

Run: `bun test ./packages/ui/tests/project-tabs.test.tsx`
Expected: FAIL (`PENDING_TABS` is not exported).

- [ ] **Step 3: The tab**

Create `packages/ui/src/components/report/TeamTab.tsx`:

```tsx
import React from "react";
import type { AgentAvailability, AgentModelMap, ProjectRecord } from "@thinnytt/shared";
import { AgentsSection } from "./AgentsSection";
import { SkillsSection } from "./SkillsSection";

export interface TeamTabProps {
  project: ProjectRecord;
  refreshKey: number;
  /** The project as the daemon answered it after a change of its scope. */
  onProject: (project: ProjectRecord) => void;
  agents: readonly AgentAvailability[];
  agentModels: AgentModelMap;
  onOpenSettings: (tab: string) => void;
}

/** The tab Compétences et agents: what the project used and calls on, then its agents. */
export const TeamTab: React.FC<TeamTabProps> = (props) => (
  <div className="report-sections">
    <SkillsSection project={props.project} refreshKey={props.refreshKey} onProject={props.onProject} />
    <AgentsSection project={props.project} refreshKey={props.refreshKey} agents={props.agents} agentModels={props.agentModels} onOpenSettings={props.onOpenSettings} />
  </div>
);
```

In `packages/ui/src/components/report/ProjectTabBody.tsx`:

```tsx
/** The tabs a later plan fills yet: their name alone until then. */
export const PENDING_TABS = ["context"] as const;
```

`tab === "team"` renders `<TeamTab key={props.project.id} onProject={props.onProject ?? (() => undefined)} agents={props.agents ?? []} agentModels={props.agentModels ?? {}} onOpenSettings={props.onOpenSettings ?? (() => undefined)} />`; `PendingTab` takes `typeof PENDING_TABS[number]`. `ProjectTabBodyProps` gains `onProject?: (project: ProjectRecord) => void;`, `agents?: readonly AgentAvailability[]`, `agentModels?: AgentModelMap`, `onOpenSettings?: (tab: string) => void` (defaults at the render site for all four: `onProject={props.onProject ?? (() => undefined)}`, `agents={props.agents ?? []}`, `agentModels={props.agentModels ?? {}}`, `onOpenSettings={props.onOpenSettings ?? (() => undefined)}`, so a shell that gives none compiles).

`ProjectView` and `SimpleProjects` pass them: `onProject` upserts the project in the list of `App` (a prop given by `App.tsx`, which already does `upsertById` on `project.updated`); `agents` and `agentModels` are the state `agents` and `settings.agentModels` of `App.tsx` (lines 166 and 164); `onOpenSettings` is built in `App.tsx`, where the two views are rendered: `onOpenSettings={(tab) => { setSettingsTab(tab as SettingsTab); showCentreView("settings"); }}` (`setSettingsTab` is declared near line 198 and `showCentreView` near line 589 of `App.tsx`).

- [ ] **Step 4: Run the tests**

Run: `bun test ./packages/ui/tests`
Expected: PASS.
Run: `bun run typecheck`
Expected: clean.

---

### Task 9: Everything green, bundle, deployment

**Files:** none created; the tree as the eight tasks left it.

- [ ] **Step 1: Everything green**

Run: `bun run typecheck`
Expected: clean.
Run: `bun run test`
Expected: all green (the slices of plan 1 if the single run dies at the swap limit).
Run: `bun test /Users/anthonybailly/Projects/ThinnyTT/tests/e2e-bundle.test.ts`
Expected: 8 green.

- [ ] **Step 2: Build, rehearse, deploy**

The Task 8 of plan 2 (its Steps 2 and 3), with `/tmp/thinny-steering-3`, `steering3-rehearsal`, the backup `ThinnyTT-before-steering-3-<date>`, and this proof in place of the grep:

```bash
/usr/bin/grep -a -c -F "skills/usage" /tmp/thinny-steering-3/thinny-daemon
```

The reader of a skill and the computation of the use read the base and the transcripts: on the rehearsal, `GET /api/projects/<id>/skills/content?name=tdd-workflow` answers the text of the skill.

- [ ] **Step 3: Verify what runs**

In the console: the tab Compétences et agents of ThinnyTT shows the skills its sessions were offered, the sources with their switches, a skill set aside and restored, a note written on a skill, a skill read in the console; the specialists of the project with their use, one changed by hand, one created; the settings tab Projets shows the same editor. Read `GET /api/projects/<id>/skills/usage` on the live daemon for the figures of his real base.

- [ ] **Step 4: Tell him**

What was built, the figures read on his real base (how many skills offered and opened on ThinnyTT), the decisions taken in his place for this part, and that nothing is committed.

### As scanned (2026-12-17)

A read-only scan compared this plan with the tree before its first task ran. The line numbers quoted here as "today's" had moved with the code, and the corrections above carry the new ones: each replacement in the plan is written against a name (a function, a key, a route), not against a line, so a further drift of the tree does not make the text wrong.

Eight defects that would have stopped a fresh implementer were corrected above:

1. In Task 2, the type `UsageMessage` declared `content: string` while its test passes messages that carry only `filePaths`: the field is optional now (`content?: string`), with a comment.
2. In Task 5, the component of the editor used `SEARCH_DEBOUNCE_MS` in its effect without declaring it: the constant is declared beside `SEARCH_RESULTS`.
3. In Task 5, the effect moved from `ProjectsPane.tsx` calls `setSkillMessage(...)`, which the editor does not have: the instructions say `setFailure(...)` now, and the line range of the effect is corrected.
4. In Task 5, the prop `skillSources` of `ProjectsPane` was typed narrower than the editor needs (`readonly { id, name, count }[]` against `readonly SkillSourceInfo[]`): the Files list says it is widened, and the mounting line of `<SkillScopeEditor ... />` is written in full.
5. In Task 5, the test `packages/ui/tests/settings-projects.test.tsx` asserts the markup that moves, and the plan neither listed the file nor said what to assert instead: it is listed now, with the facts to assert on the markup of the editor.
6. In Task 7, the plan said `SpecialistsGroup.tsx` has a `Modifier` button, and it has none today (an item holds a forget button and a wake button, and two `ConsoleSelect`): the task says to add the button now, and the tier and the model stay edited where they are.
7. Task 7 typed `onOpenSettings` as `() => void` and called it bare, while Task 8 types it as `(tab: string) => void`: Task 7 is typed `(tab: string) => void` everywhere and calls it with `"agents"`.
8. In Task 8, only the two data props had defaults while four props are optional at the mount: the four defaults are written at the render site and in the mounting line of `TeamTab`.

Two facts about the run. Execution stays strictly linear from Task 1 to Task 9: Tasks 5, 6 and 7 all append to the end of `i18n.ts` and of `console.css`, and Tasks 3 and 4 both write `server.ts`, so no two tasks may run in parallel. The run commands of the plan that list several test files are run by the controller one file per command.

One namesake to know. The new key `specialistSkills` of `i18n.ts` also exists in `packages/ui/src/settingsStrings.ts` with another meaning ("{count} competences"): the two dictionaries are different, and the form reads the one of `i18n.ts`.

### As written (2026-12-17)

The plan did not run strictly linear, as the section above said it would. It ran with one writer alone on each file and a review beside the next implementer: Task 2 started before the review of Task 1 returned, Task 3 before the reviews of Tasks 1 and 2, Task 5 (the files of the interface alone) beside Task 3, and Task 6 beside the fix loops of the daemon. What the reviews and their fix loops changed in the text above:

**Task 1.** The sentence under `skillInScope` that says the real path of an order is covered ("`skillsForOrder`, which asks `skillInScope`") is wrong: `skillInScope` is asked by two lists only (`inspectProject` and the report of architecture). As written, `skillsForOrder` filters its candidates by `heldOut` before the model chooser and before the cap, and `lexicalSkillsForOrder` filters before its own cap (its line `if (project && heldOut(selected, project)) continue;` is gone, redundant there): a skill set aside is as if absent for the words of an order, and the next candidate takes the slot. A skill named in full in an order still goes (the spec, "Set aside"). The test is in `packages/daemon/tests/project-orders.test.ts`, through `orderSkills` (the real path) and `matchSkills` (the preview). The two caps (twelve notes, forty names set aside) and the other half of `mergeProjectSkills` are pinned by tests, and the note is printed before the line of the tools not found. One finding of the re-review is carried by Task 4: the candidates given to the design of a specialist on an order (`specialistForOrder`) are filtered the same way.

**Task 2.** The reversed test `under(skill.path, file)` is removed: it credited a skill of the folder for any ancestor directory (`/proj`, `/proj/.claude`), paths that the tool calls of an agent carry. The method reads the tail of a long session through a second reader, `listLastMessages(sessionId, limit = 500)` in `db.ts` (the newest, answered in ascending order; `listMessages` is untouched, it serves the transcript). `listSkills` takes `home: string | null = homedir()` and the method passes `null` (the roots of the home are not read). The pure function takes `projectDir` and resolves a relative path of a tool call against it, wherever it lands. A name repeated in one note counts once. A system message without content is skipped (`message.content?.startsWith(...)`).

**Task 5.** The rule of the state shown in the draft (`sent.at === null ? sent.skills : scope`) was wrong: once the daemon answers, the editor showed the `scope` prop again, which in the settings pane may be older than the answer (the pane gives no `onSaved`), so a switch seemed to revert and a click in that gap erased the previous change. As written, the rule lives in a pure function exported by the editor, `scopeShown(sent, projectId, scopeUpdatedAt, scope)`: the scope sent stays shown while it belongs to the project and (`sent.at === null`, or `scopeUpdatedAt` is absent or null, or `sent.at > scopeUpdatedAt`); otherwise the prop. A new optional prop `scopeUpdatedAt` (the date of the record the `scope` prop comes from) is given by both callers. A counter in a `useRef` gives each save a number, and the answer of a save that is not the last one sent is ignored. Three props more than the draft: `scopeUpdatedAt`, `headingLevel?: 2 | 3` (the pane passes 3, its groups are `h3`), and the pane gives `onSearchSkills` only when the base is not empty and gives no `onSaved`. The ids come from `useId()`. What the former pane showed and the draft had dropped is back: the count of skills of each source, the source on a result of the search, the note "N more skills" of a long search. The cap of twelve notes is said in the console (`noteCapReached`, exported), with no field and no save button once it is reached. A refusal of the daemon on a note is shown in the words of the console naming the skill: `requestJson` attaches the HTTP status to the error it throws. Each action of a row carries an `aria-label` naming the skill. The counts use `journal-count`. After the final review, found in the rehearsal and missed by three reviews (each checked the editor against the wrong table of this plan): the plan offered "Écarter" to a skill out of scope alone, so a skill of a chosen source, or any skill when the scope is open, could not be set aside from the console, against the spec. As written, `SkillLine` takes a list of actions, and a result of the search shows two actions where both are right: "Épingler" then "Écarter" for a skill available (a chosen source, or an open scope) and for a skill out of scope; one action alone for a pinned skill and for a set-aside skill. The snippet of `SkillSearchList` above keeps the table as it was planned, with a note.

**Task 3.** The import of `./project-scope` in `server.ts` holds `mergeProjectSkills` in place of `normalizeProjectSkills` (the block that was replaced held its only use). After the review: the gate of the phone refuses every write under `/skills` (`startsWith`), not `/skills` alone, so a trailing slash no longer passes it; `skillContentOf` answers a third reason, "Unreadable skill", for a skill that is found but cannot be read (still a 404), ends a text cut at 262144 characters with a line that says so, and reads the skills of the folder with `listSkills(project.path, null)` (the home is not read, the filter on the origin stays in case a home is given again); a folder of skills of the project that is a link is read through its link (documented on the method, no check of containment: a root of skills placed elsewhere is a common setup, and planting a link takes a write access to the folder that the agents of the owner already have); the guard of the PATCH judges the notes the request carries, under the key as the daemon keeps it (`noteKey`, exported by `project-scope.ts`), and a note already stored is the owner's; when a body holds both `skills` and keys at the top level, `skills` wins.

**Task 6.** Two keys for the line of a stat: `skillsUsedTimes` for several sessions, `skillsUsedTimesOne` for one. The test of the reader is async and warms the lazy engine of the Markdown before asserting (a cold render shows the plain state only); the helper of the test decodes the apostrophe that React 19 escapes; the unused imports of the draft are dropped (`noUnusedLocals` is on). After the review: the part of the editor says `skillsUnavailable` under its heading when the base failed before its first answer; the editor receives `scopeUpdatedAt={project.updatedAt}`; `search` sits in a `useCallback` (the base is global); one sentence of emptiness when both lists are empty, and `reportNone` for a list alone when the other has lines; five ids from `useId()`; the counts on `journal-count`; the hints in `brs-hint`. The message of the daemon on a reading that fails is shown as it is, as the console does in 57 places. After the final review and the rehearsal: when the base answers empty, the tab mounts one heading and the sentence `skillBaseMissing` ("La base de compétences n'est pas installée.") instead of the editor, so no bare list appears; the reader does not show the front matter of a skill (`skillBody`, exported: a block that opens on a line `---` alone up to the next one is dropped before the Markdown is rendered; the 494 files of the base open with one); the count of a subhead stands one step of the scale from its title (`.journal-subhead .journal-count`), where it was glued to it.

**Task 7.** Six rulings changed the draft before the implementation: two keys for the sessions (`projectAgentsSessions`, `projectAgentsSessionsOne`, chosen by the count); the chips reuse `skill-chip`, `skill-chip-name` and `skill-chip-x` (no `kchip`, no `chip-x`), with `.chips` and `.chip-input` alone added to `console.css`; the inputs of the form use `brs-input`; the ids come from `useId()`; the count uses `journal-count`; a save that fails shows the message of the daemon as it is, as the console does in 57 places. After the review: the chips split on commas alone (`chipsOfLine`, local to the form), so a trigger of two words stays one chip, as the daemon matches phrases; the form says under the field of the line of work that an empty value takes the name of the agent; a state `saving` disables the submit while a save runs, in the tab and in the group of the settings; a failed save is drawn above the form in both; a failed read of the agents has its own sentence (`agentsUnavailable`); the test asserts the line of the model, the singular path and a tie of the sort. The two new buttons of the group speak the dictionary of the console while the rest of the group speaks `settingsStrings.ts`: the language is the same on the page, the two dictionaries differ by the files the task could touch. After the final review: a placeholder of its own for the line of the skills (`specialistSkillsPlaceholder`, "Un nom de la base, puis Entrée"), the triggers line keeping its sentence; `maxLength` 2000 on the mission and 8000 on the instructions, the limits the daemon cuts at. One finding of a re-review was rejected after a check on a daemon of test: the sentence under the field of the line of work ("Laisse vide : la ligne de travail reprend le nom de l'agent.") is true on an edit too, since the form always sends the key and the daemon gives the name to an empty value.

**Task 4.** The line numbers of the brief had moved (`updateSpecialist`, the block of the specialists): each block is found by its name. The scope of the session is read through the existing private `scopeOf(session)`. Three leftovers of the reviews of Tasks 1 and 2 were carried by this task: the candidates given to the design of a specialist on an order (`specialistForOrder`) are filtered by `heldOut`, proven by a spy on `specialists.resolve`; a comment of a test reworded; `listLastMessages` tested on an empty session and on a tie. After the review: only the collision of the slug is caught in the loop of the slug, and any other error of the database is thrown (the wrapper of the routes answers 500 with its message); one `slugOf`, the one of `specialist-design.ts` (cut at 48), imported, because two caps broke the dedupe between a specialist written by hand and one designed on an order; the PATCH answers 400 on a list of triggers that is empty once filtered, as the POST does; the count of use comes from one grouped query (`specialistUseOf` in `db.ts`) instead of the mapping of every session of the project; an empty line of work means the name of the specialist, on an edit as on a creation; no doubles in the triggers and the skills written by hand.

**Task 8.** The default of `agentModels` at the mount of the tab is a map of four empty strings, not `{}` (`AgentModelMap` has four required keys). The two callbacks of `App.tsx` are named handlers, given to the two views. One assertion more than the brief: the body with the tab `team` renders the heading of the tools of the Mac and no longer the placeholder. After the review: the snippet of the plan opened the settings through the view of the centre alone, which left the button "Changer dans les réglages" dead in the console Simple (its shell is driven by another state): `openSettingsOn` branches on the mode as the handler of Cmd+, does; and the chain is typed with `SettingsTab` instead of a plain `string` and a cast. No test renders `App.tsx`: the button is clicked in both modes in a driven browser before the deployment.
