import React, { useEffect, useRef, useState } from "react";
import type { InstalledExtension, MarketplaceInstallInput, MarketplaceItemInput, MarketplacePlugin, MarketplaceRecord, MarketplaceSkillResult } from "@thinnytt/shared";
import { api } from "../../api";
import { useLang, useT, type TKey } from "../../i18n";
import { MARKETPLACE_TOOL_LABELS, rankKey, scanFacts, type MarketplaceReading } from "../../marketplace";
import { ChatMarkdown } from "../chat/ChatMarkdown";

const SHORTCUTS = ["anthropics/claude-plugins-official", "affaan-m/ECC"];
const TOOLS = Object.entries(MARKETPLACE_TOOL_LABELS);
type Item = MarketplaceItemInput;
type Catalog = { market: MarketplaceRecord; plugins: MarketplacePlugin[] };
type InstalledAction = "update" | "remove" | "claude";

interface MarketplaceViewProps {
  results: MarketplaceSkillResult[] | null;
  markets: MarketplaceRecord[];
  catalog: Catalog | null;
  installed: InstalledExtension[];
  reading: MarketplaceReading | null;
  busy?: boolean;
  status?: { key: TKey; error?: boolean } | null;
  onSearch: (query: string) => void;
  onAdd: (source: string) => void;
  onOpen: (market: MarketplaceRecord) => void;
  onRefresh: (market: MarketplaceRecord) => void;
  onRemoveMarket: (id: string) => void;
  onRead: (item: Item) => void;
  onInstall: (item: MarketplaceInstallInput) => void;
  onInstalledAction: (item: InstalledExtension, action: InstalledAction) => void;
  onLoadInSessions: (item: InstalledExtension, on: boolean) => void;
}

function readKey(item: Item): string {
  return JSON.stringify([item.kind, item.source, item.marketplace, item.name]);
}

function MarketplaceInspection({ reading, busy, onInstall }: {
  reading: MarketplaceReading; busy?: boolean; onInstall: MarketplaceViewProps["onInstall"];
}) {
  const t = useT();
  const [targets, setTargets] = useState<string[]>([]);
  const facts = scanFacts(reading.scan);
  return (
    <div className="mk-scan">
      <div><code className="is-code">{reading.origin}</code> <code className="is-code">{reading.item.path}</code> <code className="is-code">{reading.draft.commit}</code></div>
      {reading.draft.kind === "skill"
        ? <ChatMarkdown text={reading.item.content} />
        : <pre className="mk-content">{reading.item.content}</pre>}
      <details>
        <summary>{t("mkFiles")} ({reading.files.length})</summary>
        <ul>{reading.files.map(({ path }) => <li key={path}><code className="is-code">{path}</code></li>)}</ul>
      </details>
      <h3>{t("mkScanTitle")} <span className={`mk-rank-${reading.scan.rank}`}>{t(rankKey(reading.scan.rank))}</span></h3>
      {facts.length ? <dl className="mk-facts">{facts.map(({ key, lines }) => (
        <React.Fragment key={key}>
          <dt>{t(key)}</dt>
          {lines.map((line, index) => <dd key={index}><code className="is-code">{line}</code></dd>)}
        </React.Fragment>
      ))}</dl> : <p>{t("mkScanEmpty")}</p>}
      {reading.draft.kind === "skill" && (
        <fieldset className="mk-targets">
          <legend>{t("mkTargets")}</legend>
          {TOOLS.map(([tool, label]) => (
            <label key={tool}><input type="checkbox" checked={targets.includes(tool)} disabled={busy}
              onChange={(event) => setTargets(event.target.checked ? [...targets, tool] : targets.filter((target) => target !== tool))} /> {label}</label>
          ))}
          <p className="mk-note">{t("mkTargetsNote")}</p>
        </fieldset>
      )}
      <button type="button" className="mini-btn" disabled={busy} onClick={() => onInstall({ ...reading.draft, targets })}>{t("mkInstall")}</button>
    </div>
  );
}

export function MarketplaceView(props: MarketplaceViewProps) {
  const t = useT();
  const lang = useLang();
  const [query, setQuery] = useState("");
  const [source, setSource] = useState("");
  const [armed, setArmed] = useState("");
  const { busy, results, markets, catalog, installed, reading, status } = props;

  const inspection = (item: Item) => reading && readKey(item) === readKey(reading.draft) && (
    <MarketplaceInspection key={`${readKey(item)}:${reading.draft.commit}`} reading={reading} busy={busy} onInstall={props.onInstall} />
  );

  const remove = (key: string, action: () => void) => {
    if (armed !== key) {
      setArmed(key);
      return;
    }
    setArmed("");
    action();
  };

  return (
    <div className="mk-pane" aria-busy={busy}
      onClickCapture={(event) => {
        if (armed && !(event.target as HTMLElement).closest("[data-mk-remove]")) setArmed("");
      }}>
      {status && <p className={`set-note${status.error ? " t-error" : ""}`} role={status.error ? "alert" : "status"}>{t(status.key)}</p>}
      <section>
        <h2>{t("mkSearchTitle")}</h2>
        <form className="mk-actions" onSubmit={(event) => { event.preventDefault(); props.onSearch(query.trim()); }}>
          <input type="search" className="field" aria-label={t("mkSearchTitle")} placeholder={t("mkSearchPlaceholder")} value={query} onChange={(event) => setQuery(event.target.value)} />
          <button type="submit" className="btn" disabled={busy || !query.trim()}>{t("mkSearchGo")}</button>
        </form>
        {results?.length === 0 && <p className="mk-note">{t("mkResultsEmpty")}</p>}
        <ul className="mk-list">{results?.map((result) => {
          const item: Item = { kind: "skill", source: result.source, name: result.skillId };
          return <li className="mk-row" key={readKey(item)}>
            <strong>{result.name}</strong>
            <code className="is-code">{result.source}</code>
            <span className="mk-note">{t("mkInstalls", { count: result.installs.toLocaleString(lang) })}</span>
            <button type="button" className="mini-btn" disabled={busy} onClick={() => props.onRead(item)}>{t("mkRead")}</button>
            {inspection(item)}
          </li>;
        })}</ul>
      </section>
      <section>
        <h2>{t("mkMarketsTitle")}</h2>
        <p className="mk-note">{t("mkMarketsHint")}</p>
        <form className="mk-actions" onSubmit={(event) => { event.preventDefault(); props.onAdd(source.trim()); }}>
          <input className="field" aria-label={t("mkMarketsTitle")} placeholder="anthropics/claude-plugins-official" value={source} onChange={(event) => setSource(event.target.value)} />
          <button type="submit" className="btn" disabled={busy || !source.trim()}>{t("mkMarketAdd")}</button>
        </form>
        <div className="mk-actions">
          {SHORTCUTS.map((shortcut) => (
            <button type="button" className="mini-btn" key={shortcut} disabled={busy} onClick={() => props.onAdd(shortcut)}><code className="is-code">{shortcut}</code></button>
          ))}
        </div>
        {markets.length === 0 && <p className="mk-note">{t("mkMarketEmpty")}</p>}
        <ul className="mk-list">{markets.map((market) => (
          <li className="mk-row" key={market.id}>
            <button type="button" className="mini-btn" aria-pressed={catalog?.market.id === market.id} disabled={busy} onClick={() => props.onOpen(market)}>{market.name}</button>
            <span>{market.description}</span>
            <span className="mk-note">{market.pluginCount} plugins</span>
            <div className="mk-actions">
              <button type="button" className="mini-btn" disabled={busy} onClick={() => props.onRefresh(market)}>{t("mkMarketRefresh")}</button>
              <button type="button" className="mini-btn" data-mk-remove disabled={busy}
                onClick={() => remove(`market:${market.id}`, () => props.onRemoveMarket(market.id))}>
                {t(armed === `market:${market.id}` ? "mkMarketRemoveArmed" : "mkMarketRemove")}
              </button>
            </div>
          </li>
        ))}</ul>
      </section>
      {catalog && <section>
        <h2>{t("mkPluginsOf", { name: catalog.market.name })}</h2>
        <ul className="mk-list">{catalog.plugins.map((plugin) => {
          const item: Item = { kind: "plugin", source: catalog.market.source, marketplace: catalog.market.name, name: plugin.name, description: plugin.description };
          const unavailable = plugin.unsupported || plugin.source?.kind === "url" ||
            (plugin.source?.kind === "path" && catalog.market.source.startsWith("https://"));
          return <li className="mk-row" key={plugin.name}>
            <strong>{plugin.name}</strong>
            {plugin.category && <span className="mk-note">{plugin.category}</span>}
            {plugin.description && <span>{plugin.description}</span>}
            {unavailable ? <p className="mk-note">{t("mkPluginUnsupported")}</p>
              : <button type="button" className="mini-btn" disabled={busy} onClick={() => props.onRead(item)}>{t("mkRead")}</button>}
            {inspection(item)}
          </li>;
        })}</ul>
      </section>}
      <section>
        <h2>{t("mkInstalledTitle")}</h2>
        {installed.length === 0 && <p className="mk-note">{t("mkInstalledEmpty")}</p>}
        <ul className="mk-list">{installed.map((item) => {
          const linked = TOOLS.filter(([tool]) => item.targets.includes(tool)).map(([, label]) => label);
          return <li className="mk-row" key={item.id}>
            <strong>{item.name}</strong>
            <div className="mk-actions">
              <span>{t(item.kind === "skill" ? "mkKindSkill" : "mkKindPlugin")}</span>
              <code className="is-code">{item.marketplace || item.source}</code>
              <code className="is-code">{item.commit.slice(0, 8)}</code>
            </div>
            {item.kind === "skill" && linked.length > 0 && <p className="mk-note">{t("mkLinked", { tools: linked.join(", ") })}</p>}
            <div className="mk-actions">
              <button type="button" className="mini-btn" disabled={busy} onClick={() => props.onInstalledAction(item, "update")}>{t("mkUpdate")}</button>
              <button type="button" className="mini-btn" data-mk-remove disabled={busy}
                onClick={() => remove(`installed:${item.id}`, () => props.onInstalledAction(item, "remove"))}>
                {t(armed === `installed:${item.id}` ? "mkRemoveArmed" : "mkRemove")}
              </button>
              {item.kind === "plugin" && <button type="button" className="mini-btn" disabled={busy} onClick={() => props.onInstalledAction(item, "claude")}>{t("mkAddToClaude")}</button>}
            </div>
            {item.kind === "plugin" && <>
              <label><input type="checkbox" checked={item.targets.includes("claude")} disabled={busy}
                onChange={(event) => props.onLoadInSessions(item, event.target.checked)} /> {t("mkLoadInSessions")}</label>
              <p className="mk-note">{t("mkLoadNote")}</p>
            </>}
          </li>;
        })}</ul>
      </section>
    </div>
  );
}

export function MarketplacePane() {
  const [results, setResults] = useState<MarketplaceSkillResult[] | null>(null);
  const [markets, setMarkets] = useState<MarketplaceRecord[]>([]);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [installed, setInstalled] = useState<InstalledExtension[]>([]);
  const [reading, setReading] = useState<MarketplaceReading | null>(null);
  const [status, setStatus] = useState<MarketplaceViewProps["status"]>(null);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  const run = async (action: () => Promise<void>, success?: TKey) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setStatus(null);
    try {
      await action();
      if (success) setStatus({ key: success });
    } catch (error) {
      setStatus({ key: error instanceof Error && /Already present/.test(error.message) ? "mkAlreadyPresent" : "mkFailure", error: true });
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  const reload = async () => {
    const [marketsResponse, installedResponse] = await Promise.all([api.listMarketplaces(), api.listInstalled()]);
    setMarkets(marketsResponse.marketplaces);
    setInstalled(installedResponse.installed);
  };

  useEffect(() => { void run(reload); }, []);

  const open = async (market: MarketplaceRecord) => {
    const { plugins } = await api.marketplacePlugins(market.id);
    setReading((value) => value?.draft.kind === "plugin" ? null : value);
    setCatalog({ market, plugins });
  };

  return <MarketplaceView
    results={results} markets={markets} catalog={catalog} installed={installed} reading={reading} busy={busy} status={status}
    onSearch={(query) => void run(async () => {
      setReading(null);
      setResults((await api.marketplaceSearch(query)).results);
    })}
    onAdd={(source) => void run(async () => {
      const { marketplace } = await api.addMarketplace(source);
      await reload();
      await open(marketplace);
    })}
    onOpen={(market) => void run(() => open(market))}
    onRefresh={(market) => void run(async () => {
      const { marketplace } = await api.refreshMarketplace(market.id);
      await reload();
      if (catalog?.market.id === market.id) await open(marketplace);
    })}
    onRemoveMarket={(id) => void run(async () => {
      setMarkets((await api.removeMarketplace(id)).marketplaces);
      if (catalog?.market.id === id) {
        setCatalog(null);
        setReading((value) => value?.draft.kind === "plugin" ? null : value);
      }
    }, "mkRemoved")}
    onRead={(item) => void run(async () => {
      setReading(null);
      setReading(await api.readMarketplace(item));
    })}
    onInstall={(item) => void run(async () => {
      await api.installMarketplace(item);
      setReading(null);
      setInstalled((await api.listInstalled()).installed);
    }, "mkInstalledDone")}
    onInstalledAction={(item, action) => void run(async () => {
      if (action === "update") await api.updateInstalled(item.id);
      if (action === "remove") await api.removeInstalled(item.id);
      if (action === "claude") await api.addToClaudeCode(item.id);
      setInstalled((await api.listInstalled()).installed);
    }, action === "update" ? "mkUpdated" : action === "remove" ? "mkRemoved" : "mkInstalledDone")}
    onLoadInSessions={(item, on) => void run(async () => {
      const { installed: updated } = await api.setPluginInSessions(item.id, on);
      setInstalled((rows) => rows.map((row) => row.id === updated.id ? updated : row));
    })}
  />;
}
