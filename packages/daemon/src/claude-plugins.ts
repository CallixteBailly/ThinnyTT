import { ownerRepoOf, storeSkillName } from "./marketplace";

type Run = (command: string, args: readonly string[]) => Promise<{ code: number; output: string }>;

async function runClaude(command: string, args: readonly string[]) {
  const child = Bun.spawn([command, ...args], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
  return { code: await child.exited, output: "" };
}

export async function runClaudePluginCommands(
  binary: string, marketplaceSource: string, pluginName: string, run: Run = runClaude,
): Promise<{ ok: true; output: string } | { ok: false; error: string }> {
  const [name, marketplace, extra] = pluginName.split("@");
  if (!ownerRepoOf(marketplaceSource) || !name || !marketplace || extra !== undefined ||
    !storeSkillName(name) || !storeSkillName(marketplace)) {
    return { ok: false, error: "Invalid Claude Code plugin source" };
  }
  const added = await run(binary, ["plugin", "marketplace", "add", marketplaceSource]);
  if (added.code !== 0) return { ok: false, error: "Claude Code could not add the marketplace" };
  const installed = await run(binary, ["plugin", "install", pluginName]);
  return installed.code === 0
    ? { ok: true, output: (added.output + installed.output).slice(-2000) }
    : { ok: false, error: "Claude Code could not install the plugin" };
}
