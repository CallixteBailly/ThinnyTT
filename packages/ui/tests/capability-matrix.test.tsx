import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_CAPABILITIES, type AgentMatrixEntry } from "@thinnytt/shared";
import { CapabilityMatrix } from "../src/components/settings/CapabilityMatrix";

// Rendered once, without a browser: the daemon is never asked, so what shows is what shows first.
// No emoji, no pictograph: a capability held is a circle drawn in CSS, one not held a plain hyphen.
const NO_PICTOGRAPH = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;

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
});
