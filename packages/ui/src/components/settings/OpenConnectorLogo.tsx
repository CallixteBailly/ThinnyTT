import React from "react";
import { OPEN_CONNECTOR_INK_LOGOS, OPEN_CONNECTOR_LOGOS, OPEN_CONNECTOR_PAPER_LOGOS } from "../../openConnectorLogos";

/** Where the logos of the services stand: a folder of the interface, read like its other files. */
export const OPEN_CONNECTOR_LOGOS_DIR = "openconnector-logos";

/** The first letter or figure of the name of a service: what stands in for a logo it has none of. */
export function logoInitial(name: string): string {
  const sign = [...name.trim()].find((character) => /\p{L}|\p{N}/u.test(character));
  return sign ? sign.toUpperCase() : "?";
}

/**
 * The logo of a service of OpenConnector, at the left of its name. It comes with the interface, not
 * from the runtime nor from a server of OOMOL: nothing is asked for a service to be shown, and a
 * service the interface carries no logo for shows the first letter of its name. The name stands
 * next to it, so the logo says nothing to a reader of the screen. A logo drawn in one tone alone is
 * inverted where that tone would vanish: the style reads the theme of the page for that.
 */
export const OpenConnectorLogo: React.FC<{ service: string; name: string }> = ({ service, name }) => {
  // The index is read as what it holds: a service named like a property of any object gets no file of its own.
  const file = Object.hasOwn(OPEN_CONNECTOR_LOGOS, service) ? OPEN_CONNECTOR_LOGOS[service] : undefined;
  if (!file) return <span className="oc-logo oc-logo-initial" aria-hidden="true">{logoInitial(name)}</span>;
  const tone = OPEN_CONNECTOR_INK_LOGOS.has(service) ? " is-ink" : OPEN_CONNECTOR_PAPER_LOGOS.has(service) ? " is-paper" : "";
  return (
    <img className={`oc-logo${tone}`} src={`${OPEN_CONNECTOR_LOGOS_DIR}/${file}`} alt="" width={20} height={20} />
  );
};
