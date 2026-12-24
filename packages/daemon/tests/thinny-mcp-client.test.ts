import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { mcpToolName, mcpToolsOf, StdioMcpClient } from "../src/thinny-agent/mcp-client";
import type { McpServerSpec } from "../src/adapters/types";
import type { AgentToolContext } from "../src/thinny-agent/types";

// The server of the tests is run by the same bun that runs this suite. Its
// first argument is a marker unique to this run: `pgrep -f <marker>` finds the
// process of this run and none other, and proves a close ended it.
const SERVER_PATH = join(import.meta.dir, "support", "fakeMcpServer.ts");

let markerSeq = 0;
function markerFor(label: string): string {
  markerSeq += 1;
  return `thinny-mcp-test-${label}-${process.pid}-${markerSeq}`;
}

function fakeSpec(marker: string): McpServerSpec {
  return { name: "fake", command: process.execPath, args: [SERVER_PATH, marker] };
}

/** True while a process whose command line holds the marker stands. */
function markerFound(marker: string): boolean {
  return Bun.spawnSync(["pgrep", "-f", marker]).exitCode === 0;
}

/** Waits until no process of the marker stands, and says whether it got there. */
async function untilGone(marker: string, limitMs = 3000): Promise<boolean> {
  const deadline = Date.now() + limitMs;
  while (Date.now() < deadline) {
    if (!markerFound(marker)) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return !markerFound(marker);
}

// A context of the loop: the tools of MCP touch no file, the folder matters not.
const ctx: AgentToolContext = {
  cwd: ".",
  signal: new AbortController().signal,
  readFiles: new Set<string>(),
  home: ".",
};

describe("mcpToolName", () => {
  test("writes the name of a tool of a server the way the model reads it", () => {
    expect(mcpToolName("thinnytt", "computer_screenshot")).toBe("mcp__thinnytt__computer_screenshot");
  });

  test("replaces every character outside letters, digits and the underscore", () => {
    expect(mcpToolName("my-server", "do it")).toBe("mcp__my_server__do_it");
  });
});

describe("StdioMcpClient", () => {
  test("start shakes hands and lists the four tools with their schemas", async () => {
    const client = await StdioMcpClient.start(fakeSpec(markerFor("list")));
    try {
      expect(client.tools.map((tool) => tool.name)).toEqual(["echo", "fail", "slow", "long"]);
      const echo = client.tools.find((tool) => tool.name === "echo");
      const fail = client.tools.find((tool) => tool.name === "fail");
      const slow = client.tools.find((tool) => tool.name === "slow");
      const long = client.tools.find((tool) => tool.name === "long");
      expect(echo?.description).toBe("Answers the text back.");
      expect(echo?.inputSchema).toEqual({
        type: "object",
        properties: { text: { type: "string" } },
        required: ["text"],
      });
      expect(fail?.description).toBe("Always answers an error.");
      expect(fail?.inputSchema).toEqual({ type: "object", properties: {} });
      expect(slow?.description).toBe("Waits five seconds, then answers.");
      expect(slow?.inputSchema).toEqual({ type: "object", properties: {} });
      expect(long?.description).toBe("Answers one hundred thousand characters.");
      expect(long?.inputSchema).toEqual({ type: "object", properties: {} });
    } finally {
      await client.close();
    }
  });

  test("callTool of echo answers the text back, not an error", async () => {
    const client = await StdioMcpClient.start(fakeSpec(markerFor("echo")));
    try {
      expect(await client.callTool("echo", { text: "hi" })).toEqual({ text: "hi", isError: false });
    } finally {
      await client.close();
    }
  });

  test("callTool of fail answers broken with isError", async () => {
    const client = await StdioMcpClient.start(fakeSpec(markerFor("fail")));
    try {
      expect(await client.callTool("fail", {})).toEqual({ text: "broken", isError: true });
    } finally {
      await client.close();
    }
  });

  test("callTool of a tool the server does not hold rejects naming it", async () => {
    const client = await StdioMcpClient.start(fakeSpec(markerFor("unknown")));
    try {
      await expect(client.callTool("nope", {})).rejects.toThrow(/nope/);
    } finally {
      await client.close();
    }
  });

  test("close ends the server: pgrep finds no process of the marker", async () => {
    const marker = markerFor("close");
    const client = await StdioMcpClient.start(fakeSpec(marker));
    try {
      expect(markerFound(marker)).toBe(true);
      await client.close();
      expect(markerFound(marker)).toBe(false);
    } finally {
      await client.close();
    }
  });

  test("a signal aborted after the start closes the server by itself", async () => {
    const marker = markerFor("abort");
    const controller = new AbortController();
    const client = await StdioMcpClient.start(fakeSpec(marker), { signal: controller.signal });
    try {
      expect(markerFound(marker)).toBe(true);
      controller.abort();
      expect(await untilGone(marker)).toBe(true);
    } finally {
      await client.close();
    }
  });

  test("callTool of slow gives up at timeoutMs and says for how long it waited", async () => {
    const client = await StdioMcpClient.start(fakeSpec(markerFor("timeout")), { timeoutMs: 200 });
    try {
      await expect(client.callTool("slow", {})).rejects.toThrow(/0\.2/);
    } finally {
      await client.close();
    }
  });

  test("a program that does not exist fails the start and names it", async () => {
    const command = "/nonexistent/thinny-mcp-ghost";
    await expect(StdioMcpClient.start({ name: "ghost", command, args: [] })).rejects.toThrow(
      /thinny-mcp-ghost/,
    );
  });

  test("a server that dies at start reports its stderr and its exit code", async () => {
    const marker = markerFor("die");
    const failure = await StdioMcpClient.start({
      name: "fake",
      command: process.execPath,
      args: [SERVER_PATH, marker, "die"],
    }).then(
      () => null,
      (err: unknown) => (err instanceof Error ? err : new Error(String(err))),
    );
    expect(failure).not.toBeNull();
    expect(failure?.message).toContain("exited with code 3");
    expect(failure?.message).toContain("no such file or directory");
  });
});

describe("mcpToolsOf", () => {
  test("wraps the tools of the client: names, decide run, run of echo and fail", async () => {
    const client = await StdioMcpClient.start(fakeSpec(markerFor("tools")));
    try {
      const tools = mcpToolsOf("fake", client);
      expect(tools.map((tool) => tool.name)).toEqual([
        "mcp__fake__echo",
        "mcp__fake__fail",
        "mcp__fake__slow",
        "mcp__fake__long",
      ]);
      for (const tool of tools) {
        expect(tool.decide({}, ctx).decision).toBe("run");
      }
      const echo = tools.find((tool) => tool.name === "mcp__fake__echo");
      const fail = tools.find((tool) => tool.name === "mcp__fake__fail");
      expect(echo).toBeDefined();
      expect(fail).toBeDefined();
      if (echo && fail) {
        const ok = await echo.run({ text: "hi" }, ctx);
        expect(ok.ok).toBe(true);
        expect(ok.output).toBe("hi");
        const bad = await fail.run({}, ctx);
        expect(bad.ok).toBe(false);
        expect(bad.output).toContain("broken");
      }
    } finally {
      await client.close();
    }
  });

  test("run of long cuts what the model reads and holds the whole for the page", async () => {
    const client = await StdioMcpClient.start(fakeSpec(markerFor("long")));
    try {
      const tools = mcpToolsOf("fake", client);
      const long = tools.find((tool) => tool.name === "mcp__fake__long");
      expect(long).toBeDefined();
      if (long) {
        const result = await long.run({}, ctx);
        expect(result.ok).toBe(true);
        expect(result.output.length).toBeLessThanOrEqual(30_000);
        expect(result.output).toContain("characters cut");
        expect(result.outputFull?.length).toBe(100_000);
      }
    } finally {
      await client.close();
    }
  });

  test("a call in flight fails at once when the signal of the context fires", async () => {
    const marker = markerFor("cancel-flight");
    const client = await StdioMcpClient.start(fakeSpec(marker));
    try {
      const tools = mcpToolsOf("fake", client);
      const slow = tools.find((tool) => tool.name === "mcp__fake__slow");
      expect(slow).toBeDefined();
      if (slow) {
        const controller = new AbortController();
        const flightCtx: AgentToolContext = { ...ctx, signal: controller.signal };
        const started = Date.now();
        const flight = slow.run({}, flightCtx);
        setTimeout(() => controller.abort(), 100);
        const result = await flight;
        expect(Date.now() - started).toBeLessThan(1000);
        expect(result.ok).toBe(false);
        expect(result.output).toContain("cancelled");
      }
      await client.close();
      expect(markerFound(marker)).toBe(false);
    } finally {
      await client.close();
    }
  });
});
