import React from "react";
import { OpenConnectorLogo } from "./OpenConnectorLogo";

/** The mark of each provider of the page, as the directory of OpenConnector names its service. */
const PROVIDER_LOGO_SERVICES: Readonly<Record<string, string>> = {
  openai: "openai",
  anthropic: "anthropic",
  google: "gemini",
  mistral: "mistral_ai",
  groq: "groqcloud",
  openrouter: "openrouter",
  xai: "x_ai",
  deepseek: "deepseek",
};

/**
 * The logo of a provider of the page Fournisseurs, at the left of its name. The eight providers
 * of the page come with the interface, under the marks OpenConnector keeps for them; a provider
 * the owner added shows the first letter of its name. The name stands next to it, so the logo
 * says nothing to a reader of the screen.
 */
export const ProviderLogo: React.FC<{ providerId: string; name: string }> = ({ providerId, name }) => (
  <OpenConnectorLogo
    service={Object.hasOwn(PROVIDER_LOGO_SERVICES, providerId) ? PROVIDER_LOGO_SERVICES[providerId]! : ""}
    name={name}
  />
);

/** The room of a logo, empty: it keeps the names without a mark on the line of those that have one. */
export const ProviderLogoSlot: React.FC = () => <span className="oc-logo" aria-hidden="true" />;
