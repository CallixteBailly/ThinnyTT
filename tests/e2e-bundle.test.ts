import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
// A rehearsal build goes to a folder apart through THINNY_BUILD_DIR (the bundle in service is
// never touched): when the variable is set, the bundle under test is that one, and this file
// never reads dist/. By default the deployment bundle of dist/ is the one verified.
const REHEARSAL_DIR = process.env.THINNY_BUILD_DIR?.trim() ?? "";
const APP_BUNDLE = REHEARSAL_DIR ? join(REHEARSAL_DIR, "ThinnyTT.app") : join(ROOT, "dist", "ThinnyTT.app");
const DAEMON_BIN = join(APP_BUNDLE, "Contents", "Resources", "thinny-daemon");
const SHELL_BIN = join(APP_BUNDLE, "Contents", "MacOS", "ThinnyShell");
const UI_DIR = join(APP_BUNDLE, "Contents", "Resources", "ui");
const ICON_FILE = join(APP_BUNDLE, "Contents", "Resources", "AppIcon.icns");
const INFO_PLIST = join(APP_BUNDLE, "Contents", "Info.plist");

describe("ThinnyTT.app end-to-end bundle verification", () => {
  let tempDir = "";
  let daemonHome = "";
  let proc: ReturnType<typeof Bun.spawn> | null = null;
  let port = 47391;
  let testToken = "";
  let baseUrl = "";

  beforeAll(async () => {
    expect(existsSync(APP_BUNDLE)).toBe(true);
    expect(existsSync(DAEMON_BIN)).toBe(true);
    expect(existsSync(SHELL_BIN)).toBe(true);
    expect(existsSync(join(UI_DIR, "index.html"))).toBe(true);
    expect(existsSync(ICON_FILE)).toBe(true);
    expect(existsSync(INFO_PLIST)).toBe(true);

    tempDir = mkdtempSync(join(tmpdir(), "thinnytt-e2e-"));
    // The daemon under test gets a home of its own: everything it writes under a home (its page
    // of readiness, the glance the widget of the Mac reads) lands there, never in the home of
    // the one who runs the suite, where the daemon in service writes the same files.
    daemonHome = join(tempDir, "home");
    mkdirSync(daemonHome, { recursive: true });
    testToken = `e2e-${crypto.randomUUID()}`;
    const randBuf = new Uint16Array(1);
    crypto.getRandomValues(randBuf);
    port = 47400 + (randBuf[0]! % 500);
    baseUrl = `http://127.0.0.1:${port}`;

    // Started away from the repository: what the bundle does not carry cannot be found there.
    proc = Bun.spawn([DAEMON_BIN], {
      cwd: tempDir,
      env: {
        ...process.env,
        HOME: daemonHome,
        THINNY_PORT: String(port),
        THINNY_TOKEN: testToken,
        THINNY_DB_PATH: join(tempDir, "e2e.sqlite"),
        THINNY_WRITE_DAEMON_JSON: "false",
        THINNY_UI_DIR: UI_DIR,
        // Keys stay with this daemon: the bundle under test never reads the Keychain of the machine.
        THINNY_SECRETS_STORE: "memory",
      },
      stdout: "pipe",
      stderr: "pipe",
    });

    // The daemon listens only once its first discovery has gone through the transcripts of every
    // session that spawned children: a minute on a cold disk cache, so the wait here follows it.
    let healthy = false;
    for (let i = 0; i < 400; i += 1) {
      try {
        const res = await fetch(`${baseUrl}/health`);
        if (res.ok) {
          healthy = true;
          break;
        }
      } catch {
        // Still starting
      }
      await Bun.sleep(150);
    }
    expect(healthy).toBe(true);
    // The wait above lasts a minute: the hook is given more than that, whatever the timeout of the file.
  }, 120_000);

  afterAll(async () => {
    if (proc) {
      proc.kill("SIGTERM");
      await proc.exited;
      proc = null;
    }
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test("health endpoint detects the agents through the programs named in the settings", async () => {
    // The test does not suppose the machine of the owner: false programs are written in the
    // temporary folder and named in the settings, so the detection is proven on any Mac, with or
    // without Claude Code, ZCode or Hermes installed. The settings are put back at the end.
    const bin = join(tempDir, "bin");
    mkdirSync(bin, { recursive: true });
    const program = (name: string): string => {
      const path = join(bin, name);
      writeFileSync(path, "#!/bin/sh\necho 9.9.9-e2e\n");
      chmodSync(path, 0o755);
      return path;
    };
    const claude = program("claude-e2e");
    const node = program("node-e2e");
    const hermes = program("hermes-e2e");
    const zcode = join(bin, "zcode-e2e.cjs");
    writeFileSync(zcode, "// a false script of the agent\n");

    const headers = { Authorization: `Bearer ${testToken}`, "Content-Type": "application/json" };
    const patchBinaries = async (agentBinaries: Record<string, string>): Promise<Response> =>
      fetch(`${baseUrl}/api/settings`, { method: "PATCH", headers, body: JSON.stringify({ agentBinaries }) });
    const detected = async (): Promise<Map<string, { installed: boolean; version: string | null }>> => {
      const res = await fetch(`${baseUrl}/health`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        ok: boolean;
        agentsDetected: Array<{ agentType: string; installed: boolean; version: string | null }>;
      };
      expect(body.ok).toBe(true);
      return new Map(body.agentsDetected.map((a) => [a.agentType, { installed: a.installed, version: a.version }]));
    };

    const read = await fetch(`${baseUrl}/api/settings`, { headers });
    expect(read.status).toBe(200);
    const kept = ((await read.json()) as { settings: { agentBinaries: Record<string, string> } }).settings.agentBinaries;
    try {
      // The route reads the detection again when the programs of the agents change.
      expect((await patchBinaries({ claude, node, zcode, hermes })).status).toBe(200);
      const found = await detected();
      for (const agentType of ["claude", "zcode", "hermes"]) {
        expect(found.get(agentType)?.installed).toBe(true);
        expect(found.get(agentType)?.version).toContain("9.9.9");
      }
      // A program that is not there is said missing, and no version is read for it.
      expect((await patchBinaries({ hermes: join(bin, "gone") })).status).toBe(200);
      expect((await detected()).get("hermes")).toEqual({ installed: false, version: null });
    } finally {
      const restored = await patchBinaries(kept);
      expect(restored.status).toBe(200);
    }
  });

  test("serves bundled thinny-ui index.html and protects /api/* with Bearer auth", async () => {
    const uiRes = await fetch(`${baseUrl}/`);
    expect(uiRes.status).toBe(200);
    const html = await uiRes.text();
    expect(html).toContain("<title>ThinnyTT Control Plane</title>");

    const unauth = await fetch(`${baseUrl}/api/state`);
    expect(unauth.status).toBe(401);

    const auth = await fetch(`${baseUrl}/api/state`, {
      headers: { Authorization: `Bearer ${testToken}` },
    });
    expect(auth.status).toBe(200);
    const snapshot = (await auth.json()) as {
      sessions: unknown[];
      slimeState: { mood: string; activeSessionCount: number };
      settings: { language: string; voiceMode: string; assistantName: string; wakeWordEnabled: boolean; alwaysOnMicrophone: boolean };
    };
    expect(snapshot.slimeState).toBeDefined();
    expect(snapshot.settings.language).toBe("fr");
    expect(snapshot.settings.voiceMode).toBe("local");
    // The assistant keeps its default name and the wake word is on, but the microphone is not armed until asked.
    expect(snapshot.settings.assistantName).toBe("Thinny");
    expect(snapshot.settings.wakeWordEnabled).toBe(true);
    expect(snapshot.settings.alwaysOnMicrophone).toBe(false);

    // The standby of the wake word is a voice state of its own; a line sent with it is shown as is.
    const voiceHeaders = { Authorization: `Bearer ${testToken}`, "Content-Type": "application/json" };
    const standbyRes = await fetch(`${baseUrl}/api/voice/state`, {
      method: "POST",
      headers: voiceHeaders,
      body: JSON.stringify({ state: "standby", subtitle: "wake word test" }),
    });
    expect(standbyRes.status).toBe(200);
    const standbyBody = (await standbyRes.json()) as { slimeState: { mood: string; subtitle: string } };
    // Sessions found on this machine can take precedence over the standby; the voice ones cannot.
    expect(["standby", "needs_approval", "error", "working"]).toContain(standbyBody.slimeState.mood);
    expect(standbyBody.slimeState.subtitle).toBe("wake word test");
    const invalidRes = await fetch(`${baseUrl}/api/voice/state`, {
      method: "POST",
      headers: voiceHeaders,
      body: JSON.stringify({ state: "sleeping" }),
    });
    expect(invalidRes.status).toBe(400);
    // Back to idle for the tests that follow
    await fetch(`${baseUrl}/api/voice/state`, { method: "POST", headers: voiceHeaders, body: JSON.stringify({ state: "idle" }) });
  });

  test("The assistant responds in both French and English with dual text + speech output", async () => {
    const frRes = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${testToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text: "Quel est le statut des sessions ?", source: "voice", language: "fr" }),
    });
    expect(frRes.status).toBe(200);
    const frBody = (await frRes.json()) as {
      replyText: string;
      speechText: string;
      language: string;
    };
    expect(frBody.language).toBe("fr");
    expect(frBody.replyText.length).toBeGreaterThan(0);
    expect(frBody.speechText.length).toBeGreaterThan(0);

    const enRes = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${testToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text: "What is the current status?", source: "voice", language: "en" }),
    });
    expect(enRes.status).toBe(200);
    const enBody = (await enRes.json()) as {
      replyText: string;
      speechText: string;
      language: string;
    };
    expect(enBody.language).toBe("en");
    expect(enBody.replyText.length).toBeGreaterThan(0);
    expect(enBody.speechText.length).toBeGreaterThan(0);
  });

  test("session lifecycle: create -> visible in Slime -> close -> reopen -> archive", async () => {
    // The folder of the session is a folder of the test, never the checkout of the repository:
    // the daemon makes it a project, and since the configuration of a project by its folder it
    // links the skills of that project into the folder, which must stay out of the checkout.
    const createRes = await fetch(`${baseUrl}/api/sessions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${testToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        cwd: tempDir,
        agentType: "claude",
        title: "E2E Lifecycle Test",
      }),
    });
    expect(createRes.status).toBe(201);
    const { session } = (await createRes.json()) as { session: { id: string } };
    expect(session.id).toBeTruthy();

    // Visible in Slime when open
    let stateRes = await fetch(`${baseUrl}/api/state`, {
      headers: { Authorization: `Bearer ${testToken}` },
    });
    let state = (await stateRes.json()) as { slimeState: { activeSessions: Array<{ id: string }> } };
    expect(state.slimeState.activeSessions.some((s) => s.id === session.id)).toBe(true);

    // Close -> hidden from Slime
    const closeRes = await fetch(`${baseUrl}/api/sessions/${session.id}/close`, {
      method: "POST",
      headers: { Authorization: `Bearer ${testToken}` },
    });
    expect(closeRes.status).toBe(200);
    stateRes = await fetch(`${baseUrl}/api/state`, {
      headers: { Authorization: `Bearer ${testToken}` },
    });
    state = (await stateRes.json()) as { slimeState: { activeSessions: Array<{ id: string }> } };
    expect(state.slimeState.activeSessions.some((s) => s.id === session.id)).toBe(false);

    // Reopen -> back in Slime
    const reopenRes = await fetch(`${baseUrl}/api/sessions/${session.id}/reopen`, {
      method: "POST",
      headers: { Authorization: `Bearer ${testToken}` },
    });
    expect(reopenRes.status).toBe(200);
    stateRes = await fetch(`${baseUrl}/api/state`, {
      headers: { Authorization: `Bearer ${testToken}` },
    });
    state = (await stateRes.json()) as { slimeState: { activeSessions: Array<{ id: string }> } };
    expect(state.slimeState.activeSessions.some((s) => s.id === session.id)).toBe(true);

    // Archive -> hidden from Slime
    const archRes = await fetch(`${baseUrl}/api/sessions/${session.id}/archive`, {
      method: "POST",
      headers: { Authorization: `Bearer ${testToken}` },
    });
    expect(archRes.status).toBe(200);
    stateRes = await fetch(`${baseUrl}/api/state`, {
      headers: { Authorization: `Bearer ${testToken}` },
    });
    state = (await stateRes.json()) as { slimeState: { activeSessions: Array<{ id: string }> } };
    expect(state.slimeState.activeSessions.some((s) => s.id === session.id)).toBe(false);
  });

  // The daemon keeps to the home it was given: its page of readiness, and on a Mac the glance
  // the widget reads, are written under that home alone. A daemon of test that inherited the
  // home of the owner wrote both there, and the widget showed the sessions of the tests.
  test("the daemon under test writes under the home it was given", async () => {
    expect(daemonHome).not.toBe(process.env.HOME);
    const written = [join(daemonHome, ".thinnytt", "readiness.json")];
    if (process.platform === "darwin") {
      written.push(
        join(
          daemonHome,
          "Library",
          "Containers",
          "com.thinnytt.app.Widget",
          "Data",
          "Library",
          "Application Support",
          "ThinnyTT",
          "glance.json",
        ),
      );
    }
    // The writer lands a glance two seconds after a change at the latest: the wait follows it.
    for (let i = 0; i < 40 && written.some((file) => !existsSync(file)); i += 1) {
      await Bun.sleep(150);
    }
    for (const file of written) {
      expect(existsSync(file)).toBe(true);
    }
  });

  test("WebSocket /ws delivers initial snapshot over authenticated loopback socket", async () => {
    const received = await new Promise<{ type: string }>((resolvePromise, rejectPromise) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${encodeURIComponent(testToken)}`);
      const timer = setTimeout(() => {
        ws.close();
        rejectPromise(new Error("WebSocket snapshot timeout"));
      }, 5000);
      ws.onmessage = (evt) => {
        clearTimeout(timer);
        const parsed = JSON.parse(String(evt.data)) as { type: string };
        ws.close();
        resolvePromise(parsed);
      };
      ws.onerror = () => {
        clearTimeout(timer);
        rejectPromise(new Error("WebSocket error"));
      };
    });
    expect(received.type).toBe("snapshot");
  });

  test("commands run without a model turn; schedules, search and skills are served by the bundle", async () => {
    const headers = { Authorization: `Bearer ${testToken}`, "Content-Type": "application/json" };
    const call = async (path: string, init?: RequestInit) => {
      const res = await fetch(`${baseUrl}${path}`, { ...init, headers });
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    };

    // A command is answered by the daemon itself: the session never leaves the idle state.
    const created = await call("/api/sessions", {
      method: "POST",
      body: JSON.stringify({ cwd: tempDir, agentType: "claude", title: "E2E Harness Test" }),
    });
    expect(created.status).toBe(201);
    const sessionId = (created.body.session as { id: string }).id;
    const catalog = await call("/api/commands");
    expect((catalog.body.commands as { name: string }[]).map((command) => command.name)).toContain("goal");

    const helped = await call(`/api/sessions/${sessionId}/commands`, {
      method: "POST",
      body: JSON.stringify({ text: "/help" }),
    });
    expect(helped.body).toMatchObject({ handled: true, ok: true, name: "help" });
    expect(String(helped.body.text)).toContain("/goal");
    const unhandled = await call(`/api/sessions/${sessionId}/commands`, {
      method: "POST",
      body: JSON.stringify({ text: "just an order" }),
    });
    expect(unhandled.body).toEqual({ handled: false });
    const detail = await call(`/api/sessions/${sessionId}`);
    expect((detail.body.session as { status: string }).status).toBe("idle");
    expect(detail.body).toMatchObject({ goal: null, usage: { turns: 0, costUsd: null } });

    // A scheduled task whose folder is gone is written down as failed, without any agent run.
    const schedule = await call("/api/schedules", {
      method: "POST",
      body: JSON.stringify({
        title: "E2E schedule",
        prompt: "Summarize",
        agentType: "claude",
        cwd: join(tempDir, "gone"),
        timing: { kind: "every", everyMinutes: 60 },
      }),
    });
    expect(schedule.status).toBe(201);
    expect(schedule.body.schedule).toMatchObject({ projectId: null, folderMissing: true });
    const scheduleId = (schedule.body.schedule as { id: string }).id;
    // The interface reads the tasks from the snapshot: the state of the folder travels there too.
    const state = await call("/api/state");
    expect((state.body.schedules as Array<{ id: string; folderMissing?: boolean }>).find((item) => item.id === scheduleId)).toMatchObject({
      folderMissing: true,
    });
    // A task with neither project nor folder is accepted: it runs in the workspace of ThinnyTT.
    const loose = await call("/api/schedules", {
      method: "POST",
      body: JSON.stringify({
        title: "E2E loose",
        prompt: "List the open apps",
        agentType: "claude",
        projectId: null,
        cwd: null,
        timing: { kind: "daily", time: "07:26" },
      }),
    });
    expect(loose.status).toBe(201);
    expect(loose.body.schedule).toMatchObject({ projectId: null, cwd: null, folderMissing: false });
    expect((await call(`/api/schedules/${(loose.body.schedule as { id: string }).id}`, { method: "DELETE" })).status).toBe(200);
    const run = await call(`/api/schedules/${scheduleId}/run`, { method: "POST" });
    expect(run.body.run).toMatchObject({ status: "failed", sessionId: null });
    expect(String((run.body.run as { error: string }).error)).toContain("no longer exists");
    const runs = await call(`/api/schedules/${scheduleId}/runs`);
    expect((runs.body.runs as unknown[]).length).toBe(1);
    expect((await call(`/api/schedules/${scheduleId}`, { method: "DELETE" })).status).toBe(200);

    // The search finds the note the command left; the skills of the user are listed.
    const found = await call(`/api/search?q=${encodeURIComponent("command")}`);
    expect((found.body.results as { sessionId: string }[]).map((result) => result.sessionId)).toContain(sessionId);
    const skills = await call("/api/skills");
    expect(Array.isArray(skills.body.skills)).toBe(true);

    await call(`/api/sessions/${sessionId}/archive`, { method: "POST" });
  });

  test("the skill base travels in the bundle: ten sources, served, matched and pinned from any folder", async () => {
    const headers = { Authorization: `Bearer ${testToken}`, "Content-Type": "application/json" };
    const call = async (path: string, init?: RequestInit) => {
      const res = await fetch(`${baseUrl}${path}`, { ...init, headers });
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    };
    type Skill = { name: string; source: string; file: string; hasScripts: boolean; needs?: string[] };
    type Source = { id: string; license: string; commit: string; count: number; ready: boolean; requirement: { tools: string[] } | null };
    // The daemon answers with the real path of the bundle (a folder under /tmp is a symlink):
    // both sides are normalized, so a rehearsal build compares equal to its own files.
    const bundledSkills = realpathSync(join(APP_BUNDLE, "Contents", "Resources", "skills"));
    expect(existsSync(join(bundledSkills, "ecc", "SOURCE.json"))).toBe(true);
    expect(existsSync(join(bundledSkills, "open-design", "SOURCE.json"))).toBe(true);
    expect(existsSync(join(bundledSkills, "skills-cli", "SOURCE.json"))).toBe(true);

    // The base comes from the bundle, and every SKILL.md it names is inside it too.
    const base = await call("/api/skills/base");
    expect(base.status).toBe(200);
    const sources = base.body.sources as Source[];
    expect(sources.map((source) => source.id)).toEqual([
      "archify",
      "ecc",
      "expo",
      "open-design",
      "openviking",
      "prisma",
      "rea",
      "skills-cli",
      "vercel",
      "weknora",
    ]);
    const skills = base.body.skills as Skill[];
    expect(skills.length).toBe(sources.reduce((sum, source) => sum + source.count, 0));
    // Vercel 4, Prisma 4, Expo 10 and Skills CLI 1 were added to the six first sources.
    expect(skills.length).toBeGreaterThan(490);
    for (const source of sources) {
      expect(source.commit, source.id).toMatch(/^[0-9a-f]{40}$/);
      expect(["MIT", "Apache-2.0"]).toContain(source.license);
      expect(existsSync(join(bundledSkills, source.id, "LICENSE"))).toBe(true);
    }
    for (const skill of skills) {
      expect(skill.file.startsWith(bundledSkills)).toBe(true);
      expect(existsSync(skill.file)).toBe(true);
    }
    const ready = Object.fromEntries(sources.map((source) => [source.id, source.ready]));
    // The sources that need nothing are ready; the ones whose tool nothing installed here are not.
    expect(ready).toMatchObject({ ecc: true, "open-design": true, vercel: true, prisma: true, expo: true, weknora: false, openviking: false });
    expect(ready.archify).toBe(Bun.which("node") !== null);
    expect(ready.rea).toBe(Bun.which("npx") !== null);
    // Skills CLI is optional, like open-design: its skill stays in the choice without npx.
    expect(ready["skills-cli"]).toBe(true);
    // A skill of a source that is not ready says which tool it needs; a ready one says nothing.
    const weknora = skills.find((skill) => skill.source === "weknora")!;
    expect(weknora.needs).toEqual(["weknora"]);
    expect(skills.find((skill) => skill.source === "ecc")!.needs).toBeUndefined();

    // An order in French calls its skill; a search in French finds the skills named after its word.
    const match = await call(`/api/skills/match?q=${encodeURIComponent("fais une revue de sécurité de ce module")}`);
    expect((match.body.skills as Skill[]).map((skill) => skill.name)).toEqual(["security-review"]);
    const named = await call(`/api/skills/match?q=${encodeURIComponent("applique la compétence tdd-workflow")}`);
    expect((named.body.skills as Skill[])[0]?.name).toBe("tdd-workflow");
    // A guide of a source added since is reached the same way, and goes first.
    const guide = await call(`/api/skills/match?q=${encodeURIComponent("applique la compétence vercel-react-best-practices")}`);
    expect(guide.body.skills && (guide.body.skills as Skill[])[0]).toMatchObject({
      source: "vercel",
      name: "vercel-react-best-practices",
    });
    const idle = await call(`/api/skills/match?q=${encodeURIComponent("réserve un billet de train pour demain")}`);
    expect(idle.body.skills).toEqual([]);
    // The kanban skill needs the OpenViking server, which is not there: the order calls nothing.
    expect((await call(`/api/skills/match?q=${encodeURIComponent("mets cette tâche sur le kanban")}`)).body.skills).toEqual([]);
    const searched = await call(`/api/skills/base?q=${encodeURIComponent("sécurité")}`);
    expect((searched.body.skills as Skill[]).slice(0, 1).map((skill) => skill.name)).toEqual(["defi-amm-security"]);
    const shared = await call(`/api/skills/base?q=${encodeURIComponent("frontend-slides")}`);
    expect((shared.body.skills as Skill[]).map((skill) => `${skill.source}:${skill.name}`)).toEqual([
      "ecc:frontend-slides",
      "open-design:open-design/frontend-slides",
    ]);

    // A skill is pinned on a session, and the /skill command reports it without a model turn.
    const catalog = await call("/api/commands");
    expect((catalog.body.commands as { name: string }[]).map((command) => command.name)).toContain("skill");
    const created = await call("/api/sessions", {
      method: "POST",
      body: JSON.stringify({ cwd: tempDir, agentType: "claude", title: "E2E Skill Base" }),
    });
    expect(created.status).toBe(201);
    const sessionId = (created.body.session as { id: string }).id;
    const pinned = await call(`/api/sessions/${sessionId}/skills`, {
      method: "PATCH",
      body: JSON.stringify({ pin: ["tdd-workflow", "design-brief"] }),
    });
    expect(pinned.status).toBe(200);
    expect((pinned.body.session as { pinnedSkills: string[] }).pinnedSkills).toEqual(["tdd-workflow", "design-brief"]);
    expect((pinned.body.skills as Skill[]).map((skill) => `${skill.source}/${skill.name}`)).toEqual(["ecc/tdd-workflow", "open-design/design-brief"]);
    const unknown = await call(`/api/sessions/${sessionId}/skills`, {
      method: "PATCH",
      body: JSON.stringify({ pin: ["no-such-skill"] }),
    });
    expect(unknown.status).toBe(400);
    const reported = await call(`/api/sessions/${sessionId}/commands`, {
      method: "POST",
      body: JSON.stringify({ text: "/skill" }),
    });
    expect(reported.body).toMatchObject({ handled: true, ok: true, name: "skill" });
    expect(String(reported.body.text)).toContain("design-brief");
    const detail = await call(`/api/sessions/${sessionId}`);
    expect((detail.body.session as { status: string }).status).toBe("idle");

    await call(`/api/sessions/${sessionId}/archive`, { method: "POST" });
  });

  test("serves Computer Use to an agent through the MCP server of the binary, up to the helper", async () => {
    // The daemon listens next to its database, and only its user may connect.
    const socketPath = join(tempDir, "computer-use.sock");
    expect(existsSync(socketPath)).toBe(true);
    expect(statSync(socketPath).mode & 0o777).toBe(0o600);

    // What Claude Code starts for a session.
    const mcp = Bun.spawn([DAEMON_BIN, "computer-use-mcp", "--socket", socketPath], {
      cwd: tempDir,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    try {
      const reader = mcp.stdout.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      const readLine = async (): Promise<Record<string, unknown>> => {
        for (;;) {
          const newline = buffer.indexOf("\n");
          if (newline !== -1) {
            const line = buffer.slice(0, newline);
            buffer = buffer.slice(newline + 1);
            return JSON.parse(line) as Record<string, unknown>;
          }
          const { value, done } = await reader.read();
          if (done) throw new Error(`The MCP server ended early: ${await new Response(mcp.stderr).text()}`);
          buffer += decoder.decode(value);
        }
      };
      const send = (message: unknown): void => {
        mcp.stdin.write(`${JSON.stringify(message)}\n`);
        mcp.stdin.flush();
      };
      const call = async (message: unknown): Promise<Record<string, unknown>> => {
        send(message);
        return readLine();
      };
      const toolText = (reply: Record<string, unknown>): string =>
        ((reply.result as { content: Array<{ text: string }> }).content[0] ?? { text: "" }).text;

      const initialized = await call({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "0" } },
      });
      expect(initialized).toMatchObject({
        id: 1,
        result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "thinnytt" } },
      });
      send({ jsonrpc: "2.0", method: "notifications/initialized" });
      const listed = await call({ jsonrpc: "2.0", id: 2, method: "tools/list" });
      const tools = (listed.result as { tools: Array<Record<string, unknown>> }).tools;
      expect(tools.filter(tool => String(tool.name).startsWith("computer_"))).toHaveLength(15);
      expect(tools.filter(tool => String(tool.name).startsWith("thinny_")).map(tool => tool.name).sort()).toEqual([
        "thinny_install_skill", "thinny_save_command", "thinny_save_skill", "thinny_save_subagent",
      ]);
      // The wire format of the protocol: Claude Code refuses a list whose schemas are not under `inputSchema`.
      for (const tool of tools) {
        expect(tool.inputSchema).toMatchObject({ type: "object" });
        expect(tool).not.toHaveProperty("input_schema");
      }

      // Through the daemon to its helper: what macOS grants, and the open applications.
      const status = await call({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "computer_status", arguments: {} } });
      expect(status).toMatchObject({ id: 3, result: { isError: false } });
      expect(JSON.parse(toolText(status))).toMatchObject({ accessibility: expect.any(Boolean), screenRecording: expect.any(Boolean) });
      const apps = await call({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "computer_list_apps", arguments: {} } });
      expect(apps).toMatchObject({ id: 4, result: { isError: false } });
      const open = (JSON.parse(toolText(apps)).apps as Array<{ bundleId: string }>).map((app) => app.bundleId);
      expect(open).toContain("com.apple.finder");

      // The name of the tool decides: no argument makes the daemon ask macOS for its permissions.
      const spoof = await call({
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: { name: "computer_status", arguments: { action: "request_permissions" } },
      });
      expect(JSON.parse(toolText(spoof))).toMatchObject({ accessibility: expect.any(Boolean) });
    } finally {
      mcp.stdin.end();
      expect(await mcp.exited).toBe(0);
    }
  });
});

// The widget extension lives in the bundle the build script assembled. The suite reads that
// folder only: nothing is launched, nothing is registered. A rehearsal bundle carries the same
// identifiers as the application in service, so the script skips its registration when
// THINNY_BUILD_DIR is set, and the case on pluginkit then says why it stands down.
const onDarwin = process.platform === "darwin";
const widgetSuite = onDarwin && REHEARSAL_DIR ? describe : describe.skip;
const widgetSuiteName = !onDarwin
  ? "widget extension (skipped: macOS only)"
  : !REHEARSAL_DIR
    ? "widget extension (skipped: build a rehearsal first, THINNY_BUILD_DIR=<folder> bun run build:app)"
    : "widget extension of the rehearsal bundle";

widgetSuite(widgetSuiteName, () => {
  const APPEX_DIR = join(APP_BUNDLE, "Contents", "PlugIns", "ThinnyWidget.appex");
  const APPEX_PLIST = join(APPEX_DIR, "Contents", "Info.plist");
  const APP_PLIST = join(APP_BUNDLE, "Contents", "Info.plist");
  const REHEARSAL_MARKER = join(APP_BUNDLE, "Contents", "Resources", "rehearsal.txt");

  let listedByPluginkit = false;
  if (onDarwin) {
    const listing = spawnSync("pluginkit", ["-m", "-p", "com.apple.widgetkit-extension", "-i", "com.thinnytt.app.Widget"], { encoding: "utf8" });
    listedByPluginkit = listing.status === 0 && listing.stdout.trim().length > 0;
  }

  const plistValue = (file: string, key: string): string => {
    const out = spawnSync("plutil", ["-extract", key, "raw", "-o", "-", file], { encoding: "utf8" });
    if (out.status !== 0) {
      throw new Error(`plutil failed for ${key} in ${file}: ${out.stderr}`);
    }
    return out.stdout.trim();
  };

  test("the appex is in the bundle: its plist says the widgetkit extension point and the identifier of the widget", () => {
    expect(existsSync(APPEX_DIR)).toBe(true);
    expect(existsSync(join(APPEX_DIR, "Contents", "MacOS", "ThinnyWidget"))).toBe(true);
    const plist = readFileSync(APPEX_PLIST, "utf8");
    expect(plist).toContain("XPC!");
    expect(plist).toContain("com.thinnytt.app.Widget");
    expect(plist).toContain("com.apple.widgetkit-extension");
    expect(plist).toContain("14.0");
  });

  test("the appex is signed with the sandbox entitlement the widgetkit extension point demands", () => {
    const dump = spawnSync("codesign", ["-d", "--entitlements", ":-", APPEX_DIR], { encoding: "utf8" });
    expect(dump.status).toBe(0);
    expect(dump.stdout + dump.stderr).toContain("com.apple.security.app-sandbox");
  });

  test("the whole bundle passes the strict deep verification of codesign", () => {
    const verify = spawnSync("codesign", ["--verify", "--deep", "--strict", APP_BUNDLE], { encoding: "utf8" });
    expect(verify.status).toBe(0);
  });

  test("the versions of the app and of its extension agree", () => {
    const appVersion = plistValue(APP_PLIST, "CFBundleShortVersionString");
    const appBuild = plistValue(APP_PLIST, "CFBundleVersion");
    expect(plistValue(APPEX_PLIST, "CFBundleShortVersionString")).toBe(appVersion);
    expect(plistValue(APPEX_PLIST, "CFBundleVersion")).toBe(appBuild);
  });

  test("the rehearsal bundle carries the marker that keeps its shell from registering itself", () => {
    expect(existsSync(REHEARSAL_MARKER)).toBe(true);
  });

  const pluginkitCase = listedByPluginkit ? test : test.skip;
  pluginkitCase(
    listedByPluginkit
      ? "pluginkit lists the extension once the script registered it"
      : "pluginkit listing (skipped: the rehearsal bundle carries the identifiers of the app in service, so the script never registers it)",
    () => {
      const version = plistValue(APPEX_PLIST, "CFBundleShortVersionString");
      const listing = spawnSync("pluginkit", ["-m", "-p", "com.apple.widgetkit-extension", "-v"], { encoding: "utf8" });
      expect(listing.status).toBe(0);
      expect(listing.stdout).toContain(`com.thinnytt.app.Widget(${version})`);
    },
  );
});
