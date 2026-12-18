import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SpecialistAgent, SpecialistsOverview } from "@thinnytt/shared";
import { LangProvider } from "../src/i18n";
import { AgentsView, orderSpecialists } from "../src/components/report/AgentsSection";
import { SpecialistForm, chipsOfLine } from "../src/components/report/SpecialistForm";

const specialist = (id: string, name: string, extra: Partial<SpecialistAgent> = {}): SpecialistAgent => ({
  id, name, domain: "Quality", mission: "Review", instructions: "", triggers: ["review"], skills: [], runtime: null, model: "", tier: "balanced",
  state: "standby", runs: 0, failures: 0, costUsd: 0, lastRunAt: null, createdFrom: "", createdAt: "", updatedAt: "", ...extra,
});
const noop = () => undefined;

describe("the agents of a project", () => {
  test("come with those invited by its sessions first, by how much they worked", () => {
    const ordered = orderSpecialists([specialist("a", "Writer"), specialist("b", "Reviewer"), specialist("c", "Tester")], [
      { specialistId: "c", sessions: 3, lastAt: "2026-12-16T10:00:00.000Z" },
      { specialistId: "b", sessions: 1, lastAt: "2026-12-15T10:00:00.000Z" },
    ]);
    expect(ordered.map((item) => item.specialist.id)).toEqual(["c", "b", "a"]);
  });

  test("are drawn with their use, the tools with their model, and the button of a new one", () => {
    const html = renderToStaticMarkup(
      createElement(
        LangProvider,
        { lang: "fr" },
        createElement(AgentsView, {
          overview: {
            specialists: [
              specialist("b", "Reviewer"),
              specialist("c", "Tester", { triggers: ["pull request"] }),
              specialist("a", "Writer"),
            ],
            enabled: true,
            modelChoice: true,
            models: { claude: ["opus"], zcode: ["glm-5.4"], hermes: [], acp: [] },
            use: [
              { specialistId: "b", sessions: 2, lastAt: "2026-12-16T10:00:00.000Z" },
              { specialistId: "c", sessions: 1, lastAt: "2026-12-16T12:00:00.000Z" },
              { specialistId: "a", sessions: 1, lastAt: "2026-12-16T10:00:00.000Z" },
            ],
          } satisfies SpecialistsOverview,
          agents: [
            { agentType: "claude", installed: true, binaryPath: "/a", acpAvailable: false, version: "1" },
            { agentType: "hermes", installed: false, binaryPath: null, acpAvailable: false, version: null },
          ] as never,
          agentModels: { claude: "opus", zcode: "", hermes: "", acp: "" } as never,
          error: null,
          onEdit: noop,
          onNew: noop,
          onOpenSettings: noop,
        }),
      ),
    ).replaceAll("&#x27;", "'");
    expect(html).toContain("Agents de code");
    expect(html).toContain("Claude");
    expect(html).toContain("Hermes");
    expect(html).toContain("non installé");
    // The line of the model: the model of Claude, the default named for a tool without one.
    expect(html).toContain("Modèle : opus");
    expect(html).toContain("Modèle : Réglage de l'outil");
    expect(html).toContain("Les agents de ce projet");
    // One invitation reads in the singular; a tie of sessions orders by the last date.
    expect(html).toContain("2 sessions");
    expect(html).toContain("1 session");
    expect(html.indexOf("Reviewer")).toBeLessThan(html.indexOf("Tester"));
    expect(html.indexOf("Tester")).toBeLessThan(html.indexOf("Writer"));
    expect(html).toContain("Nouvel agent");
  });

  test("say so when the agents could not be read", () => {
    const html = renderToStaticMarkup(
      createElement(
        LangProvider,
        { lang: "fr" },
        createElement(AgentsView, {
          overview: null,
          error: "boom",
          agents: [
            { agentType: "claude", installed: true, binaryPath: "/a", acpAvailable: false, version: "1" },
          ] as never,
          agentModels: { claude: "", zcode: "", hermes: "", acp: "" } as never,
          onEdit: noop,
          onNew: noop,
          onOpenSettings: noop,
        }),
      ),
    ).replaceAll("&#x27;", "'");
    expect(html).toContain("Les agents n'ont pas pu être lus.");
    expect(html).not.toContain("Les compétences n'ont pas pu être lues.");
  });

  test("keep a phrase whole: the chips of the form split on commas alone", () => {
    expect(chipsOfLine("pull request")).toEqual(["pull request"]);
    expect(chipsOfLine("  revue , code review ,  revue")).toEqual(["revue", "code review"]);
    const html = renderToStaticMarkup(
      createElement(
        LangProvider,
        { lang: "fr" },
        createElement(SpecialistForm, { specialist: specialist("b", "Reviewer", { triggers: ["pull request", "revue"] }), onSave: noop, onCancel: noop }),
      ),
    );
    // A trigger of two words shows as one chip, not two.
    expect(html).toContain(">pull request</span>");
  });

  test("draw the form of a specialist empty, and filled for one known", () => {
    const draw = (known?: SpecialistAgent) =>
      renderToStaticMarkup(
        createElement(LangProvider, { lang: "fr" }, createElement(SpecialistForm, { specialist: known, onSave: noop, onCancel: noop })),
      ).replaceAll("&#x27;", "'");
    expect(draw()).toContain("Créer");
    // The hint under the line of work: an empty field takes the name of the agent.
    expect(draw()).toContain("Laisse vide : la ligne de travail reprend le nom de l'agent.");
    // Each line of chips says its own rule: a trigger is a word or a phrase, a skill is a name of the base.
    expect(draw()).toContain('placeholder="Un mot ou une expression, puis Entrée"');
    expect(draw()).toContain('placeholder="Un nom de la base, puis Entrée"');
    // The daemon cuts the mission at 2000 and the instructions at 8000: the fields say so.
    expect(draw()).toContain('maxLength="2000"');
    expect(draw()).toContain('maxLength="8000"');
    expect(draw(specialist("b", "Reviewer", { triggers: ["pull request", "revue"] }))).toContain("revue");
  });

  test("wait for a save in flight: the submit is disabled while it runs", () => {
    const draw = (saving: boolean) =>
      renderToStaticMarkup(
        createElement(
          LangProvider,
          { lang: "fr" },
          createElement(SpecialistForm, { specialist: specialist("b", "Reviewer", { triggers: ["revue"] }), onSave: noop, onCancel: noop, saving }),
        ),
      );
    expect(draw(true)).toContain("disabled");
    expect(draw(false)).not.toContain("disabled");
  });
});
