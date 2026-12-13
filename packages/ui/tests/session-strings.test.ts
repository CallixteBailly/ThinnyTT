import { describe, expect, test } from "bun:test";
import { labelColon, tr } from "../src/i18n";

// Pins of the interface strings: the polish batch C (F19, F20, F21), then the session page.
describe("Interface strings", () => {
  test("the empty skill bar is short enough for the narrow inspector (F19)", () => {
    expect(tr("fr", "skillBarNone")).toBe("Aucune épinglée");
    expect(tr("en", "skillBarNone")).toBe("None pinned");
  });

  test("the deliverables count names nouns that agree with themselves (F20)", () => {
    expect(tr("fr", "deliverablesCount", { n: 2, add: "+18", del: "-10" })).toBe(
      "2 fichiers, +18 ajouts, -10 suppressions"
    );
    expect(tr("fr", "deliverablesCountNoDel", { n: 3, add: "+5" })).toBe("3 fichiers, +5 ajouts");
    expect(tr("en", "deliverablesCount", { n: 2, add: "+18", del: "-10" })).toBe(
      "2 files, +18 additions, -10 deletions"
    );
    expect(tr("en", "deliverablesCountNoDel", { n: 3, add: "+5" })).toBe("3 files, +5 additions");
  });

  test("the complete-goal button names its whole action (F21)", () => {
    expect(tr("fr", "goalComplete")).toBe("Marquer comme atteint");
    expect(tr("en", "goalComplete")).toBe("Mark reached");
  });

  test("the session page names itself and its back button", () => {
    expect(tr("fr", "sessionInspector")).toBe("Page de session");
    expect(tr("en", "sessionInspector")).toBe("Session page");
    expect(tr("fr", "back")).toBe("Retour");
    expect(tr("en", "back")).toBe("Back");
    // The recap block inside the transcript keeps its own short label.
    expect(tr("fr", "recap")).toBe("Récap");
    expect(tr("en", "recap")).toBe("Recap");
  });

  test("the report tab and its facts read in both languages", () => {
    expect(tr("fr", "report")).toBe("Rapport");
    expect(tr("en", "report")).toBe("Report");
    expect(tr("fr", "reportFactSchedule")).toBe("Tâche planifiée");
    expect(tr("en", "reportFactSchedule")).toBe("Scheduled task");
    expect(tr("fr", "reportFactLastRun")).toBe("Dernier lancer");
    expect(tr("en", "reportFactLastRun")).toBe("Last run");
    expect(tr("fr", "reportFactStarted")).toBe("Début");
    expect(tr("en", "reportFactStarted")).toBe("Started");
    expect(tr("fr", "reportFactActivity")).toBe("Dernière activité");
    expect(tr("en", "reportFactActivity")).toBe("Last activity");
    expect(tr("fr", "reportFactDuration")).toBe("Durée");
    expect(tr("en", "reportFactDuration")).toBe("Duration");
    expect(tr("fr", "reportFactResult")).toBe("Résultat");
    expect(tr("en", "reportFactResult")).toBe("Result");
    expect(tr("fr", "reportAnswer")).toBe("Réponse de l'agent");
    expect(tr("en", "reportAnswer")).toBe("Answer of the agent");
    expect(tr("fr", "reportOutsideTools")).toBe("Hors appels d'outils");
    expect(tr("en", "reportOutsideTools")).toBe("Outside tool calls");
    // The creation reads as the language writes it, and the search placeholder fits the 240 px list.
    expect(tr("fr", "createdAt", { time: "13:02" })).toBe("Créée à 13:02");
    expect(tr("en", "createdAt", { time: "13:02" })).toBe("Created at 13:02");
    expect(tr("fr", "searchPlaceholder")).toBe("Rechercher");
  });

  test("the signature names the agent, the date and the time", () => {
    expect(tr("fr", "reportSignature", { agent: "Claude", date: "5 décembre 2026", time: "09:30" })).toBe(
      "Rapport écrit par Claude le 5 décembre 2026 à 09:30"
    );
    expect(tr("en", "reportSignature", { agent: "Claude", date: "5 December 2026", time: "09:30" })).toBe(
      "Report written by Claude on 5 December 2026 at 09:30"
    );
  });

  test("the page of a report reads in both languages", () => {
    expect(tr("fr", "scheduleLastReport")).toBe("Dernier rapport");
    expect(tr("en", "scheduleLastReport")).toBe("Last report");
    expect(tr("fr", "reportOpen")).toBe("Ouvrir le rapport");
    expect(tr("en", "reportOpen")).toBe("Open the report");
    expect(tr("fr", "reportWritten")).toBe("Page de rapport écrite pour cette demande.");
    expect(tr("en", "reportWritten")).toBe("Report page written for this request.");
    expect(tr("fr", "reportTimeline")).toBe("Déroulé du run");
    expect(tr("en", "reportTimeline")).toBe("Run timeline");
    expect(tr("fr", "copyReport")).toBe("Copier le rapport");
    expect(tr("en", "copyReport")).toBe("Copy the report");
  });
});

describe("The colon after a label", () => {
  test("spaced in French, tight in English", () => {
    expect(labelColon("fr")).toBe(" : ");
    expect(labelColon("en")).toBe(": ");
  });
});
