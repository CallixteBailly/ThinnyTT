import type { MarketplaceItemInput, MarketplaceReadItem, MarketplaceScanResult } from "@thinnytt/shared";
import type { TKey } from "./i18n";

export type MarketplaceRank = MarketplaceScanResult["rank"];

export interface MarketplaceDraft extends MarketplaceItemInput {
  pathInRepo: string;
  commit: string;
}

export interface MarketplaceReading {
  item: MarketplaceReadItem;
  files: Array<{ path: string; bytes: number }>;
  scan: MarketplaceScanResult;
  draft: MarketplaceDraft;
  origin: string;
}

const rankKeys = { clear: "mkRankClear", read: "mkRankRead", verify: "mkRankVerify" } as const;

export function rankKey(rank: MarketplaceRank): TKey {
  return rankKeys[rank];
}

export function scanFacts(scan: MarketplaceScanResult): Array<{ key: TKey; lines: string[] }> {
  const facts: Array<{ key: TKey; lines: string[] }> = [
    { key: "mkScanCommands", lines: scan.commands },
    { key: "mkScanHosts", lines: scan.hosts },
    { key: "mkScanWrites", lines: scan.outsideWrites },
    { key: "mkScanSecrets", lines: scan.secretReads },
    { key: "mkScanHooks", lines: scan.hooks.map(({ events, command }) => `${events.join(", ")}: ${command}`) },
    { key: "mkScanServers", lines: scan.servers.map(({ name, command }) => command ? `${name}: ${command}` : name) },
    { key: "mkScanScripts", lines: scan.scripts },
    { key: "mkScanAllowedTools", lines: scan.allowedTools ? [scan.allowedTools] : [] },
  ];
  return facts.filter(({ lines }) => lines.length > 0);
}

export const MARKETPLACE_TOOL_LABELS = { claude: "Claude Code", zcode: "ZCode", hermes: "Hermes" } as const;
