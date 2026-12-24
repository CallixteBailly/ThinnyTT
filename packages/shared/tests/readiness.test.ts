import { describe, expect, test } from "bun:test";
import {
  READINESS_CHECK_IDS,
  readinessSentence,
  readinessSettingsTab,
  readinessSettingsUrl,
  type ReadinessCheckId,
} from "../src/index";

describe("the readiness checks", () => {
  test("each id has its page and a sentence in both languages", () => {
    for (const id of READINESS_CHECK_IDS) {
      if (id === "assistant_key" || id === "helper" || id === "shell_link" || id === "way_to_talk") {
        expect(readinessSettingsUrl(id)).toBeNull();
      } else {
        expect(readinessSettingsUrl(id)).toMatch(/^x-apple\.systempreferences:com\.apple\.preference\.security\?Privacy_/);
      }
      expect(readinessSentence(id, "fr")).toMatch(/\.$/);
      expect(readinessSentence(id, "en")).toMatch(/\.$/);
      expect(readinessSentence(id, "fr")).not.toBe(readinessSentence(id, "en"));
    }
  });

  test("the ids are the eight of the report, frozen and in the order of the report", () => {
    expect(Object.isFrozen(READINESS_CHECK_IDS)).toBe(true);
    expect([...READINESS_CHECK_IDS]).toEqual([
      "screen_recording",
      "accessibility",
      "microphone",
      "speech_recognition",
      "assistant_key",
      "helper",
      "shell_link",
      "way_to_talk",
    ]);
  });

  test("the fixes that are not a page of System Settings name the tab of the console", () => {
    expect(readinessSettingsTab("assistant_key")).toBe("providers");
    expect(readinessSettingsTab("helper")).toBe("mac");
    expect(readinessSettingsTab("shell_link")).toBe("mac");
    expect(readinessSettingsTab("way_to_talk")).toBe("voice");
    expect(readinessSettingsTab("accessibility")).toBeNull();
    expect(readinessSettingsTab("screen_recording")).toBeNull();
    expect(readinessSettingsTab("microphone")).toBeNull();
    expect(readinessSettingsTab("speech_recognition")).toBeNull();
  });

  test("the sentences carry no em dash and no curly apostrophe", () => {
    for (const id of READINESS_CHECK_IDS as readonly ReadinessCheckId[]) {
      for (const lang of ["fr", "en"] as const) {
        const sentence = readinessSentence(id, lang);
        expect(sentence.includes("\u2014")).toBe(false);
        expect(sentence.includes("\u2019")).toBe(false);
      }
    }
  });
});
