import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

export interface GitStatusInfo {
  isRepo: boolean;
  branch: string | null;
  dirty: boolean;
  changedFiles: string[];
  summary: string;
}

export interface GitWorktreeResult {
  worktreePath: string;
  branch: string;
}

async function runGit(
  cwd: string,
  args: string[],
  timeoutMs = 10_000,
): Promise<{ ok: boolean; stdout: string; stderr: string; exitCode: number }> {
  if (!cwd || !existsSync(cwd)) {
    return { ok: false, stdout: "", stderr: "Directory does not exist", exitCode: 1 };
  }

  try {
    const proc = Bun.spawn(["git", ...args], {
      cwd,
      stdout: "pipe",
      stderr: "pipe",
    });

    const timer = setTimeout(() => {
      try {
        proc.kill();
      } catch {
        // Process already exited
      }
    }, timeoutMs);

    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    clearTimeout(timer);

    return {
      ok: exitCode === 0,
      stdout,
      stderr,
      exitCode,
    };
  } catch (err) {
    return {
      ok: false,
      stdout: "",
      stderr: err instanceof Error ? err.message : String(err),
      exitCode: 1,
    };
  }
}

export async function getGitBranch(cwd: string): Promise<string | null> {
  const res = await runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (!res.ok) return null;
  const branch = res.stdout.trim();
  return branch.length > 0 ? branch : null;
}

export async function getGitRepoRoot(cwd: string): Promise<string | null> {
  const res = await runGit(cwd, ["rev-parse", "--show-toplevel"]);
  if (!res.ok) return null;
  const root = res.stdout.trim();
  return root.length > 0 ? resolve(root) : null;
}

export async function getGitStatus(cwd: string): Promise<GitStatusInfo> {
  const res = await runGit(cwd, ["status", "--porcelain=v1", "-b"]);
  if (!res.ok) {
    return {
      isRepo: false,
      branch: null,
      dirty: false,
      changedFiles: [],
      summary: "Not a git repository",
    };
  }

  const lines = res.stdout
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0);

  let branch: string | null = null;
  const changedFiles: string[] = [];

  for (const line of lines) {
    if (line.startsWith("## ")) {
      const branchPart = line.slice(3).split("...")[0]?.trim() ?? "";
      if (branchPart && branchPart !== "HEAD (no branch)") {
        branch = branchPart.replace(/^No commits yet on /, "");
      }
    } else if (line.length >= 4) {
      changedFiles.push(line.slice(3).trim());
    }
  }

  const dirty = changedFiles.length > 0;
  const summary = dirty
    ? `${changedFiles.length} modified file${changedFiles.length > 1 ? "s" : ""}`
    : "Working tree clean";

  return {
    isRepo: true,
    branch,
    dirty,
    changedFiles,
    summary,
  };
}

export async function getGitDiff(cwd: string, maxChars = 24_000): Promise<string> {
  const headDiff = await runGit(cwd, ["diff", "HEAD"]);
  let raw = headDiff.ok ? headDiff.stdout : "";
  if (!headDiff.ok) {
    const plainDiff = await runGit(cwd, ["diff"]);
    raw = plainDiff.ok ? plainDiff.stdout : "";
  }

  if (raw.length > maxChars) {
    return `${raw.slice(0, maxChars)}\n... [diff truncated at ${maxChars} chars]`;
  }
  return raw;
}

function sanitizeWorktreeName(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._/-]+/g, "-")
    .replace(/^[-/.]+|[-/.]+$/g, "");
  return cleaned.length > 0 ? cleaned : `session-${Date.now()}`;
}

export async function createGitWorktree(
  repoPath: string,
  branchName: string,
): Promise<GitWorktreeResult> {
  const absRepo = resolve(repoPath);
  const safeBranch = sanitizeWorktreeName(branchName);
  const folderName = safeBranch.replace(/\//g, "-");
  const worktreesRoot = join(absRepo, ".thinny-worktrees");
  mkdirSync(worktreesRoot, { recursive: true });

  let worktreePath = join(worktreesRoot, folderName);
  if (existsSync(worktreePath)) {
    worktreePath = join(worktreesRoot, `${folderName}-${Date.now()}`);
  }

  // Check whether branch already exists
  const branchCheck = await runGit(absRepo, ["show-ref", "--verify", "--quiet", `refs/heads/${safeBranch}`]);
  const addArgs = branchCheck.ok
    ? ["worktree", "add", worktreePath, safeBranch]
    : ["worktree", "add", "-b", safeBranch, worktreePath];

  const addRes = await runGit(absRepo, addArgs, 20_000);
  if (!addRes.ok) {
    throw new Error(`Failed to create git worktree: ${addRes.stderr.trim() || "unknown error"}`);
  }

  return {
    worktreePath,
    branch: safeBranch,
  };
}
