/**
 * What the assistant may do only once the user agreed. A proposed action waits for a message of
 * the user that starts with a yes: the model can propose and ask, it cannot agree in his place.
 */
import type { ResolvedLanguage, ScheduleTiming } from "@thinnytt/shared";

/** How long a proposed action waits for an answer. */
export const CONFIRMATION_TTL_MS = 2 * 60_000;

export type Agreement = "yes" | "no";

/** Spoken as a recogniser may give it: capitals and accents set aside, punctuation dropped. */
export function foldSpoken(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u2018\u2019`]/g, "'")
    .toLowerCase()
    .replace(/[!?.,;:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const YES = [
  "je confirme",
  "go ahead",
  "c'est bon",
  "cest bon",
  "ca marche",
  "d'accord",
  "daccord",
  "fais-le",
  "faisle",
  "vas-y",
  "vasy",
  "ouais",
  "ouaip",
  "okay",
  "yeah",
  "sure",
  "confirm",
  "do it",
  "oui",
  "yes",
  "ok",
  "go",
];

const NO = [
  "laisse tomber",
  "ne fais pas",
  "pas maintenant",
  "annulation",
  "forget it",
  "annule",
  "laisse",
  "arrete",
  "cancel",
  "nope",
  "do not",
  "dont",
  "stop",
  "non",
  "no",
];

/** The first word of agreement found at the start, and what follows it. */
function leadingPhrase(spoken: string, phrases: readonly string[]): { rest: string } | null {
  // The longest first, so "laisse tomber" wins over "laisse".
  const ordered = [...phrases].sort((a, b) => b.length - a.length);
  for (const phrase of ordered) {
    if (spoken === phrase) return { rest: "" };
    // A word that begins like the phrase is not the phrase.
    if (spoken.startsWith(`${phrase} `)) return { rest: spoken.slice(phrase.length).trim() };
  }
  return null;
}

/** Whether a message opens on an agreement or a refusal, as "yes" or "no". Null for neither. */
export function agreementAtStart(text: string): Agreement | null {
  const spoken = foldSpoken(text);
  if (!spoken) return null;
  if (leadingPhrase(spoken, NO)) return "no";
  if (leadingPhrase(spoken, YES)) return "yes";
  return null;
}

/**
 * Whether a message is only an agreement or a refusal, with nothing else asked. An answer that
 * says more goes to the model, which may act on the agreement or propose something else.
 */
export function isBareAgreement(text: string): boolean {
  const agreement = agreementAtStart(text);
  if (!agreement) return false;
  const phrases = agreement === "yes" ? YES : NO;
  let rest = foldSpoken(text);
  // The same word said twice ("oui oui") is still a bare answer.
  for (let count = 0; count < 4; count += 1) {
    const led = leadingPhrase(rest, phrases);
    if (!led) break;
    rest = led.rest;
  }
  return rest.length === 0;
}

/** A proposal nobody answered in time is dropped. */
export function isConfirmationExpired(proposedAt: number, now: number): boolean {
  return now - proposedAt >= CONFIRMATION_TTL_MS;
}

const DAY_MINUTES = 24 * 60;
const WEEKDAYS_FR = ["lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."];
const WEEKDAYS_EN = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** A list in words: "lun. et ven.", "lun., mar. et ven.". */
function listInWords(items: readonly string[], and: string): string {
  if (items.length <= 1) return items.join("");
  const last = items[items.length - 1]!;
  if (items.length === 2) return `${items[0]} ${and} ${last}`;
  return `${items.slice(0, -1).join(", ")} ${and} ${last}`;
}

/** A timing as it is said to the user, in the language of the reply, on the local clock. */
export function describeTimingWords(timing: ScheduleTiming, language: ResolvedLanguage): string {
  const french = language !== "en";
  switch (timing.kind) {
    case "once": {
      const at = new Date(timing.at);
      if (Number.isNaN(at.getTime())) return french ? "une seule fois" : "once";
      const locale = french ? "fr-FR" : "en-US";
      const day = at.toLocaleDateString(locale, { day: "numeric", month: "short" });
      const time = at.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
      return french ? `une seule fois le ${day} à ${time}` : `once on ${day} at ${time}`;
    }
    case "every": {
      const minutes = timing.everyMinutes;
      if (minutes % DAY_MINUTES === 0) {
        const days = minutes / DAY_MINUTES;
        if (days === 1) return french ? "tous les jours" : "every day";
        return french ? `tous les ${days} jours` : `every ${days} days`;
      }
      if (minutes % 60 === 0) {
        const hours = minutes / 60;
        return french ? `toutes les ${hours} heures` : `every ${hours} hours`;
      }
      return french ? `toutes les ${minutes} minutes` : `every ${minutes} minutes`;
    }
    case "daily":
      return french ? `chaque jour à ${timing.time}` : `every day at ${timing.time}`;
    case "weekly": {
      const names = timing.weekdays.map((day) => (french ? WEEKDAYS_FR : WEEKDAYS_EN)[day - 1] ?? "");
      const days = listInWords(names, french ? "et" : "and");
      return french ? `le ${days} à ${timing.time}` : `on ${days} at ${timing.time}`;
    }
  }
}
