import React, { useState } from "react";
import { openExternalUrl, type OutlookStatusPayload, type TelegramStatusPayload } from "../api";
import { useT } from "../i18n";

export interface ConnectorsSectionProps {
  telegram: TelegramStatusPayload | null;
  telegramRecaps: boolean;
  onToggleTelegramRecaps: (enabled: boolean) => void;
  onSaveTelegramToken: (value: string) => Promise<void>;
  onClearTelegramToken: () => Promise<void>;
  onAllowTelegramChat: (chatId: number) => Promise<void>;
  onRemoveTelegramChat: (chatId: number) => Promise<void>;
  outlook: OutlookStatusPayload | null;
  onSaveOutlookClientId: (value: string) => Promise<void>;
  onClearOutlookClientId: () => Promise<void>;
  onStartOutlookSignIn: () => Promise<void>;
  onDisconnectOutlook: () => Promise<void>;
  onRefreshOutlook: () => Promise<void>;
}

/**
 * Telegram channel and read-only Outlook (Microsoft Graph) connector controls inside Settings.
 * Outlook comes in addition to Computer Use; every action remains visible at rest.
 */
export const ConnectorsSection: React.FC<ConnectorsSectionProps> = ({
  telegram,
  telegramRecaps,
  onToggleTelegramRecaps,
  onSaveTelegramToken,
  onClearTelegramToken,
  onAllowTelegramChat,
  onRemoveTelegramChat,
  outlook,
  onSaveOutlookClientId,
  onClearOutlookClientId,
  onStartOutlookSignIn,
  onDisconnectOutlook,
  onRefreshOutlook,
}) => {
  const t = useT();
  const [telegramToken, setTelegramToken] = useState("");
  const [telegramBusy, setTelegramBusy] = useState(false);
  const [telegramMessage, setTelegramMessage] = useState("");

  const [outlookClientId, setOutlookClientId] = useState("");
  const [outlookBusy, setOutlookBusy] = useState(false);
  const [outlookMessage, setOutlookMessage] = useState("");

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

  const telegramStatusLine = telegram?.connected
    ? t("telegramStatusConnected", { name: telegram.bot?.name || "bot" })
    : telegram?.tokenSaved
      ? t("telegramStatusUnreachable")
      : t("telegramStatusDisconnected");

  const outlookStatusLine = outlook?.connected
    ? t("outlookStatusConnected")
    : outlook?.signingIn
      ? t("outlookStatusSigningIn")
      : outlook?.clientIdSaved
        ? t("outlookStatusReady")
        : t("outlookStatusNotConfigured");

  const allowedChats = telegram?.chats ?? [];
  const unknownChats = telegram?.unknown ?? [];

  return (
    <>
      <section className="panel-section" aria-labelledby="set-telegram-title">
        <h3 id="set-telegram-title">{t("telegramSection")}</h3>
        <p className="field-hint">
          <strong className={telegram?.connected ? "t-completed" : "t-idle"}>{telegramStatusLine}</strong>
          {telegram?.tokenFromEnv ? ` (${t("telegramEnvHint")})` : ""}
        </p>

        <div className="form-row">
          <label htmlFor="set-telegram-token">{t("telegramTokenLabel")}</label>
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
                  await onSaveTelegramToken(telegramToken.trim());
                  setTelegramToken("");
                }, t("telegramTokenSaved"));
              }
            }}
          />
        </div>

        <div className="cua-actions">
          <button
            type="button"
            className="btn btn-sm"
            disabled={telegramBusy || telegramToken.trim().length === 0}
            onClick={() =>
              void runTelegram(async () => {
                await onSaveTelegramToken(telegramToken.trim());
                setTelegramToken("");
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
              onClick={() => void runTelegram(onClearTelegramToken, t("telegramTokenCleared"))}
            >
              {t("telegramTokenClear")}
            </button>
          )}
        </div>

        <label className="check">
          <input
            id="set-telegram-recaps"
            type="checkbox"
            checked={telegramRecaps}
            onChange={(event) => onToggleTelegramRecaps(event.target.checked)}
          />
          <span>{t("telegramRecapsLabel")}</span>
        </label>
        <p className="field-hint">{t("telegramHint")}</p>

        {allowedChats.length === 0 ? (
          <p className="field-hint">{t("telegramChatsEmpty")}</p>
        ) : (
          <ul className="memory-facts" aria-label={t("telegramChatsLabel")}>
            {allowedChats.map((chatId) => (
              <li key={chatId} className="memory-fact">
                <span className="memory-fact-text">{String(chatId)}</span>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={telegramBusy}
                  onClick={() =>
                    void runTelegram(() => onRemoveTelegramChat(chatId), t("telegramChatUpdated"))
                  }
                >
                  {t("telegramChatRemove")}
                </button>
              </li>
            ))}
          </ul>
        )}

        {unknownChats.length > 0 && (
          <>
            <p className="field-hint">{t("telegramUnknownLabel")}</p>
            <ul className="memory-facts" aria-label={t("telegramUnknownLabel")}>
              {unknownChats.map((chat) => (
                <li key={chat.id} className="memory-fact">
                  <span className="memory-fact-text">
                    {chat.name ? `${chat.name} (${chat.id})` : String(chat.id)}
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={telegramBusy}
                    onClick={() =>
                      void runTelegram(() => onAllowTelegramChat(chat.id), t("telegramChatUpdated"))
                    }
                  >
                    {t("telegramChatAllow")}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}

        {telegram?.lastError && <p className="field-hint">{telegram.lastError}</p>}
        {telegramMessage && (
          <p className="field-hint" role="status">
            {telegramMessage}
          </p>
        )}
      </section>

      <section className="panel-section" aria-labelledby="set-outlook-title">
        <h3 id="set-outlook-title">{t("outlookSection")}</h3>
        <p className="field-hint">{t("outlookHint")}</p>
        <p className="field-hint">
          <strong className={outlook?.connected ? "t-completed" : "t-idle"}>{outlookStatusLine}</strong>
          {outlook?.clientIdFromEnv ? ` (${t("outlookEnvHint")})` : ""}
        </p>

        <div className="form-row">
          <label htmlFor="set-outlook-client-id">{t("outlookClientIdLabel")}</label>
          <input
            id="set-outlook-client-id"
            className="field"
            type="text"
            autoComplete="off"
            spellCheck={false}
            value={outlookClientId}
            placeholder={
              outlook?.clientIdSaved
                ? t("outlookClientIdSavedPlaceholder")
                : t("outlookClientIdPlaceholder")
            }
            onChange={(event) => setOutlookClientId(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && outlookClientId.trim()) {
                event.preventDefault();
                void runOutlook(async () => {
                  await onSaveOutlookClientId(outlookClientId.trim());
                  setOutlookClientId("");
                }, t("outlookClientIdSaved"));
              }
            }}
          />
        </div>

        <div className="cua-actions">
          <button
            type="button"
            className="btn btn-sm"
            disabled={outlookBusy || outlookClientId.trim().length === 0}
            onClick={() =>
              void runOutlook(async () => {
                await onSaveOutlookClientId(outlookClientId.trim());
                setOutlookClientId("");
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
              onClick={() => void runOutlook(onClearOutlookClientId, t("outlookClientIdCleared"))}
            >
              {t("outlookClientIdClear")}
            </button>
          )}
          {!outlook?.connected && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={outlookBusy || !outlook?.clientIdSaved}
              onClick={() => void runOutlook(onStartOutlookSignIn, "")}
            >
              {t("outlookSignIn")}
            </button>
          )}
          {outlook?.signingIn && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={outlookBusy}
              onClick={() => void runOutlook(onRefreshOutlook, "")}
            >
              {t("outlookRefresh")}
            </button>
          )}
          {(outlook?.connected || outlook?.signingIn) && (
            <button
              type="button"
              className="btn btn-sm btn-danger"
              disabled={outlookBusy}
              onClick={() => void runOutlook(onDisconnectOutlook, t("outlookDisconnected"))}
            >
              {t("outlookDisconnect")}
            </button>
          )}
        </div>

        {outlook?.devicePrompt && (
          <div className="connector-device-box">
            <p className="field-hint">{t("outlookDeviceHint")}</p>
            <div className="connector-code">{outlook.devicePrompt.userCode}</div>
            <div className="cua-actions">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => openExternalUrl(outlook.devicePrompt!.verificationUri)}
              >
                {t("outlookOpenVerify")}
              </button>
              <span className="field-hint">{outlook.devicePrompt.verificationUri}</span>
            </div>
          </div>
        )}

        <details className="connector-guide">
          <summary>{t("outlookGuideTitle")}</summary>
          <ol>
            <li>{t("outlookGuideStep1")}</li>
            <li>{t("outlookGuideStep2")}</li>
            <li>{t("outlookGuideStep3")}</li>
            <li>{t("outlookGuideStep4")}</li>
          </ol>
        </details>

        {outlook?.lastError && <p className="field-hint">{outlook.lastError}</p>}
        {outlookMessage && (
          <p className="field-hint" role="status">
            {outlookMessage}
          </p>
        )}
      </section>
    </>
  );
};
