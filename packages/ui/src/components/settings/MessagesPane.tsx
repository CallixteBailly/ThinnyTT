import React, { useEffect, useState } from "react";
import {
  api,
  openExternalUrl,
  type NudgeRunPayload,
  type OutlookStatusPayload,
  type TelegramStatusPayload,
  type WhatsAppStatusPayload,
} from "../../api";
import { useLang, useT } from "../../i18n";
import { itr } from "../../integrationsStrings";
import { IconChevron } from "../Icons";
import { KeyField } from "./ServicesPane";
import {
  SettingBlock,
  SettingGroup,
  SettingItem,
  SettingList,
  SettingNote,
  SettingRow,
  SwitchRow,
  useSettings,
} from "./primitives";
import { useServicesStatus } from "./useServicesStatus";

/**
 * The channels that reach the assistant and the work it does on its own. Telegram and Outlook are
 * the channels (the daemon answers them); WhatsApp sends the recaps; the automatic preparation
 * reads the inbox. Each change saves at once, and the row it came from says how it ended.
 *
 * Two pages of the settings hold them: Notifications shows Telegram and WhatsApp, Plugins shows
 * Outlook and the automatic preparation.
 */

/** A block of these rows. The page names the blocks it shows. */
export type MessagesPart = "telegram" | "outlook" | "whatsapp" | "nudges";

const EVERY_PART: readonly MessagesPart[] = ["telegram", "outlook", "whatsapp", "nudges"];

/** A number of WhatsApp: digits (a leading +, spaces and dots accepted), saved when the field is left. */
const NumberField: React.FC<{
  id: string;
  label: string;
  value: string;
  maxDigits: number;
  disabled: boolean;
  onSave: (digits: string) => boolean | void | Promise<boolean | void>;
}> = ({ id, label, value, maxDigits, disabled, onSave }) => {
  const lang = useLang();
  const [draft, setDraft] = useState(value);
  const [refused, setRefused] = useState(false);
  useEffect(() => {
    setDraft(value);
  }, [value]);
  const commit = async () => {
    const typed = draft.trim();
    const digits = typed.replace(/[+\s().-]/g, "");
    if (digits === value) return;
    if (/\D/.test(digits) || (digits.length > 0 && digits.length < 5)) {
      setRefused(true);
      return;
    }
    setRefused(false);
    await onSave(digits.slice(0, maxDigits));
  };
  return (
    <SettingRow label={label} htmlFor={id} note={refused ? itr(lang, "numberRefused") : ""} live wide>
      <div className="set-control">
        <input
          id={id}
          className="field"
          type="text"
          inputMode="tel"
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            setRefused(false);
          }}
          onBlur={() => void commit()}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void commit();
            }
          }}
        />
      </div>
    </SettingRow>
  );
};

/** Reads the channels from the daemon when the page opens, then shows the blocks the page holds. */
export const MessagesPane: React.FC<{ parts?: readonly MessagesPart[] }> = ({ parts = EVERY_PART }) => {
  const { services, reload } = useServicesStatus();
  const [telegram, setTelegram] = useState<TelegramStatusPayload | null>(null);
  const [outlook, setOutlook] = useState<OutlookStatusPayload | null>(null);

  const readTelegram = async () => {
    setTelegram(await api.getTelegramStatus());
  };

  const readOutlook = async () => {
    setOutlook(await api.getOutlookStatus());
  };

  useEffect(() => {
    let active = true;
    api
      .getTelegramStatus()
      .then((res) => {
        if (active) setTelegram(res);
      })
      .catch(() => {});
    api
      .getOutlookStatus()
      .then((res) => {
        if (active) setOutlook(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Poll Outlook while a device-code sign-in waits for the confirmation in the browser.
  useEffect(() => {
    if (!outlook?.signingIn) return;
    let active = true;
    const timer = setInterval(() => {
      api
        .getOutlookStatus()
        .then((res) => {
          if (active) setOutlook(res);
        })
        .catch(() => {});
    }, 3000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [outlook?.signingIn]);

  return (
    <MessagesPaneBody
      telegram={telegram}
      outlook={outlook}
      whatsapp={services?.whatsapp ?? null}
      // Null until the daemon answered: the tab then says nothing of the last check.
      nudges={services?.nudges ?? null}
      readTelegram={readTelegram}
      readOutlook={readOutlook}
      reloadServices={reload}
      parts={parts}
    />
  );
};

/** The rows of these channels, with the states of the channels given from outside. */
export const MessagesPaneBody: React.FC<{
  /** The blocks the page shows: all of them unless the page names them. */
  parts?: readonly MessagesPart[];
  telegram: TelegramStatusPayload | null;
  outlook: OutlookStatusPayload | null;
  whatsapp: WhatsAppStatusPayload | null;
  nudges: { lastRun: NudgeRunPayload | null } | null;
  readTelegram: () => Promise<void>;
  readOutlook: () => Promise<void>;
  reloadServices: () => Promise<void>;
}> = ({ parts = EVERY_PART, telegram, outlook, whatsapp, nudges, readTelegram, readOutlook, reloadServices }) => {
  const lang = useLang();
  const t = useT();
  const { settings, change } = useSettings();
  const shows = (part: MessagesPart): boolean => parts.includes(part);

  const [telegramToken, setTelegramToken] = useState("");
  const [telegramBusy, setTelegramBusy] = useState(false);
  const [telegramMessage, setTelegramMessage] = useState("");

  const [outlookClientId, setOutlookClientId] = useState("");
  const [outlookBusy, setOutlookBusy] = useState(false);
  const [outlookMessage, setOutlookMessage] = useState("");

  const [whatsappBusy, setWhatsappBusy] = useState(false);
  const [whatsappNotice, setWhatsappNotice] = useState("");

  const runTelegram = async (action: () => Promise<void>, done: string) => {
    setTelegramBusy(true);
    setTelegramMessage("");
    try {
      await action();
      setTelegramMessage(done);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "";
      setTelegramMessage(
        reason === "Token refused" ? t("telegramTokenRefused") : reason || t("connectorActionFailed"),
      );
    } finally {
      setTelegramBusy(false);
    }
  };

  const runOutlook = async (action: () => Promise<void>, done: string) => {
    setOutlookBusy(true);
    setOutlookMessage("");
    try {
      await action();
      if (done) setOutlookMessage(done);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "";
      setOutlookMessage(
        reason === "Client ID refused" ? t("outlookClientIdRefused") : reason || t("connectorActionFailed"),
      );
    } finally {
      setOutlookBusy(false);
    }
  };

  const failureText = (error: unknown): string => {
    const text = error instanceof Error && error.message ? error.message : itr(lang, "actionFailed");
    if (/ key refused$/.test(text)) return itr(lang, "keyRefused");
    return text;
  };

  const runWhatsapp = async (action: () => Promise<string | void>) => {
    setWhatsappBusy(true);
    setWhatsappNotice("");
    try {
      const text = await action();
      if (text) setWhatsappNotice(text);
    } catch (error) {
      setWhatsappNotice(failureText(error));
    } finally {
      setWhatsappBusy(false);
    }
  };

  const saveWhatsappKey = async (value: string) => {
    await api.saveServiceKey("whatsapp", value);
    await reloadServices();
    setWhatsappNotice(itr(lang, "keySaved"));
  };

  const clearWhatsappKey = async () => {
    await api.clearServiceKey("whatsapp");
    await reloadServices();
    setWhatsappNotice(itr(lang, "keyCleared"));
  };

  // A channel says nothing of its state until the daemon answered.
  const telegramStatusLine = !telegram
    ? ""
    : telegram.connected
      ? t("telegramStatusConnected", { name: telegram.bot?.name || "bot" })
      : telegram.tokenSaved
        ? t("telegramStatusUnreachable")
        : t("telegramStatusDisconnected");

  const outlookStatusLine = !outlook
    ? ""
    : outlook.connected
      ? t("outlookStatusConnected")
      : outlook.signingIn
        ? t("outlookStatusSigningIn")
        : outlook.clientIdSaved
          ? t("outlookStatusReady")
          : t("outlookStatusNotConfigured");

  const allowedChats = telegram?.chats ?? [];
  const unknownChats = telegram?.unknown ?? [];

  const nudgeLine = nudges?.lastRun
    ? itr(lang, "nudgesLast", {
        when:
          nudges.lastRun.kind === "announced"
            ? itr(lang, "nudgesRunAnnounced", { count: nudges.lastRun.checked })
            : nudges.lastRun.kind === "quiet"
              ? itr(lang, "nudgesRunQuiet")
              : itr(lang, "nudgesRunSkipped", { reason: nudges.lastRun.reason }),
      })
    : nudges
      ? itr(lang, "nudgesNever")
      : undefined;

  return (
    <div className="settings-column">
      {shows("telegram") && (
      <SettingGroup title={t("telegramSection")}>
        <SettingRow
          label={t("telegramTokenLabel")}
          htmlFor="set-telegram-token"
          description={
            telegram ? (
              <>
                <strong className={telegram.connected ? "t-completed" : "t-idle"}>
                  {telegramStatusLine}
                </strong>
                {telegram.tokenFromEnv ? ` (${t("telegramEnvHint")})` : ""}
              </>
            ) : undefined
          }
          note={telegramMessage || telegram?.lastError || ""}
          live
          wide
        >
          <div className="set-control">
            <input
              id="set-telegram-token"
              className="field"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={telegramToken}
              placeholder={
                telegram?.tokenSaved ? t("telegramTokenSavedPlaceholder") : t("telegramTokenPlaceholder")
              }
              onChange={(event) => setTelegramToken(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && telegramToken.trim()) {
                  event.preventDefault();
                  void runTelegram(async () => {
                    await api.saveTelegramToken(telegramToken.trim());
                    setTelegramToken("");
                    await readTelegram();
                  }, t("telegramTokenSaved"));
                }
              }}
            />
            <button
              type="button"
              className="btn btn-sm"
              disabled={telegramBusy || telegramToken.trim().length === 0}
              onClick={() =>
                void runTelegram(async () => {
                  await api.saveTelegramToken(telegramToken.trim());
                  setTelegramToken("");
                  await readTelegram();
                }, t("telegramTokenSaved"))
              }
            >
              {t("save")}
            </button>
            {telegram?.tokenSaved && !telegram.tokenFromEnv && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={telegramBusy}
                onClick={() =>
                  void runTelegram(async () => {
                    await api.clearTelegramToken();
                    await readTelegram();
                  }, t("telegramTokenCleared"))
                }
              >
                {t("telegramTokenClear")}
              </button>
            )}
          </div>
        </SettingRow>
        <SwitchRow
          id="set-telegram-recaps"
          label={t("telegramRecapsLabel")}
          description={t("telegramHint")}
          checked={settings.telegramRecaps ?? false}
          onChange={(enabled) => void change({ telegramRecaps: enabled })}
        />
        {telegram && (
          <SettingRow
            label={t("telegramChatsLabel")}
            description={allowedChats.length === 0 ? t("telegramChatsEmpty") : undefined}
          />
        )}
        {allowedChats.length > 0 && (
          <SettingList label={t("telegramChatsLabel")}>
            {allowedChats.map((chatId) => (
              <SettingItem key={chatId} label={String(chatId)}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={telegramBusy}
                  onClick={() =>
                    void runTelegram(async () => {
                      await api.removeTelegramChat(chatId);
                      await readTelegram();
                    }, t("telegramChatUpdated"))
                  }
                >
                  {t("telegramChatRemove")}
                </button>
              </SettingItem>
            ))}
          </SettingList>
        )}
        {unknownChats.length > 0 && (
          <>
            <SettingRow label={t("telegramUnknownLabel")} />
            <SettingList label={t("telegramUnknownLabel")}>
              {unknownChats.map((chat) => (
                <SettingItem key={chat.id} label={chat.name ? `${chat.name} (${chat.id})` : String(chat.id)}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={telegramBusy}
                    onClick={() =>
                      void runTelegram(async () => {
                        await api.allowTelegramChat(chat.id);
                        await readTelegram();
                      }, t("telegramChatUpdated"))
                    }
                  >
                    {t("telegramChatAllow")}
                  </button>
                </SettingItem>
              ))}
            </SettingList>
          </>
        )}
      </SettingGroup>
      )}

      {shows("outlook") && (
      <SettingGroup title={t("outlookSection")} hint={t("outlookHint")}>
        <SettingRow
          label={t("outlookClientIdLabel")}
          htmlFor="set-outlook-client-id"
          description={
            outlook ? (
              <>
                <strong className={outlook.connected ? "t-completed" : "t-idle"}>
                  {outlookStatusLine}
                </strong>
                {outlook.clientIdFromEnv ? ` (${t("outlookEnvHint")})` : ""}
              </>
            ) : undefined
          }
          note={outlookMessage || outlook?.lastError || ""}
          live
          wide
        >
          <div className="set-control">
            <input
              id="set-outlook-client-id"
              className="field"
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={outlookClientId}
              placeholder={
                outlook?.clientIdSaved ? t("outlookClientIdSavedPlaceholder") : t("outlookClientIdPlaceholder")
              }
              onChange={(event) => setOutlookClientId(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && outlookClientId.trim()) {
                  event.preventDefault();
                  void runOutlook(async () => {
                    await api.saveOutlookClientId(outlookClientId.trim());
                    setOutlookClientId("");
                    await readOutlook();
                  }, t("outlookClientIdSaved"));
                }
              }}
            />
            <button
              type="button"
              className="btn btn-sm"
              disabled={outlookBusy || outlookClientId.trim().length === 0}
              onClick={() =>
                void runOutlook(async () => {
                  await api.saveOutlookClientId(outlookClientId.trim());
                  setOutlookClientId("");
                  await readOutlook();
                }, t("outlookClientIdSaved"))
              }
            >
              {t("save")}
            </button>
            {outlook?.clientIdSaved && !outlook.clientIdFromEnv && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={outlookBusy}
                onClick={() =>
                  void runOutlook(async () => {
                    await api.clearOutlookClientId();
                    await readOutlook();
                  }, t("outlookClientIdCleared"))
                }
              >
                {t("outlookClientIdClear")}
              </button>
            )}
            {!outlook?.connected && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={outlookBusy || !outlook?.clientIdSaved}
                onClick={() =>
                  void runOutlook(async () => {
                    await api.startOutlookSignIn();
                    await readOutlook();
                  }, "")
                }
              >
                {t("outlookSignIn")}
              </button>
            )}
            {outlook?.signingIn && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={outlookBusy}
                onClick={() => void runOutlook(readOutlook, "")}
              >
                {t("outlookRefresh")}
              </button>
            )}
            {(outlook?.connected || outlook?.signingIn) && (
              <button
                type="button"
                className="btn btn-sm btn-danger"
                disabled={outlookBusy}
                onClick={() =>
                  void runOutlook(async () => {
                    await api.disconnectOutlook();
                    await readOutlook();
                  }, t("outlookDisconnected"))
                }
              >
                {t("outlookDisconnect")}
              </button>
            )}
          </div>
        </SettingRow>
        {outlook?.devicePrompt && (
          <SettingBlock>
            <div className="connector-device-box">
              <SettingNote>{t("outlookDeviceHint")}</SettingNote>
              <div className="connector-code">{outlook.devicePrompt.userCode}</div>
              <div className="set-control">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => openExternalUrl(outlook.devicePrompt!.verificationUri)}
                >
                  {t("outlookOpenVerify")}
                </button>
                <span className="set-note">{outlook.devicePrompt.verificationUri}</span>
              </div>
            </div>
          </SettingBlock>
        )}
        <SettingBlock>
          <details className="connector-guide">
            {/* The chevron of the console instead of the marker of the browser */}
            <summary>
              <span>{t("outlookGuideTitle")}</span>
              <IconChevron size={12} className="disclosure-chevron" />
            </summary>
            <ol>
              <li>{t("outlookGuideStep1")}</li>
              <li>{t("outlookGuideStep2")}</li>
              <li>{t("outlookGuideStep3")}</li>
              <li>{t("outlookGuideStep4")}</li>
            </ol>
          </details>
        </SettingBlock>
      </SettingGroup>
      )}

      {shows("whatsapp") && (
      <SettingGroup title="WhatsApp" hint={itr(lang, "whatsappHint")}>
        <KeyField
          name="whatsapp"
          status={whatsapp}
          labelKey="tokenLabel"
          busy={whatsappBusy}
          note={whatsappNotice}
          onSave={(value) => runWhatsapp(() => saveWhatsappKey(value))}
          onClear={() => runWhatsapp(clearWhatsappKey)}
        />
        <NumberField
          id="set-whatsapp-number-id"
          label={itr(lang, "phoneNumberIdLabel")}
          value={whatsapp?.phoneNumberId ?? ""}
          maxDigits={30}
          disabled={Boolean(whatsapp?.phoneNumberIdFromEnv)}
          onSave={(digits) => change({ whatsappPhoneNumberId: digits })}
        />
        <NumberField
          id="set-whatsapp-recipient"
          label={itr(lang, "recipientLabel")}
          value={whatsapp?.recipient ?? ""}
          maxDigits={15}
          disabled={false}
          onSave={(digits) => change({ whatsappRecipient: digits })}
        />
        <SwitchRow
          id="set-whatsapp-recaps"
          label={itr(lang, "whatsappRecapsLabel")}
          checked={settings.whatsappRecaps ?? false}
          onChange={(enabled) => void change({ whatsappRecaps: enabled })}
        />
      </SettingGroup>
      )}

      {shows("nudges") && (
      <SettingGroup title={itr(lang, "nudgesTitle")} hint={itr(lang, "nudgesHint")}>
        <SwitchRow
          id="set-automatic-preparation"
          label={itr(lang, "nudgesEnabledLabel")}
          note={nudgeLine}
          live
          checked={settings.automaticPreparation ?? false}
          onChange={(enabled) => void change({ automaticPreparation: enabled })}
        />
      </SettingGroup>
      )}
    </div>
  );
};
