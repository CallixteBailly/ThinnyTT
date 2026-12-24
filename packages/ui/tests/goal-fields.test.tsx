import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { GoalFields } from "../src/components/GoalFields";
import { GoalCapsRows } from "../src/components/settings/GoalCapsRows";
import { defaultGoalLimits, goalFields } from "../src/goalForm";
import { LangProvider } from "../src/i18n";
import { goalFromForm } from "../src/scheduleForm";

test("renders the verifier and default limits in English and French", () => {
  const fields = <GoalFields fields={goalFields()} onChange={() => undefined} />;
  const english = renderToStaticMarkup(<LangProvider lang="en">{fields}</LangProvider>);
  const french = renderToStaticMarkup(<LangProvider lang="fr">{fields}</LangProvider>);
  expect(english).toContain("Verifier (optional)");
  expect(french).toContain("Vérificateur (facultatif)");
  for (const value of ["10", "5", "120"]) {
    expect(english).toContain(`placeholder="${value}"`);
  }
});

test("schedule form carries selected limits and clears a disabled goal", () => {
  const input = {
    enabled: true, objective: " Check the queue. ", verifyCommand: " fixture-check ",
    maxRounds: "3", maxCostUsd: "1,50", maxMinutes: "",
  };
  expect(goalFromForm(input)).toEqual({
    objective: "Check the queue.", verifyCommand: "fixture-check", maxRounds: 3, maxCostUsd: 1.5, maxMinutes: null,
  });
  expect(goalFromForm({ ...input, enabled: false })).toBeNull();
  expect(goalFromForm({ ...input, objective: " " })).toBeNull();
});

test("settings render all three editable budget values", () => {
  const html = renderToStaticMarkup(
    <LangProvider lang="en">
      <GoalCapsRows defaults={defaultGoalLimits} onSave={async () => true} />
    </LangProvider>,
  );
  expect(html).toContain("Rounds per objective");
  expect(html).toContain("Cost per objective (USD)");
  expect(html).toContain("Time per objective (min)");
  expect(html.match(/type="number"/g)).toHaveLength(3);
});
