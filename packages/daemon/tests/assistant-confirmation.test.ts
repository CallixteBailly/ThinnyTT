import { describe, expect, test } from "bun:test";
import {
  CONFIRMATION_TTL_MS,
  agreementAtStart,
  describeTimingWords,
  isBareAgreement,
  isConfirmationExpired,
} from "../src/assistant-confirmation";

describe("the answer of the user to a proposed action", () => {
  test("hears a yes at the start of a message, as a voice gives it", () => {
    for (const text of [
      "oui",
      "Oui.",
      "Oui !",
      "ok",
      "Okay, fais-le",
      "d'accord",
      "D'accord, vas-y",
      "daccord",
      "vas-y",
      "ça marche",
      "Ca marche",
      "oui oui",
      "ouais",
      "yes",
      "Yes, go ahead",
      "sure",
      "confirm",
    ]) {
      expect(agreementAtStart(text)).toBe("yes");
    }
  });

  test("hears a no at the start of a message", () => {
    for (const text of [
      "non",
      "Non merci",
      "annule",
      "Annulation",
      "laisse tomber",
      "arrête",
      "stop",
      "ne fais pas",
      "pas maintenant",
      "no",
      "nope",
      "cancel",
      "do not",
      "forget it",
    ]) {
      expect(agreementAtStart(text)).toBe("no");
    }
  });

  test("hears neither in a message that only looks like one", () => {
    // A word that begins like another is not that word.
    expect(agreementAtStart("ouvre la tâche")).toBeNull();
    expect(agreementAtStart("note")).toBeNull();
    expect(agreementAtStart("okej")).toBeNull();
    expect(agreementAtStart("Chaque matin à 7 h 26 résume mes mails")).toBeNull();
    expect(agreementAtStart("Plutôt à 8 h")).toBeNull();
    expect(agreementAtStart("")).toBeNull();
  });

  test("tells a bare yes from a yes that says something else", () => {
    expect(isBareAgreement("oui")).toBe(true);
    expect(isBareAgreement("Oui.")).toBe(true);
    expect(isBareAgreement("ok")).toBe(true);
    expect(isBareAgreement("oui oui")).toBe(true);
    expect(isBareAgreement("non")).toBe(true);
    expect(isBareAgreement("cancel")).toBe(true);
    // What follows goes to the model, which may propose something else.
    expect(isBareAgreement("oui mais à 8 h")).toBe(false);
    expect(isBareAgreement("Yes, but tomorrow")).toBe(false);
    expect(isBareAgreement("non, plutôt à 8 h")).toBe(false);
    expect(isBareAgreement("oui et envoie-le moi")).toBe(false);
  });

  test("a proposal waits two minutes, no more", () => {
    const proposedAt = 1_000_000;
    expect(isConfirmationExpired(proposedAt, proposedAt)).toBe(false);
    expect(isConfirmationExpired(proposedAt, proposedAt + CONFIRMATION_TTL_MS - 1)).toBe(false);
    expect(isConfirmationExpired(proposedAt, proposedAt + CONFIRMATION_TTL_MS)).toBe(true);
  });
});

describe("the timing of a proposed task, in words", () => {
  test("in French", () => {
    expect(describeTimingWords({ kind: "daily", time: "07:26" }, "fr")).toBe("chaque jour à 07:26");
    expect(describeTimingWords({ kind: "weekly", weekdays: [1, 5], time: "18:30" }, "fr")).toBe(
      "le lun. et ven. à 18:30",
    );
    expect(describeTimingWords({ kind: "every", everyMinutes: 30 }, "fr")).toBe("toutes les 30 minutes");
    expect(describeTimingWords({ kind: "every", everyMinutes: 120 }, "fr")).toBe("toutes les 2 heures");
    expect(describeTimingWords({ kind: "every", everyMinutes: 1440 }, "fr")).toBe("tous les jours");
    expect(describeTimingWords({ kind: "every", everyMinutes: 2880 }, "fr")).toBe("tous les 2 jours");
    expect(describeTimingWords({ kind: "once", at: "2026-12-13T18:17:00.000Z" }, "fr")).toMatch(
      /^une seule fois le \d{1,2} [a-zéû]+\.? à \d{2}:\d{2}$/,
    );
  });

  test("in English", () => {
    expect(describeTimingWords({ kind: "daily", time: "07:26" }, "en")).toBe("every day at 07:26");
    expect(describeTimingWords({ kind: "weekly", weekdays: [1, 7], time: "18:30" }, "en")).toBe(
      "on Mon and Sun at 18:30",
    );
    expect(describeTimingWords({ kind: "every", everyMinutes: 45 }, "en")).toBe("every 45 minutes");
    expect(describeTimingWords({ kind: "every", everyMinutes: 180 }, "en")).toBe("every 3 hours");
    expect(describeTimingWords({ kind: "once", at: "2026-12-13T18:17:00.000Z" }, "en")).toMatch(
      /^once on [A-Z][a-z]+ \d{1,2} at \d{2}:\d{2}$/,
    );
  });
});
