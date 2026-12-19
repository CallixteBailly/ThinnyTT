import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  OPEN_CONNECTOR_DESTRUCTIVE_TEXT,
  OPEN_CONNECTOR_DESTRUCTIVE_TEXT_BEFORE_PLUGINS,
  OPEN_CONNECTOR_GATE_TEXT,
  OPEN_CONNECTOR_GATE_TEXT_BEFORE_PLUGINS,
  type PendingProposal,
} from "@thinnytt/shared";
import { ProposalCard, proposalRuleText } from "../src/components/ProposalCard";
import { OPEN_CONNECTOR_INPUT_CHARS, openConnectorCallHasInput, openConnectorCallLines } from "../src/openConnectorCall";

// Rendered once, without a browser. What shows is what the owner reads before saying yes.

function render(proposal: PendingProposal, lang: "fr" | "en" = "fr"): string {
  return renderToStaticMarkup(createElement(ProposalCard, { proposal, lang, onDecide: async () => undefined }))
    .replaceAll("&#x27;", "'")
    .replaceAll("&quot;", '"');
}

const proposal = (patch: Partial<PendingProposal>): PendingProposal => ({
  id: "p1",
  kind: "tool",
  title: "openconnector_run_action: github.create_issue",
  what: "run openconnector_run_action (github.create_issue)",
  detail: OPEN_CONNECTOR_GATE_TEXT,
  ruleText: OPEN_CONNECTOR_GATE_TEXT,
  openConnectorCall: { actionId: "github.create_issue", connectionName: "work", input: { owner: "acme", repo: "billing", title: "Fix login" } },
  proposedAt: 1_000_000,
  expiresAt: 1_000_000 + 600_000,
  ...patch,
});

describe("the card of a confirmation for an action of OpenConnector", () => {
  test("says the rule of ThinnyTT in the language of the console, and a rule of the owner as written", () => {
    expect(proposalRuleText("fr", OPEN_CONNECTOR_GATE_TEXT)).toBe(
      "ThinnyTT demande avant chaque action OpenConnector qui modifie (Réglages, Plugins, OpenConnector)"
    );
    expect(proposalRuleText("en", OPEN_CONNECTOR_GATE_TEXT)).toBe(OPEN_CONNECTOR_GATE_TEXT);
    expect(proposalRuleText("fr", OPEN_CONNECTOR_DESTRUCTIVE_TEXT)).toBe(
      "ThinnyTT demande avant chaque action OpenConnector qui détruit des données (Réglages, Plugins, OpenConnector)"
    );
    expect(proposalRuleText("en", OPEN_CONNECTOR_DESTRUCTIVE_TEXT)).toBe(OPEN_CONNECTOR_DESTRUCTIVE_TEXT);
    expect(proposalRuleText("fr", "Demande avant d'envoyer un message")).toBe("Demande avant d'envoyer un message");
  });

  test("reads in French a card that waits since before the services outside took the page Plugins", () => {
    expect(proposalRuleText("fr", OPEN_CONNECTOR_GATE_TEXT_BEFORE_PLUGINS)).toBe(
      "ThinnyTT demande avant chaque action OpenConnector qui modifie (Réglages, Plugins, OpenConnector)"
    );
    expect(proposalRuleText("fr", OPEN_CONNECTOR_DESTRUCTIVE_TEXT_BEFORE_PLUGINS)).toBe(
      "ThinnyTT demande avant chaque action OpenConnector qui détruit des données (Réglages, Plugins, OpenConnector)"
    );
  });

  test("shows the account the action runs on, and its input as it will be sent", () => {
    const html = render(proposal({}));
    expect(html).toContain("Confirmer cette action ?");
    expect(html).toContain("openconnector_run_action: github.create_issue");
    expect(html).toContain("Règle appliquée : ThinnyTT demande avant chaque action OpenConnector qui modifie");
    expect(html).not.toContain(OPEN_CONNECTOR_GATE_TEXT);
    expect(html).toContain("Compte : work");
    expect(html).toContain("Entrée, telle qu'elle partira");
    expect(html).toMatch(/<pre class="nod-action-card-args">\{\n  "owner": "acme",\n  "repo": "billing",\n  "title": "Fix login"\n\}<\/pre>/);
    expect(html).not.toMatch(/caractères en tout/);
    // The input is read as text, never as markup.
    const tagged = render(proposal({ openConnectorCall: { actionId: "svc.a", connectionName: null, input: { body: "<b>hi</b>" } } }));
    expect(tagged).toContain("&lt;b&gt;hi&lt;/b&gt;");
    expect(tagged).not.toContain("<b>hi</b>");
    expect(tagged).toContain("Compte : celui par défaut du service");
  });

  test("says when there is no input, and when the card shows only the start of a long one", () => {
    expect(render(proposal({ openConnectorCall: { actionId: "svc.a", connectionName: null, input: null } }))).toContain("Sans entrée");
    const empty = render(proposal({ openConnectorCall: { actionId: "svc.a", connectionName: null, input: {} } }));
    expect(empty).toContain("Sans entrée");
    expect(empty).not.toContain("nod-action-card-args");

    const long = { content: "x".repeat(2000) };
    const html = render(proposal({ openConnectorCall: { actionId: "svc.a", connectionName: null, input: long } }));
    const whole = JSON.stringify(long, null, 2);
    // The first six hundred characters are shown, and not one more; the length of the whole is said.
    expect(html).toContain(`${whole.length} caractères en tout : la fin n'est pas montrée`);
    const shown = html.match(/<pre class="nod-action-card-args">([\s\S]*?)<\/pre>/)?.[1];
    expect(shown).toBe(whole.slice(0, OPEN_CONNECTOR_INPUT_CHARS));
    expect(shown).toHaveLength(OPEN_CONNECTOR_INPUT_CHARS);

    const en = render(proposal({ openConnectorCall: { actionId: "svc.a", connectionName: null, input: long } }), "en");
    expect(en).toContain("Account: the default one of the service");
    expect(en).toContain("Input, as it will be sent");
    expect(en).toContain(`${whole.length} characters in all: the end is not shown`);
    expect(render(proposal({ ruleText: OPEN_CONNECTOR_DESTRUCTIVE_TEXT }), "en")).toContain(
      "Rule applied: ThinnyTT asks before each OpenConnector action that destroys data"
    );
  });

  test("keeps the lines of a call to its account and its input, and says how long a cut input is", () => {
    const lines = openConnectorCallLines("fr", { actionId: "svc.a", connectionName: "perso", input: { a: 1 } });
    expect(lines).toEqual({ account: "Compte : perso", input: '{\n  "a": 1\n}', more: null });
    const long = "y".repeat(OPEN_CONNECTOR_INPUT_CHARS + 25);
    const cut = openConnectorCallLines("fr", { actionId: "svc.a", connectionName: null, input: { long } });
    expect(cut.input).toHaveLength(OPEN_CONNECTOR_INPUT_CHARS);
    expect(cut.more).toBe(`${JSON.stringify({ long }, null, 2).length} caractères en tout : la fin n'est pas montrée`);
    expect(openConnectorCallLines("en", { actionId: "svc.a", connectionName: "work", input: null })).toEqual({
      account: "Account: work",
      input: "",
      more: null,
    });
    expect(openConnectorCallHasInput(null)).toBe(false);
    expect(openConnectorCallHasInput(undefined)).toBe(false);
    expect(openConnectorCallHasInput({})).toBe(false);
    expect(openConnectorCallHasInput({ a: 1 })).toBe(true);
    expect(openConnectorCallHasInput([1])).toBe(true);
    expect(openConnectorCallHasInput("text")).toBe(true);
  });

  test("shows nothing of a call for any other tool", () => {
    const html = render(
      proposal({ title: "composio_send_email: Alex", ruleText: "Demande avant d'envoyer un mail", openConnectorCall: null })
    );
    expect(html).toContain("Règle appliquée : Demande avant d'envoyer un mail");
    expect(html).not.toContain("nod-action-card-call");
    expect(html).not.toContain("Compte :");
  });
});
