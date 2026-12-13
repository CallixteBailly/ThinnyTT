import { describe, expect, test } from "bun:test";
import { recapLines, recapOfTranscript, reportOfTranscript, reportRunIndex, reportRuns } from "../src/components/chat/recap";
import { buildTranscript } from "../src/components/chat/transcript";
import type { SessionMessage } from "@thinnytt/shared";

let counter = 0;
function message(overrides: Partial<SessionMessage>): SessionMessage {
  counter += 1;
  return { id: `m${counter}`, sessionId: "s1", role: "assistant", kind: "text", content: "", createdAt: "2026-12-05T09:00:00.000Z", ...overrides };
}

/** A page of report written for an order, with the recap of the same turn. */
function report(title: string, recap: string, createdAt: string): SessionMessage {
  return message({ content: `\`\`\`report\n<h1>${title}</h1>\n\`\`\`\n\`\`\`recap\n- ${recap}\n\`\`\``, createdAt });
}

const order = message({ role: "user", content: "Résume mes mails dans Outlook" });
const answer = message({
  content: "Analyse de la boîte.\n```recap\n- Douze messages ce matin.\n- Trois à traiter aujourd'hui.\n```\nDétail : quatre appels d'outils.",
});

describe("The recap of a finished task", () => {
  test("is read from the last turn, with the order that led to it", () => {
    expect(recapOfTranscript(buildTranscript([order, answer]), false)).toEqual({
      recap: "- Douze messages ce matin.\n- Trois à traiter aujourd'hui.",
      orderText: "Résume mes mails dans Outlook",
    });
  });

  test("is absent while the session runs or sits on an error, or when the agent wrote no block", () => {
    expect(recapOfTranscript(buildTranscript([order, answer]), true)).toBeNull();
    const direct = message({ content: "Réponse directe." });
    expect(recapOfTranscript(buildTranscript([order, direct]), false)).toBeNull();
  });

  test("reads its lines without their bullets", () => {
    expect(recapLines("- Un.\n\n2. Deux.\n* Trois.")).toEqual(["Un.", "Deux.", "Trois."]);
    expect(recapLines("  ")).toEqual([]);
  });
});

/** A page of report with a script, an event and a style attribute in its midst. */
const page = message({
  content: [
    "Analyse de la boîte.",
    "```report",
    "<h1>Douze messages, trois à traiter</h1>",
    '<ul class="r-todo"><li class="is-done">Relevé fait</li><li class="is-todo">Répondre au client</li></ul>',
    "<script>alert(1)</script>",
    '<p onclick="alert(1)" style="color:red">Piège</p>',
    '<a href="javascript:alert(1)" class="is-bad">Lien</a>',
    "```",
    "```recap",
    "- Douze messages ce matin.",
    "```",
    "Détail : quatre appels d'outils.",
  ].join("\n"),
});

describe("The report page of a finished task", () => {
  test("is read from the last turn and rebuilt from the allowlist: no script, no event, no style", () => {
    const html = reportOfTranscript(buildTranscript([order, page]), false);
    expect(html).toContain("<h1>Douze messages, trois à traiter</h1>");
    expect(html).toContain('<ul class="r-todo"><li class="is-done">Relevé fait</li>');
    expect(html).toContain('<li class="is-todo">Répondre au client</li>');
    expect(html).toContain('<a class="is-bad">Lien</a>');
    expect(html).not.toContain("<script");
    expect(html).not.toContain("alert(1)");
    expect(html).not.toContain("onclick");
    expect(html).not.toContain("style=");
    expect(html).toContain("<p>Piège</p>");
  });

  test("leaves the recap of the same turn to its own reader", () => {
    expect(recapOfTranscript(buildTranscript([order, page]), false)?.recap).toBe("- Douze messages ce matin.");
  });

  test("is absent while the session runs, when the turn wrote none, or when an order came last", () => {
    expect(reportOfTranscript(buildTranscript([order, page]), true)).toBe("");
    expect(reportOfTranscript(buildTranscript([order, answer]), false)).toBe("");
    expect(reportOfTranscript(buildTranscript([order, page, order]), false)).toBe("");
  });
});

/** A task that reuses its session: two launches, each with its order and its page. */
const firstOrder = message({ role: "user", content: "Résume mes mails", createdAt: "2026-12-04T09:00:10.000Z" });
const firstPage = message({
  content: '```report\n<h1>Douze messages</h1><script>alert(1)</script>\n```\n```recap\n- Rien d\'urgent.\n```',
  createdAt: "2026-12-04T09:03:00.000Z",
});
const secondOrder = message({ role: "user", content: "Résume mes mails", createdAt: "2026-12-05T09:00:10.000Z" });
const secondPage = report("Quatre messages", "Deux à lire.", "2026-12-05T09:02:00.000Z");
const twoRuns = () => buildTranscript([firstOrder, firstPage, secondOrder, secondPage]);

describe("The runs of a session that a task reuses", () => {
  test("every finished turn that carries a page or a recap is a run, in the order of the transcript", () => {
    const turns = twoRuns();
    const runs = reportRuns(turns, false);
    expect(runs.map((run) => run.turnId)).toEqual([turns[1]?.id, turns[3]?.id]);
    expect(runs.map((run) => run.turnIndex)).toEqual([1, 3]);
    expect(runs.map((run) => run.orderText)).toEqual(["Résume mes mails", "Résume mes mails"]);
    expect(runs[0]?.startedAt).toBe("2026-12-04T09:03:00.000Z");
    expect(runs[0]?.endedAt).toBe("2026-12-04T09:03:00.000Z");
    expect(runs[0]?.recap).toBe("- Rien d'urgent.");
    expect(runs[0]?.answer).toBe("");
    // Each page is rebuilt on its own.
    expect(runs[0]?.reportHtml).toBe("<h1>Douze messages</h1>");
    expect(runs[1]?.reportHtml).toBe("<h1>Quatre messages</h1>");
  });

  test("a turn that wrote neither is no run, and the last turn counts for nothing while it runs", () => {
    const direct = message({ content: "Réponse directe." });
    const turns = buildTranscript([firstOrder, direct, secondOrder, secondPage]);
    expect(reportRuns(turns, false).map((run) => run.turnIndex)).toEqual([3]);
    expect(reportRuns(twoRuns(), true).map((run) => run.turnIndex)).toEqual([1]);
    expect(reportRuns(buildTranscript([firstOrder, direct]), false)).toEqual([]);
  });

  test("keeps what a turn wrote from one reading to the next, and reads anew a turn whose text changed", () => {
    // The transcript is rebuilt at every piece of stream: the turns before the running one are read once.
    const turns = buildTranscript([order, firstPage]);
    const run = reportRuns(turns, false)[0];
    expect(reportRuns(turns, false)[0]?.calls).toBe(run?.calls);
    // Another turn of the same name and place, as long as the first and differing by its first letter.
    const at = "2026-12-05T09:03:00.000Z";
    const first = message({ content: "Un rapport écrit.\n```report\n<h1>Douze messages</h1>\n```\n```recap\n- Rien.\n```", createdAt: at });
    const other = message({ content: "Le rapport écrit.\n```report\n<h1>Douze messages</h1>\n```\n```recap\n- Deux.\n```", createdAt: at });
    expect(reportRuns(buildTranscript([order, first]), false)[0]?.recap).toBe("- Rien.");
    expect(reportRuns(buildTranscript([order, other]), false)[0]?.recap).toBe("- Deux.");
  });

  test("the run of a launch is found by the time it was launched, and by its order alone", () => {
    const turns = twoRuns();
    const runs = reportRuns(turns, false);
    // A launch before the first order, then one before the second.
    expect(reportRunIndex(turns, runs, "2026-12-04T08:59:00.000Z")).toBe(0);
    expect(reportRunIndex(turns, runs, "2026-12-05T08:59:59.000Z")).toBe(1);
    // Nothing asked, a date that cannot be read, or a launch no order answers.
    expect(reportRunIndex(turns, runs, null)).toBe(-1);
    expect(reportRunIndex(turns, runs, "avant-hier")).toBe(-1);
    expect(reportRunIndex(turns, runs, "2026-12-06T09:00:00.000Z")).toBe(-1);
    // The order of a launch whose turn wrote no page does not take the page of the next one.
    const direct = message({ content: "Réponse directe.", createdAt: "2026-12-05T09:01:00.000Z" });
    const thirdOrder = message({ role: "user", content: "Encore", createdAt: "2026-12-06T09:00:10.000Z" });
    const thirdPage = report("Six messages", "Tout est lu.", "2026-12-06T09:01:00.000Z");
    const later = buildTranscript([firstOrder, firstPage, secondOrder, direct, thirdOrder, thirdPage]);
    expect(reportRunIndex(later, reportRuns(later, false), "2026-12-05T08:59:59.000Z")).toBe(-1);
    expect(reportRunIndex(later, reportRuns(later, false), "2026-12-06T08:59:59.000Z")).toBe(1);
  });
});
