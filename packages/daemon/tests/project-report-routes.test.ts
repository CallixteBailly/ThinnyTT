import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ProjectReportView } from "@thinnytt/shared";
import { startQuietServer, type QuietServer } from "./support/quietServer";

describe("the route of the report, as the console draws it", () => {
  let server: QuietServer | null = null;
  afterEach(async () => {
    await server?.stop();
    server = null;
  });

  const read = async (id: string) => (await (await server!.call("GET", `/api/projects/${id}/report`)).json()) as { report: ProjectReportView };

  test("answers the report built from the folder, and says when the file on disk is old", async () => {
    server = await startQuietServer();
    const { record, path } = server.project("gamma");
    mkdirSync(join(path, "src"));
    writeFileSync(join(path, "src", "index.ts"), "export class Thing {}\n");

    const first = await server.call("GET", `/api/projects/${record.id}/report`);
    expect(first.status).toBe(200);
    const { report } = (await first.json()) as { report: ProjectReportView };
    expect(report.status.present).toBe(false);
    expect(report.stale).toBe(true);
    expect(report.build?.entities.map((entity) => entity.name)).toEqual(["Thing"]);
    expect(report.build?.tree.children?.map((node) => node.name)).toEqual(["src"]);

    expect((await server.call("POST", `/api/projects/${record.id}/report`)).status).toBe(200);
    expect((await read(record.id)).report.stale).toBe(false);

    writeFileSync(join(path, "src", "other.ts"), "export class Other {}\n");
    expect((await read(record.id)).report.stale).toBe(true);
    expect((await server.call("GET", "/api/projects/no-such-project/report")).status).toBe(404);
  });

  test("answers no build for a folder that is gone", async () => {
    server = await startQuietServer();
    const { record, path } = server.project("gone");
    rmSync(path, { recursive: true, force: true });
    expect((await read(record.id)).report.build).toBeNull();
  });
});
