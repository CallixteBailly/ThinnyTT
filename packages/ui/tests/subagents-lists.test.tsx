import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildSlimeState, type SearchResult } from "@thinnytt/shared";
import type { UiSession } from "../src/api";
import { ConsoleShell } from "../src/components/ConsoleShell";
import { LangProvider } from "../src/i18n";
import { sessionsForLists } from "../src/subagents";

const AT = "2026-12-18T10:00:00.000Z";

const session = (id: string, extra: Partial<UiSession> = {}): UiSession =>
  ({
    id,
    projectId: "p",
    projectName: "Delta",
    agentType: "zcode",
    nativeSessionId: `native-${id}`,
    cwd: "/tmp/delta",
    worktreePath: null,
    title: `Title ${id}`,
    status: "idle",
    origin: "discovered",
    lastSummary: "",
    closedAt: null,
    archivedAt: null,
    missionId: null,
    createdAt: AT,
    updatedAt: AT,
    lastActivityAt: AT,
    ...extra,
  }) as UiSession;

describe("the lists and the subagents", () => {
  const main = session("main");
  const child = session("child", { parentNativeId: "native-main", parentSessionId: "main" });

  test("the lists hide a subagent unless asked", () => {
    expect(sessionsForLists([main, child], false).map((item) => item.id)).toEqual(["main"]);
    expect(sessionsForLists([main, child], true).map((item) => item.id)).toEqual(["main", "child"]);
    // A record without parentNativeId is a main session: no list drops it.
    expect(sessionsForLists([session("solo")], false).map((item) => item.id)).toEqual(["solo"]);
  });

  test("a row of the search that is a subagent says so", () => {
    const result = (id: string, title: string, parentNativeId?: string | null): SearchResult => ({
      sessionId: id,
      title,
      projectName: "Delta",
      agentType: "claude",
      status: "completed",
      archivedAt: null,
      parentNativeId,
      snippet: "",
      createdAt: AT,
      lastActivityAt: AT,
    });
    const html = renderToStaticMarkup(
      createElement(
        LangProvider,
        { lang: "fr" },
        createElement(ConsoleShell, {
          projectGroups: [],
          sessions: [],
          selectedProjectKey: null,
          selectedSessionId: null,
          onBackFromSession: () => undefined,
          streamBySession: {},
          slimeState: buildSlimeState({ voiceState: "idle", sessions: [], approvals: [] }),
          messagesBySession: {},
          approvals: [],
          diffBySession: {},
          retryingSessions: {},
          sendingAssistant: false,
          lang: "fr",
          experienceMode: "expert",
          onSelectProject: () => undefined,
          onSelectSession: () => undefined,
          onRetrySession: () => undefined,
          onCloseSession: () => undefined,
          onArchiveSession: () => undefined,
          onReopenSession: () => undefined,
          onCancelSession: () => undefined,
          onResolveApproval: () => undefined,
          onOpenNewSession: () => undefined,
          onSelectSettings: () => undefined,
          onSubmitAssistant: () => undefined,
          onDiscoverSessions: () => undefined,
          searchQuery: "titre",
          searchResults: [
            result("child", "Titre enfant", "native-main"),
            result("main", "Titre principal", null),
          ],
        }),
      ),
    ).replaceAll("&#x27;", "'");
    expect(html).toContain("Sous-agent Titre enfant");
    expect(html).not.toContain("Sous-agent Titre principal");
  });

  test("the event of an update keeps a subagent out of the lists", () => {
    const source = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
    const at = source.indexOf('case "session.updated"');
    expect(at).toBeGreaterThan(0);
    const block = source.slice(at, source.indexOf('case "session.deleted"', at));
    // The guard reads the record that arrived: a subagent no page holds stays out while the setting is off.
    expect(block).toContain("isSubagent(updated)");
  });

  test("the detail a child of the open session triggers is bridled", () => {
    const source = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
    const at = source.indexOf('case "session.updated"');
    const block = source.slice(at, source.indexOf('case "session.deleted"', at));
    // A child of the open session asks through the throttle: one reading at most every five
    // seconds, the last child that moved winning. The open session itself is read as before.
    expect(block).toContain("childDetailAsk()");
    expect(block).not.toContain("void fetchSessionDetail(openId)");
    expect(source).toContain("CHILD_DETAIL_READ_MS = 5000");
    // A session no longer open is read no more.
    expect(source).toContain("childDetailTargetRef.current = null");
  });
});
