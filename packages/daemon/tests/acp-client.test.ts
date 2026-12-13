import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AcpClient, extractAcpUpdateText } from "../src/adapters/acp-client";

const tempDirs: string[] = [];

function createMockAcpServerScript(): string {
  const dir = mkdtempSync(join(tmpdir(), "thinny-acp-test-"));
  tempDirs.push(dir);
  const scriptPath = join(dir, "mock-acp-agent.ts");

  const code = `
const decoder = new TextDecoder();
let buffer = "";
let pendingPrompt = null;
let permissionReqId = 500;

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + "\\n");
}

process.stdin.on("data", (chunk) => {
  buffer += typeof chunk === "string" ? chunk : decoder.decode(chunk);
  let nl = buffer.indexOf("\\n");
  while (nl !== -1) {
    const line = buffer.slice(0, nl).trim();
    buffer = buffer.slice(nl + 1);
    if (line) handleLine(line);
    nl = buffer.indexOf("\\n");
  }
});

function handleLine(line) {
  const msg = JSON.parse(line);

  // Response to our permission request
  if (msg.id === permissionReqId && !msg.method) {
    const outcome = msg.result?.outcome;
    const allowed = outcome?.outcome === "selected" && outcome?.optionId === "allow-once";
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: pendingPrompt.sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: {
            type: "text",
            text: allowed ? "Permission granted and executed." : "Permission denied by user.",
          },
        },
      },
    });
    send({
      jsonrpc: "2.0",
      id: pendingPrompt.id,
      result: { stopReason: allowed ? "end_turn" : "refusal" },
    });
    pendingPrompt = null;
    return;
  }

  if (msg.method === "initialize") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: "mock-acp", version: "1.0.0" },
      },
    });
    return;
  }

  if (msg.method === "session/new") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: { sessionId: "acp-sess-42" },
    });
    return;
  }

  if (msg.method === "session/prompt") {
    const promptText = msg.params?.prompt?.[0]?.text ?? "";
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: msg.params.sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "Starting: " + promptText + " | " },
        },
      },
    });

    if (promptText.includes("NEEDS_PERMISSION")) {
      pendingPrompt = { id: msg.id, sessionId: msg.params.sessionId };
      permissionReqId += 1;
      send({
        jsonrpc: "2.0",
        id: permissionReqId,
        method: "session/request_permission",
        params: {
          sessionId: msg.params.sessionId,
          toolCall: { toolCallId: "tc-1", title: "Run rm -rf build", kind: "execute" },
          options: [
            { optionId: "allow-once", name: "Allow once", kind: "allow_once" },
            { optionId: "reject-once", name: "Reject", kind: "reject_once" },
          ],
        },
      });
      return;
    }

    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: { stopReason: "end_turn" },
    });
  }
}
`;
  writeFileSync(scriptPath, code, "utf8");
  return scriptPath;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("AcpClient JSON-RPC 2.0 over stdio", () => {
  test("performs initialize, session/new, session/prompt, session/update, and session/request_permission allow round-trip", async () => {
    const scriptPath = createMockAcpServerScript();
    const receivedDeltas: string[] = [];
    const permissionPrompts: string[] = [];

    const client = new AcpClient({
      command: [process.execPath, "run", scriptPath],
      requestTimeoutMs: 10_000,
      onSessionUpdate: (params) => {
        const extracted = extractAcpUpdateText(params);
        if (extracted.delta) {
          receivedDeltas.push(extracted.delta);
        }
      },
      onRequestPermission: async (params) => {
        permissionPrompts.push(params.toolCall?.title ?? "unknown");
        return "allow";
      },
    });

    try {
      const initRes = await client.initialize();
      expect(initRes.protocolVersion).toBe(1);

      const sessionRes = await client.newSession(process.cwd());
      expect(sessionRes.sessionId).toBe("acp-sess-42");

      const promptRes = await client.prompt(sessionRes.sessionId, "NEEDS_PERMISSION clean build");
      expect(promptRes.stopReason).toBe("end_turn");
      expect(permissionPrompts).toEqual(["Run rm -rf build"]);
      expect(receivedDeltas.join("")).toContain("Starting: NEEDS_PERMISSION clean build");
      expect(receivedDeltas.join("")).toContain("Permission granted and executed.");
    } finally {
      await client.close();
    }
  });

  test("handles permission denial cleanly over JSON-RPC", async () => {
    const scriptPath = createMockAcpServerScript();
    const receivedDeltas: string[] = [];

    const client = new AcpClient({
      command: [process.execPath, "run", scriptPath],
      requestTimeoutMs: 10_000,
      onSessionUpdate: (params) => {
        const extracted = extractAcpUpdateText(params);
        if (extracted.delta) receivedDeltas.push(extracted.delta);
      },
      onRequestPermission: async () => "deny",
    });

    try {
      await client.initialize();
      const { sessionId } = await client.newSession(process.cwd());
      const res = await client.prompt(sessionId, "NEEDS_PERMISSION drop db");
      expect(res.stopReason).toBe("refusal");
      expect(receivedDeltas.join("")).toContain("Permission denied by user.");
    } finally {
      await client.close();
    }
  });
});
