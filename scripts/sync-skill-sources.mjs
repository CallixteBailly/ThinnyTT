// Usage: bun scripts/sync-skill-sources.mjs <source id> <path-to-its-checkout> [--tag <release>]
//        bun scripts/sync-skill-sources.mjs --list
//
// Copies the agent skills of a plugin repository into skills/<id> and records where the copy
// comes from (SOURCE.json). The registry below says, for each source, the folders of the checkout
// that are copied and, for a folder of skills, the ones it leaves out (`skip`), its licence, where
// its version is read, the tools its skills drive, and `untagged` for a repository whose tags name
// builds rather than releases.
// Run it from a checkout pinned to a release tag:
//   git clone --depth 1 --branch v3.3.4 --filter=blob:none --sparse https://github.com/tt-a1i/archify.git /tmp/archify
//   bun scripts/sync-skill-sources.mjs archify /tmp/archify
//
// Only the folders listed here are copied: several of these repositories also ship skills that
// serve their own development, marked internal, which would only blur the automatic choice.
import { execFileSync } from "node:child_process";
import { cpSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

/** Every skill folder directly under this folder of the checkout is copied. */
const EVERY_SKILL = "/*skill";

/**
 * What a source needs for its skills to work: `tools` are commands they drive, `install` is how
 * the source says to get them (null when nothing is to install). `optional` keeps the skills in
 * the automatic choice when the tools are missing; `ignoreSystem` is for a name the system also
 * uses (`od`), where a command found in the system folders is not the tool.
 */
const SOURCES = {
  ecc: {
    name: "ECC",
    repository: "https://github.com/affaan-m/ECC",
    license: "MIT",
    copy: [[`skills${EVERY_SKILL}`, ""], ["LICENSE", "LICENSE"]],
    version: { file: "VERSION" },
    requirement: null,
  },
  rea: {
    name: "REA",
    repository: "https://github.com/morluto/rea",
    license: "MIT",
    copy: [
      [".agents/skills/reverse-engineer-anything", ""],
      [".claude-plugin/plugin.json", "plugin.json"],
      ["mcp.json", "mcp.json"],
      ["LICENSE", "LICENSE"],
    ],
    version: { file: "plugin.json", key: "version" },
    // The skill falls back to `npx -y rea-agents@latest` when its MCP server is not registered.
    requirement: { tools: ["npx"], install: "npx rea-agents@latest setup", optional: false },
  },
  archify: {
    name: "Archify",
    repository: "https://github.com/tt-a1i/archify",
    license: "Apache-2.0",
    copy: [["archify", ""], ["archify-pr", ""], ["LICENSE", "LICENSE"], ["NOTICE", "NOTICE"]],
    version: { file: "archify/package.json", key: "version" },
    // The command line ships inside the skill and runs on Node.
    requirement: { tools: ["node"], install: null, optional: false },
  },
  openviking: {
    name: "OpenViking",
    repository: "https://github.com/volcengine/OpenViking",
    license: "Apache-2.0",
    copy: [
      [`agent-plugins/skills${EVERY_SKILL}`, ""],
      ["agent-plugins/LICENSE", "LICENSE"],
      ["agent-plugins/README.md", "README.md"],
      ["agent-plugins/plugin.json", "plugin.json"],
      ["agent-plugins/mcp.json", "mcp.json"],
      ["agent-plugins/servers", "servers"],
    ],
    version: { file: "plugin.json", key: "version" },
    // Every skill drives the OpenViking MCP tools, hence a running OpenViking server.
    requirement: {
      tools: ["openviking-server", "openviking", "ov"],
      install: "uv tool install openviking --upgrade && openviking-server init",
      optional: false,
    },
  },
  weknora: {
    name: "WeKnora",
    repository: "https://github.com/Tencent/WeKnora",
    license: "MIT",
    copy: [
      [`cli/skills${EVERY_SKILL}`, ""],
      ["LICENSE", "LICENSE"],
    ],
    version: null,
    // The skills drive the `weknora` command against a WeKnora server.
    requirement: { tools: ["weknora"], install: "cd WeKnora/cli && go build -o weknora .", optional: false },
  },
  "open-design": {
    name: "OpenDesign",
    repository: "https://github.com/nexu-io/open-design",
    license: "Apache-2.0",
    copy: [
      [`skills${EVERY_SKILL}`, ""],
      ["plugins/open-design/.claude-plugin/plugin.json", "plugin.json"],
      ["plugins/open-design/.mcp.json", "mcp.json"],
      ["LICENSE", "LICENSE"],
    ],
    version: { file: "plugin.json", key: "version" },
    // Many skills drive the OpenDesign app through `od`; the others are methods that need nothing.
    requirement: { tools: ["od"], install: null, optional: true, ignoreSystem: true },
  },
  vercel: {
    name: "Vercel",
    repository: "https://github.com/vercel-labs/agent-skills",
    license: "MIT",
    // Only the skills that are coding guides for an app built with React. Left out: web-design-guidelines
    // and writing-guidelines, whose rules are fetched from a URL at each use; deploy-to-vercel, whose
    // scripts upload the whole folder of the project to Vercel, excluding .env alone; vercel-optimize, on
    // the billing of Vercel (156 files); vercel-cli-with-tokens, which looks for tokens in .env files.
    copy: [
      ["skills/composition-patterns", ""],
      ["skills/react-best-practices", ""],
      ["skills/react-native-skills", ""],
      ["skills/react-view-transitions", ""],
    ],
    // The repository states MIT in its README and ships no LICENSE file of its own.
    licenseText:
      "MIT License.\n\n" +
      "The repository https://github.com/vercel-labs/agent-skills states \"MIT\" in the License section\n" +
      "of its README (https://github.com/vercel-labs/agent-skills#license) and ships no LICENSE file.\n",
    version: null,
    requirement: null,
    // The tags of the repository name builds (agent-skills-<commit>), not releases: the commit alone
    // says where the copy comes from.
    untagged: true,
  },
  prisma: {
    name: "Prisma",
    repository: "https://github.com/prisma/skills",
    license: "MIT",
    // The skills sit at the root of the repository. Kept: the four that only teach. Left out:
    // prisma-database-setup and prisma-postgres, which only are deprecated names of two other skills;
    // prisma-orm-setup, prisma-postgres-setup, prisma-postgres-upgrade, prisma-mongodb-upgrade and
    // prisma-compute, which have the agent run `prisma skills sync`, installing skills taken from npm
    // packages into the skill folders of the agents, then follow them.
    copy: [
      ["prisma-cli", ""],
      ["prisma-client-api", ""],
      ["prisma-driver-adapter-implementation", ""],
      ["prisma-upgrade-v7", ""],
      ["LICENSE", "LICENSE"],
    ],
    version: null,
    requirement: null,
  },
  expo: {
    name: "Expo",
    repository: "https://github.com/expo/skills",
    license: "MIT",
    // Two plugins: the stable one and the one of experimental workflows. No MCP server is copied.
    copy: [
      [`plugins/expo/skills${EVERY_SKILL}`, ""],
      [`plugins/expo-experiments/skills${EVERY_SKILL}`, ""],
      ["plugins/expo/.claude-plugin/plugin.json", "plugin.json"],
      ["LICENSE", "LICENSE"],
    ],
    version: { file: "plugin.json", key: "version" },
    requirement: null,
    // Left out: eas-simulator and expo-web-to-native, which have the agent install command lines of
    // third parties on the machine (the first one registers an MCP server too); expo-app-clip, which
    // runs unversioned packages around an Apple Developer sign-in; and the twelve that route the
    // agent through `npx --yes @expo/agent-cli@latest`, an npm package at its latest version run
    // without a question, whose `install` also links into the agents the skills that packages ship.
    // Nothing left in this source names that package: one search proves it.
    skip: [
      "eas-simulator",
      "expo-web-to-native",
      "expo-app-clip",
      "eas-observe",
      "eas-update",
      "eas-update-insights",
      "eas-workflows",
      "expo-brownfield",
      "expo-dev-client",
      "expo-examples",
      "expo-module",
      "expo-native-ui",
      "expo-overview",
      "expo-ui",
      "expo-upgrade",
    ],
  },
  "skills-cli": {
    name: "Skills CLI",
    repository: "https://github.com/vercel-labs/skills",
    license: "MIT",
    // find-skills: how to look for a skill on skills.sh and judge it before it is installed.
    copy: [["skills/find-skills", ""], ["LICENSE", "LICENSE"]],
    version: null,
    requirement: { tools: ["npx"], install: null, optional: true },
  },
};

const args = process.argv.slice(2);
if (args[0] === "--list") {
  for (const [id, source] of Object.entries(SOURCES)) {
    console.log(`${id.padEnd(13)} ${source.name.padEnd(11)} ${source.license.padEnd(12)} ${source.repository}`);
  }
  process.exit(0);
}

const id = args[0];
const checkout = args[1];
const source = id ? SOURCES[id] : undefined;
if (!id || !source || !checkout || checkout.startsWith("--")) {
  console.error("usage: bun scripts/sync-skill-sources.mjs <source id> <path-to-its-checkout> [--tag <release>]");
  console.error(`sources: ${Object.keys(SOURCES).join(", ")}`);
  process.exit(1);
}
const tagFlag = args.indexOf("--tag");
const tag = tagFlag >= 0 ? args[tagFlag + 1] : undefined;

const checkoutDir = resolve(checkout);
if (!existsSync(join(checkoutDir, ".git"))) {
  console.error(`Not a git checkout: ${checkoutDir}`);
  process.exit(1);
}
for (const [from] of source.copy) {
  const path = join(checkoutDir, from.replace(EVERY_SKILL, ""));
  if (!existsSync(path)) {
    console.error(`Not a ${source.name} checkout (${from} missing): ${checkoutDir}`);
    process.exit(1);
  }
}

const git = (...gitArgs) => {
  try {
    return execFileSync("git", ["-C", checkoutDir, ...gitArgs], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim() || null;
  } catch {
    return null;
  }
};

const target = resolve(import.meta.dir, "..", "skills", id);
// The previous copy is replaced as a whole, so a renamed or removed skill cannot linger.
rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
for (const [from, to] of source.copy) {
  if (from.endsWith(EVERY_SKILL)) {
    const origin = join(checkoutDir, from.replace(EVERY_SKILL, ""));
    for (const entry of readdirSync(origin, { withFileTypes: true })) {
      const leftOut = (source.skip ?? []).includes(entry.name);
      if (entry.isDirectory() && !leftOut && existsSync(join(origin, entry.name, "SKILL.md"))) {
        cpSync(join(origin, entry.name), join(target, entry.name), { recursive: true });
      }
    }
    continue;
  }
  // The second item is the destination inside the target; empty keeps the name at its root.
  const origin = join(checkoutDir, from);
  const destination = to ? join(target, to) : join(target, from.split("/").pop());
  if (statSync(origin).isDirectory()) cpSync(origin, destination, { recursive: true });
  else {
    mkdirSync(resolve(destination, ".."), { recursive: true });
    copyFileSync(origin, destination);
  }
}

// A repository that states its licence without shipping the file: its note is written in place of it.
if (source.licenseText && !existsSync(join(target, "LICENSE"))) {
  writeFileSync(join(target, "LICENSE"), source.licenseText);
}

const names = readdirSync(target, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && existsSync(join(target, entry.name, "SKILL.md")))
  .map((entry) => entry.name)
  .sort();
if (names.length === 0 || !statSync(join(target, "LICENSE")).isFile()) {
  console.error(`No skill or no LICENSE found after copying into ${target}`);
  process.exit(1);
}

const readVersion = () => {
  if (!source.version) return null;
  const file = join(target, source.version.file);
  if (!existsSync(file)) return null;
  if (!source.version.key) return readFileSync(file, "utf8").trim();
  try {
    return String(JSON.parse(readFileSync(file, "utf8"))[source.version.key] ?? "") || null;
  } catch {
    return null;
  }
};
const readPluginDescription = () => {
  const file = join(target, "plugin.json");
  if (!existsSync(file)) return null;
  try {
    const text = String(JSON.parse(readFileSync(file, "utf8")).description ?? "").trim();
    return text || null;
  } catch {
    return null;
  }
};

const provenance = {
  id,
  name: source.name,
  repository: source.repository,
  license: source.license,
  version: readVersion(),
  tag: source.untagged ? null : (tag ?? git("describe", "--tags", "--exact-match", "HEAD") ?? null),
  commit: git("rev-parse", "HEAD"),
  syncedAt: new Date().toISOString(),
  count: names.length,
  description: readPluginDescription(),
  requirement: source.requirement,
};
writeFileSync(join(target, "SOURCE.json"), `${JSON.stringify(provenance, null, 2)}\n`);

// A name shared with another source is qualified by the daemon; it is reported here as well.
const skillsDir = resolve(target, "..");
const elsewhere = new Map();
for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
  if (!entry.isDirectory() || entry.name === id) continue;
  for (const skill of readdirSync(join(skillsDir, entry.name))) {
    if (!elsewhere.has(skill)) elsewhere.set(skill, entry.name);
  }
}
const shared = names.filter((name) => elsewhere.has(name));

console.log(`Copied ${names.length} skills into ${target}`);
console.log(`Source: ${provenance.repository} ${provenance.tag ?? "(no tag)"} ${provenance.commit ?? ""}`);
for (const name of shared) console.log(`Name shared with ${elsewhere.get(name)}: ${name} (qualified as ${id}/${name} by the daemon)`);
