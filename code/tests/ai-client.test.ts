import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

// The provider and the stored settings are faked: these tests are about what
// the gateway does with mock mode and `preferReal`, not about the network.
type FakeSettings = { mocked: boolean; apiKey: string; mockFrom?: "env" | "db" };

const fake = vi.hoisted(() => ({
  create: vi.fn(),
  settings: { mocked: false, apiKey: "test-key" } as FakeSettings,
}));

vi.mock("@/lib/ai/settings", () => ({
  getAiSettings: async () => ({
    baseUrl: null,
    chatModel: "chat-model",
    embeddingModel: "embedding-model",
    mocked: fake.settings.mocked,
    apiKey: fake.settings.apiKey,
    source: {
      baseUrl: "default",
      apiKey: "db",
      chatModel: "db",
      embeddingModel: "db",
      // where mock mode came from: MOCK_AI in the environment, or the admin page
      mockMode: fake.settings.mockFrom ?? "env",
    },
  }),
}));

vi.mock("openai", () => ({
  default: class FakeOpenAI {
    chat = { completions: { create: fake.create } };
  },
}));

const { ai, AiError } = await import("@/lib/ai/client");

const schema = z.object({ text: z.string() });
const call = (preferReal: boolean) =>
  ai.structured({
    schemaName: "probe",
    schema,
    messages: [{ role: "user", content: "hi" }],
    mock: () => ({ text: "fixture" }),
    preferReal,
  });

const answers = (text: string) =>
  fake.create.mockResolvedValue({ choices: [{ message: { content: JSON.stringify({ text }) } }] });
// a 400 is not retried, so a failing call fails at once
const fails = () => fake.create.mockRejectedValue(Object.assign(new Error("bad request"), { status: 400 }));

describe("ai.structured", () => {
  afterEach(() => {
    fake.create.mockReset();
    vi.restoreAllMocks();
  });

  it("in real mode, surfaces a failed call even when the caller prefers real answers", async () => {
    fake.settings = { mocked: false, apiKey: "test-key" };
    fails();
    // never the fixture: placeholder text must not be saved as real content
    await expect(call(true)).rejects.toBeInstanceOf(AiError);
  });

  it("in real mode, returns the provider's answer", async () => {
    fake.settings = { mocked: false, apiKey: "test-key" };
    answers("real");
    await expect(call(false)).resolves.toEqual({ text: "real" });
  });

  it("in mock mode, never calls the provider unless asked to", async () => {
    fake.settings = { mocked: true, apiKey: "test-key" };
    await expect(call(false)).resolves.toEqual({ text: "fixture" });
    expect(fake.create).not.toHaveBeenCalled();
  });

  it("in mock mode an admin switched on, never calls the provider, even when preferred", async () => {
    fake.settings = { mocked: true, apiKey: "test-key", mockFrom: "db" };
    await expect(call(true)).resolves.toEqual({ text: "fixture" });
    expect(fake.create).not.toHaveBeenCalled();
  });

  it("in MOCK_AI mode with a key, prefers the provider and falls back to the fixture", async () => {
    fake.settings = { mocked: true, apiKey: "test-key", mockFrom: "env" };
    answers("real");
    await expect(call(true)).resolves.toEqual({ text: "real" });

    vi.spyOn(console, "error").mockImplementation(() => {});
    fails();
    await expect(call(true)).resolves.toEqual({ text: "fixture" });
  });

  it("in mock mode without a key, uses the fixture even when real answers are preferred", async () => {
    fake.settings = { mocked: true, apiKey: "" };
    await expect(call(true)).resolves.toEqual({ text: "fixture" });
    expect(fake.create).not.toHaveBeenCalled();
  });
});
