import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DEFAULT_SETTINGS,
  TTS_DESIGN_EXAMPLES,
  TTS_TOTAL_BYTES,
  type TtsDesignedVoice,
  type TtsStatus,
  type ThinnySettings,
} from "@thinnytt/shared";
import { TtsStudio, TtsVoicesGroup, VoicePaneBody } from "../src/components/settings/VoicePane";
import { SettingsProvider, type SettingsBag } from "../src/components/settings/primitives";
import { LangProvider, type UiLang } from "../src/i18n";
import { ttsFailureKey } from "../src/tts-client";
import { str } from "../src/settingsStrings";

const EM_DASH = String.fromCharCode(0x2014);
const NO_PICTOGRAPH = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;

const bag: SettingsBag = {
  settings: { ...DEFAULT_SETTINGS },
  agents: [],
  change: async () => true,
  status: { catalog: null, assistantKeySaved: false, computerUse: null },
  setAssistantKeySaved: () => undefined,
  setComputerUse: () => undefined,
};

function status(patch: Partial<TtsStatus> = {}): TtsStatus {
  return {
    state: "missing",
    installing: false,
    progress: null,
    error: null,
    models: {
      custom_voice: { present: false, bytes: 0 },
      voice_design: { present: false, bytes: 0 },
      base: { present: false, bytes: 0 },
    },
    totalBytes: TTS_TOTAL_BYTES,
    downloadedBytes: 0,
    environment: false,
    worker: "stopped",
    resident: [],
    queued: 0,
    voices: [],
    diskFreeBytes: 12_000_000_000,
    voiceAvailable: false,
    ...patch,
  };
}

const kept: TtsDesignedVoice = {
  id: "9f8b7c1e-2d3a-4e5f-6a7b-8c9d0e1f2a3b",
  name: "Grave",
  description: "Une voix d'homme grave et calme.",
  language: "fr",
  seed: 4242,
  createdAt: "2026-12-17T10:00:00.000Z",
};

// React writes the straight apostrophe as &#x27; in static markup: the tests read plain text.
function renderNode(el: ReactElement): string {
  return renderToStaticMarkup(el).replaceAll("&#x27;", "'");
}

function renderPane(tts: Partial<ThinnySettings> = {}, st: TtsStatus | null = null, lang: UiLang = "fr"): string {
  const bag2: SettingsBag = { ...bag, settings: { ...DEFAULT_SETTINGS, voiceMode: "qwen", ...tts } };
  return renderNode(
    createElement(
      LangProvider,
      { lang },
      createElement(SettingsProvider, { value: bag2 }, createElement(VoicePaneBody, { status: st, reload: async () => st ?? status() })),
    ),
  );
}

describe("the tab Voix with Qwen3-TTS", () => {
  test("the segment carries the three modes, and the engine shows only when chosen", () => {
    const local = renderPane({ voiceMode: "local" });
    expect(local).toContain("Voix du Mac");
    expect(local).toContain("Qwen3-TTS");
    expect(local).toContain("En ligne");
    expect(local).not.toContain('id="set-tts-voice"');
    const qwen = renderPane({}, status());
    expect(qwen).toContain('id="set-tts-voice"');
  });

  test("claims nothing before the daemon answered", () => {
    const html = renderPane({}, null);
    expect(html).not.toContain("Non installé");
    expect(html).not.toContain("Installer");
    expect(html).not.toContain("Créer un essai");
    expect(html).not.toContain('id="set-tts-voice"');
  });

  test("not installed: what is missing, how much room is left, and the button", () => {
    const html = renderPane({}, status());
    expect(html).toContain("Non installé.");
    expect(html).toContain("9,3 Go à télécharger, 12,0 Go libres.");
    expect(html).toContain(">Installer</button>");
  });

  test("the engine is there and the model of the chosen voice is not", () => {
    const html = renderPane({ ttsVoice: "designed:9f8b7c1e-2d3a-4e5f-6a7b-8c9d0e1f2a3b" }, status({
      state: "missing",
      environment: true,
      models: {
        custom_voice: { present: true, bytes: 3_080_141_538 },
        voice_design: { present: true, bytes: 3_080_140_867 },
        base: { present: false, bytes: 0 },
      },
      downloadedBytes: 6_160_282_405,
    }));
    expect(html).toContain("Le modèle de la voix choisie n'est pas sur le disque");
    expect(html).toContain("3,1 Go à télécharger");
    expect(html).toContain(">Installer</button>");
  });

  test("installing: the step, the model and the bar", () => {
    const html = renderPane({}, status({
      state: "installing",
      installing: true,
      progress: { step: "download", label: "custom_voice", fraction: 0.42, bytes: 1, totalBytes: TTS_TOTAL_BYTES },
    }));
    expect(html).toContain("Installation en cours");
    expect(html).toContain("Téléchargement de CustomVoice");
    expect(html).toMatch(/class="tts-progress"/);
    expect(html).toContain('width:42%"');   // React writes a style without a space after the colon
  });

  test("ready: the resident model, the nine presets, the kept voices, and the style of a preset", () => {
    const html = renderPane({ ttsVoice: "preset:vivian" }, status({
      state: "ready",
      environment: true,
      voiceAvailable: true,
      resident: ["custom_voice"],
      voices: [kept],
    }));
    expect(html).toContain("Prêt");
    expect(html).toContain("Modèle en mémoire : CustomVoice");
    expect(html).toContain('id="set-tts-voice"');
    expect(html).toContain("Vivian");
    expect(html).toContain("Grave");
    expect(html).toContain("voix pré-réglée");
    expect(html).toContain("mes voix");
    expect(html).toContain(">Écouter</button>");
    expect(html).toContain('id="set-tts-instruct"');
    expect(html).toContain("Calme et clair, débit posé");
  });

  test("a kept voice as the current one: no style row", () => {
    const html = renderPane({ ttsVoice: `designed:${kept.id}` }, status({
      state: "ready",
      environment: true,
      voiceAvailable: true,
      voices: [kept],
    }));
    expect(html).not.toContain('id="set-tts-instruct"');
    expect(html).toContain("Chargé à la demande");
  });

  test("in error: the sentence by the code of the error, and the button to try again", () => {
    const uv = renderPane({}, status({
      state: "error",
      error: { code: "uv_missing", message: "uv is missing: install it from https://astral.sh/uv, then try again" },
    }));
    expect(uv).toContain("uv manque : installe-le depuis https://astral.sh/uv, puis réessaie.");
    expect(uv).toContain(">Réessayer</button>");
    const disk = renderPane({}, status({ state: "error", error: { code: "disk_full", message: "disk_full" } }));
    expect(disk).toContain("Espace insuffisant : 12,0 Go libres, 9,3 Go nécessaires.");
    // Another code: the sentence of the daemon, as it wrote it.
    const other = renderPane({}, status({ state: "error", error: { code: "package_failed", message: "mlx-audio: no network" } }));
    expect(other).toContain("mlx-audio: no network");
    expect(other).toContain(">Réessayer</button>");
  });

  test("disk_full without a free number: the sentence of the daemon, never a half one", () => {
    const html = renderPane({}, status({
      state: "error",
      error: { code: "disk_full", message: "not enough room on the disk" },
      diskFreeBytes: null,
    }));
    expect(html).toContain("not enough room on the disk");
    expect(html).not.toContain("Espace insuffisant");
    expect(html).not.toContain("Go libres");
  });

  test("the studio: the description, the three examples, and the buttons of a ready attempt", () => {
    const html = renderPane({}, status({ state: "ready", environment: true, voiceAvailable: true }));
    expect(html).toContain('id="set-tts-design"');
    for (const example of TTS_DESIGN_EXAMPLES.fr) expect(html).toContain(example);
    expect(html).toContain(">Créer un essai</button>");
    const working = renderNode(
      createElement(LangProvider, { lang: "fr" }, createElement(SettingsProvider, { value: bag },
        createElement(TtsStudio, {
          phase: "working", draft: null, description: "Une voix grave.", onDescriptionChange: () => undefined,
          busy: true, notice: null, onTry: () => undefined, onKeep: () => false,
        })),
      ),
    );
    expect(working).toContain("Création de l'essai...");
    const ready = renderNode(
      createElement(LangProvider, { lang: "fr" }, createElement(SettingsProvider, { value: bag },
        createElement(TtsStudio, {
          phase: "ready", draft: "42-fr", description: "Une voix grave.", onDescriptionChange: () => undefined,
          busy: false, notice: null, onTry: () => undefined, onKeep: () => false,
        })),
      ),
    );
    expect(ready).toContain(">Autre essai</button>");
    expect(ready).toContain('id="set-tts-design-name"');
    expect(ready).toContain(">Garder cette voix</button>");
    // The keep waits for a name: the button stays out of reach while the field holds nothing.
    expect(ready).toMatch(/disabled=""[^>]*>Garder cette voix</);
  });

  test("the kept voices: one line each, and the delete that arms", () => {
    const atRest = renderNode(
      createElement(LangProvider, { lang: "fr" }, createElement(SettingsProvider, { value: bag },
        createElement(TtsVoicesGroup, { voices: [kept], armedId: null, onListen: () => undefined, onUse: () => undefined, onDelete: () => undefined }),
      )),
    );
    expect(atRest).toContain("Grave");
    expect(atRest).toContain("Une voix d'homme grave et calme.");
    expect(atRest).toContain(">Écouter</button>");
    expect(atRest).toContain(">Utiliser</button>");
    expect(atRest).toContain(">Supprimer</button>");
    const armed = renderNode(
      createElement(LangProvider, { lang: "fr" }, createElement(SettingsProvider, { value: bag },
        createElement(TtsVoicesGroup, { voices: [kept], armedId: kept.id, onListen: () => undefined, onUse: () => undefined, onDelete: () => undefined }),
      )),
    );
    expect(armed).toContain("Confirmer la suppression");
    const empty = renderNode(
      createElement(LangProvider, { lang: "fr" }, createElement(SettingsProvider, { value: bag },
        createElement(TtsVoicesGroup, { voices: [], armedId: null, onListen: () => undefined, onUse: () => undefined, onDelete: () => undefined }),
      )),
    );
    expect(empty).toContain("Aucune voix gardée pour l'instant.");
  });

  test("says the same in English", () => {
    const html = renderPane({}, status(), "en");
    expect(html).toContain("Not installed.");
    expect(html).toContain("9.3 GB to download, 12.0 GB free.");
    expect(html).toContain(">Install</button>");
  });

  test("a refusal of the engine is said in the words of the interface, by the code of the daemon", () => {
    const refused = Object.assign(new Error("The draft 42-fr is gone."), { status: 404, code: "draft_missing" });
    expect(ttsFailureKey(refused)).toBe("ttsRefusedDraftMissing");
    expect(ttsFailureKey(new Error("HTTP 500"))).toBeNull();
    expect(ttsFailureKey(Object.assign(new Error("x"), { code: "a_code_nobody_knows" }))).toBeNull();
    expect(ttsFailureKey(null)).toBeNull();
    // Every code a click can meet has its sentence in both languages, plain.
    const codes = ["engine_missing", "model_missing", "worker_failed", "timeout", "engine_busy", "draft_missing", "not_found", "bad_request", "install_running", "internal"];
    for (const code of codes) {
      const key = ttsFailureKey({ code });
      expect(key, code).not.toBeNull();
      for (const lang of ["fr", "en"] as UiLang[]) {
        const sentence = str(lang, key!);
        expect(sentence.length, `${lang} ${code}`).toBeGreaterThan(12);
        expect(sentence).not.toContain(EM_DASH);
        expect(sentence).not.toContain("\u2019");
        expect(sentence).not.toMatch(NO_PICTOGRAPH);
      }
    }
    expect(str("fr", "ttsRefusedDraftMissing")).toContain("effacé au bout d'un jour");
  });

  test("keeps the words plain: no pictograph, no em dash, no gradient or blur, buttons in view", () => {
    for (const lang of ["fr", "en"] as const) {
      const html = renderPane({}, status({ state: "ready", environment: true, voiceAvailable: true, voices: [kept] }), lang);
      expect(html).not.toMatch(NO_PICTOGRAPH);
      expect(html).not.toContain(EM_DASH);
      expect(html).not.toContain("backdrop-filter");
      expect(html).not.toContain("linear-gradient");
      expect(html.match(/class="btn btn-sm"/g)!.length).toBeGreaterThan(3);
    }
  });
});
