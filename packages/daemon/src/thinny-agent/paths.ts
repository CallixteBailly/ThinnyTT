/**
 * The resolver of paths for the tools of the thinny agent: it turns the path
 * the model gives into an absolute path and says whether that path stays
 * inside the workspace. A file to create does not exist yet, so the real path
 * of the deepest folder that exists is taken and the rest joined after it.
 */
import { realpathSync } from "node:fs";
import { isAbsolute, join, normalize, sep } from "node:path";

/**
 * The real path of the deepest existing ancestor of an absolute path, with
 * the segments that do not exist yet joined after it. Symlinks in the part
 * that exists are followed, so a link that leaves a folder is caught.
 */
function realOfDeepestExisting(absolute: string): string {
  try {
    return realpathSync(absolute);
  } catch {
    // Not there yet: walk up to the deepest ancestor that exists.
  }
  const parts = normalize(absolute).split(sep).filter((part) => part.length > 0);
  for (let i = parts.length - 1; i >= 1; i--) {
    const prefix = sep + parts.slice(0, i).join(sep);
    try {
      const real = realpathSync(prefix);
      const rest = parts.slice(i);
      return rest.length > 0 ? join(real, ...rest) : real;
    } catch {
      // Keep walking up.
    }
  }
  return normalize(absolute);
}

/**
 * Resolves the path the model gave against the workspace: a leading tilde is
 * the home, a relative path is joined to the workspace, then the real path of
 * the deepest existing folder is taken and the rest joined after it. `inside`
 * is true when the result is the workspace itself or under it.
 */
export function resolveInWorkspace(
  workspace: string,
  path: string,
  home: string,
): { absolute: string; inside: boolean } {
  const expanded =
    path === "~" || path.startsWith("~/") ? home + path.slice(1) : path;
  const combined = isAbsolute(expanded) ? expanded : join(workspace, expanded);
  const absolute = realOfDeepestExisting(combined);
  let root: string;
  try {
    root = realpathSync(workspace);
  } catch {
    root = normalize(workspace);
  }
  const inside = absolute === root || absolute.startsWith(root + sep);
  return { absolute, inside };
}

/** The roots given, on their real path: a link of the file system is judged by what it points to. An empty one is left out. */
export function realRoots(roots: readonly string[]): string[] {
  const real: string[] = [];
  for (const root of roots) {
    if (root.length === 0) continue;
    try {
      real.push(realpathSync(root));
    } catch {
      real.push(root);
    }
  }
  return real;
}

/** True when an absolute path, already on its real path, is one of the roots or sits under one of them. */
export function underRoot(absolute: string, roots: readonly string[]): boolean {
  return roots.some((root) => absolute === root || absolute.startsWith(root + sep));
}
