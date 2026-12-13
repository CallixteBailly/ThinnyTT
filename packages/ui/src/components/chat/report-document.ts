import reportStyle from "./report-document.css?raw";

/** The names of the console the page of a report borrows, read in the page and passed to its frame. */
const CONSOLE_TOKENS = [
  "--console-ground",
  "--console-surface",
  "--console-strip",
  "--console-well",
  "--console-line",
  "--console-line-strong",
  "--console-text",
  "--console-text-muted",
  "--console-text-faint",
  "--signal-yellow",
  "--signal-yellow-dim",
  "--signal-yellow-text",
  "--signal-green",
  "--signal-green-dim",
  "--signal-green-text",
  "--signal-red",
  "--signal-red-dim",
  "--signal-red-text",
  "--on-yellow",
  "--radius-sm",
  "--radius",
  "--radius-lg",
  "--radius-pill",
  "--speed",
  "--ease",
  "--font-sans",
  "--font-mono",
] as const;

/**
 * The values of those names as the page computes them, one declaration per name found. A name the
 * page does not define stays out, and the style sheet falls back to the value of the console.
 */
export function readConsoleTokens(root: Pick<CSSStyleDeclaration, "getPropertyValue"> | null): string {
  if (!root) return "";
  return CONSOLE_TOKENS.map((name) => {
    const value = root.getPropertyValue(name).trim();
    return value ? `${name}:${value};` : "";
  }).join("");
}

/**
 * The document the page of a report is drawn in. Its policy allows one inline style sheet and
 * nothing else: no script, no request, no form.
 */
export function buildReportDocument(html: string, tokens: string, lang: string): string {
  return [
    "<!doctype html>",
    `<html lang="${lang}">`,
    "<head>",
    '<meta charset="utf-8">',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; form-action \'none\'; base-uri \'none\'">',
    `<style>:root{${tokens}}${reportStyle}</style>`,
    "</head>",
    '<body><main class="rd">',
    html,
    "</main></body>",
    "</html>",
  ].join("");
}
