import { describe, expect, test } from "bun:test";
import type { ProjectFoundAddress, ProjectLocalServer, ScheduleRecord } from "@thinnytt/shared";
import {
  addressHost,
  CARD_FOUND_MAX,
  CARD_REPORTS_MAX,
  foundAddressLabel,
  foundNotKept,
  localServerHost,
  projectDestinations,
  projectReports,
} from "../src/projectDestinations";

const task = (id: string, projectId: string | null, lastRunAt: string | null, session: string | null = `run-${id}`): ScheduleRecord =>
  ({
    id,
    title: id,
    prompt: "",
    agentType: "thinny",
    projectId,
    cwd: null,
    timing: { kind: "daily", time: "08:00" },
    target: "new",
    enabled: true,
    sessionId: null,
    lastSessionId: session,
    lastRunAt,
    nextRunAt: null,
    runCount: session ? 1 : 0,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  }) as ScheduleRecord;

describe("the reports the card of a project opens", () => {
  test("are those of its tasks that reached a session, the last one that ran first", () => {
    const schedules = [
      task("older", "p", "2026-12-20T08:00:00.000Z"),
      task("newer", "p", "2026-12-26T08:00:00.000Z"),
      task("never-ran", "p", null, null),
      task("elsewhere", "other", "2026-12-27T08:00:00.000Z"),
      task("no-project", null, "2026-12-27T08:00:00.000Z"),
    ];
    expect(projectReports("p", schedules).map((schedule) => schedule.id)).toEqual(["newer", "older"]);
    expect(projectReports("other", schedules).map((schedule) => schedule.id)).toEqual(["elsewhere"]);
    expect(projectReports("none", schedules)).toEqual([]);
  });

  test(`are at most ${CARD_REPORTS_MAX}, and a task without a date of run is read by the change of its record`, () => {
    const schedules = Array.from({ length: CARD_REPORTS_MAX + 2 }, (_, index) => task(`t${index}`, "p", `2026-12-${String(10 + index).padStart(2, "0")}T08:00:00.000Z`));
    schedules.push(task("undated", "p", null, "run-of-a-reused-session"));
    const reports = projectReports("p", schedules);
    expect(reports).toHaveLength(CARD_REPORTS_MAX);
    expect(reports.map((schedule) => schedule.id)).toEqual([`t${CARD_REPORTS_MAX + 1}`, `t${CARD_REPORTS_MAX}`, `t${CARD_REPORTS_MAX - 1}`]);
  });

  test("a task that targets a session it already knows has a report before its first run of the list", () => {
    // `lastSessionId` is computed by the daemon from the runs; `sessionId` is the session a task reuses.
    expect(projectReports("p", [task("reuse", "p", null, null)]).map((schedule) => schedule.id)).toEqual([]);
    const reuse = { ...task("reuse", "p", null, null), sessionId: "kept", lastSessionId: null } as ScheduleRecord;
    expect(projectReports("p", [reuse]).map((schedule) => schedule.id)).toEqual(["reuse"]);
  });
});

describe("what the card of a project opens", () => {
  test("gathers what listens from its folder, the addresses kept on it, the ones its folder declares beside them, and its reports", () => {
    const servers: ProjectLocalServer[] = [{ port: 3000, address: "127.0.0.1", pid: 11, process: "node", managed: false }];
    const links = [{ id: "a", label: "Production", url: "https://app.example.com" }];
    const found: ProjectFoundAddress[] = [
      { url: "https://app.example.com/", label: "production", source: ".env.production" },
      { url: "https://staging.example.com", label: "staging", source: ".env.staging" },
    ];
    const schedules = [task("daily", "p", "2026-12-26T08:00:00.000Z")];

    expect(projectDestinations({ id: "p", links }, servers, schedules, found)).toEqual({ servers, links, found: [found[1]], reports: [schedules[0]] });
    // A record read before the addresses existed has none, and says so as an empty list; a daemon that says none of the folder either.
    expect(projectDestinations({ id: "p" }, [], [])).toEqual({ servers: [], links: [], found: [], reports: [] });
  });
});

describe("the addresses the folder of a project declares, on its card", () => {
  const found = (index: number): ProjectFoundAddress => ({ url: `https://site-${index}.example.com`, label: "site", source: ".env" });

  test("stand behind the ones kept: a found address where one is already kept is not said twice, whatever its last slash", () => {
    const kept = [{ id: "a", label: "Production", url: "https://app.example.com" }];
    expect(foundNotKept({ links: kept }, [{ url: "https://app.example.com/", label: "production", source: ".env.production" }, found(1)])).toEqual([found(1)]);
    // Another port, another page: another address.
    expect(foundNotKept({ links: kept }, [{ url: "https://app.example.com:8443", label: "site", source: "CNAME" }, found(1)])).toHaveLength(2);
    expect(foundNotKept({}, [found(1)])).toEqual([found(1)]);
  });

  test(`are at most ${CARD_FOUND_MAX} on a card, and each is read by its kind and its host`, () => {
    const many = Array.from({ length: CARD_FOUND_MAX + 2 }, (_, index) => found(index));
    expect(foundNotKept({ links: [] }, many)).toEqual(many.slice(0, CARD_FOUND_MAX));
    expect(foundAddressLabel("fr", "production")).toBe("Production");
    expect(foundAddressLabel("fr", "preview")).toBe("Aperçu");
    expect(foundAddressLabel("en", "preview")).toBe("Preview");
    expect(foundAddressLabel("en", "pages")).toBe("GitHub Pages");
    expect(foundAddressLabel("fr", "fly")).toBe("Fly.io");
    // A kind the console does not know reads as a site, and an address that does not parse is written as it is.
    expect(foundAddressLabel("fr", "elsewhere" as ProjectFoundAddress["label"])).toBe("Site");
    expect(addressHost("https://app.example.com:8443/console")).toBe("app.example.com:8443");
    expect(addressHost("app.example.com")).toBe("app.example.com");
  });
});

describe("the address of a local server as the card writes it", () => {
  test("drops the scheme, writes localhost for every interface and for each loopback, and keeps another IPv6 address in its brackets", () => {
    expect(localServerHost({ address: "*", port: 5173 })).toBe("localhost:5173");
    expect(localServerHost({ address: "127.0.0.1", port: 3000 })).toBe("localhost:3000");
    expect(localServerHost({ address: "::1", port: 3001 })).toBe("localhost:3001");
    expect(localServerHost({ address: "192.168.1.20", port: 8080 })).toBe("192.168.1.20:8080");
    expect(localServerHost({ address: "fd00::20", port: 8081 })).toBe("[fd00::20]:8081");
  });
});
