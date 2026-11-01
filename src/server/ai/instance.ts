// Wires the AI layer to the production database, secrets and provider clients.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { AiDeps } from "@/server/ai/access";
import { createFakeEmbedder, makeEmbedFor } from "@/server/ai/embed";
import { createLlm } from "@/server/ai/llm";
import { createTranslator, type Translator } from "@/server/ai/providers";
import { decryptSecret } from "@/server/secrets/crypto";

export interface AiRuntime extends Omit<AiDeps, "userId" | "can"> {
  translator: Translator;
}

const decrypt = (c: string) => decryptSecret(c);

/** The deterministic model is only reachable from the development server (browser tests), never from a build. */
export async function getAiRuntime(): Promise<AiRuntime> {
  if (import.meta.env.DEV && process.env["AI_FAKE"] === "1") {
    const { createFakeLlm, createFakeTranslator } = await import("@/server/ai/fake-llm");
    return {
      admin: supabaseAdmin as never,
      decrypt: (c) => decryptSecret(c),
      platformKey: "fake-platform-key",
      makeLlm: () => createFakeLlm(),
      translator: createFakeTranslator(),
      embedFor: makeEmbedFor({
        admin: supabaseAdmin as never,
        decrypt,
        fixed: createFakeEmbedder(),
      }),
    };
  }
  return {
    admin: supabaseAdmin as never,
    decrypt: (c) => decryptSecret(c),
    platformKey: process.env["PLATFORM_AI_API_KEY"],
    makeLlm: (cfg) => createLlm(cfg),
    translator: createTranslator(),
    embedFor: makeEmbedFor({
      admin: supabaseAdmin as never,
      decrypt,
      embeddingsKey: process.env["PLATFORM_EMBEDDINGS_API_KEY"],
    }),
  };
}
