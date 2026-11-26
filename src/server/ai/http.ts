import { ENV_KEY } from "@/lib/projects/env-key";
import { readLimitedJson } from "@/server/http/body";
import { z } from "zod";
import {
  ForbiddenError,
  QuotaExceededError,
  translateItems,
  type Admin,
  type ItemResult,
} from "@/server/ai/translate";
import { tooMany, type Limiter } from "@/server/ratelimit";
import type { Translator } from "@/server/ai/providers";

const bodySchema = z.object({
  projectId: z.string().uuid(),
  environment: z.string().regex(ENV_KEY),
  items: z
    .array(z.object({ keyId: z.string().uuid(), locale: z.string().min(2).max(35) }))
    .min(1)
    .max(200),
  overwrite: z.boolean().optional().default(false),
  context: z.string().trim().max(1000).optional(),
  runId: z.string().uuid().optional(),
});

export interface Caller {
  userId: string;
  can: (orgId: string, permission: string) => Promise<boolean>;
  /** The team's language assignments: whether this person may write this language in this project. */
  canLocale: (orgId: string, projectId: string, locale: string) => Promise<boolean>;
}
export interface HttpDeps {
  authenticate: (request: Request) => Promise<Caller | null>;
  admin: Admin;
  translator: Translator;
  decrypt: (c: string) => Promise<string>;
  platformKey: string | undefined;
  embedFor?: import("@/server/ai/embed").EmbedFor | undefined;
  limiter?: Limiter | undefined;
}

/** POST /api/ai/translate: contract shared with the strings screen (src/lib/content/ai-translate-port.ts). */
export async function handleTranslate(request: Request, deps: HttpDeps): Promise<Response> {
  const caller = await deps.authenticate(request);
  if (!caller) return Response.json({ error: "Not authenticated" }, { status: 401 });
  if (deps.limiter) {
    const d = await deps.limiter.check(`ai:${caller.userId}`, 90, 60);
    if (!d.allowed) return tooMany(d.retryAfter);
  }
  const parsed = bodySchema.safeParse(await readLimitedJson(request, 64 * 1024).catch(() => null));
  if (!parsed.success)
    return Response.json(
      { error: "Invalid request", details: parsed.error.issues.map((i) => i.message) },
      { status: 400 },
    );
  try {
    const results: ItemResult[] = await translateItems(
      {
        admin: deps.admin,
        userId: caller.userId,
        can: caller.can,
        canLocale: caller.canLocale,
        translator: deps.translator,
        decrypt: deps.decrypt,
        platformKey: deps.platformKey,
        embedFor: deps.embedFor,
      },
      parsed.data,
    );
    return Response.json({ results });
  } catch (e) {
    if (e instanceof ForbiddenError) return Response.json({ error: e.message }, { status: 403 });
    if (e instanceof QuotaExceededError)
      return Response.json({ error: e.message }, { status: 402 });
    const message = e instanceof Error ? e.message : "";
    if (/not found/i.test(message)) return Response.json({ error: message }, { status: 404 });
    if (/archived/i.test(message)) return Response.json({ error: message }, { status: 409 });
    console.error("[ai/translate]", e);
    return Response.json({ error: "AI translation failed" }, { status: 500 });
  }
}
