import { describe, expect, test } from "bun:test";
import { CONSOLE_QUERY, projectDeepLink, readAppLink, reportDeepLink } from "../src/links";

describe("the links of the app", () => {
  test("a project and a task page each read as one link of the app", () => {
    expect(projectDeepLink("8f1c2d3e-4a5b-4c6d-9e7f-0a1b2c3d4e5f")).toBe(
      "thinnytt://project/8f1c2d3e-4a5b-4c6d-9e7f-0a1b2c3d4e5f",
    );
    expect(reportDeepLink("job-scout")).toBe("thinnytt://report/job-scout");
  });

  test("an id keeps to one section of the path", () => {
    const link = projectDeepLink("a/b c");
    expect(link).toBe("thinnytt://project/a%2Fb%20c");
    expect(readAppLink(link)).toEqual({ target: "project", id: "a/b c" });
  });

  test("a link of the app names its target and its id, whatever the case of its host", () => {
    expect(readAppLink("ThinnyTT://Project/abc?tab=report")).toEqual({ target: "project", id: "abc" });
    expect(readAppLink("thinnytt://report/abc/journal")).toEqual({ target: "report", id: "abc" });
  });

  test("what is not a link of the app names nothing", () => {
    expect(readAppLink("https://example.com/project/abc")).toBeNull();
    expect(readAppLink("thinnytt://open?session=abc")).toBeNull();
    expect(readAppLink("thinnytt://project")).toBeNull();
    expect(readAppLink("thinnytt://project/")).toBeNull();
    expect(readAppLink("thinnytt://project/%E0%A4%A")).toBeNull();
    expect(readAppLink("not a link")).toBeNull();
  });

  test("the query of the console carries a session, a project and a task page", () => {
    expect(CONSOLE_QUERY).toEqual({ session: "session", project: "project", report: "report" });
  });
});
