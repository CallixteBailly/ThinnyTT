import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CAPABILITIES, REPORT_VOCABULARY, type AgentCapabilities, type AgentType } from "@thinnytt/shared";
import { summarizeTurnOutput } from "../src/adapters/types";
import type { AgentAdapter, DiscoveredSession, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { CLOSING_NOTE, ROUTINE_NOTE, closesWithReport, withClosingNote } from "../src/task-recap";
import { withoutSpecialist } from "./support/brief";

describe("The summary of a finished turn", () => {
  test("leads with the recap when the agent wrote one", () => {
    const answer = "Analyse longue de la boîte.\n```recap\n- 12 messages ce matin.\n- 3 à traiter.\n```\nDétail technique.";
    expect(summarizeTurnOutput(answer)).toBe("12 messages ce matin.");
  });

  test("is the start of the answer when there is no recap", () => {
    expect(summarizeTurnOutput("Réponse directe, sans bloc.")).toBe("Réponse directe, sans bloc.");
    expect(summarizeTurnOutput("")).toBe("");
    expect(summarizeTurnOutput("x".repeat(400))).toHaveLength(180);
  });

  test("leads with the recap even when a report page comes first, and names the page when it is alone", () => {
    const answer = [
      "```report",
      "<h1>Trois dépendances à mettre à jour</h1>",
      '<p class="r-lead">Rien d\'urgent.</p>',
      "```",
      "```recap",
      "- Trois dépendances plus récentes.",
      "```",
      "Détail technique.",
    ].join("\n");
    expect(summarizeTurnOutput(answer)).toBe("Trois dépendances plus récentes.");
    expect(summarizeTurnOutput('```report\n<h1>Boîte &agrave; jour</h1>\n<p>Rien à faire.</p>\n```')).toBe("Boîte à jour");
    // The HTML of a page never leaks into a summary: its title stands in when no recap came.
    expect(summarizeTurnOutput("Avant\n```report\n<h1>Titre</h1>\n<p>Du texte</p>\n```\nAprès")).toBe("Titre");
  });
});

describe("The report signal of a finished answer", () => {
  test("is raised by a recap or by a report page, alone or together, never by an open block", () => {
    expect(closesWithReport("```recap\n- Fait.\n```")).toBe(true);
    expect(closesWithReport("```report\n<h1>Fait</h1>\n```")).toBe(true);
    expect(closesWithReport("Réponse directe.")).toBe(false);
    expect(closesWithReport("```report\n<h1>En cours")).toBe(false);
  });
});

/** Writes down the order of each turn and answers at once. */
class RecordingAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public readonly capabilities: AgentCapabilities;
  public readonly opts: StartTurnOptions[] = [];

  constructor(agentType: AgentType, mcpServers = false) {
    this.agentType = agentType;
    // Runnable unattended, so the tasks of this file may run it.
    this.capabilities = { ...DEFAULT_CAPABILITIES, mcpServers, deniedTools: mcpServers, unattended: true };
  }

  public async detect() {
    return { agentType: this.agentType, installed: true, binaryPath: `/mock/${this.agentType}`, acpAvailable: false, version: "1.0.0" };
  }

  public async discoverSessions(): Promise<DiscoveredSession[]> {
    return [];
  }

  public startOrContinueTurn(opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    // The block of the specialist the order goes to is set aside: these tests read the closing note.
    this.opts.push({ ...opts, prompt: withoutSpecialist(opts.prompt) });
    return {
      handle: { cancel: async () => undefined },
      resultPromise: Promise.resolve({ ok: true, nativeSessionId: `native-${this.opts.length}`, outputText: "done", summary: "done" }),
    };
  }
}

describe("The closing note of a task", () => {
  let dir = "";
  let orchestrator: ThinnyOrchestrator | null = null;
  afterEach(async () => {
    if (orchestrator) await orchestrator.shutdown();
    orchestrator = null;
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = "";
  });

  const build = async () => {
    dir = mkdtempSync(join(tmpdir(), "thinny-recap-"));
    const db = new ThinnyDatabase(join(dir, "daemon.sqlite"));
    const claude = new RecordingAdapter("claude", true);
    // The other adapters are replaced too: left real, the discovery would read the sessions of this Mac.
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude, zcode: new RecordingAdapter("zcode"), hermes: new RecordingAdapter("hermes") },
    });
    await orchestrator.init();
    return { db, claude, orch: orchestrator };
  };

  test("is added to a scheduled order, never to a typed one", async () => {
    const { db, claude, orch } = await build();
    const task = orch.schedules.create({
      title: "Outlook",
      prompt: "Résume mes mails dans Outlook",
      agentType: "claude",
      timing: { kind: "once", at: "2099-01-01T08:00:00Z" },
    });
    const run = await orch.schedules.runNow(task.id);
    const sessionId = run && "sessionId" in run ? (run.sessionId ?? "") : "";
    // The skills of the base may brief the order first, and its specialist before them: the note is
    // checked as the last words of the order, not against the bare order.
    const sent = withoutSpecialist(claude.opts[0]?.prompt ?? "");
    expect(sent.startsWith("Résume mes mails dans Outlook")).toBe(true);
    expect(sent.endsWith(CLOSING_NOTE + ROUTINE_NOTE)).toBe(true);
    // The rest of the note, for a task whose page follows its runs, asks when work is left running
    // and what would improve the task: a proposal is validated on the page, never applied as it came.
    expect(ROUTINE_NOTE.indexOf("language is `pending`")).toBeLessThan(ROUTINE_NOTE.indexOf("language is `proposals`"));
    expect(ROUTINE_NOTE).toContain("validates or refuses");
    expect(ROUTINE_NOTE).not.toContain("\u2014");
    expect(withClosingNote("Fais ceci")).toBe(`Fais ceci${CLOSING_NOTE}`);
    // The note asks for a page of HTML written for the order, built from the vocabulary of the app,
    // then for the recap.
    expect(CLOSING_NOTE.indexOf("language is `report`")).toBeLessThan(CLOSING_NOTE.indexOf("language is `recap`"));
    expect(CLOSING_NOTE).toContain(`Tags allowed: ${REPORT_VOCABULARY.tags.join(" ")}`);
    for (const name of REPORT_VOCABULARY.layouts) expect(CLOSING_NOTE).toContain(name);
    expect(CLOSING_NOTE).not.toContain("\u2014");
    // The transcript keeps the order as it was written.
    expect(db.listMessages(sessionId).find((message) => message.role === "user")?.content).toBe("Résume mes mails dans Outlook");

    // The first turn ends before the typed one goes.
    for (let tries = 0; tries < 100 && db.getSession(sessionId)?.status === "running"; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await orch.sendMessageToSession(sessionId, "et maintenant ?").turnPromise;
    const typed = claude.opts[1]?.prompt ?? "";
    expect(typed.startsWith("et maintenant ?")).toBe(true);
    expect(typed.includes("end your reply with two fenced code blocks")).toBe(false);
  });
});
