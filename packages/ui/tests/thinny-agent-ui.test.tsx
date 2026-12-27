import { afterAll, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DEFAULT_CAPABILITIES,
  DEFAULT_SETTINGS,
  type AgentMatrixEntry,
  type AgentType,
  type ModelsCatalogPayload,
  type ThinnySettings,
} from "@thinnytt/shared";
import { effectiveDefaultAgent } from "../src/agentDefaults";
import { api } from "../src/api";
import { NewSessionPanel, newSessionAgentOptions } from "../src/components/NewSessionPanel";
import { scheduleAgentOptions } from "../src/components/SchedulesPanel";
import { AgentsPane } from "../src/components/settings/AgentsPane";
import { SettingsProvider, type SettingsBag } from "../src/components/settings/primitives";
import { AGENT_LABELS, dict, LangProvider, tr, type TKey, type Translate } from "../src/i18n";
import { SETTINGS_STRINGS } from "../src/settingsStrings";

// Rendered once, without a browser: the daemon is never asked, so what shows is what shows first.
// The part that needs a real form (the submit of a new session) mounts on happy-dom, on the
// pattern of live-line-mounted.test.tsx.

const globalAny = globalThis as unknown as Record<string, unknown>;
const GLOBAL_NAMES = ["window", "document", "navigator", "HTMLElement", "HTMLIFrameElement", "Element", "Node", "getComputedStyle"];
const savedGlobals: Record<string, unknown> = {};
for (const name of GLOBAL_NAMES) savedGlobals[name] = globalAny[name];

afterAll(() => {
  for (const name of GLOBAL_NAMES) {
    if (savedGlobals[name] === undefined) delete globalAny[name];
    else globalAny[name] = savedGlobals[name];
  }
});

const win = new Window();
const doc = win.document;
globalAny.window = win;
globalAny.document = doc;
globalAny.navigator = win.navigator;
globalAny.HTMLElement = win.HTMLElement;
globalAny.HTMLIFrameElement = win.HTMLIFrameElement;
globalAny.Element = win.Element;
globalAny.Node = win.Node;
globalAny.getComputedStyle = win.getComputedStyle.bind(win);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const tEn: Translate = (key, vars) => tr("en", key, vars);
const tFr: Translate = (key, vars) => tr("fr", key, vars);

/** One entry of the matrix, with no more than the test needs. */
const entry = (agentType: AgentType, installed: boolean, reason: string | null = null): AgentMatrixEntry => ({
  agentType,
  installed,
  binaryPath: installed ? "/usr/bin/agent" : null,
  acpAvailable: false,
  version: null,
  reason,
  capabilities: { ...DEFAULT_CAPABILITIES },
});

const settingsBag: SettingsBag = {
  settings: { ...DEFAULT_SETTINGS },
  agents: [],
  change: async () => true,
  status: { catalog: null, assistantKeySaved: false, computerUse: null, byok: null },
  setAssistantKeySaved: () => undefined,
  setComputerUse: () => undefined,
  setByok: () => undefined,
};

describe("the built-in agent in the console", () => {
  test("is named ThinnyTT in the labels of the console", () => {
    expect(AGENT_LABELS.thinny).toBe("ThinnyTT");
  });

  test("opens a new session first, before claude, zcode, hermes and acp", () => {
    const options = newSessionAgentOptions([], tEn);
    expect(options.map((option) => option.value)).toEqual(["thinny", "claude", "zcode", "hermes", "acp"]);
  });

  test("carries the hint Unavailable on the option of an agent the daemon could not find", () => {
    const options = newSessionAgentOptions([entry("thinny", false, "no-model"), entry("claude", true)], tEn);
    expect(options.find((option) => option.value === "thinny")?.hint).toBe("Unavailable");
    expect(options.find((option) => option.value === "claude")?.hint).toBeUndefined();
    expect(options.find((option) => option.value === "hermes")?.hint).toBeUndefined();
    // In French the hint says Indisponible.
    const frOptions = newSessionAgentOptions([entry("thinny", false, "no-model")], tFr);
    expect(frOptions.find((option) => option.value === "thinny")?.hint).toBe("Indisponible");
  });

  test("a default agent the daemon could not find gives its place to the built-in agent", () => {
    expect(
      effectiveDefaultAgent("claude", [
        { agentType: "claude", installed: false },
        { agentType: "thinny", installed: true },
      ]),
    ).toBe("thinny");
  });

  test("keeps the default agent when the daemon found it", () => {
    expect(effectiveDefaultAgent("claude", [{ agentType: "claude", installed: true }])).toBe("claude");
    // An agent absent from the list is not held missing: nothing is known yet.
    expect(effectiveDefaultAgent("hermes", [{ agentType: "thinny", installed: true }])).toBe("hermes");
  });

  test("keeps the ACP agent even when the detection did not find it: its rule is its command", () => {
    expect(
      effectiveDefaultAgent("acp", [
        { agentType: "acp", installed: false },
        { agentType: "thinny", installed: true },
      ]),
    ).toBe("acp");
  });

  test("keeps the default agent when the built-in agent has no model either", () => {
    expect(
      effectiveDefaultAgent("claude", [
        { agentType: "claude", installed: false },
        { agentType: "thinny", installed: false },
      ]),
    ).toBe("claude");
  });

  test("a scheduled task may run the built-in agent, first in its list", () => {
    const options = scheduleAgentOptions(tEn);
    expect(options.map((option) => option.value)).toEqual(["thinny", "claude", "zcode", "hermes", "acp"]);
    expect(options[0]?.label).toBe("ThinnyTT");
  });

  test("says its words in both languages", () => {
    for (const key of ["thinnyNoModelReason", "thinnyUnavailable"] as const) {
      expect(dict.fr[key].length).toBeGreaterThan(0);
      expect(dict.en[key].length).toBeGreaterThan(0);
    }
    expect(dict.fr.thinnyUnavailable).toBe("Indisponible");
    for (const key of [
      "builtinSection",
      "approvalsModeSection",
      "approvalsModeLabel",
      "approvalsModeFull",
      "approvalsModeAsk",
      "approvalsModeDesc",
      "builtinModelLabel",
      "builtinModelDesc",
    ] as const) {
      expect(SETTINGS_STRINGS.fr[key].length).toBeGreaterThan(0);
      expect(SETTINGS_STRINGS.en[key].length).toBeGreaterThan(0);
    }
  });

  test("the settings page holds the mode of authorization before the matrix, then the built-in agent", () => {
    const page = (settings: Partial<ThinnySettings>) =>
      renderToStaticMarkup(
        createElement(
          LangProvider,
          { lang: "fr" },
          createElement(SettingsProvider, { value: { ...settingsBag, settings: { ...DEFAULT_SETTINGS, ...settings } } }, createElement(AgentsPane)),
        ),
      ).replaceAll("&#x27;", "'");
    const html = page({});
    // The mode has its own group and its id; the group of the built-in agent keeps its model.
    expect(html).toContain('id="set-agent-approvals"');
    expect(html).not.toContain('id="set-thinny-approvals"');
    expect(html).toContain("Mode d'autorisation");
    expect(html).toContain('id="set-thinny-model"');
    expect(html).toContain("L'agent intégré");
    expect(html).toContain("Modèle de l'agent intégré");
    expect(html).toContain("Le modèle de l'assistant");
    // The mode comes before the matrix of the capabilities; the built-in agent stands after it.
    expect(html.indexOf("Mode d'autorisation")).toBeLessThan(html.indexOf("Ce que fait chaque agent"));
    expect(html.indexOf("Ce que fait chaque agent")).toBeLessThan(html.indexOf("L'agent intégré"));
    // The agents are allowed everything by default; asking is the second choice. The trigger of
    // the list says the mode chosen.
    const triggerOf = (page: string) => page.slice(page.indexOf('id="set-agent-approvals"')).split("</button>")[0]!;
    expect(triggerOf(html)).toContain("Tout autoriser");
    expect(triggerOf(page({ agentApprovals: "ask" }))).toContain("Me demander");
  });

  test("the group says what the channel carries and lists the servers of MCP", () => {
    const html = renderToStaticMarkup(
      createElement(
        LangProvider,
        { lang: "fr" },
        createElement(SettingsProvider, { value: settingsBag }, createElement(AgentsPane)),
      ),
    ).replaceAll("&#x27;", "'");
    // The channel of the daemon on every turn, said in words, and the empty line of the servers.
    expect(html).toContain("porte le canal de ThinnyTT");
    expect(html).toContain("mémoire, knowledge, projets, tâches planifiées");
    expect(html).toContain("Aucun serveur ajouté.");
  });

  test("a server of MCP of the settings shows with its command and its removal", () => {
    const withServer = renderToStaticMarkup(
      createElement(
        LangProvider,
        { lang: "fr" },
        createElement(
          SettingsProvider,
          {
            value: {
              ...settingsBag,
              settings: {
                ...DEFAULT_SETTINGS,
                thinnyMcpServers: [{ name: "cloudflare-docs", command: "npx", args: ["-y", "mcp-remote"] }],
              },
            },
          },
          createElement(AgentsPane),
        ),
      ),
    ).replaceAll("&#x27;", "'");
    expect(withServer).toContain("cloudflare-docs");
    expect(withServer).toContain("npx -y mcp-remote");
    expect(withServer).toContain("Retirer");
  });
});

describe("the new session form on a mounted panel", () => {
  const catalogStub = {
    providers: {},
    agents: { thinny: [], claude: [], zcode: [], hermes: [], acp: [], codex: [] },
    configuredEnvKeys: { anthropic: false, openai: false, openaiCompatible: false },
    assistantKeySaved: false,
  } as unknown as ModelsCatalogPayload;

  test("an unavailable chosen agent shows its reason on submit, and creates no session", async () => {
    const originalGetAgents = api.getAgents;
    const originalGetModelsCatalog = api.getModelsCatalog;
    api.getAgents = async () => [entry("thinny", false, "no-model"), entry("claude", true)];
    api.getModelsCatalog = async () => catalogStub;
    let created = false;
    let settingsOpened = false;
    const container = doc.createElement("div");
    doc.body.appendChild(container);
    const root = createRoot(container);
    try {
      root.render(
        createElement(
          LangProvider,
          { lang: "en" },
          createElement(NewSessionPanel, {
            projects: [],
            defaultAgent: "claude",
            initialCwd: "/tmp/demo",
            onClose: () => undefined,
            onCreate: async () => {
              created = true;
            },
            onOpenSettings: () => {
              settingsOpened = true;
            },
          }),
        ),
      );
      await sleep(30);

      // The owner chooses the built-in agent in the select of the agents.
      const trigger = container.querySelector<HTMLButtonElement>("#new-session-agent");
      expect(trigger).not.toBeNull();
      trigger?.click();
      await sleep(30);
      // The option of the built-in agent wears its hint in the open menu: the text of the button
      // is the label, then the hint.
      const option = Array.from(container.querySelectorAll("button")).find(
        (button) => button.getAttribute("role") === "option" && button.textContent?.startsWith("ThinnyTT")
      );
      expect(option).not.toBeUndefined();
      expect(option?.textContent).toBe("ThinnyTTUnavailable");
      option?.click();
      await sleep(30);

      // Under the select, the button opens the settings on the page of the agents.
      const settingsButton = Array.from(container.querySelectorAll("button")).find(
        (button) => button.textContent === "Settings"
      );
      expect(settingsButton).not.toBeUndefined();
      settingsButton?.click();
      await sleep(30);
      expect(settingsOpened).toBe(true);

      // The submit shows the reason and creates no session.
      const form = container.querySelector("form");
      expect(form).not.toBeNull();
      form?.dispatchEvent(new win.Event("submit", { bubbles: true, cancelable: true }));
      await sleep(30);
      expect(container.innerHTML).toContain("No model configured for the agent of ThinnyTT");
      expect(created).toBe(false);
    } finally {
      root.unmount();
      await sleep(20);
      api.getAgents = originalGetAgents;
      api.getModelsCatalog = originalGetModelsCatalog;
    }
  });
});
