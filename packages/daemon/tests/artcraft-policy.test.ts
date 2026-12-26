import { describe, expect, test } from "bun:test";
import {
  ARTCRAFT_CALL_TOOL,
  ARTCRAFT_DESTRUCTIVE_TEXT,
  ARTCRAFT_GATE_TEXT,
  OPEN_CONNECTOR_DESTRUCTIVE_TEXT,
  type AssistantRule,
  type CraftOperation,
} from "@thinnytt/shared";
import {
  artcraftCallOf,
  builtInToolGate,
  craftToolOperation,
  evaluateOwnerPolicy,
  isCatalogRunTool,
  isMutatingCall,
  OPEN_CONNECTOR_RUN_TOOL,
} from "../src/policy-guard";

const CALL = ARTCRAFT_CALL_TOOL;

const mkRule = (text: string, category: AssistantRule["category"] = "approval", enabled = true): AssistantRule => ({
  id: "r1",
  text,
  category,
  enabled,
  createdAt: "2026-12-26T10:00:00.000Z",
  updatedAt: "2026-12-26T10:00:00.000Z",
});

/** A call of ArtCraft as the model writes it: the app, its tool, the input, and the folder when it names one. */
function call(app: string, tool: string, args: Record<string, unknown> = {}, root?: string): Record<string, unknown> {
  return root === undefined ? { app, tool, arguments: args } : { app, tool, root, arguments: args };
}

/** What a helper publishes of a tool: the two hints, each absent when the helper says nothing. */
type Hint = { readOnlyHint?: boolean; destructiveHint?: boolean } | null;

/**
 * Tools met on the eighteen real helpers on 2026-12-26, with their annotation and whether their
 * schema takes a path. The expected class is what each does, read on its description: these
 * lines are the measure the rule of the name was cut on.
 */
const MET: Array<[app: string, name: string, hint: Hint, takesPath: boolean, expected: CraftOperation]> = [
  // The annotation says, and it is right.
  ["photocraft", "render_preview", { readOnlyHint: true, destructiveHint: false }, false, "read"],
  ["photocraft", "doc_inspect", { readOnlyHint: true, destructiveHint: false }, false, "read"],
  ["photocraft", "doc_save", { readOnlyHint: false, destructiveHint: true }, false, "write"],
  ["photocraft", "doc_replace_smart_object", { readOnlyHint: false, destructiveHint: true }, true, "destructive"],
  ["vectorcraft", "list_commands", { readOnlyHint: true, destructiveHint: false }, false, "read"],
  ["vectorcraft", "press_key", { readOnlyHint: false, destructiveHint: true }, false, "write"],
  ["pdfcraft", "doc_info", { readOnlyHint: true, destructiveHint: false }, false, "read"],
  ["pdfcraft", "tool_call", { readOnlyHint: false, destructiveHint: true }, false, "write"],
  ["pdfcraft", "page_delete", { readOnlyHint: false, destructiveHint: true }, false, "destructive"],
  ["anicraft", "anicraft_render", { readOnlyHint: true }, false, "read"],
  ["anicraft", "anicraft_run", { readOnlyHint: false, destructiveHint: true }, false, "write"],
  ["deckcraft", "render_slide", { readOnlyHint: true }, false, "read"],
  ["deckcraft", "save_presentation", { readOnlyHint: false }, true, "write"],
  ["wordcraft", "get_text", { readOnlyHint: true }, false, "read"],
  ["lightcraft", "query_photos", { readOnlyHint: true }, false, "read"],
  ["craft-anything", "core_journal_read", { readOnlyHint: true }, false, "read"],
  ["craft-anything", "core_brief_write", { readOnlyHint: false }, false, "write"],
  ["effectcraft", "get_property", { readOnlyHint: true }, true, "read"],
  ["figcraft", "compare_design", { readOnlyHint: true }, true, "read"],
  // The annotation corrects the name: PdfCraft measures by adding an annotation to the document.
  ["pdfcraft", "measure_distance", { readOnlyHint: false, destructiveHint: false }, false, "write"],
  // The annotation is wrong once, in the wrong direction: GridCraft declares a read where it saves a file.
  ["gridcraft", "screenshot", { readOnlyHint: true }, true, "write"],
  ["gridcraft", "get_cell", { readOnlyHint: true }, false, "read"],
  // Five apps publish no annotation: the name decides, and what is not surely a read modifies.
  ["cadcraft", "list_commands", null, false, "read"],
  ["cadcraft", "execute", null, false, "write"],
  ["cadcraft", "render", null, true, "write"],
  ["soundcraft", "parity", null, false, "read"],
  ["soundcraft", "screenshot", null, true, "write"],
  ["stencilcraft", "machine_capabilities", null, false, "read"],
  ["stencilcraft", "production_mats", null, false, "write"],
  ["stencilcraft", "tile_preview", null, true, "write"],
  ["stencilcraft", "path_delete_nodes", null, false, "destructive"],
  ["texturecraft", "viewport_render", null, false, "read"],
];

describe("a tool of ArtCraft: what the helper says, then what its name says", () => {
  test("reads when its annotation says so, and modifies when it says the opposite", () => {
    expect(craftToolOperation("doc.list_pages", { readOnlyHint: true, destructiveHint: false })).toBe("read");
    expect(craftToolOperation("doc.list_pages", { readOnlyHint: true })).toBe("read");
    expect(craftToolOperation("doc_open", { readOnlyHint: false })).toBe("write");
    expect(craftToolOperation("doc_new", { readOnlyHint: false, destructiveHint: false })).toBe("write");
    expect(craftToolOperation("doc_save", { readOnlyHint: false, destructiveHint: true })).toBe("write");
    expect(craftToolOperation("page_delete", { readOnlyHint: false, destructiveHint: true })).toBe("destructive");
    // A hint of destruction never makes a read, and wins over a hint of read.
    expect(craftToolOperation("page_delete", { readOnlyHint: true, destructiveHint: true })).toBe("destructive");
    // An annotation that says nothing leaves the name to decide.
    expect(craftToolOperation("list_commands", {})).toBe("read");
    expect(craftToolOperation("save_document", {})).toBe("write");
  });

  test("a name that produces a file modifies when a path is given, whatever the annotation says", () => {
    for (const name of ["render", "screenshot", "tile_preview", "render_preview", "export_preview"]) {
      expect(craftToolOperation(name, null, true), name).toBe("write");
      expect(craftToolOperation(name, { readOnlyHint: true }, true), name).toBe("write");
    }
    // Without a path the image comes back and nothing is written.
    expect(craftToolOperation("render", null, false)).toBe("read");
    expect(craftToolOperation("render_preview", { readOnlyHint: true }, false)).toBe("read");
    // A path changes nothing for a name that produces no file: it reads the file it is given.
    expect(craftToolOperation("get_property", { readOnlyHint: true }, true)).toBe("read");
    expect(craftToolOperation("text_find", null, true)).toBe("read");
  });

  test("without an annotation the name decides, and what is not surely a read modifies", () => {
    for (const name of [
      "list_commands",
      "command_list",
      "inspect_drawing",
      "query_entities",
      "find_text",
      "session_inspect",
      "ui_inspect",
      "view_screenshot",
      "parity",
      "doc_summary",
      "machines_list",
      "machine_capabilities",
      "templates_list",
      "measure_distance",
    ]) {
      expect(craftToolOperation(name), name).toBe("read");
    }
    for (const name of [
      "save_document",
      "new_drawing",
      "open",
      "execute",
      "command_run",
      "command_line",
      "batch",
      "tool_call",
      "script",
      "ui_input",
      "key",
      "select_all",
      "production_mats",
      // A name that is surely no verb of reading asks too, even where it only lists.
      "agent_folders",
      "text_fonts",
      "group_members",
      "snap_point",
    ]) {
      expect(craftToolOperation(name), name).toBe("write");
    }
    // A word that modifies anywhere in the name wins over a verb of reading.
    for (const name of ["get_or_create", "list_and_save", "query_then_export", "inspect_and_open"]) {
      expect(craftToolOperation(name), name).toBe("write");
    }
  });

  test("says destructive only on a name that destroys: the hint alone does not make it so", () => {
    for (const name of ["path_delete_nodes", "objects_remove", "guide_clear", "clipboard_cut", "page_replace", "form_reset", "find_replace"]) {
      expect(craftToolOperation(name), name).toBe("destructive");
    }
    // Five apps mark almost every write as destructive: undo and a key pressed destroy nothing.
    const marked: Array<[string, Hint]> = [
      ["undo", { readOnlyHint: false, destructiveHint: true }],
      ["redo", { readOnlyHint: false, destructiveHint: true }],
      ["press_key", { readOnlyHint: false, destructiveHint: true }],
      ["agent_folders", { readOnlyHint: false, destructiveHint: true }],
      ["doc_close", { readOnlyHint: false, destructiveHint: true }],
      ["jobs_cancel", { readOnlyHint: false, destructiveHint: true }],
    ];
    for (const [name, hint] of marked) expect(craftToolOperation(name, hint), name).toBe("write");
  });

  test("the names met on the eighteen helpers are classed as they behave", () => {
    expect(MET.length).toBeGreaterThanOrEqual(30);
    for (const [app, name, hint, takesPath, expected] of MET) {
      expect(craftToolOperation(name, hint, takesPath), `${app}.${name}`).toBe(expected);
    }
  });
});

describe("a call of ArtCraft in the policy of the owner", () => {
  test("is a call that modifies unless the helper said its tool reads", () => {
    expect(isCatalogRunTool(CALL)).toBe(true);
    expect(isCatalogRunTool(OPEN_CONNECTOR_RUN_TOOL)).toBe(true);
    expect(isMutatingCall(CALL, call("photocraft", "doc_save"), null, "write")).toBe(true);
    expect(isMutatingCall(CALL, call("photocraft", "page_delete"), null, "destructive")).toBe(true);
    expect(isMutatingCall(CALL, call("photocraft", "doc_inspect"), null, "read")).toBe(false);
    // Nothing asked, or a call in another shape: nothing says it reads, so it modifies.
    expect(isMutatingCall(CALL, call("photocraft", "doc_inspect"), null, null)).toBe(true);
    expect(isMutatingCall(CALL, { app: ["photocraft"], tool: "doc_inspect" })).toBe(true);
    expect(isMutatingCall(CALL, {})).toBe(true);
    // The three tools of discovery never modify.
    for (const name of ["artcraft_list_apps", "artcraft_find_tools", "artcraft_describe_tool"]) {
      expect(isMutatingCall(name, { app: "photocraft" }, null, "write"), name).toBe(false);
      expect(isCatalogRunTool(name), name).toBe(false);
    }
  });

  test("is refused by a prohibition by app, and its reads too", () => {
    const rule = mkRule("Jamais PhotoCraft");
    expect(evaluateOwnerPolicy({ toolName: CALL, args: call("photocraft", "doc_save", { path: "a.psd" }), rules: [rule], artcraftOperation: "write" }).decision).toBe("deny");
    expect(evaluateOwnerPolicy({ toolName: CALL, args: call("photocraft", "doc_inspect"), rules: [rule], artcraftOperation: "read" }).decision).toBe("deny");
    expect(evaluateOwnerPolicy({ toolName: CALL, args: call("vectorcraft", "doc_inspect"), rules: [rule], artcraftOperation: "read" }).decision).toBe("allow");
    // A search of the tools of that app is a read of it too: the helper would start all the same.
    expect(evaluateOwnerPolicy({ toolName: "artcraft_find_tools", args: { app: "photocraft", query: "save" }, rules: [rule] }).decision).toBe("deny");
    expect(evaluateOwnerPolicy({ toolName: "artcraft_list_apps", args: {}, rules: [rule] }).decision).toBe("allow");

    const lower = mkRule("Ne touche jamais à pdfcraft");
    expect(evaluateOwnerPolicy({ toolName: CALL, args: call("pdfcraft", "page_render"), rules: [lower], artcraftOperation: "read" }).decision).toBe("deny");
    // The id of an app with a space in its name is found with its hyphen.
    expect(evaluateOwnerPolicy({ toolName: CALL, args: call("craft-anything", "core_brief_write"), rules: [mkRule("Jamais Craft Anything")], artcraftOperation: "write" }).decision).toBe("deny");
  });

  test("is refused by a prohibition by family, and asked by a rule about the family when it modifies", () => {
    const never = mkRule("Interdit d'utiliser ArtCraft");
    expect(evaluateOwnerPolicy({ toolName: CALL, args: call("stencilcraft", "save_session"), rules: [never], artcraftOperation: "write" }).decision).toBe("deny");
    expect(evaluateOwnerPolicy({ toolName: CALL, args: call("stencilcraft", "session_inspect"), rules: [never], artcraftOperation: "read" }).decision).toBe("deny");
    expect(evaluateOwnerPolicy({ toolName: "artcraft_describe_tool", args: { app: "stencilcraft", tool: "save_session" }, rules: [never] }).decision).toBe("deny");

    expect(evaluateOwnerPolicy({ toolName: CALL, args: call("stencilcraft", "save_session"), rules: [mkRule("Interdit d'utiliser les applications Craft")], artcraftOperation: "write" }).decision).toBe("deny");
    expect(evaluateOwnerPolicy({ toolName: CALL, args: call("stencilcraft", "save_session"), rules: [mkRule("Never use Art Craft again")], artcraftOperation: "write" }).decision).toBe("deny");
    // The word alone names other things: a game called Craft is not the family.
    expect(evaluateOwnerPolicy({ toolName: CALL, args: call("stencilcraft", "save_session"), rules: [mkRule("Jamais de jeux Craft le soir")], artcraftOperation: "write" }).decision).toBe("allow");

    const ask = mkRule("Demande avant d'utiliser ArtCraft");
    expect(evaluateOwnerPolicy({ toolName: CALL, args: call("stencilcraft", "save_session"), rules: [ask], artcraftOperation: "write" }).decision).toBe("confirm");
    expect(evaluateOwnerPolicy({ toolName: CALL, args: call("stencilcraft", "session_inspect"), rules: [ask], artcraftOperation: "read" }).decision).toBe("allow");
    expect(evaluateOwnerPolicy({ toolName: "artcraft_find_tools", args: { app: "stencilcraft", query: "save" }, rules: [ask] }).decision).toBe("allow");
  });

  test("is refused by a prohibition that names a target of its input, its reads too", () => {
    const rule = mkRule("Ne touche jamais au dossier Clients-2026");
    const writing = evaluateOwnerPolicy({
      toolName: CALL,
      args: call("pdfcraft", "doc_save", { path: "Clients-2026/devis.pdf" }),
      rules: [rule],
      artcraftOperation: "write",
    });
    expect(writing.decision).toBe("deny");
    expect(evaluateOwnerPolicy({ toolName: CALL, args: call("pdfcraft", "doc_save", { path: "Autres/notes.pdf" }), rules: [rule], artcraftOperation: "write" }).decision).toBe("allow");
    expect(
      evaluateOwnerPolicy({ toolName: CALL, args: call("pdfcraft", "text_find", { path: "Clients-2026/devis.pdf" }), rules: [rule], artcraftOperation: "read" }).decision,
    ).toBe("deny");
    // A rule that names the tool stops that tool, by its name as the helper spells it.
    expect(evaluateOwnerPolicy({ toolName: CALL, args: call("pdfcraft", "page_delete"), rules: [mkRule("Jamais page_delete")], artcraftOperation: "destructive" }).decision).toBe("deny");
    expect(evaluateOwnerPolicy({ toolName: CALL, args: call("pdfcraft", "page_delete"), rules: [mkRule("Jamais pdfcraft.page_delete")], artcraftOperation: "destructive" }).decision).toBe("deny");
    expect(evaluateOwnerPolicy({ toolName: CALL, args: call("pdfcraft", "page_render"), rules: [mkRule("Jamais page_delete")], artcraftOperation: "read" }).decision).toBe("allow");
  });

  test("is asked by a rule of confirmation before a call that modifies, and never before a read", () => {
    const byApp = mkRule("Demande avant d'utiliser PhotoCraft");
    const asked = evaluateOwnerPolicy({ toolName: CALL, args: call("photocraft", "doc_save"), rules: [byApp], artcraftOperation: "write" });
    expect(asked.decision).toBe("confirm");
    if (asked.decision === "confirm") expect(asked.reason).toBe('Confirmation required by owner rule: "Demande avant d\'utiliser PhotoCraft"');
    expect(evaluateOwnerPolicy({ toolName: CALL, args: call("photocraft", "doc_inspect"), rules: [byApp], artcraftOperation: "read" }).decision).toBe("allow");
    expect(evaluateOwnerPolicy({ toolName: CALL, args: call("vectorcraft", "doc_save"), rules: [byApp], artcraftOperation: "write" }).decision).toBe("allow");
    // A rule of the category approval, whatever its words.
    expect(evaluateOwnerPolicy({ toolName: CALL, args: call("photocraft", "doc_save"), rules: [mkRule("PhotoCraft", "approval")], artcraftOperation: "write" }).decision).toBe("confirm");
    expect(evaluateOwnerPolicy({ toolName: CALL, args: call("photocraft", "doc_inspect"), rules: [mkRule("PhotoCraft", "approval")], artcraftOperation: "read" }).decision).toBe("allow");
    // A rule that names the app nowhere and an act the policy does not read reaches nothing: the
    // confirmation ThinnyTT asks by itself still stands (builtInToolGate).
    expect(evaluateOwnerPolicy({ toolName: CALL, args: call("photocraft", "doc_save"), rules: [mkRule("Avant de sauvegarder un document, demande-moi")], artcraftOperation: "write" }).decision).toBe("allow");
    // Without a rule, the rules say nothing.
    expect(evaluateOwnerPolicy({ toolName: CALL, args: call("photocraft", "doc_save"), rules: [], artcraftOperation: "write" }).decision).toBe("allow");
  });

  test("goes through the rules of an act: files, workflows, deployments, trackers, messages", () => {
    // What changes is what a rule about an act is about: a read is left alone.
    const noDelete = mkRule("Ne supprime jamais de fichiers");
    expect(evaluateOwnerPolicy({ toolName: CALL, args: call("pdfcraft", "page_delete"), rules: [noDelete], artcraftOperation: "destructive" }).decision).toBe("deny");
    expect(
      evaluateOwnerPolicy({ toolName: CALL, args: call("pdfcraft", "page_render", { path: "rapport.pdf" }), rules: [noDelete], artcraftOperation: "read" }).decision,
    ).toBe("allow");

    const askWorkflow = mkRule("Demande avant de lancer un workflow n8n");
    expect(
      evaluateOwnerPolicy({ toolName: CALL, args: call("vectorcraft", "open_file", { path: "workflows/export.json" }), rules: [askWorkflow], artcraftOperation: "write" }).decision,
    ).toBe("confirm");
    expect(evaluateOwnerPolicy({ toolName: CALL, args: call("vectorcraft", "open_file", { path: "logo.svg" }), rules: [askWorkflow], artcraftOperation: "write" }).decision).toBe("allow");

    const noProduction = mkRule("Jamais de déploiement en production");
    expect(
      evaluateOwnerPolicy({ toolName: CALL, args: call("vectorcraft", "save_file", { path: "deploy/production.bin" }), rules: [noProduction], artcraftOperation: "write" }).decision,
    ).toBe("deny");
    expect(evaluateOwnerPolicy({ toolName: CALL, args: call("vectorcraft", "save_file", { path: "brouillon.bin" }), rules: [noProduction], artcraftOperation: "write" }).decision).toBe("allow");

    const neverNotion = mkRule("Ne touche jamais à Notion");
    expect(evaluateOwnerPolicy({ toolName: CALL, args: call("pdfcraft", "doc_open", { path: "notion/export.pdf" }), rules: [neverNotion], artcraftOperation: "write" }).decision).toBe("deny");
    expect(evaluateOwnerPolicy({ toolName: CALL, args: call("pdfcraft", "doc_open", { path: "Images/photo.jpg" }), rules: [neverNotion], artcraftOperation: "write" }).decision).toBe("allow");

    const askReply = mkRule("Demande avant de répondre à un courriel");
    expect(evaluateOwnerPolicy({ toolName: CALL, args: call("pdfcraft", "comment_reply", { text: "Vu" }), rules: [askReply], artcraftOperation: "write" }).decision).toBe("confirm");
    expect(evaluateOwnerPolicy({ toolName: CALL, args: call("pdfcraft", "comment_list"), rules: [askReply], artcraftOperation: "read" }).decision).toBe("allow");
  });

  test("keeps the rules of OpenConnector where they were: each family its own", () => {
    // A rule about the connector does not reach an app, and a rule about the apps does not reach the connector.
    expect(evaluateOwnerPolicy({ toolName: CALL, args: call("photocraft", "doc_save"), rules: [mkRule("Demande avant d'utiliser OpenConnector")], artcraftOperation: "write" }).decision).toBe("allow");
    expect(evaluateOwnerPolicy({ toolName: OPEN_CONNECTOR_RUN_TOOL, args: { actionId: "github.create_issue" }, rules: [mkRule("Demande avant d'utiliser ArtCraft")] }).decision).toBe("allow");
    // The layers the connector already has still hold for it.
    expect(evaluateOwnerPolicy({ toolName: OPEN_CONNECTOR_RUN_TOOL, args: { actionId: "github.create_issue" }, rules: [mkRule("Demande avant d'utiliser OpenConnector")] }).decision).toBe("confirm");
    expect(evaluateOwnerPolicy({ toolName: OPEN_CONNECTOR_RUN_TOOL, args: { actionId: "github.delete_repository" }, rules: [mkRule("Ne supprime jamais de fichiers")] }).decision).toBe("deny");
    expect(evaluateOwnerPolicy({ toolName: OPEN_CONNECTOR_RUN_TOOL, args: { actionId: "github.list_repositories" }, rules: [mkRule("Ne supprime jamais de fichiers")] }).decision).toBe("allow");
  });
});

describe("the confirmation ThinnyTT asks by itself before a call of ArtCraft", () => {
  const off = { openConnectorMutatingAllowed: true, artcraftMutatingAllowed: false };
  const save = call("photocraft", "doc_save", { path: "a.psd" });

  test("asks before a call that modifies while the box is off, and says so when it destroys", () => {
    expect(builtInToolGate(CALL, save, { ...off, artcraftOperation: "write" })).toEqual({ decision: "confirm", text: ARTCRAFT_GATE_TEXT });
    expect(builtInToolGate(CALL, call("pdfcraft", "page_delete"), { ...off, artcraftOperation: "destructive" })).toEqual({
      decision: "confirm",
      text: ARTCRAFT_DESTRUCTIVE_TEXT,
    });
    expect(builtInToolGate(CALL, call("photocraft", "doc_inspect"), { ...off, artcraftOperation: "read" })).toEqual({ decision: "allow" });
    // Nothing said: the call is taken for one that modifies.
    expect(builtInToolGate(CALL, save, { ...off, artcraftOperation: null })).toEqual({ decision: "confirm", text: ARTCRAFT_GATE_TEXT });
    expect(builtInToolGate(CALL, save, off)).toEqual({ decision: "confirm", text: ARTCRAFT_GATE_TEXT });
    // The three tools of discovery are never asked about.
    for (const name of ["artcraft_list_apps", "artcraft_find_tools", "artcraft_describe_tool"]) {
      expect(builtInToolGate(name, { app: "photocraft" }, { ...off, artcraftOperation: "write" }), name).toEqual({ decision: "allow" });
    }
  });

  test("is lifted by the box of ArtCraft alone", () => {
    const on = { openConnectorMutatingAllowed: false, artcraftMutatingAllowed: true };
    expect(builtInToolGate(CALL, save, { ...on, artcraftOperation: "write" })).toEqual({ decision: "allow" });
    expect(builtInToolGate(CALL, save, { ...on, artcraftOperation: "destructive" })).toEqual({ decision: "allow" });
    // The box of OpenConnector lifts nothing here, and that of ArtCraft lifts nothing there.
    expect(builtInToolGate(OPEN_CONNECTOR_RUN_TOOL, { actionId: "github.delete_repository" }, { ...on, openConnectorOperation: "destructive" })).toEqual({
      decision: "confirm",
      text: OPEN_CONNECTOR_DESTRUCTIVE_TEXT,
    });
    expect(builtInToolGate(OPEN_CONNECTOR_RUN_TOOL, { actionId: "github.create_issue" }, { ...on, openConnectorOperation: "write" })).toEqual({
      decision: "confirm",
      text: expect.stringContaining("OpenConnector action that modifies"),
    });
    expect(builtInToolGate(CALL, save, off)).toEqual({ decision: "confirm", text: ARTCRAFT_GATE_TEXT });
  });

  test("carries on its card the app, the tool, the folder and the input as they will run", () => {
    expect(artcraftCallOf(CALL, call("photocraft", "doc_save", { path: "a.psd", format: "PSD" }, "~/Images"))).toEqual({
      app: "photocraft",
      tool: "doc_save",
      root: "~/Images",
      input: { path: "a.psd", format: "PSD" },
    });
    // No folder named, no input given: the card says so by a null, never by an invention.
    expect(artcraftCallOf(CALL, { app: "photocraft", tool: "doc_inspect" })).toEqual({ app: "photocraft", tool: "doc_inspect", root: null, input: null });
    expect(artcraftCallOf(CALL, { app: ["photocraft"], tool: 4, root: "  ", arguments: "x" })).toEqual({ app: null, tool: null, root: null, input: "x" });
    // Any other tool shows none of it.
    expect(artcraftCallOf(OPEN_CONNECTOR_RUN_TOOL, { actionId: "github.create_issue" })).toBeNull();
    expect(artcraftCallOf("artcraft_find_tools", { app: "photocraft" })).toBeNull();
  });
});
