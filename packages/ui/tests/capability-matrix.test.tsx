import { afterAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_CAPABILITIES, DEFAULT_SETTINGS, type AgentMatrixEntry } from "@thinnytt/shared";
import { api } from "../src/api";
import { AgentsPane } from "../src/components/settings/AgentsPane";
import { CapabilityMatrix } from "../src/components/settings/CapabilityMatrix";
import { SettingsProvider, type SettingsBag } from "../src/components/settings/primitives";
import { LangProvider } from "../src/i18n";

// Rendered once, without a browser: the daemon is never asked, so what shows is what shows first.
// No emoji, no pictograph: a capability held is a circle drawn in CSS, one not held a plain hyphen.
// The one part that needs the answer of the daemon (the fetch of the matrix) mounts on happy-dom,
// on the pattern of thinny-agent-ui.test.tsx.
const NO_PICTOGRAPH = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;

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

/** The settings the pane reads, with no daemon behind them. */
const settingsBag: SettingsBag = {
  settings: { ...DEFAULT_SETTINGS },
  agents: [],
  change: async () => true,
  status: { catalog: null, assistantKeySaved: false, computerUse: null, byok: null },
  setAssistantKeySaved: () => undefined,
  setComputerUse: () => undefined,
  setByok: () => undefined,
};

const claude: AgentMatrixEntry = {
  agentType: "claude",
  installed: true,
  binaryPath: "/usr/bin/claude",
  acpAvailable: false,
  version: "2.1",
  reason: null,
  capabilities: { ...DEFAULT_CAPABILITIES, streaming: true, mcpServers: true },
};
const hermes: AgentMatrixEntry = {
  agentType: "hermes",
  installed: false,
  binaryPath: null,
  acpAvailable: false,
  version: null,
  reason: null,
  capabilities: { ...DEFAULT_CAPABILITIES },
};

describe("the matrix of the capabilities", () => {
  test("one line by capability, a mark where the agent does it, a dash where it does not", () => {
    const html = renderToStaticMarkup(<CapabilityMatrix agents={[claude, hermes]} lang="en" />);
    expect((html.match(/<tr/g) ?? []).length).toBe(13); // the head, then twelve lines
    expect(html).toContain("Streams its answer");
    expect(html).toContain("Needs no other tool installed");
    expect(html).toContain("agent-matrix-missing"); // the agent not installed is named in grey
    expect(html).toContain("agent-matrix-yes");
    expect(html).toContain("agent-matrix-no");
    // The tick of the brief is drawn in CSS, never a pictograph, and never an em dash.
    expect(html).not.toMatch(NO_PICTOGRAPH);
    expect(html).not.toContain(String.fromCharCode(0x2014));
  });

  test("names each mark for the reader: role img, and the word of the page", () => {
    const en = renderToStaticMarkup(<CapabilityMatrix agents={[claude, hermes]} lang="en" />);
    // A mark is an image with a name: role img makes its aria-label count, so a screen reader
    // says the word of the page after the capability, instead of twelve labels and silence.
    expect(en).toContain('<span class="agent-matrix-yes" role="img" aria-label="yes"></span>');
    expect(en).toContain('<span class="agent-matrix-no" role="img" aria-label="no">-</span>');
    // The words of the page, in the language of the console.
    const fr = renderToStaticMarkup(<CapabilityMatrix agents={[claude, hermes]} lang="fr" />);
    expect(fr).toContain('role="img" aria-label="oui"');
    expect(fr).toContain('role="img" aria-label="non"');
    expect(fr).not.toContain('aria-label="yes"');
    expect(fr).not.toContain('aria-label="no"');
  });

  test("the head of an agent not installed reads its label, a space, then the word of the page", () => {
    const html = renderToStaticMarkup(<CapabilityMatrix agents={[claude, hermes]} lang="en" />);
    // A flat reading of the head cell says "Hermes Missing", never "HermesMissing".
    expect(html).toContain('<th scope="col">Hermes<span class="agent-matrix-missing"> Missing</span></th>');
  });

  test("twelve lines even for one agent, in French", () => {
    const html = renderToStaticMarkup(<CapabilityMatrix agents={[claude]} lang="fr" />).replaceAll(
      "&#x27;",
      "'",
    );
    expect((html.match(/<tr/g) ?? []).length).toBe(13);
    expect(html).toContain("Donne le texte de sa réponse au fil de l'eau");
    expect(html).not.toContain("agent-matrix-missing");
    expect(html).not.toMatch(NO_PICTOGRAPH);
  });

  test("gives the column of the labels a third of the table, so a label stays on two lines at most", () => {
    // The table is laid out fixed: the width of the first head cell governs the whole column.
    const sheet = readFileSync(new URL("../src/console.css", import.meta.url), "utf8");
    expect(sheet).toMatch(/\.agent-matrix\s*{[^}]*table-layout:\s*fixed/);
    const rule = sheet.match(/\.agent-matrix thead th:first-child\s*{[^}]*}/);
    expect(rule).not.toBeNull();
    const width = rule![0].match(/width:\s*(\d+(?:\.\d+)?)%/);
    expect(width).not.toBeNull();
    expect(Number(width![1])).toBeGreaterThanOrEqual(100 / 3);
  });
});

describe("the matrix when the daemon did not answer", () => {
  test("the group says so in one line, and shows no table", async () => {
    const originalGetAgents = api.getAgents;
    api.getAgents = async () => {
      throw new Error("The daemon is down");
    };
    const container = doc.createElement("div");
    doc.body.appendChild(container);
    const root = createRoot(container);
    try {
      root.render(
        createElement(
          LangProvider,
          { lang: "en" },
          createElement(SettingsProvider, { value: settingsBag }, createElement(AgentsPane)),
        ),
      );
      await sleep(30);
      const html = container.innerHTML;
      // The failure is said, once, where the table would be, and announced as an alert.
      expect(html).toContain('role="alert"');
      expect(html).toContain("The list of agents could not be read.");
      // And no table of the capabilities pretends to be there.
      expect(html).not.toContain("agent-matrix");
    } finally {
      root.unmount();
      await sleep(20);
      api.getAgents = originalGetAgents;
      container.remove();
    }
  });
});
