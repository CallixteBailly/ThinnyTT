import React from "react";
import { AppearanceGroup } from "./AppearanceGroup";
import { ByokPane } from "./ByokPane";
import { IsolatedBrowserGroup, VaultGroup } from "./MacTools";
import { MessagesPane } from "./MessagesPane";
import { PhoneGroup } from "./PhoneGroup";
import { ServicesPane } from "./ServicesPane";
import { AssistantModelPane } from "./AssistantModelPane";

/**
 * The pages of the settings that are made of blocks which already existed, each set where T3
 * Code and Paseo set its like. A page is a column of blocks; two columns of a page are separated
 * by the space between two groups.
 */

/** Apparence: the colours of the console and its two themes. */
export const AppearancePane: React.FC = () => (
  <div className="settings-column">
    <AppearanceGroup />
  </div>
);

/** Notifications: the channels that reach you. Outlook is a service: it sits in Plugins. */
export const NotificationsPane: React.FC = () => <MessagesPane parts={["telegram", "whatsapp"]} />;

/** Fournisseurs: the model and the key of the assistant, the routing, then a key per provider. */
export const ProvidersPane: React.FC = () => (
  <>
    <AssistantModelPane />
    <ByokPane />
  </>
);

/** Plugins: the services outside and their catalog, then Outlook and the preparation of the inbox. */
export const PluginsPane: React.FC = () => (
  <>
    <ServicesPane />
    <MessagesPane parts={["outlook", "nudges"]} />
  </>
);

/** Navigateur: the browser the assistant may use on its own. */
export const BrowserPane: React.FC = () => (
  <div className="settings-column">
    <IsolatedBrowserGroup />
  </div>
);

/** Coffre-fort: the passwords the assistant may fill for you. */
export const VaultPane: React.FC = () => (
  <div className="settings-column">
    <VaultGroup />
  </div>
);

/** Appareils: the phone that commands this Mac. */
export const DevicesPane: React.FC = () => (
  <div className="settings-column">
    <PhoneGroup />
  </div>
);
