"use server";

import { Role } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireRole } from "@/lib/auth/guards";
import { ai, AiError, invalidateModelCatalog } from "@/lib/ai/client";
import { embeddingColumnDimensions } from "@/lib/ai/dimensions";
import { encryptSecret, keyHint } from "@/lib/ai/secret";
import { CONFIG_ID, getAiSettings, invalidateAiSettings } from "@/lib/ai/settings";

export interface AiConfigState {
  error?: string;
  message?: string;
}

const configSchema = z.object({
  // A custom base URL points at an OpenAI-compatible provider. Required to be
  // http(s) so a stray value cannot turn into a file:// or other scheme.
  baseUrl: z
    .string()
    .trim()
    .max(500)
    .refine((v) => v === "" || /^https?:\/\/\S+$/.test(v), {
      message: "Base URL must start with http:// or https://",
    }),
  chatModel: z.string().trim().min(1, "Chat model is required").max(120),
  embeddingModel: z.string().trim().min(1, "Embedding model is required").max(120),
  mockMode: z.boolean(),
  // Blank means "leave the stored key alone" — the form never round-trips the
  // secret back to the browser, so an empty field cannot mean "clear it".
  apiKey: z.string().trim().max(400),
});

export async function saveAiConfigAction(
  _prev: AiConfigState,
  formData: FormData,
): Promise<AiConfigState> {
  const admin = await requireRole(Role.ADMIN);

  const parsed = configSchema.safeParse({
    baseUrl: String(formData.get("baseUrl") ?? ""),
    chatModel: String(formData.get("chatModel") ?? ""),
    embeddingModel: String(formData.get("embeddingModel") ?? ""),
    mockMode: formData.get("mockMode") === "on",
    apiKey: String(formData.get("apiKey") ?? ""),
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const { baseUrl, chatModel, embeddingModel, mockMode, apiKey } = parsed.data;

  const data: {
    baseUrl: string | null;
    chatModel: string;
    embeddingModel: string;
    mockMode: boolean;
    updatedById: string;
    apiKeyCipher?: string;
    apiKeyHint?: string;
  } = {
    baseUrl: baseUrl || null,
    chatModel,
    embeddingModel,
    mockMode,
    updatedById: admin.id,
  };

  if (apiKey) {
    data.apiKeyCipher = encryptSecret(apiKey);
    data.apiKeyHint = keyHint(apiKey);
  }

  await prisma.aiConfig.upsert({
    where: { id: CONFIG_ID },
    create: { id: CONFIG_ID, ...data },
    update: data,
  });

  invalidateAiSettings();
  // the key or endpoint may have changed, so the cached list is now wrong
  invalidateModelCatalog();
  revalidatePath("/admin");
  revalidatePath("/dashboard");
  return { message: "Saved. Run Test connection to confirm the provider works." };
}

/** Drops the stored key so the environment value (if any) applies again. */
export async function clearAiKeyAction(): Promise<AiConfigState> {
  await requireRole(Role.ADMIN);

  await prisma.aiConfig.update({
    where: { id: CONFIG_ID },
    data: { apiKeyCipher: null, apiKeyHint: null, verifiedDimensions: null, verifiedAt: null },
  });

  invalidateAiSettings();
  invalidateModelCatalog();
  revalidatePath("/admin");
  return { message: "Stored key removed. The environment value applies again, if set." };
}

/** Refetches the provider's model list, bypassing the cache. */
export async function refreshModelsAction(): Promise<AiConfigState> {
  await requireRole(Role.ADMIN);
  invalidateAiSettings();
  invalidateModelCatalog();

  try {
    const catalog = await ai.models({ refresh: true });
    revalidatePath("/admin");
    if (catalog.all.length === 0) {
      return {
        error:
          "The provider returned no models. Some OpenAI-compatible servers do not implement /models — type the model name instead.",
      };
    }
    return {
      message: `Loaded ${catalog.all.length} model(s): ${catalog.chat.length} chat, ${catalog.embedding.length} embedding.`,
    };
  } catch (err) {
    return {
      error: `Could not list models. ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Makes two real calls — one chat, one embedding — and records the embedding
 * width. The width is the point: the vector column is fixed at
 * the database's embedding column, so a mismatched model would otherwise only fail
 * halfway through an ingest, with an opaque Postgres error.
 */
export async function testAiConfigAction(): Promise<AiConfigState> {
  await requireRole(Role.ADMIN);
  invalidateAiSettings();

  const settings = await getAiSettings();
  if (settings.mocked) {
    return {
      error:
        "Mock mode is active (no key configured, or mock mode is on), so there is nothing to test.",
    };
  }

  try {
    const reply = await ai.chat({
      messages: [{ role: "user", content: "Reply with the single word: ready" }],
      temperature: 0,
    });

    const [vector] = await ai.embed(["connection test"]);
    const dimensions = vector?.length ?? 0;

    await prisma.aiConfig.upsert({
      where: { id: CONFIG_ID },
      create: {
        id: CONFIG_ID,
        verifiedDimensions: dimensions,
        verifiedAt: new Date(),
      },
      update: { verifiedDimensions: dimensions, verifiedAt: new Date() },
    });

    invalidateAiSettings();
    revalidatePath("/admin");

    const columnDims = await embeddingColumnDimensions();
    if (columnDims !== null && dimensions !== columnDims) {
      return {
        error: `Chat works, but "${settings.embeddingModel}" returns ${dimensions} dimensions and the database column is vector(${columnDims}). Ingestion will fail until you choose a ${columnDims}-dimension model, or migrate the column and re-process the documents.`,
      };
    }

    return {
      message: `Connection OK — chat replied "${reply.trim().slice(0, 40)}", embeddings are ${dimensions} dimensions.`,
    };
  } catch (err) {
    // AiError already strips provider payloads down to status + message
    const detail =
      err instanceof AiError
        ? `${err.message}${err.cause ? ` (${String(err.cause).slice(0, 200)})` : ""}`
        : err instanceof Error
          ? err.message
          : String(err);
    return { error: `Connection failed. ${detail}${await modelHint(settings)}` };
  }
}

/**
 * When a call fails, say whether the configured model is one the provider
 * actually offers. The usual cause is an embedding model left at the default
 * ("text-embedding-3-small") on a provider that serves different names, and the
 * provider's own message only says the name is invalid.
 */
async function modelHint(settings: {
  chatModel: string;
  embeddingModel: string;
}): Promise<string> {
  try {
    const catalog = await ai.models({ refresh: true });
    if (catalog.all.length === 0) return "";

    const parts: string[] = [];
    if (!catalog.all.includes(settings.embeddingModel)) {
      const choices = (catalog.embedding.length ? catalog.embedding : catalog.all).slice(0, 8);
      parts.push(
        `The embedding model "${settings.embeddingModel}" is not offered by this provider. Choose one from the list on this page (for example: ${choices.join(", ")}).`,
      );
    }
    if (!catalog.all.includes(settings.chatModel)) {
      parts.push(
        `The chat model "${settings.chatModel}" is not offered by this provider either.`,
      );
    }
    return parts.length ? ` ${parts.join(" ")}` : "";
  } catch {
    // listing models can fail for the same reason the call did; the hint is a
    // bonus, so never let it replace the real error
    return "";
  }
}
