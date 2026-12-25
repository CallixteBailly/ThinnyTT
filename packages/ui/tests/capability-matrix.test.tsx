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
// The built-in agent of ThinnyTT with no model configured for the assistant: the daemon marks it
// not installed and carries the code "no-model" as its reason.
const thinnyNoModel: AgentMatrixEntry = {
  agentType: "thinny",
  installed: false,
  binaryPath: null,
  acpAvailable: false,
  version: null,
  reason: "no-model",
  capabilities: { ...DEFAULT_CAPABILITIES },
};
// The same agent once the assistant has its model: installed, and nothing is wrong.
const thinnyReady: AgentMatrixEntry = { ...thinnyNoModel, installed: true, reason: null };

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

describe("the word under the name of an agent that waits for a model", () => {
  test("says No model for the entry whose reason is no-model, and keeps Missing for the others", () => {
    const en = renderToStaticMarkup(<CapabilityMatrix agents={[thinnyNoModel, hermes]} lang="en" />);
    // The built-in agent is on this Mac: what it waits for is a model, not an install.
    expect(en).toContain('<th scope="col">ThinnyTT<span class="agent-matrix-missing"> No model</span></th>');
    // An agent the Mac does not have keeps the word it showed before.
    expect(en).toContain('<th scope="col">Hermes<span class="agent-matrix-missing"> Missing</span></th>');
    const fr = renderToStaticMarkup(<CapabilityMatrix agents={[thinnyNoModel, hermes]} lang="fr" />);
    expect(fr).toContain('<th scope="col">ThinnyTT<span class="agent-matrix-missing"> Pas de mod\u00e8le</span></th>');
    expect(fr).toContain('<th scope="col">Hermes<span class="agent-matrix-missing"> Absent</span></th>');
    // Each language keeps its words apart.
    expect(fr).not.toContain("No model");
    expect(en).not.toContain("Pas de mod\u00e8le");
  });

  test("shows no word of absence for an installed agent, with or without a model", () => {
    const en = renderToStaticMarkup(<CapabilityMatrix agents={[thinnyReady, claude]} lang="en" />);
    expect(en).not.toContain("agent-matrix-missing");
    expect(en).not.toContain("No model");
    const fr = renderToStaticMarkup(<CapabilityMatrix agents={[thinnyReady, claude]} lang="fr" />);
    expect(fr).not.toContain("Pas de mod\u00e8le");
    expect(fr).not.toContain("Absent");
  });

  test("keeps both marks named for the reader while an agent waits for a model", () => {
    // The marks were fixed for screen readers: role img and the word of the page stay as they are.
    const html = renderToStaticMarkup(<CapabilityMatrix agents={[thinnyNoModel, claude]} lang="en" />);
    expect(html).toContain('<span class="agent-matrix-yes" role="img" aria-label="yes"></span>');
    expect(html).toContain('<span class="agent-matrix-no" role="img" aria-label="no">-</span>');
  });
});

describe("the page Agents when the built-in agent has no model", () => {
  const thinnyAvailability = {
    agentType: "thinny" as const,
    installed: false,
    binaryPath: null,
    acpAvailable: false,
    version: "1.2",
  };
  const hermesAvailability = {
    agentType: "hermes" as const,
    installed: false,
    binaryPath: null,
    acpAvailable: false,
    version: null,
  };
  const detected: SettingsBag["agents"] = [
    thinnyAvailability,
    { agentType: "claude" as const, installed: true, binaryPath: "/usr/bin/claude", acpAvailable: false, version: "2.1" },
    hermesAvailability,
  ];
  const bag: SettingsBag = { ...settingsBag, agents: detected };

  /**
   * Renders once the answer of the daemon has landed, on the bounded poll the
   * other tests of the console use for a fetch: the page is read again until
   * the condition holds, so no assertion depends on the load of the machine.
   * A test that reads a precise line waits for that line; the default waits
   * for the answer itself (the table of the matrix, or its line of error).
   */
  async function renderPane(
    lang: "en" | "fr",
    props: { onOpenProviders?: () => void } = {},
    until: (html: string) => boolean = (html) => html.includes("agent-matrix") || html.includes('role="alert"'),
  ): Promise<string> {
    const container = doc.createElement("div");
    doc.body.appendChild(container);
    const root = createRoot(container);
    try {
      root.render(
        createElement(
          LangProvider,
          { lang },
          createElement(SettingsProvider, { value: bag }, createElement(AgentsPane, props)),
        ),
      );
      for (let attempt = 0; attempt < 200; attempt += 1) {
        const html = container.innerHTML;
        if (until(html)) return html;
        await sleep(10);
      }
      throw new Error("The answer of the daemon never reached the page of the agents");
    } finally {
      root.unmount();
      await sleep(20);
      container.remove();
    }
  }

  test("the matrix carries a line that says the truth, with the button that opens Providers", async () => {
    const originalGetAgents = api.getAgents;
    api.getAgents = async () => [thinnyNoModel, claude, hermes];
    try {
      const html = await renderPane(
        "en",
        { onOpenProviders: () => undefined },
        (html) => html.includes("No model is configured"),
      );
      expect(html).toContain(
        "No model is configured for the agent of ThinnyTT. Choose a provider for the assistant, then it runs with no other tool installed.",
      );
      // The way out is a button of the page, seen at rest, that opens Providers.
      expect(html).toContain('<button type="button" class="mini-btn">Providers</button>');
      // The line is a note of the page, not a heading, and no badge is laid on it.
      expect(html).toContain('<p class="set-note">');
    } finally {
      api.getAgents = originalGetAgents;
    }
  });

  test("without a way to open the page, the line says where to go", async () => {
    const originalGetAgents = api.getAgents;
    api.getAgents = async () => [thinnyNoModel, claude, hermes];
    try {
      const html = await renderPane("fr", {}, (html) => html.includes("Ouvre Fournisseurs"));
      expect(html).toContain(
        "Aucun mod\u00e8le n'est configur\u00e9 pour l'agent de ThinnyTT. Choisis un fournisseur pour l'assistant, et il tourne sans aucun autre outil install\u00e9. Ouvre Fournisseurs dans la colonne \u00e0 gauche",
      );
      // No button is drawn where there is no way to open the page.
      expect(html).not.toContain("mini-btn");
    } finally {
      api.getAgents = originalGetAgents;
    }
  });

  test("no line is drawn when no agent of the matrix waits for a model", async () => {
    const originalGetAgents = api.getAgents;
    api.getAgents = async () => [claude, hermes];
    try {
      // The wait is on the answer itself: the table of the matrix is drawn, and
      // only then does the test say that no line waits on the page.
      const html = await renderPane("en", { onOpenProviders: () => undefined });
      expect(html).toContain("agent-matrix");
      expect(html).not.toContain("No model is configured");
      expect(html).not.toContain("mini-btn");
    } finally {
      api.getAgents = originalGetAgents;
    }
  });

  test("the table of the detection says No model for the built-in agent, and keeps its words for the others", async () => {
    const originalGetAgents = api.getAgents;
    api.getAgents = async () => [thinnyNoModel, claude, hermes];
    // The page is awaited by the word itself, not by its class alone: the class is worn by the
    // "No" of the ACP column too, so the page would be read before the daemon answered, and the
    // built-in agent would still wear the word of an agent that is missing.
    const noModel = (word: string) => (html: string) => html.includes(`<span class="t-idle">${word}</span>`);
    try {
      const html = await renderPane("en", {}, noModel("No model"));
      // The row of ThinnyTT waits for a model, not for an install: a quiet word, not an error.
      expect(html).toContain('<span class="t-idle">No model</span>');
      // The agent the Mac does not have keeps the word it showed before.
      expect(html).toContain('<span class="t-error">Missing</span>');
      // The agent that is installed keeps its own word too.
      expect(html).toContain('<span class="t-completed">Installed</span>');
      const fr = await renderPane("fr", {}, noModel("Pas de mod\u00e8le"));
      expect(fr).toContain('<span class="t-idle">Pas de mod\u00e8le</span>');
      // For the built-in agent there is never a binary to find: the daemon is its program with
      // or without a model, and the version is told the same way in both states.
      expect(html).toContain("Built into the daemon (1.2)");
      expect(fr).toContain("Int\u00e9gr\u00e9 au d\u00e9mon (1.2)");
      // The agent the Mac does not have is the only one whose binary is not found.
      expect((html.match(/Not found/g) ?? []).length).toBe(1);
    } finally {
      api.getAgents = originalGetAgents;
    }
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
      // The wait is on the failure itself: the bounded poll of the other tests
      // of the console, never a fixed sleep.
      let html = "";
      for (let attempt = 0; attempt < 200; attempt += 1) {
        html = container.innerHTML;
        if (html.includes('role="alert"')) break;
        await sleep(10);
      }
      if (!html.includes('role="alert"')) throw new Error("The failure of the fetch never reached the page");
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
