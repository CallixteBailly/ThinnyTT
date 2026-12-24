import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

export const root = resolve(import.meta.dir, "../..");
export const workspaces = ["shared", "daemon", "ui"];

function area(path: string): string {
  const [dir, name] = path.split("/");
  if (dir === "packages" && workspaces.includes(name)) return name;
  if ([".agents", ".codex", ".claude", ".zcode", "AGENTS.md", "CLAUDE.md"].includes(dir)) return "agents";
  if (["macos", "tests"].includes(dir) || path === "scripts/build-app.sh") return "native";
  if (["package.json", "tsconfig.base.json", "bun.lock", "scripts", "skills", "packages"].includes(dir)) return "global";
  if (dir === "docs" || path.endsWith(".md")) return "docs";
  return "other";
}

export function areas(status: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const entry of status.split("\0")) {
    if (!entry) continue;
    const key = area(entry.slice(3));
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

export function changes() {
  const status = execFileSync("git", [
    "--no-optional-locks", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=normal",
  ], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2500 });
  return areas(status);
}

export function summary(counts: Map<string, number>) {
  return [...counts].map(([key, n]) => `${key} ×${n}`).join(", ");
}

export function affected(counts: Map<string, number>) {
  const broad = ["shared", "global", "other"].some(key => counts.has(key));
  const targets = workspaces.filter(key => broad || counts.has(key));
  if (counts.has("agents")) targets.push("agents");
  if (counts.has("native")) targets.push("native");
  return targets;
}
