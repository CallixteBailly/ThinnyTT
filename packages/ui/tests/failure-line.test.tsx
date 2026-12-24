import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SessionDiagnosis, SessionMessage, SessionRecord } from "@thinnytt/shared";
import { SimpleBoard } from "../src/components/SimpleBoard";
import { SessionPage } from "../src/components/SessionPage";
import { failureLine, recoveryNote, serverCauseLine } from "../src/failureLine";
import { LangProvider } from "../src/i18n";
import { agentWords, getSessionPreviewText, sessionSummaryLine } from "../src/projectUtils";

/** The clock of the tests: the limit written below comes back an hour later. */
const NOW = Date.parse("2026-12-17T05:00:00.000Z");
const LIMIT_BACK_AT = Date.parse("2026-12-17T06:00:00.000Z");

function session(status: SessionRecord["status"], diagnosis?: SessionDiagnosis | null): SessionRecord {
  return {
    id: "s1",
    projectId: null,
    projectName: "No project",
    agentType: "zcode",
    nativeSessionId: null,
    cwd: "/tmp",
    worktreePath: null,
    title: "Add the search bar",
    status,
    origin: "managed",
    lastSummary: "Error: Cannot connect to API: getaddrinfo ENOTFOUND zcode.z.ai",
    missionId: null,
    diagnosis,
    closedAt: null,
    archivedAt: null,
    createdAt: "2026-12-16T23:00:00.000Z",
    updatedAt: "2026-12-17T04:58:00.000Z",
    lastActivityAt: "2026-12-17T04:58:00.000Z",
  };
}

function render(lang: "fr" | "en", element: ReactElement): string {
  return renderToStaticMarkup(createElement(LangProvider, { lang }, element)).replaceAll("&#x27;", "'");
}

describe("why a session is in error, in the words of the console", () => {
  test("each cause the daemon read, in French and in English", () => {
    const kinds: SessionDiagnosis["kind"][] = ["sleep", "network", "model", "protocol", "silent", "restart"];
    const french = ["le Mac s'est mis en veille pendant le travail", "le réseau est tombé pendant le travail", "le modèle a cessé de répondre", "l'agent a fermé sa connexion", "l'agent n'a rien écrit pendant longtemps", "ThinnyTT a été relancé pendant le travail"];
    const english = ["the Mac went to sleep during the work", "the network failed during the work", "the model stopped answering", "the agent closed its connection", "the agent wrote nothing for a long while", "ThinnyTT was restarted during the work"];
    kinds.forEach((kind, index) => {
      expect(failureLine(session("error", { kind, resetAt: null, retry: null }), "fr", NOW)).toBe(french[index]);
      expect(failureLine(session("error", { kind, resetAt: null, retry: null }), "en", NOW)).toBe(english[index]);
    });
  });

  test("then the promise of ThinnyTT to run the order again, and the hour the limit comes back", () => {
    const cut = { kind: "network", resetAt: null } as const;
    expect(failureLine(session("error", { ...cut, retry: "awake" }), "fr", NOW)).toBe(
      "le réseau est tombé pendant le travail. ThinnyTT le relance tout seul quand le Mac est bien réveillé.",
    );
    expect(failureLine(session("error", { ...cut, retry: "soon" }), "en", NOW)).toBe(
      "the network failed during the work. ThinnyTT runs the order again by itself in a moment.",
    );
    expect(failureLine(session("error", { kind: "quota", resetAt: LIMIT_BACK_AT, retry: "reset" }), "fr", NOW)).toBe(
      "la limite du plan a été atteinte. elle revient à 06:00. ThinnyTT le relance tout seul au retour de la limite.",
    );
    // A limit that came back days ago is not announced as coming back.
    expect(failureLine(session("error", { kind: "quota", resetAt: Date.parse("2026-12-14T16:42:49.000Z"), retry: null }), "fr", NOW)).toBe(
      "la limite du plan a été atteinte",
    );
  });

  test("nothing when the session is not in error, or when the daemon read no cause", () => {
    expect(failureLine(session("error"), "fr", NOW)).toBeNull();
    expect(failureLine(session("error", null), "fr", NOW)).toBeNull();
    expect(failureLine(session("completed", { kind: "network", resetAt: null, retry: null }), "fr", NOW)).toBeNull();
  });

  test("the notes the daemon writes about an order it runs again are said in the language of the console", () => {
    expect(recoveryNote("Turn cut: the network failed. ThinnyTT will run the order again by itself once the Mac is awake for good.", "fr")).toBe(
      "Tour coupé : le réseau est tombé pendant le travail. ThinnyTT le relance tout seul quand le Mac est bien réveillé.",
    );
    expect(recoveryNote("Order run again by ThinnyTT: the Mac went to sleep during the turn.", "en")).toBe(
      "Order run again by ThinnyTT: the Mac went to sleep during the work.",
    );
    // Any other note is the daemon's.
    expect(recoveryNote("Scheduled task started: Test", "fr")).toBeNull();
    // The note of a restart, as the daemon wrote it before it ran orders again by itself.
    expect(recoveryNote("Turn interrupted: ThinnyTT was restarted while the agent was working. Send the order again, or use /retry.", "fr")).toBe(
      "Tour coupé : ThinnyTT a été relancé pendant le travail. Renvoie l'ordre, ou utilise /retry.",
    );
    expect(recoveryNote("Turn interrupted: ThinnyTT was restarted while the agent was working.", "fr")).toBe(
      "Tour coupé : ThinnyTT a été relancé pendant le travail.",
    );
  });

  test("the row of a failed session says the cause, else the words of the agent as they are", () => {
    const noop = () => undefined;
    const board = (item: SessionRecord, lang: "fr" | "en") =>
      render(
        lang,
        createElement(SimpleBoard, {
          sessions: [item],
          approvals: [],
          lang,
          retryingSessions: {},
          onSelectSession: noop,
          onRetrySession: noop,
          onArchiveSession: noop,
        }),
      );
    const diagnosed = board(session("error", { kind: "network", resetAt: null, retry: "awake" }), "fr");
    expect(diagnosed).toContain(
      "En échec : le réseau est tombé pendant le travail. ThinnyTT le relance tout seul quand le Mac est bien réveillé.",
    );
    // Without a cause read by the daemon, the error of the agent stands as before.
    expect(board(session("error"), "fr")).toContain("En échec : Cannot connect to API: getaddrinfo ENOTFOUND zcode.z.ai");
    expect(getSessionPreviewText(session("error", { kind: "quota", resetAt: null, retry: null }), undefined, "en").text).toBe(
      "the usage limit of the plan was reached",
    );
    expect(getSessionPreviewText(session("error"), undefined, "en").text).toContain("Cannot connect to API");
    // In English, the head the daemon writes itself stands.
    expect(getSessionPreviewText(session("error"), undefined, "en").text).toBe(
      "Error: Cannot connect to API: getaddrinfo ENOTFOUND zcode.z.ai",
    );
    // In French, that head alone is said in French: the words of the agent stand as written.
    expect(getSessionPreviewText(session("error"), undefined, "fr").text).toBe(
      "Erreur : Cannot connect to API: getaddrinfo ENOTFOUND zcode.z.ai",
    );
    const running = { ...session("running"), lastSummary: "Running: Add the search bar" };
    expect(getSessionPreviewText(running, undefined, "fr").text).toBe("En cours : Add the search bar");
    expect(getSessionPreviewText(running, undefined, "en").text).toBe("Running: Add the search bar");
    expect(sessionSummaryLine({ lastSummary: "Interrupted: by the owner" }, "fr")).toBe("Interrompu : by the owner");
  });

  test("the error of an agent that could not start is said in French, its identifiers as they are", () => {
    const raw = "ZCode not available (node=missing, script=/Applications/ZCode.app/Contents/Resources/glm/zcode.cjs)";
    expect(agentWords(raw, "fr")).toBe(
      "ZCode est introuvable (node absent, script=/Applications/ZCode.app/Contents/Resources/glm/zcode.cjs)",
    );
    expect(agentWords("ZCode not available (node=/usr/local/bin/node, script=/x.cjs)", "fr")).toBe(
      "ZCode est introuvable (node=/usr/local/bin/node, script=/x.cjs)",
    );
    expect(agentWords("Claude Code binary 'claude' not found in PATH", "fr")).toBe(
      "Claude Code est introuvable : claude absent du PATH",
    );
    expect(agentWords("Hermes binary 'hermes' not found in PATH", "fr")).toBe(
      "Hermes est introuvable : hermes absent du PATH",
    );
    // In English, and in the words of an agent that are not a head of the daemon, nothing moves.
    expect(agentWords(raw, "en")).toBe(raw);
    expect(agentWords("The variable node=missing is odd\nZCode not available (", "fr")).toBe(
      "The variable node=missing is odd\nZCode not available (",
    );
  });

  test("the words of a turn of the daemon are said in French, bare or followed by a separator", () => {
    // The bare fallbacks of a turn of the built-in agent.
    expect(agentWords("Turn completed", "fr")).toBe("Tour terminé");
    expect(agentWords("Turn failed", "fr")).toBe("Tour en échec");
    expect(agentWords("Turn cancelled", "fr")).toBe("Tour annulé");
    // The same head followed by a separator translates too, and what follows stands.
    expect(agentWords("Turn failed: the model was unreachable", "fr")).toBe(
      "Tour en échec: the model was unreachable",
    );
    expect(agentWords("Turn cancelled - at your request", "fr")).toBe("Tour annulé - at your request");
    expect(agentWords("Turn completed", "en")).toBe("Turn completed");
    // A longer word that starts with the same letters is not cut.
    expect(agentWords("Turn completely wrong", "fr")).toBe("Turn completely wrong");
    expect(agentWords("Turn completion queued", "fr")).toBe("Turn completion queued");
    expect(agentWords("Turn failedly", "fr")).toBe("Turn failedly");
  });

  test("why the ports of a project could not be read is said in French, the tool named", () => {
    const missing = 'The listening ports could not be read: Executable not found in $PATH: "lsof"';
    expect(serverCauseLine(missing, "fr")).toEqual({ words: "Outil introuvable dans le PATH :", raw: false, tool: "lsof" });
    expect(serverCauseLine(missing, "en")).toEqual({ words: "Tool not found in the PATH:", raw: false, tool: "lsof" });
    expect(serverCauseLine("The listening ports could not be read: lsof ended with 2.", "fr")).toEqual({
      words: "L'outil lsof s'est terminé avec le code 2.",
      raw: false,
    });
    expect(serverCauseLine("The listening ports could not be read: lsof did not answer.", "en")).toEqual({
      words: "lsof did not answer.",
      raw: false,
    });
    // A cause the console does not know stays as the daemon wrote it.
    expect(serverCauseLine("The parent of each process could not be read: EPERM", "fr")).toEqual({
      words: "The parent of each process could not be read: EPERM",
      raw: true,
    });
  });

  test("the page of a failed session says the cause under its title and over the error of the agent", () => {
    const noop = () => undefined;
    const failed = session("error", { kind: "network", resetAt: null, retry: "awake" });
    const messages: SessionMessage[] = [
      { id: "u1", sessionId: "s1", role: "user", kind: "text", content: "Add the search bar", createdAt: "2026-12-16T23:00:00.000Z" },
      {
        id: "e1",
        sessionId: "s1",
        role: "system",
        kind: "error",
        content: "Cannot connect to API: getaddrinfo ENOTFOUND zcode.z.ai",
        createdAt: "2026-12-17T04:58:00.000Z",
      },
      {
        id: "n1",
        sessionId: "s1",
        role: "system",
        kind: "text",
        content: "Turn cut: the network failed. ThinnyTT will run the order again by itself once the Mac is awake for good.",
        createdAt: "2026-12-17T04:58:01.000Z",
      },
    ];
    const html = render(
      "fr",
      createElement(SessionPage, {
        session: failed,
        messages,
        approvals: [],
        diff: "",
        streamingText: "",
        onCancelSession: noop,
        onRetrySession: noop,
        onCloseSession: noop,
        onReopenSession: noop,
        onArchiveSession: noop,
        onResolveApproval: noop,
      }),
    );
    const cause = "le réseau est tombé pendant le travail. ThinnyTT le relance tout seul quand le Mac est bien réveillé.";
    expect(html).toContain(`class="session-cause">${cause}</p>`);
    expect(html).toContain(`class="msg-error-cause">${cause}</p>`);
    // The words of the agent are still there, under the cause, and the note of the daemon is said in French.
    expect(html.indexOf('class="msg-error-cause"')).toBeLessThan(html.indexOf("Cannot connect to API"));
    expect(html).toContain("Tour coupé : le réseau est tombé pendant le travail. ThinnyTT le relance tout seul quand le Mac est bien réveillé.");
    expect(html).not.toContain(String.fromCharCode(0x2014));
  });
});
