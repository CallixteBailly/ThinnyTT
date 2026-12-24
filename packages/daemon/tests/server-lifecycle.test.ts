// @daemon-test offline
import { expect, spyOn, test } from "bun:test";
import { AssistantFollowUps } from "../src/assistant-followups";
import { ConnectorsService } from "../src/connectors";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { createDaemonServer } from "../src/server";
import { QuietAdapter } from "./support/quietServer";

function fixture() {
  const db = new ThinnyDatabase(":memory:");
  return new ThinnyOrchestrator({
    db, autoDiscoverOnInit: false,
    adapters: {
      claude: new QuietAdapter("claude"), zcode: new QuietAdapter("zcode"),
      hermes: new QuietAdapter("hermes"), acp: new QuietAdapter("acp"),
    },
  });
}

test("a failed bind leaves no polling services and preserves the caller's database", async () => {
  const orchestrator = fixture();
  const bind = spyOn(Bun, "serve").mockImplementation(() => { throw new Error("port unavailable"); });
  const followUps = spyOn(AssistantFollowUps.prototype, "start").mockImplementation(() => {});
  const connectors = spyOn(ConnectorsService.prototype, "start").mockImplementation(() => {});
  const beat = spyOn(orchestrator.awake, "beat");
  try {
    await expect(createDaemonServer({ orchestrator, port: 0, writeDaemonJson: false })).rejects.toThrow("port unavailable");
    expect(followUps).not.toHaveBeenCalled();
    expect(connectors).not.toHaveBeenCalled();
    expect(beat).not.toHaveBeenCalled();
    expect(orchestrator.onScheduledTurn).toBeNull();
    expect(orchestrator.db.listSessions()).toEqual([]);
  } finally {
    bind.mockRestore();
    followUps.mockRestore();
    connectors.mockRestore();
    beat.mockRestore();
    await orchestrator.shutdown();
  }
});

test("concurrent initialization starts a single heartbeat", async () => {
  const orchestrator = fixture();
  const beat = spyOn(orchestrator.awake, "beat");
  try {
    await Promise.all([orchestrator.init(), orchestrator.init()]);
    await orchestrator.init();
    expect(beat).toHaveBeenCalledTimes(1);
  } finally {
    beat.mockRestore();
    await orchestrator.shutdown();
  }
});
