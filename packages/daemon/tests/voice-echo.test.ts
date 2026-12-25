import { describe, expect, test } from "bun:test";
import {
  ECHO_MIN_RUN,
  ECHO_MS_PER_CHAR,
  ECHO_WINDOW_MS,
  longestCommonRun,
  normalizeSpoken,
  SpokenReplies,
} from "../src/voice-echo";

// What the assistant said and what the microphone sent back as a new order, on 2026-12-04 at 21:48.
const MISSION_REPLY = "Je m'en occupe. Mission autonome lancee, je te previens des que c'est termine.";
const HEARD_MISSION = "Mission autonome lancée je te préviens dès que c'est terminé";
const HELP_REPLY = "Je suis pret. Dis-moi quel projet ou quel agent lancer.";
const HEARD_HELP = "Dis-moi quel projet ou quel agent lancé";
const PAUSE_REPLY =
  "Mission en pause. L'etape Mission autonome lancée je te préviens dès que c'est terminé a echoue apres 3 tentatives et demande ton intervention.";
const HEARD_PAUSE = "L'état de mission autonome je te préviens dès que c'est terminé à écho tentative demande";

describe("the assistant's own voice coming back through the microphone", () => {
  test("puts accents, punctuation and case aside", () => {
    expect(normalizeSpoken("  Mission autonome lancée, je te préviens : c'est terminé ! ")).toBe(
      "mission autonome lancee je te previens c est termine",
    );
    expect(normalizeSpoken("... « » ; : ? !")).toBe("");
  });

  test("measures the longest stretch two texts share", () => {
    expect(longestCommonRun("abcxyz", "pqrxyz")).toBe(3);
    expect(longestCommonRun("abc", "")).toBe(0);
    // "lancé" heard, "lancer" said: the stretch stops one letter short of the whole sentence.
    expect(longestCommonRun("dis moi quel projet ou quel agent lance", "je suis pret dis moi quel projet ou quel agent lancer")).toBe(39);
  });

  test("recognises the three sentences the microphone sent back on 2026-12-04", () => {
    let now = 1_000_000;
    const spoken = new SpokenReplies(() => now);
    const pairs = [
      [MISSION_REPLY, HEARD_MISSION],
      [HELP_REPLY, HEARD_HELP],
      [PAUSE_REPLY, HEARD_PAUSE],
    ];
    for (const [said, heard] of pairs) {
      spoken.remember(said);
      expect(spoken.echoes(heard)).toBe(true);
      now += 3 * ECHO_WINDOW_MS;
    }
  });

  test("leaves a real order alone, even right after a reply", () => {
    const now = 500_000;
    const spoken = new SpokenReplies(() => now);
    spoken.remember(MISSION_REPLY);
    for (const order of [
      "statut",
      "météo à Rennes",
      "continue la session Test : relance",
      "Sur le projet ThinnyTT qu'est-ce que tu peux améliorer",
    ]) {
      expect(spoken.echoes(order)).toBe(false);
    }
    // A sentence counts as just said while it is being spoken, and a little after.
    const life = ECHO_WINDOW_MS + normalizeSpoken(MISSION_REPLY).length * ECHO_MS_PER_CHAR;
    expect(spoken.echoes(HEARD_MISSION, now + life)).toBe(true);
    expect(spoken.echoes(HEARD_MISSION, now + life + 1)).toBe(false);
    // Nothing was said: nothing can come back.
    expect(new SpokenReplies().echoes(HEARD_MISSION)).toBe(false);
  });

  test("tells how much was repeated, so the transcript can say it", () => {
    const spoken = new SpokenReplies(() => 0);
    spoken.remember(HELP_REPLY);
    expect(spoken.echoedRun(HEARD_HELP)).toBe(39);
    expect(spoken.echoedRun("statut")).toBe(0);
    // Too short to be a sentence of a reply.
    spoken.remember("Bien.");
    expect(spoken.echoedRun("bien")).toBe(0);
    expect(ECHO_MIN_RUN).toBe(24);
  });
});
