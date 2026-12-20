import { describe, expect, test } from "bun:test";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PathText, tildePath, withSlashBreaks } from "../src/components/PathText";
import { SettingGroup, SettingNote, SettingRow, withIdentifiers } from "../src/components/settings/primitives";

// The node alone, without the element that carries it.
function render(node: ReactNode): string {
  return renderToStaticMarkup(createElement("div", null, node)).slice(5, -6);
}

const path = (value: string) => render(createElement(PathText, { value }));

describe("a path in words", () => {
  test("wraps after its slashes, and never before one", () => {
    expect(path("/usr/bin/chromium")).toBe("/usr/<wbr/>bin/<wbr/>chromium");
    expect(path("packages/ui/src/app.tsx")).toBe("packages/ui/<wbr/>src/<wbr/>app.tsx");
  });

  test("keeps the root and its first name together, and a name without a slash whole", () => {
    expect(path("/Users/anthonybailly/Projects")).toBe("/Users/<wbr/>anthonybailly/<wbr/>Projects");
    expect(path("chromium")).toBe("chromium");
  });

  test("reads the folder of the user as a tilde, and leaves any other path as it is", () => {
    expect(tildePath("/Users/anthonybailly/Projects/ThinnyTT")).toBe("~/Projects/ThinnyTT");
    expect(tildePath("/home/nom/projet")).toBe("~/projet");
    expect(tildePath("/Users/anthonybailly")).toBe("~");
    expect(tildePath("/opt/local/bin")).toBe("/opt/local/bin");
    expect(tildePath("packages/ui")).toBe("packages/ui");
  });

  test("lets a path hidden in a sentence wrap after its slashes, and leaves a lone slash alone", () => {
    expect(render(withSlashBreaks("ZCode est introuvable (node absent, script=/Applications/ZCode.app/x.cjs)"))).toBe(
      "ZCode est introuvable (node absent, script=/<wbr/>Applications/<wbr/>ZCode.app/<wbr/>x.cjs)",
    );
    expect(render(withSlashBreaks("et/ou a/b"))).toBe("et/ou a/b");
    expect(withSlashBreaks("sans chemin")).toEqual(["sans chemin"]);
  });
});

describe("a name of the machine inside a sentence of the settings", () => {
  test("is set in the mono type on a chip: a variable, a tool", () => {
    expect(render(withIdentifiers("La cl\u00e9 THINNY_N8N_BASE_URL est lue au d\u00e9marrage."))).toBe(
      "La cl\u00e9 <code class=\"is-code\">THINNY_N8N_BASE_URL</code> est lue au d\u00e9marrage.",
    );
    expect(render(withIdentifiers("Outils pr\u00eat\u00e9s : linear_list_issues, composio_gmail_list"))).toBe(
      "Outils pr\u00eat\u00e9s : <code class=\"is-code\">linear_list_issues</code>, <code class=\"is-code\">composio_gmail_list</code>",
    );
  });

  test("leaves an address, the words of the language, and a name in capitals without a underscore plain", () => {
    for (const text of ["https://api.openai.com/v1", "Un rendez-vous, un aper\u00e7u", "Claude Code, ZCode et ThinnyTT"]) {
      expect(withIdentifiers(text)).toBe(text);
    }
  });

  test("returns what is not a string as it is", () => {
    const node = createElement("span", null, "THINNY_TOKEN");
    expect(withIdentifiers(node)).toBe(node);
    expect(withIdentifiers(undefined)).toBe(undefined);
  });

  test("is read in the description and the note of a row, the hint of a group, and a note", () => {
    const row = render(
      createElement(SettingRow, {
        description: "La commande git_status est pr\u00eate.",
        note: "Variable : HOME_DIR",
      }),
    );
    expect(row).toContain('<p class="set-row-desc">La commande <code class="is-code">git_status</code> est pr\u00eate.</p>');
    expect(row).toContain('<p class="set-row-note">Variable : <code class="is-code">HOME_DIR</code></p>');
    expect(render(createElement(SettingNote, null, "Lance run_now pour voir."))).toContain(
      "<code class=\"is-code\">run_now</code>",
    );
    expect(
      render(createElement(SettingGroup, { title: "Titre", hint: "Lis la valeur MAX_RETRY avant." }, createElement("div"))),
    ).toContain('<p class="set-group-hint">Lis la valeur <code class="is-code">MAX_RETRY</code> avant.</p>');
  });
});
