import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MarketplaceView } from "../src/components/settings/MarketplacePane";
import { LangProvider, type UiLang } from "../src/i18n";
import type { MarketplaceReading } from "../src/marketplace";

const source = "sample/skills";
const reading: MarketplaceReading = {
  draft: { kind: "skill", name: "notes", source, pathInRepo: "skills/notes", commit: "a".repeat(40) },
  item: { path: "SKILL.md", content: "Notes" },
  origin: source,
  files: [{ path: "SKILL.md", bytes: 42 }],
  scan: {
    rank: "verify", commands: ["npx example"], hooks: [{ events: ["Stop"], command: "echo preview" }],
    hosts: [], outsideWrites: [], secretReads: [], allowedTools: null, scripts: [], files: 1, bytes: 42,
    servers: [{ name: "notes", command: "echo" }],
  },
};
const nothing = () => undefined;

function render(preview: MarketplaceReading | null, lang: UiLang = "fr") {
  return renderToStaticMarkup(
    <LangProvider lang={lang}>
      <MarketplaceView
        busy={false}
        results={[{ id: "notes", name: "Notes skill", skillId: "notes", source, installs: 12 }]}
        markets={[]}
        catalog={null}
        reading={preview}
        installed={[{
          kind: "plugin", id: "a", name: "demo", marketplace: "example", source: "example", commit: "abc123",
          installedPath: "/test", pathInRepo: "", targets: [], files: [],
          installedAt: "", updatedAt: "", removedAt: null,
        }]}
        onSearch={nothing}
        onAdd={nothing}
        onOpen={nothing}
        onRefresh={nothing}
        onRemoveMarket={nothing}
        onRead={nothing}
        onInstall={nothing}
        onInstalledAction={nothing}
        onLoadInSessions={nothing}
      />
    </LangProvider>,
  );
}

test("offers install only after displaying the inspected revision, files and scan", () => {
  const before = render(null);
  expect(before).toContain("Notes skill");
  expect(before).toContain("12 installations");
  expect(before).toContain("Lire et vérifier");
  expect(before).not.toContain(">Installer</button>");
  const after = render(reading);
  expect(after).toContain(">Installer</button>");
  expect(after).toContain("À vérifier avant d&#x27;installer");
  expect(after).toContain(reading.draft.commit);
  expect(after).toContain("SKILL.md");
  expect(after).toContain("npx example");
  expect(after).toContain("Stop: echo preview");
  expect(after).toContain("notes: echo");
  expect(after).not.toMatch(/badge|pill/);
});

test("shows separate Claude Code activation and marketplace shortcuts in both languages", () => {
  const french = render(null);
  expect(french).toContain("anthropics/claude-plugins-official");
  expect(french).toContain("affaan-m/ECC");
  expect(french).toContain("Charger dans les sessions Claude Code");
  expect(french).toContain("Ses hooks et ses serveurs MCP s&#x27;exécuteront alors dans ces sessions.");
  const english = render(null, "en");
  expect(english).toContain("Load in the Claude Code sessions");
  expect(english).toContain("Add to Claude Code");
  expect(french + english).not.toMatch(/[\u2019\u2014]/);
});
