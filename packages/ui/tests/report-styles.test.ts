import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const stylesheet = readFileSync(new URL("../src/session-page.css", import.meta.url), "utf8");

describe("The styles of the report page", () => {
  test("scope the rules of the written page to its root, never to a class the centre already wears", () => {
    // `.console-centre.is-page` is the layout state of an open session: a bare `.is-page .x` rule
    // reached the data sheet drawn in the same centre and took its spacings away.
    const bare = stylesheet.split("\n").filter((line) => line.startsWith(".is-page "));
    expect(bare).toEqual([]);
    expect(stylesheet).toContain(".report.is-page .report-actions");
    expect(stylesheet).toContain(".report.is-page .report-notice");
  });

  test("keep the field that names the run close to its label and no wider than its names", () => {
    expect(stylesheet).toContain("grid-template-columns: max-content minmax(0, 480px);");
  });

  test("keep the strip of the subagents and the line of its mother scoped to the page", () => {
    expect(stylesheet).toContain(".session-page .subagents");
    expect(stylesheet).toContain(".session-page .subagent-row");
    expect(stylesheet).toContain(".session-page .session-parent");
    // `.subagents` alone would reach every disclosure of the console.
    expect(stylesheet).not.toMatch(/(^|\n)\.subagents[\s,{:]/);
  });

  test("the line of the mother cuts a long title instead of running under the actions", () => {
    const at = stylesheet.indexOf(".session-page .session-parent {");
    expect(at).toBeGreaterThan(0);
    const rule = stylesheet.slice(at, stylesheet.indexOf("}", at));
    // As `.session-cause` a few rules above: nowrap, then the cut.
    expect(rule).toContain("white-space: nowrap");
    expect(rule).toContain("overflow: hidden");
    expect(rule).toContain("text-overflow: ellipsis");
    // The title of the mother sits in a button: the cut holds there too.
    const buttonAt = stylesheet.indexOf(".session-page .session-parent .btn {");
    expect(buttonAt).toBeGreaterThan(0);
    const buttonRule = stylesheet.slice(buttonAt, stylesheet.indexOf("}", buttonAt));
    expect(buttonRule).toContain("overflow: hidden");
    expect(buttonRule).toContain("text-overflow: ellipsis");
  });
});
