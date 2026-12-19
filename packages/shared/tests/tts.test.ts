import { describe, expect, test } from "bun:test";
import {
  DEFAULT_TTS_VOICE,
  QWEN_SPEAKERS,
  TTS_DESIGN_EXAMPLES,
  TTS_DRAFT_PATTERN,
  TTS_MODELS,
  TTS_REFERENCE_TEXT,
  TTS_SAMPLE_TEXT,
  TTS_TOTAL_BYTES,
  gigabytes,
  isTtsDraftName,
  parseTtsVoice,
  splitSpeechSentences,
  ttsModelForVoice,
  ttsVoiceValue,
} from "../src/index";

describe("the voice of Qwen3-TTS", () => {
  test("three models in 8 bits, 9.26 GB in all, the package pinned", () => {
    expect(TTS_MODELS.map((m) => m.key)).toEqual(["custom_voice", "voice_design", "base"]);
    expect(TTS_MODELS.map((m) => m.repo)).toEqual([
      "mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit",
      "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit",
      "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit",
    ]);
    expect(TTS_TOTAL_BYTES).toBe(3080141538 + 3080140867 + 3104158788);
    expect(gigabytes(TTS_TOTAL_BYTES)).toBe(9.3);
    expect(gigabytes(0)).toBe(0);
    expect(gigabytes(471_000_000)).toBe(0.5);
  });

  test("nine speakers, each with a name, the default voice is Vivian", () => {
    expect(QWEN_SPEAKERS.map((s) => s.id)).toEqual(["serena", "vivian", "uncle_fu", "ryan", "aiden", "ono_anna", "sohee", "eric", "dylan"]);
    expect(new Set(QWEN_SPEAKERS.map((s) => s.name)).size).toBe(9);
    expect(DEFAULT_TTS_VOICE).toBe("preset:vivian");
  });

  test("the current voice is read and written, and anything else is the default", () => {
    expect(parseTtsVoice("preset:serena")).toEqual({ kind: "preset", speaker: "serena" });
    expect(parseTtsVoice("designed:6d1c")).toEqual({ kind: "designed", voiceId: "6d1c" });
    expect(parseTtsVoice("ryan")).toEqual({ kind: "preset", speaker: "ryan" });
    expect(parseTtsVoice("preset:nobody")).toEqual(parseTtsVoice(DEFAULT_TTS_VOICE));
    expect(parseTtsVoice("designed:")).toEqual(parseTtsVoice(DEFAULT_TTS_VOICE));
    expect(parseTtsVoice("")).toEqual(parseTtsVoice(DEFAULT_TTS_VOICE));
    expect(parseTtsVoice(null)).toEqual(parseTtsVoice(DEFAULT_TTS_VOICE));
    expect(parseTtsVoice("designed:../../etc")).toEqual(parseTtsVoice(DEFAULT_TTS_VOICE));
    expect(ttsVoiceValue({ kind: "preset", speaker: "serena" })).toBe("preset:serena");
    expect(ttsVoiceValue({ kind: "designed", voiceId: "ab12" })).toBe("designed:ab12");
  });

  test("a preset voice speaks with CustomVoice, a created one with Base", () => {
    expect(ttsModelForVoice({ kind: "preset", speaker: "ryan" })).toBe("custom_voice");
    expect(ttsModelForVoice({ kind: "designed", voiceId: "ab12" })).toBe("base");
  });

  test("the sentences of a text, for the page in a plain browser", () => {
    expect(splitSpeechSentences("Une phrase. Deuxieme phrase ! Troisieme ?")).toEqual([
      "Une phrase.",
      "Deuxieme phrase !",
      "Troisieme ?",
    ]);
    expect(splitSpeechSentences("  \n\n ")).toEqual([]);
    expect(splitSpeechSentences("Il a dit \"viens\". Puis : rien; la suite «bonjour».\nFin.")).toEqual([
      "Il a dit \"viens\".",
      "Puis : rien;",
      "la suite «bonjour».",
      "Fin.",
    ]);
    const long = Array.from({ length: 60 }, (_, i) => `mot${i}`).join(" ");
    const cut = splitSpeechSentences(long);
    expect(cut.length).toBeGreaterThan(1);
    expect(cut.every((part) => part.length <= 180)).toBe(true);
    expect(cut.join(" ")).toBe(long);
  });

  test("a draft has one shape of name", () => {
    expect(isTtsDraftName("7-fr")).toBe(true);
    expect(isTtsDraftName("1999999999-en")).toBe(true);
    expect(isTtsDraftName("07-fr")).toBe(false);
    expect(isTtsDraftName("7-nl")).toBe(false);
    expect(isTtsDraftName("7-fr.wav")).toBe(false);
    expect(isTtsDraftName("../7-fr")).toBe(false);
    expect(TTS_DRAFT_PATTERN.test("7-fr")).toBe(true);
  });

  test("the fixed texts exist in both languages", () => {
    for (const lang of ["fr", "en"] as const) {
      expect(TTS_REFERENCE_TEXT[lang].length).toBeGreaterThan(80);
      expect(TTS_SAMPLE_TEXT[lang].length).toBeGreaterThan(30);
      expect(TTS_DESIGN_EXAMPLES[lang]).toHaveLength(3);
    }
  });
});
