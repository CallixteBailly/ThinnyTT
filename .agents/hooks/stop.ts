import { spawnSync } from "node:child_process";
import { root } from "../scripts/scope";

// Warn the user once per turn, without starting a continuation or printing diff contents.
const diff = spawnSync("git", ["diff", "--no-ext-diff", "--no-textconv", "--check", "HEAD", "--"], {
  cwd: root, stdio: "ignore", timeout: 2500,
});
if (diff.status === 2) {
  console.log(JSON.stringify({
    systemMessage: "ThinnyTT · git diff --check HEAD found whitespace issues or conflict markers in tracked changes.",
  }));
}
