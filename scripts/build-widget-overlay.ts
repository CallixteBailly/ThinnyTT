// Writes the overlay of the file system that hides the second module map of SwiftBridging in
// the Command Line Tools. Their folder usr/include/swift holds BOTH module.modulemap and
// bridging.modulemap defining the module SwiftBridging, which breaks every swiftc compile that
// imports an Objective C framework. The overlay shadows module.modulemap with an empty file,
// and swiftc receives it as two tokens: -Xcc -ivfsoverlay -Xcc <overlay>. When the machine
// carries only one map (another layout of the CLT), nothing is written and the compiler runs
// without the overlay. The build script calls this with the output folder as its only
// argument, and keeps the overlay only when the file is there.
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const CLT_SWIFT_INCLUDE = "/Library/Developer/CommandLineTools/usr/include/swift";

const usage = "Usage: bun scripts/build-widget-overlay.ts <output-dir>";
const rawOutDir = process.argv[2];
if (!rawOutDir || rawOutDir.trim().length === 0) {
  console.error(usage);
  process.exit(1);
}
const outDir = resolve(rawOutDir);

const shadowedMap = join(CLT_SWIFT_INCLUDE, "module.modulemap");
const duplicatedMap = join(CLT_SWIFT_INCLUDE, "bridging.modulemap");
if (!existsSync(shadowedMap) || !existsSync(duplicatedMap)) {
  console.log("[ThinnyTT] One SwiftBridging module map only in the Command Line Tools: no overlay needed.");
  process.exit(0);
}

mkdirSync(outDir, { recursive: true });
const emptyMap = join(outDir, "empty.modulemap");
writeFileSync(emptyMap, "");

// Every entry of the CLT folder is listed in the overlay, and module.modulemap alone is
// redirected to the empty file. The other maps keep their real contents.
const contents = readdirSync(CLT_SWIFT_INCLUDE, { withFileTypes: true }).map((entry) => ({
  name: entry.name,
  type: entry.isDirectory() ? "directory" : "file",
  "external-contents": entry.name === "module.modulemap" ? emptyMap : join(CLT_SWIFT_INCLUDE, entry.name),
}));

const overlay = join(outDir, "clt-bridge-overlay.json");
writeFileSync(
  overlay,
  `${JSON.stringify(
    {
      version: 0,
      roots: [
        {
          name: CLT_SWIFT_INCLUDE,
          type: "directory",
          contents,
        },
      ],
    },
    null,
    2,
  )}\n`,
);
console.log(`[ThinnyTT] Wrote the CLT SwiftBridging overlay at ${overlay}`);
