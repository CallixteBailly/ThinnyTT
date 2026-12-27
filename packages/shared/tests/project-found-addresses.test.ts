import { describe, expect, test } from "bun:test";
import {
  PROJECT_ADDRESS_LABEL_IDS,
  PROJECT_FOUND_ADDRESSES_MAX,
  readProjectFoundAddresses,
  sameAddress,
} from "../src/projectFoundAddresses";

describe("the addresses a project declares in its folder, as the daemon answers them", () => {
  test("a list of an address, a kind and a file reads as found", () => {
    expect(
      readProjectFoundAddresses([
        { url: "https://app.example.com", label: "production", source: ".env.production" },
        { url: " https://demo.example.com ", label: "vercel", source: ".vercel/project.json" },
      ]),
    ).toEqual([
      { url: "https://app.example.com", label: "production", source: ".env.production" },
      { url: "https://demo.example.com", label: "vercel", source: ".vercel/project.json" },
    ]);
  });

  test("nothing answered reads as no address", () => {
    for (const raw of [null, undefined, "addresses", 3, {}]) expect(readProjectFoundAddresses(raw)).toEqual([]);
  });

  test("an entry that is not a whole address is left out: a kind the console does not know, a file missing or endless, a text alone", () => {
    expect(
      readProjectFoundAddresses([
        { url: "https://a.example.com", label: "intranet", source: ".env" },
        { url: "https://b.example.com", label: "site", source: "" },
        { url: "https://c.example.com", label: "site", source: "x".repeat(61) },
        { url: "https://d.example.com", source: ".env" },
        { url: 42, label: "site", source: ".env" },
        "https://e.example.com",
        null,
        { url: "https://f.example.com", label: "site", source: "wrangler.jsonc" },
      ]),
    ).toEqual([{ url: "https://f.example.com", label: "site", source: "wrangler.jsonc" }]);
  });

  test("no more addresses are read than a folder keeps, and the kinds are a closed list read from the first worth opening", () => {
    const many = Array.from({ length: PROJECT_FOUND_ADDRESSES_MAX + 3 }, (_, index) => ({
      url: `https://site-${index}.example.com`,
      label: "site",
      source: ".env",
    }));
    expect(readProjectFoundAddresses(many)).toHaveLength(PROJECT_FOUND_ADDRESSES_MAX);
    expect(PROJECT_ADDRESS_LABEL_IDS.slice(0, 4)).toEqual(["production", "staging", "preview", "site"]);
  });
});

describe("two addresses that open the same page", () => {
  test("alike apart from a default port or a last slash", () => {
    expect(sameAddress("https://app.example.com", "https://app.example.com/")).toBe(true);
    expect(sameAddress("http://app.example.com:80/", "http://app.example.com")).toBe(true);
    expect(sameAddress("https://APP.example.com/", "https://app.example.com")).toBe(true);
    expect(sameAddress("https://app.example.com/console", "https://app.example.com/console/")).toBe(true);
  });

  test("different by their scheme, their port, their host or their path", () => {
    expect(sameAddress("http://app.example.com", "https://app.example.com")).toBe(false);
    expect(sameAddress("https://app.example.com:8443", "https://app.example.com")).toBe(false);
    expect(sameAddress("https://app.example.com", "https://www.app.example.com")).toBe(false);
    expect(sameAddress("https://app.example.com/app", "https://app.example.com")).toBe(false);
  });

  test("nothing alike when one is not a web address", () => {
    expect(sameAddress("ftp://app.example.com", "ftp://app.example.com")).toBe(false);
    expect(sameAddress("app.example.com", "https://app.example.com")).toBe(false);
    expect(sameAddress("", "")).toBe(false);
  });
});
