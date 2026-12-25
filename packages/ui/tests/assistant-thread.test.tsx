import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildSlimeState, DEFAULT_SETTINGS, type AssistantMessage } from "@thinnytt/shared";
import { dict, LangProvider } from "../src/i18n";
import { ASSISTANT_TOOL_KEYS, AssistantThread } from "../src/components/AssistantThread";

function message(actions: AssistantMessage["actions"], createdAt = "2026-12-05T12:23:52.000Z"): AssistantMessage {
  return {
    id: "m1",
    role: "assistant",
    source: "text",
    language: "fr",
    text: "C'est fait.",
    speechText: null,
    actions,
    missionId: null,
    createdAt,
  };
}

function renderThread(messages: AssistantMessage[]): string {
  return renderToStaticMarkup(
    createElement(
      LangProvider,
      { lang: "fr" },
      createElement(AssistantThread, {
        slimeState: buildSlimeState({ voiceState: "idle", sessions: [], approvals: [] }),
        settings: DEFAULT_SETTINGS,
        messages,
        missions: [],
        approvals: [],
        sending: false,
        resumingMissions: {},
        onSendMessage: async () => undefined,
        onStopMission: async () => undefined,
        onResumeMission: async () => undefined,
        onResolveApproval: async () => undefined,
        onUpdateSettings: async () => undefined,
        onOpenSettings: () => undefined,
        onSelectSession: () => undefined,
      })
    )
  );
}

describe("The labels of the actions of the assistant", () => {
  test("maps every tool of the supervisor to a key that exists in both languages", () => {
    const tools = [
      "list_projects",
      "list_sessions",
      "select_project",
      "create_session",
      "open_session",
      "continue_session",
      "send_order",
      "send_message",
      "read_session_progress",
      "session_status",
      "approve_request",
      "deny_request",
      "close_session",
      "archive_session",
      "get_git_diff",
      "get_weather",
      "start_mission",
      "mission_step",
      "mission_escalate",
      "propose_mission",
      "confirm_action",
      "list_schedules",
      "create_schedule",
      "set_schedule_enabled",
      "delete_schedule",
      "read_inbox",
      "ignored_echo",
      "computer_status",
      "computer_batch",
      "computer_list_apps",
      "computer_list_windows",
      "computer_read_ui",
      "computer_find_elements",
      "computer_click_element",
      "computer_screenshot",
      "computer_open_app",
      "computer_open_url",
      "computer_click",
      "computer_type",
      "computer_key",
      "computer_scroll",
    ];
    for (const tool of tools) {
      const key = ASSISTANT_TOOL_KEYS[tool];
      expect(key, tool).toBeDefined();
      expect(dict.fr[key!], `${tool} fr`).toBeDefined();
      expect(dict.en[key!], `${tool} en`).toBeDefined();
    }
  });

  test("names the order sent, the session status and the opening, as the brief quotes them", () => {
    expect(dict.fr[ASSISTANT_TOOL_KEYS.send_order!]).toBe("Ordre envoyé");
    expect(dict.fr[ASSISTANT_TOOL_KEYS.session_status!]).toBe("État de la session");
    expect(dict.fr[ASSISTANT_TOOL_KEYS.open_session!]).toBe("Ouverture de session");
    expect(dict.en[ASSISTANT_TOOL_KEYS.session_status!]).toBe("Session status");
  });

  test("leaves a tool the supervisor does not know without a mapped label", () => {
    expect(ASSISTANT_TOOL_KEYS["some_unknown_tool"]).toBeUndefined();
  });

  test("names a guide action by what it shows, in both languages", () => {
    expect(ASSISTANT_TOOL_KEYS["computer_guide"]).toBe("assistantToolComputerGuide");
    expect(dict.fr.assistantToolComputerGuide).toBe("Montre : {target}");
    expect(dict.en.assistantToolComputerGuide).toBe("Shows: {target}");
    const html = renderThread([
      message([{ tool: "computer_guide", ok: true, summary: "Enregistrer" }]),
    ]);
    expect(html).toContain("Montre : Enregistrer");
    // Without a caption, the kind of mark stands in.
    const bare = renderThread([message([{ tool: "computer_guide", ok: true, summary: "" }])]);
    expect(bare).toContain("Montre : repère");
  });
});

describe("The thread of the assistant", () => {
  test("writes the message times as the transcript does: hours and minutes, without seconds", () => {
    const html = renderThread([message([{ tool: "send_order", ok: true, summary: "Refactor : ordre parti" }])]);
    const time = html.match(/<time[^>]*>([^<]*)<\/time>/);
    expect(time).not.toBeNull();
    expect(time![1]).toMatch(/^\d{2}:\d{2}$/);
  });

  test("names an action by what it did, not by the raw name of the tool", () => {
    const html = renderThread([
      message([
        { tool: "send_order", ok: true, summary: "Ordre parti" },
        { tool: "session_status", ok: true, summary: "En attente d'accord" },
        { tool: "weird_new_tool", ok: false, summary: "Inconnu" },
      ]),
    ]);
    expect(html).toContain("Ordre envoyé");
    expect(html).toContain("État de la session");
    // An unknown tool keeps its raw name with spaces.
    expect(html).toContain("weird new tool");
    expect(html).not.toContain("weird_new_tool");
  });

  test("does not repeat its own name under the header of the centre, and keeps the intro line", () => {
    const html = renderThread([]);
    expect(html).not.toContain("<h2");
    expect(html).not.toContain("Centre de commandement");
    expect(html).toContain("Donnez un ordre");
  });
});
