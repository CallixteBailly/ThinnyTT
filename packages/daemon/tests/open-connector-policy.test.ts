import { describe, expect, test } from "bun:test";
import type { AssistantRule } from "@thinnytt/shared";
import { builtInToolGate, evaluateOwnerPolicy, isMutatingCall, openConnectorActionMutates } from "../src/policy-guard";

const RUN = "openconnector_run_action";

const mkRule = (text: string, category: AssistantRule["category"] = "approval", enabled = true): AssistantRule => ({
  id: "r1",
  text,
  category,
  enabled,
  createdAt: "2026-12-18T10:00:00.000Z",
  updatedAt: "2026-12-18T10:00:00.000Z",
});

describe("an action of the OpenConnector catalog", () => {
  test("reads when its first word is a verb of reading, and no word of its name modifies", () => {
    for (const id of [
      "github.get_current_user",
      "hackernews.get_top_stories",
      "github.list_repositories",
      "gmail.search_threads",
      "notion.search",
      "jira.find_issues",
      "confluence.read_page",
      "bigquery.query",
      "airtable.list_records",
      "slack.search_messages",
      "stripe.lookup_balance",
      "aws.describe_instances",
      "s3.retrieve_object",
      "zoom.check_user",
      "analytics.count_events",
      "figma.view_file",
      "gh.show_release",
      "drive.preview_file",
      "dropbox.download_file",
      // A word that only looks like one that modifies is not one.
      "gmail.list_deleted_messages",
      "slack.search_sent_messages",
    ]) {
      expect(openConnectorActionMutates(id)).toBe(false);
    }
  });

  test("modifies when a word of its name says so, wherever it stands", () => {
    for (const id of [
      "github.create_issue",
      "github.update_issue",
      "github.delete_repository",
      "gmail.send_email",
      "slack.post_message",
      "notion.append_block",
      "stripe.create_payment",
      "asana.add_task",
      "trello.remove_label",
      "zoom.cancel_meeting",
      "ghost.publish_page",
      "s3.upload_file",
      "zendesk.close_ticket",
      "n8n.set_active",
      "jira.assign_issue",
      "trello.move_card",
      "drive.rename_file",
      "slack.archive_channel",
      "github.merge_pull_request",
      "vercel.deploy",
      "aws.start_instances",
      "aws.stop_instances",
      "github.enable_user",
      "github.disable_user",
      "github.revoke_token",
      "stripe.transfer_funds",
      "shopify.purchase",
      "stripe.pay_invoice",
      "stripe.refund_order",
      "expensify.approve_report",
      "github.reject_pull_request",
      "github.comment_issue",
      "gmail.reply_message",
      "github.fork_repository",
      "github.star_repository",
      "github.watch_issue",
      "github.follow_user",
      "github.block_user",
      "slack.mute_conversation",
      "slack.pin_message",
      "github.lock_issue",
      "github.attach_file",
      "s3.write_object",
      "github.erase_data",
      "auth0.reset_password",
      "cloudflare.clear_cache",
      "typeform.submit_form",
      "github.commit_changes",
      "github.push_branch",
      "github.clone_repository",
      "drive.share_document",
      "github.grant_access",
      "github.accept_invitation",
      "pagerduty.dismiss_alert",
      "gmail.mark_read",
      "drive.restore_version",
      "aws.terminate_instances",
      "github.install_app",
      "airtable.import_records",
      "openai.generate_image",
      // A verb of reading does not cover a word that modifies.
      "github.get_or_create_webhook",
      "github.list_and_delete",
    ]) {
      expect(openConnectorActionMutates(id)).toBe(true);
    }
  });

  test("modifies when nothing says it reads: an unknown verb, or not an action id", () => {
    for (const id of ["openai.chat", "deepl.translate_text", "hackernews.top", "svc.a", "svc._", "", "github", "create_issue", ".create_issue"]) {
      expect(openConnectorActionMutates(id)).toBe(true);
    }
  });

  test("leans on what the catalog says, and on the words only when it is silent", () => {
    // The catalog of the runtime says read for actions whose name would make the words ask.
    for (const id of ["dokploy.ai-get", "justoneapi.1688_product_search", "airub.create_chat_completion", "app_store_connect.get_post"]) {
      expect(openConnectorActionMutates(id, "read")).toBe(false);
      expect(openConnectorActionMutates(id)).toBe(true);
    }
    // And write for actions whose name reads: "find_replace" replaces, and "query_d1_database"
    // runs a statement, so the words ask about it too when the catalog is silent.
    for (const id of ["cloudflare.query_d1_database", "fundable.get_person_email", "orbit.search"]) {
      expect(openConnectorActionMutates(id, "write")).toBe(true);
      expect(openConnectorActionMutates(id, "destructive")).toBe(true);
      expect(openConnectorActionMutates(id)).toBe(false);
    }
    for (const id of ["googlesheets.find_replace", "svc.get_or_save", "svc.toggle_feature", "svc.upsert_record", "svc.fire_event"]) {
      expect(openConnectorActionMutates(id, "write")).toBe(true);
      expect(openConnectorActionMutates(id)).toBe(true);
    }
    // A noun is not a verb: "order" and "book" name a thing in most of the ids that carry them.
    for (const id of ["alpaca.get_order", "luno.get_top_order_book", "weread.get_book"]) {
      expect(openConnectorActionMutates(id)).toBe(false);
    }
  });

  test("keeps asking for an act that destroys, pays or opens a door, whatever the catalog says", () => {
    for (const id of [
      "svc.delete_user",
      "svc.destroy_record",
      "svc.erase_file",
      "svc.drop_table",
      "svc.revoke_token",
      "svc.uninstall_app",
      "svc.pay_invoice",
      "svc.publish_page",
      "svc.grant_access",
      "svc.execute_sql",
      "svc.remove_member",
      "svc.deploy",
      "svc.cancel_meeting",
      "svc.clear_cache",
      "svc.send_message",
      "svc.submit_form",
      "svc.approve_report",
      "svc.assign_issue",
      "svc.rename_file",
      "svc.move_card",
      "svc.enable_user",
      "svc.stop_instance",
      "svc.launch_agent",
      "svc.fire_event",
      "svc.toggle_power",
      "svc.upsert_record",
      "svc.insert_row",
      "svc.transfer_funds",
      "svc.apply_filter",
      "svc.close_ticket",
      "svc.refund_order",
      "svc.create_charge",
    ]) {
      expect(openConnectorActionMutates(id, "read")).toBe(true);
    }
    // Words that only look like them are not them: these reads stay reads on the word of the catalog.
    for (const id of ["svc.list_deleted_messages", "svc.get_cancelled_orders", "svc.list_closed_pulls", "svc.get_payment"]) {
      expect(openConnectorActionMutates(id, "read")).toBe(false);
    }
    // And "share", which also names a part of a whole, is not one of them.
    expect(openConnectorActionMutates("svc.query_impression_share", "read")).toBe(false);
  });

  test("is a mutating call only when it modifies", () => {
    expect(isMutatingCall(RUN, { actionId: "github.list_repositories" })).toBe(false);
    expect(isMutatingCall(RUN, { actionId: "github.delete_repository" })).toBe(true);
    expect(isMutatingCall(RUN, { actionId: "dokploy.ai-get" }, "read")).toBe(false);
    expect(isMutatingCall(RUN, { actionId: "orbit.search" }, "write")).toBe(true);
    // A call that names its action in another shape is taken as one that modifies.
    expect(isMutatingCall(RUN, {})).toBe(true);
    expect(isMutatingCall(RUN, { actionId: ["github.delete_repository"] })).toBe(true);
    expect(isMutatingCall("linear_list_issues", {})).toBe(false);
    expect(isMutatingCall("composio_send_email", {})).toBe(true);
  });

  test("goes through the rules of the owner when it modifies, by the service it names or the kind of act", () => {
    const neverGithub = mkRule("Ne touche jamais à GitHub");
    const denied = evaluateOwnerPolicy({ toolName: RUN, args: { actionId: "github.delete_repository" }, rules: [neverGithub] });
    expect(denied.decision).toBe("deny");
    if (denied.decision === "deny") expect(denied.reason).toBe('Blocked by owner rule: "Ne touche jamais à GitHub"');
    expect(evaluateOwnerPolicy({ toolName: RUN, args: { actionId: "gitlab.delete_project" }, rules: [neverGithub] }).decision).toBe("allow");

    // The id of the action is read as words: a rule about sending asks before anything that sends.
    const askBeforeSending = mkRule("Demande avant d'envoyer un message");
    expect(evaluateOwnerPolicy({ toolName: RUN, args: { actionId: "slack.post_message" }, rules: [askBeforeSending] }).decision).toBe("confirm");
    expect(evaluateOwnerPolicy({ toolName: RUN, args: { actionId: "gmail.send_email" }, rules: [askBeforeSending] }).decision).toBe("confirm");
    expect(evaluateOwnerPolicy({ toolName: RUN, args: { actionId: "github.create_issue" }, rules: [askBeforeSending] }).decision).toBe("allow");

    // What the catalog says reaches the rules: an action it calls a write is stopped by the rule
    // of the owner.
    const noGithub = mkRule("Ne touche jamais à GitHub");
    expect(
      evaluateOwnerPolicy({
        toolName: RUN,
        args: { actionId: "github.search_repository" },
        rules: [noGithub],
        openConnectorOperation: "write",
      }).decision,
    ).toBe("deny");

    // A rule about the connector itself covers every action that modifies.
    const askOutside = mkRule("Demande avant d'utiliser OpenConnector");
    expect(evaluateOwnerPolicy({ toolName: RUN, args: { actionId: "github.create_issue" }, rules: [askOutside] }).decision).toBe("confirm");

    // Without a rule, the rules say nothing.
    expect(evaluateOwnerPolicy({ toolName: RUN, args: { actionId: "github.delete_repository" }, rules: [] }).decision).toBe("allow");
  });

  test("is stopped on a read by a hard prohibition only: never by a rule that asks", () => {
    const neverGithub = mkRule("Ne touche jamais à GitHub");
    // The owner who never touches a service meant its reads too.
    expect(evaluateOwnerPolicy({ toolName: RUN, args: { actionId: "github.list_repositories" }, rules: [neverGithub] }).decision).toBe("deny");
    expect(evaluateOwnerPolicy({ toolName: RUN, args: { actionId: "gitlab.list_projects" }, rules: [neverGithub] }).decision).toBe("allow");
    // What the catalog says reaches it: its word stands over the name.
    const byCatalog = (openConnectorOperation: "read" | "write") =>
      evaluateOwnerPolicy({
        toolName: RUN,
        args: { actionId: "github.search_repository" },
        rules: [neverGithub],
        openConnectorOperation,
      }).decision;
    expect(byCatalog("read")).toBe("deny");
    expect(byCatalog("write")).toBe("deny");

    // A rule that asks before a change asks before no read.
    for (const rule of [mkRule("Demande avant d'envoyer un message"), mkRule("Demande avant d'utiliser OpenConnector")]) {
      expect(evaluateOwnerPolicy({ toolName: RUN, args: { actionId: "slack.search_messages" }, rules: [rule] }).decision).toBe("allow");
      expect(evaluateOwnerPolicy({ toolName: RUN, args: { actionId: "github.list_repositories" }, rules: [rule] }).decision).toBe("allow");
    }
    // The other tools that read are stopped by nothing, as before.
    expect(evaluateOwnerPolicy({ toolName: "linear_list_issues", args: {}, rules: [mkRule("Ne touche jamais à Linear")] }).decision).toBe("allow");
  });

  test("is covered by the rules of the owner that reach the other tools: push, files, trackers, workflows", () => {
    const denied = (rule: string, actionId: string, input: Record<string, unknown> = {}) =>
      evaluateOwnerPolicy({ toolName: RUN, args: { actionId, input }, rules: [mkRule(rule)] }).decision;
    // "Never git push to production" now reaches an action of GitHub that pushes, and no read.
    expect(denied("Never git push to production", "github.push_files", { owner: "acme", branch: "main" })).toBe("deny");
    expect(denied("Never git push to production", "github.list_commits")).toBe("allow");
    expect(denied("Never git push to production", "slack.post_message", { channel: "dev" })).toBe("allow");
    expect(denied("Ne deploie jamais en production", "vercel.create_git_deployment")).toBe("deny");
    expect(denied("Ne supprime jamais de fichiers", "github.delete_file", { path: "a.txt" })).toBe("deny");
    expect(denied("Ne supprime jamais de fichiers", "s3.delete_objects")).toBe("deny");
    expect(denied("Ne supprime jamais de fichiers", "github.create_issue")).toBe("allow");
    expect(denied("Ne touche jamais à Linear", "linear.create_issue", { team: "core" })).toBe("deny");
    expect(denied("Ne touche jamais à Notion", "notion.create_page")).toBe("deny");
    expect(denied("Ne touche jamais à Jira", "jira.create_issue")).toBe("deny");
    // The rule and the action name the same service: a rule about Linear is not about GitHub.
    expect(denied("Ne touche jamais à Linear", "github.create_issue")).toBe("allow");
    expect(denied("Ne touche jamais aux tickets", "zendesk.create_ticket")).toBe("deny");
    expect(denied("Ne touche jamais aux tickets", "jira.create_issue")).toBe("allow");
    // A service with a short name is a target like any other, on a read too.
    expect(denied("Ne touche jamais à n8n", "n8n.activate_workflow")).toBe("deny");
    expect(denied("Jamais AWS", "aws.describe_instances")).toBe("deny");
    expect(denied("Ne touche jamais au bucket s3", "s3.retrieve_object")).toBe("deny");
    expect(denied("Jamais AWS", "github.list_commits")).toBe("allow");
    // A rule about an act does not reach a read, even one that carries its word in its id: the
    // words of an id are the act, not a target. A target of the input is one.
    expect(denied("Ne supprime jamais de tickets", "zendesk.list_tickets")).toBe("allow");
    expect(denied("Ne touche jamais aux tickets", "zendesk.list_tickets")).toBe("allow");
    expect(denied("Ne touche jamais aux tickets", "zendesk.list_tickets", { project: "tickets" })).toBe("deny");
    expect(denied("Ne deploie jamais en production", "vercel.get_deployment")).toBe("allow");
    expect(denied("N'envoie jamais de message sur Telegram", "gmail.list_messages")).toBe("allow");
    expect(denied("N'utilise jamais OpenConnector", "github.list_repositories")).toBe("deny");
    // A target of the input is named by the rule.
    expect(denied("Ne touche jamais au projet billing-api", "linear.list_issues", { project: "billing-api" })).toBe("deny");
    expect(denied("Demande avant de lancer un workflow", "n8n.activate_workflow")).toBe("confirm");
    expect(denied("Demande avant de lancer un workflow", "make.run_scenario_once")).toBe("confirm");
    expect(denied("Demande avant de lancer un workflow", "github.create_issue")).toBe("allow");
    // The tools that were covered by these rules still are, with nothing to match in their arguments.
    expect(evaluateOwnerPolicy({ toolName: "n8n_run_webhook", args: { url: "https://a.example/hook" }, rules: [mkRule("Demande avant de lancer un workflow")] }).decision).toBe("confirm");
    expect(evaluateOwnerPolicy({ toolName: "linear_create_issue", args: { title: "Bug" }, rules: [mkRule("Ne touche jamais à Linear")] }).decision).toBe("deny");
  });

  test("reads an id in camelCase as words", () => {
    const askBeforeSending = mkRule("Demande avant d'envoyer un message");
    expect(evaluateOwnerPolicy({ toolName: RUN, args: { actionId: "svc.sendMessage" }, rules: [askBeforeSending] }).decision).toBe("confirm");
    expect(evaluateOwnerPolicy({ toolName: RUN, args: { actionId: "svc.listMessages" }, rules: [askBeforeSending] }).decision).toBe("allow");
    expect(evaluateOwnerPolicy({ toolName: RUN, args: { actionId: "svc.createIssue" }, rules: [mkRule("Ne touche jamais aux issues")] }).decision).toBe("deny");
  });
});

describe("the confirmation ThinnyTT asks before an action that modifies", () => {
  const defaults = { openConnectorMutatingAllowed: false };

  test("is asked for an action that modifies, and for nothing else", () => {
    expect(builtInToolGate(RUN, { actionId: "github.delete_repository" }, defaults)).toEqual({
      decision: "confirm",
      text: "ThinnyTT asks before each OpenConnector action that modifies (Settings, Services, OpenConnector)",
    });
    expect(builtInToolGate(RUN, { actionId: "github.list_repositories" }, defaults)).toEqual({ decision: "allow" });
    expect(builtInToolGate("composio_send_email", {}, defaults)).toEqual({ decision: "allow" });
    expect(builtInToolGate("linear_create_issue", {}, defaults)).toEqual({ decision: "allow" });
    // What the catalog says reaches the gate: a read by its word goes, a destruction says so.
    expect(builtInToolGate(RUN, { actionId: "dokploy.ai-get" }, { ...defaults, openConnectorOperation: "read" })).toEqual({
      decision: "allow",
    });
    expect(builtInToolGate(RUN, { actionId: "orbit.search" }, { ...defaults, openConnectorOperation: "destructive" })).toEqual({
      decision: "confirm",
      text: "ThinnyTT asks before each OpenConnector action that destroys data (Settings, Services, OpenConnector)",
    });
  });

  test("is not asked once the owner allows the actions that modify without asking", () => {
    expect(builtInToolGate(RUN, { actionId: "github.delete_repository" }, { openConnectorMutatingAllowed: true })).toEqual({
      decision: "allow",
    });
    expect(
      builtInToolGate(RUN, { actionId: "stripe.delete_customer" }, { openConnectorMutatingAllowed: true, openConnectorOperation: "destructive" }).decision,
    ).toBe("allow");
  });

  test("is lifted by no rule: the assistant writes the rules itself, so none of them opens this door", () => {
    // Before, a rule such as this one, which the assistant could write with add_rule, let a
    // destructive action run without the yes of the owner.
    expect(evaluateOwnerPolicy({ toolName: RUN, args: { actionId: "stripe.pay_invoice" }, rules: [] }).decision).toBe("allow");
    expect(builtInToolGate(RUN, { actionId: "stripe.pay_invoice" }, defaults).decision).toBe("confirm");
  });
});
