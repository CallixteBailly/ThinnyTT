import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import MarkdownRenderer from "../src/components/chat/MarkdownRenderer";
import { ChatActionsContext } from "../src/components/chat/ChatActions";
import { LangProvider } from "../src/i18n";

/** An answer whose recap block sits between two paragraphs. */
const answer = [
  "Un point avant le bloc.",
  "",
  "```recap",
  "- Douze messages ce matin.",
  "- Trois a traiter ce soir.",
  "```",
  "",
  "Et un mot après le bloc.",
].join("\n");

/** The stretch of markup from the opening of the recap block to its balanced close. */
function recapBlock(html: string): string {
  const start = html.indexOf('<div class="recap-inline"');
  expect(start, "the recap block is rendered").toBeGreaterThan(-1);
  let depth = 0;
  let cursor = start;
  for (;;) {
    const open = html.indexOf("<div", cursor);
    const close = html.indexOf("</div>", cursor);
    if (close === -1) throw new Error("the recap block never closes");
    if (open !== -1 && open < close) {
      depth += 1;
      cursor = open + 4;
    } else {
      depth -= 1;
      cursor = close + 6;
      if (depth === 0) return html.slice(start, cursor);
    }
  }
}

describe("The recap block of an answer in the transcript", () => {
  test("renders as a labelled block, without its bullets, between the paragraphs", () => {
    const html = renderToStaticMarkup(
      createElement(LangProvider, { lang: "fr" }, createElement(MarkdownRenderer, { text: answer }))
    );
    const block = recapBlock(html);
    expect(block).toContain('<div class="recap-inline-label">Récap</div>');
    // The bullet marks are gone from the lines of the block.
    expect(block).toContain("Douze messages ce matin.");
    expect(block).toContain("Trois a traiter ce soir.");
    expect(block).not.toContain("- Douze");
    expect(block).not.toContain("- Trois");
    // The paragraphs around the block stay outside of it.
    expect(html).toContain("Un point avant le bloc.");
    expect(html).toContain("Et un mot après le bloc.");
    expect(block).not.toContain("Un point avant");
    expect(block).not.toContain("après le bloc");
  });
});

/** An answer whose report block sits between two paragraphs. */
const reportPage = [
  "Un point avant le bloc.",
  "",
  "```report",
  "<h1>Douze messages, trois à traiter</h1>",
  "<script>alert(1)</script>",
  "```",
  "",
  "Et un mot après le bloc.",
].join("\n");

function renderPage(withActions: boolean, text = reportPage): string {
  const renderer = createElement(MarkdownRenderer, { text });
  const inner = withActions
    ? createElement(
        ChatActionsContext.Provider,
        { value: { onOpenFile: () => undefined, onOpenReport: () => undefined } },
        renderer
      )
    : renderer;
  return renderToStaticMarkup(createElement(LangProvider, { lang: "fr" }, inner));
}

describe("The report page of an answer in the transcript", () => {
  test("renders as a card under its title, never as the markup of the page", () => {
    const html = renderPage(false);
    expect(html).toContain(
      '<div class="recap-inline report-inline"><div class="recap-inline-label">Rapport</div><p>Douze messages, trois à traiter</p></div>'
    );
    // The markup of the page never reaches the transcript.
    expect(html).not.toContain("<h1>");
    expect(html).not.toContain("<script");
    expect(html).toContain("Un point avant le bloc.");
    expect(html).toContain("Et un mot après le bloc.");
  });

  test("names what it is when the page carries no title, and opens the page when the transcript can", () => {
    expect(renderPage(false, "```report\n<p>Un paragraphe.</p>\n```")).toContain(
      "<p>Page de rapport écrite pour cette demande.</p></div>"
    );
    expect(renderPage(true)).toContain(
      '<button type="button" class="mini-btn report-inline-open">Ouvrir le rapport</button></div>'
    );
  });
});
