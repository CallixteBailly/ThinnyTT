import { describe, expect, test } from "bun:test";
import {
  NudgeService,
  NUDGE_FIRST_WINDOW_MS,
  arrivedAfter,
  draftRequest,
  heuristicVerdicts,
  nudgeMessage,
  nudgeRequest,
  parseDrafts,
  parseNudgeVerdicts,
  prepareMessage,
  type NudgeItem,
  type NudgeMail,
} from "../src/nudges";

const NOW = Date.parse("2026-12-14T10:00:00.000Z");

const mail = (id: string, subject: string, from = "Bob <bob@example.com>", receivedAt = "2026-12-14T09:45:00.000Z"): NudgeMail => ({
  id,
  subject,
  from,
  receivedAt,
  preview: "Peux-tu confirmer jeudi ?",
});

const MAILS: NudgeMail[] = [mail("m1", "Rendez-vous"), mail("m2", "Facture", "Facturation <billing@example.com>"), mail("m3", "Newsletter")];

describe("sorting a mailbox", () => {
  test("reads the verdicts out of an answer, wherever the model put them, and keeps only what is well formed", () => {
    const answer =
      'Sure, here it is. [{"id":"m1","verdict":"action","reason":"Confirm  Thursday"},{"id":"zz","verdict":"action"},{"id":"m1","verdict":"ignore"},{"id":"m2","verdict":"weird","reason":"x\\nnext"}]';
    expect(parseNudgeVerdicts(answer, MAILS)).toEqual([
      { id: "m1", verdict: "action", reason: "Confirm Thursday" },
      { id: "m2", verdict: "info", reason: "x next" },
      { id: "m3", verdict: "info", reason: "" },
    ]);
    expect(parseNudgeVerdicts("no json here", MAILS)).toEqual([]);
    expect(parseNudgeVerdicts('{"id":"m1"}', MAILS)).toEqual([]);
    expect(parseNudgeVerdicts("[not json]", MAILS)).toEqual([]);
  });

  test("without a model, machines are ignored and the rest is worth knowing", () => {
    const mails = [
      mail("a", "Your invoice", "Stripe <receipts@stripe.com>"),
      mail("b", "No subject", "no-reply@example.com"),
      mail("c", " weekly news ", "newsletter@example.org"),
      mail("d", "Hello", "Claire <claire@example.com>"),
    ];
    expect(heuristicVerdicts(mails).map((item) => item.verdict)).toEqual(["info", "ignore", "ignore", "info"]);
  });

  test("says what needs the owner first, then what is worth knowing, and stays silent otherwise", () => {
    const items: NudgeItem[] = [
      { id: "m1", verdict: "action", reason: "Confirm Thursday" },
      { id: "m2", verdict: "info", reason: "" },
      { id: "m3", verdict: "ignore", reason: "" },
    ];
    expect(nudgeMessage(items, MAILS, "fr")).toBe(
      [
        "Un message attend quelque chose de toi :",
        "- « Rendez-vous » (Bob <bob@example.com>): Confirm Thursday",
        "A savoir aussi :",
        "- « Facture » (Facturation <billing@example.com>)",
        "Dis « prepare » et je redige des reponses pour ceux qui en demandent une.",
      ].join("\n"),
    );
    const two: NudgeItem[] = [
      { id: "m1", verdict: "action", reason: "" },
      { id: "m2", verdict: "action", reason: "" },
    ];
    const english = nudgeMessage(two, MAILS, "en")!;
    expect(english.split("\n")).toEqual([
      "2 messages need you:",
      '- "Rendez-vous" (Bob <bob@example.com>)',
      '- "Facture" (Facturation <billing@example.com>)',
      'Say "prepare" and I draft replies for the ones that ask for one.',
    ]);
    expect(nudgeMessage(two.slice(0, 1), MAILS, "en")!.split("\n")[0]).toBe("One message needs you:");
    const ignored = MAILS.map((item) => ({ id: item.id, verdict: "ignore" as const, reason: "" }));
    expect(nudgeMessage(ignored, MAILS, "fr")).toBeNull();
    expect(nudgeMessage([], MAILS, "fr")).toBeNull();
    // A mail without a subject still gets a line, and a reason stays on one line.
    expect(nudgeMessage([{ id: "x", verdict: "info", reason: "line\nbreak" }], [mail("x", "", "", "")], "en")).toBe(
      'Also worth knowing:\n- "(no subject)": line break',
    );
  });

  test("counts a message as new only when its time can be read and is recent", () => {
    expect(arrivedAfter("2026-12-14T09:45:00.000Z", NOW - NUDGE_FIRST_WINDOW_MS)).toBe(true);
    expect(arrivedAfter("2026-12-14T08:45:00.000Z", NOW - NUDGE_FIRST_WINDOW_MS)).toBe(false);
    expect(arrivedAfter("not a time", 0)).toBe(false);
  });

  test("prepares a day: a draft under each message that asks for an answer, and nothing sent", () => {
    const items: NudgeItem[] = [
      { id: "m1", verdict: "action", reason: "Confirm Thursday" },
      { id: "m2", verdict: "info", reason: "Invoice paid" },
      { id: "m3", verdict: "ignore", reason: "" },
    ];
    expect(prepareMessage(items, [{ id: "m1", draft: "Salut Bob,\nJeudi 10 h me va.\nAlex" }], MAILS, "fr")).toBe(
      [
        "J'ai trie ta boite : 1 demande une reponse, 1 a savoir.",
        "Brouillon 1, pour « Rendez-vous » (Bob <bob@example.com>) :",
        "Salut Bob,\nJeudi 10 h me va.\nAlex",
        "- « Facture » (Facturation <billing@example.com>): Invoice paid",
        "Je n'envoie rien sans ton accord.",
      ].join("\n\n"),
    );
    const withoutDrafts = prepareMessage(items, [], MAILS, "en");
    expect(withoutDrafts).not.toContain("Draft");
    expect(withoutDrafts).not.toContain("I send nothing");
    expect(prepareMessage([], [], MAILS, "fr")).toBe("Rien a preparer : rien de nouveau qui t'attend.");
    expect(prepareMessage([], [], MAILS, "en")).toBe("Nothing to prepare: nothing new is waiting for you.");
    const two: NudgeItem[] = [
      { id: "m1", verdict: "action", reason: "" },
      { id: "m2", verdict: "action", reason: "" },
    ];
    const numbered = prepareMessage(
      two,
      [
        { id: "m1", draft: "a" },
        { id: "m2", draft: "b" },
        { id: "m3", draft: "c" },
      ],
      MAILS,
      "en",
    );
    expect(numbered).toContain("2 ask for an answer");
    expect(numbered).toContain('Draft 1, for "Rendez-vous" (Bob <bob@example.com>):');
    expect(numbered.match(/Draft \d/g)).toHaveLength(2);
  });

  test("the request for drafts names the language and the voice, and the drafts that come back are few and known", () => {
    const request = JSON.parse(draftRequest(MAILS, "fr", "Direct et chaleureux")) as Record<string, unknown>;
    expect(request.language).toBe("fr");
    expect(request.writingStyle).toBe("Direct et chaleureux");
    expect((request.emails as Array<{ id: string }>).map((item) => item.id)).toEqual(["m1", "m2", "m3"]);
    const answer =
      '[{"id":"m1","draft":" Oui, jeudi. "},{"id":"m1","draft":"twice"},{"id":"nope","draft":"x"},{"id":"m2","draft":""},{"id":"m3","draft":"c"},{"id":"m2","draft":"b"}]';
    expect(parseDrafts(answer, MAILS)).toEqual([
      { id: "m1", draft: "Oui, jeudi." },
      { id: "m3", draft: "c" },
      { id: "m2", draft: "b" },
    ]);
    expect(parseDrafts("nope", MAILS)).toEqual([]);
    expect(JSON.parse(nudgeRequest(MAILS))[0]).toEqual({
      id: "m1",
      from: "Bob <bob@example.com>",
      subject: "Rendez-vous",
      receivedAt: "2026-12-14T09:45:00.000Z",
      preview: "Peux-tu confirmer jeudi ?",
    });
  });
});

describe("the assistant looking at the mailbox by itself", () => {
  const setup = () => {
    let now = NOW;
    const settings = { automaticPreparation: true, quietHoursEnabled: false, quietHoursStart: "23:00", quietHoursEnd: "07:00" };
    let inbox: NudgeMail[] = [];
    let failing = false;
    const reads: Array<{ limit?: number; unreadOnly?: boolean }> = [];
    const asked: string[] = [];
    let answer: string | null = null;
    const announced: string[] = [];
    let language: "fr" | "en" = "fr";
    const service = new NudgeService({
      settings: () => settings,
      readInbox: async (options) => {
        reads.push(options);
        if (failing) throw new Error("Outlook is not connected");
        return inbox;
      },
      askModel: async (_system, user) => {
        asked.push(user);
        return answer;
      },
      announce: (text) => announced.push(text),
      language: () => language,
      now: () => now,
    });
    return {
      service,
      settings,
      reads,
      asked,
      announced,
      setInbox: (next: NudgeMail[]) => {
        inbox = next;
      },
      setNow: (next: number) => {
        now = next;
      },
      setAnswer: (next: string | null) => {
        answer = next;
      },
      fail: () => {
        failing = true;
      },
      setLanguage: (next: "fr" | "en") => {
        language = next;
      },
    };
  };

  test("does nothing while it is off, or during the quiet hours", async () => {
    const lab = setup();
    lab.settings.automaticPreparation = false;
    expect(await lab.service.check()).toEqual({ kind: "skipped", reason: "off" });
    lab.settings.automaticPreparation = true;
    lab.settings.quietHoursEnabled = true;
    lab.settings.quietHoursStart = "09:00";
    lab.settings.quietHoursEnd = "11:00";
    expect(await lab.service.check()).toEqual({ kind: "skipped", reason: "quiet hours" });
    expect(lab.reads).toEqual([]);
    expect(lab.service.lastRun()).toEqual({ kind: "skipped", reason: "quiet hours" });
  });

  test("on its first look reads only what arrived in the last hour, and says it once", async () => {
    const lab = setup();
    lab.setInbox([mail("old", "Ancien", "Bob <bob@example.com>", "2026-12-14T08:00:00.000Z"), mail("new", "Rendez-vous")]);
    expect(await lab.service.check()).toEqual({ kind: "announced", checked: 1 });
    expect(lab.reads).toEqual([{ limit: 25, unreadOnly: true }]);
    expect(lab.announced).toEqual(["A savoir aussi :\n- « Rendez-vous » (Bob <bob@example.com>)"]);
    // The same unread mail is not said twice.
    expect(await lab.service.check()).toEqual({ kind: "quiet", checked: 0 });
    expect(lab.announced).toHaveLength(1);
  });

  test("lets the model sort, and says what needs the owner, in the language of the interface", async () => {
    const lab = setup();
    lab.setLanguage("en");
    lab.setInbox(MAILS);
    lab.setAnswer('[{"id":"m1","verdict":"action","reason":"Confirm Thursday"},{"id":"m2","verdict":"ignore"},{"id":"m3","verdict":"ignore"}]');
    expect(await lab.service.check()).toEqual({ kind: "announced", checked: 3 });
    expect(JSON.parse(lab.asked[0]!).map((item: { id: string }) => item.id)).toEqual(["m1", "m2", "m3"]);
    expect(lab.announced).toEqual([
      [
        'One message needs you:',
        '- "Rendez-vous" (Bob <bob@example.com>): Confirm Thursday',
        'Say "prepare" and I draft replies for the ones that ask for one.',
      ].join("\n"),
    ]);
    // Everything a machine wrote is silence. A mail older than the last look is not news.
    lab.setAnswer('[{"id":"m4","verdict":"ignore"},{"id":"m5","verdict":"ignore"}]');
    lab.setNow(NOW + 15 * 60_000);
    lab.setInbox([mail("m4", "No subject", "no-reply@example.com"), mail("m5", "Older", "no-reply@example.com", "2026-12-14T10:05:00.000Z")]);
    expect(await lab.service.check()).toEqual({ kind: "quiet", checked: 1 });
    expect(lab.announced).toHaveLength(1);
  });

  test("keeps quiet when the mailbox cannot be read, and never runs two looks at once", async () => {
    const lab = setup();
    lab.setInbox(MAILS);
    lab.fail();
    expect(await lab.service.check()).toEqual({ kind: "skipped", reason: "failed" });
    expect(lab.announced).toEqual([]);
    expect(lab.asked).toEqual([]);
    let release: () => void = () => undefined;
    const slow = new NudgeService({
      settings: () => ({ automaticPreparation: true, quietHoursEnabled: false, quietHoursStart: "23:00", quietHoursEnd: "07:00" }),
      readInbox: () =>
        new Promise<NudgeMail[]>((resolve) => {
          release = () => resolve([]);
        }),
      askModel: async () => null,
      announce: () => undefined,
      language: () => "fr",
    });
    const first = slow.check();
    expect(await slow.check()).toEqual({ kind: "skipped", reason: "running" });
    release();
    expect(await first).toEqual({ kind: "quiet", checked: 0 });
  });
});
