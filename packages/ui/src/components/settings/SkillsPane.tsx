import React, { useEffect, useState } from "react";
import type { BaseSkill, SkillSourceInfo } from "@thinnytt/shared";
import { openExternalUrl } from "../../api";
import { useT } from "../../i18n";
import { PathText } from "../PathText";
import { capSkills, sourceSummaryKey } from "../../skillTools";
import { SettingBlock, SettingGroup, SettingNote, SettingRow, SwitchRow, useSettings } from "./primitives";

const SEARCH_DEBOUNCE_MS = 200;

export interface SkillsPaneProps {
  /** The skill base bundled with ThinnyTT, empty when it is not installed. */
  skillBase?: readonly BaseSkill[];
  /** The sources of that base, with what their skills need and whether this machine has it. */
  skillSources?: readonly SkillSourceInfo[];
  /** Searches the base through the daemon, so a French word finds an English skill. */
  onSearchSkills?: (query: string) => Promise<BaseSkill[]>;
  /** Opens the page Inventaire, where the skills installed in the tools are listed. */
  onOpenInventory: () => void;
}

/** The tab Compétences: the base the orders are compared with, and a note that sends the installed skills to the inventory. */
export const SkillsPane: React.FC<SkillsPaneProps> = ({
  skillBase = [],
  skillSources = [],
  onSearchSkills,
  onOpenInventory,
}) => {
  const t = useT();
  const { settings, change } = useSettings();
  const [skillBaseQuery, setSkillBaseQuery] = useState("");
  // What the search of the base matched; null when nothing was searched.
  const [baseResults, setBaseResults] = useState<BaseSkill[] | null>(null);

  useEffect(() => {
    const text = skillBaseQuery.trim();
    let active = true;
    if (!text || !onSearchSkills) {
      setBaseResults(null);
      return () => {
        active = false;
      };
    }
    const timer = setTimeout(() => {
      onSearchSkills(text).then(
        (found) => {
          if (active) setBaseResults(found);
        },
        () => {
          if (active) setBaseResults([]);
        },
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [skillBaseQuery, onSearchSkills]);
  const { shown: baseShown, hidden: baseHidden } = capSkills(baseResults ?? []);

  // How many skills the base holds, and from how many sources, each in the plural it needs.
  const countLine = `${t(skillBase.length === 1 ? "skillCountOne" : "skillCountMany", {
    count: skillBase.length,
  })} ${t("skillBaseTotalPrep")} ${t(skillSources.length === 1 ? "sourceCountOne" : "sourceCountMany", {
    count: skillSources.length,
  })}`;
  const baseHint = skillBase.length > 0 ? `${countLine}. ${t("skillBaseHint")}` : `${t("skillBaseMissing")} ${t("skillBaseHint")}`;

  return (
    <div className="settings-column">
      <SettingGroup title={t("skillBaseTitle")} hint={baseHint}>
        <SwitchRow
          id="set-skill-auto"
          label={t("skillAutoSelect")}
          checked={settings.skillAutoSelect ?? true}
          onChange={(enabled) => void change({ skillAutoSelect: enabled })}
        />
        <SwitchRow
          id="set-skill-model-choice"
          label={t("skillModelChoice")}
          checked={settings.skillModelChoice ?? true}
          onChange={(enabled) => void change({ skillModelChoice: enabled })}
        />
        <SwitchRow
          id="set-project-skills-in-folder"
          label={t("projectSkillsInFolder")}
          description={
            <>
              {t("projectSkillsInFolderDescA")} <code className="is-code">.agents/skills</code> {t("projectSkillsInFolderJoin")}{" "}
              <code className="is-code">.claude/skills</code>, {t("projectSkillsInFolderDescB")}
            </>
          }
          checked={settings.projectSkillsInFolder ?? true}
          onChange={(enabled) => void change({ projectSkillsInFolder: enabled })}
        />
        {skillSources.length > 0 && (
          <ul className="skill-sources" role="list" aria-label={t("skillBaseTitle")}>
            {skillSources.map((source) => {
              const summaryKey = sourceSummaryKey(source.id);
              const requirement = source.requirement;
              // The release is named by its tag; the version of the manifest is added when it says more.
              const tag = source.tag?.replace(/^v/, "") === source.version ? source.version : source.tag;
              const release =
                tag && source.version && tag !== source.version ? `${source.version} (${tag})` : (tag ?? source.version ?? "-");
              const tools = requirement?.tools.join(", ") ?? "";
              const commit = source.commit?.slice(0, 8) ?? "-";
              const server = source.mcp ? [source.mcp.command, ...source.mcp.args].join(" ") : "";
              return (
                <li key={source.id} className="skill-source">
                  <div className="skill-source-head">
                    <a
                      className="skill-source-name"
                      href={source.repository}
                      title={source.repository}
                      onClick={(event) => {
                        // The console must never navigate away: links open in the default browser.
                        event.preventDefault();
                        openExternalUrl(source.repository);
                      }}
                    >
                      {source.name}
                    </a>
                    <span className="skill-source-meta">
                      {source.count === 1
                        ? t("skillSourceMetaOne", { version: release, license: source.license, commit })
                        : t("skillSourceMetaOther", {
                            version: release,
                            count: source.count,
                            license: source.license,
                            commit,
                          })}
                    </span>
                  </div>
                  {(summaryKey || source.description) && (
                    <p className="skill-source-desc">{summaryKey ? t(summaryKey) : source.description}</p>
                  )}
                  <p className={`skill-source-state ${source.ready ? "is-ready" : "is-missing"}`}>
                    {source.ready
                      ? t("skillSourceReady")
                      : requirement?.optional
                        ? t("skillSourceMissingOptional", { tools })
                        : `${t("skillSourceMissing", { tools })}. ${t("skillSourceNoCall")}`}
                  </p>
                  {requirement?.install && (
                    <p className="skill-source-line">
                      {t("skillSourceInstall")} <code><PathText value={requirement.install} /></code>
                    </p>
                  )}
                  {server && (
                    <p className="skill-source-line" title={server}>
                      {t("skillSourceMcp")} <code><PathText value={server} /></code>
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {skillBase.length > 0 && (
          <SettingRow label={t("skillBaseSearch")} htmlFor="set-skill-search" wide>
            <div className="set-control">
              <input
                id="set-skill-search"
                className="field"
                type="text"
                value={skillBaseQuery}
                placeholder={t("skillBaseSearchPlaceholder")}
                onChange={(event) => setSkillBaseQuery(event.target.value)}
              />
            </div>
          </SettingRow>
        )}
        {/* The base shows its skills once searched: 400 of them would hide the two switches above */}
        {baseResults !== null && baseShown.length === 0 && <SettingRow label={t("skillBaseNoMatch")} />}
        {baseResults !== null && baseShown.length > 0 && (
          <ul className="skills" role="list" aria-label={t("skillBaseTitle")}>
            {baseShown.map((skill) => (
              <li key={skill.name} className="skill">
                <div className="skill-head">
                  <span className="skill-name">{skill.name}</span>
                  <span className="skill-meta">
                    {skill.source} ·{" "}
                    {skill.needs
                      ? t("skillSourceMissing", { tools: skill.needs.join(", ") })
                      : skill.hasScripts
                        ? t("skillHasScripts")
                        : "SKILL.md"}
                  </span>
                </div>
                <p className="skill-desc">{skill.description}</p>
              </li>
            ))}
          </ul>
        )}
        {baseResults !== null && baseHidden > 0 && (
          <SettingNote>{t("skillBaseMore", { count: baseHidden })}</SettingNote>
        )}
        {/* The skills installed on this Mac are listed in the inventory now: the page says where. */}
        <SettingBlock>
          <SettingNote>{t("skillsInInventoryNote")}</SettingNote>
          <div className="set-control">
            <button type="button" className="btn btn-sm" onClick={onOpenInventory}>
              {t("skillsOpenInventory")}
            </button>
          </div>
        </SettingBlock>
      </SettingGroup>
    </div>
  );
};
