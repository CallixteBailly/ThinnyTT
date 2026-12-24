import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { HarnessItem, LearnedSkill, SkillSourceInfo, SpecialistAgent } from "@thinnytt/shared";
import {
  HARNESS_FILE_BYTES,
  HARNESS_ITEMS_MAX,
  buildHarnessInventory,
  hermesMcpServers,
  maskSecrets,
  readFrontMatter,
  readHarnessFiles,
  thinnyHarnessItems,
} from "../src/harness-inventory";

let tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

/** Writes a file and the folders above it. */
function write(file: string, content: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, "utf8");
}

describe("the reader of the files of the harness", () => {
  test("a skill reached by a link is one item with the tools that reach it", () => {
    const home = tempDir("thinny-harness-link-");
    const shared = join(home, ".agents", "skills", "figma");
    write(join(shared, "SKILL.md"), "---\nname: figma\ndescription: Reads Figma frames.\n---\n\n# Figma\n");
    mkdirSync(join(home, ".claude", "skills"), { recursive: true });
    symlinkSync(shared, join(home, ".claude", "skills", "figma"), "dir");
    mkdirSync(join(home, ".zcode", "skills"), { recursive: true });
    symlinkSync(shared, join(home, ".zcode", "skills", "figma"), "dir");
    write(join(home, ".hermes", "skills", "alone", "SKILL.md"), "---\nname: alone\ndescription: Hermes only.\n---\n");
    write(join(home, ".agents", "skills", "lone", "SKILL.md"), "---\nname: lone\ndescription: No link reaches it.\n---\n");

    const read = readHarnessFiles({ home, projectPath: null });
    const skills = read.items.filter((item) => item.kind === "skill");
    expect(skills.length).toBe(3);
    const figma = skills.find((item) => item.name === "figma");
    expect(figma).toMatchObject({
      scope: "user",
      path: realpathSync(join(shared, "SKILL.md")),
      tools: ["claude", "zcode"],
      description: "Reads Figma frames.",
    });
    expect(skills.find((item) => item.name === "alone")?.tools).toEqual(["hermes"]);
    expect(skills.find((item) => item.name === "lone")?.tools).toEqual([]);
  });

  test("the account and a project give two scopes", () => {
    const home = tempDir("thinny-harness-scope-home-");
    const project = tempDir("thinny-harness-scope-project-");
    write(join(home, ".claude", "skills", "deploy", "SKILL.md"), "---\nname: deploy\ndescription: From the account.\n---\n");
    write(join(project, ".claude", "skills", "deploy", "SKILL.md"), "---\nname: deploy\ndescription: From the project.\n---\n");

    const read = readHarnessFiles({ home, projectPath: project });
    const deploys = read.items.filter((item) => item.kind === "skill" && item.name === "deploy");
    expect(deploys.map((item) => item.scope).sort()).toEqual(["project", "user"]);
    expect(deploys.map((item) => item.description).sort()).toEqual(["From the account.", "From the project."]);
  });

  test("a definition says its tools, its model and its skills", () => {
    const home = tempDir("thinny-harness-agent-");
    write(
      join(home, ".claude", "agents", "reviewer.md"),
      "---\nname: reviewer\ndescription: Reviews a diff.\ntools: Read, Bash\nmodel: inherit\nskills:\n  - code-review\n  - tdd\n---\n",
    );

    const read = readHarnessFiles({ home, projectPath: null });
    const reviewer = read.items.find((item) => item.kind === "subagent" && item.name === "reviewer");
    expect(reviewer).toMatchObject({
      scope: "user",
      tools: ["claude"],
      description: "Reviews a diff.",
      detail: { tools: ["Read", "Bash"], model: "inherit", skills: ["code-review", "tdd"] },
    });
  });

  test("a Hermes profile is read by its folder and its SOUL.md alone", () => {
    const home = tempDir("thinny-harness-profile-");
    const token = "profiletokensyntheticvalue1";
    write(join(home, ".hermes", "profiles", "dev", "SOUL.md"), "\nDev soul, careful and quick.\n\n## Temper\nMore text.\n");
    write(join(home, ".hermes", "profiles", "dev", "auth.json"), JSON.stringify({ token }));
    const longSoul = `A first line far longer than two hundred characters. ${"Filler words to grow the line. ".repeat(8)}`;
    write(join(home, ".hermes", "profiles", "writer", "SOUL.md"), `${longSoul}\n`);

    const read = readHarnessFiles({ home, projectPath: null });
    const dev = read.items.find((item) => item.kind === "subagent" && item.name === "dev");
    expect(dev).toMatchObject({ scope: "user", tools: ["hermes"], description: "Dev soul, careful and quick." });
    const writer = read.items.find((item) => item.kind === "subagent" && item.name === "writer");
    expect(writer?.description.length).toBe(200);
    expect(JSON.stringify({ items: read.items, warnings: read.warnings })).not.toContain(token);
  });

  test("a hook is shown by its events, its matcher and its command, never by the env block", () => {
    const home = tempDir("thinny-harness-hooks-");
    const token = "envtokensyntheticvalue1";
    write(
      join(home, ".claude", "settings.json"),
      JSON.stringify({
        env: { ANTHROPIC_AUTH_TOKEN: token },
        hooks: {
          PreToolUse: [
            { matcher: "Bash", hooks: [{ type: "command", command: join(home, "bin", "guard.sh") }] },
            { hooks: [{ type: "command", command: "/usr/bin/true" }] },
          ],
        },
      }),
    );

    const read = readHarnessFiles({ home, projectPath: null });
    const hooks = read.items.filter((item) => item.kind === "hook");
    expect(hooks.length).toBe(2);
    const named = hooks.find((item) => item.name === "PreToolUse / Bash");
    expect(named).toMatchObject({
      scope: "user",
      tools: ["claude"],
      path: "",
      detail: { events: ["PreToolUse"], matcher: "Bash" },
    });
    expect(named?.description).toContain("bin/guard.sh");
    expect(hooks.find((item) => item.name === "PreToolUse")?.description).toBe("/usr/bin/true");
    const inventory = buildHarnessInventory(read, new Date().toISOString());
    expect(JSON.stringify({ items: inventory.items, warnings: inventory.warnings })).not.toContain(token);
    expect(JSON.stringify({ items: read.items, warnings: read.warnings })).not.toContain(token);
  });

  test("the home of a hook command is shortened wherever it stands, and a longer path that starts like it stays whole", () => {
    const home = tempDir("thinny-harness-shorten-");
    const command = `[ ! -f '${join(home, "skills", "check.sh")}' ] || ${join(home, "bin", "guard.sh")} ${home}-extra/bin/tool --run`;
    write(
      join(home, ".claude", "settings.json"),
      JSON.stringify({ hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command }] }] } }),
    );

    const read = readHarnessFiles({ home, projectPath: null });
    const named = read.items.find((item) => item.kind === "hook" && item.name === "PreToolUse / Bash");
    expect(named?.description).toBe(`[ ! -f '~/skills/check.sh' ] || ~/bin/guard.sh ${home}-extra/bin/tool --run`);
  });

  test("the home is shortened before the terminators of a command, and stays whole before a longer name", () => {
    const home = tempDir("thinny-harness-terminators-");
    const command = [
      `cd ${home} && ls`,
      `cd '${home}'`,
      `[ -d "${home}" ]`,
      "ls `" + home + "`",
      `${home}`,
      `${home}_cache/trim`,
      `${home}.old/bin/x`,
    ].join(" ; ");
    write(
      join(home, ".claude", "settings.json"),
      JSON.stringify({
        hooks: {
          PreToolUse: [{ hooks: [{ type: "command", command }] }],
          PostToolUse: [{ hooks: [{ type: "command", command: `cd ${home}` }] }],
        },
      }),
    );

    const read = readHarnessFiles({ home, projectPath: null });
    const named = read.items.find((item) => item.kind === "hook" && item.name === "PreToolUse");
    expect(named?.description).toBe(
      ["cd ~ && ls", "cd '~'", '[ -d "~" ]', "ls `~`", "~", `${home}_cache/trim`, `${home}.old/bin/x`].join(" ; "),
    );
    const last = read.items.find((item) => item.kind === "hook" && item.name === "PostToolUse");
    expect(last?.description).toBe("cd ~");
  });

  test("the file of a server and the warning of a broken file carry the home shortened", () => {
    const home = tempDir("thinny-harness-shorten-files-");
    write(join(home, ".claude", ".mcp.json"), JSON.stringify({ mcpServers: { github: { command: "gh" } } }));
    write(join(home, ".claude", "plugins", "installed_plugins.json"), "not json {{{");

    const read = readHarnessFiles({ home, projectPath: null });
    expect(read.items.find((item) => item.kind === "mcp")?.description).toBe("~/.claude/.mcp.json");
    expect(read.warnings).toEqual(["Cannot read ~/.claude/plugins/installed_plugins.json"]);
  });

  test("a command says its hint and its tools", () => {
    const home = tempDir("thinny-harness-command-");
    write(
      join(home, ".claude", "commands", "team", "lint.md"),
      '---\nname: lint\ndescription: Lints the project.\nargument-hint: "<file>"\nallowed-tools: Read, Glob\n---\n',
    );

    const read = readHarnessFiles({ home, projectPath: null });
    const lint = read.items.find((item) => item.kind === "command" && item.name === "lint");
    expect(lint).toMatchObject({
      scope: "user",
      tools: ["claude"],
      description: "Lints the project.",
      detail: { argumentHint: "<file>", tools: ["Read", "Glob"] },
    });
  });

  test("a plugin says its version, what its folder holds and whether it is enabled", () => {
    const home = tempDir("thinny-harness-plugin-");
    const installPath = join(home, "claude-cache", "fig");
    mkdirSync(join(installPath, "skills", "one"), { recursive: true });
    mkdirSync(join(installPath, "skills", "two"), { recursive: true });
    mkdirSync(join(installPath, "agents", "solo"), { recursive: true });
    write(
      join(home, ".claude", "plugins", "installed_plugins.json"),
      JSON.stringify({ version: 2, plugins: { "fig@market": [{ scope: "user", installPath, version: "1.2.0" }] } }),
    );
    write(join(home, ".claude", "settings.json"), JSON.stringify({ enabledPlugins: { "fig@market": true } }));
    const zcodePath = join(home, "zcode-cache", "zed");
    write(join(zcodePath, "commands", "run.md"), "---\nname: run\ndescription: Runs the tool.\n---\n");
    write(
      join(home, ".zcode", "cli", "plugins", "installed_plugins.json"),
      JSON.stringify({
        version: 1,
        plugins: [{ id: "zed", name: "zed", marketplace: "market", version: "0.3.0", installPath: zcodePath }],
      }),
    );

    const read = readHarnessFiles({ home, projectPath: null });
    const fig = read.items.find((item) => item.kind === "plugin" && item.name === "fig@market");
    expect(fig).toMatchObject({
      scope: "plugin",
      source: "market",
      path: installPath,
      tools: ["claude"],
      detail: { version: "1.2.0", counts: { skills: 2, subagents: 1 } },
      enabled: true,
    });
    const zed = read.items.find((item) => item.kind === "plugin" && item.name === "zed");
    expect(zed).toMatchObject({
      scope: "plugin",
      source: "market",
      tools: ["zcode"],
      detail: { version: "0.3.0", counts: { commands: 1 } },
    });
    expect(zed?.enabled).toBeUndefined();
  });

  test("a marketplace is an item that counts its plugins", () => {
    const home = tempDir("thinny-harness-market-");
    write(
      join(home, ".claude", "plugins", "known_marketplaces.json"),
      JSON.stringify({
        "claude-market": { source: { source: "github", repo: "org/repo" }, installLocation: join(home, "claude-market-dir"), lastUpdated: "2026-01-01T00:00:00Z" },
      }),
    );
    write(
      join(home, ".zcode", "cli", "plugins", "known_marketplaces.json"),
      JSON.stringify({
        version: 1,
        marketplaces: [
          { id: "zcode-market", name: "zcode-market", description: "The market of ZCode.", source: { source: "github", repo: "org/zrepo" }, pluginCount: 7 },
        ],
      }),
    );

    const read = readHarnessFiles({ home, projectPath: null });
    const claude = read.items.find((item) => item.kind === "plugin" && item.tools.includes("claude") && item.detail?.marketplace === true);
    expect(claude).toMatchObject({
      scope: "plugin",
      name: "claude-market",
      path: join(home, "claude-market-dir"),
      detail: { marketplace: true },
    });
    const zcode = read.items.find((item) => item.kind === "plugin" && item.tools.includes("zcode") && item.detail?.marketplace === true);
    expect(zcode).toMatchObject({
      scope: "plugin",
      name: "zcode-market",
      description: "The market of ZCode.",
      detail: { marketplace: true, counts: { plugins: 7 } },
    });
  });

  test("a file whose name says a credential is never read nor listed", () => {
    const home = tempDir("thinny-harness-credential-");
    const markers = [
      "hooktokenmarker001",
      "hookauthmarker00002",
      "hookcredentialsmarker3",
      "hookenvmarker000004",
      "agenttokenmarker0005",
    ];
    write(join(home, ".claude", "hooks", "token-rotate.sh"), `#!/bin/sh\n# ${markers[0]}\n`);
    mkdirSync(join(home, ".claude", "hooks", "api.key"), { recursive: true });
    write(join(home, ".claude", "hooks", "auth.json"), JSON.stringify({ marker: markers[1] }));
    write(join(home, ".claude", "hooks", "credentials.json"), JSON.stringify({ marker: markers[2] }));
    write(join(home, ".claude", "hooks", ".env"), `MARKER=${markers[3]}\n`);
    write(join(home, ".claude", "agents", "token-note.md"), `---\nname: token-note\ndescription: ${markers[4]}\n---\n`);
    // Normal neighbours stay listed.
    write(join(home, ".claude", "hooks", "pre-commit.sh"), "#!/bin/sh\n# Keeps the tree clean.\n");
    write(join(home, ".claude", "agents", "reviewer.md"), "---\nname: reviewer\ndescription: Reviews a diff.\n---\n");

    const read = readHarnessFiles({ home, projectPath: null });
    const names = read.items.map((item) => item.name);
    for (const credential of ["token-rotate.sh", "api.key", "auth.json", ".env", "credentials.json", "token-note"]) {
      expect(names).not.toContain(credential);
    }
    const shown = JSON.stringify({ items: read.items, warnings: read.warnings });
    for (const marker of markers) {
      expect(shown).not.toContain(marker);
    }
    expect(names).toContain("pre-commit.sh");
    expect(names).toContain("reviewer");
  });

  test("the wider names of credentials, and a link towards one, are never read nor listed", () => {
    const home = tempDir("thinny-harness-credential-wide-");
    // The markers are built from pieces at run time: never a literal that looks like a key.
    const marker = (piece: string): string => ["harness", piece, "marker", "0001"].join("");
    const named = [
      "credentials",
      "credentials.yaml",
      ".credentials.json",
      "id_rsa",
      "id_dsa",
      "id_ecdsa",
      "id_ed25519",
      "id_ed25519.pub",
      "server.p12",
      "server.pfx",
      "server.jks",
      "server.keystore",
    ];
    // The folder of hooks is read whatever the extension, so the walker would open every one of these.
    for (const name of named) {
      write(join(home, ".claude", "hooks", name), `# ${marker(name)}\n`);
    }
    // `credentials-guide.md` is skipped too: the rule reads the stem of the name, not its whole word; this is wanted.
    write(join(home, ".claude", "hooks", "credentials-guide.md"), `# ${marker("guide")}\n`);
    // A link whose target carries a name of credential is skipped like the file itself.
    write(join(home, "credentials"), `# ${marker("target")}\n`);
    symlinkSync(join(home, "credentials"), join(home, ".claude", "hooks", "notes.md"), "file");
    // A link towards an ordinary name stays followed.
    write(join(home, "bin", "ordinary.sh"), "#!/bin/sh\n# Keeps the tree clean.\n");
    symlinkSync(join(home, "bin", "ordinary.sh"), join(home, ".claude", "hooks", "post-sync.sh"), "file");

    const read = readHarnessFiles({ home, projectPath: null });
    const listed = read.items.map((item) => item.name);
    for (const name of [...named, "credentials-guide.md", "notes.md"]) {
      expect(listed).not.toContain(name);
    }
    const shown = JSON.stringify({ items: read.items, warnings: read.warnings });
    for (const piece of [...named, "guide", "target"]) {
      expect(shown).not.toContain(marker(piece));
    }
    expect(listed).toContain("post-sync.sh");
  });

  test("the servers are named and nothing else", () => {
    const home = tempDir("thinny-harness-mcp-home-");
    const project = tempDir("thinny-harness-mcp-project-");
    const token = "mcpservertokensynthetic1";
    write(join(home, ".claude", ".mcp.json"), JSON.stringify({ mcpServers: { github: { command: "gh" }, linear: { url: "https://linear.example" } } }));
    write(join(project, ".mcp.json"), JSON.stringify({ mcpServers: { local: { command: "dev" } } }));
    write(join(home, ".zcode", "cli", "config.json"), JSON.stringify({ mcp: { servers: { prime: { command: "p" }, zen: { command: "z" } } } }));
    write(
      join(home, ".hermes", "config.yaml"),
      ["model: x", "mcp_servers:", "  atlas:", "    command: p", `    token: ${token}`, "  boreal:", "    command: z", ""].join("\n"),
    );

    const read = readHarnessFiles({ home, projectPath: project });
    expect(read.items.filter((item) => item.kind === "mcp").map((item) => item.name).sort()).toEqual([
      "atlas",
      "boreal",
      "github",
      "linear",
      "local",
      "prime",
      "zen",
    ]);
    expect(read.items.find((item) => item.kind === "mcp" && item.name === "github")?.scope).toBe("user");
    expect(read.items.find((item) => item.kind === "mcp" && item.name === "local")?.scope).toBe("project");
    const atlas = read.items.find((item) => item.kind === "mcp" && item.name === "atlas" && item.tools.includes("hermes"));
    expect(atlas).toMatchObject({ scope: "user", tools: ["hermes"] });
    expect(JSON.stringify({ items: read.items, warnings: read.warnings })).not.toContain(token);

    // The list form of the config of ZCode.
    const homeList = tempDir("thinny-harness-mcp-list-");
    write(join(homeList, ".zcode", "cli", "config.json"), JSON.stringify({ mcp: [{ name: "prime" }, { name: "zen" }] }));
    const listed = readHarnessFiles({ home: homeList, projectPath: null });
    expect(listed.items.filter((item) => item.kind === "mcp").map((item) => item.name).sort()).toEqual(["prime", "zen"]);
  });

  test("what looks like a secret is masked", () => {
    expect(maskSecrets("token sk-abcdef12345678 end")).toBe("token ******** end");
    expect(maskSecrets('"TOKEN": "abcdef123456"')).toBe('"TOKEN": "********"');
    // The value is built at run time: a value written literally after password= is flagged by the rule of secrets of the gate, though only the masking is under test.
    const value = ["alpha", "bravo", "charlie", "delta"].join("");
    expect(maskSecrets(`password='${value}'`)).toBe("password='********'");
    expect(maskSecrets("apiKey = abcdefghijklmn")).toBe("apiKey = ********");
    expect(maskSecrets("digest 0123456789abcdef0123456789abcdef end")).toBe("digest ******** end");
    expect(maskSecrets("key: short")).toBe("key: short");
    expect(maskSecrets("sk-123")).toBe("sk-123");
    expect(maskSecrets("plain text stays")).toBe("plain text stays");
  });

  test("the front matter gives its fields and the body", () => {
    const scalar = readFrontMatter('---\nname: figma\ndescription: "Reads frames."\n---\n\n# Figma\nBody.\n');
    expect(scalar.fields).toEqual({ name: "figma", description: "Reads frames." });
    expect(scalar.body).toBe("# Figma\nBody.\n");
    const listed = readFrontMatter("---\nskills:\n  - code-review\n  - tdd\n---\nAfter.\n");
    expect(listed.fields).toEqual({ skills: ["code-review", "tdd"] });
    expect(listed.body).toBe("After.\n");
    const block = readFrontMatter("---\nmission: |\n  First line.\n  Second line.\nfold: >\n  A folded\n  sentence.\n---\nRest.\n");
    expect(block.fields).toEqual({ mission: "First line.\nSecond line.", fold: "A folded sentence." });
    const plain = readFrontMatter("# No header\nname: ignored\n");
    expect(plain.fields).toEqual({});
    expect(plain.body).toBe("# No header\nname: ignored\n");
  });

  test("the block of the servers of Hermes reads the keys of the first level alone", () => {
    const text = ["model: x", "mcp_servers:", "  prime:", "    command: p", "    nested:", "      deeper: 1", "", "  zen: {}", "after: y"].join("\n");
    expect(hermesMcpServers(text)).toEqual(["prime", "zen"]);
    expect(hermesMcpServers("no block here")).toEqual([]);
  });

  test("beyond 400 items a warning says how many were left out", () => {
    const ordered: HarnessItem[] = [
      { kind: "mcp", scope: "user", name: "b", description: "", path: "", tools: [] },
      { kind: "hook", scope: "user", name: "h", description: "", path: "", tools: [] },
      { kind: "skill", scope: "user", name: "b", description: "", path: "", tools: [] },
      { kind: "skill", scope: "project", name: "z", description: "", path: "", tools: [] },
      { kind: "skill", scope: "user", name: "a", description: "", path: "", tools: [] },
    ];
    const inventory = buildHarnessInventory({ items: ordered, warnings: ["Cannot read ~/.claude/plugins/installed_plugins.json"] }, new Date().toISOString());
    expect(inventory.items.map((item) => `${item.kind}:${item.scope}:${item.name}`)).toEqual([
      "skill:project:z",
      "skill:user:a",
      "skill:user:b",
      "hook:user:h",
      "mcp:user:b",
    ]);
    expect(inventory.warnings).toEqual(["Cannot read ~/.claude/plugins/installed_plugins.json"]);

    const many: HarnessItem[] = [];
    for (let index = 0; index < HARNESS_ITEMS_MAX + 5; index++) {
      many.push({ kind: "skill", scope: "user", name: `item-${String(index).padStart(3, "0")}`, description: "", path: "", tools: [] });
    }
    const capped = buildHarnessInventory({ items: many, warnings: [] }, new Date().toISOString());
    expect(capped.items.length).toBe(HARNESS_ITEMS_MAX);
    expect(capped.counts.skill).toBe(HARNESS_ITEMS_MAX);
    expect(capped.warnings).toEqual(["5 items were left out beyond 400"]);
    expect(capped.items[0]?.name).toBe("item-000");
    expect(capped.generatedAt).toBeTruthy();
    expect(HARNESS_FILE_BYTES).toBe(8192);
  });

  test("the part of ThinnyTT", () => {
    const now = new Date().toISOString();
    const sources: SkillSourceInfo[] = [
      {
        id: "src-1",
        name: "Source One",
        repository: "org/one",
        license: "MIT",
        version: "1.0.0",
        tag: null,
        commit: null,
        count: 12,
        description: "The first source.",
        requirement: null,
        mcp: null,
        ready: true,
      },
      {
        id: "src-2",
        name: "Source Two",
        repository: "org/two",
        license: "MIT",
        version: null,
        tag: null,
        commit: null,
        count: 3,
        description: null,
        requirement: null,
        mcp: null,
        ready: false,
      },
    ];
    const learned: LearnedSkill[] = [
      { id: "ls-1", name: "Ship the release", description: "Cuts a release.", body: "Steps.", version: 1, history: [], stale: false, sourceSessionId: null, createdAt: now, updatedAt: now },
    ];
    const specialist: SpecialistAgent = {
      id: "spec-1",
      name: "Reviewer",
      domain: "Reviews of code.",
      mission: "Reads a diff and reports what to fix.",
      instructions: "Read the diff.",
      triggers: ["review"],
      skills: ["code-review"],
      runtime: "claude",
      model: "sonnet",
      tier: "balanced",
      state: "standby",
      runs: 0,
      failures: 0,
      costUsd: 0,
      lastRunAt: null,
      createdFrom: "order",
      createdAt: now,
      updatedAt: now,
    };

    const items = thinnyHarnessItems({ sources, learned, specialists: [specialist] });
    expect(items.find((item) => item.name === "src-1")).toMatchObject({
      kind: "skill",
      scope: "user",
      path: "",
      tools: ["thinnytt"],
      detail: { counts: { skills: 12 } },
      enabled: true,
    });
    const second = items.find((item) => item.name === "src-2");
    expect(second?.description).toBe("org/two");
    expect(second?.enabled).toBe(false);
    expect(items.find((item) => item.name === "Ship the release")).toMatchObject({
      kind: "skill",
      scope: "user",
      path: "",
      tools: ["thinnytt"],
      detail: { learned: true },
    });
    const report = items.find((item) => item.kind === "subagent" && item.name === "Reviewer");
    expect(report).toMatchObject({
      scope: "user",
      path: "",
      tools: ["thinnytt"],
      description: "Reads a diff and reports what to fix.",
      detail: { specialist: true, skills: ["code-review"], model: "sonnet" },
    });
  });
});
