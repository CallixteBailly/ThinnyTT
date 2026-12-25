import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildSlimeState } from "@thinnytt/shared";
import type { UiSession } from "../src/api";
import { ConsoleShell } from "../src/components/ConsoleShell";
import { FollowUpComposer } from "../src/components/chat/FollowUpComposer";
import { LangProvider } from "../src/i18n";

const SESSION: UiSession = {
  id: "sess-1",
  nativeSessionId: "nat-1",
  projectId: null,
  projectName: "",
  agentType: "claude",
  model: null,
  title: "Revue de la boite mail",
  cwd: "/tmp/demo",
  status: "running",
  origin: "managed",
  useWorktree: false,
  worktreePath: null,
  lastSummary: "Lecture des messages recents",
  recapAt: null,
  pinnedSkills: [],
  missionId: null,
  createdAt: "2026-12-13T09:00:00.000Z",
  updatedAt: "2026-12-13T09:05:00.000Z",
  closedAt: null,
  archivedAt: null,
};

describe("the word of the stage in the composer", () => {
  test("takes the function that reads the order, and shows nothing while no order is typed", () => {
    const asked: string[] = [];
    const stageOf = (order: string) => {
      asked.push(order);
      return order ? { stage: "review" as const, model: "opus", fromStage: true } : null;
    };
    const html = renderToStaticMarkup(
      createElement(LangProvider, { lang: "fr" }, createElement(FollowUpComposer, { agentName: "Claude", running: false, sending: false, stageOf, onSend: () => undefined, onCancel: () => undefined })),
    );
    expect(asked).toEqual([""]);
    expect(html).not.toContain("Étape :");
  });

  test("the shell of the Expert hands the function to its page, and the empty field stays unchanged", () => {
    const asked: string[] = [];
    const html = renderToStaticMarkup(
      createElement(
        LangProvider,
        { lang: "fr" },
        createElement(ConsoleShell, {
          projectGroups: [],
          sessions: [SESSION],
          selectedProjectKey: null,
          selectedSessionId: SESSION.id,
          streamBySession: {},
          slimeState: buildSlimeState({ voiceState: "idle", sessions: [SESSION], approvals: [] }),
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
          onSubmitAssistant: () => undefined,
          onDiscoverSessions: () => undefined,
          onSendSessionMessage: () => undefined,
          stageOf: (order) => {
            asked.push(order);
            return order ? { stage: "review" as const, model: "opus", fromStage: true } : null;
          },
        }),
      ),
    );
    // The prop went through the shell to the page and its composer: asked once with the empty field.
    expect(asked).toEqual([""]);
    expect(html).toContain("composer-input");
    // And the render without a typed order carries no stage line, as before the prop.
    expect(html).not.toContain("Étape :");
  });
});
