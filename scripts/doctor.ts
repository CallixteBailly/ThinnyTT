/**
 * The doctor (D9): reads where the daemon listens from ~/.thinnytt/daemon.json, asks it for the
 * readiness of the Mac, and prints the report in plain words. Never prints the token, never
 * writes anything. Exit 0 when nothing is missing, 1 when a problem exists, 2 when the daemon
 * does not answer. `bun run doctor`, `bun run doctor -- --lang en`.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ReadinessReport } from "@thinnytt/shared";
import { formatReadinessReport } from "../packages/daemon/src/readiness";

/** The daemon is asked on the loopback interface, and on it alone. */
const LOOPBACK_HOST = "127.0.0.1";

interface DaemonJson {
  port?: unknown;
  token?: unknown;
}

async function main(): Promise<void> {
  const lang =
    process.argv.includes("--lang") && process.argv[process.argv.indexOf("--lang") + 1] === "en" ? "en" : "fr";
  const noAnswer = (reason: string): never => {
    // The reason never carries the token.
    console.error(lang === "fr" ? `Le démon ne répond pas (${reason}).` : `The daemon does not answer (${reason}).`);
    process.exit(2);
  };

  const path = join(homedir(), ".thinnytt", "daemon.json");
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    noAnswer(lang === "fr" ? "aucun fichier daemon.json" : "no daemon.json file");
  }
  let info: DaemonJson;
  try {
    info = JSON.parse(raw) as DaemonJson;
  } catch {
    noAnswer(lang === "fr" ? "daemon.json ne se lit pas" : "daemon.json cannot be read");
  }
  const port =
    typeof info.port === "number" && Number.isInteger(info.port) && info.port > 0 && info.port < 65_536
      ? info.port
      : null;
  const token = typeof info.token === "string" && info.token.length > 0 ? info.token : null;
  if (port === null || token === null) {
    noAnswer(lang === "fr" ? "daemon.json ne dit ni le port ni le jeton" : "daemon.json names neither the port nor the token");
  }

  // The host is the constant loopback address; only the port comes from the file.
  const url = `http://${LOOPBACK_HOST}:${port}/api/readiness`;
  if (!url.startsWith(`http://${LOOPBACK_HOST}:`)) {
    noAnswer(lang === "fr" ? "adresse refusée" : "address refused");
  }

  let response: Response;
  try {
    response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  } catch {
    noAnswer(lang === "fr" ? "le démon est injoignable" : "the daemon cannot be reached");
  }
  if (!response.ok) {
    noAnswer(lang === "fr" ? "la route a refusé" : "the route refused");
  }
  let report: ReadinessReport;
  try {
    const body = (await response.json()) as { report: ReadinessReport };
    report = body.report;
  } catch {
    noAnswer(lang === "fr" ? "la réponse ne se lit pas" : "the answer cannot be read");
  }
  if (!report || !Array.isArray(report.checks)) {
    noAnswer(lang === "fr" ? "la réponse n'est pas un rapport" : "the answer is not a report");
  }

  console.log(formatReadinessReport(report, lang));
  process.exit(report.ok ? 0 : 1);
}

await main();
