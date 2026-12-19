import { describe, expect, test } from "bun:test";
import { DEFAULT_SETTINGS, normalizeOpenConnectorAddedSetting, normalizeOpenConnectorOriginSetting } from "../src/index";

describe("the services of OpenConnector the owner added, as the settings keep them", () => {
  test("is an empty list by default", () => {
    expect(DEFAULT_SETTINGS.openConnectorAdded).toEqual([]);
  });

  test("keeps the ids as the catalog writes them, in the order they were added, each once", () => {
    expect(normalizeOpenConnectorAddedSetting(["github", "slack", "notion_workspace"])).toEqual(["github", "slack", "notion_workspace"]);
    expect(normalizeOpenConnectorAddedSetting(["github", "github", "one_password", "a-b_c9"])).toEqual(["github", "one_password", "a-b_c9"]);
  });

  test("drops everything else, so a raw patch of the settings keeps no word a path or a prompt would read", () => {
    expect(normalizeOpenConnectorAddedSetting(["GitHub", "github/../slack", "slack?x=1", "a b", "", "x".repeat(101), 7, null])).toEqual([]);
    expect(normalizeOpenConnectorAddedSetting("github")).toEqual([]);
    expect(normalizeOpenConnectorAddedSetting(null)).toEqual([]);
    expect(normalizeOpenConnectorAddedSetting(undefined)).toEqual([]);
    expect(normalizeOpenConnectorAddedSetting({ 0: "github" })).toEqual([]);
  });

  test("keeps two hundred services at most, the first ones", () => {
    const many = Array.from({ length: 205 }, (_, index) => `service_${index}`);
    const kept = normalizeOpenConnectorAddedSetting(many);
    expect(kept).toHaveLength(200);
    expect(kept[0]).toBe("service_0");
    expect(kept[199]).toBe("service_199");
  });
});

describe("the OpenConnector origin as the settings keep it", () => {
  test("is empty by default, and the modifying actions wait for the owner", () => {
    expect(DEFAULT_SETTINGS.openConnectorOrigin).toBe("");
    expect(DEFAULT_SETTINGS.openConnectorMutatingAllowed).toBe(false);
  });

  test("keeps a public https origin, in lower case, without its slash", () => {
    expect(normalizeOpenConnectorOriginSetting(" HTTPS://Connector.Oomol.Com/ ")).toBe("https://connector.oomol.com");
    expect(normalizeOpenConnectorOriginSetting("https://connect.example.org")).toBe("https://connect.example.org");
    expect(normalizeOpenConnectorOriginSetting("https://a-b.c-d.example.co")).toBe("https://a-b.c-d.example.co");
  });

  test("drops everything else, so a raw patch of the settings stores no address the daemon would refuse", () => {
    const refused = [
      "https://connector.oomol.com/v1",
      "https://connector.oomol.com/v1/actions",
      "https://a.example/?x=1",
      "https://a.example/#fragment",
      "https://user:pass@a.example",
      "https://a.example:8443",
      "http://a.example",
      "ftp://a.example",
      "https://127.0.0.1",
      "https://192.168.1.4",
      "https://[::1]",
      "https://localhost",
      "https://a.localhost",
      "connector.oomol.com",
      "a.example",
      "",
      "   ",
    ];
    for (const value of refused) {
      expect(normalizeOpenConnectorOriginSetting(value)).toBe("");
    }
    for (const value of [42, null, undefined, {}, ["https://a.example"]]) {
      expect(normalizeOpenConnectorOriginSetting(value)).toBe("");
    }
  });
});
