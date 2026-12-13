/**
 * Deliverables of a session, read from its unified git diff: which files changed and by how
 * much. Pure functions, so they stay easy to test.
 */

export interface DiffFile {
  path: string;
  additions: number;
  deletions: number;
  binary: boolean;
  created: boolean;
  deleted: boolean;
}

export interface DiffSummary {
  files: DiffFile[];
  additions: number;
  deletions: number;
}

const GIT_HEADER = /^diff --git /;
const PLUS_HEADER = /^\+\+\+ (.*)$/;
const MINUS_HEADER = /^--- (.*)$/;
const HUNK_START = /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/;
const BINARY_LINE = /^Binary files (?:"?(.*?)"?) and (?:"?(.*?)"?) differ$/;

/** Quotes around a path with spaces are dropped; octal escapes (\303\251 for é) are decoded. */
export function cleanDiffPath(raw: string): string {
  let value = raw.trim();
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    value = value.slice(1, -1);
  }
  if (/\\\d{3}/.test(value)) {
    try {
      return decodeURIComponent(
        value.replace(/\\(\d{3})/g, (_match, code: string) => `%${parseInt(code, 8).toString(16)}`)
      );
    } catch {
      return value;
    }
  }
  return value;
}

/** Strips the a/ or b/ prefix; null for /dev/null. */
function sidePath(raw: string): string | null {
  const value = cleanDiffPath(raw);
  if (value === "/dev/null") return null;
  return value.replace(/^[ab]\//, "");
}

export function summarizeDiff(diff: string): DiffSummary {
  const files: DiffFile[] = [];
  let current: DiffFile | null = null;
  let inHunk = false;
  // What the header of the current file said before its name is known.
  let header: { created: boolean; deleted: boolean; oldPath: string | null } | null = null;

  const open = (path: string): DiffFile => {
    const file: DiffFile = {
      path,
      additions: 0,
      deletions: 0,
      binary: false,
      created: header?.created ?? false,
      deleted: header?.deleted ?? false,
    };
    files.push(file);
    return file;
  };

  for (const line of diff.split("\n")) {
    if (GIT_HEADER.test(line)) {
      current = null;
      inHunk = false;
      header = { created: false, deleted: false, oldPath: null };
      continue;
    }
    if (!header) continue;
    if (current === null) {
      if (line.startsWith("new file mode")) {
        header.created = true;
        continue;
      }
      if (line.startsWith("deleted file mode")) {
        header.deleted = true;
        continue;
      }
      const minus = line.match(MINUS_HEADER);
      if (minus) {
        header.oldPath = sidePath(minus[1]!);
        continue;
      }
      const plus = line.match(PLUS_HEADER);
      if (plus) {
        const newPath = sidePath(plus[1]!);
        const path = newPath ?? header.oldPath;
        if (path) {
          current = open(path);
          // No new side: the file was removed.
          current.deleted = header.deleted || newPath === null;
        }
        inHunk = false;
        continue;
      }
      const binary = line.match(BINARY_LINE);
      if (binary) {
        const path = sidePath(binary[2]!) ?? sidePath(binary[1]!);
        if (path) {
          current = open(path);
          current.binary = true;
          current.deleted = header.deleted || sidePath(binary[2]!) === null;
        }
      }
      continue;
    }
    if (HUNK_START.test(line)) {
      inHunk = true;
    } else if (inHunk && line.startsWith("+")) {
      current.additions += 1;
    } else if (inHunk && line.startsWith("-")) {
      current.deletions += 1;
    }
  }

  const additions = files.reduce((sum, file) => sum + file.additions, 0);
  const deletions = files.reduce((sum, file) => sum + file.deletions, 0);
  return { files, additions, deletions };
}

/** "+12" and "-3" as one line shows them; a binary file says so instead of counting lines. */
export function diffFileCounts(file: DiffFile): { additions: string; deletions: string } | null {
  if (file.binary) return null;
  return { additions: `+${file.additions}`, deletions: `-${file.deletions}` };
}
