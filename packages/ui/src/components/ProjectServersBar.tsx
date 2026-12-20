import React, { useState } from "react";
import { localServerUrl, type ProjectLaunchPlan, type ProjectServersView } from "@thinnytt/shared";
import { openExternalUrl } from "../api";
import { serverCauseLine } from "../failureLine";
import { useLang, useT } from "../i18n";
import { ConsoleSelect, type ConsoleSelectOption } from "./ConsoleSelect";

/** What the page of a project knows of its local servers, as `useProjectServers` reads it. */
export interface ProjectServersRead {
  /** The last answer of the daemon. Null before the first one. */
  view: ProjectServersView | null;
  /** Why the daemon could not be read. Null while it can. */
  error: string | null;
  /** The launch, or the stop, asked for and still waited for. */
  busy: "launch" | "stop" | null;
  /** The last refusal of the daemon: its code, and its words. */
  refusal: { code: string; message: string } | null;
}

export interface ProjectServersBarProps {
  read: ProjectServersRead;
  /** Launches the command ThinnyTT proposes, or the script named by its name. */
  onLaunch: (script?: string) => void;
  /** Stops the server ThinnyTT launched for this project. */
  onStop: () => void;
}

/** The words of a refusal of the daemon, by its code. */
const REFUSALS: Record<string, "serversRefusalNoPlan" | "serversRefusalUnknownScript" | "serversRefusalAlreadyRunning" | "serversRefusalNotManaged"> = {
  no_plan: "serversRefusalNoPlan",
  unknown_script: "serversRefusalUnknownScript",
  already_running: "serversRefusalAlreadyRunning",
  not_managed: "serversRefusalNotManaged",
};

/** The address a browser opens, without its scheme: "localhost:3000". */
const hostOf = (address: string, port: number): string => localServerUrl(address, port).slice("http://".length);

/** What the select of the scripts offers: each script by its name, its command beside it. */
export function scriptChoices(plan: ProjectLaunchPlan): ConsoleSelectOption[] {
  return plan.others.flatMap((option) =>
    option.script === null ? [] : [{ value: option.script, label: option.script, hint: option.label }],
  );
}

/**
 * The local servers of a project, as one line under its title: what listens from its folder (each
 * one opens in the browser), and what ThinnyTT launches or launched there. A server started
 * elsewhere is shown and never stopped; a server ThinnyTT launched is stopped from here.
 */
export const ProjectServersBar: React.FC<ProjectServersBarProps> = ({ read, onLaunch, onStop }) => {
  const t = useT();
  const lang = useLang();
  const [script, setScript] = useState("");
  const { view, error, busy, refusal } = read;
  // Why the ports could not be read stays on the line: a tool to install is named.
  const why = error ? serverCauseLine(error, lang) : null;
  // The cause, whole in both states of the bar. The tool absent ends the line as a chip of its
  // own: no point after it, the box of the chip closes the sentence.
  const cause = why && (
    <span className={`psv-cause${why.raw ? " is-code" : ""}`} lang={why.raw ? "en" : undefined}>
      {why.words}
      {why.tool && (
        <>
          {" "}
          <code className="is-code">{why.tool}</code>
        </>
      )}
    </span>
  );

  if (!view) {
    return (
      <div className="psv" data-psv={error ? "unreadable" : "reading"} role="status" aria-live="polite">
        <span className={`psv-state${error ? " t-error" : ""}`}>
          <i className={`dot ${error ? "dot-error" : "dot-idle"}`} aria-hidden="true" />
          {error ? t("serversUnreadable") : t("serversReading")}
        </span>
        {cause}
      </div>
    );
  }

  const launch = view.launch;
  const alive = launch !== null && launch.status !== "exited";
  // Another server is launched only while nothing of the project listens.
  const mayLaunch = view.servers.length === 0 && !alive;
  const starting = alive && launch.status === "starting";
  const choices = scriptChoices(view.plan);
  // Absent from a daemon older than this answer: nothing to say of it.
  const helpers = view.helpers ?? [];

  return (
    <div className="psv" data-psv={launch ? launch.status : view.servers.length > 0 ? "running" : "none"} role="status" aria-live="polite">
      <span className="psv-label">{t("serversTitle")}</span>

      {starting && (
        <span className="psv-state">
          <i className="dot dot-running" aria-hidden="true" />
          {t("serversStarting", { label: launch.label })}
        </span>
      )}
      {launch?.status === "exited" && (
        <span className="psv-state t-error">
          <i className="dot dot-error" aria-hidden="true" />
          {launch.exitCode === null ? t("serversEnded") : t("serversExited", { code: launch.exitCode })}
        </span>
      )}
      {view.servers.length === 0 && !launch && (
        <span className="psv-state">
          <i className="dot dot-idle" aria-hidden="true" />
          {t("serversNone")}
        </span>
      )}
      {/* Ports of tools of the owner at work in the folder of the project: said apart, never its servers */}
      {view.servers.length === 0 && helpers.length > 0 && (
        <span className="psv-note">
          {t("serversHelperNote", {
            list: helpers.map((helper) => t(helper.portCount === 1 ? "serversHelperOne" : "serversHelperMany", { count: helper.portCount, process: helper.process })).join(", "),
          })}
        </span>
      )}
      {/* A server of ThinnyTT up without a port it serves (a watch, Docker Compose): said as such */}
      {launch?.status === "running" && !view.servers.some((server) => server.managed) && (
        <span className="psv-note">{t("serversNoPort", { label: launch.label })}</span>
      )}
      {/* What was known stays when a reading fails: the failure is said beside it, and why */}
      {error && (
        <span className="psv-note psv-refusal" role="alert">
          {t("serversUnreadable")} {cause}
        </span>
      )}

      {view.servers.map((server) => {
        const url = localServerUrl(server.address, server.port);
        return (
          <span className="psv-server" key={`${server.pid}:${server.port}`}>
            <i className={`dot ${server.managed ? "dot-completed" : "dot-signal-grey"}`} aria-hidden="true" />
            <span className="psv-process" title={server.process}>
              {server.process}
            </span>
            <code className="psv-host">{hostOf(server.address, server.port)}</code>
            <button type="button" className="mini-btn" data-psv-open={url} onClick={() => openExternalUrl(url)}>
              {t("open")}
            </button>
            {!server.managed && <span className="psv-note">{t("serversElsewhere")}</span>}
          </span>
        );
      })}

      {launch?.status === "exited" && launch.output.length > 0 && (
        <details className="psv-output">
          <summary>{t("serversOutput")}</summary>
          <pre>{launch.output.join("\n")}</pre>
        </details>
      )}

      <div className="psv-actions">
        {mayLaunch && view.plan.main && (
          <button type="button" className="btn btn-sm btn-go" disabled={busy !== null} onClick={() => onLaunch()}>
            {t("serversLaunch")}
            <code>{view.plan.main.label}</code>
          </button>
        )}
        {mayLaunch && !view.plan.main && choices.length > 0 && (
          <>
            <div className="psv-script">
              <ConsoleSelect
                ariaLabel={t("serversScript")}
                value={script}
                placeholder={t("serversScript")}
                options={choices}
                disabled={busy !== null}
                onChange={setScript}
              />
            </div>
            <button type="button" className="btn btn-sm btn-go" disabled={busy !== null || script === ""} onClick={() => onLaunch(script)}>
              {t("serversLaunch")}
            </button>
          </>
        )}
        {mayLaunch && !view.plan.main && choices.length === 0 && <span className="psv-note">{t("serversNoPlan")}</span>}
        {alive && (
          <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={onStop}>
            {busy === "stop" ? t("serversStopping") : t("serversStop")}
          </button>
        )}
      </div>

      {refusal && (
        <span className="psv-note psv-refusal" role="alert">
          {REFUSALS[refusal.code] ? t(REFUSALS[refusal.code]) : refusal.message}
        </span>
      )}
    </div>
  );
};
