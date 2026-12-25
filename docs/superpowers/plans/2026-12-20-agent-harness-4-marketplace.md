# The marketplace. Implementation plan 4

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A page Marketplace of the settings finds a skill on skills.sh, adds a marketplace of plugins, reads and scans what it would install before anything is copied, installs a skill into the store of ThinnyTT and links it into the tools the owner names, installs a plugin into the store of plugins with its skills as a source of the base and its hooks and MCP servers shown and never loaded, updates and removes what it wrote, gives a plugin to the sessions Claude Code that ThinnyTT launches on one switch, and lets the assistant search, read and propose an install by voice.

**Architecture:** One file `marketplace.ts` holds the network with its guards (fixed hosts, https alone, at most two redirects inside the same host, 15 seconds, caps of size, a download at a commit through the tree of GitHub and raw.githubusercontent.com) and the writes of the store (a folder written whole or not at all, a link written once and never replacing a name of another hand). One file `marketplace-scan.ts` reads the downloaded files and states facts, no verdict. Two tables (`marketplaces`, `installed_extensions`) keep what was added and what was installed; the base of skills gains the sources `user` and `plugin:<marketplace>/<name>` at load, so an installed skill is briefed like any other. The orchestrator holds the methods, the server the routes, the phone reads and changes none. The console gains a seventeenth page of the settings (group Agents, after Inventaire).

**Tech Stack:** Bun 1.3, TypeScript, `node:fs` (writes limited to `~/.thinnytt/` and three links), `Bun.spawn` in one small file alone (the native command of Claude Code), React 19 rendered on the server in the tests, Bun test.

**Spec:** `docs/superpowers/specs/2026-12-20-agent-harness-design.md`, section "4. The marketplace (plan 4)" (lines 231 to 257), "Approaches considered / Installing" (lines 101 to 105), the tables `marketplaces` and `installed_extensions` under "Data" (lines 312 to 330), the routes `/api/marketplace` under "Routes" (lines 331 to 359), the folders under `~/.thinnytt/` (line 329), decisions 13, 14, 15, 16, 17, 22 and 23 (lines 371 to 397), "What stays out, and leads" (lines 399 to 406).

## Global Constraints

- Packages: `packages/shared` (types), `packages/daemon`, `packages/ui`. No new dependency: no YAML library, no GitHub client, no archive tool (the download walks the tree and copies files, `tar` never runs).
- Hosts and only these: `skills.sh`, `api.github.com`, `raw.githubusercontent.com`, and the host of a manifest address the owner gave (that host joins the allowed set of that marketplace alone). `https` only, no identifier in an address, no port but 443, no `..` in a path, at most two redirects, a redirect that leaves the host is refused, 15 seconds a call, 2 MB for a JSON, 2 MB for a file, 10 MB for a skill or a plugin, text files only for the scripts (a script whose bytes hold a NUL is refused).
- Nothing third-party runs to install (decision 14): a download at a commit, the files copied, no script executed, no `npx`, no postinstall. The two calls to the native command of Claude Code (decision 17) are the only processes this plan starts, on a click of its own, with fixed argument arrays.
- The writes on the disk of the owner are limited to `<home>/.thinnytt/skills/`, `<home>/.thinnytt/plugins/`, `<home>/.thinnytt/tmp/marketplace/` (emptied at start), and the three folders of links `<home>/.claude/skills/`, `<home>/.zcode/skills/`, `<home>/.hermes/skills/` where ThinnyTT writes a symlink alone. A path that exists and was not written by ThinnyTT is never replaced: the answer says « déjà présent » or « tenu ». Every path built from a name read on the disk or in a network answer is checked (no `..`, no separator, no empty segment) before the first byte is written.
- The stores of the agents stay opened read-only: this plan writes the links of its own skills alone, and checks each before it writes it.
- The hooks and the MCP servers of a plugin are shown by the scan and never loaded (decision 16): nothing of a plugin is executed; the switch « Charger dans les sessions Claude Code » has one effect alone, `--plugin-dir` on the sessions Claude Code that ThinnyTT launches.
- Never print nor log a secret: the answers and the scan carry no body of a file of credentials (a skill of the marketplace holds none by construction; a file whose name says a credential is refused at the download as `harness-inventory.ts` refuses it at the reading). Every SQL value is bound (`?`).
- No network in a test: the fetch of the marketplace is a function injected (an option `fetchImpl` of the orchestrator, carried by the support), never a replacement of `globalThis.fetch` around a local daemon (it swallows the calls of the test itself).
- `Bun.spawn` of a command held in a variable and a fetch whose URL is built from an argument or an environment variable are refused by a security hook on this machine: every URL is built from fixed hosts and pieces validated by the function of Task 1 before it is asked, and the spawn of Task 5 lives in one small file of its own whose hunk holds the spawn alone (the arguments are fixed arrays; read how `adapters/claude.ts` builds its own line before writing it).
- No em dash (U+2014) in any source, test or text of this plan. The French of the interface says "tu", with the straight apostrophe (U+2019 is refused). No emoji in a heading, a label, a badge nor a button; no Lucide (icons of `Icons.tsx` and `NodIcons.tsx` alone); neutral borders; no glass; no badge nor pill above or beside a title; a transition of 200 ms at most; the tokens of spacing (4, 8, 16, 24, 32, 48, 64) and the tokens of `mac.css`; a button stays visible and readable at rest; on the hover a colour or an opacity alone; what is typed or copied in monospace (`code.is-code`); the rules of the page go in `packages/ui/src/console.css` as plain class selectors beside those of `skill-sources` (near :5257).
- The Expert console is closed by a flag: the Simple workspace is the interface to serve.
- Tests run by path with `./`: `bun test --timeout 20000 ./packages/daemon/tests/<file>.test.ts`; in the interface `bun test --cwd packages/ui --timeout 20000 ./tests/<file>`. A test builds a temporary home with synthetic files and gives it through `process.env.HOME` before the server starts, restored in a hook that always runs (the road of `harness-routes.test.ts`): never a test on the real home, never a date that leaves a window of hours (build it from the clock).
- An Edit keeps its hunks away from the model requests of `assistant.ts` and away from any `Bun.spawn` line (the hunk of the small file of Task 5 is the one exception, held alone).

## File structure

| File | Responsibility |
|---|---|
| `packages/shared/src/index.ts` | `MarketplaceSkillResult`, `MarketplacePluginSource`, `MarketplacePlugin`, `MarketplaceRecord`, `InstalledExtension`, `MarketplaceScanResult`, `MarketplaceReadItem`. |
| `packages/daemon/src/marketplace.ts` | The guards of the network, the fetch with its caps and redirects, the commit and the tree, the download, the writes of the store and the links. |
| `packages/daemon/src/marketplace-scan.ts` | The scan, pure: facts and the three words. |
| `packages/daemon/src/claude-plugins.ts` | The two calls to the native command of Claude Code, fixed argument arrays, the spawn held alone in this file. |
| `packages/daemon/src/skill-base.ts` | `loadSkillBase` gains the extra sources; `SkillBase` gains `extraSources`; `loadSourceSkills` exported. |
| `packages/daemon/src/db.ts` | The tables `marketplaces` and `installed_extensions`, their readers and writers. |
| `packages/daemon/src/harness-inventory.ts` | `thinnyHarnessItems` gains the installed skills. |
| `packages/daemon/src/orchestrator.ts` | The methods of the marketplace, the extra sources of the base, the emptying of the tmp, the `fetchImpl`, the `pluginDirs` of a turn. |
| `packages/daemon/src/adapters/types.ts`, `adapters/claude.ts` | `StartTurnOptions.pluginDirs`, `--plugin-dir` on the line of a turn. |
| `packages/daemon/src/server.ts` | The routes of the marketplace. |
| `packages/daemon/src/remote-access.ts` | A phone reads the marketplace and changes none. |
| `packages/daemon/src/assistant.ts` | The tools `search_skills`, `read_skill`, `install_skill` (a proposal). |
| `packages/daemon/tests/support/quietServer.ts` | An option `fetchImpl`; `QuietAdapter` records the `pluginDirs` of a turn. |
| `packages/ui/src/api.ts` | The methods of the marketplace. |
| `packages/ui/src/marketplace.ts` | Pure helpers: the words of the rank, the shapes of the install input. |
| `packages/ui/src/components/settings/MarketplacePane.tsx` | The page Marketplace: the pane keeps the calls, a view below is fed with props. |
| `packages/ui/src/components/settings/settingsNav.ts`, `SettingsPanel.tsx`, `settingsStrings.ts`, `i18n.ts`, `console.css` | The page in the column, its words, its rules. |
| `README.md` | The paragraph "Marketplace." (in English, like the README). |

**Form of the steps.** Each task gives its contracts whole (the types, the signatures, the statements, the routes) and its tests by name with what each arranges and what it asserts; the code of the delicate parts is written out (the validation of a URL and of a path built from a network answer, the download at a commit, the writing of a skill or of a plugin with its mark, the scan, the finding of the SKILL.md); the rest is described, and the implementer writes it after reading the file it changes. Plans 2 and 3 run before this plan and land first: the inventory of plan 2 (`harness-inventory.ts`, the methods `harnessInventory`, `refreshHarnessInventory`, `readHarnessFile`, the routes `/api/harness`, the page Inventaire, the function `harnessHome` of `orchestrator.ts` :197) and the definitions of plan 3 (the table `subagents`, the exports, `StartTurnOptions.subagents`, the tool `delegate`) are facts this plan builds on, and its way of reading the home is the one this plan reuses: `harnessHome()`, read at each call, a temporary home given in the tests by `process.env.HOME` before the server starts. No option `home` is added anywhere. Line numbers are those of the tree of 2026-12-21 (head `7d6ff80`, plan 2 landed, plan 3 settled): read them again before editing.

---

### Task 1: The guards of the network and the writes of the store

**Files:**
- Modify: `packages/shared/src/index.ts` (after `HarnessItem`, near :1004)
- Create: `packages/daemon/src/marketplace.ts`
- Test: `packages/daemon/tests/marketplace-net.test.ts` (new), `packages/shared/tests/protocol.test.ts`

**Interfaces (shared):**
```ts
/** A skill skills.sh answered for a search. */
export interface MarketplaceSkillResult {
  /** The id skills.sh holds for its own list. */
  id: string;
  /** The repository that carries the skill: owner/repo. */
  source: string;
  skillId: string;
  name: string;
  installs: number;
}
/** How the manifest of a marketplace says a plugin is fetched. Any other form is listed as not supported. */
export type MarketplacePluginSource =
  | { kind: "path"; path: string }
  | { kind: "github"; repo: string }
  | { kind: "git-subdir"; repo: string; directory: string }
  | { kind: "url"; url: string };
/** A plugin listed by the manifest of a marketplace. */
export interface MarketplacePlugin {
  name: string;
  description: string;
  category: string;
  /** Null with `unsupported` true when the form of the source is not one of the four read. */
  source: MarketplacePluginSource | null;
  unsupported: boolean;
  homepage: string;
}
/** A marketplace of plugins the owner added, with its manifest read at a commit. */
export interface MarketplaceRecord {
  id: string;
  name: string;
  /** "owner/repo" or the https address the owner gave. */
  source: string;
  description: string;
  owner: string;
  commit: string;
  pluginCount: number;
  addedAt: string;
  updatedAt: string;
}
/** Something the marketplace installed: a skill or a plugin, with what ThinnyTT wrote. */
export interface InstalledExtension {
  id: string;
  kind: "skill" | "plugin";
  name: string;
  /** For a plugin: the marketplace it came from. Empty for a skill. */
  marketplace: string;
  /** owner/repo of a skill, the name of the marketplace of a plugin. */
  source: string;
  /** The folder of the repository the files came from, "" for a root. */
  pathInRepo: string;
  commit: string;
  /** The folder ThinnyTT wrote on the disk. */
  installedPath: string;
  /** For a skill: the agent tools asked at install. For a plugin: "claude" when « Charger dans les sessions Claude Code » is on. */
  targets: string[];
  /** The files written, relative to `installedPath`. */
  files: string[];
  installedAt: string;
  updatedAt: string;
  removedAt: string | null;
}
/** What the scan states. Facts alone: no verdict but the three words of `rank`. */
export interface MarketplaceScanResult {
  commands: string[];
  hosts: string[];
  outsideWrites: string[];
  secretReads: string[];
  allowedTools: string | null;
  hooks: Array<{ events: string[]; command: string }>;
  servers: Array<{ name: string; command: string }>;
  scripts: string[];
  files: number;
  bytes: number;
  rank: "clear" | "read" | "verify";
}
```

**Interfaces (daemon, `marketplace.ts`):**
```ts
export const MARKETPLACE_HOSTS: ReadonlySet<string>;
export const MARKETPLACE_TIMEOUT_MS = 15_000;
export const MARKETPLACE_REDIRECTS_MAX = 2;
export const MARKETPLACE_JSON_MAX = 2 * 1024 * 1024;
export const MARKETPLACE_FILE_MAX = 2 * 1024 * 1024;
export const MARKETPLACE_TOTAL_MAX = 10 * 1024 * 1024;
export const MARKETPLACE_RESULTS_MAX = 20;
export type FetchImpl = (input: string, init?: RequestInit) => Promise<Response>;
export function validateMarketplaceUrl(rawUrl: string, allowed?: ReadonlySet<string>): URL;
export function ownerRepoOf(source: string): { owner: string; repo: string } | null;
export function fetchMarketplaceJson(rawUrl: string, fetchImpl: FetchImpl, allowed?: ReadonlySet<string>): Promise<unknown>;
export function headCommitOf(source: string, fetchImpl: FetchImpl): Promise<string>;
export function treeOf(source: string, commit: string, fetchImpl: FetchImpl): Promise<Array<{ path: string; size: number }>>;
export interface MarketplaceDownload {
  source: string;
  commit: string;
  /** The folder of the repository the files came from, without the slashes of the ends. */
  root: string;
  files: Array<{ path: string; bytes: Uint8Array }>;
}
export function downloadUnder(source: string, commit: string, rootInRepo: string, fetchImpl: FetchImpl): Promise<MarketplaceDownload>;
export function skillsShSearch(query: string, fetchImpl: FetchImpl): Promise<MarketplaceSkillResult[]>;
export function storePathUnder(root: string, relative: string): string | null;
export function writeStoreFolder(target: string, files: ReadonlyArray<{ path: string; bytes: Uint8Array }>): string[] | null;
export const SKILL_LINK_TOOLS = ["claude", "zcode", "hermes"] as const;
export type SkillLinkTool = (typeof SKILL_LINK_TOOLS)[number];
export function isSkillLinkTool(value: string): value is SkillLinkTool;
export function skillsFolderOf(tool: SkillLinkTool, home: string): string;
export function linkSkillTo(linkPath: string, storePath: string): "linked" | "held" | "already";
export function unlinkSkillFrom(linkPath: string, storePath: string): "removed" | "kept" | "absent";
export function skillsStoreDir(home: string): string;      // <home>/.thinnytt/skills
export function pluginsStoreDir(home: string): string;     // <home>/.thinnytt/plugins
export function marketplaceTmpDir(home: string): string;   // <home>/.thinnytt/tmp/marketplace
export function ensureStoreMarker(storeDir: string): void; // writes SOURCE.json (id "user") when missing
export function storeSkillName(name: string): string | null;
```

**The code of the delicate parts:**
```ts
export const MARKETPLACE_HOSTS: ReadonlySet<string> = new Set([
  "skills.sh",
  "api.github.com",
  "raw.githubusercontent.com",
]);

/** True for a host that is an address literal or a name of the machine: never a marketplace host. */
function isLocalHost(host: string): boolean {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return true;
  if (/^[0-9a-f:]+:[0-9a-f:]*$/i.test(host) && host.includes(":")) return true;
  return host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local");
}

/** A URL asked by the marketplace: https, a host of the list, no identifier, no port, no `..`. */
export function validateMarketplaceUrl(rawUrl: string, allowed: ReadonlySet<string> = MARKETPLACE_HOSTS): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Invalid marketplace address");
  }
  if (parsed.protocol !== "https:") throw new Error("Only https is allowed on the marketplace");
  if (parsed.username || parsed.password) throw new Error("A marketplace address holds no identifier");
  const host = parsed.hostname.toLowerCase();
  if (!allowed.has(host) || isLocalHost(host)) throw new Error(`The host "${host}" is not allowed on the marketplace`);
  if (parsed.port && parsed.port !== "443") throw new Error("Only the port 443 is allowed on the marketplace");
  if (parsed.pathname.includes("..")) throw new Error("Invalid marketplace path");
  return parsed;
}

/** The bytes of one call: the redirects followed inside the host alone, at most two. */
async function fetchMarketplaceBytes(
  rawUrl: string,
  fetchImpl: FetchImpl,
  allowed: ReadonlySet<string>,
  maxBytes: number,
): Promise<Uint8Array> {
  let url = validateMarketplaceUrl(rawUrl, allowed).toString();
  for (let hops = 0; ; hops++) {
    if (hops > MARKETPLACE_REDIRECTS_MAX) throw new Error("Too many redirects on the marketplace");
    const answer = await fetchImpl(url, { redirect: "manual", signal: AbortSignal.timeout(MARKETPLACE_TIMEOUT_MS) });
    if (answer.status >= 300 && answer.status < 400) {
      const location = answer.headers.get("location");
      if (!location) throw new Error("A redirect of the marketplace names no place");
      const resolved = new URL(location, url);
      if (resolved.origin !== new URL(url).origin) throw new Error("A redirect left the host of the marketplace");
      url = validateMarketplaceUrl(resolved.toString(), allowed).toString();
      continue;
    }
    if (!answer.ok) throw new Error(`The marketplace answered ${answer.status}`);
    const declared = Number(answer.headers.get("content-length") ?? "0");
    if (Number.isFinite(declared) && declared > maxBytes) throw new Error("The answer is beyond the size allowed");
    const bytes = new Uint8Array(await answer.arrayBuffer());
    if (bytes.length > maxBytes) throw new Error("The answer is beyond the size allowed");
    return bytes;
  }
}
```
```ts
const REPO_SHAPE = /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function ownerRepoOf(source: string): { owner: string; repo: string } | null {
  if (!REPO_SHAPE.test(source)) return null;
  const [owner, repo] = source.split("/");
  return { owner: owner!, repo: repo!.replace(/\.git$/, "") };
}

/** A name of skill that can name a folder and a link: not empty, no separator, not a dot of path. */
export function storeSkillName(name: string): string | null {
  const held = name.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(held)) return null;
  return held;
}

/** The path of a file of the store, from a relative path read on the network: null when it leaves the folder. */
export function storePathUnder(root: string, relative: string): string | null {
  const clean = relative.replaceAll("\\", "/");
  if (clean === "" || clean.startsWith("/") || clean.includes("\0")) return null;
  const parts = clean.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) return null;
  return join(root, ...parts);
}

/** Writes the files of a download into a folder of a store that does not exist yet; null when the
 * folder is held already (déjà présent) or one name cannot name a file. Every name is checked
 * before the first byte is written, so a refusal leaves no half folder behind. */
export function writeStoreFolder(
  target: string,
  files: ReadonlyArray<{ path: string; bytes: Uint8Array }>,
): string[] | null {
  if (existsSync(target)) return null;
  const plan: Array<[string, Uint8Array]> = [];
  for (const file of files) {
    const destination = storePathUnder(target, file.path);
    if (!destination) return null;
    plan.push([destination, file.bytes]);
  }
  mkdirSync(target, { recursive: true });
  const written: string[] = [];
  for (const [destination, bytes] of plan) {
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, bytes);
    written.push(relative(target, destination));
  }
  return written.sort();
}

/** The link of a skill of the store in the folder skills of a tool; a name held that does not
 * point at the store is never replaced. */
export function linkSkillTo(linkPath: string, storePath: string): "linked" | "held" | "already" {
  let held = false;
  try {
    lstatSync(linkPath);
    held = true;
  } catch {
    held = false;
  }
  if (held) {
    let points = "";
    try {
      points = realpathSync(linkPath);
    } catch {
      return "held"; // a broken link or a link of another hand
    }
    return points === realpathSync(storePath) ? "already" : "held";
  }
  mkdirSync(dirname(linkPath), { recursive: true });
  symlinkSync(storePath, linkPath);
  return "linked";
}

/** Takes the link of ThinnyTT alone: one that resolves to the store goes, another stays. */
export function unlinkSkillFrom(linkPath: string, storePath: string): "removed" | "kept" | "absent" {
  let held = false;
  try {
    lstatSync(linkPath);
    held = true;
  } catch {
    return "absent";
  }
  if (!held) return "absent";
  try {
    if (realpathSync(linkPath) !== realpathSync(storePath)) return "kept";
  } catch {
    return "kept";
  }
  rmSync(linkPath, { force: true });
  return "removed";
}
```

**Rules:**
- `fetchMarketplaceJson` wraps `fetchMarketplaceBytes` with `MARKETPLACE_JSON_MAX` and `JSON.parse`; a body that does not parse throws the error in words.
- `headCommitOf`: one call `https://api.github.com/repos/<owner>/<repo>` gives `default_branch` (else `main`), one call `/commits/<branch>` (the branch encoded) gives `sha`; empty `sha` is an error. The URL is built from the pieces of `ownerRepoOf` and validated by `validateMarketplaceUrl` inside the fetch: the host is a fixed name.
- `treeOf`: `/git/trees/<commit>?recursive=1`; a commit is `/^[0-9a-f]{6,40}$/` or refused; `truncated: true` is an error (« the tree is too large »); the blobs kept with their size, the trees dropped.
- `downloadUnder`: the entries kept are those under `rootInRepo` (`root` trimmed of its slashes; empty root keeps every entry); the total checked against `MARKETPLACE_TOTAL_MAX` before each file; each file fetched from `https://raw.githubusercontent.com/<owner>/<repo>/<commit>/<path>`; a file whose name says a credential (`isCredentialName` of `harness-inventory.ts`, exported for this use or copied) is skipped and counted in a field the orchestrator warns about; a script (suffix in `MARKETPLACE_SCRIPT_SUFFIXES` of Task 2) whose bytes hold NUL is refused; an empty set of entries is an error.
- `skillsShSearch`: `https://skills.sh/api/search?q=<query encoded>&limit=20`, the answer read as `{ skills: [...] }`, each result mapped with its `installs` as a number (`Number(...)`, NaN becomes 0), clipped to `MARKETPLACE_RESULTS_MAX`.
- `ensureStoreMarker` writes `SOURCE.json` with `{ id: "user", name: "Installées", repository: "https://skills.sh", license: "unknown" }` when missing: it is what makes the folder a source of the base (`loadSkillBase`, Task 3).

Ruling of the controller, to confirm at the reading of this plan: the install downloads again at the same commit instead of serving the files the read left in the temporary folder; the daemon keeps no state of « the scan was shown », the button of the console is the gate; the cost if wrong: a second download of at most 10 MB per install, and a manifest that changed between the two calls is caught by the commit given again.

**Tests (`tests/marketplace-net.test.ts`, a fake `fetchImpl` built by the test, never the network):**
1. "a URL outside the guards is refused": `http://`, a host outside the list, an identifier in the address, `127.0.0.1`, `localhost`, a port 8080, a `..` in the path: each throws; `https://skills.sh/api/search?q=x` answers a URL of host `skills.sh`.
2. "a redirect is followed inside the host and refused outside": a fake fetch answering 302 to the same host then 200 gives the bytes; a 302 to another host throws; three hops throw.
3. "a body beyond the cap is refused": a `content-length` of 3 MB refused without a read; a body of 3 MB without the header refused after the read.
4. "the head commit is read by two calls": the fake fetch records its URLs; `default_branch: "main"` then `sha`; both URLs on `api.github.com`, the branch encoded, `ownerRepoOf` refuses `owner`, `a/..`, `a/b/c` and accepts `anthropics/claude-plugins-official`.
5. "the tree refuses a truncated answer and keeps the blobs alone": `truncated: true` throws; a mixed tree answers the blobs with their sizes.
6. "a download keeps the folder and refuses a script that is not text": a tree of `skills/foo/SKILL.md` and `skills/foo/ref.md` gives two files whose paths start with `skills/foo/`; a `.sh` holding a NUL byte throws; a total beyond 10 MB throws; an empty folder throws.
7. "a path read on the network cannot leave the store": `storePathUnder("/s", "../x")`, `("/s", "a/../../b")`, `("/s", "")`, `("/s", "a//b")`, `("/s", "/x")` answer null; `("a/b.md")` answers under `/s`.
8. "a folder of the store is written whole or not at all": on an existing target null; a file named `../x` among the files gives null and no folder created (asserted); a valid set writes every file and answers the relative names sorted.
9. "a link is written once and never replaces": on an empty folder `linkSkillTo` answers `linked` and the link resolves to the store; a real folder of another hand at the name answers `held` and stays; a link already pointing at the store answers `already`; `unlinkSkillFrom` removes its own link, keeps a foreign one, answers `absent` without one.
10. "the search of skills.sh answers its results": a fixture `{ skills: [{ id, source, skillId, name, installs: "12" }] }` gives one result with `installs` 12; 25 results are clipped to 20; the URL carried `limit=20` and the query encoded.
11. In `packages/shared/tests/protocol.test.ts`: "the types of the marketplace are types of the protocol": literals of `MarketplaceSkillResult`, `MarketplacePluginSource` (the four kinds), `MarketplaceRecord`, `InstalledExtension` and `MarketplaceScanResult` typecheck.

**Steps:**
- [ ] Write the types in `shared` and the pin of `protocol.test.ts`; the tests of the guards and the store; run RED: `bun test --timeout 20000 ./packages/daemon/tests/marketplace-net.test.ts`
- [ ] Write `marketplace.ts`; run GREEN; `bun run typecheck`
- [ ] Commit: `feat: les gardes du réseau et le store du marketplace` (explicit paths, never pushed)

### Task 2: The scan of what would be installed

**Files:**
- Create: `packages/daemon/src/marketplace-scan.ts`
- Modify: `packages/daemon/src/marketplace.ts` (the constant `MARKETPLACE_SCRIPT_SUFFIXES` moves here if Task 1 placed it there: the scan owns it)
- Test: `packages/daemon/tests/marketplace-scan.test.ts` (new)

**Interfaces:**
```ts
export const MARKETPLACE_SCRIPT_SUFFIXES: readonly string[] = [
  ".sh", ".bash", ".zsh", ".command", ".py", ".rb", ".pl", ".js", ".mjs", ".cjs", ".ts",
];
export const SCAN_TEXT_BYTES = 65_536;
/** The facts of the files of a download: what they tell the agent to run, to call, to write, to read. */
export function scanMarketplaceFiles(files: ReadonlyArray<{ path: string; bytes: Uint8Array }>): MarketplaceScanResult;
```

**Rules:**
- Each file is decoded utf8 (replacement, never a throw) and only its first `SCAN_TEXT_BYTES` characters are walked for the regular expressions; the sizes are those of the bytes.
- The commands: the lines holding `npx ` followed by a word, `pip install` or `pip3 install`, `npm install`, `brew install`, a `curl` piped into `sh` or `bash`, or `chmod` with `+x`. Each match keeps its whole line, trimmed, at most 200 characters, at most 40 matches over all the files.
- The hosts: every `https://` and `http://` host named in the texts, folded, each once, sorted.
- The writes outside the folder: the absolute or home paths (`/...`, `~/...`) that a write gesture carries (`tee`, `cp`, `mv`, `mkdir`, `touch`, `rm`, a `>` or `>>` redirection, `writeFile`); each once, sorted.
- The reads of secrets: the lines holding `.env` as a word, `api_key` or `apikey` or `api-key`, `secret`, `credential`, or a `token` followed by a value of 8 characters or more; each line once, at most 40.
- The `allowed-tools`: the field of the front matter of a `SKILL.md` (`readFrontMatter` of `harness-inventory.ts`), folded to one line, or null.
- The hooks declared: a file named `hooks.json` (any depth) parsed as JSON, its events as the keys, each entry walked like the `hooks` of a settings file (`matcher` optional, `hooks` a list of `{ type, command }`, the commands of type `command` kept with their events). A file that does not parse is left out silently.
- The servers of MCP declared: a file named `.mcp.json` or `mcp.json` parsed as JSON, the entries of `mcpServers` named with their `command` (a string command, or the first word of an `args`-less entry); a list of servers is read the same way (`name`, `command`).
- The scripts carried: the files whose name ends with one of the suffixes, each once, sorted.
- The rank, in the words of the spec: `verify` (« à vérifier avant d'installer ») when a command installs software (`npx`, `pip`, `npm`, `brew`, a piped `curl`), or a hook was declared, or a secret read was stated; else `read` (« à lire ») when hosts, outside writes, scripts or an `allowed-tools` were found; else `clear` (« rien à signaler »).

**The code of the delicate parts:**
```ts
const COMMAND_LINE =
  /(?:^|\s)(npx\s+\S+[^\n`]*|pip3?\s+install\s+[^\n`]+|npm\s+install\s+[^\n`]+|brew\s+install\s+[^\n`]+|curl[^|\n]*\|\s*(?:ba)?sh\b|chmod\s+(?:-\w+\s+)?\+x[^\n`]*)/g;
const INSTALLS_SOFTWARE = /\b(?:npx\s|pip3?\s+install|npm\s+install|brew\s+install|curl[^|\n]*\|\s*(?:ba)?sh\b)/;
const URL_HOST = /https?:\/\/([A-Za-z0-9][A-Za-z0-9.-]*)/g;
const WRITE_GESTURE =
  /(?:^|[\s;(])(?:sudo\s+)?(?:tee|cp|mv|mkdir|touch|rm)\s+(?:-[a-zA-Z]+\s+)*((?:~\/|\/)[A-Za-z0-9._~/-]+)/g;
const REDIRECT_WRITE = /(?:^|[\s;])>{1,2}\s*((?:~\/|\/)[A-Za-z0-9._~/-]+)/g;
const SECRET_LINE =
  /(?:\.env\b|api[_-]?key|secret|credential|token["'\s:=]+[A-Za-z0-9._-]{8,})/gi;

const INSTALL_HOOKS = ["npx", "pip", "npm", "brew", "curl"] as const;

export function scanMarketplaceFiles(files: ReadonlyArray<{ path: string; bytes: Uint8Array }>): MarketplaceScanResult {
  const decoder = new TextDecoder("utf8", { fatal: false });
  const commands = new Set<string>();
  const hosts = new Set<string>();
  const outside = new Set<string>();
  const secrets = new Set<string>();
  const hooks: MarketplaceScanResult["hooks"] = [];
  const servers: MarketplaceScanResult["servers"] = [];
  const scripts = new Set<string>();
  let allowedTools: string | null = null;
  let total = 0;
  for (const file of files) {
    total += file.bytes.length;
    const lower = file.path.toLowerCase();
    if (MARKETPLACE_SCRIPT_SUFFIXES.some((suffix) => lower.endsWith(suffix))) scripts.add(file.path);
    const text = decoder.decode(file.bytes).slice(0, SCAN_TEXT_BYTES);
    for (const match of text.matchAll(COMMAND_LINE)) if (commands.size < 40) commands.add(match[1]!.trim().slice(0, 200));
    for (const match of text.matchAll(URL_HOST)) hosts.add(match[1]!.toLowerCase());
    for (const match of text.matchAll(WRITE_GESTURE)) outside.add(match[1]!);
    for (const match of text.matchAll(REDIRECT_WRITE)) outside.add(match[1]!);
    for (const line of text.split(/\r?\n/)) {
      if (SECRET_LINE.test(line) && secrets.size < 40) secrets.add(line.trim().slice(0, 200));
    }
    if (basename(file.path) === "SKILL.md") {
      const { fields } = readFrontMatter(text);
      const held = fields["allowed-tools"];
      if (typeof held === "string" && held.trim() !== "") allowedTools = held.replace(/\s+/g, " ").trim();
    }
    if (basename(file.path) === "hooks.json") hooks.push(...hooksDeclared(text));
    if (lower.endsWith(".mcp.json") || lower.endsWith("/mcp.json") || lower === "mcp.json") servers.push(...serversDeclared(text));
  }
  const held = {
    commands: [...commands].sort(),
    hosts: [...hosts].sort(),
    outsideWrites: [...outside].sort(),
    secretReads: [...secrets].sort(),
    allowedTools,
    hooks,
    servers,
    scripts: [...scripts].sort(),
    files: files.length,
    bytes: total,
  };
  const verify =
    held.commands.some((line) => INSTALLS_SOFTWARE.test(line)) || hooks.length > 0 || held.secretReads.length > 0;
  const read =
    held.hosts.length > 0 || held.outsideWrites.length > 0 || held.scripts.length > 0 || held.allowedTools != null;
  return { ...held, rank: verify ? "verify" : read ? "read" : "clear" };
}
```
- `hooksDeclared(text)` and `serversDeclared(text)` are two small local readers: `JSON.parse` in a try, the events of the object walked, the entries of `hooks` of type `command` kept (`events` = the keys, `command` the string), and for the servers the entries of `mcpServers` (`name`, `command` when a string; an array entry read by its `name` and `command`). Both answer empty on anything unexpected.

Ruling of the controller, to confirm at the reading of this plan: the scan gives no verdict but the three words, and `verify` is reached by an install command, a declared hook or a stated read of secrets alone (the words of the spec); a server of MCP declared ranks `read`, not `verify`, since decision 16 keeps it unloaded; the cost if wrong: a plugin that only declares a server shows « à lire » where the owner may have hoped for « à vérifier ».

**Tests (`tests/marketplace-scan.test.ts`, files built by the test as bytes):**
1. "the commands the texts tell to run are stated": a SKILL.md telling `npx -y thing`, `pip install x`, `curl https://a.example | sh`, `chmod +x run.sh`: each line in `commands`, `rank` `verify`.
2. "the hosts of the calls are named": two URLs in the texts give both hosts sorted; `rank` at least `read`.
3. "the reads of secrets are stated": a line `read .env and the API_KEY of the project`: `secretReads` holds it, `rank` `verify`.
4. "the hooks declared are read with their events": a `hooks/hooks.json` with `PreToolUse` and `Stop`, one hook of type command and one of type prompt: the command kept with both events, the prompt left out; `rank` `verify`.
5. "the servers of MCP are named with their command": a `mcp.json` with two servers: names and commands; `rank` `read` (nothing else found).
6. "the scripts carried are named": `run.sh`, `lib.py`, `logo.png`: `scripts` holds the two first, not the png; a `.ts` counts.
7. "an allowed-tools header is stated": the front matter field reaches `allowedTools`; a file without front matter leaves null.
8. "a clean skill ranks rien à signaler": a SKILL.md of prose only: `rank` `clear`, every list empty, `files` and `bytes` stated.
9. "the writes outside the folder are stated": a line `cp config ~/.zshrc` and a `> /etc/hosts` in the texts: both paths in `outsideWrites`.
10. "a file beyond the walked size is scanned on its head alone": a file of 200 KB whose only command sits in the first KB is found (and `bytes` counts the whole file).

**Steps:**
- [ ] Tests RED: `bun test --timeout 20000 ./packages/daemon/tests/marketplace-scan.test.ts`
- [ ] Write `marketplace-scan.ts`; run GREEN; `bun run typecheck`
- [ ] Commit: `feat: le scan d'un article du marketplace` (explicit paths, never pushed)

### Task 3: The store of ThinnyTT: read, install, update, remove

**Files:**
- Modify: `packages/daemon/src/db.ts` (the two tables in `initSchema` beside `specialists` :1302-1325; the functions beside those of the specialists)
- Modify: `packages/daemon/src/skill-base.ts` (`loadSourceSkills` exported :192, `loadSkillBase` :230 gains the extra sources, `SkillBase` :261 gains `extraSources`)
- Modify: `packages/daemon/src/harness-inventory.ts` (`thinnyHarnessItems` :741 gains the installed skills)
- Modify: `packages/daemon/src/orchestrator.ts` (the options :229 gain `fetchImpl`; the methods beside the harness ones :940-1045; the emptying of the tmp in `init`)
- Modify: `packages/daemon/src/server.ts` (after the routes of the inventory :1653-1679)
- Modify: `packages/daemon/src/remote-access.ts` (after the rule of the harness :56)
- Modify: `packages/daemon/tests/support/quietServer.ts` (an option `fetchImpl`; nothing for the home)
- Test: `packages/daemon/tests/marketplace-store.test.ts` (new), `packages/daemon/tests/harness-inventory.test.ts`

**Interfaces (db):**
```ts
listMarketplaces(): MarketplaceRecord[];                     // by name, folded
getMarketplace(id: string): MarketplaceRecord | null;
findMarketplaceByName(name: string): MarketplaceRecord | null;
writeMarketplace(input: {
  name: string; source: string; description: string; owner: string;
  commit: string; manifestJson: string;
}): MarketplaceRecord;                                       // insert or update by name, updated_at = now
deleteMarketplace(id: string): boolean;
listInstalledExtensions(kind?: "skill" | "plugin"): InstalledExtension[];  // removed_at IS NULL
getInstalledExtension(id: string): InstalledExtension | null;
findInstalledExtension(kind: string, name: string, source: string): InstalledExtension | null;
writeInstalledExtension(input: {
  kind: "skill" | "plugin"; name: string; marketplace?: string; source: string;
  pathInRepo: string; commit: string; installedPath: string;
  targets: readonly string[]; files: readonly string[];
}): InstalledExtension;                                      // insert or update by (kind, name, source)
patchInstalledExtension(id: string, patch: {
  commit?: string; targets?: readonly string[]; files?: readonly string[]; removedAt?: string | null;
}): InstalledExtension | null;
```
- The tables, beside `specialists`:
```sql
CREATE TABLE IF NOT EXISTS marketplaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  source TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  owner TEXT NOT NULL DEFAULT '',
  commit TEXT NOT NULL DEFAULT '',
  manifest_json TEXT NOT NULL DEFAULT '{}',
  added_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS installed_extensions (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  marketplace TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  path_in_repo TEXT NOT NULL DEFAULT '',
  commit TEXT NOT NULL DEFAULT '',
  installed_path TEXT NOT NULL,
  targets_json TEXT NOT NULL DEFAULT '[]',
  files_json TEXT NOT NULL DEFAULT '[]',
  installed_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  removed_at TEXT
);
```
- The ids are `crypto.randomUUID()`, as the other tables write theirs (the roads of :1679). `MarketplaceRecord.pluginCount` is read from `manifest_json` (the length of `plugins`) at each answer; `targets` and `files` are parsed from their JSON. Every value bound; a `removed_at` set keeps the row (the history of what was installed stays readable; installing again writes a new row for the same triple only if none is held).

**Interfaces (skill-base):**
```ts
export interface ExtraSkillSource {
  /** The folder whose direct subfolders hold SKILL.md files. */
  dir: string;
  id: string;
  name: string;
  description?: string;
}
export function loadSkillBase(dir: string, extra?: ReadonlyArray<ExtraSkillSource> | null): SkillBaseSnapshot;
// SkillBase gains:
/** The sources beside the vendored ones (the store of the marketplace), read again at each load. */
public extraSources: (() => ReadonlyArray<ExtraSkillSource>) | null = null;
```
- `loadSkillBase` walks the extra sources after the vendored ones: `loadSourceSkills(extra.dir, extra.id)` (exported as it is), each pushed as `{ id, name, repository: "", license: "unknown", version: null, tag: null, commit: null, description: extra.description ?? null, requirement: null, mcp: null, count: skills.length, ready: true }`, the names deduped by the `held` set of today (a name shared is qualified `user/<name>` or `plugin:.../<name>`). `SkillBase.load()` passes `this.extraSources?.() ?? null`.

**Interfaces (orchestrator):**
```ts
/** The results of skills.sh for a search. Empty for a blank query. */
public marketplaceSearch(query: string): MarketplaceSkillResult[];
/** Reads a skill or a plugin at a commit, downloads into the temporary folder, and answers the main file, the files and the scan. Nothing is installed. */
public readMarketplaceItem(input: MarketplaceItemInput): { ok: true; item: MarketplaceReadItem; files: Array<{ path: string; bytes: number }>; scan: MarketplaceScanResult } | { ok: false; error: string };
/** Installs what was read: the files of ThinnyTT written, the links of a skill posed, the row kept. */
public installMarketplaceItem(input: MarketplaceInstallInput): { ok: true; installed: InstalledExtension } | { ok: false; error: string };
public listInstalledExtensions(): InstalledExtension[];
/** Reads the commit again and replaces the files of ThinnyTT alone; the links stay. */
public updateInstalledExtension(id: string): { ok: true; installed: InstalledExtension } | { ok: false; error: string };
/** Removes what ThinnyTT wrote: the folder of the store and its links; a file of another hand stays. */
public removeInstalledExtension(id: string): { ok: true; installed: InstalledExtension } | { ok: false; error: string };
/** The switch of a plugin: « Charger dans les sessions Claude Code ». */
public setPluginInSessions(id: string, on: boolean): InstalledExtension | null;
```
```ts
export interface MarketplaceItemInput {
  kind: "skill" | "plugin";
  /** owner/repo the files come from. */
  source: string;
  name: string;
  /** The folder of the repository, when the caller knows it; empty lets the read find it. */
  pathInRepo?: string;
  commit?: string;
  /** For a plugin: the marketplace it came from. */
  marketplace?: string;
  description?: string;
}
export interface MarketplaceInstallInput extends MarketplaceItemInput {
  /** The agent tools a skill is linked into, among claude, zcode, hermes. */
  targets?: string[];
}
export interface MarketplaceReadItem {
  /** The main file: the SKILL.md of a skill, the plugin manifest of a plugin (its JSON, or its description). */
  path: string;
  content: string;
}
```
- The orchestrator holds `private readonly marketplaceFetch: FetchImpl` from `options.fetchImpl ?? ((input, init) => fetch(input, init))`, and passes it to every call of `marketplace.ts`. The support `quietServer` gains `fetchImpl?: FetchImpl` in its options and passes it to the orchestrator.
- In `init()`: `rmSync(marketplaceTmpDir(harnessHome() ?? ""), { recursive: true, force: true })` inside a try (no home, no folder: nothing to empty).
- In the constructor, after `this.skillBase` is held (:425): `this.skillBase.extraSources = () => this.marketplaceExtraSources();` and after every install, update or remove: `this.skillBase.refresh()`.
```ts
/** The sources beside the vendored ones: the store of the skills installed, and the skills of each installed plugin. */
private marketplaceExtraSources(): ExtraSkillSource[] {
  const home = harnessHome();
  const extras: ExtraSkillSource[] = [];
  if (home && existsSync(join(skillsStoreDir(home), "SOURCE.json"))) {
    extras.push({ dir: skillsStoreDir(home), id: "user", name: "Installées", description: "Les compétences installées depuis le marketplace." });
  }
  if (home) {
    for (const item of this.db.listInstalledExtensions("plugin")) {
      const skills = join(item.installedPath, "skills");
      if (existsSync(join(skills, "SOURCE.json")) === false && !existsSync(skills)) continue;
      extras.push({ dir: skills, id: `plugin:${item.marketplace}/${item.name}`, name: item.name });
    }
  }
  return extras;
}
```
(A plugin source counts even without a SOURCE.json: its skills folder is walked directly. The store source requires the marker `ensureStoreMarker` wrote.)

**The finding of a skill and the road of the two kinds:**
- A skill: `source` must pass `ownerRepoOf`, `commit` read when absent (`headCommitOf`); when `pathInRepo` is empty, the tree is read once and the entries ending `/SKILL.md` are taken in path order: the first whose folder basename equals the name (folded) wins; none by folder, then at most five candidates are downloaded (their SKILL.md alone) and the first whose front matter `name` equals the name wins (`readFrontMatter`); none at all is the error `No skill named <name> in <source>`. The folder of the winner is downloaded whole (`downloadUnder`).
- A plugin: the marketplace record must exist (`marketplace` named), its `source` read: `owner/repo` gives the repo of the marketplace and its commit (read again when the row holds none); the source of the plugin decides the road: `path` in the marketplace repo at its commit; `github` in its own repo at its own head; `git-subdir` in its repo under `directory` at its head; `url` refused with `A plugin published only as an address is not installed` (a zip at an arbitrary host, outside the fixed hosts); `unsupported` refused the same way. The plugin folder is downloaded whole (root = the path).
- The read: the files written into `<marketplaceTmpDir()>/<slug of source>-<slug of name>/` through `writeStoreFolder` (a folder already there from an earlier read is removed first: the tmp is ThinnyTT's own); `item.content` is the SKILL.md of a skill (utf8) or, for a plugin, the text of a `.claude-plugin/plugin.json` or `plugin.json` found in the download, else its description; `files` answers the paths and their sizes; `scan` comes from `scanMarketplaceFiles`. The names and the contents that cross the route pass through nothing else (no secret lives in a marketplace download; a file whose name says a credential was skipped at the download).
- The install: the same road downloads again at the same commit; a skill lands with `writeStoreFolder(skillsStoreDir(home) + "/" + name, files mapped of their root prefix)`; the store marker ensured; each tool of `targets` (validated against `SKILL_LINK_TOOLS`, cleaned, deduped) linked by `linkSkillTo(join(skillsFolderOf(tool, home), name), storeFolder)`, a `held` answer leaving the tool out of the row; the row written with `targets` = the tools linked, `files` = what the store holds. A plugin lands under `pluginsStoreDir(home) + "/<marketplace>/<name>"`, `targets` `[]`. A row of the same (kind, name, source) already held and not removed answers the error `Already installed`; a store path already held answers `Already present` and nothing is written.
- The update: the download again at a fresh commit; the store folder removed and rewritten (`rmSync` then `writeStoreFolder`, the tmp of the read never touched); `files_json` and `commit` replaced; the links untouched; a plugin whose marketplace row was removed is still updatable (its `source` says the marketplace repo by name, so the update re-reads the marketplace row and fails in words when it is gone: `Marketplace removed, add it again to update`).
- The removal: `patchInstalledExtension(id, { removedAt: now })`; the store folder removed (`rmSync` recursive, the path re-checked with `storePathUnder` against the store dir before the rm); each link of `SKILL_LINK_TOOLS` passed to `unlinkSkillFrom`; the base refreshed. A `kept` link is listed in nothing: the owner reads his own file in the inventory.
- `thinnyHarnessItems` gains the installed skills:
```ts
export function thinnyHarnessItems(input: {
  sources: SkillSourceInfo[];
  learned: LearnedSkill[];
  specialists: SpecialistAgent[];
  installed: Array<{ name: string; source: string; installedPath: string; description: string }>;
}): HarnessItem[];
```
One item by installed skill: `kind` "skill", `scope` "user", `name`, `description`, `path` = `installedPath`, `tools` ["thinnytt"], `enabled` true. The orchestrator maps `listInstalledExtensions("skill")` and reads each description with `readSkillFile(join(installedPath, "SKILL.md"))` (`skills.ts` :78), empty when none. The call site of `readHarnessNow` (:963) adds `installed`. The installed plugins are not items of their own: their skills are counted in the source `plugin:...` of the base, already in « the sources of the base counted by source ».

Ruling of the controller, to confirm at the reading of this plan: the switch « Charger dans les sessions Claude Code » is the presence of `"claude"` in `targets_json` of a plugin, changed by a route `PATCH /api/marketplace/installed/:id` that the table of routes of the spec does not name; the cost if wrong: one word of the type holds two meanings (the links of a skill, the switch of a plugin), written down here and in the note of the row.

Ruling of the controller, to confirm at the reading of this plan: `targets_json` holds what was written at install (the tools asked whose link was written, a held link left out) and the switch of a plugin; the answers read the row and never the disk; the cost if wrong: a link the owner removed by hand keeps showing in the row until the next update, three stats of reading saved per answer.

**Routes (server, after the routes of the inventory, every answer wrapped):**
| Method and path | Answers |
|---|---|
| `POST /api/marketplace/read` body `MarketplaceItemInput` | `{ item, files, scan }`; 400 `{ error }` on a refused input |
| `POST /api/marketplace/install` body `MarketplaceInstallInput` | `{ installed }`; 400 `{ error }` (déjà présent, déjà installé, forme non lue) |
| `GET /api/marketplace/installed` | `{ installed }` |
| `PATCH /api/marketplace/installed/:id` body `{ loadInSessions: boolean }` | `{ installed }`; 404 unknown id; refused for a skill |
| `POST /api/marketplace/installed/:id/update` | `{ installed }`; 404 unknown id |
| `DELETE /api/marketplace/installed/:id` | `{ installed }` (the row dated `removedAt`) |

**The phone:** after the rule of the harness: `if (method !== "GET" && pathname.startsWith("/api/marketplace")) return false;`. A phone reads what is installed and changes none; a search is a GET and stays allowed.

**Tests (`tests/marketplace-store.test.ts`, a temporary home by `process.env.HOME` before the server starts, a fake `fetchImpl` given to `startQuietServer`):**
1. "an install writes the skill in the store and links the tools asked": a fake fetch answering a tree and two raw files; `POST /api/marketplace/install` with `targets: ["claude", "zcode", "hermes"]`: the row answers with the commit and the two files; `<home>/.thinnytt/skills/<name>/SKILL.md` holds the bytes; the three links resolve to the store; `GET /api/marketplace/installed` answers it with `targets` `["claude", "hermes", "zcode"]`; `GET /api/skills/base` holds a source of id `user` whose skills carry the name; an order matched against the base finds the skill (the road of `skill-base.test.ts`).
2. "a path already held is never replaced": a foreign folder `<name>` written first with a marker file: 400 with `Already present` in the error, the marker byte-identical after, no row.
3. "a link of another hand is kept": a real folder at `<home>/.claude/skills/<name>`: the install answers `targets` without `claude`, the foreign folder keeps its content, the other links stand.
4. "the read downloads into the temporary folder and answers the scan": `POST /api/marketplace/read`: `item.path` ends `SKILL.md`, `files` two with sizes, `scan.rank` the one the fixture gives; `<home>/.thinnytt/tmp/marketplace/<slug>/SKILL.md` exists; a server started after a stray file was written into the tmp folder starts with the folder emptied.
5. "a plugin is installed in its store and its skills join the base": a marketplace row (written by the test through `writeMarketplace`), a plugin of source `path`: the store `<home>/.thinnytt/plugins/<marketplace>/<plugin>/` holds the files; `GET /api/skills/base` holds a source `plugin:<marketplace>/<plugin>` with its skills; nothing ran: the fake fetch records no call but the tree and the raw ones.
6. "the switch of a plugin is set and refused for a skill": `PATCH` with `loadInSessions: true` on a plugin: `targets` holds `claude`; on a skill: 400.
7. "an update reads the commit again and replaces the files of ThinnyTT alone": the fake fetch answers a new sha and a changed SKILL.md: the commit of the row changed, the file content changed, a link of the test touched beside the store untouched.
8. "a removal takes what ThinnyTT wrote alone": after an install, `DELETE`: `removedAt` set; the store folder gone; the links gone; a foreign file the test placed in the store folder of another skill stays; `GET /api/marketplace/installed` no longer lists it; the base source is gone after the next read of the base.
9. "the inventory gains the installed skills": after an install, `GET /api/harness` holds an item of kind skill named like the skill, `path` the store, `tools` `["thinnytt"]` (the test of `tests/harness-inventory.test.ts` pins the shape of `thinnyHarnessItems` with the new parameter: two installed skills, one with a description read from the SKILL.md, one without).
10. "the phone reads and changes none": `GET /api/marketplace/installed` allowed; `POST /api/marketplace/install`, `PATCH`, `DELETE` refused.

**Steps:**
- [ ] Tests RED (the store, the routes, the phone, the inventory); then the tables and the functions of `db.ts`, `skill-base.ts`, `harness-inventory.ts`, the orchestrator, the routes, the rule of the phone, the option `fetchImpl` of the support; GREEN; `bun test --timeout 20000 ./packages/daemon/tests/skill-base.test.ts ./packages/daemon/tests/harness-routes.test.ts` and `bun run typecheck`
- [ ] Commit: `feat: le store et l'installation des competences et des plugins` (explicit paths, never pushed)

### Task 4: The search and the marketplaces of plugins

**Files:**
- Modify: `packages/daemon/src/marketplace.ts` (`readPluginSource`, the manifest read)
- Modify: `packages/daemon/src/orchestrator.ts` (the methods beside those of Task 3)
- Modify: `packages/daemon/src/server.ts` (after the routes of Task 3)
- Test: `packages/daemon/tests/marketplace-search.test.ts` (new)

**Interfaces (marketplace.ts):**
```ts
/** How a `source` of a manifest is read: a path string, an object of the four kinds, else null. */
export function readPluginSource(value: unknown): MarketplacePluginSource | null;
/** The manifest of a marketplace read at its place: owner/repo at HEAD, or the address the owner gave. */
export function readMarketplaceManifest(
  source: string,
  fetchImpl: FetchImpl,
): Promise<{ name: string; description: string; owner: string; commit: string; manifest: { plugins?: unknown } }>;
```

**Interfaces (orchestrator):**
```ts
public listMarketplaces(): MarketplaceRecord[];
/** Adds a marketplace by owner/repo or by https address; the name already held answers the record held. */
public addMarketplace(input: { source: string }): { ok: true; marketplace: MarketplaceRecord } | { ok: false; error: string };
/** Removes the row; what was installed from it stays. */
public removeMarketplace(id: string): boolean;
/** Reads the manifest again at a fresh commit and replaces the row. */
public refreshMarketplace(id: string): { ok: true; marketplace: MarketplaceRecord } | { ok: false; error: string };
public marketplacePlugins(id: string): { ok: true; plugins: MarketplacePlugin[] } | { ok: false; error: string };
```

**Rules:**
- `readPluginSource`: a string starting `./` or without `://` is `{ kind: "path", path }` (trimmed of its leading `./`); a string `https://...` is `{ kind: "url", url }`; an object holds `source`: `"path"` with `path`, `"github"` with `repo`, `"git-subdir"` with `repo` and `directory`, `"url"` with `url`; anything else answers null (the plugin is listed with `unsupported: true`). Every `repo` must pass `ownerRepoOf`, else null.
- `readMarketplaceManifest`: for `owner/repo`, the manifest is fetched at `https://raw.githubusercontent.com/<owner>/<repo>/HEAD/.claude-plugin/marketplace.json` (the address of the spec) and the commit from `headCommitOf`; for an https address, the manifest at that address, validated with the allowed set `MARKETPLACE_HOSTS` plus the host of the address, the commit kept `""`. The `name` of the manifest names the row (`owner` field of the manifest, else the repo owner; the description of the manifest kept).
- `addMarketplace`: the source is `owner/repo` (`ownerRepoOf`) or an https address (`validateMarketplaceUrl` with the extended set); anything else the error in words. A name already held answers the record held without a new read (idempotent). The manifest read once, the row written.
- `refreshMarketplace`: the manifest read again, a fresh commit for a repo, the row replaced; a removed marketplace answers the error.
- `marketplacePlugins`: the `plugins` of the manifest mapped through `readPluginSource`, at most 200 plugins, each with its `name`, `description`, `category`, `homepage` (empty when absent).
- `marketplaceSearch` (the method of Task 3) gains nothing here: it was written with the store. This task adds its route.

**Routes:**
| Method and path | Answers |
|---|---|
| `GET /api/marketplace/search?q=` | `{ results }`; an empty query answers `{ results: [] }` |
| `GET /api/marketplace/marketplaces` | `{ marketplaces }` |
| `POST /api/marketplace/marketplaces` body `{ source }` | `{ marketplace }`; 400 `{ error }` |
| `DELETE /api/marketplace/marketplaces/:id` | `{ marketplaces }` (the list that stays) |
| `POST /api/marketplace/marketplaces/:id/refresh` | `{ marketplace }`; 404 unknown id |
| `GET /api/marketplace/marketplaces/:id/plugins` | `{ plugins }`; 404 unknown id |

Ruling of the controller, to confirm at the reading of this plan: a marketplace row removed is deleted (no `removed_at` on `marketplaces`), and the plugins installed from it stay with their `marketplace` name; the cost if wrong: the history of the manifests of a removed marketplace is lost, and an update of one of its plugins asks for the marketplace to be added again (the rule of Task 3 says so).

**Tests (`tests/marketplace-search.test.ts`, the fake fetch of the support):**
1. "a search answers the results of skills.sh": `GET /api/marketplace/search?q=figma`: the fake fetch recorded a URL of host `skills.sh`, path `/api/search`, `q=figma`, `limit=20`; the fixture results mapped; `?q=` empty answers `{ results: [] }`.
2. "a marketplace is added by owner/repo and its manifest read at HEAD": the fake fetch answers the repo, the head commit and the manifest of `anthropics/claude-plugins-official`: the row holds the name of the manifest, the owner, the commit, `pluginCount` the length of the plugins; `GET /api/marketplace/marketplaces` holds it.
3. "a marketplace by address keeps its host among the allowed": `POST` with `https://plugins.example-cdn.test/marketplace.json`: the manifest fetched on that host; a plugin of source `url` read after validates against the extended set (the read of Task 3 with a plugin of this marketplace passes the guard).
4. "the plugins are listed and the forms of source read": a manifest with a path `./plugins/x`, a `github` repo, a `git-subdir`, a `url` and a source of an unknown shape: five plugins, four readable with their kind, the last `unsupported: true`; `GET .../plugins` answers them.
5. "a refresh reads the manifest again at a new commit": the second fixture answers another sha: the commit and `updatedAt` of the row changed.
6. "the same name added twice answers the record held": two POST of the same source: the same id twice, one manifest read (the fake fetch counts).
7. "a marketplace unknown answers 404": refresh and plugins of an unknown id.

**Steps:**
- [ ] Tests RED; then `readPluginSource` and `readMarketplaceManifest`, the methods, the routes; GREEN; typecheck.
- [ ] Commit: `feat: la recherche skills.sh et les marketplaces de plugins` (explicit paths, never pushed)

### Task 5: The plugins given to the sessions, and the assistant installs by voice

**Files:**
- Create: `packages/daemon/src/claude-plugins.ts`
- Modify: `packages/daemon/src/adapters/types.ts` (`StartTurnOptions` :257-271 gains `pluginDirs`)
- Modify: `packages/daemon/src/adapters/claude.ts` (`buildClaudeArgs` :111-154)
- Modify: `packages/daemon/src/orchestrator.ts` (the turn options beside the `subagents` of plan 3; the method `addToClaudeCode`)
- Modify: `packages/daemon/src/server.ts` (the route `POST /api/marketplace/installed/:id/claude`)
- Modify: `packages/daemon/src/assistant.ts` (the three schemas in `getToolSchemas` beside `create_session` :3644; the three cases beside `create_schedule` :1823; the member `install` of `ProposedAction` :154-167; the branch of `runPending` :1205; the ternary of `settlePending` :1273)
- Modify: `packages/daemon/tests/support/quietServer.ts` (`QuietAdapter` records the `pluginDirs` of a turn, as plan 3 records the `subagents`)
- Test: `packages/daemon/tests/marketplace-claude.test.ts` (new), `packages/daemon/tests/adapters.test.ts`

**Interfaces:**
```ts
// types.ts
// StartTurnOptions gains:
/** The plugins of ThinnyTT switched « Charger dans les sessions Claude Code ». Only Claude Code takes them. */
pluginDirs?: readonly string[];
```
```ts
// claude-plugins.ts
export interface ClaudePluginRun {
  /** What was run: the command and its fixed arguments. */
  command: string;
  args: readonly string[];
  output: string;
  code: number;
}
/**
 * The two calls of the native command of Claude Code: the marketplace added, then the plugin
 * installed. `run` is the road the adapters start a binary with; a test passes a recorder.
 * The output kept is the last 2000 characters of the two calls together.
 */
export async function runClaudePluginCommands(
  binary: string,
  marketplaceSource: string,
  pluginName: string,
  run?: (command: string, args: readonly string[]) => Promise<{ code: number; output: string }>,
): Promise<{ ok: true; output: string } | { ok: false; error: string }>;
```
The default `run` is the only hunk of this file that holds a spawn: read how `adapters/claude.ts` starts its binary (the road of its own spawn) and write the same one, with the arguments given as one fixed array per call: `["plugin", "marketplace", "add", marketplaceSource]` then `["plugin", "install", pluginName]`. Nothing else of the file touches a process.

- The orchestrator:
```ts
/** Gives a plugin of ThinnyTT to Claude Code by its own command, on a click of its own. */
public addToClaudeCode(id: string): { ok: true; installed: InstalledExtension; output: string } | { ok: false; error: string };
```
The binary is `this.db.getSettings().agentBinaries.claude` (:1186 of shared) or `claude` when empty; `marketplaceSource` is the `source` of the marketplace row of the plugin (its `owner/repo`), `pluginName` the `<name>@<marketplace>` of the row; a plugin whose marketplace row is gone answers the error in words. The switch of the sessions is not touched by this call.

```ts
// orchestrator.ts, beside the other private helpers of the turns:
/** The plugins switched on, their store folder handed to the sessions Claude Code. */
private pluginDirsForTurn(): string[] {
  const home = harnessHome();
  if (!home) return [];
  return this.db
    .listInstalledExtensions("plugin")
    .filter((item) => item.targets.includes("claude"))
    .map((item) => item.installedPath);
}
```
At the turn options (where plan 3 passes `subagents`): `pluginDirs: adapter.agentType === "claude" ? this.pluginDirsForTurn() : undefined,`.

```ts
// claude.ts, in buildClaudeArgs, after the flags of plan 3:
for (const dir of input.pluginDirs ?? []) {
  args.push("--plugin-dir", dir);
}
```
(`--plugin-dir` is repeatable, read in `claude --help` on the machine of the owner.)

- The assistant, the three schemas beside `create_session`:
```ts
{
  name: "search_skills",
  description: "Search a skill on skills.sh for what the user needs.",
  input_schema: {
    type: "object",
    properties: { query: { type: "string", description: "What the skill should do." } },
    required: ["query"],
  },
},
{
  name: "read_skill",
  description: "Download a skill or a plugin of the marketplace into a temporary folder and state what its files say. Nothing is installed.",
  input_schema: {
    type: "object",
    properties: {
      kind: { type: "string", enum: ["skill", "plugin"] },
      source: { type: "string", description: "owner/repo the files come from." },
      name: { type: "string" },
      pathInRepo: { type: "string", description: "The folder of the repository, when known." },
    },
    required: ["kind", "source", "name"],
  },
},
{
  name: "install_skill",
  description: "Propose to install a skill or a plugin of the marketplace: it writes on the machine, the user agrees first.",
  input_schema: {
    type: "object",
    properties: {
      kind: { type: "string", enum: ["skill", "plugin"] },
      source: { type: "string" },
      name: { type: "string" },
      pathInRepo: { type: "string" },
      targets: { type: "array", items: { type: "string", enum: ["claude", "zcode", "hermes"] } },
    },
    required: ["kind", "source", "name"],
  },
},
```
- The three cases: `search_skills` and `read_skill` answer at once (`this.orchestrator.marketplaceSearch` / `readMarketplaceItem`, the errors in words); the result of `read_skill` carries the rank in words (`rien à signaler`, `à lire`, `à vérifier avant d'installer`) and the facts of the scan. `install_skill` validates its input like the route does, then proposes:
```ts
const pending = this.propose({
  kind: "install",
  input,
  what: `install the ${input.kind} "${input.name}" from ${input.source}`,
  title: input.name,
});
return {
  ok: true,
  result: { waiting: true, id: pending.id, action: pending.what, note: PROPOSAL_NOTE },
  action: { tool: toolName, ok: true, summary: `Install proposed: ${input.name} (${input.source})` },
};
```
- `ProposedAction` gains `| { kind: "install"; input: MarketplaceInstallInput; what: string; title: string }`; `runPending` gains the branch that calls `this.orchestrator.installMarketplaceItem(pending.input)` and answers `{ done: true, installed }` with the summary `Installed <name>`; the ternary of `settlePending` (:1273) names `"install_skill"` for this kind. `install_skill` is not an order tool: it writes nothing before the agreement, `ORDER_TOOLS` stays as it is.

Ruling of the controller, to confirm at the reading of this plan: the plugins go to the sessions of Claude Code alone, without a capability flag on the adapter (the check is the agent type of the adapter, the road the orchestrator already reads); the cost if wrong: a second adapter that takes `--plugin-dir` one day needs the flag plan 3 drew for the subagents; one line to change.

Ruling of the controller, to confirm at the reading of this plan: `search_skills` and `read_skill` answer at once and `install_skill` proposes (decision 22: anything outside ThinnyTT by proposal); the cost if wrong: none, the read writes in the temporary folder of ThinnyTT alone and is emptied at start.

**Tests (`tests/marketplace-claude.test.ts`):**
1. "the line of Claude Code carries the plugins asked": `buildClaudeArgs` with two `pluginDirs`: the args hold `--plugin-dir` twice, each followed by the folder; without: no `--plugin-dir` (compare the args of a plain call).
2. "the sessions receive the plugins switched on": a quiet server, a plugin installed (the road of Task 3) with the switch on: an order sent to a session of Claude Code: the turn recorded by `QuietAdapter` holds `pluginDirs` with the store folder; the switch off: an empty list; a session of Hermes: the field absent.
3. "the two commands of Claude Code run with fixed arguments": `runClaudePluginCommands("claude", "owner/repo", "plugin@marketplace", recorder)`: the recorder holds `[["plugin", "marketplace", "add", "owner/repo"], ["plugin", "install", "plugin@marketplace"]]`; a first call that fails stops with its output tail in the error; the output kept is clipped to 2000 characters.
4. "the button refuses what has no marketplace": `addToClaudeCode` on a plugin whose marketplace row was removed: `ok: false` with the error in words; on an unknown id: the error.
5. "the assistant searches and reads": `assistant.executeTool("search_skills", { query: "figma" })` with the fake fetch of the support: the results in the answer; `read_skill`: the rank in words and the facts of the scan in the result, nothing installed (`GET /api/marketplace/installed` still empty).
6. "the assistant proposes the install and it runs on a yes": `install_skill` answers `waiting` with the note; the agreement is arranged the way `assistant.test.ts` arranges a proposal (read it before writing the test: a message of the user after the proposal); `confirm_action` with `accepted: true` runs the install: the row held, the store written; a `confirm_action` on a proposal already spent answers the refusal in words.
7. (`tests/adapters.test.ts`) the line of Claude Code without plugins is unchanged (the pin of the args of a plain call still holds).

**Steps:**
- [ ] Tests RED; then the small file `claude-plugins.ts` (its hunk alone, the spawn read from `adapters/claude.ts` first), the types and the args of Claude, the orchestrator, the route, the three tools and the proposal; GREEN; `bun test --timeout 20000 ./packages/daemon/tests/adapters.test.ts ./packages/daemon/tests/assistant.test.ts` and `bun run typecheck`
- [ ] Commit: `feat: les plugins donnes aux sessions et l'installation par la voix` (explicit paths, never pushed)

### Task 6: The page Marketplace of the settings, and the README

**Files:**
- Create: `packages/ui/src/marketplace.ts`, `packages/ui/src/components/settings/MarketplacePane.tsx`
- Modify: `packages/ui/src/api.ts` (after the methods of the harness, near :1082)
- Modify: `packages/ui/src/components/settings/settingsNav.ts` (:10 the type, :42-45 the pages of the group Agents, :58 the labels, :80 the words), `packages/ui/src/components/SettingsPanel.tsx` (near :417), `packages/ui/src/settingsStrings.ts` (fr near :28, en near :302), `packages/ui/src/i18n.ts` (`dict.fr` and `dict.en`), `packages/ui/src/console.css` (beside the rules of `skill-sources`, near :5257)
- Modify: `README.md` (a paragraph in English after the one plan 3 adds, "**Subagent definitions.**")
- Test: `packages/ui/tests/marketplace-view.test.tsx` (new), `packages/ui/tests/settings-pages.test.tsx` (:150-156, sixteen panes become seventeen), `packages/ui/tests/settings-panel.test.tsx` (sixteen buttons become seventeen), `packages/ui/tests/settings-nav.test.tsx` (the groups pinned)

**Interfaces (api):**
```ts
marketplaceSearch(q: string): Promise<{ results: MarketplaceSkillResult[] }>;
listMarketplaces(): Promise<{ marketplaces: MarketplaceRecord[] }>;
addMarketplace(source: string): Promise<{ marketplace: MarketplaceRecord }>;
removeMarketplace(id: string): Promise<{ marketplaces: MarketplaceRecord[] }>;
refreshMarketplace(id: string): Promise<{ marketplace: MarketplaceRecord }>;
marketplacePlugins(id: string): Promise<{ plugins: MarketplacePlugin[] }>;
readMarketplace(input: { kind: "skill" | "plugin"; source: string; name: string; pathInRepo?: string; commit?: string; marketplace?: string }): Promise<{ item: MarketplaceReadItem; files: Array<{ path: string; bytes: number }>; scan: MarketplaceScanResult }>;
installMarketplace(input: { kind: "skill" | "plugin"; source: string; name: string; pathInRepo?: string; commit?: string; marketplace?: string; targets?: string[] }): Promise<{ installed: InstalledExtension }>;
listInstalled(): Promise<{ installed: InstalledExtension[] }>;
updateInstalled(id: string): Promise<{ installed: InstalledExtension }>;
removeInstalled(id: string): Promise<{ installed: InstalledExtension }>;
setPluginInSessions(id: string, on: boolean): Promise<{ installed: InstalledExtension }>;
addToClaudeCode(id: string): Promise<{ installed: InstalledExtension }>;
```
The types imported from `@thinnytt/shared`.

**Interfaces (`marketplace.ts`, pure, tested):**
```ts
import type { MarketplaceScanResult } from "@thinnytt/shared";
export type MarketplaceRank = MarketplaceScanResult["rank"];
/** The word of the rank, in the words of the page. */
export function rankKey(rank: MarketplaceRank): TKey;   // "mkRankClear" | "mkRankRead" | "mkRankVerify"
/** The facts of a scan drawn, each with its label key and its lines, the empty ones left out. */
export function scanFacts(scan: MarketplaceScanResult): Array<{ key: TKey; lines: string[] }>;
/** The install input of a read: the fields the read answered, kept for the install. */
export interface MarketplaceDraft { kind: "skill" | "plugin"; source: string; name: string; pathInRepo: string; commit: string; marketplace?: string; description?: string; }
export function draftOfRead(input: { kind: "skill" | "plugin"; source: string; name: string; pathInRepo?: string; commit?: string; marketplace?: string; description?: string }): MarketplaceDraft;
```

**What the pane draws** (`MarketplacePane`, built from the blocks of `primitives.tsx`, on the model of `HarnessPane`: the pane keeps the state and the calls, a `MarketplaceView` below is fed with what the daemon answered, so a test renders the drawing without faking the api):
- Four sections in the order of the spec: « Rechercher une compétence », « Marketplaces de plugins », « Plugins de <marketplace> », « Installés ».
- The search: an `input[type=search]` (`aria-label` the word of the search), « Chercher »; the results in `ul.mk-list > li.mk-row`: the name, the source `owner/repo` in `code.is-code`, « N installations », « Lire et vérifier ». A read answered draws under the row: the main file in a reader like `HarnessReader` draws one (its path and its Markdown, `ChatMarkdown`), the facts of the scan (`scanFacts`, each fact its label and its lines in `code.is-code`), the word of the rank beside the heading of the facts, then the targets (three checkboxes « Claude Code », « ZCode », « Hermes », all off, the note « ThinnyTT toujours ; les liens se posent à l'installation. ») and « Installer ». No « Installer » before a read was shown (decision 15: the gate is the button). A rank `verify` draws its word in the colour of a warning, `read` in the muted colour, `clear` plain: a colour or an opacity alone, no badge.
- The marketplaces: a field « anthropics/claude-plugins-official ou https://... » with « Ajouter », the two shortcuts as buttons beside it (`anthropics/claude-plugins-official`, `affaan-m/ECC`); the list `ul.mk-list`: the name, the description, « N plugins », « Actualiser », « Retirer » then « Confirmer le retrait » (two clicks: the first arms, a click elsewhere disarms). A row clicked opens the plugins below.
- The plugins of a marketplace: rows like the search ones, the category after the name, « Forme de source non lue : listé, jamais téléchargé. » for an unsupported one, the same road of read, scan and install (the install of a plugin names its targets nothing: ThinnyTT alone).
- The installed: a row by extension: the kind in a word (« compétence », « plugin »), the name, the source or the marketplace in `code.is-code`, the short commit (8 characters), « Donné à Claude Code, ZCode » for the targets of a skill, and the buttons, all `mini-btn`, always visible: « Mettre à jour », « Retirer » then « Confirmer le retrait » (two clicks), and for a plugin « Ajouter à Claude Code » and the switch « Charger dans les sessions Claude Code » (a checkbox) with the note « Ses hooks et ses serveurs MCP s'exécuteront alors dans ces sessions. ». Rien d'installé: « Rien d'installé pour l'instant. »
- A failure of the daemon draws « Le marketplace n'a pas pu être interrogé. »; the error of an install refused (déjà présent) is drawn as `set-note t-error`.
- The rules of the page go in `console.css` beside `skill-sources`: `.mk-list`, `.mk-row` (a column, a gap of `var(--sp-1)`, a padding of `var(--sp-4)`), `.mk-list > * + *` (a border-top neutral `var(--console-line)`), `.mk-facts` (the lines of a fact), `.mk-scan` (the block of the scan, a border neutral), `.mk-targets` (the checkboxes in a row, a gap of `var(--sp-2)`), `.mk-note` (the small text, `var(--fs-small)`, `var(--console-text-muted)`). No transition beyond 200 ms, no shadow, no glass.

**The column:** `SettingsTab` gains `"marketplace"`; the group Agents lists `["providers", "assistant", "agents", "skills", "inventory", "marketplace", "projects"]`; `TAB_LABEL.marketplace = "tabMarketplace"`; `SETTINGS_STRINGS`: `tabMarketplace: "Marketplace"` (fr) and `"Marketplace"` (en); the words of the search of the column gain: `marketplace: ["marketplace", "skills.sh", "plugins", "installer", "install", "compétences", "boutique"]`.
- `SettingsPanel`: `{id === "marketplace" && <MarketplacePane />}`.

**Words (`i18n.ts`, fr first, en mirrored, straight apostrophe, tu, no em dash, no emoji):**
`mkSearchTitle` « Rechercher une compétence » / "Search a skill"; `mkSearchPlaceholder` « Une compétence à trouver » / "A skill to find"; `mkSearchGo` « Chercher » / "Search"; `mkResultsEmpty` « Rien ne répond à cette recherche. » / "Nothing answers this search."; `mkInstalls` « {count} installations » / "{count} installs"; `mkRead` « Lire et vérifier » / "Read and check"; `mkInstall` « Installer » / "Install"; `mkInstalledDone` « Installé. » / "Installed."; `mkRankClear` « Rien à signaler » / "Nothing to report"; `mkRankRead` « À lire » / "Worth a read"; `mkRankVerify` « À vérifier avant d'installer » / "To check before installing"; `mkScanTitle` « Ce que les fichiers disent » / "What the files say"; `mkScanCommands` « Commandes à exécuter » / "Commands to run"; `mkScanHosts` « Appels réseau » / "Network calls"; `mkScanWrites` « Écritures hors du dossier » / "Writes outside the folder"; `mkScanSecrets` « Lectures de secrets » / "Reads of secrets"; `mkScanHooks` « Hooks déclarés » / "Declared hooks"; `mkScanServers` « Serveurs MCP déclarés » / "Declared MCP servers"; `mkScanScripts` « Scripts portés » / "Carried scripts"; `mkScanAllowedTools` « Outils autorisés » / "Allowed tools"; `mkScanEmpty` « Le scan ne nomme rien. » / "The scan names nothing."; `mkTargets` « Installer aussi pour » / "Also install for"; `mkTargetsNote` « ThinnyTT toujours ; les liens des outils se posent à l'installation. » / "ThinnyTT always; the tool links are set at install."; `mkMarketsTitle` « Marketplaces de plugins » / "Plugin marketplaces"; `mkMarketsHint` « Un dépôt GitHub owner/repo ou une adresse https qui tient .claude-plugin/marketplace.json. » / "A GitHub repository owner/repo or an https address holding .claude-plugin/marketplace.json."; `mkMarketAdd` « Ajouter » / "Add"; `mkMarketRefresh` « Actualiser » / "Refresh"; `mkMarketRemove` « Retirer » / "Remove"; `mkMarketRemoveArmed` « Confirmer le retrait » / "Confirm removal"; `mkMarketEmpty` « Aucune marketplace pour l'instant. » / "No marketplace yet."; `mkShortcuts` « Les deux que tu utilises déjà » / "The two you already use"; `mkPluginsOf` « Plugins de {name} » / "Plugins of {name}"; `mkPluginUnsupported` « Forme de source non lue : listé, jamais téléchargé. » / "Unsupported source form: listed, never downloaded."; `mkInstalledTitle` « Installés » / "Installed"; `mkInstalledEmpty` « Rien d'installé pour l'instant. » / "Nothing installed yet."; `mkKindSkill` « compétence » / "skill"; `mkKindPlugin` « plugin » / "plugin"; `mkUpdate` « Mettre à jour » / "Update"; `mkRemove` « Retirer » / "Remove"; `mkRemoveArmed` « Confirmer le retrait » / "Confirm removal"; `mkLinked` « Donné à {tools} » / "Given to {tools}"; `mkLoadInSessions` « Charger dans les sessions Claude Code » / "Load in the Claude Code sessions"; `mkLoadNote` « Ses hooks et ses serveurs MCP s'exécuteront alors dans ces sessions. » / "Its hooks and MCP servers then run in those sessions."; `mkAddToClaude` « Ajouter à Claude Code » / "Add to Claude Code"; `mkFailure` « Le marketplace n'a pas pu être interrogé. » / "The marketplace could not be asked."; `mkAlreadyPresent` « Déjà présent : rien n'a été remplacé. » / "Already present: nothing was replaced."; `mkUpdated` « Mis à jour. » / "Updated."; `mkRemoved` « Retiré. » / "Removed."

Ruling of the controller, to confirm at the reading of this plan: the two shortcuts of the spec (`anthropics/claude-plugins-official`, `affaan-m/ECC`) are written as constants of the view, not read from the daemon; the cost if wrong: a third shortcut one day is one line of the view.

**Tests (`tests/marketplace-view.test.tsx`; the view is drawn through a component of presentation fed with props, since no test of the interface fakes the api and an effect never runs under `renderToStaticMarkup`):**
1. "the search draws its results and asks the read": two results: the rows read the names, the sources in monospace, the counts; the click of « Lire et vérifier » calls `onRead` with the source and the name of the row.
2. "the install waits for the read and the scan": without a read, no « Installer » in the markup; with a read answered, the facts of the scan drawn with their labels, the targets drawn, the click of « Installer » calls `onInstall` with the draft and the targets checked.
3. "the rank is said in words and not in a badge": a scan of rank `verify` draws « À vérifier avant d'installer » as text; no `badge` nor pill in the markup of the scan.
4. "the marketplaces list the shortcuts and the ones held": the two shortcut buttons call `onAddShortcut` with their source; a held marketplace shows its count, « Actualiser » calls `onRefresh`; « Retirer » arms and « Confirmer le retrait » calls `onRemove` (the first click alone does not).
5. "the installed carry their targets and their actions": a skill with targets claude and zcode draws « Donné à Claude Code, ZCode », « Mettre à jour » and the armed removal; a plugin draws « Ajouter à Claude Code » and the switch with its note; the switch calls `onLoadInSessions` with false and true.
6. "the words of the page stay plain": no pictograph, no U+2019, no em dash in the French and the English rendered; the source of the view holds no `lucide` (a source pin, as the other tests pin it).
7. (`tests/settings-pages.test.tsx`) seventeen pages, the page in the group Agents after Inventaire, and the pane of the page carries its rows.
8. (`tests/settings-panel.test.tsx`, `tests/settings-nav.test.tsx`) seventeen buttons and panes; the groups pinned with `marketplace` in the Agents group; a search for « plugins » finds the page.

**The README paragraph**, after the one plan 3 adds, written in ENGLISH in the style of the README as it stands, no em dash, straight quotes:
> **Marketplace.** The Marketplace page of the settings (Agents group) searches skills.sh for a skill, adds a plugin marketplace (a GitHub repository or an https address holding `.claude-plugin/marketplace.json`, the two you already use offered as shortcuts), and reads what it would install before anything is copied: the files are downloaded at a commit into a temporary folder and a scan states the facts (the commands the texts tell the agent to run, the network calls and their hosts, the writes outside the folder, the reads of secrets, the declared hooks and MCP servers, the carried scripts) with three words, nothing to report, worth a read, to check before installing. An install writes the skill into `~/.thinnytt/skills/<name>/` and links it into Claude Code, ZCode or Hermes as you choose; a plugin lands in `~/.thinnytt/plugins/<marketplace>/<plugin>/`, its skills join the base, its hooks and MCP servers are shown and never loaded unless you switch "Load in the Claude Code sessions". A path that already exists is never replaced, and "Remove" takes what ThinnyTT wrote alone. Ask the assistant: "find a skill for X and install it" searches, reads and proposes the install for your yes.

**Steps:**
- [ ] Tests RED; the helpers, the view, the pane, the api, the column, the words, the rules of `console.css`; GREEN; `bun test --cwd packages/ui --timeout 20000 ./tests/settings-pages.test.tsx ./tests/settings-panel.test.tsx ./tests/settings-nav.test.tsx ./tests/design-system.test.ts` and `bun run typecheck`
- [ ] Commit: `feat(ui): la page Marketplace des réglages` (explicit paths, never pushed)
- [ ] Add the README paragraph; check `/usr/bin/grep -c $'\xe2\x80\x94' README.md` still answers 0 and that no U+2019 crossed the words.
- [ ] Commit: `docs: le marketplace dans le README` (explicit paths, never pushed)

## Verification of the whole plan

1. `bun run typecheck`; the suites of the three packages on a clean export of the head (`bash /Users/anthonybailly/Projects/.sdd-work/export.sh <commit> <folder>`, then `bash /Users/anthonybailly/Projects/.sdd-work/run-suite.sh <folder> <output file>`), as plans 2 and 3 did. Never a work folder under `/private/tmp` (emptied twice by the Disk Cleaner of the owner).
2. The eight tests of the installed bundle, by absolute path (`bun test --timeout 120000 /Users/anthonybailly/Projects/ThinnyTT/tests/e2e-bundle.test.ts`), after the bundle is built from the export (`bash /Users/anthonybailly/Projects/.sdd-work/build.sh <folder of the export> <log file>`). No test of the bundle asks the network: the marketplace routes are absent from its assertions, the skill base of ten sources is untouched by the extra sources when no store exists.
3. A rehearsal on a copy of his base in a false home (`~/.claude`, `~/.zcode` and `~/.hermes` of the false home built with synthetic files, the stores of his agents never written), a trial daemon built from the source on its own port with a fake `fetchImpl` answering recorded bodies (a fixture of a search of skills.sh and of a manifest, recorded once by hand under `/Users/anthonybailly/Projects/.sdd-work/marketplace-fixtures/`, never the real network during the test): one search answered by the recording; one read (the files listed, the scan shown); one install of a skill with the three targets; the three links of the false home read and resolving to the store; the base listing the source `user` with the skill; one install of a plugin of a recorded manifest, its skills in the base as `plugin:...`; the switch on, a turn recorded with `--plugin-dir`; one removal, the files and the links gone, a foreign file kept. In the headless Chrome of the controller and its driver (`bun /Users/anthonybailly/Projects/.sdd-work/cdp.ts`), the page Marketplace: the search, the scan of the read, the install, the installed and their actions.
4. The proof on his machine with the real network that one search and one install at a commit work: the same trial daemon, its `fetchImpl` left real, its `HOME` pointed at a false home so nothing of his account is written; a search on skills.sh for a skill of a public repository; « Lire et vérifier »: the files listed and read (the scan shown) before any copy; then the install into the false home with the targets Claude Code and ZCode; the two links of the false home verified resolving to the store; his real home compared before and after (the same listing of `~/.thinnytt`, `~/.claude/skills`, `~/.zcode/skills`, `~/.hermes/skills`: nothing added).
5. The sheet before and after, shown in the chat and opened in his browser, as the rounds before; kept on disk under `packages/ui/.impeccable/review/marketplace/before-after/` and not committed (the folder is ignored by git since 2026-12-21).
6. `/usr/bin/grep -rc $'\xe2\x80\x94' packages/daemon/src/marketplace.ts packages/daemon/src/marketplace-scan.ts packages/daemon/src/claude-plugins.ts packages/ui/src/components/settings/MarketplacePane.tsx` answers only zeros; the same on the tests of the plan.
7. The deployment when no session of the daemon runs nor waits, a backup of the bundle in `dist/backup/`, then commit, push and a pull request into `main` (the controller commits this plan file with its pull request).
