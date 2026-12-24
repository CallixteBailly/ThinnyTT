import { expect, test } from "bun:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { HarnessItem, SubagentDefinition } from "@thinnytt/shared";
import { LangProvider } from "../src/i18n";
import { importableSubagents, SubagentForm, SubagentRow } from "../src/components/settings/SubagentsGroup";

const now = new Date().toISOString();
const item: SubagentDefinition = {
  id: "fixture", slug: "review", name: "Review", description: "Review changes", instructions: "Read each line.",
  tools: ["Read", "Grep"], model: "sonnet", skills: ["review"], source: "by hand", available: true,
  retiredAt: null, createdAt: now, updatedAt: now,
};
const noop = () => undefined;
const render = (node: React.ReactNode, lang: "fr" | "en" = "fr") =>
  renderToStaticMarkup(<LangProvider lang={lang}>{node}</LangProvider>).replaceAll("&#x27;", "'");

test("a definition row shows its configuration, exports and file conflict", () => {
  const view = render(<SubagentRow item={{ ...item, exported: ["claude"] }} note="Le fichier review.md reste en place."
    onEdit={noop} onToggle={noop} onExport={noop} />);
  expect(view).toContain("Review changes");
  expect(view).toContain('<code class="is-code">Read, Grep</code>');
  expect(view).toContain("Donnée à Claude Code");
  expect(view).toContain("Retirer de Claude Code");
  expect(view).toContain("Ajouter à ZCode");
  expect(view).toContain("review.md");
  expect(view).not.toMatch(/[\u2014\u2019\p{Extended_Pictographic}]/u);
});

test("folded definitions can be woken, and the form labels are translated", () => {
  const retired = render(<SubagentRow item={{ ...item, available: false }} onEdit={noop} onToggle={noop} onExport={noop} />);
  expect(retired).toContain("Réveiller");
  expect(retired).not.toContain("Review changes");
  const form = render(<SubagentForm item={item} busy={false} onSave={noop} onCancel={noop} />, "en");
  expect(form).toContain("When to use it");
  expect(form).toContain('rows="6"');
  expect(form).toContain("Read each line.");
  expect(form).toContain('value="Read, Grep"');
  expect(form).not.toMatch(/[\u2014\u2019\p{Extended_Pictographic}]/u);
});

test("the import picker accepts Claude Code and ZCode definitions", () => {
  const source: HarnessItem = { kind: "subagent", scope: "user", name: "Review", description: "", path: "/fixture/review.md", tools: ["claude"] };
  expect(importableSubagents([
    source,
    { ...source, path: "/fixture/z.md", tools: ["zcode"] },
    { ...source, path: "/fixture/profile", tools: ["hermes"] },
    { ...source, kind: "skill" },
    { ...source, path: "", tools: ["thinnytt"] },
  ]).map((definition) => definition.path)).toEqual(["/fixture/review.md", "/fixture/z.md"]);
});
