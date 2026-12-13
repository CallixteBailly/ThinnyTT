import type { ResolvedLanguage } from "@thinnytt/shared";

export type TranscribeResult =
  | { ok: true; text: string; provider: "groq" | "openai" }
  | { ok: false; status: number; error: string };

export type SynthesizeResult =
  | { ok: true; audio: Uint8Array<ArrayBuffer>; contentType: string; provider: "openai" | "elevenlabs" }
  | { ok: false; status: number; error: string };

export async function transcribeAudio(params: {
  audio: Uint8Array;
  mimeType?: string;
  fileName?: string;
  language?: ResolvedLanguage;
}): Promise<TranscribeResult> {
  if (!params.audio || params.audio.byteLength === 0) {
    return { ok: false, status: 400, error: "Audio payload is empty" };
  }

  const groqKey = process.env.GROQ_API_KEY?.trim() ?? "";
  const openaiKey = process.env.OPENAI_API_KEY?.trim() ?? "";

  if (!groqKey && !openaiKey) {
    return {
      ok: false,
      status: 501,
      error: "Cloud STT is not configured (set GROQ_API_KEY or OPENAI_API_KEY in environment)",
    };
  }

  const useGroq = groqKey.length > 0;
  const endpoint = useGroq
    ? "https://api.groq.com/openai/v1/audio/transcriptions"
    : "https://api.openai.com/v1/audio/transcriptions";
  const model = useGroq ? "whisper-large-v3-turbo" : "whisper-1";
  const apiKey = useGroq ? groqKey : openaiKey;

  const mimeType = params.mimeType || "audio/wav";
  const fileName = params.fileName || (mimeType.includes("m4a") ? "audio.m4a" : "audio.wav");

  const form = new FormData();
  const copiedAudio = new Uint8Array(params.audio);
  const blob = new Blob([copiedAudio], { type: mimeType });
  form.append("file", blob, fileName);
  form.append("model", model);
  if (params.language) {
    form.append("language", params.language);
  }

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
      },
      body: form,
    });

    if (!res.ok) {
      const errText = await res.text();
      return {
        ok: false,
        status: res.status,
        error: `Cloud STT provider error (${res.status}): ${errText.slice(0, 200)}`,
      };
    }

    const data = (await res.json()) as { text?: string };
    return {
      ok: true,
      text: (data.text ?? "").trim(),
      provider: useGroq ? "groq" : "openai",
    };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error: err instanceof Error ? err.message : "Cloud STT request failed",
    };
  }
}

export async function synthesizeSpeech(params: {
  text: string;
  language?: ResolvedLanguage;
  voice?: string;
}): Promise<SynthesizeResult> {
  const text = params.text.trim();
  if (!text) {
    return { ok: false, status: 400, error: "Text is required for speech synthesis" };
  }

  const elevenKey = process.env.ELEVENLABS_API_KEY?.trim() ?? "";
  const openaiKey = process.env.OPENAI_API_KEY?.trim() ?? "";

  if (!elevenKey && !openaiKey) {
    return {
      ok: false,
      status: 501,
      error: "Cloud TTS is not configured (set OPENAI_API_KEY or ELEVENLABS_API_KEY in environment)",
    };
  }

  if (elevenKey) {
    const voiceId = params.voice?.trim() || process.env.ELEVENLABS_VOICE_ID?.trim() || "21m00Tcm4TlvDq8ikWAM";
    try {
      const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "xi-api-key": elevenKey,
          accept: "audio/mpeg",
        },
        body: JSON.stringify({
          text,
          model_id: "eleven_multilingual_v2",
        }),
      });

      if (!res.ok) {
        const errText = await res.text();
        return {
          ok: false,
          status: res.status,
          error: `ElevenLabs TTS error (${res.status}): ${errText.slice(0, 200)}`,
        };
      }

      const bytes = new Uint8Array(await res.arrayBuffer());
      return {
        ok: true,
        audio: bytes,
        contentType: res.headers.get("content-type") || "audio/mpeg",
        provider: "elevenlabs",
      };
    } catch (err) {
      return {
        ok: false,
        status: 502,
        error: err instanceof Error ? err.message : "ElevenLabs TTS request failed",
      };
    }
  }

  try {
    const res = await fetch("https://api.openai.com/v1/audio/speech", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${openaiKey}`,
      },
      body: JSON.stringify({
        model: "tts-1",
        voice: params.voice?.trim() || "alloy",
        input: text,
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      return {
        ok: false,
        status: res.status,
        error: `OpenAI TTS error (${res.status}): ${errText.slice(0, 200)}`,
      };
    }

    const bytes = new Uint8Array(await res.arrayBuffer());
    return {
      ok: true,
      audio: bytes,
      contentType: res.headers.get("content-type") || "audio/mpeg",
      provider: "openai",
    };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error: err instanceof Error ? err.message : "OpenAI TTS request failed",
    };
  }
}
