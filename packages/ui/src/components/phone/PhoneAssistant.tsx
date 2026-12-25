import React from "react";
import {
  DEFAULT_ASSISTANT_NAME,
  type ApprovalRequest,
  type AssistantMessage,
  type AssistantMission,
  type PendingProposal,
  type SlimeStatePayload,
  type ThinnySettings,
} from "@thinnytt/shared";
import type { ResumeMissionOptions } from "../../api";
import { AssistantThread } from "../AssistantThread";
import { FollowUpComposer } from "../chat/FollowUpComposer";

/**
 * The tab Assistant of the console of a phone: the thread of the assistant, scrolled to its last
 * message, with its proposal and its cards of approval drawn as the console draws them, and the
 * composer of the session page under it. An order typed there goes to the assistant, the same way
 * the bands of the Mac send one.
 */

export interface PhoneAssistantProps {
  settings: ThinnySettings;
  slimeState: SlimeStatePayload;
  messages: AssistantMessage[];
  missions: AssistantMission[];
  approvals: ApprovalRequest[];
  sending: boolean;
  resumingMissions: Record<string, boolean>;
  pendingProposal: PendingProposal | null;
  /** An order typed in the composer, sent the way the console sends one. */
  onSend: (text: string, source: "voice" | "text") => Promise<void>;
  onDecideProposal: (proposalId: string, accepted: boolean) => Promise<void>;
  onResolveApproval: (approvalId: string, decision: "allow" | "deny") => Promise<void>;
  onStopMission: (missionId: string) => Promise<void>;
  onResumeMission: (missionId: string, opts?: ResumeMissionOptions) => Promise<void>;
  onUpdateSettings: (patch: Partial<ThinnySettings>) => Promise<void>;
  onOpenSession: (sessionId: string) => void;
}

export const PhoneAssistant: React.FC<PhoneAssistantProps> = ({
  settings,
  slimeState,
  messages,
  missions,
  approvals,
  sending,
  resumingMissions,
  pendingProposal,
  onSend,
  onDecideProposal,
  onResolveApproval,
  onStopMission,
  onResumeMission,
  onUpdateSettings,
  onOpenSession,
}) => {
  const assistantName = settings.assistantName || DEFAULT_ASSISTANT_NAME;
  return (
    <div className="phone-assistant">
      <div className="phone-assistant-thread">
        <AssistantThread
          slimeState={slimeState}
          settings={settings}
          messages={messages}
          missions={missions}
          approvals={approvals}
          sending={sending}
          resumingMissions={resumingMissions}
          onSendMessage={onSend}
          onStopMission={onStopMission}
          onResumeMission={onResumeMission}
          onResolveApproval={onResolveApproval}
          onUpdateSettings={onUpdateSettings}
          // The settings are one way on the phone: the button of the head of the shell. The one
          // the thread repeats is drawn away by the sheet (phone.css).
          onOpenSettings={() => undefined}
          onSelectSession={onOpenSession}
          pendingProposal={pendingProposal}
          onDecideProposal={onDecideProposal}
        />
      </div>
      {/* The composer of the session page: it grows with the order and sends on Enter. */}
      <FollowUpComposer
        agentName={assistantName}
        running={false}
        sending={sending}
        onSend={(text) => onSend(text, "text")}
        // The assistant has no turn of its own to interrupt: nothing stands behind this way back.
        onCancel={() => undefined}
      />
    </div>
  );
};
