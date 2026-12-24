import { expect, test } from "bun:test";
import type { CommandRecord, HarnessItem, HookRecord, ProjectRecord } from "@thinnytt/shared";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CommandEditor, HookEditor, HookReview } from "../src/components/settings/AutomationEditors";
import { CommandsView, HookHistory, HooksView, importableCommands } from "../src/components/settings/AutomationsPane";
import { LangProvider, type UiLang } from "../src/i18n";

const now = new Date().toISOString();
const project = { id: "p", name: "Accounts" } as ProjectRecord;
const choices = { projects: [project], specialists: [{ id: "s", name: "Notes specialist" }] };
const hook: HookRecord = {
  id: "h", name: "After review", enabled: true, event: "session.completed", conditions: { projectId: "p" },
  action: { kind: "command", command: "printf 'ready'" }, firedCount: 2, lastFiredAt: now,
  createdFrom: "by hand", createdAt: now, updatedAt: now,
};
const command: CommandRecord = {
  id: "c", name: "local-notes", description: "Summarize the meeting", template: "Summarize {args}",
  projectId: null, agentType: null, specialistId: null, enabled: false,
  createdFrom: "claude: /tmp/notes.md", createdAt: now, updatedAt: now,
};
const nothing = () => undefined;
const succeeds = async () => true;
const render = (node: ReactNode, lang: UiLang = "fr") =>
  renderToStaticMarkup(<LangProvider lang={lang}>{node}</LangProvider>);

test("shows hook trigger, action, scope, switch and history details", () => {
  const view = render(<HooksView busy={false} choices={choices} hooks={[hook]} fires={{}} hooksEnabled
    onToggleEnabled={nothing} onUnfoldHook={nothing} onSave={succeeds} onRemove={succeeds} />);
  expect(view).toContain('id="set-hooks-enabled"');
  expect(view).toContain("After review");
  expect(view).toContain("Un tour se termine bien");
  expect(view).toContain("Accounts");
  expect(view).toContain("2 déclenchements");
  expect(view).toContain("Déclenchements");
  const history = render(<HookHistory id="history" fires={[{
    id: "fire", hookId: "h", event: "session.completed", sessionId: "session", createdAt: now,
    outcome: { kind: "command", ok: false, exitCode: 2, output: "first line\nsecond line" },
  }]} />);
  expect(history).toContain("Code de sortie 2");
  expect(history).toContain("first line");
  expect(history).toContain("second line");
  expect(history).toContain("<details");
  expect(history).not.toContain("<details open");
  expect(render(<HookHistory id="history" fires={[]} />)).toContain("Il ne s&#x27;est encore rien passé.");
});

test("shell and order editors lead to a review with the exact action and trigger", () => {
  const editor = render(<HookEditor item={hook} choices={choices} busy={false} onSave={nothing} onCancel={nothing} />, "en");
  expect(editor).toContain("Review before saving");
  expect(editor).not.toContain("Confirm save");
  const review = render(<HookReview draft={hook} choices={choices} busy={false} onBack={nothing} onConfirm={nothing} />, "en");
  expect(review).toContain("A turn ends well");
  expect(review).toContain("printf &#x27;ready&#x27;");
  expect(review).toContain("Accounts");
  expect(review).toContain("Confirm save");
  const order = render(<HookReview draft={{
    ...hook, action: { kind: "order", target: "new", projectId: project.id, specialistId: "s", order: "Summarize the notes\nKeep the dates." },
  }} choices={choices} busy={false} onBack={nothing} onConfirm={nothing} />, "en");
  expect(order).toContain("In a new session");
  expect(order).toContain("Notes specialist");
  expect(order).toContain("Summarize the notes\nKeep the dates.");
});

test("lists editable command templates and restricts imports to Claude Code and ZCode commands", () => {
  const view = render(<CommandsView busy={false} commands={[command]} choices={choices} imports={null}
    onLoadImports={nothing} onImport={nothing} onSave={succeeds} onRemove={succeeds} onToggle={nothing} />);
  expect(view).toContain("/local-notes");
  expect(view).toContain("Summarize the meeting");
  expect(view).toContain("partout");
  expect(view).toContain("éteinte");
  expect(view).toContain("importée de Claude Code");
  expect(view).toContain("Importer depuis l&#x27;inventaire");
  expect(view).not.toMatch(/[\u2019\u2014]/);
  const editor = render(<CommandEditor item={command} choices={choices} busy={false} onSave={nothing} onCancel={nothing} />);
  expect(editor).toContain("Summarize {args}");
  expect(editor).toContain("{1} à {9}");
  const item: HarnessItem = { kind: "command", name: "a", scope: "user", description: "", path: "/a", tools: ["claude"] };
  const projectItem: HarnessItem = { ...item, name: "project-only", path: "/project/command", scope: "project" };
  const inventory: HarnessItem[] = [item, projectItem, { ...item, tools: ["hermes"] }, { ...item, kind: "skill" }];
  expect(importableCommands(inventory)).toEqual([item]);
  expect(importableCommands(inventory, project.id)).toEqual([projectItem]);
});
