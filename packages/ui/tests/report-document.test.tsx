import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReportDocument } from "../src/components/chat/ReportDocument";
import { buildReportDocument, readConsoleTokens } from "../src/components/chat/report-document";

describe("The document a report page is drawn in", () => {
  test("carries its policy, the tokens of the console and the whole style of the page", () => {
    const doc = buildReportDocument("<h1>Un titre</h1>", "--console-text:#e9e7e2;", "fr");
    expect(doc.startsWith('<!doctype html><html lang="fr"><head><meta charset="utf-8">')).toBe(true);
    // Nothing loads there but the inline style sheet, and no form and no base can act.
    expect(doc).toContain(
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'"
    );
    expect(doc).toContain("<style>:root{--console-text:#e9e7e2;}");
    expect(doc).toContain(".r-kpis");
    expect(doc).toContain(".r-todo li.is-done");
    expect(doc).toContain(".r-note.is-warn");
    // The mark of a link that did not answer, as the daemon draws it on the page of a task.
    expect(doc).toContain('a[href][data-link="dead"]');
    expect(doc).toContain(".rt-link-dead");
    expect(doc.endsWith("</style></head><body><main class=\"rd\"><h1>Un titre</h1></main></body></html>")).toBe(
      true
    );
    expect(buildReportDocument("<p>Texte</p>", "", "en")).toContain('<html lang="en">');
  });

  test("reads the tokens under their names, trimmed, and leaves out the ones the page does not define", () => {
    const declaration = { getPropertyValue: (name: string) => (name === "--console-text" ? " #e9e7e2 " : "") };
    expect(readConsoleTokens(declaration)).toBe("--console-text:#e9e7e2;");
    expect(readConsoleTokens(null)).toBe("");
  });

  test("is a frame that lets nothing run, and stays empty on the server", () => {
    const html = renderToStaticMarkup(createElement(ReportDocument, { html: "<h1>Un titre</h1>", title: "Rapport" }));
    expect(html).toBe(
      '<iframe class="report-frame" title="Rapport" sandbox="allow-same-origin" referrerPolicy="no-referrer"></iframe>'
    );
    // The page itself is built in the browser: none of it stands in the markup of the console.
    expect(html).not.toContain("Un titre");
  });
});
