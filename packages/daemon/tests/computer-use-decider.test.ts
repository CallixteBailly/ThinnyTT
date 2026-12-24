import { describe, expect, test } from "bun:test";
import type { ComputerUseMode, ComputerUseStepEvent, DeciderVerdictDto } from "@thinnytt/shared";
import { ComputerUseService } from "../src/computer-use";
import { Decider, type DeciderKind } from "../src/decider";

const EMPTY_CELLS = Buffer.alloc(64 * 36).toString("base64");
/** A miniature that differs from the empty one: an action that changed the screen. */
const CHANGED_A_CELLS = (() => {
  const bytes = Buffer.alloc(64 * 36);
  bytes[0] = 200;
  return bytes.toString("base64");
})();
/** Another changed miniature, elsewhere: it differs from the first one. */
const CHANGED_B_CELLS = (() => {
  const bytes = Buffer.alloc(64 * 36);
  bytes[1] = 200;
  return bytes.toString("base64");
})();
/** A miniature half moved: its share of cells that differ from the empty one is 1.0, and from
 * the first changed one close to it. Either way the share passes the 0.35 of `stale`. */
const HALF_CELLS = Buffer.alloc(64 * 36, 42).toString("base64");

const ACTIVITY = {
  ok: true,
  pointer: { x: 100, y: 200 },
  sinceKeyDown: 38000,
  sinceLeftMouseDown: 38000,
  sinceRightMouseDown: 38000,
  sinceScrollWheel: 38000,
};

interface FakeOptions {
  mode?: ComputerUseMode;
  requireApproval?: boolean;
  decider?: Decider;
  confirm?: (ask: { title: string; detail: string; risk: DeciderVerdictDto }) => Promise<boolean>;
  /** The cells the screen-signature calls answer, cycled in call order. */
  signatureScript?: string[];
  /** Called with each subcommand as the runner is entered. */
  onCall?: (sub: string) => void;
  /** The JSON an action subcommand answers, instead of `{ ok: true }`. */
  answer?: (sub: string) => Record<string, unknown> | undefined;
}

function makeService(options: FakeOptions = {}) {
  const subs: string[] = [];
  const events: ComputerUseStepEvent[] = [];
  let signatureCall = 0;
  const service = new ComputerUseService({
    getConfig: () => ({
      enabled: true,
      requireApproval: options.requireApproval ?? false,
      mode: options.mode ?? "live",
    }),
    decider: options.decider,
    confirm: options.confirm,
    runner: async (args) => {
      const sub = args[0] ?? "";
      subs.push(sub);
      options.onCall?.(sub);
      if (sub === "activity") {
        return { exitCode: 0, stdout: JSON.stringify(ACTIVITY), stderr: "" };
      }
      if (sub === "screen-signature") {
        const script = options.signatureScript ?? [EMPTY_CELLS];
        const cells = script[signatureCall % script.length] ?? EMPTY_CELLS;
        signatureCall += 1;
        return { exitCode: 0, stdout: JSON.stringify({ ok: true, columns: 64, rows: 36, cells }), stderr: "" };
      }
      return { exitCode: 0, stdout: JSON.stringify(options.answer?.(sub) ?? { ok: true }), stderr: "" };
    },
    sleep: async () => {},
    onStep: (event) => events.push(event),
  });
  return { service, subs, events };
}

/** A decider over a recording lane: it keeps every (kind, facts) the decider asked. */
function makeDecider(options: { mode: "local" | "model"; reply?: (kind: DeciderKind, facts: string) => Promise<string | null> }) {
  const asked: Array<{ kind: DeciderKind; facts: string }> = [];
  const decider = new Decider({
    getMode: () => options.mode,
    askModel: async (kind, facts) => {
      asked.push({ kind, facts });
      return options.reply ? options.reply(kind, facts) : '{"answer": true}';
    },
  });
  return { decider, asked };
}

describe("the decider inside Computer Use", () => {
  test("stale: a screen that changed too much stops the batch before the third step, locally", async () => {
    const { decider, asked } = makeDecider({ mode: "model" });
    const fake = makeService({
      decider,
      // Per acting step: a capture before, a capture after (changed). The third before-capture
      // is the half-moved miniature.
      signatureScript: [EMPTY_CELLS, CHANGED_A_CELLS, CHANGED_A_CELLS, CHANGED_B_CELLS, HALF_CELLS],
    });
    const res = await fake.service.executeBatch({
      steps: [
        { action: "click_element", query: "Annuler", role: "button", app: "Notes" },
        { action: "click_element", query: "Fermer", role: "button", app: "Notes" },
        { action: "click_element", query: "Ouvrir", role: "button", app: "Notes" },
      ],
    });
    expect(res.ok).toBe(false);
    expect(res.stopped).toBe("stale");
    expect(res.completed).toBe(2);
    expect(fake.subs.filter((sub) => sub === "click-element")).toHaveLength(2);
    const stoppedResult = res.results.find((result) => result.stopped === "stale");
    expect(stoppedResult?.ok).toBe(false);
    expect(String(stoppedResult?.error)).toContain("Look at the screen again");
    // stale is never asked to the model (D16), and a batch that stopped asks no `done`.
    expect(asked).toEqual([]);
    const stoppedEvent = fake.events.find((event) => event.stopped === "stale");
    expect(stoppedEvent).toBeDefined();
    expect(stoppedEvent?.status).toBe("error");
  });

  test("risky on the fast path: ten ordinary steps ask the model nothing on the hot path", async () => {
    const { decider, asked } = makeDecider({ mode: "model" });
    const fake = makeService({ decider, signatureScript: [EMPTY_CELLS, CHANGED_A_CELLS] });
    const steps = Array.from({ length: 10 }, () => ({ action: "click_element" as const, query: "Annuler", role: "button", app: "Notes" }));
    const res = await fake.service.executeBatch({ steps });
    expect(res.ok).toBe(true);
    expect(res.completed).toBe(10);
    // No risky question reached the model: the fast path answered alone.
    expect(asked.filter((ask) => ask.kind === "risky")).toHaveLength(0);
    // Every step carries its local fast-path verdict.
    for (const result of res.results) {
      expect(result.risk).toMatchObject({ kind: "risky", answer: false, confidence: 0.9, backend: "local" });
    }
    expect(res.riskySteps).toBe(0);
    // D17: the one call of the batch is the `done` question at its end.
    expect(asked.map((ask) => ask.kind)).toEqual(["done"]);
    expect(res.done).toMatchObject({ answer: true, backend: "model" });
  });

  test("risky off the fast path: the model is asked once and its verdict travels with the step", async () => {
    let runnerCalls = 0;
    const { decider, asked } = makeDecider({
      mode: "model",
      reply: async (kind, facts) => {
        expect(kind).toBe("risky");
        expect(facts).toContain("Envoyer");
        // The answer is awaited while the preparation of the step already runs: it resolves
        // only after the runner was called once.
        while (runnerCalls < 1) {
          await Bun.sleep(5);
        }
        return '{"answer": true}';
      },
    });
    const fake = makeService({
      decider,
      onCall: () => {
        runnerCalls += 1;
      },
      answer: (sub) =>
        sub === "click-element"
          ? { ok: true, app: "Notes", x: 120, y: 80, matched: { title: "Envoyer" }, totalMatches: 1, pressedBy: "accessibility", verified: true }
          : undefined,
    });
    const res = await fake.service.executeAction({ action: "click_element", query: "Envoyer", role: "button", app: "Notes" });
    expect(res.ok).toBe(true);
    expect(res.risk).toMatchObject({ kind: "risky", answer: true, backend: "model", reason: "model" });
    expect(asked).toHaveLength(1);
    expect(asked[0]!.kind).toBe("risky");
    const lastEvent = [...fake.events].reverse().find((event) => event.id === res.stepId);
    expect(lastEvent?.risk).toMatchObject({ answer: true, backend: "model" });
  });

  test("with the approval switch on, a risky verdict of 0.8 waits for the owner", async () => {
    const { decider } = makeDecider({ mode: "local" });
    const asks: Array<{ title: string; detail: string; risk: DeciderVerdictDto }> = [];
    // Denied: the step is refused without running.
    const denied = makeService({
      decider,
      requireApproval: true,
      confirm: async (ask) => {
        asks.push(ask);
        return false;
      },
    });
    const refused = await denied.service.executeAction({ action: "click_element", query: "Envoyer", role: "button" });
    expect(refused).toMatchObject({ ok: false, refused: true, reason: "owner_denied" });
    expect(refused.risk).toMatchObject({ answer: true, confidence: 0.8 });
    expect(denied.subs).not.toContain("click-element");
    expect(asks).toHaveLength(1);
    expect(asks[0]!.risk).toMatchObject({ answer: true, confidence: 0.8 });

    // Granted: the step runs.
    const granted = makeService({
      decider,
      requireApproval: true,
      confirm: async (ask) => {
        asks.push(ask);
        return true;
      },
    });
    const allowed = await granted.service.executeAction({ action: "click_element", query: "Envoyer", role: "button" });
    expect(allowed.ok).toBe(true);
    expect(granted.subs).toContain("click-element");

    // Switch off: the owner is never asked.
    const off = makeService({
      decider,
      requireApproval: false,
      confirm: async (ask) => {
        asks.push(ask);
        return true;
      },
    });
    const unchecked = await off.service.executeAction({ action: "click_element", query: "Envoyer", role: "button" });
    expect(unchecked.ok).toBe(true);
    expect(asks).toHaveLength(2);
  });

  test("done: asked once at the end of two acting steps, never for one, null past the wait", async () => {
    // Two steps: one done question, its verdict on the result.
    const two = makeDecider({ mode: "model" });
    const first = makeService({ decider: two.decider, signatureScript: [EMPTY_CELLS, CHANGED_A_CELLS] });
    const res = await first.service.executeBatch({
      steps: [
        { action: "click_element", query: "Annuler", role: "button", app: "Notes" },
        { action: "click_element", query: "Fermer", role: "button", app: "Notes" },
      ],
    });
    expect(res.ok).toBe(true);
    expect(two.asked.map((ask) => ask.kind)).toEqual(["done"]);
    expect(res.done).toMatchObject({ kind: "done", answer: true, backend: "model" });

    // One step: no done question at all.
    const one = makeDecider({ mode: "model" });
    const single = makeService({ decider: one.decider, signatureScript: [EMPTY_CELLS, CHANGED_A_CELLS] });
    await single.service.executeBatch({ steps: [{ action: "click_element", query: "Annuler", role: "button", app: "Notes" }] });
    expect(one.asked).toEqual([]);

    // An answer that comes after the 900 ms wait gives done: null.
    const late = makeDecider({
      mode: "model",
      reply: async () => {
        await Bun.sleep(1100);
        return '{"answer": true}';
      },
    });
    const slow = makeService({ decider: late.decider, signatureScript: [EMPTY_CELLS, CHANGED_A_CELLS] });
    const lateRes = await slow.service.executeBatch({
      steps: [
        { action: "click_element", query: "Annuler", role: "button", app: "Notes" },
        { action: "click_element", query: "Fermer", role: "button", app: "Notes" },
      ],
    });
    expect(lateRes.done).toBeNull();
    await Bun.sleep(300);
  });

  test("in guide nothing is asked: no risky, no done", async () => {
    const { decider, asked } = makeDecider({ mode: "model" });
    const fake = makeService({ mode: "guide", decider });
    const res = await fake.service.executeBatch({
      steps: [
        { action: "click_element", query: "Envoyer", role: "button", app: "Notes" },
        { action: "click_element", query: "Annuler", role: "button", app: "Notes" },
      ],
    });
    expect(res.mode).toBe("guide");
    expect(res.results.every((result) => result.refused === true)).toBe(true);
    expect(res.results.every((result) => result.risk === undefined)).toBe(true);
    expect(res.done).toBeUndefined();
    expect(asked).toEqual([]);
    // Nothing acting was posted: the runner only answered the probes of the guard.
    expect(fake.subs.every((sub) => sub === "activity")).toBe(true);
  });
});
