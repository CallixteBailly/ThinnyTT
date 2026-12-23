import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HarnessInventory } from "@thinnytt/shared";
import { startQuietServer, type QuietServer } from "./support/quietServer";

/** A marker the env block of a file of settings holds: nothing of an env ever crosses an answer. */
const ENV_MARKER = "thinny-test-env-marker";

let server: QuietServer | null = null;
let home = "";
/** The value of HOME the process held before a test: it comes back whatever happened. */
let homeBefore = "";

afterEach(async () => {
  if (server) {
    await server.stop();
    server = null;
  }
  if (home) {
    rmSync(home, { recursive: true, force: true });
    home = "";
  }
  if (homeBefore) {
    process.env.HOME = homeBefore;
    homeBefore = "";
  }
});

/**
 * A daemon whose reading of the home sees a folder made for the test: a skill of the account
 * under Claude Code, a file of settings holding an env (never walked) and a hook, the config of
 * Hermes naming one server, a plugin of Hermes, and a file outside every root. HOME is set before
 * the server starts: the reading takes the home at each ask, and the process reads it back after.
 */
async function build(): Promise<QuietServer> {
  home = mkdtempSync(join(tmpdir(), "thinny-harness-home-"));
  mkdirSync(join(home, ".claude", "skills", "home-skill"), { recursive: true });
  writeFileSync(
    join(home, ".claude", "skills", "home-skill", "SKILL.md"),
    "---\nname: home-skill\ndescription: A skill of the account\n---\n\nNever use the key sk-zzztestkey0123456789.\n",
  );
  writeFileSync(
    join(home, ".claude", "settings.json"),
    JSON.stringify({
      env: { THINNY_TEST_SECRET: ENV_MARKER },
      hooks: {
        PostToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "/bin/echo hook-from-settings" }] }],
      },
    }),
  );
  mkdirSync(join(home, ".hermes"), { recursive: true });
  writeFileSync(join(home, ".hermes", "config.yaml"), "mcp_servers:\n  server-of-test:\n    command: /bin/echo\n");
  mkdirSync(join(home, ".hermes", "plugins", "testplugin"), { recursive: true });
  writeFileSync(join(home, "outsider.md"), "Not listed anywhere.\n");

  // The base of skills of ThinnyTT: two sources, one skill each.
  const base = mkdtempSync(join(tmpdir(), "thinny-harness-base-"));
  for (const source of ["alpha", "beta"]) {
    mkdirSync(join(base, source, `${source}-skill`), { recursive: true });
    writeFileSync(
      join(base, source, "SOURCE.json"),
      JSON.stringify({ id: source, name: source, repository: `https://example.com/${source}` }),
    );
    writeFileSync(
      join(base, source, `${source}-skill`, "SKILL.md"),
      `---\nname: ${source}-skill\ndescription: A skill of the source ${source}\n---\n\n# ${source}\n`,
    );
  }

  homeBefore = process.env.HOME ?? "";
  process.env.HOME = home;
  server = await startQuietServer({ skillBaseDir: base });
  return server;
}

describe("The routes of the inventory", () => {
  test("the inventory answers the account and a project, with the part of ThinnyTT", async () => {
    const quiet = await build();
    // One learned skill and one specialist in the base of ThinnyTT.
    quiet.db.upsertLearnedSkill({ name: "deploy-notes", description: "How the deploys are noted", body: "Note every deploy." });
    quiet.db.createSpecialist({
      slug: "deploys",
      name: "Deploys",
      domain: "Deploiement",
      triggers: ["deploy"],
      skills: [],
      runtime: null,
      model: "",
      tier: "fast",
      createdFrom: "",
    });
    const { record, path } = quiet.project("gamma");
    mkdirSync(join(path, ".claude", "skills", "proj-skill"), { recursive: true });
    writeFileSync(join(path, ".claude", "skills", "proj-skill", "SKILL.md"), "---\nname: proj-skill\ndescription: A skill of the folder\n---\n\n# Proj\n");

    const account = (await (await quiet.call("GET", "/api/harness")).json()) as { inventory: HarnessInventory };
    // The part of ThinnyTT: two sources of the base, the learned skill, the specialist.
    const thinny = account.inventory.items.filter((item) => item.tools.includes("thinnytt"));
    expect(thinny.map((item) => item.name).sort()).toEqual(["Deploys", "alpha", "beta", "deploy-notes"].sort());
    for (const item of thinny) expect(item.tools).toEqual(["thinnytt"]);
    const source = thinny.find((item) => item.name === "alpha");
    expect(source?.kind).toBe("skill");
    expect(source?.detail?.counts?.skills).toBe(1);
    expect(source?.enabled).toBe(true);
    expect(thinny.find((item) => item.name === "deploy-notes")?.detail?.learned).toBe(true);
    expect(thinny.find((item) => item.name === "Deploys")?.detail?.specialist).toBe(true);
    // What the home holds too: the skill of the account, the hook of the settings, the server of Hermes.
    const homeSkill = account.inventory.items.find((item) => item.name === "home-skill");
    expect(homeSkill?.scope).toBe("user");
    expect(homeSkill?.tools).toEqual(["claude"]);
    expect(account.inventory.items.some((item) => item.kind === "hook" && item.path === "")).toBe(true);
    expect(account.inventory.items.find((item) => item.kind === "mcp")?.name).toBe("server-of-test");
    expect(account.inventory.items.find((item) => item.kind === "plugin" && item.name === "testplugin")).toBeTruthy();
    // Nothing of the env block ever crosses an answer.
    expect(JSON.stringify(account)).not.toContain(ENV_MARKER);

    // With a project: its skills come with the scope of the folder, and the account is in the answer too.
    const withProject = (await (await quiet.call("GET", `/api/harness?project=${record.id}`)).json()) as { inventory: HarnessInventory };
    const projSkill = withProject.inventory.items.find((item) => item.name === "proj-skill");
    expect(projSkill?.scope).toBe("project");
    expect(projSkill?.tools).toEqual(["claude"]);
    expect(withProject.inventory.items.some((item) => item.tools.includes("thinnytt"))).toBe(true);
    expect(withProject.inventory.items.find((item) => item.name === "home-skill")).toBeTruthy();
  });

  test("a reading is kept for a minute and read again on demand", async () => {
    const quiet = await build();
    const { record, path } = quiet.project("delta");
    mkdirSync(join(path, ".claude", "skills", "first-skill"), { recursive: true });
    writeFileSync(join(path, ".claude", "skills", "first-skill", "SKILL.md"), "---\nname: first-skill\ndescription: First\n---\n");

    const first = (await (await quiet.call("GET", `/api/harness?project=${record.id}`)).json()) as { inventory: HarnessInventory };
    expect(first.inventory.items.some((item) => item.name === "first-skill")).toBe(true);

    // A file written after the reading: the next ask within the minute answers what was read.
    mkdirSync(join(path, ".claude", "skills", "second-skill"), { recursive: true });
    writeFileSync(join(path, ".claude", "skills", "second-skill", "SKILL.md"), "---\nname: second-skill\ndescription: Second\n---\n");

    const held = (await (await quiet.call("GET", `/api/harness?project=${record.id}`)).json()) as { inventory: HarnessInventory };
    expect(held.inventory.items.some((item) => item.name === "second-skill")).toBe(false);
    expect(held.inventory.generatedAt).toBe(first.inventory.generatedAt);

    const refreshed = (await (await quiet.call("POST", `/api/harness/refresh?project=${record.id}`)).json()) as { inventory: HarnessInventory };
    expect(refreshed.inventory.items.some((item) => item.name === "second-skill")).toBe(true);
    expect(Date.parse(refreshed.inventory.generatedAt)).toBeGreaterThanOrEqual(Date.parse(first.inventory.generatedAt));

    // The reading on demand replaced the entry: the next ask serves it.
    const after = (await (await quiet.call("GET", `/api/harness?project=${record.id}`)).json()) as { inventory: HarnessInventory };
    expect(after.inventory.generatedAt).toBe(refreshed.inventory.generatedAt);
    expect(after.inventory.items.some((item) => item.name === "second-skill")).toBe(true);
  });

  test("an unknown project answers 404", async () => {
    const quiet = await build();
    for (const [method, path] of [
      ["GET", "/api/harness?project=missing"],
      ["POST", "/api/harness/refresh?project=missing"],
    ] as const) {
      const answer = await quiet.call(method, path);
      expect(answer.status).toBe(404);
      expect(((await answer.json()) as { error: string }).error).toBe("Project not found");
    }
  });

  test("a file answers only when the inventory lists it", async () => {
    const quiet = await build();
    const listed = (await (await quiet.call("GET", "/api/harness")).json()) as { inventory: HarnessInventory };
    const skill = listed.inventory.items.find((item) => item.name === "home-skill");
    expect(skill?.path).toBeTruthy();

    const file = await quiet.call("GET", `/api/harness/file?path=${encodeURIComponent(skill!.path)}`);
    expect(file.status).toBe(200);
    const body = (await file.json()) as { file: { path: string; content: string } };
    expect(body.file.content).toContain("********");
    expect(body.file.content).not.toContain("sk-zzztestkey");

    // A file of settings is never shown.
    const settings = join(home, ".claude", "settings.json");
    const refused = await quiet.call("GET", `/api/harness/file?path=${encodeURIComponent(settings)}`);
    expect(refused.status).toBe(404);
    expect(((await refused.json()) as { error: string }).error).toBe("File not in the inventory");

    // The config of Hermes: its server is listed, its file is not shown.
    const config = join(home, ".hermes", "config.yaml");
    const configAnswer = await quiet.call("GET", `/api/harness/file?path=${encodeURIComponent(config)}`);
    expect(configAnswer.status).toBe(404);
    expect(listed.inventory.items.some((item) => item.kind === "mcp" && item.name === "server-of-test")).toBe(true);

    // A relative path, a folder (a plugin holds one as its path), a file outside every root.
    expect((await quiet.call("GET", "/api/harness/file?path=.claude/settings.json")).status).toBe(404);
    const folder = listed.inventory.items.find((item) => item.kind === "plugin" && item.name === "testplugin");
    expect(folder?.path).toBeTruthy();
    expect((await quiet.call("GET", `/api/harness/file?path=${encodeURIComponent(folder!.path)}`)).status).toBe(404);
    expect((await quiet.call("GET", `/api/harness/file?path=${encodeURIComponent(join(home, "outsider.md"))}`)).status).toBe(404);
  });
});
