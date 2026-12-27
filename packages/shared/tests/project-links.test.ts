import { describe, expect, test } from "bun:test";
import { isWebAddress, normalizeProjectLinks, PROJECT_LINKS_MAX, readProjectLinks } from "../src/projectLinks";

describe("the addresses of a project, as its owner sends them", () => {
  test("a list of a label and a web address reads as kept: labels trimmed, ids kept when given", () => {
    expect(
      readProjectLinks([
        { label: "  Production ", url: "https://app.example.com" },
        { id: "kept-1", label: "Staging", url: "http://staging.example.com:8080/preview" },
      ]),
    ).toEqual({
      ok: true,
      links: [
        { id: "", label: "Production", url: "https://app.example.com" },
        { id: "kept-1", label: "Staging", url: "http://staging.example.com:8080/preview" },
      ],
    });
  });

  test("an empty list reads as no address, and so does nothing sent", () => {
    expect(readProjectLinks([])).toEqual({ ok: true, links: [] });
    expect(readProjectLinks(null)).toEqual({ ok: true, links: [] });
  });

  test("what is not a list of addresses is refused as a whole", () => {
    expect(readProjectLinks("https://app.example.com")).toEqual({ ok: false, reason: "shape" });
    expect(readProjectLinks({ label: "Production", url: "https://app.example.com" })).toEqual({ ok: false, reason: "shape" });
    expect(readProjectLinks([{ label: "Production", url: "https://app.example.com" }, 7])).toEqual({ ok: false, reason: "shape" });
  });

  test("more addresses than a project keeps is refused as a whole", () => {
    const many = Array.from({ length: PROJECT_LINKS_MAX + 1 }, (_, index) => ({ label: `L${index}`, url: `https://a${index}.example.com` }));
    expect(readProjectLinks(many)).toEqual({ ok: false, reason: "too_many" });
    expect(readProjectLinks(many.slice(0, PROJECT_LINKS_MAX)).ok).toBe(true);
  });

  test("a label missing, empty or too long is refused, naming its address from one", () => {
    expect(readProjectLinks([{ url: "https://app.example.com" }])).toEqual({ ok: false, reason: "label", index: 1 });
    expect(readProjectLinks([{ label: "   ", url: "https://app.example.com" }])).toEqual({ ok: false, reason: "label", index: 1 });
    // The ceiling counts code points: an emoji is one, though it holds two units of UTF-16.
    const long = Array.from({ length: 41 }, () => "a").join("");
    expect(readProjectLinks([{ label: "ok", url: "https://a.example.com" }, { label: long, url: "https://b.example.com" }])).toEqual({
      ok: false,
      reason: "label",
      index: 2,
    });
  });

  test("an address a browser would not open is refused, naming its address from one", () => {
    const refused = [
      "example.com",
      "ftp://files.example.com",
      "javascript:alert(1)",
      "file:///etc/hosts",
      "thinnytt://project/abc",
      "https://",
      "",
      "http://exa mple.com",
      `https://example.com/${"a".repeat(600)}`,
    ];
    for (const url of refused) {
      expect(readProjectLinks([{ label: "ok", url: "https://a.example.com" }, { label: "Production", url }])).toEqual({
        ok: false,
        reason: "address",
        index: 2,
      });
    }
  });
});

describe("a web address", () => {
  test("http and https with a host, in any case, with or without a port and a path", () => {
    for (const text of ["https://app.example.com", "http://localhost:5173", "HTTPS://Example.COM/Path?x=1#y", "  https://app.example.com  ", "http://[::1]:3000"]) {
      expect(isWebAddress(text)).toBe(true);
    }
  });

  test("anything else, never", () => {
    for (const text of ["example.com", "ftp://files.example.com", "javascript:alert(1)", "file:///etc/hosts", "https://", "", "http://exa mple.com", `https://example.com/${"a".repeat(600)}`]) {
      expect(isWebAddress(text)).toBe(false);
    }
    expect(isWebAddress(42 as unknown as string)).toBe(false);
  });
});

describe("the addresses of a project, as the base kept them", () => {
  test("a list held as text or as objects reads back, cut to what a project keeps", () => {
    const links = [{ id: "a", label: "Production", url: "https://app.example.com" }];
    expect(normalizeProjectLinks(JSON.stringify(links))).toEqual(links);
    expect(normalizeProjectLinks(links)).toEqual(links);
    expect(normalizeProjectLinks(Array.from({ length: PROJECT_LINKS_MAX + 2 }, (_, index) => ({ id: `i${index}`, label: `L${index}`, url: `https://a${index}.example.com` })))).toHaveLength(
      PROJECT_LINKS_MAX,
    );
  });

  test("nothing kept, a text that is not JSON, or another shape, read as no address", () => {
    for (const raw of [null, undefined, "", "{not json", "{}", "7", '"text"', { label: "Production", url: "https://a.example.com" }]) {
      expect(normalizeProjectLinks(raw)).toEqual([]);
    }
  });

  test("an entry that is not a whole address is left out, the others stay in their order", () => {
    expect(
      normalizeProjectLinks([
        { id: "a", label: "Production", url: "https://app.example.com" },
        { id: "b", label: "Broke", url: "javascript:alert(1)" },
        "https://app.example.com",
        { id: "c", url: "https://no-label.example.com" },
        { label: "No id", url: "https://no-id.example.com" },
        { id: "e", label: "Trimmed ", url: "  https://trimmed.example.com " },
      ]),
    ).toEqual([
      { id: "a", label: "Production", url: "https://app.example.com" },
      { id: "", label: "No id", url: "https://no-id.example.com" },
      { id: "e", label: "Trimmed", url: "https://trimmed.example.com" },
    ]);
  });
});
