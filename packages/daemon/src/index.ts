import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { RemoteAccessPayload } from "@thinnytt/shared";
import { createDaemonServer } from "./server";
import { runComputerUseMcpServer } from "./computer-use-mcp";
import { createByokKeyStore } from "./byok";
import { createVapidKeyStore } from "./push-notifier";
import { createSecretStore, KEYCHAIN_SERVICE } from "./secrets";

export { ThinnyDatabase } from "./db";
export { ThinnyOrchestrator } from "./orchestrator";
export { AssistantSupervisor, detectLanguage } from "./assistant";
export { createDaemonServer } from "./server";
export { AcpClient, AcpAgentAdapter } from "./adapters/acp-client";
export { ClaudeAdapter } from "./adapters/claude";
export { ZCodeAdapter } from "./adapters/zcode";
export { HermesAdapter } from "./adapters/hermes";
export { CodexAdapter } from "./adapters/codex";
export { ThinnyAdapter } from "./adapters/thinny";

if (import.meta.main) {
  if (process.argv[2] === "computer-use-mcp") {
    // The agents' side of Computer Use: a server that only talks to the daemon's local socket.
    await runComputerUseMcpServer(process.argv.slice(3));
  } else if (process.argv[2] === "pairing-code") {
    // On a machine without a console of its own (a server, a container): asks the daemon that
    // runs for six digits, and says where a phone should open. The token of the daemon is read
    // from its file and shown to no one.
    const stateFile = join(homedir(), ".thinnytt", "daemon.json");
    const state = JSON.parse(readFileSync(stateFile, "utf8")) as { port?: number; token?: string };
    if (!state.port || !state.token) {
      console.error("[thinny-daemon] the daemon left no address in ~/.thinnytt/daemon.json: is it running?");
      process.exit(1);
    }
    const response = await fetch(`http://127.0.0.1:${state.port}/api/remote`, {
      method: "POST",
      headers: { authorization: `Bearer ${state.token}` },
    });
    const body = (await response.json().catch(() => ({}))) as { remote?: RemoteAccessPayload; error?: string };
    if (!response.ok || !body.remote?.pairing) {
      console.error(`[thinny-daemon] no code came: ${body.error ?? `HTTP ${response.status}`}`);
      process.exit(1);
    }
    console.log(`Code for the phone: ${body.remote.pairing.code}  (two minutes, one use)`);
    if (body.remote.addresses.length === 0) {
      console.log("No address was found for this machine: give the phone its address on the network,");
      console.log(`with the port ${body.remote.port}.`);
    } else {
      for (const address of body.remote.addresses) console.log(`To open on the phone: ${address}`);
    }
    console.log("Behind a container or a reverse proxy: the address is that of the machine, with the port opened.");
  } else {
    // The keys of the assistant, its connectors and the BYOK providers live in the Keychain.
    const handle = await createDaemonServer({
      secrets: createSecretStore(),
      byokKeys: createByokKeyStore((account) => createSecretStore(process.env, KEYCHAIN_SERVICE, account)),
      // The pair of VAPID keys of the push messages lives in the Keychain like the other secrets.
      pushKeys: createVapidKeyStore(),
      connectorStores: {
        telegram: createSecretStore(process.env, "thinnytt.telegram", "bot"),
        outlookClient: createSecretStore(process.env, "thinnytt.outlook", "client"),
        outlookTokens: createSecretStore(process.env, "thinnytt.outlook", "refresh"),
        linear: createSecretStore(process.env, "thinnytt.linear", "key"),
        notion: createSecretStore(process.env, "thinnytt.notion", "key"),
        n8n: createSecretStore(process.env, "thinnytt.n8n", "key"),
        composio: createSecretStore(process.env, "thinnytt.composio", "key"),
        openconnector: createSecretStore(process.env, "thinnytt.openconnector", "token"),
        openconnectorAdmin: createSecretStore(process.env, "thinnytt.openconnector", "admin"),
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
