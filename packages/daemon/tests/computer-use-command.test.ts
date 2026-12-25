import { afterEach, describe, expect, test } from "bun:test";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType, type AssistantRule } from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { ComputerUseService, type ComputerUseRunner } from "../src/computer-use";
import { commandEnd, commandLine, commandProblem, freshText, lineShown, shownCommand } from "../src/computer-use-command";
import { computerUseToolSchemas } from "../src/computer-use-tools";
import { ThinnyDatabase } from "../src/db";
import { AssistantSupervisor } from "../src/assistant";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { evaluateOwnerPolicy } from "../src/policy-guard";

class QuietAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES };

  constructor(agentType: AgentType) {
    this.agentType = agentType;
  }

  public async detect(): Promise<AgentAvailability> {
    return { agentType: this.agentType, installed: false, binaryPath: null, acpAvailable: false, version: "none" };
  }

  public async discoverSessions() {
    return [];
  }

  public startOrContinueTurn(_opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    return {
      handle: { cancel: async () => undefined },
      resultPromise: Promise.resolve({
        ok: false,
        nativeSessionId: null,
        outputText: "",
        summary: "",
        error: "not started in this test",
      }),
    };
  }
}

const out = (data: unknown) => ({ exitCode: 0, stdout: JSON.stringify(data), stderr: "" });

/**
 * A terminal that stands in for macOS: its text is what the helper would read, and what is typed
 * with Enter is handed to `onEnter`, the shell of the test.
 */
class FakeTerminal {
  text = "Last login: Monday\n➜  ";
  calls: string[][] = [];
  onEnter: ((typed: string) => void) | null = null;

  readonly runner: ComputerUseRunner = async (args) => {
    this.calls.push(args);
    const value = (flag: string) => args[args.indexOf(flag) + 1] ?? "";
    switch (args[0]) {
      case "ax-tree":
        return out({ ok: true, nodes: [], texts: [this.text] });
      case "open-app":
        return out({ ok: true, name: value("--app") });
      case "type": {
        this.text += value("--text");
        if (args.includes("--enter")) this.onEnter?.(value("--text"));
        return out({ ok: true, length: value("--text").length, cleared: false, entered: args.includes("--enter") });
      }
      default:
        return out({ ok: false, error: `unexpected ${args[0]}` });
    }
  };

  service(): ComputerUseService {
    return new ComputerUseService({ getConfig: () => ({ enabled: true, requireApproval: false }), runner: this.runner });
  }

  subcommands(): string[] {
    return this.calls.map((call) => call[0]);
  }
}

let orchestrator: ThinnyOrchestrator | null = null;

afterEach(async () => {
  if (orchestrator) {
    orchestrator.clearComputerUseSteps();
    await orchestrator.shutdown();
    orchestrator = null;
  }
});

async function start(computerUse: ComputerUseService): Promise<AssistantSupervisor> {
  const db = new ThinnyDatabase(":memory:");
  db.updateSettings({ assistantProvider: "deterministic", language: "fr", computerUseEnabled: true });
  orchestrator = new ThinnyOrchestrator({
    db,
    autoDiscoverOnInit: false,
    adapters: { claude: new QuietAdapter("claude"), hermes: new QuietAdapter("hermes") },
    computerUse,
  });
  await orchestrator.init();
  return new AssistantSupervisor(orchestrator);
}

describe("the text of a window, whole", () => {
  test("the text of the text areas of the window is read whole", async () => {
    const term = new FakeTerminal();
    const res = await term.service().readText("Terminal");
    expect(res).toEqual({ ok: true, text: "Last login: Monday\n➜  " });
    expect(term.calls[0]).toEqual(["ax-tree", "--app", "Terminal", "--max-depth", "12", "--max-nodes", "300"]);
  });

  test("with a helper that gives no whole text, the cut value of the tree is read", async () => {
    const service = new ComputerUseService({
      getConfig: () => ({ enabled: true, requireApproval: false }),
      runner: async () => out({ ok: true, nodes: [{ role: "AXTextArea", value: "cut at two hu" }] }),
    });
    expect(await service.readText()).toEqual({ ok: true, text: "cut at two hu" });
  });

  test("when the helper fails, the text is not read and the reason comes", async () => {
    const service = new ComputerUseService({
      getConfig: () => ({ enabled: true, requireApproval: false }),
      runner: async () => out({ ok: false, error: "Accessibility permission required" }),
    });
    expect(await service.readText("Terminal")).toEqual({
      ok: false,
      text: "",
      error: "Accessibility permission required",
    });
  });
});

describe("what is typed for a command", () => {
  test("a command is closed by a line that prints the status the shell gives it", () => {
    expect(commandLine("ls -la")).toEqual({ line: ' ls -la; echo " thinny:end:$?"', marked: true });
    // Started in the background, or left open by a pipe: nothing can be appended.
    expect(commandLine("npm run dev &")).toEqual({ line: " npm run dev &", marked: false });
    expect(commandLine("cat notes | ")).toEqual({ line: " cat notes |", marked: false });
    expect(commandLine("echo done;")).toEqual({ line: ' echo done; echo " thinny:end:$?"', marked: true });
  });

  test("the line is typed with a space first, so that a shell completing from its history has nothing to show", async () => {
    expect(commandLine(" echo ok").line).toBe(' echo ok; echo " thinny:end:$?"');
    // The user and the model read the command, without that space.
    expect(shownCommand(' echo ok; echo " thinny:end:$?"')).toBe("echo ok");
    expect(shownCommand(" npm run dev &")).toBe("npm run dev &");

    // What zsh-autosuggestions did on 2026-12-19: a line that begins with "echo " is the start of
    // an old line of the history, whose rest is shown under the prompt and stays there.
    const term = new FakeTerminal();
    const spill = (typed: string) => (typed.startsWith("echo ") ? "y the following UI components:" : "");
    term.onEnter = (typed) => {
      term.text += `\nok${spill(typed)}\n thinny:end:0\n➜  `;
    };
    const res = await term.service().runCommand({ command: "echo ok" }, { pollMs: 5 });
    expect(res.output).toBe("ok");
  });

  test("the command is read without the line that marks its end, and its line is looked for in the window", () => {
    const { line } = commandLine("du -sh ~/Documents");
    expect(shownCommand(line)).toBe("du -sh ~/Documents");
    expect(shownCommand("npm run dev &")).toBe("npm run dev &");
    expect(lineShown(`➜  ${line}\n22G\n`, line)).toBe(true);
    expect(lineShown("➜  cat autre-chose\n", line)).toBe(false);
  });

  test("a command that cannot be typed alone is refused, and nothing reaches macOS", async () => {
    expect(commandProblem("   ")).toContain("required");
    expect(commandProblem("echo a\necho b")).toContain("one line");
    expect(commandProblem("x".repeat(500))).toContain("too long");
    expect(commandProblem("ls \\")).toContain("backslash");
    expect(commandProblem("du -h -d 1 ~/Documents | sort -rh")).toBeNull();

    const term = new FakeTerminal();
    const res = await term.service().runCommand({ command: "echo a\necho b" }, { pollMs: 5 });
    expect(res.ok).toBe(false);
    expect(term.calls).toHaveLength(0);
  });

  test("the end of a command is read in what appeared since its line", () => {
    const line = commandLine("ls").line;
    const fresh = `${line}\nfile-a\nfile-b\n thinny:end:0\n➜  `;
    expect(commandEnd(fresh, line)).toEqual({ output: "file-a\nfile-b", exitCode: 0 });
    // The line itself holds the marker unexpanded: it is not the end.
    expect(commandEnd(line, line)).toBeNull();
    expect(commandEnd(`${line}\nrunning\n`, line)).toBeNull();
  });

  test("what appeared is read from the line that was typed, even when the scrollback moved", () => {
    const line = commandLine("du -sh ~/Library").line;
    expect(freshText("➜  \n" + line + "\n52G\n", "➜  \n", line)).toBe(`${line}\n52G\n`);
    const trimmed = "older lines gone\n➜  " + line + "\n52G\n";
    expect(freshText(trimmed, "Last login\n➜  ", line)).toBe(`${line}\n52G\n`);
  });
});

describe("a command run in the Terminal", () => {
  test("it is typed in front of the user, run, and what it printed comes back", async () => {
    const term = new FakeTerminal();
    term.onEnter = () => {
      term.text += "\nfile-a\nfile-b\n thinny:end:0\n➜  ";
    };
    const res = await term.service().runCommand({ command: "ls" }, { pollMs: 5 });
    expect(res.ok).toBe(true);
    expect(res.output).toBe("file-a\nfile-b");
    expect(res.exitCode).toBe(0);
    expect(res.stillRunning).toBe(false);
    expect(res.truncated).toBe(false);
    expect(res.typed).toBe(' ls; echo " thinny:end:$?"');
    // The text is read before, the application comes to the front, the line is typed and entered,
    // then the text is read again.
    expect(term.subcommands()).toEqual(["ax-tree", "open-app", "type", "ax-tree"]);
    expect(term.calls[1]).toEqual(["open-app", "--app", "Terminal"]);
    expect(term.calls[2]).toEqual(["type", "--text", ' ls; echo " thinny:end:$?"', "--enter"]);
  });

  test("the status the shell gives the command comes with what it printed", async () => {
    const term = new FakeTerminal();
    term.onEnter = () => {
      term.text += "\ncat: nope: No such file or directory\n thinny:end:1\n➜  ";
    };
    const res = await term.service().runCommand({ command: "cat nope" }, { pollMs: 5 });
    expect(res.exitCode).toBe(1);
    expect(res.output).toBe("cat: nope: No such file or directory");
  });

  test("a command that ends later than the first read is waited for", async () => {
    const term = new FakeTerminal();
    term.onEnter = () => {
      setTimeout(() => {
        term.text += "\n22G\tDocuments\n thinny:end:0\n➜  ";
      }, 60);
    };
    const res = await term.service().runCommand({ command: "du -sh ~/Documents", waitMs: 2000 }, { pollMs: 5 });
    expect(res.stillRunning).toBe(false);
    expect(res.output).toBe("22G\tDocuments");
  });

  test("a command that has not ended when the wait runs out is said to run still", async () => {
    const term = new FakeTerminal();
    const res = await term.service().runCommand({ command: "sleep 30", waitMs: 200 }, { pollMs: 5 });
    expect(res.ok).toBe(true);
    expect(res.stillRunning).toBe(true);
    expect(res.exitCode).toBeNull();
    expect(res.output).toBe("");
    expect(res.typed).toBe(' sleep 30; echo " thinny:end:$?"');
  });

  test("a command started in the background is typed as it is, and nothing is waited for", async () => {
    const term = new FakeTerminal();
    term.onEnter = () => {
      term.text += "\n[1] 4242\n➜  ";
    };
    const res = await term.service().runCommand({ command: "npm run dev &" }, { pollMs: 5 });
    expect(res.ok).toBe(true);
    expect(res.typed).toBe(" npm run dev &");
    expect(res.stillRunning).toBe(false);
    expect(res.exitCode).toBeNull();
  });

  test("what a command printed is cut for the model, and said to be", async () => {
    const term = new FakeTerminal();
    const printed = Array.from({ length: 400 }, (_, index) => `line-${index} ${"x".repeat(40)}`).join("\n");
    term.onEnter = () => {
      term.text += `\n${printed}\n thinny:end:0\n➜  `;
    };
    const res = await term.service().runCommand({ command: "cat big.log" }, { pollMs: 5 });
    expect(res.output.length).toBeLessThanOrEqual(8000);
    expect(res.truncated).toBe(true);
    expect(res.totalChars).toBe(printed.length);
  });

  test("when the application cannot be opened, nothing is typed", async () => {
    const service = new ComputerUseService({
      getConfig: () => ({ enabled: true, requireApproval: false }),
      runner: async (args) => (args[0] === "open-app" ? out({ ok: false, error: "Application not found" }) : out({ ok: true })),
    });
    const res = await service.runCommand({ command: "ls" }, { pollMs: 5 });
    expect(res.ok).toBe(false);
    expect(res.error).toBe("Application not found");
  });
});

describe("the Slime after a command", () => {
  test("stopping the daemon while a step is still shown on the Slime leaves no timer behind", async () => {
    const term = new FakeTerminal();
    const assistant = await start(term.service());
    await assistant.executeTool("computer_run_command", { command: "echo ok", waitMs: 200 });
    const live = orchestrator as unknown as { computerUseClearTimer: ReturnType<typeof setTimeout> | null };
    // The step stays a few seconds on the Slime, then goes.
    expect(live.computerUseClearTimer).not.toBeNull();
    await orchestrator!.shutdown();
    orchestrator = null;
    // Past the stop nothing may touch the base, which is closed.
    expect(live.computerUseClearTimer).toBeNull();
  });
});

describe("the command tool of the assistant", () => {
  test("it is offered with the Computer Use tools only when asked for, as the assistant does", () => {
    const names = (options: Parameters<typeof computerUseToolSchemas>[0]) =>
      computerUseToolSchemas(options).map((tool) => tool.name);
    // The agents have a shell of their own: the tool is not lent to them by default.
    expect(names({})).not.toContain("computer_run_command");
    expect(names({ vision: false, command: true })).toContain("computer_run_command");
  });

  test("through the assistant, the model receives what the command printed", async () => {
    const term = new FakeTerminal();
    term.onEnter = () => {
      term.text += "\n22G\t/Users/me/Documents\n thinny:end:0\n➜  ";
    };
    const assistant = await start(term.service());
    const res = await assistant.executeTool("computer_run_command", { command: "du -sh ~/Documents" });
    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({ output: "22G\t/Users/me/Documents", exitCode: 0, stillRunning: false });
    expect(res.action.ok).toBe(true);
    expect(String(res.action.summary)).toContain("exit 0");
  });

  test("through the assistant, a command that runs still is said so, with what it printed so far", async () => {
    const term = new FakeTerminal();
    term.onEnter = () => {
      term.text += "\n 10%\n";
    };
    const assistant = await start(term.service());
    const res = await assistant.executeTool("computer_run_command", { command: "sleep 30", waitMs: 200 });
    expect(res.ok).toBe(true);
    expect(res.result).toMatchObject({ output: " 10%", stillRunning: true, exitCode: null });
  });

  test("through the assistant, a command that cannot be typed is refused with its reason", async () => {
    const term = new FakeTerminal();
    const assistant = await start(term.service());
    const res = await assistant.executeTool("computer_run_command", { command: "" });
    expect(res.ok).toBe(false);
    expect(res.action.ok).toBe(false);
    expect(String(res.action.summary)).toContain("required");
    expect(term.calls).toHaveLength(0);
  });

  test("an owner rule about Computer Use covers the command tool", () => {
    const rule: AssistantRule = {
      id: "r1",
      text: "Never use computer type on my Mac",
      category: "approval",
      enabled: true,
      createdAt: "2026-12-19T00:00:00.000Z",
      updatedAt: "2026-12-19T00:00:00.000Z",
    };
    // A tool that only reads is never stopped: both answers prove the command is one that acts.
    expect(evaluateOwnerPolicy({ toolName: "computer_run_command", args: { command: "ls" }, rules: [rule] }).decision).toBe(
      "deny",
    );
    const askFirst: AssistantRule = { ...rule, id: "r2", text: "Ask before any computer use", category: "approval" };
    expect(
      evaluateOwnerPolicy({ toolName: "computer_run_command", args: { command: "ls" }, rules: [askFirst] }).decision,
    ).toBe("confirm");
  });
});

describe("the guide tool of the assistant", () => {
  test("the assistant draws a mark with computer_guide, and nothing reaches macOS", async () => {
    const calls: string[][] = [];
    const service = new ComputerUseService({
      getConfig: () => ({ enabled: true, requireApproval: false, mode: "guide" }),
      runner: async (args) => {
        calls.push(args);
        return out({ ok: true });
      },
    });
    const assistant = await start(service);
    const res = await assistant.executeTool("computer_guide", {
      ink: "circle",
      rect: { x: 10, y: 10, width: 100, height: 50 },
    });
    expect(res.ok).toBe(true);
    expect(res.action.ok).toBe(true);
    // A mark is drawn by the shell: the helper never runs for it.
    expect(calls).toEqual([]);
  });

  test("computer_click_element carries press to the helper, and an uncertain press is said", async () => {
    const calls: string[][] = [];
    const service = new ComputerUseService({
      getConfig: () => ({ enabled: true, requireApproval: false }),
      runner: async (args) => {
        calls.push(args);
        const sub = args[0] ?? "";
        if (sub === "activity") {
          return out({
            ok: true,
            pointer: { x: 1, y: 1 },
            sinceKeyDown: 38000,
            sinceLeftMouseDown: 38000,
            sinceRightMouseDown: 38000,
            sinceScrollWheel: 38000,
          });
        }
        if (sub === "screen-signature") {
          return out({ ok: true, columns: 64, rows: 36, cells: Buffer.alloc(64 * 36).toString("base64") });
        }
        if (sub === "click-element") {
          return out({
            ok: true,
            app: "Notes",
            x: 120,
            y: 80,
            matched: { title: "Envoyer" },
            totalMatches: 1,
            pressedBy: "mouse",
            verified: false,
            uncertain: true,
            rect: { x: 100, y: 60, width: 40, height: 20 },
          });
        }
        return out({ ok: true });
      },
    });
    const assistant = await start(service);
    const res = await assistant.executeTool("computer_click_element", { query: "Envoyer", press: "mouse" });
    const call = calls.find((entry) => entry[0] === "click-element");
    expect(call).toContain("--press");
    expect(call).toContain("mouse");
    expect(res.ok).toBe(true);
    // What the model reads keeps the fields of the helper and the warning about the press.
    const result = res.result as Record<string, unknown>;
    expect(result.pressedBy).toBe("mouse");
    expect(result.verified).toBe(false);
    expect(String(result.note)).toContain("may have run");
  });
});
