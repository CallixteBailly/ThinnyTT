import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readinessSentence } from "@thinnytt/shared";
import { ComputerUseService } from "../src/computer-use";
import { GUIDE_TURN_PROMPT, AssistantSupervisor } from "../src/assistant";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { ThinnyDatabase } from "../src/db";

const EMPTY_CELLS = Buffer.alloc(64 * 36).toString("base64");

const open: ThinnyOrchestrator[] = [];

afterEach(async () => {
  while (open.length > 0) {
    const orchestrator = open.pop()!;
    await orchestrator.shutdown();
  }
});

function makeAssistant(options: { computerUse?: ComputerUseService } = {}): { db: ThinnyDatabase; orchestrator: ThinnyOrchestrator; assistant: AssistantSupervisor } {
  const db = new ThinnyDatabase(":memory:");
  db.updateSettings({ assistantProvider: "deterministic", language: "fr", computerUseEnabled: true });
  const orchestrator = new ThinnyOrchestrator({
    db,
    autoDiscoverOnInit: false,
    // The clocks go to a folder of the test, never to ~/.thinnytt, and the readiness writes no file.
    voiceRunsDir: mkdtempSync(join(tmpdir(), "thinnytt-runs-")),
    readinessFilePath: "",
    ...(options.computerUse ? { computerUse: options.computerUse } : {}),
  });
  open.push(orchestrator);
  const assistant = new AssistantSupervisor(orchestrator);
  return { db, orchestrator, assistant };
}

describe("the guide order of one turn", () => {
  test("a montre moi turn refuses the acting tools for that turn alone", async () => {
    const { assistant } = makeAssistant();
    const pending = assistant.handleMessage({
      text: "montre moi où est le bouton envoyer",
      source: "voice",
      language: "fr",
      voice: { requestId: "guide-turn-1", wakeWord: true },
    });
    // The flag of the turn is set as the request begins.
    expect(assistant.guideTurnActive).toBe(true);
    const during = await assistant.executeTool("computer_click", { x: 10, y: 20 });
    expect(during.ok).toBe(false);
    expect(during.result).toMatchObject({ refused: true, reason: "guide_mode" });
    await pending;
    expect(assistant.guideTurnActive).toBe(false);
    // The next turn acts again: the refusal held for that turn alone.
    const after = await assistant.executeTool("computer_click", { x: 30, y: 40 });
    expect(after.result).not.toMatchObject({ reason: "guide_mode" });
    expect(after.result).not.toMatchObject({ refused: true });
  });

  test("the prompt of the guide turn carries the sentence, and an ordinary turn does not", async () => {
    const { assistant } = makeAssistant();
    const pending = assistant.handleMessage({
      text: "montre moi où est le bouton envoyer",
      source: "voice",
      language: "fr",
      voice: { requestId: "guide-turn-2", wakeWord: true },
    });
    expect(assistant.buildSystemPrompt("fr", [])).toContain(GUIDE_TURN_PROMPT);
    await pending;

    const plain = assistant.handleMessage({
      text: "quelle heure est-il",
      source: "voice",
      language: "fr",
      voice: { requestId: "plain-turn-1", wakeWord: true },
    });
    expect(assistant.guideTurnActive).toBe(false);
    expect(assistant.buildSystemPrompt("fr", [])).not.toContain(GUIDE_TURN_PROMPT);
    await plain;
  });

  test("for_me false: the order ends without a turn and the clocks count it as ignored", async () => {
    const { assistant, orchestrator } = makeAssistant();
    const reply = await assistant.handleMessage({
      text: "je pense que oui",
      source: "voice",
      language: "fr",
      voice: { requestId: "ignore-1" },
    });
    expect(reply.replyText).toBe("Je ne crois pas que c'etait pour moi.");
    expect(reply.speechText).toBe("Je ne crois pas que c'etait pour moi.");
    // The summary of clocks of the request carries ignored: true.
    const report = orchestrator.voiceClocks.latency(1);
    expect(report.ignored).toBe(1);
  });

  test("for_me is not asked with the wake word or the key", async () => {
    const { assistant } = makeAssistant();
    const byWake = await assistant.handleMessage({
      text: "je pense que oui",
      source: "voice",
      language: "fr",
      voice: { requestId: "wake-1", wakeWord: true },
    });
    expect(byWake.replyText).not.toBe("Je ne crois pas que c'etait pour moi.");
    const byKey = await assistant.handleMessage({
      text: "je pense que oui",
      source: "voice",
      language: "fr",
      voice: { requestId: "key-1", startedBy: "hotkey_hold" },
    });
    expect(byKey.replyText).not.toBe("Je ne crois pas que c'etait pour moi.");
  });

  test("a permission error gains the readiness sentence and the Open Settings action", async () => {
    const service = new ComputerUseService({
      getConfig: () => ({ enabled: true, requireApproval: false, mode: "live" }),
      runner: async (args) => {
        const sub = args[0] ?? "";
        if (sub === "status") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({ ok: true, accessibility: true, screenRecording: true, screenWidth: 1440, screenHeight: 900 }),
            stderr: "",
          };
        }
        if (sub === "activity") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({ ok: true, pointer: { x: 1, y: 1 }, sinceKeyDown: 38000, sinceLeftMouseDown: 38000, sinceRightMouseDown: 38000, sinceScrollWheel: 38000 }),
            stderr: "",
          };
        }
        return {
          exitCode: 0,
          stdout: JSON.stringify({ ok: false, error: "Cannot open the application: the Accessibility permission is missing for ThinnyTT." }),
          stderr: "",
        };
      },
    });
    const { assistant } = makeAssistant({ computerUse: service });
    const reply = await assistant.handleMessage({ text: "ouvre Notes", source: "text", language: "fr" });
    expect(reply.replyText).toContain(readinessSentence("accessibility", "fr"));
    const action = reply.actions.find((entry) => entry.tool === "open_settings");
    expect(action).toMatchObject({ tool: "open_settings", ok: true, summary: "Ouvrir Réglages", target: "accessibility" });
  });
});
