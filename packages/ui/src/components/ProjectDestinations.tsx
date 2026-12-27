import React from "react";
import { localServerUrl, type ProjectFoundAddress, type ProjectLocalServer, type ProjectRecord, type ScheduleRecord } from "@thinnytt/shared";
import { openExternalUrl } from "../api";
import type { UiLang } from "../i18n";
import { ntr } from "../nodStrings";
import { addressHost, foundAddressLabel, localServerHost } from "../projectDestinations";

export interface ProjectDestinationsProps {
  lang: UiLang;
  project: ProjectRecord;
  /** What listens from the folder of the project. Empty when nothing does, and before the daemon answered. */
  servers: readonly ProjectLocalServer[];
  /** The addresses the folder declares, beside the ones kept on the project. Empty before the daemon answered. */
  found: readonly ProjectFoundAddress[];
  /** The tasks of the project whose report the card opens: those that reached a session. Empty when the shell gives no way to open one. */
  reports: readonly ScheduleRecord[];
  /** Opens the page of a task on the report tab of the session of its last run. */
  onOpenReport: (scheduleId: string) => void;
}

/**
 * What a click opens for a project, on one line under its path: its addresses first, the ones kept
 * on it then the ones its folder declares, then each server that listens from its folder, then the
 * report of each of its tasks that ran. An address and a server open in the browser; a report opens
 * in the console. A project with none of them draws no line.
 */
export const ProjectDestinations: React.FC<ProjectDestinationsProps> = ({ lang, project, servers, found, reports, onOpenReport }) => {
  const links = project.links ?? [];
  if (links.length === 0 && found.length === 0 && servers.length === 0 && reports.length === 0) return null;
  return (
    <div className="nod-item-dests" data-dests={links.length + found.length + servers.length + reports.length}>
      {links.map((link) => (
        <button
          key={link.id}
          type="button"
          className="nod-dest"
          data-dest="address"
          data-url={link.url}
          title={ntr(lang, "projectsOpenAddress", { url: link.url })}
          onClick={() => openExternalUrl(link.url)}
        >
          {link.label}
        </button>
      ))}
      {found.map((address) => (
        <button
          key={`found:${address.url}`}
          type="button"
          className="nod-dest"
          data-dest="found"
          data-url={address.url}
          data-found={address.source}
          aria-label={`${foundAddressLabel(lang, address.label)} ${addressHost(address.url)}`}
          title={ntr(lang, "projectsOpenAddress", { url: address.url })}
          onClick={() => openExternalUrl(address.url)}
        >
          {/* The kind of the address, said before its host: a found one has no name of its owner */}
          <span className="nod-dest-kind">{foundAddressLabel(lang, address.label)}</span>
          {addressHost(address.url)}
        </button>
      ))}
      {servers.map((server) => {
        const url = localServerUrl(server.address, server.port);
        return (
          <button
            key={`${server.pid}:${server.port}`}
            type="button"
            className="nod-dest is-code"
            data-dest="server"
            data-url={url}
            title={ntr(lang, "projectsOpenServer", { url })}
            onClick={() => openExternalUrl(url)}
          >
            {localServerHost(server)}
          </button>
        );
      })}
      {reports.map((schedule) => (
        <button
          key={schedule.id}
          type="button"
          className="nod-dest"
          data-dest="report"
          data-schedule={schedule.id}
          title={ntr(lang, "projectsOpenReport", { title: schedule.title })}
          onClick={() => onOpenReport(schedule.id)}
        >
          {/* The kind of what opens, said before its name: a report is read in the console, not in the browser */}
          <span className="nod-dest-kind">{ntr(lang, "projectsReportKind")}</span>
          {schedule.title}
        </button>
      ))}
    </div>
  );
};
