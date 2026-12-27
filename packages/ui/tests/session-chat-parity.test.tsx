import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SessionMessage, SessionRecord } from "@thinnytt/shared";
import { SessionPage } from "../src/components/SessionPage";
import { FollowUpComposer } from "../src/components/chat/FollowUpComposer";
import { LangProvider } from "../src/i18n";

/**
 * The chat a project opens (the page of one of its sessions) is drawn as the chat of Discuter: the
 * order of the owner and the foot of a reply wear the classes of the thread of Discuter, and the
 * composer is its field. The guards of the sheets hold the rules; these hold the markup.
 */

function render(element: ReactElement): string {
  return renderToStaticMarkup(createElement(LangProvider, { lang: "fr" }, element));
}

function message(id: string, role: "user" | "assistant", content: string, createdAt: string): SessionMessage {
  return { id, sessionId: "s1", role, kind: "text", content, createdAt };
}

const session: SessionRecord = {
  id: "s1",
  projectId: "p1",
  projectName: "Atelier",
  agentType: "claude",
  nativeSessionId: null,
  cwd: "/tmp/atelier",
  worktreePath: null,
  title: "Liste des changements",
  status: "completed",
  origin: "managed",
  lastSummary: null,
  missionId: null,
  closedAt: null,
  archivedAt: null,
  createdAt: "2026-12-27T14:05:00.000Z",
  updatedAt: "2026-12-27T14:29:00.000Z",
  lastActivityAt: "2026-12-27T14:29:00.000Z",
  lastTurnMs: 42000,
  costUsd: null,
  recapAt: null,
};

const messages = [
  message("u1", "user", "Liste les changements depuis la dernière livraison.", "2026-12-27T14:10:00.000Z"),
  message("a1", "assistant", "Depuis `v1.3.0`, trois changements :\n\n- **La liste se trie par date** (`src/list.ts`).", "2026-12-27T14:11:00.000Z"),
];

const noop = () => undefined;

function page(overrides: Partial<Parameters<typeof SessionPage>[0]> = {}): string {
  return render(
    createElement(SessionPage, {
      session,
      messages,
      approvals: [],
      diff: "",
      streamingText: "",
      onSendSessionMessage: noop,
      onCancelSession: noop,
      onRetrySession: noop,
      onCloseSession: noop,
      onReopenSession: noop,
      onArchiveSession: noop,
      onResolveApproval: noop,
      ...overrides,
    }),
  );
}

describe("the thread of a session page, as the thread of Discuter", () => {
  test("the order of the owner is the bubble of Discuter, its time under it", () => {
    const html = page();
    expect(html).toContain('<article class="nod-msg is-user">');
    expect(html).toMatch(/<div class="nod-msg-body"><p class="nod-msg-plain">Liste les changements depuis la dernière livraison\.<\/p><\/div>/);
    expect(html).toMatch(/<article class="nod-msg is-user">[\s\S]*?<time class="nod-msg-time" dateTime="2026-12-27T14:10:00\.000Z">/);
    // The bubble and the time of the transcript of before have no class left.
    expect(html).not.toContain("msg-user");
    expect(html).not.toContain('<time class="msg-time"');
  });

  test("a reply ends with the foot of Discuter: its time, then the way to copy it, icon alone", () => {
    const html = page();
    const foot = html.match(/<article class="msg-agent">[\s\S]*?<div class="nod-msg-foot">([\s\S]*?)<\/div><\/article>/);
    expect(foot).not.toBeNull();
    const line = foot![1]!;
    expect(line).toMatch(/^<time class="nod-msg-time" dateTime="2026-12-27T14:11:00\.000Z">/);
    expect(line).toContain('aria-label="Copier la réponse"');
    // The icon alone: the name of the action is its tooltip, never a word on the line.
    expect(line).not.toContain("<span>");
    expect(html).not.toContain("msg-actions");
  });
});

describe("the composer of a session page, as the field of Discuter", () => {
  test("the form is a bare column around the field of Discuter", () => {
    const html = page({ voiceLanguage: "fr" });
    expect(html).toMatch(/<form class="composer"[\s\S]*?<div class="nod-composer">/);
    // The microphone at the left, the text, the round way to send at the right: as in Discuter.
    expect(html).toMatch(
      /<div class="nod-composer"><button type="button" class="mic-btn"[\s\S]*?<textarea[^>]*class="nod-composer-input composer-input"[\s\S]*?<button type="submit" class="composer-btn composer-send"/,
    );
  });

  test("without a language of voice, the field carries no microphone", () => {
    expect(page()).not.toContain("mic-btn");
    expect(render(createElement(FollowUpComposer, { agentName: "Claude", running: false, sending: false, onSend: noop, onCancel: noop }))).not.toContain("mic-btn");
    expect(
      render(createElement(FollowUpComposer, { agentName: "Claude", running: false, sending: false, voiceLanguage: "auto", onSend: noop, onCancel: noop })),
    ).toContain('class="mic-btn"');
  });

  test("while the agent runs, the round way to send gives way to the round way to stop", () => {
    const running = page({
      session: { ...session, status: "running" },
      voiceLanguage: "fr",
    });
    expect(running).toMatch(/<div class="nod-composer">[\s\S]*?<button type="button" class="composer-btn composer-stop"/);
    expect(running).not.toContain("composer-send");
  });
});
