import type { MarketplaceInstallInput } from "@thinnytt/shared";
import { asRecord, isSkillLinkTool, stringValue } from "./marketplace";
import { MarketplaceError, type MarketplaceService } from "./marketplace-service";

export function marketplaceInput(value: unknown): MarketplaceInstallInput {
  const { kind, source, name, marketplace, pathInRepo, commit, description, targets } = asRecord(value);
  if ((kind !== "skill" && kind !== "plugin") || typeof source !== "string" || typeof name !== "string" ||
    [marketplace, pathInRepo, commit, description].some((entry) => entry !== undefined && typeof entry !== "string") ||
    (targets !== undefined && (!Array.isArray(targets) || targets.some((tool) => typeof tool !== "string" || !isSkillLinkTool(tool))))) {
    throw new MarketplaceError("Invalid marketplace item");
  }
  return {
    kind, source, name, marketplace: marketplace as string | undefined, pathInRepo: pathInRepo as string | undefined,
    commit: commit as string | undefined, description: description as string | undefined, targets: targets as string[] | undefined,
  };
}

export async function marketplaceRoute(
  service: MarketplaceService, req: Request, url: URL, parse: () => Promise<unknown>,
  claudeBinary: () => string,
): Promise<{ body: unknown; status?: number }> {
  const parts = url.pathname.slice("/api/marketplace/".length).split("/");
  const [route, encodedId, action] = parts;
  const method = req.method;
  try {
    const id = encodedId ? decodeURIComponent(encodedId) : "";
    if (parts.length === 1) {
      if (route === "search" && method === "GET") return { body: { results: await service.search(url.searchParams.get("q") ?? "") } };
      if (route === "marketplaces" && method === "GET") return { body: { marketplaces: service.db.listMarketplaces() } };
      if (route === "marketplaces" && method === "POST") return { body: { marketplace: await service.add(stringValue(asRecord(await parse()).source)) } };
      if (route === "installed" && method === "GET") return { body: { installed: service.db.listInstalledExtensions() } };
      if (route === "read" && method === "POST") return { body: await service.read(marketplaceInput(await parse())) };
      if (route === "install" && method === "POST") return { body: { installed: await service.install(marketplaceInput(await parse())) } };
    }
    if (route === "marketplaces" && id && parts.length <= 3) {
      if (!action && method === "DELETE") {
        service.db.deleteMarketplace(id);
        return { body: { marketplaces: service.db.listMarketplaces() } };
      }
      if (action === "refresh" && method === "POST") return { body: { marketplace: await service.refresh(id) } };
      if (action === "plugins" && method === "GET") return { body: { plugins: service.plugins(id) } };
    }
    if (route === "installed" && id && parts.length <= 3) {
      if (!action && method === "DELETE") return { body: { installed: service.remove(id) } };
      if (!action && method === "PATCH") {
        const { loadInSessions } = asRecord(await parse());
        if (typeof loadInSessions !== "boolean") throw new MarketplaceError("Expected loadInSessions to be a boolean");
        return { body: { installed: service.setPluginInSessions(id, loadInSessions) } };
      }
      if (action === "update" && method === "POST") return { body: { installed: await service.update(id) } };
      if (action === "claude" && method === "POST") return { body: { installed: await service.addToClaudeCode(id, claudeBinary()) } };
    }
    return { body: { error: "Unknown marketplace route" }, status: 404 };
  } catch (error) {
    const generic = error instanceof SyntaxError ? "Invalid marketplace JSON" : "Marketplace request failed";
    const message = error instanceof MarketplaceError ? error.message
      : error instanceof Error && !("code" in error) && !error.message.includes("http") ? error.message : generic;
    return { body: { error: message }, status: error instanceof MarketplaceError ? error.status : 400 };
  }
}
