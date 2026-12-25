import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_SETTINGS, READINESS_CHECK_IDS, readinessSentence, type ReadinessCheck, type ReadinessReport, type ServerEvent } from "@thinnytt/shared";
import { ComputerUseService } from "../src/computer-use";
import { ThinnyDatabase } from "../src/db";
import { formatReadinessReport, permissionProblemOf, ReadinessService, spokenReadinessSentence } from "../src/readiness";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { createDaemonServer, type DaemonServerHandle } from "../src/server";
import { makeTtsEngine, type TtsEngineFixture } from "./support/ttsEngine";

/** A settings reader with Computer Use on or off: the one thing the checks branch on. */
function settingsWith(computerUseEnabled: boolean) {
  return () => ({ ...DEFAULT_SETTINGS, computerUseEnabled });
}

function byId(report: ReadinessReport): Record<string, ReadinessCheck> {
  return Object.fromEntries(report.checks.map((check) => [check.id, check])) as Record<string, ReadinessCheck>;
}

describe("ReadinessService", () => {
  test("the report says what is missing and how to fix it", async () => {
    const service = new ReadinessService({
      getSettings: settingsWith(true),
      probeHelper: async () => ({ accessibility: false, screenRecording: true }),
      helperInstalled: () => true,
      assistantConfigured: () => true,
      now: () => 1_000_000,
    });
    await service.setShell({ microphone: true, speechRecognition: false, hotkey: true, wakeWord: false, at: 1_000_000 });
    const report = await service.report();
    const checks = byId(report);
    expect(checks.accessibility).toEqual({
      id: "accessibility",
      state: "problem",
      fix: { kind: "system_settings", url: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility" },
    });
    expect(checks.screen_recording.state).toBe("ok");
    expect(checks.speech_recognition.state).toBe("problem");
    expect(checks.way_to_talk.state).toBe("ok"); // the hotkey is registered
    expect(checks.shell_link.state).toBe("ok");
    expect(report.ok).toBe(false);
    expect(report.shell).toBe(true);
    // The checks come in the order of the shared list.
    expect(report.checks.map((check) => check.id)).toEqual([...READINESS_CHECK_IDS]);
  });

  test("without the shell the checks of the shell are optional and ok stays true", async () => {
    const service = new ReadinessService({
      getSettings: settingsWith(false),
      probeHelper: async () => ({ accessibility: false, screenRecording: false }),
      helperInstalled: () => true,
      assistantConfigured: () => true,
      now: () => 1_000_000,
    });
    // A post older than five minutes counts as no shell.
    await service.setShell({ microphone: false, speechRecognition: false, hotkey: false, wakeWord: false, at: 1_000_000 - 6 * 60_000 });
    const report = await service.report();
    const checks = byId(report);
    expect(checks.microphone.state).toBe("optional");
    expect(checks.speech_recognition.state).toBe("optional");
    expect(checks.way_to_talk.state).toBe("optional");
    expect(checks.shell_link.state).toBe("optional");
    expect(checks.accessibility.state).toBe("optional"); // Computer Use is off
    expect(checks.screen_recording.state).toBe("optional");
    expect(report.ok).toBe(true);
    expect(report.shell).toBe(false);
  });

  test("assistant_key is a problem without a configured provider, and the report never holds a key", async () => {
    // The key is built from pieces at run time: no key lands in this file.
    const key = ["thinny", "-", "secret", "-", "key"].join("");
    const withoutProvider = new ReadinessService({
      getSettings: settingsWith(false),
      probeHelper: async () => null,
      helperInstalled: () => true,
      assistantConfigured: () => false,
      now: () => 1_000_000,
    });
    const report = await withoutProvider.report();
    expect(byId(report).assistant_key).toEqual({ id: "assistant_key", state: "problem", fix: { kind: "assistant" } });
    expect(report.ok).toBe(false);
    expect(JSON.stringify(report).includes(key)).toBe(false);

    const withProvider = new ReadinessService({
      getSettings: settingsWith(false),
      probeHelper: async () => null,
      helperInstalled: () => true,
      assistantConfigured: () => true,
      now: () => 1_000_000,
    });
    const good = await withProvider.report();
    expect(byId(good).assistant_key.state).toBe("ok");
    expect(good.ok).toBe(true);
    expect(JSON.stringify(good).includes(key)).toBe(false);
  });

  test("assistant_key awaits the answer: a route resolved late (a key in the Keychain) says ok", async () => {
    const routeAnswers = new ReadinessService({
      getSettings: settingsWith(false),
      probeHelper: async () => null,
      helperInstalled: () => true,
      // The providers of the page Fournisseurs: the answer comes from an await, never at once.
      assistantConfigured: async () => true,
      now: () => 1_000_000,
    });
    const report = await routeAnswers.report();
    expect(byId(report).assistant_key.state).toBe("ok");
    expect(report.ok).toBe(true);

    const routeFails = new ReadinessService({
      getSettings: settingsWith(false),
      probeHelper: async () => null,
      helperInstalled: () => true,
      assistantConfigured: async () => false,
      now: () => 1_000_000,
    });
    const bad = await routeFails.report();
    expect(byId(bad).assistant_key.state).toBe("problem");
    expect(bad.ok).toBe(false);
  });

  test("helper is a problem when the helper is not installed", async () => {
    const service = new ReadinessService({
      getSettings: settingsWith(false),
      probeHelper: async () => null,
      helperInstalled: () => false,
      assistantConfigured: () => true,
      now: () => 1_000_000,
    });
    const report = await service.report();
    expect(byId(report).helper).toEqual({ id: "helper", state: "problem", fix: { kind: "mac" } });
    expect(report.ok).toBe(false);
  });

  test("the helper is probed once a minute while Computer Use is on, never while it is off", async () => {
    let probes = 0;
    let clock = 1_000_000;
    const on = new ReadinessService({
      getSettings: settingsWith(true),
      probeHelper: async () => {
        probes += 1;
        return { accessibility: true, screenRecording: true };
      },
      helperInstalled: () => true,
      assistantConfigured: () => true,
      now: () => clock,
    });
    await on.report();
    await on.report();
    expect(probes).toBe(1); // the cache held for the second call
    clock += 61_000;
    await on.report();
    expect(probes).toBe(2);
    // A refresh asks again whatever the cache (before a voice request, before a run).
    await on.refresh();
    expect(probes).toBe(3);

    let offProbes = 0;
    const off = new ReadinessService({
      getSettings: settingsWith(false),
      probeHelper: async () => {
        offProbes += 1;
        return { accessibility: false, screenRecording: false };
      },
      helperInstalled: () => true,
      assistantConfigured: () => true,
      now: () => clock,
    });
    await off.report();
    await off.refresh();
    expect(offProbes).toBe(0); // never while Computer Use is off
    const report = await off.report();
    expect(byId(report).accessibility.state).toBe("optional");
    expect(byId(report).screen_recording.state).toBe("optional");
  });

  test("readiness.json is written when the report changes and not when it does not", async () => {
    const dir = mkdtempSync(join(tmpdir(), "thinnytt-readiness-"));
    try {
      const filePath = join(dir, "readiness.json");
      let clock = 1_000_000;
      const service = new ReadinessService({
        getSettings: settingsWith(true),
        probeHelper: async () => ({ accessibility: true, screenRecording: true }),
        helperInstalled: () => true,
        assistantConfigured: () => true,
        now: () => clock,
        filePath,
      });
      const first = await service.report();
      expect(existsSync(filePath)).toBe(true);
      expect(JSON.parse(readFileSync(filePath, "utf8"))).toEqual(first);
      const mtime1 = statSync(filePath).mtimeMs;

      // The same facts again: no write, the mtime stays.
      clock += 500;
      await service.report();
      expect(statSync(filePath).mtimeMs).toBe(mtime1);

      // The shell speaks: the report changes, the file is written again.
      await new Promise((resolve) => setTimeout(resolve, 20));
      await service.setShell({ microphone: true, speechRecognition: true, hotkey: true, wakeWord: true, at: clock });
      clock += 500;
      const second = await service.report();
      expect(second.shell).toBe(true);
      expect(statSync(filePath).mtimeMs).toBeGreaterThan(mtime1);
      expect(JSON.parse(readFileSync(filePath, "utf8")).shell).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("each problem has a sentence in both languages, unaccented when spoken", async () => {
    const service = new ReadinessService({
      getSettings: settingsWith(true),
      probeHelper: async () => ({ accessibility: false, screenRecording: true }),
      helperInstalled: () => true,
      assistantConfigured: () => true,
      now: () => 1_000_000,
    });
    await service.report();
    expect(service.sentencesFor(["accessibility"], "fr")).toEqual([readinessSentence("accessibility", "fr")]);
    expect(service.sentencesFor(["accessibility"], "en")).toEqual([readinessSentence("accessibility", "en")]);
    // A check that is not a problem gives no sentence.
    expect(service.sentencesFor(["screen_recording"], "fr")).toEqual([]);
    expect(service.problems()).toEqual(["accessibility"]);
    // The spoken sentence loses its accents, the one of the thread keeps them.
    const spoken = spokenReadinessSentence("accessibility", "fr");
    expect(spoken).toBe("Il manque l'autorisation Accessibilite a ThinnyTT.");
    expect(/[éàèêçô]/u.test(spoken)).toBe(false);
    expect(spoken).not.toBe(readinessSentence("accessibility", "fr"));
  });

  test("the route answers the report, the shell post answers 204 and emits readiness.updated", async () => {
    const dir = mkdtempSync(join(tmpdir(), "thinnytt-readiness-route-"));
    let handle: DaemonServerHandle | null = null;
    let orchestrator: ThinnyOrchestrator | null = null;
    let ttsMade: TtsEngineFixture | null = null;
    try {
      const db = new ThinnyDatabase(join(dir, "test.sqlite"));
      const service = new ComputerUseService({
        getConfig: () => ({ enabled: true, requireApproval: false }),
        runner: async () => ({ exitCode: 0, stdout: JSON.stringify({ ok: true, accessibility: true, screenRecording: true }), stderr: "" }),
      });
      orchestrator = new ThinnyOrchestrator({
        db,
        autoDiscoverOnInit: false,
        computerUse: service,
        readinessFilePath: join(dir, "readiness.json"),
      });
      const events: ServerEvent[] = [];
      orchestrator.onEvent((event) => {
        if (event.type === "readiness.updated") events.push(event);
      });
      ttsMade = makeTtsEngine();
      handle = await createDaemonServer({ port: 0, writeDaemonJson: false, orchestrator, tts: ttsMade.engine });
      const headers = { Authorization: `Bearer ${handle.token}`, "Content-Type": "application/json" };

      const read = await fetch(`${handle.baseUrl}/api/readiness`, { headers });
      expect(read.status).toBe(200);
      const { report } = (await read.json()) as { report: ReadinessReport };
      expect(report.checks.map((check) => check.id)).toEqual([...READINESS_CHECK_IDS]);

      const post = await fetch(`${handle.baseUrl}/api/shell/readiness`, {
        method: "POST",
        headers,
        body: JSON.stringify({ microphone: true, speechRecognition: true, hotkey: true, wakeWord: false }),
      });
      expect(post.status).toBe(204);
      const updates = events.filter((event): event is Extract<ServerEvent, { type: "readiness.updated" }> => event.type === "readiness.updated");
      expect(updates.length).toBe(1);
      expect(updates[0]!.payload.checks.find((check) => check.id === "microphone")?.state).toBe("ok");

      // The same booleans again: the report did not change, no second event.
      const again = await fetch(`${handle.baseUrl}/api/shell/readiness`, { method: "POST", headers, body: JSON.stringify({ microphone: true, speechRecognition: true, hotkey: true, wakeWord: false }) });
      expect(again.status).toBe(204);
      expect(updates.length).toBe(1);

      // Without a token the route is refused like every /api route.
      const refused = await fetch(`${handle.baseUrl}/api/readiness`);
      expect(refused.status).toBe(401);

      // The modes of Computer Use and of the decider survive a patch, an unknown value does not.
      const patch = await fetch(`${handle.baseUrl}/api/settings`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ computerUseMode: "guide", deciderMode: "local" }),
      });
      expect(patch.status).toBe(200);
      const patched = ((await patch.json()) as { settings: { computerUseMode: string; deciderMode: string } }).settings;
      expect(patched.computerUseMode).toBe("guide");
      expect(patched.deciderMode).toBe("local");
      const bad = await fetch(`${handle.baseUrl}/api/settings`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ computerUseMode: "turbo", deciderMode: "magic" }),
      });
      expect(bad.status).toBe(200);
      const badSettings = ((await bad.json()) as { settings: { computerUseMode: string; deciderMode: string } }).settings;
      expect(badSettings.computerUseMode).toBe("live");
      expect(badSettings.deciderMode).toBe("model");
    } finally {
      if (handle) await handle.stop();
      if (orchestrator) await orchestrator.shutdown();
      if (ttsMade) {
        await ttsMade.engine.stop();
        ttsMade.cleanup();
      }
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("permissionProblemOf", () => {
  test("the exact words of the helper name their check", () => {
    expect(permissionProblemOf("Accessibility permission required")).toBe("accessibility");
    expect(permissionProblemOf("Screen Recording permission required")).toBe("screen_recording");
    expect(permissionProblemOf("Microphone permission denied")).toBe("microphone");
    expect(permissionProblemOf("Microphone is not authorized")).toBe("microphone");
    expect(permissionProblemOf("Speech recognition permission denied")).toBe("speech_recognition");
    expect(permissionProblemOf("Speech recognition is not authorized")).toBe("speech_recognition");
  });

  test("an error of another kind names no check", () => {
    expect(permissionProblemOf("Helper exited with code 1")).toBeNull();
    expect(permissionProblemOf("No step of the batch could run")).toBeNull();
    expect(permissionProblemOf("")).toBeNull();
  });
});

describe("formatReadinessReport", () => {
  function check(id: (typeof READINESS_CHECK_IDS)[number], state: ReadinessCheck["state"]): ReadinessCheck {
    const fixes: Record<string, ReadinessCheck["fix"]> = {
      screen_recording: { kind: "system_settings", url: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture" },
      accessibility: { kind: "system_settings", url: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility" },
      microphone: { kind: "system_settings", url: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone" },
      speech_recognition: { kind: "system_settings", url: "x-apple.systempreferences:com.apple.preference.security?Privacy_SpeechRecognition" },
      assistant_key: { kind: "assistant" },
      helper: { kind: "mac" },
      shell_link: { kind: "mac" },
      way_to_talk: { kind: "voice" },
    };
    return { id, state, fix: fixes[id]! };
  }

  function reportWith(states: Partial<Record<(typeof READINESS_CHECK_IDS)[number], ReadinessCheck["state"]>>): ReadinessReport {
    return {
      checkedAt: "2026-12-24T10:00:00.000Z",
      ok: Object.values({ ...states }).every((state) => state !== "problem"),
      shell: true,
      checks: READINESS_CHECK_IDS.map((id) => check(id, states[id] ?? "ok")),
    };
  }

  test("one line by check, the sentence of each problem and where to open, then the count", () => {
    const report = reportWith({ accessibility: "problem", assistant_key: "problem", shell_link: "optional" });
    const fr = formatReadinessReport(report, "fr");
    expect(fr).toContain("2 points à corriger.");
    expect(fr).toContain("Privacy_Accessibility");
    expect(fr).toContain(readinessSentence("accessibility", "fr"));
    expect(fr).toContain(readinessSentence("assistant_key", "fr"));
    expect(fr).toContain("Fournisseurs");
    // A check that is not a problem carries no sentence.
    expect(fr).not.toContain(readinessSentence("microphone", "fr"));
    // One line by check: eight lines plus the summary.
    expect(fr.split("\n").length).toBe(READINESS_CHECK_IDS.length + 1);

    const en = formatReadinessReport(report, "en");
    expect(en).toContain("2 points to fix.");
    expect(en).toContain(readinessSentence("accessibility", "en"));
    expect(en).toContain("Providers");
  });

  test("a clean report says nothing is missing", () => {
    const fr = formatReadinessReport(reportWith({}), "fr");
    expect(fr).toContain("Rien ne manque.");
    const en = formatReadinessReport(reportWith({}), "en");
    expect(en).toContain("Nothing is missing.");
  });
});
