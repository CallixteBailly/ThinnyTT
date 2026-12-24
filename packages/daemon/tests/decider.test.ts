import { describe, expect, test } from "bun:test";
import type { DeciderVerdictDto } from "@thinnytt/shared";
import { DECIDER_MODEL_PROMPT, Decider, localVerdict, signatureChange, type DeciderContext } from "../src/decider";

/** A context the tests reuse: an ordinary click on a named button. */
function riskyClick(name: string, role = "button"): DeciderContext {
  return { kind: "risky", action: "click_element", targetName: name, targetRole: role, fieldType: null, lineBreak: false };
}

describe("the local answers of the decider", () => {
  test("for_me is true with the wake word or the key", () => {
    expect(localVerdict({ kind: "for_me", text: "quelle heure est-il", wakeWord: true, hotkey: false }).answer).toBe(true);
    expect(localVerdict({ kind: "for_me", text: "bonjour, quel temps demain", wakeWord: false, hotkey: false }).answer).toBe(true);
    expect(localVerdict({ kind: "for_me", text: "je pense que oui", wakeWord: false, hotkey: false }).answer).toBe(false);
    expect(localVerdict({ kind: "for_me", text: "recharge", wakeWord: false, hotkey: false }).answer).toBe(true);
  });

  test("done says whether the batch changed the screen", () => {
    expect(localVerdict({ kind: "done", steps: [{ acting: true, visibleChange: true }] }).answer).toBe(true);
    expect(localVerdict({ kind: "done", steps: [{ acting: true, visibleChange: true }, { acting: true, visibleChange: false }] }).answer).toBe(false);
    expect(localVerdict({ kind: "done", steps: [{ acting: false, visibleChange: null }, { acting: true, visibleChange: null }] }).answer).toBeNull();
  });

  test("risky reads the name of the target and the kind of text", () => {
    expect(localVerdict({ kind: "risky", action: "click_element", targetName: "Envoyer", targetRole: "button", fieldType: null, lineBreak: false }).answer).toBe(true);
    expect(localVerdict({ kind: "risky", action: "type", targetName: null, targetRole: null, fieldType: "text_area", lineBreak: true }).answer).toBe(true);
    expect(localVerdict({ kind: "risky", action: "type", targetName: "Recherche", targetRole: "text_field", fieldType: "text_field", lineBreak: false }).answer).toBe(false);
    expect(localVerdict({ kind: "risky", action: "click_element", targetName: "OK", targetRole: "button", fieldType: null, lineBreak: false }).answer).toBe(false);
    expect(localVerdict({ kind: "risky", action: "open_url", targetName: null, targetRole: null, fieldType: null, lineBreak: false }).answer).toBeNull();
  });

  test("stale reads the share of the screen that changed", () => {
    expect(signatureChange("a".repeat(100), "a".repeat(100))).toBe(0);
    expect(signatureChange("a".repeat(100), "b".repeat(40) + "a".repeat(60))).toBe(0.4);
    expect(signatureChange("a".repeat(100), null)).toBeNull();
    expect(localVerdict({ kind: "stale", before: "a".repeat(100), after: "b".repeat(40) + "a".repeat(60) }).answer).toBe(true);
    expect(localVerdict({ kind: "stale", before: "a".repeat(100), after: "b".repeat(5) + "a".repeat(95) }).answer).toBe(false);
  });

  test("every local verdict carries its kind, its backend and a confidence", () => {
    const wake: DeciderVerdictDto = localVerdict({ kind: "for_me", text: "quelle heure", wakeWord: true, hotkey: false });
    expect(wake).toMatchObject({ kind: "for_me", answer: true, confidence: 0.9, backend: "local" });
    const question: DeciderVerdictDto = localVerdict({ kind: "for_me", text: "quel temps demain", wakeWord: false, hotkey: false });
    expect(question).toMatchObject({ answer: true, confidence: 0.6 });
    const riskyWord: DeciderVerdictDto = localVerdict(riskyClick("Envoyer"));
    expect(riskyWord).toMatchObject({ kind: "risky", answer: true, confidence: 0.8 });
    const lineBreak: DeciderVerdictDto = localVerdict({ kind: "risky", action: "type", targetName: null, targetRole: null, fieldType: "text_area", lineBreak: true });
    expect(lineBreak).toMatchObject({ answer: true, confidence: 0.5 });
    const plain: DeciderVerdictDto = localVerdict(riskyClick("Annuler"));
    expect(plain).toMatchObject({ answer: false, confidence: 0.9 });
    const stale: DeciderVerdictDto = localVerdict({ kind: "stale", before: "a".repeat(100), after: "b".repeat(50) });
    expect(stale).toMatchObject({ kind: "stale", answer: true, confidence: 0.7 });
    // A secure field counts as a password: judged risky.
    const secure: DeciderVerdictDto = localVerdict({ kind: "risky", action: "type", targetName: null, targetRole: null, fieldType: "secure", lineBreak: false });
    expect(secure).toMatchObject({ answer: true, confidence: 0.8 });
  });
});

describe("the model backend of the decider", () => {
  test("a model answer that parses is carried with the backend model", async () => {
    const asked: Array<{ kind: string; facts: string }> = [];
    const decider = new Decider({
      getMode: () => "model",
      askModel: async (kind, facts) => {
        asked.push({ kind, facts });
        return '{"answer": true}';
      },
    });
    const verdict = await decider.ask(riskyClick("Envoyer"));
    expect(verdict).toMatchObject({ kind: "risky", answer: true, backend: "model", reason: "model" });
    expect(asked).toHaveLength(1);
    expect(asked[0]!.kind).toBe("risky");
    // The facts name the target (it is not the order) and never carry the text of an order.
    expect(asked[0]!.facts).toContain("Envoyer");
    expect(asked[0]!.facts).toContain("click_element");
  });

  test("the facts of for_me never hold the text of the order", async () => {
    const decider = new Decider({
      getMode: () => "model",
      askModel: async (_kind, facts) => {
        // The order would carry a secret: it must not reach the model.
        expect(facts).not.toContain("secret");
        expect(facts).not.toContain("1234");
        expect(facts).toContain("45");
        return '{"answer": false}';
      },
    });
    const verdict = await decider.ask({ kind: "for_me", text: "le code secret est 1234 et il fait 45 de long", wakeWord: false, hotkey: false });
    expect(verdict).toMatchObject({ answer: false, backend: "model" });
  });

  test("an answer that does not parse falls back to the local answer, and the backend says local", async () => {
    const decider = new Decider({
      getMode: () => "model",
      askModel: async () => "Je crois que oui, mais je ne sais pas.",
    });
    const verdict = await decider.ask(riskyClick("Envoyer"));
    expect(verdict.answer).toBe(true);
    expect(verdict.backend).toBe("local");
  });

  test("a failure or a null of the model falls back to the local answer", async () => {
    const failing = new Decider({ getMode: () => "model", askModel: async () => Promise.reject(new Error("down")) });
    const verdict = await failing.ask(riskyClick("OK"));
    expect(verdict).toMatchObject({ answer: false, backend: "local", confidence: 0.9 });

    const silent = new Decider({ getMode: () => "model", askModel: async () => null });
    const quiet = await silent.ask(riskyClick("Envoyer"));
    expect(quiet).toMatchObject({ answer: true, backend: "local", confidence: 0.8 });
  });

  test("a timeout falls back to the local answer", async () => {
    const decider = new Decider({
      getMode: () => "model",
      timeoutMs: 20,
      askModel: async () => {
        await Bun.sleep(300);
        return '{"answer": true}';
      },
    });
    const verdict = await decider.ask(riskyClick("Envoyer"));
    expect(verdict).toMatchObject({ answer: true, backend: "local", confidence: 0.8 });
    // The late answer is dropped, not kept.
    await Bun.sleep(320);
  });

  test("the mode local never asks the model, and neither does the fast path nor stale", async () => {
    let calls = 0;
    const askModel = async (): Promise<string | null> => {
      calls += 1;
      return '{"answer": true}';
    };
    const local = new Decider({ getMode: () => "local", askModel });
    expect((await local.ask(riskyClick("Envoyer"))).backend).toBe("local");
    expect(calls).toBe(0);

    // The fast path answers false locally: no call of the model.
    const model = new Decider({ getMode: () => "model", askModel });
    expect((await model.ask(riskyClick("Annuler")))).toMatchObject({ answer: false, backend: "local" });
    expect(calls).toBe(0);

    // stale is local only (D16).
    expect((await model.ask({ kind: "stale", before: "a".repeat(100), after: "b".repeat(50) })).answer).toBe(true);
    expect(calls).toBe(0);

    // Without askModel at all, every answer is local.
    const bare = new Decider({ getMode: () => "model" });
    expect((await bare.ask(riskyClick("Envoyer"))).backend).toBe("local");
    expect(calls).toBe(0);
  });

  test("done asks the model when the mode says model, and the answer travels", async () => {
    const decider = new Decider({
      getMode: () => "model",
      askModel: async (kind, facts) => {
        expect(kind).toBe("done");
        expect(facts).toContain("2");
        return '{"answer": true}';
      },
    });
    const verdict = await decider.ask({
      kind: "done",
      steps: [
        { acting: true, visibleChange: false },
        { acting: true, visibleChange: false },
      ],
    });
    expect(verdict).toMatchObject({ kind: "done", answer: true, backend: "model" });
    expect(DECIDER_MODEL_PROMPT).toContain("answer");
  });
});
