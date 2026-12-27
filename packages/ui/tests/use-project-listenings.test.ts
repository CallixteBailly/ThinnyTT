import { describe, expect, test } from "bun:test";
import { landedListenings, LISTENINGS_READ_MS, type ProjectListeningsRead } from "../src/useProjectListenings";

describe("what the list keeps of the servers of the projects", () => {
  test("an answer replaces what was known and clears an earlier failure", () => {
    const before: ProjectListeningsRead = { servers: { a: [] }, error: "The listening ports could not be read: lsof did not answer." };
    const answer = { a: [{ port: 3000, address: "127.0.0.1", pid: 11, process: "node", managed: false }], b: [] };
    expect(landedListenings(before, answer, null)).toEqual({ servers: answer, error: null });
  });

  test("a failure keeps what was known on the cards, and says itself", () => {
    const servers = { a: [{ port: 3000, address: "127.0.0.1", pid: 11, process: "node", managed: false }] };
    expect(landedListenings({ servers, error: null }, null, "lsof did not answer")).toEqual({ servers, error: "lsof did not answer" });
    // Before any answer, a failure leaves the list without servers, and says itself all the same.
    expect(landedListenings({ servers: null, error: null }, null, "lsof did not answer")).toEqual({ servers: null, error: "lsof did not answer" });
  });

  test("an answer that holds no project is an answer: it empties the cards", () => {
    const servers = { a: [{ port: 3000, address: "127.0.0.1", pid: 11, process: "node", managed: false }] };
    expect(landedListenings({ servers, error: null }, {}, null)).toEqual({ servers: {}, error: null });
  });

  test("the list reads again at the pace of the page of a project", () => {
    expect(LISTENINGS_READ_MS).toBe(5000);
  });
});
