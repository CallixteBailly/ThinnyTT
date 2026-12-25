import { DEFAULT_ASSISTANT_NAME } from "@thinnytt/shared";

/**
 * The names the assistant and its stores wore before the assistant was called nothing but the
 * assistant. Nothing is written under them any more. They stay in this one file only to read what
 * was written before: the daemon translates each one when it opens the base or reads a setting,
 * and `tests/no-old-assistant-name.test.ts` refuses the old name anywhere else in the repository.
 */

/** The name shown by default before. A base that still stores it takes the default of today. */
export const LEGACY_ASSISTANT_NAME = "Jarvis";

/** A setting stored under its old key, and the key it takes now. */
export const LEGACY_SETTINGS_KEYS: Readonly<Record<string, string>> = {
  jarvisAutonomousEnabled: "assistantAutonomousEnabled",
  jarvisMaxRetries: "assistantMaxRetries",
  jarvisProvider: "assistantProvider",
  jarvisBaseUrl: "assistantBaseUrl",
  jarvisModel: "assistantModel",
};

/** The table of the messages of the assistant, as a base written before holds it. */
export const LEGACY_MESSAGES_TABLE = "jarvis_messages";

/** The role of a reply of the assistant, as a base written before stores it. */
export const LEGACY_REPLY_ROLE = "jarvis";

/**
 * The two statements that give the table and its index their names of today. An identifier cannot
 * be bound in SQLite, so these two are written in full.
 */
export const LEGACY_MESSAGES_RENAME_SQL = "ALTER TABLE jarvis_messages RENAME TO assistant_messages";
export const LEGACY_MESSAGES_INDEX_DROP_SQL = "DROP INDEX IF EXISTS idx_jarvis_messages_created";

/** The service of the login Keychain the keys were saved under before. */
export const LEGACY_KEYCHAIN_SERVICE = "thinnytt.jarvis";

/**
 * Gives the settings stored under an old key their key of today, in place. A key of today is left
 * alone when both are present, and the old key goes whatever happens.
 */
export function renameLegacyAssistantSettings(settings: Record<string, unknown>): void {
  for (const [oldKey, key] of Object.entries(LEGACY_SETTINGS_KEYS)) {
    if (oldKey in settings) {
      if (!(key in settings)) settings[key] = settings[oldKey];
      delete settings[oldKey];
    }
  }
  if (settings.assistantName === LEGACY_ASSISTANT_NAME) settings.assistantName = DEFAULT_ASSISTANT_NAME;
}
