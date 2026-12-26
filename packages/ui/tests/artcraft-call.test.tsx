import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ARTCRAFT_DESTRUCTIVE_TEXT, ARTCRAFT_GATE_TEXT, type PendingProposal } from "@thinnytt/shared";
import { ProposalCard, proposalRuleText } from "../src/components/ProposalCard";
import { ARTCRAFT_INPUT_CHARS, artcraftCallLines } from "../src/artcraftCall";

// Rendered once, without a browser. What shows is what the owner reads before saying yes.

function render(proposal: PendingProposal, lang: "fr" | "en" = "fr"): string {
  return renderToStaticMarkup(createElement(ProposalCard, { proposal, lang, onDecide: async () => undefined }))
    .replaceAll("&#x27;", "'")
    .replaceAll("&quot;", '"');
}

const proposal = (patch: Partial<PendingProposal>): PendingProposal => ({
  id: "p1",
  kind: "tool",
  title: "artcraft_call_tool: photocraft.doc_save",
  what: "run artcraft_call_tool (photocraft.doc_save)",
  detail: ARTCRAFT_GATE_TEXT,
  ruleText: ARTCRAFT_GATE_TEXT,
  artcraftCall: { app: "photocraft", tool: "doc_save", root: "/Users/owner/.thinnytt/artcraft/files", input: { path: "out.psd" } },
  proposedAt: 1_000_000,
  expiresAt: 1_000_000 + 600_000,
  ...patch,
});

describe("the card of a confirmation for a tool of a Craft app", () => {
  test("says the rule of ThinnyTT in the language of the console, and a rule of the owner as written", () => {
    expect(proposalRuleText("fr", ARTCRAFT_GATE_TEXT)).toBe(
      "ThinnyTT demande avant chaque outil d'ArtCraft qui modifie (Réglages, Plugins, ArtCraft)"
    );
    expect(proposalRuleText("en", ARTCRAFT_GATE_TEXT)).toBe(ARTCRAFT_GATE_TEXT);
    expect(proposalRuleText("fr", ARTCRAFT_DESTRUCTIVE_TEXT)).toBe(
      "ThinnyTT demande avant chaque outil d'ArtCraft qui détruit des données (Réglages, Plugins, ArtCraft)"
    );
    expect(proposalRuleText("en", ARTCRAFT_DESTRUCTIVE_TEXT)).toBe(ARTCRAFT_DESTRUCTIVE_TEXT);
    expect(proposalRuleText("fr", "Demande avant de toucher à mes images")).toBe("Demande avant de toucher à mes images");
  });

  test("shows the app, the tool, the folder the tool will run in, and the input as it will be sent", () => {
    const html = render(proposal({}));
    expect(html).toContain("Confirmer cette action ?");
    expect(html).toContain("artcraft_call_tool: photocraft.doc_save");
    expect(html).toContain("Règle appliquée : ThinnyTT demande avant chaque outil d'ArtCraft qui modifie");
    expect(html).not.toContain("ThinnyTT asks before");
    expect(html).toContain("Application : PhotoCraft");
    expect(html).toContain("Outil : doc_save");
    // A folder is typed or copied: the mono type, the folder of the user as a tilde, whole in
    // its tooltip, and it wraps after its slashes, since the column of the chat is narrow.
    expect(html).toContain('Dossier : <span class="is-code" title="/Users/owner/.thinnytt/artcraft/files">');
    expect(html.replaceAll("<wbr/>", "").replace(/<[^>]+>/g, "")).toContain("Dossier : ~/.thinnytt/artcraft/files");
    expect(html).not.toContain('<code class="is-code">');
    expect(html).toContain("Entrée, telle qu'elle partira");
    expect(html).toMatch(/<pre class="nod-action-card-args">\{\n  "path": "out.psd"\n\}<\/pre>/);
  });

  test("says when there is no input, and when the card shows only the start of a long one", () => {
    const bare = render(proposal({ artcraftCall: { app: "photocraft", tool: "doc_inspect", root: "/a", input: null } }));
    expect(bare).toContain("Sans entrée");
    expect(bare).not.toContain("nod-action-card-args");
    expect(render(proposal({ artcraftCall: { app: "photocraft", tool: "doc_inspect", root: "/a", input: {} } }))).toContain("Sans entrée");

    const long = { content: "x".repeat(2000) };
    const html = render(proposal({ artcraftCall: { app: "photocraft", tool: "doc_save", root: "/a", input: long } }));
    const whole = JSON.stringify(long, null, 2);
    // The first six hundred characters are shown, and not one more; the length of the whole is said.
    expect(html).toContain(`${whole.length} caractères en tout : la fin n'est pas montrée`);
    const shown = html.match(/<pre class="nod-action-card-args">([\s\S]*?)<\/pre>/)?.[1];
    expect(shown).toBe(whole.slice(0, ARTCRAFT_INPUT_CHARS));
    expect(shown).toHaveLength(ARTCRAFT_INPUT_CHARS);

    const en = render(proposal({ artcraftCall: { app: "photocraft", tool: "doc_save", root: "/a", input: long } }), "en");
    expect(en).toContain("App: PhotoCraft");
    expect(en).toContain("Tool: doc_save");
    expect(en).toContain("Input, as it will be sent");
    expect(en).toContain(`${whole.length} characters in all: the end is not shown`);
  });

  test("names an app outside the catalog by its id, and keeps a folder named with ~ as it was named", () => {
    expect(artcraftCallLines("fr", { app: "photoshop", tool: "export", root: "~/Images", input: null })).toEqual({
      app: "Application : photoshop",
      tool: "Outil : export",
      root: "~/Images",
      input: "",
      more: null,
    });
    expect(artcraftCallLines("en", { app: "craft-anything", tool: "run", root: null, input: { pages: [3] } })).toEqual({
      app: "App: Craft Anything",
      tool: "Tool: run",
      root: null,
      input: '{\n  "pages": [\n    3\n  ]\n}',
      more: null,
    });
    // No folder on the card when none could be taken.
    const none = render(proposal({ artcraftCall: { app: "pdfcraft", tool: "page_delete", root: null, input: null } }));
    expect(none).not.toContain("Dossier :");
    expect(none).toContain("Application : PdfCraft");
  });

  test("reads the input as text, never as markup", () => {
    const tagged = render(proposal({ artcraftCall: { app: "photocraft", tool: "doc_save", root: "/a", input: { body: "<b>hi</b>" } } }));
    expect(tagged).toContain("&lt;b&gt;hi&lt;/b&gt;");
    expect(tagged).not.toContain("<b>hi</b>");
  });

  test("shows nothing of a call for any other tool", () => {
    const html = render(
      proposal({ title: "composio_send_email: Alex", ruleText: "Demande avant d'envoyer un mail", artcraftCall: null })
    );
    expect(html).toContain("Règle appliquée : Demande avant d'envoyer un mail");
    expect(html).not.toContain("nod-action-card-call");
    expect(html).not.toContain("Application :");
  });
});
