import { describe, expect, test } from "bun:test";
import { DEFAULT_CAPABILITIES, type AgentMatrixEntry, type AgentType, type ScheduleRun } from "@thinnytt/shared";
import { tr } from "../src/i18n";
import { describeRun, describeRunReason, describeTiming } from "../src/scheduleLabels";
import { initialProjectChoice, NO_PROJECT, scheduleAgentLacksComputerUse } from "../src/components/SchedulesPanel";

describe("Scheduled task texts", () => {
  test("names the workspace of a task without project, and a folder that is gone, in both languages", () => {
    expect(tr("fr", "scheduleNoProjectOption")).toBe("Aucun projet (espace de travail ThinnyTT)");
    expect(tr("en", "scheduleNoProjectOption")).toBe("No project (ThinnyTT workspace)");
    expect(tr("fr", "scheduleWorkspace")).toBe("Espace de travail ThinnyTT");
    expect(tr("en", "scheduleWorkspace")).toBe("ThinnyTT workspace");
    expect(tr("fr", "scheduleFolderMissing")).toBe("Dossier absent");
    expect(tr("en", "scheduleFolderMissing")).toBe("Folder missing");
    // A task no longer needs a project or a folder: only a custom folder needs its path.
    expect(tr("fr", "scheduleInvalid")).not.toContain("projet");
    expect(tr("en", "scheduleInvalid")).not.toContain("project");
  });

  test("says of an agent that cannot receive Computer Use what its task then lacks, in both languages", () => {
    for (const lang of ["fr", "en"] as const) {
      const hint = tr(lang, "scheduleAgentNoComputerUse", { agent: "Hermes" });
      expect(hint).toContain("Hermes");
      expect(hint).not.toContain("{agent}");
      expect(hint).toContain("Computer Use");
      // What an agent receives is read from its adapter: no other agent is named as the only one.
      expect(hint).not.toContain("Claude");
      expect(hint).not.toContain("\u2014");
    }
  });

  describe("the hint under the agent picker", () => {
    const entry = (agentType: AgentType, mcpServers: boolean): AgentMatrixEntry => ({
      agentType,
      installed: true,
      binaryPath: null,
      acpAvailable: false,
      version: null,
      reason: null,
      capabilities: { ...DEFAULT_CAPABILITIES, mcpServers },
    });
    const matrix = [entry("claude", true), entry("zcode", true), entry("hermes", true), entry("codex", false)];

    test("shows for an agent whose adapter declares no MCP servers, and for that one alone", () => {
      expect(scheduleAgentLacksComputerUse(matrix, "codex")).toBe(true);
      expect(scheduleAgentLacksComputerUse(matrix, "claude")).toBe(false);
      expect(scheduleAgentLacksComputerUse(matrix, "zcode")).toBe(false);
      expect(scheduleAgentLacksComputerUse(matrix, "hermes")).toBe(false);
    });

    test("shows for nothing while the matrix was not read, nor for an agent missing from it", () => {
      expect(scheduleAgentLacksComputerUse(null, "codex")).toBe(false);
      expect(scheduleAgentLacksComputerUse(matrix, "acp")).toBe(false);
    });
  });

  test("names the order of a task that is not sent yet, in both languages", () => {
    expect(tr("fr", "schedulePromptLabel")).toBe("Ordre à envoyer");
    expect(tr("en", "schedulePromptLabel")).toBe("Order to send");
  });

  test("says Chaque jour for a task that runs every single day, in both languages", () => {
    expect(describeTiming({ kind: "every", everyMinutes: 1440 }, "fr")).toBe("Chaque jour");
    expect(describeTiming({ kind: "every", everyMinutes: 1440 }, "en")).toBe("Every day");
    // Two days and more keep the counted sentence.
    expect(describeTiming({ kind: "every", everyMinutes: 2880 }, "fr")).toBe("Tous les 2 j");
    expect(describeTiming({ kind: "every", everyMinutes: 2880 }, "en")).toBe("Every 2 days");
  });

  test("says of a run missed while the app was closed when it was due, in the language of the interface", () => {
    const missed: ScheduleRun = {
      id: "r1",
      scheduleId: "s1",
      // A local time: 07:26 on 7 December 2026.
      scheduledFor: new Date(2026, 11, 7, 7, 26).toISOString(),
      sessionId: null,
      status: "skipped",
      reason: "missed",
      error: "Missed while ThinnyTT was closed: planned for 2026-12-07T06:26:00.000Z.",
      createdAt: "2026-12-13T15:00:00.000Z",
    };
    expect(describeRun(missed, "fr")).toBe("Manquée");
    expect(describeRun(missed, "en")).toBe("Missed");
    // The sentence of the daemon is never shown raw: the interface says when the run was due.
    // The text between the date and the time comes from ICU ("à" on a Mac, a comma on Linux):
    // the promise is the day and the hour in the words of the language, not the glue of ICU.
    expect(describeRunReason(missed, "fr")).toMatch(
      /^Manquée pendant la fermeture de ThinnyTT \(prévue le 7 déc\.[^0-9]*07:26\)\.$/,
    );
    expect(describeRunReason(missed, "en")).toMatch(
      /^Missed while ThinnyTT was closed \(planned for 7 Dec.*07:26\)\.$/,
    );
    expect(describeRunReason(missed, "fr")).not.toContain("2026-12-07T");
    expect(describeRunReason(missed, "fr")).not.toContain("\u2014");

    // Any other run shows what the daemon said, as before.
    const skipped: ScheduleRun = {
      ...missed,
      reason: undefined,
      error: "The session of the task is archived.",
    };
    expect(describeRun(skipped, "fr")).toBe("Passée");
    expect(describeRunReason(skipped, "fr")).toBe("The session of the task is archived.");
    expect(describeRunReason({ ...skipped, error: null }, "fr")).toBeNull();
  });
});

describe("The project the creation form opens on", () => {
  test("follows the project picked in the rail when there is one, else offers no project", () => {
    const projects = [{ id: "p-voix" }, { id: "p-comptes" }];
    expect(initialProjectChoice(projects, "p-comptes")).toBe("p-comptes");
    expect(initialProjectChoice(projects, "p-absent")).toBe(NO_PROJECT);
    expect(initialProjectChoice(projects, null)).toBe(NO_PROJECT);
    expect(initialProjectChoice(projects)).toBe(NO_PROJECT);
    expect(initialProjectChoice([], "p-voix")).toBe(NO_PROJECT);
  });
});
