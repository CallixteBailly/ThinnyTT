import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ScheduleRecord, SessionMessage, SessionRecord } from "@thinnytt/shared";
import { SessionPage } from "../src/components/SessionPage";
import { formatDay, isSameDay } from "../src/components/chat/transcript";
import { LangProvider } from "../src/i18n";

function render(lang: "fr" | "en", element: ReactElement): string {
  return renderToStaticMarkup(createElement(LangProvider, { lang }, element));
}

/**
 * Renders once the engine of the Markdown has arrived. It loads on demand: a first rendering shows
 * its waiting text, so a test that reads what it drew would pass or fail on the order of the file.
 */
async function renderSettled(lang: "fr" | "en", element: ReactElement): Promise<string> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const html = render(lang, element);
    if (!html.includes("chat-md-pending")) return html;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("The engine of the Markdown never arrived");
}

function message(id: string, role: "user" | "assistant", content: string, createdAt = "2026-12-05T09:00:00.000Z"): SessionMessage {
  return { id, sessionId: "s1", role, kind: "text", content, createdAt };
}

/** A page of report written for an order, followed by the recap of the same turn. */
function reportPage(title: string, recap: string): string {
  return `\`\`\`report\n<h1>${title}</h1>\n\`\`\`\n\`\`\`recap\n- ${recap}\n\`\`\``;
}

/** A task that reuses its session: two launches a day apart, each with its order and its page. */
const twoRunMessages = [
  message("u1", "user", "Résume mes mails dans Outlook", "2026-12-04T09:00:10.000Z"),
  message("a1", "assistant", reportPage("Douze messages", "Rien d'urgent."), "2026-12-04T09:03:00.000Z"),
  message("u2", "user", "Résume mes mails dans Outlook", "2026-12-05T09:00:10.000Z"),
  message("a2", "assistant", reportPage("Quatre messages", "Deux à lire."), "2026-12-05T09:02:00.000Z"),
];

const session: SessionRecord = {
  id: "s1",
  projectId: null,
  projectName: "ThinnyTT",
  agentType: "claude",
  nativeSessionId: null,
  cwd: "/tmp",
  worktreePath: null,
  title: "Test",
  status: "completed",
  origin: "managed",
  lastSummary: "Douze messages ce matin.",
  missionId: null,
  closedAt: null,
  archivedAt: null,
  createdAt: "2026-12-05T08:27:00.000Z",
  updatedAt: "2026-12-05T08:30:22.000Z",
  lastActivityAt: "2026-12-05T08:30:22.000Z",
  lastTurnMs: 203000,
  costUsd: 1.43,
  recapAt: "2026-12-05T08:30:22.000Z",
};

const schedule: ScheduleRecord = {
  id: "sc1",
  title: "Test",
  prompt: "Résume mes mails",
  agentType: "claude",
  projectId: null,
  cwd: null,
  timing: { kind: "daily", time: "09:00" },
  target: "new",
  enabled: true,
  sessionId: null,
  lastRunAt: "2026-12-05T09:27:00.000Z",
  nextRunAt: null,
  runCount: 3,
  createdAt: "2026-12-04T08:00:00.000Z",
  updatedAt: "2026-12-04T08:00:00.000Z",
};

const recapAnswer =
  "Analyse.\n```recap\n- Douze messages ce matin.\n- Trois à traiter aujourd'hui.\n```\nVoici le détail complet de la boîte.";

/** An answer that carries a page of report written for the order, then its recap. */
const reportAnswer = [
  "Analyse.",
  "```report",
  "<h1>Douze messages, trois à traiter aujourd'hui</h1>",
  '<p class="r-lead">La boîte de ce matin tient en douze messages.</p>',
  "<script>alert(1)</script>",
  "```",
  "```recap",
  "- Douze messages ce matin.",
  "```",
  "Voici le détail complet de la boîte.",
].join("\n");

function call(id: string, durationMs: number): SessionMessage {
  return {
    id,
    sessionId: "s1",
    role: "assistant",
    kind: "tool_call",
    content: "",
    toolName: "Bash",
    toolInput: '{"command":"ls -la"}',
    durationMs,
    createdAt: "2026-12-05T09:00:00.000Z",
  };
}

const noop = () => undefined;

function props(overrides: Partial<Parameters<typeof SessionPage>[0]> = {}) {
  return {
    session: session as Parameters<typeof SessionPage>[0]["session"],
    messages: [message("m1", "user", "Résume mes mails dans Outlook"), message("m2", "assistant", recapAnswer)],
    approvals: [],
    diff: "",
    streamingText: "",
    onCancelSession: noop,
    onRetrySession: noop,
    onCloseSession: noop,
    onReopenSession: noop,
    onArchiveSession: noop,
    onResolveApproval: noop,
    ...overrides,
  };
}

describe("The session page", () => {
  test("a session with a recap opens on its report: facts, points, answer, signature", () => {
    const html = render("fr", createElement(SessionPage, { ...props(), onBack: noop, schedule }));
    expect(html).toContain('aria-label="Page de session"');
    // The report tab is selected by itself.
    expect(html).toMatch(/aria-selected="true"[^>]*>Rapport<\/button>/);
    expect(html).toContain(">Transcript</button>");
    // The facts grid.
    expect(html).toContain("Ordre envoy");
    expect(html).toContain("Résume mes mails dans Outlook");
    expect(html).toContain("Tâche planifiée");
    // The task and its rhythm on two lines of the same cell.
    expect(html).toMatch(/report-fact-value">Test<\/p><p class="report-fact-detail">Chaque jour à 09:00<\/p>/);
    expect(html).toContain("Dernier lancer");
    expect(html).toContain("Coût");
    expect(html).toContain("$1,43");
    expect(html).toContain("Résultat");
    expect(html).toContain(">Retour</button>");
    // The recap points, numbered, without their bullets.
    expect(html).toContain("report-point-num");
    expect(html).toContain("Douze messages ce matin.");
    expect(html).not.toContain("- Douze");
    // The answer of the agent (raw while the Markdown engine is lazy).
    expect(html).toContain("R\u00e9ponse de l&#x27;agent");
    expect(html).toContain("Voici le détail complet de la boîte.");
    // The signature, with the duration and the cost under their names when they are known.
    expect(html).toContain("Rapport écrit par Claude le 5 décembre 2026 à 08:30");
    expect(html).toContain(" · Dernier tour : 3 min 23 · Coût : $1,43");
  });

  test("a session whose agent wrote a report page opens on that page, drawn first", () => {
    const messages = [
      message("m1", "user", "Résume mes mails dans Outlook"),
      call("c1", 40000),
      message("m2", "assistant", reportAnswer),
    ];
    const html = render("fr", createElement(SessionPage, { ...props({ messages }), onBack: noop, schedule }));
    expect(html).toMatch(/aria-selected="true"[^>]*>Rapport<\/button>/);
    // The page comes in a frame of its own, where nothing runs. On the server the frame is empty:
    // its document is built in the page, never in the markup of the console.
    expect(html).toContain('class="report is-page"');
    expect(html).toContain(
      '<iframe class="report-frame" title="Rapport" sandbox="allow-same-origin" referrerPolicy="no-referrer"></iframe>'
    );
    expect(html).not.toContain("srcdoc=");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("r-lead");
    // One line of facts about the run, each value after its name, the way the schedules write them.
    expect(html).toContain(
      'report-run-label">Tâche planifiée :</span><span class="report-run-value" title="Chaque jour à 09:00">Test</span>'
    );
    expect(html).toContain("Dernier lancer :");
    expect(html).toContain("Durée :");
    expect(html).toContain("3 min 23");
    expect(html).toContain("Coût :");
    expect(html).toContain("Résultat :");
    expect(html).toContain('t-completed">Terminé</span>');
    // The order has its own line, under the facts.
    expect(html).toContain('report-run-label">Ordre envoyé :</span> Résume mes mails dans Outlook');
    // No data sheet around the page: neither the facts grid nor the recap points nor the answer.
    expect(html).not.toContain("report-facts");
    expect(html).not.toContain("report-point-num");
    expect(html).not.toContain("R\u00e9ponse de l&#x27;agent");
    expect(html).not.toContain("Voici le détail complet");
    // The actions, then the account of the run, closed, then the signature. The recap of the same
    // turn stays within reach there, closed, without its bullets.
    expect(html).toContain("Voir le détail");
    expect(html).toContain("Copier le rapport");
    expect(html).toMatch(/<details class="report-annex"><summary>.*Récap<\/summary><div class="report-recap-lines"><p>Douze messages ce matin\.<\/p>/);
    expect(html).toMatch(/<details class="report-annex"><summary>.*Déroulé du run<\/summary><div class="report-band">/);
    expect(html).toContain("Rapport écrit par Claude le 5 décembre 2026 à 08:30");
  });

  test("a report page without a recap still opens on the page", () => {
    const pageOnly = "```report\n<h1>Un titre</h1>\n```";
    const html = render(
      "en",
      createElement(SessionPage, {
        ...props({ messages: [message("m1", "user", "Sum up my mails"), message("m2", "assistant", pageOnly)] }),
      })
    );
    expect(html).toMatch(/aria-selected="true"[^>]*>Report<\/button>/);
    expect(html).toContain('class="report is-page"');
    // Without tool calls there is no band, and so no annex to fold it under.
    expect(html).not.toContain("report-annex");
    // A single run has nothing to choose from.
    expect(html).not.toContain("report-runs");
    // The colon after a label stays tight in English.
    expect(html).toContain("Order sent:</span> Sum up my mails");
    expect(html).not.toContain("<h1>");
  });

  test("a session that holds two runs opens on the last page and names the run shown", () => {
    const html = render("fr", createElement(SessionPage, { ...props({ messages: twoRunMessages }), onBack: noop, schedule }));
    expect(html).toMatch(/aria-selected="true"[^>]*>Rapport<\/button>/);
    expect(html).toContain('class="report is-page"');
    // The picker names the run shown, the latest first.
    expect(html).toContain('report-run-label" id="');
    expect(html).toMatch(/<span class="report-run-label" id="[^"]+">Run affiché :<\/span>/);
    expect(html).toContain('<span class="cselect-label">5 déc. 2026 09:02 · Quatre messages</span>');
    // The last run is the one the figures of the session speak of.
    expect(html).toContain("Dernier lancer :");
    expect(html).toContain("Durée :");
    expect(html).toContain("3 min 23");
    expect(html).toContain("Coût :");
    expect(html).toContain("Résultat :");
    expect(html).toMatch(/report-annex"><summary>.*Récap<\/summary><div class="report-recap-lines"><p>Deux à lire\.<\/p>/);
    expect(html).toContain("Rapport écrit par Claude le 5 décembre 2026 à 08:30");
  });

  test("the history of a task opens the page of the run of its launch, not the last one", () => {
    // Launched the day before: the run of that launch is the first one.
    const html = render(
      "fr",
      createElement(SessionPage, { ...props({ messages: twoRunMessages }), onBack: noop, schedule, reportAt: "2026-12-04T08:59:00.000Z" })
    );
    expect(html).toMatch(/aria-selected="true"[^>]*>Rapport<\/button>/);
    expect(html).toContain('<span class="cselect-label">4 déc. 2026 09:03 · Douze messages</span>');
    // A run that is not the last one says when it was launched, and nothing the session figures:
    // the duration, the cost and the result are those of another run.
    expect(html).toContain("Lancer :");
    expect(html).toContain("4 décembre 2026 à 09:03");
    expect(html).not.toContain("Dernier lancer :");
    expect(html).not.toContain("Durée :");
    expect(html).not.toContain("Coût :");
    expect(html).not.toContain("Résultat :");
    expect(html).toContain("Ordre envoyé :");
    expect(html).toMatch(/report-annex"><summary>.*Récap<\/summary><div class="report-recap-lines"><p>Rien d&#x27;urgent\.<\/p>/);
    // The account of the run is signed with the date of that run, and carries no figure of the session.
    expect(html).toContain("Rapport écrit par Claude le 4 décembre 2026 à 09:03");
    expect(html).not.toContain("Dernier tour :");
    // A launch that no order answers falls back on the last run.
    const late = render("fr", createElement(SessionPage, { ...props({ messages: twoRunMessages }), schedule, reportAt: "2026-12-06T09:00:00.000Z" }));
    expect(late).toContain('<span class="cselect-label">5 déc. 2026 09:02 · Quatre messages</span>');
  });

  test("every turn that wrote a page offers it from the transcript, the earlier runs included", async () => {
    // An order came last: the session opens on its transcript, where each report turn keeps its card.
    const messages = [...twoRunMessages, message("u3", "user", "Encore", "2026-12-06T09:00:10.000Z")];
    const html = await renderSettled("fr", createElement(SessionPage, { ...props({ messages }), onBack: noop, schedule }));
    expect(html).toMatch(/aria-selected="true"[^>]*>Transcript<\/button>/);
    expect(html.split('class="mini-btn report-inline-open"').length - 1).toBe(2);
    expect(html).toContain(">Ouvrir le rapport</button>");
    expect(html).not.toContain("report-runs");
  });

  test("a session on its error or still running offers no page from its last turn", async () => {
    // That turn counts for nothing there: its card stays, without a button that would lead nowhere.
    // The card of the run before still opens its page, and the report tab stays for that run.
    for (const status of ["error", "running"] as const) {
      const html = await renderSettled(
        "fr",
        createElement(SessionPage, { ...props({ messages: twoRunMessages, session: { ...session, status } }), onBack: noop })
      );
      expect(html).toMatch(/aria-selected="true"[^>]*>Transcript<\/button>/);
      expect(html).toContain(">Rapport</button>");
      const cards = html.split('class="recap-inline report-inline"').slice(1);
      expect(cards.length).toBe(2);
      expect(cards[0]).toContain('class="mini-btn report-inline-open"');
      expect(cards[1]).not.toContain("report-inline-open");
    }
  });

  test("a session whose record announces a recap opens on its report before the messages come", () => {
    // No flash of an empty thread while the transcript loads: the report tab waits for it.
    const html = render("fr", createElement(SessionPage, props({ messages: [] })));
    expect(html).toMatch(/aria-selected="true"[^>]*>Rapport<\/button>/);
    expect(html).toContain("Chargement");
    expect(html).not.toContain("Aucun message");
  });

  test("a plain session opens on its transcript, with no report tab", () => {
    const plain = createElement(SessionPage, {
      ...props({
        messages: [message("m1", "user", "Dis bonjour"), message("m2", "assistant", "Bonjour.")],
      }),
    });
    const html = render("fr", plain);
    expect(html).not.toContain(">Rapport</button>");
    expect(html).toMatch(/aria-selected="true"[^>]*>Transcript<\/button>/);
    expect(html).toContain("Bonjour.");
    expect(html).not.toContain("Rapport écrit par");
  });

  test("the Retour button appears only with onBack", () => {
    const without = render("fr", createElement(SessionPage, props()));
    expect(without).not.toContain(">Retour</button>");
    const withBack = render("fr", createElement(SessionPage, { ...props(), onBack: noop }));
    expect(withBack).toContain(">Retour</button>");
  });

  test("a running session keeps its transcript and its stop control", () => {
    const running = createElement(SessionPage, {
      ...props({
        session: { ...session, status: "running" as const, recapAt: null },
        streamingText: "",
      }),
    });
    const html = render("fr", running);
    expect(html).not.toContain(">Rapport</button>");
    expect(html).toMatch(/aria-selected="true"[^>]*>Transcript<\/button>/);
    expect(html).toContain("En attente de la sortie");
    expect(html).toContain("Interrompre");
  });

  test("the waiting line of an agent at work counts how long it has written nothing", () => {
    const now = Date.now();
    const waiting = (lang: "fr" | "en", messages: Parameters<typeof SessionPage>[0]["messages"]) =>
      render(
        lang,
        createElement(SessionPage, {
          ...props({
            session: { ...session, status: "running" as const, recapAt: null },
            // The agent wrote its last entry twelve seconds ago.
            messages,
            streamingText: "",
          }),
        })
      );
    const messages = [
      message("u1", "user", "Résume mes mails dans Outlook", new Date(now - 40_000).toISOString()),
      message("a1", "assistant", "Je regarde la boite.", new Date(now - 12_000).toISOString()),
    ];
    const html = waiting("fr", messages);
    expect(html).toContain("En attente de la sortie de l&#x27;agent…");
    expect(html).toMatch(/class="msg-working-quiet" aria-hidden="true">aucune sortie depuis 1[23] s<\/span>/);
    expect(waiting("en", messages)).toMatch(/class="msg-working-quiet" aria-hidden="true">no output for 1[23] s<\/span>/);
    // The count changes every second: it stays out of the status region, or a screen reader would read it again and again.
    expect(html).toMatch(/<span role="status">En attente de la sortie de l&#x27;agent…<\/span>/);
    // A session that has written nothing yet shows the line without a count.
    expect(waiting("fr", [])).toContain("En attente de la sortie de l&#x27;agent…");
    expect(waiting("fr", [])).not.toContain("msg-working-quiet");
    // A session at rest has no waiting line.
    const idle = render(
      "fr",
      createElement(SessionPage, { ...props({ session: { ...session, status: "completed" as const }, messages, streamingText: "" }) })
    );
    expect(idle).not.toContain("En attente de la sortie");
    expect(idle).not.toContain("msg-working-quiet");
  });

  test("the head dates the session with its day when that day is not today", () => {
    // The hour alone would read as a session of today.
    const older = { ...session, createdAt: "2020-01-02T19:44:00.000Z" };
    const fr = render("fr", createElement(SessionPage, props({ session: older as Parameters<typeof SessionPage>[0]["session"] })));
    expect(fr).toContain("Créée le 2 janv. 2020 à");
    expect(fr).not.toContain("Créée à ");
    const en = render("en", createElement(SessionPage, props({ session: older as Parameters<typeof SessionPage>[0]["session"] })));
    expect(en).toContain("Created on 2 Jan 2020 at");
    // Local times, so the reading holds in every time zone.
    expect(isSameDay("2026-12-05T09:00:00", new Date(2026, 11, 5, 23, 30))).toBe(true);
    expect(isSameDay("2026-12-04T23:30:00", new Date(2026, 11, 5, 0, 30))).toBe(false);
    expect(formatDay("2026-12-04T12:00:00.000Z", "fr")).toBe("4 déc. 2026");
  });

  test("the strings differ between French and English", () => {
    const fr = render("fr", createElement(SessionPage, props()));
    const en = render("en", createElement(SessionPage, props()));
    expect(fr).toContain("Rapport écrit par");
    expect(en).toContain("Report written by");
    expect(fr).toContain(">Rapport</button>");
    expect(en).toContain(">Report</button>");
    expect(fr).toContain("Durée");
    expect(en).toContain("Duration");
    expect(fr).toContain("Copier");
    expect(en).toContain("Copy");
    expect(fr).not.toContain("Report written by");
    expect(en).not.toContain("Rapport écrit par");
  });

  test("a session still being fetched says so, and already offers the way back", () => {
    const waiting = render("fr", createElement(SessionPage, props({ session: null, onBack: noop })));
    expect(waiting).toContain("Chargement");
    // A chibi at rest fills the wait, drawn by the console.
    expect(waiting).toContain(`class="chibi is-idle"`);
    expect(waiting).toContain(`data-chibi="slime"`);
    expect(waiting).toContain(">Retour</button>");
    // Without a way back (a session named in the address at launch) the bar stays empty.
    expect(render("fr", createElement(SessionPage, props({ session: null })))).not.toContain(">Retour</button>");
  });

  test("the strip of the subagents stands between the head and the tabs, on the transcript alone", () => {
    const subs = [
      { id: "sa", title: "Chercher les appels", status: "completed" as const, agentType: "claude" as const, subagentType: null, subagentTask: null, createdAt: "2026-12-05T09:01:00.000Z", updatedAt: "2026-12-05T09:04:00.000Z", costUsd: 0.1, lastTurnMs: null, lastSummary: "" },
    ];
    // An order came last: the session opens on its transcript, where the strip waits under the head.
    const messages = [message("m1", "user", "Résume mes mails"), call("c1", 4000), message("u2", "user", "Et ensuite ?")];
    const html = render("fr", createElement(SessionPage, { ...props({ messages, subagents: subs, onOpenSession: noop }) }));
    const atStrip = html.indexOf('class="subagents"');
    const atTabs = html.indexOf('class="session-tabs"');
    expect(atStrip).toBeGreaterThan(-1);
    expect(atTabs).toBeGreaterThan(atStrip);
    expect(html.lastIndexOf("</header>", atStrip)).toBeGreaterThan(-1);
    expect(html).toContain(">Chercher les appels</button>");
    // The report tab carries no strip.
    const recap = render("fr", createElement(SessionPage, { ...props({ subagents: subs, onOpenSession: noop }) }));
    expect(recap).not.toContain('class="subagents"');
  });
});
