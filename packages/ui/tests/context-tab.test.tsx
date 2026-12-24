import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { AgentType, KnowledgePart, OrderPreview, ProjectContextFile, ProjectRecord } from "@thinnytt/shared";
import { dict, LangProvider } from "../src/i18n";
import { ContextFiles } from "../src/components/report/ContextFiles";
import { type ContextSection, ContextTabView, type KnowledgeView } from "../src/components/report/ContextTab";
import { InstructionsEditor, instructionsSaveError, shownText } from "../src/components/report/InstructionsEditor";
import { KnowledgeEditor, knowledgeDraftError } from "../src/components/report/KnowledgeEditor";
import { OrderPreviewView } from "../src/components/report/OrderPreview";
import { composeModels, modelsAnswered, modelsShown, StageModelsTable } from "../src/components/report/StageModelsTable";

const render = (lang: "fr" | "en", element: ReactElement) =>
  renderToStaticMarkup(createElement(LangProvider, { lang }, element)).replaceAll("&#x27;", "'");
const noop = () => undefined;
/** The two texts of knowledge of the project, as the tab holds them. */
const knowledge = (over: Partial<KnowledgeView> = {}): KnowledgeView => ({
  businessLogic: "Un client commande, la TVA se calcule au taux du pays de livraison.",
  dataSchema: "",
  state: { businessLogic: "idle", dataSchema: "idle" },
  draft: { businessLogic: null, dataSchema: null },
  drafting: { businessLogic: false, dataSchema: false },
  draftFailure: null,
  onSave: noop,
  onDraft: noop,
  onKeepDraft: noop,
  onRejectDraft: noop,
  ...over,
});
const editor = (part: KnowledgePart, over: Partial<React.ComponentProps<typeof KnowledgeEditor>> = {}) =>
  createElement(KnowledgeEditor, { part, text: "", state: "idle", draft: null, drafting: false, draftFailure: null, onSave: noop, onDraft: noop, onKeepDraft: noop, onRejectDraft: noop, ...over });
const preview: OrderPreview = {
  order: "Lis le diff de la branche",
  stage: "review",
  model: { model: "opus", from: "stage" },
  specialist: null,
  skills: [{ name: "tdd-workflow", reason: "project" }, { name: "git-hooks", reason: "words" }],
  blocks: [
    { name: "instructions", side: "before", chars: 140 },
    { name: "order", side: "alone", chars: 24 },
  ],
  prompt: "[ThinnyTT project instructions]\nLance les tests.\n[/ThinnyTT project instructions]\n\nLis le diff de la branche",
};
const catalog: Record<AgentType, string[]> = { claude: ["opus", "sonnet"], zcode: ["glm-5.4"], hermes: [], acp: [] };
const files: ProjectContextFile[] = [
  { name: "AGENTS.md", present: true, path: "/proj/AGENTS.md", size: 512, modifiedAt: "2026-12-16T10:00:00.000Z" },
  { name: "CLAUDE.md", present: false, path: "/proj/CLAUDE.md", size: null, modifiedAt: null },
  { name: "GEMINI.md", present: true, path: "/proj/GEMINI.md", size: 2048, modifiedAt: "2026-12-17T10:00:00.000Z" },
];
const project: ProjectRecord = {
  id: "p1",
  name: "Démo",
  path: "/proj",
  defaultAgent: "claude",
  gitBranch: null,
  instructions: "Lance les tests.",
  stageModels: { claude: { review: "opus" } },
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-16T10:00:00.000Z",
};

describe("the tab Contexte", () => {
  test("the instructions: the text, the count against its ceiling, and the word that says it was saved", () => {
    const html = render("fr", createElement(InstructionsEditor, { instructions: "Lance les tests.", onChange: () => undefined, state: "saved" }));
    expect(html).toContain("Lance les tests.");
    expect(html).toContain("16 / 4000");
    expect(html).toContain("Instructions enregistrées");
    expect(render("en", createElement(InstructionsEditor, { instructions: "", onChange: () => undefined, state: "idle" }))).toContain("0 of 4000");
    // One character: the count chooses its key, as the other counts of the tab.
    const one = render("fr", createElement(InstructionsEditor, { instructions: "a", onChange: () => undefined, state: "idle" }));
    expect(one).toContain("1 / 4000 caractère");
    expect(one).not.toContain("1 / 4000 caractères");
    expect(render("en", createElement(InstructionsEditor, { instructions: "a", onChange: () => undefined, state: "idle" }))).toContain("1 of 4000 characters");
  });

  test("the field says when a save runs, and the refusal is said in the words of the console", () => {
    const saving = render("fr", createElement(InstructionsEditor, { instructions: "Lance les tests.", onChange: () => undefined, state: "saving" }));
    expect(saving).toContain("Enregistrement...");
    expect(saving).not.toContain("Instructions enregistrées");
    expect(render("en", createElement(InstructionsEditor, { instructions: "", onChange: () => undefined, state: "saving" }))).toContain("Saving...");
    // A refusal (400) is said by the dictionary, in the language of the console, and the field keeps the refused text.
    const refusedFr = dict.fr.contextInstructionsRefused;
    const refused = render("fr", createElement(InstructionsEditor, { instructions: "Lance les tests.", onChange: () => undefined, state: { error: instructionsSaveError({ status: 400 }, refusedFr) } }));
    expect(refused).toContain(refusedFr);
    expect(refused).toContain("Lance les tests.");
    const refusedEn = render("en", createElement(InstructionsEditor, { instructions: "", onChange: () => undefined, state: { error: instructionsSaveError({ status: 400 }, dict.en.contextInstructionsRefused) } }));
    expect(refusedEn).toContain(dict.en.contextInstructionsRefused);
    // Any other failure says what it was, as before.
    expect(instructionsSaveError(new Error("The daemon is out of reach."), refusedFr)).toBe("The daemon is out of reach.");
    expect(instructionsSaveError("boom", refusedFr)).toBe("boom");
  });

  test("the text the field shows: a text registered elsewhere is shown, an own save does not clobber what is typed", () => {
    // The registered text moved from elsewhere: it is shown.
    expect(shownText("Lance les tests.", "", null)).toBe("Lance les tests.");
    // An own save answers the text it sent, and the field holds it: nothing moves.
    expect(shownText("Lance les tests.", "Lance les tests.", "Lance les tests.")).toBe("Lance les tests.");
    // An own save answers while a newer text is being typed: the newer stays.
    expect(shownText("Lance les tests.", "Lance les tests, puis lance les builds.", "Lance les tests.")).toBe("Lance les tests, puis lance les builds.");
    // The registered text is already shown: nothing moves.
    expect(shownText("abc", "abc", null)).toBe("abc");
  });

  test("an order as it leaves: its stage, its model and what chose it, its skills and why, its blocks, the whole prompt", () => {
    const html = render("fr", createElement(OrderPreviewView, { preview }));
    expect(html).toContain("Revue");
    expect(html).toContain("opus");
    expect(html).toContain("(depuis l'étape)");
    expect(html).toContain("tdd-workflow");
    expect(html).toContain("du projet");
    expect(html).toContain("par les mots de l'ordre");
    expect(html).toContain("les instructions du projet");
    expect(html).toContain("140 caractères");
    expect(html).toContain("Le prompt complet");
    expect(html).toContain("Lis le diff de la branche");
  });

  test("one character, one byte: the counts choose their key by the count", () => {
    const one = render("fr", createElement(OrderPreviewView, { preview: { ...preview, blocks: [{ name: "order", side: "alone", chars: 1 }] } }));
    expect(one).toContain("1 caractère");
    expect(one).not.toContain("1 caractères");
    expect(render("en", createElement(OrderPreviewView, { preview: { ...preview, blocks: [{ name: "order", side: "alone", chars: 1 }] } }))).toContain("1 character");
    const oneFile = render("fr", createElement(ContextFiles, { files: [{ ...files[0]!, size: 1 }], onRead: () => undefined }));
    expect(oneFile).toContain("1 octet");
    expect(oneFile).not.toContain("1 octets");
    expect(render("en", createElement(ContextFiles, { files: [{ ...files[0]!, size: 1 }], onRead: () => undefined }))).toContain("1 byte");
  });

  test("the table of the models: a row by stage, a column by tool, a select by cell, the chosen model in one", () => {
    const html = render(
      "fr",
      createElement(StageModelsTable, {
        projectId: "p1",
        updatedAt: "2026-12-16T10:00:00.000Z",
        answer: null,
        models: { claude: { review: "opus" } },
        catalog,
        onChange: () => undefined,
      }),
    );
    expect(html).toContain("Planification");
    expect(html).toContain("#revue");
    expect(html).toContain("#plan");
    expect(html).toContain("Implémentation");
    expect(html).toContain("Documentation");
    expect(html).toContain("Claude");
    expect(html).toContain("ZCode");
    // Twenty tables of the console (`ConsoleSelect`, a combobox, not a native select): four tools by five stages.
    expect(html.match(/role="combobox"/g)?.length).toBe(20);
    // "Comme la session" is the entry of every table but the one that holds a chosen model.
    expect(html.match(/Comme la session/g)?.length).toBe(19);
    expect(html.match(/cselect-label">opus<\/span>/g)?.length).toBe(1);
  });

  test("the models shown and composed: a change composed from the map sent holds the first one, the answer hands back to the record", () => {
    const first = composeModels({}, "claude", "review", "opus");
    expect(first).toEqual({ claude: { review: "opus" } });
    const sent = { projectId: "p1", at: null, models: first };
    // The record has not answered the save: what was sent stays shown, whatever its date.
    expect(modelsShown(sent, "p1", "2026-12-16T10:00:00.000Z", {})).toEqual(first);
    // A second cell composes from the map shown: the first change is held.
    const second = composeModels(modelsShown(sent, "p1", "2026-12-16T10:00:00.000Z", {}), "zcode", "plan", "glm-5.4");
    expect(second).toEqual({ claude: { review: "opus" }, zcode: { plan: "glm-5.4" } });
    // The answer marks the map with the date of the record it answered: the record, which holds
    // the change, is shown again. An answer more recent than the record leaves what was sent.
    const answered = { projectId: "p1", at: "2026-12-16T10:00:05.000Z", models: second };
    expect(modelsShown(answered, "p1", "2026-12-16T10:00:05.000Z", second)).toEqual(second);
    expect(modelsShown(answered, "p1", "2026-12-16T10:00:00.000Z", first)).toEqual(second);
    // A record as recent or newer than the answer takes over.
    expect(modelsShown(answered, "p1", "2026-12-16T10:00:06.000Z", first)).toEqual(first);
    // A map sent for another project is not shown, and none sent: the props.
    expect(modelsShown(sent, "p2", "2026-12-16T10:00:00.000Z", {})).toEqual({});
    expect(modelsShown(null, "p1", "2026-12-16T10:00:00.000Z", first)).toEqual(first);
    // No date on the record: the answered map stays, there is nothing to compare it against.
    expect(modelsShown(answered, "p1", null, first)).toEqual(second);
    // Back to the session empties the cell; the last cell of a tool empties the tool.
    expect(composeModels(second, "claude", "review", "")).toEqual({ zcode: { plan: "glm-5.4" } });
    expect(composeModels({ claude: { review: "opus" } }, "claude", "review", "")).toEqual({});
  });

  test("the pending map is marked by a fresh answer alone; an overtaken one leaves it as composed", () => {
    const sent = { projectId: "p1", at: null, models: { claude: { review: "opus" } } };
    // The answer of the last save sent marks the pending map with the date of the record it answered.
    expect(modelsAnswered(sent, { at: "2026-12-16T10:00:05.000Z", models: { claude: { review: "opus" } }, fresh: true })).toEqual({
      projectId: "p1",
      at: "2026-12-16T10:00:05.000Z",
      models: { claude: { review: "opus" } },
    });
    // The answer of an overtaken save is older than the composition: it marks nothing.
    expect(modelsAnswered(sent, { at: "2026-12-16T10:00:05.000Z", models: { claude: { review: "opus" } }, fresh: false })).toEqual(sent);
    // An answer with nothing pending marks nothing, and no answer at all either.
    const answered = { projectId: "p1", at: "2026-12-16T10:00:05.000Z", models: { claude: { review: "opus" } } };
    expect(modelsAnswered(answered, { at: "2026-12-16T10:00:09.000Z", models: {}, fresh: true })).toEqual(answered);
    expect(modelsAnswered(null, { at: "2026-12-16T10:00:09.000Z", models: {}, fresh: true })).toBeNull();
    expect(modelsAnswered(sent, null)).toEqual(sent);
    // And while it stays pending, a record that moved without an answer of the tab does not take over.
    expect(modelsShown(sent, "p1", "2026-12-16T11:00:00.000Z", {})).toEqual(sent.models);
  });

  test("two quick cells and a third: the overtaken answer rolls nothing back, the last PATCH carries A, B and C", () => {
    // Cell A is sent (PATCH-1), then cell B before its answer (PATCH-2 composes A and B).
    const afterA = composeModels({}, "claude", "review", "opus");
    const afterB = composeModels(afterA, "zcode", "plan", "glm-5.4");
    const pending = { projectId: "p1", at: null, models: afterB };
    // The answer of PATCH-1 lands overtaken, its record holds A alone: it marks nothing, and B stays in its cell.
    const overtaken = modelsAnswered(pending, { at: "2026-12-16T10:00:05.000Z", models: afterA, fresh: false });
    expect(overtaken).toEqual(pending);
    expect(modelsShown(overtaken, "p1", "2026-12-16T10:00:00.000Z", {})).toEqual(afterB);
    // Seeing B kept, the owner edits cell C: PATCH-3 composes from what is shown, A, B and C.
    const shown = modelsShown(overtaken, "p1", "2026-12-16T10:00:00.000Z", {});
    const afterC = composeModels(shown, "acp", "docs", "glm-doc");
    expect(afterC).toEqual({ claude: { review: "opus" }, zcode: { plan: "glm-5.4" }, acp: { docs: "glm-doc" } });
    // The fresh answer of PATCH-3, the last save sent, closes on all three.
    const closed = modelsAnswered(overtaken, { at: "2026-12-16T10:00:09.000Z", models: afterC, fresh: true });
    expect(closed).toEqual({ projectId: "p1", at: "2026-12-16T10:00:09.000Z", models: afterC });
    expect(modelsShown(closed, "p1", "2026-12-16T10:00:09.000Z", afterC)).toEqual(afterC);
    // On the plain path, without the third cell, the fresh answer of PATCH-2 closes on A and B.
    const plain = modelsAnswered(pending, { at: "2026-12-16T10:00:07.000Z", models: afterB, fresh: true });
    expect(plain).toEqual({ projectId: "p1", at: "2026-12-16T10:00:07.000Z", models: afterB });
    expect(modelsShown(plain, "p1", "2026-12-16T10:00:07.000Z", afterB)).toEqual(afterB);
  });

  test("the context files: there or not, with size and date, and a way to read one that is there", () => {
    const html = render("fr", createElement(ContextFiles, { files, onRead: () => undefined }));
    expect(html).toContain("AGENTS.md");
    expect(html).toContain("512 octets");
    expect(html).toContain("CLAUDE.md");
    expect(html).toContain("absent");
    // Each button names its file to a screen reader; a file that is not there has no button.
    expect(html).toContain('aria-label="Lire AGENTS.md"');
    expect(html).toContain('aria-label="Lire GEMINI.md"');
    expect(html).not.toContain('aria-label="Lire CLAUDE.md"');
    // Two buttons: each says "Lire" once in its label and once as its text.
    expect(html.match(/Lire/g)?.length).toBe(4);
    expect(render("en", createElement(ContextFiles, { files, onRead: () => undefined }))).toContain("512 bytes");
    expect(render("en", createElement(ContextFiles, { files, onRead: () => undefined }))).toContain('aria-label="Read AGENTS.md"');
  });

  test("the tab drawn by section: the instructions and the files under one tab, the models under another, the preview under the third", () => {
    const draw = (section: ContextSection) =>
      render(
        "fr",
        createElement(ContextTabView, {
          project,
          section,
          onSection: () => undefined,
          knowledge: knowledge(),
          instructionsState: "saved",
          modelsState: "idle",
          order: "Lis le diff",
          onOrder: () => undefined,
          previewRunning: false,
          previewError: null,
          preview,
          onForesee: () => undefined,
          catalog,
          modelsAnswer: null,
          onSaveInstructions: () => undefined,
          onSaveModels: () => undefined,
          files,
          filesError: null,
          onReadFile: () => undefined,
          readError: true,
          reading: null,
          onCloseReading: () => undefined,
        }),
      );
    // The instructions as they are registered, and the word that says they were saved.
    const instructions = draw("instructions");
    expect(instructions).toContain("Lance les tests.");
    expect(instructions).toContain("Instructions enregistrées");
    // The files of the folder, each button named for its file, and the sentence of a read that failed.
    expect(instructions).toContain("AGENTS.md");
    expect(instructions).toContain("512 octets");
    expect(instructions).toContain("absent");
    expect(instructions).toContain('aria-label="Lire AGENTS.md"');
    expect(instructions).toContain('aria-label="Lire GEMINI.md"');
    expect(instructions).toContain("Le fichier n'a pas pu être lu.");
    expect(instructions).not.toContain('role="combobox"');
    // The table: five stages by four tools, one combobox each.
    const models = draw("models");
    expect(models).toContain("Modèles par étape");
    expect(models.match(/role="combobox"/g)?.length).toBe(20);
    // The preview of the order given.
    const withPreview = draw("preview");
    expect(withPreview).toContain("Le prompt complet");
    expect(withPreview).toContain("Lis le diff de la branche");
    // Five tabs name the sections, and one alone is open.
    expect(withPreview.match(/<button[^>]*class="ptab/g)?.length).toBe(5);
    expect(withPreview.match(/class="ptab is-on"/g)?.length).toBe(1);
  });

  test("the tab drawn by section: the business logic under its tab, the schema under another", () => {
    const draw = (section: ContextSection) =>
      render(
        "fr",
        createElement(ContextTabView, {
          project,
          section,
          onSection: () => undefined,
          knowledge: knowledge(),
          instructionsState: "idle",
          modelsState: "idle",
          order: "",
          onOrder: () => undefined,
          previewRunning: false,
          previewError: null,
          preview: null,
          onForesee: () => undefined,
          catalog,
          modelsAnswer: null,
          onSaveInstructions: noop,
          onSaveModels: noop,
          files,
          filesError: null,
          onReadFile: noop,
          readError: false,
          reading: null,
          onCloseReading: noop,
        }),
      );
    const business = draw("business");
    expect(business).toContain("Logique métier du projet");
    expect(business).toContain("Un client commande, la TVA se calcule au taux du pays de livraison.");
    // The schema is empty on this project: its field says what goes there.
    const schema = draw("schema");
    expect(schema).toContain("Schéma du projet");
    expect(schema).toContain("Ex. : prisma/schema.prisma");
    expect(schema).not.toContain("Logique métier du projet");
    // The two tabs name themselves, in English too.
    expect(business).toContain(">Logique métier</button>");
    expect(business).toContain(">Schéma</button>");
    expect(draw("schema").match(/class="ptab is-on"[^>]*>Schéma</)?.length).toBe(1);
    const english = render(
      "en",
      createElement(ContextTabView, {
        project,
        section: "business",
        onSection: noop,
        knowledge: knowledge(),
        instructionsState: "idle",
        modelsState: "idle",
        order: "",
        onOrder: noop,
        previewRunning: false,
        previewError: null,
        preview: null,
        onForesee: noop,
        catalog,
        modelsAnswer: null,
        onSaveInstructions: noop,
        onSaveModels: noop,
        files,
        filesError: null,
        onReadFile: noop,
        readError: false,
        reading: null,
        onCloseReading: noop,
      }),
    );
    expect(english).toContain(">Business logic</button>");
    expect(english).toContain("Business logic of the project");
  });

  test("a text of knowledge: what is registered, its count against its ceiling, and a way to have the assistant write it", () => {
    const html = render("fr", editor("businessLogic", { text: "Un client commande." }));
    expect(html).toContain("Logique métier du projet");
    expect(html).toContain("Un client commande.");
    expect(html).toContain("19 / 6000 caractères");
    expect(html).toContain("Faire rédiger par l'assistant");
    // No draft waits: nothing to keep or to reject.
    expect(html).not.toContain("Garder et enregistrer");
    const one = render("fr", editor("businessLogic", { text: "a" }));
    expect(one).toContain("1 / 6000 caractère");
    expect(one).not.toContain("1 / 6000 caractères");
    expect(render("en", editor("dataSchema"))).toContain("0 of 6000 characters");
    expect(render("fr", editor("dataSchema", { text: "x", state: "saved" }))).toContain("Texte enregistré");
    // A refusal is said in the words of the console, as for the instructions.
    const refused = render("fr", editor("dataSchema", { text: "x", state: { error: instructionsSaveError({ status: 400 }, dict.fr.contextKnowledgeRefused) } }));
    expect(refused).toContain(dict.fr.contextKnowledgeRefused);
  });

  test("a draft by the assistant waits to be read: shown as it reads, kept or rejected, and the registered text is not typed over", () => {
    const html = render("fr", editor("dataSchema", { draft: "## Où vivent les données\n\n`prisma/schema.prisma` : Invoice, Line, Client." }));
    expect(html).toContain("Brouillon de l'assistant, à relire.");
    // The draft is given to the Markdown of the console, whole: its engine loads when it is first
    // met, so a render holds the text raw or drawn; both keep every word of the draft.
    expect(html).toContain("skread-body");
    expect(html).toContain("Où vivent les données");
    expect(html).toContain("Invoice, Line, Client.");
    expect(html).toContain("prisma/schema.prisma");
    expect(html).toContain("Garder et enregistrer");
    expect(html).toContain("Rejeter");
    // The field of the registered text is not drawn while a draft waits.
    expect(html).not.toContain("<textarea");
    expect(html).not.toContain("Faire rédiger par l'assistant");
    expect(render("en", editor("dataSchema", { draft: "Draft" }))).toContain("Keep and save");
  });

  test("while the assistant writes, its button says so and waits; a failure is said, and a missing model in the words of the console", () => {
    const writing = render("fr", editor("businessLogic", { drafting: true }));
    expect(writing).toContain("Rédaction par l'assistant…");
    expect(writing).toMatch(/<button[^>]*class="mini-btn"[^>]*disabled=""[^>]*>Rédaction par l'assistant…/);
    expect(writing).not.toContain("Faire rédiger par l'assistant");
    // The field waits while the assistant writes: strokes typed then would be lost when the draft lands.
    expect(writing).toMatch(/<textarea[^>]*disabled=""/);
    const failed = render("fr", editor("businessLogic", { draftFailure: "L'assistant n'a pas pu rédiger ce texte :boom" }));
    expect(failed).toContain("L'assistant n'a pas pu rédiger ce texte :boom");
    // The daemon names the failure by its code: a model that is not there, and one that answered
    // nothing, are each said in the words of the console, and never the one for the other.
    const strings = { noModel: dict.fr.contextDraftNoModel, unanswered: dict.fr.contextDraftUnanswered, failed: dict.fr.contextDraftFailed, colon: " : " };
    expect(knowledgeDraftError({ status: 503, code: "no_model" }, strings)).toBe(dict.fr.contextDraftNoModel);
    expect(knowledgeDraftError({ status: 502, code: "failed" }, strings)).toBe(dict.fr.contextDraftUnanswered);
    expect(knowledgeDraftError(new Error("The daemon is out of reach."), strings)).toBe(`${dict.fr.contextDraftFailed} : The daemon is out of reach.`);
    expect(knowledgeDraftError("boom", strings)).toBe(`${dict.fr.contextDraftFailed} : boom`);
  });

  test("an order names its two blocks of knowledge as it names the others", () => {
    const html = render(
      "fr",
      createElement(OrderPreviewView, {
        preview: { ...preview, blocks: [{ name: "business-logic", side: "before", chars: 40 }, { name: "schema", side: "before", chars: 60 }, ...preview.blocks] },
      }),
    );
    expect(html).toContain("la logique métier du projet");
    expect(html).toContain("le schéma du projet");
    expect(render("en", createElement(OrderPreviewView, { preview: { ...preview, blocks: [{ name: "schema", side: "before", chars: 60 }] } }))).toContain("the schema of the project");
  });

  test("says that a first read runs, for the files and for the models, instead of a blank or a failure", () => {
    const base = {
      project,
      onSection: () => undefined,
      knowledge: knowledge(),
      instructionsState: "idle" as const,
      modelsState: "idle" as const,
      order: "",
      onOrder: () => undefined,
      previewRunning: false,
      previewError: null,
      preview: null,
      onForesee: () => undefined,
      modelsAnswer: null,
      onSaveInstructions: () => undefined,
      onSaveModels: () => undefined,
      files: null,
      filesError: null,
      onReadFile: () => undefined,
      readError: false,
      reading: null,
      onCloseReading: () => undefined,
    };
    // The section of the tab names the models; its head says by what they are chosen.
    const files = render("fr", createElement(ContextTabView, { ...base, section: "instructions" }));
    expect(files).toContain("Lecture en cours…");
    const models = render("fr", createElement(ContextTabView, { ...base, section: "models", catalog: null }));
    expect(models).toContain("Lecture en cours…");
    expect(models).not.toContain("Le contexte n'a pas pu être lu.");
    expect(models).toContain(">Modèles</button>");
    expect(models).toContain("Modèles par étape");
  });
});

test("the preview labels a delegated subagent block", () => {
  const html = render("fr", createElement(OrderPreviewView, {
    preview: { ...preview, blocks: [{ name: "subagent", side: "before", chars: 80 }] },
  }));
  expect(html).toContain("Sous-agent");
});
