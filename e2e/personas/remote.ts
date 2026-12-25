import { z } from "zod";
import { personas } from "../../src/server/persona-runner/personas";
import { validOrigin } from "../../src/server/persona-runner/target";
import type { LocalFixture } from "./local-fixture";

/** Parse both the config and worker environments before making any network request. */
export function remoteTarget(
  env: Record<string, string | undefined>,
): (LocalFixture & { kind: "live" | "staging"; origin: string }) | null {
  const kind = env["PERSONA_TARGET"] ?? "local";
  if (kind === "local") return null;
  const origin = env["PERSONA_ORIGIN"];
  const orgId = env["PERSONA_ORG_ID"];
  if (
    (kind !== "live" && kind !== "staging") ||
    env["PERSONA_AGENT"] !== "1" ||
    !origin ||
    !orgId ||
    !z.string().uuid().safeParse(orgId).success ||
    env["PERSONA_CONFIRM"] !== kind + ":" + origin + "/" + orgId
  )
    throw new Error("Specify an explicitly confirmed staging or live persona target");
  const accounts: LocalFixture["accounts"] = {};
  for (const persona of personas) {
    if (persona.platformAdmin) continue;
    const prefix = "PERSONA_" + persona.id.toUpperCase() + "_";
    const userId = env[prefix + "ID"],
      email = env[prefix + "EMAIL"],
      password = env[prefix + "PASSWORD"];
    if (!userId || !email || !password) continue;
    if (
      !z.string().uuid().safeParse(userId).success ||
      !z.string().email().safeParse(email).success ||
      Object.values(accounts).some(
        (account) =>
          account.userId === userId || account.email.toLowerCase() === email.toLowerCase(),
      )
    )
      throw new Error("Each persona requires a distinct designated account");
    accounts[persona.id] = { userId, email, password, role: persona.role };
  }
  const owner = accounts["owner"];
  if (!owner) throw new Error("A designated test owner is required for isolation checks");
  if (!validOrigin(kind, origin)) throw new Error("Invalid remote origin");
  return { kind, origin, orgId, accounts };
}
