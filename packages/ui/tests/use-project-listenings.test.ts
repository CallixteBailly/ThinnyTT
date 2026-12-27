import { describe, expect, test } from "bun:test";
import { landedListenings, LISTENINGS_READ_MS, readListenings, type ProjectListeningsRead } from "../src/useProjectListenings";

describe("what the list keeps of what the folders of the projects tell", () => {
  test("an answer replaces what was known and clears an earlier failure", () => {
    const before: ProjectListeningsRead = { servers: { a: [] }, found: null, error: "The listening ports could not be read: lsof did not answer." };
    const answer = {
      servers: { a: [{ port: 3000, address: "127.0.0.1", pid: 11, process: "node", managed: false }], b: [] },
      found: { a: [{ url: "https://app.example.com", label: "production", source: ".env.production" }] },
    };
    expect(landedListenings(before, answer, null)).toEqual({ servers: answer.servers, found: answer.found, error: null });
  });

  test("a failure keeps what was known on the cards, and says itself", () => {
    const servers = { a: [{ port: 3000, address: "127.0.0.1", pid: 11, process: "node", managed: false }] };
    const found = { a: [{ url: "https://app.example.com", label: "site", source: "CNAME" }] };
    expect(landedListenings({ servers, found, error: null }, null, "lsof did not answer")).toEqual({ servers, found, error: "lsof did not answer" });
    // Before any answer, a failure leaves the list without servers, and says itself all the same.
    expect(landedListenings({ servers: null, found: null, error: null }, null, "lsof did not answer")).toEqual({ servers: null, found: null, error: "lsof did not answer" });
  });

  test("an answer that holds no project is an answer: it empties the cards", () => {
    const servers = { a: [{ port: 3000, address: "127.0.0.1", pid: 11, process: "node", managed: false }] };
    expect(landedListenings({ servers, found: null, error: null }, { servers: {}, found: {} }, null)).toEqual({ servers: {}, found: {}, error: null });
  });

  test("the list reads again at the pace of the page of a project", () => {
    expect(LISTENINGS_READ_MS).toBe(5000);
  });
});

describe("what one answer of the daemon says of the folders", () => {
  test("is kept for what reads as a list: the servers and the addresses of a project, and nothing of an entry that is not one", () => {
    const address = { url: "https://app.example.com", label: "production", source: ".env.production" };
    expect(
      readListenings({
        servers: { a: [{ port: 3000, address: "127.0.0.1", pid: 11, process: "node", managed: false }], b: [], c: "not a list" },
        found: { a: [address, { url: "https://lost.example.com", label: "intranet", source: ".env" }], d: [] },
      }),
    ).toEqual({ servers: { a: [{ port: 3000, address: "127.0.0.1", pid: 11, process: "node", managed: false }], b: [] }, found: { a: [address] } });
  });

  test("from a daemon older than the addresses found in a folder, declares none", () => {
    expect(readListenings({ servers: { a: [] } })).toEqual({ servers: { a: [] }, found: {} });
  });
});
