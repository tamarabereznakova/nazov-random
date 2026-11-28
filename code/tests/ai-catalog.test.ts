import { describe, expect, it } from "vitest";
import { classifyModels } from "@/lib/ai/catalog";

describe("classifyModels", () => {
  const OPENAI_SAMPLE = [
    "gpt-4o",
    "gpt-4o-mini",
    "gpt-4.1",
    "o3-mini",
    "text-embedding-3-small",
    "text-embedding-3-large",
    "whisper-1",
    "tts-1-hd",
    "dall-e-3",
    "omni-moderation-latest",
    "gpt-4o-realtime-preview",
    "gpt-4o-audio-preview",
  ];

  it("separates chat from embedding models", () => {
    const { chat, embedding } = classifyModels(OPENAI_SAMPLE);
    expect(chat).toContain("gpt-4o-mini");
    expect(chat).toContain("o3-mini");
    expect(embedding).toContain("text-embedding-3-small");
    expect(embedding).toContain("text-embedding-3-large");
    expect(chat).not.toContain("text-embedding-3-small");
  });

  it("keeps audio, image and moderation models out of the chat list", () => {
    const { chat } = classifyModels(OPENAI_SAMPLE);
    for (const excluded of [
      "whisper-1",
      "tts-1-hd",
      "dall-e-3",
      "omni-moderation-latest",
      "gpt-4o-realtime-preview",
      "gpt-4o-audio-preview",
    ]) {
      expect(chat).not.toContain(excluded);
    }
  });

  it("still reports everything the provider returned", () => {
    const { all } = classifyModels(OPENAI_SAMPLE);
    expect(all).toHaveLength(OPENAI_SAMPLE.length);
    expect(all).toContain("dall-e-3");
  });

  it("recognises common open-weight embedding families", () => {
    const { embedding } = classifyModels([
      "bge-large-en",
      "gte-base",
      "all-MiniLM-L6-v2",
      "multilingual-e5-large",
      "llama3.1:8b",
    ]);
    expect(embedding).toEqual(
      expect.arrayContaining([
        "bge-large-en",
        "gte-base",
        "all-MiniLM-L6-v2",
        "multilingual-e5-large",
      ]),
    );
    expect(embedding).not.toContain("llama3.1:8b");
  });

  it("treats an unfamiliar name as a chat model rather than hiding it", () => {
    // a self-hosted provider can return anything; hiding it would make a valid
    // model unreachable from the picker
    const { chat } = classifyModels(["mistral-nemo", "qwen2.5-coder:32b"]);
    expect(chat).toEqual(["mistral-nemo", "qwen2.5-coder:32b"]);
  });

  it("sorts and de-duplicates", () => {
    const { all } = classifyModels(["b-model", "a-model", "b-model"]);
    expect(all).toEqual(["a-model", "b-model"]);
  });

  it("handles an empty list", () => {
    expect(classifyModels([])).toEqual({ chat: [], embedding: [], all: [] });
  });
});
