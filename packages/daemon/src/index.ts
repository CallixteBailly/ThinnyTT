import { createDaemonServer } from "./server";
import { runComputerUseMcpServer } from "./computer-use-mcp";
import { createSecretStore } from "./secrets";

export { ThinnyDatabase } from "./db";
export { ThinnyOrchestrator } from "./orchestrator";
export { JarvisSupervisor, detectLanguage } from "./jarvis";
export { createDaemonServer } from "./server";
export { AcpClient, AcpAgentAdapter } from "./adapters/acp-client";
export { ClaudeAdapter } from "./adapters/claude";
export { ZCodeAdapter } from "./adapters/zcode";
export { HermesAdapter } from "./adapters/hermes";

if (import.meta.main) {
  if (process.argv[2] === "computer-use-mcp") {
    // The agents' side of Computer Use: a server that only talks to the daemon's local socket.
    await runComputerUseMcpServer(process.argv.slice(3));
  } else {
    // The keys of the assistant and its connectors live in the Keychain of the machine.
    const handle = await createDaemonServer({
      secrets: createSecretStore(),
      connectorStores: {
        telegram: createSecretStore(process.env, "thinnytt.telegram", "bot"),
        outlookClient: createSecretStore(process.env, "thinnytt.outlook", "client"),
        outlookTokens: createSecretStore(process.env, "thinnytt.outlook", "refresh"),
        linear: createSecretStore(process.env, "thinnytt.linear", "key"),
        notion: createSecretStore(process.env, "thinnytt.notion", "key"),
        n8n: createSecretStore(process.env, "thinnytt.n8n", "key"),
        composio: createSecretStore(process.env, "thinnytt.composio", "key"),
        whatsapp: createSecretStore(process.env, "thinnytt.whatsapp", "token"),
      },
    });
    console.log(
      `[thinny-daemon] listening on ${handle.baseUrl} (pid=${process.pid})`,
    );

    let shuttingDown = false;
    const shutdown = async (signal: string) => {
      if (shuttingDown) return;
      shuttingDown = true;
      console.log(`[thinny-daemon] received ${signal}, shutting down...`);
      await handle.stop();
      process.exit(0);
    };

    process.on("SIGINT", () => {
      void shutdown("SIGINT");
    });
    process.on("SIGTERM", () => {
      void shutdown("SIGTERM");
    });
  }
}
