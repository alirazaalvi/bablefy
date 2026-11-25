// @vitest-environment node
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { handleAuth } from "@/server/auth/http";
import { createAuthService } from "@/server/auth/service";
import { hotp, stepAt } from "@/server/auth/totp";
import { decryptSecret, encryptSecret } from "@/server/secrets/crypto";
import { createPgRunner } from "@/server/db/runner";
import { hasDb, useDb } from "./harness";

const SECRET = "s".repeat(48);
const KEY = Buffer.alloc(32, 9).toString("base64");

describe.skipIf(!hasDb)("two-factor authentication", () => {
  const db = useDb();
  let pool: pg.Pool;
  const runner = () => {
    pool ??= new pg.Pool({ connectionString: db.url, max: 4 });
    return createPgRunner(async () => {
      const c = await pool.connect();
      return { query: (s, p) => c.query(s, p as unknown[]), release: () => c.release() };
    });
  };
  afterAll(async () => pool?.end());
  let clock = 1_800_000_000_000;
  const service = () =>
    createAuthService({
      secret: SECRET,
      now: () => new Date(clock),
      encrypt: (p) => encryptSecret(p, KEY),
      decrypt: (c) => decryptSecret(c, KEY),
      sql: async (sql, params) =>
        (await runner().run({ role: "service_role" }, [{ sql, params }]))[0] ?? [],
    });
  let n = 0;
  const email = () => `mfa${++n}@example.com`;
  const rejects = async (p: Promise<unknown>) =>
    (await p.then(
      () => null,
      (e: { code?: string; extra?: Record<string, string> }) => e,
    )) as { code: string; extra: { mfa_token?: string } } | null;
  const code = (secret: string) => hotp(secret, stepAt(clock));
  async function enrolled() {
    const e = email();
    const t = await service().signUp({ email: e, password: "password123" });
    const { secret } = await service().mfaSetup(t.user.id, "password123");
    const { recoveryCodes } = await service().mfaEnable(t.user.id, await code(secret));
    return { e, id: t.user.id, secret, recoveryCodes };
  }

  it("enrols with a valid code, hands out ten recovery codes and stores the secret encrypted", async () => {
    const e = email();
    const t = await service().signUp({ email: e, password: "password123" });
    expect(t.user.mfa_enabled).toBe(false);
    const { secret, uri } = await service().mfaSetup(t.user.id, "password123");
    expect(uri).toContain(`secret=${secret}`);
    const [row] = await db.admin.q<{ secret_ciphertext: string }>(
      "select secret_ciphertext from auth.mfa",
    );
    expect(row!.secret_ciphertext).not.toContain(secret);
    expect((await rejects(service().mfaEnable(t.user.id, "000000")))?.code).toBe(
      "invalid_mfa_code",
    );
    expect(await service().mfaStatus(t.user.id)).toEqual({ enabled: false, recoveryLeft: 0 });
    const r = await service().mfaEnable(t.user.id, await code(secret));
    expect(r.recoveryCodes).toHaveLength(10);
    expect(await service().mfaStatus(t.user.id)).toEqual({ enabled: true, recoveryLeft: 10 });
    expect((await service().me(t.user.id)).mfa_enabled).toBe(true);
    expect((await rejects(service().mfaSetup(t.user.id, "password123")))?.code).toBe(
      "mfa_already_enabled",
    );
    const hashes = await db.admin.q<{ code_hash: string }>(
      "select code_hash from auth.mfa_recovery_codes",
    );
    expect(hashes.some((h) => r.recoveryCodes.some((c) => h.code_hash.includes(c)))).toBe(false);
  });

  it("requires the second step to sign in, and never starts a session from the password alone", async () => {
    const m = await enrolled();
    const first = await rejects(service().signIn({ email: m.e, password: "password123" }));
    expect(first?.code).toBe("mfa_required");
    const token = first!.extra.mfa_token!;
    clock += 31_000;
    const ok = await service().completeMfa({ mfaToken: token, code: await code(m.secret) });
    expect(ok.user.id).toBe(m.id);
    expect(ok.refreshToken).toBeTruthy();
    expect((await rejects(service().completeMfa({ mfaToken: token, code: "000000" })))?.code).toBe(
      "invalid_mfa_code",
    );
    expect(
      (await rejects(service().completeMfa({ mfaToken: "garbage", code: "123456" })))?.code,
    ).toBe("mfa_expired");
    clock += 6 * 60_000;
    expect(
      (await rejects(service().completeMfa({ mfaToken: token, code: await code(m.secret) })))?.code,
    ).toBe("mfa_expired");
  });

  it("does not accept the same code twice and rejects a challenge as an access token", async () => {
    const m = await enrolled();
    clock += 31_000;
    const a = (await rejects(service().signIn({ email: m.e, password: "password123" })))!.extra
      .mfa_token!;
    const c = await code(m.secret);
    await service().completeMfa({ mfaToken: a, code: c });
    const b = (await rejects(service().signIn({ email: m.e, password: "password123" })))!.extra
      .mfa_token!;
    expect((await rejects(service().completeMfa({ mfaToken: b, code: c })))?.code).toBe(
      "invalid_mfa_code",
    );
    const { verifyJwt } = await import("@/server/auth/jwt");
    expect(await verifyJwt(b, SECRET, Math.floor(clock / 1000))).toBeNull();
  });

  it("accepts each recovery code once and locks out repeated wrong codes", async () => {
    const m = await enrolled();
    const challenge = async () =>
      (await rejects(service().signIn({ email: m.e, password: "password123" })))!.extra.mfa_token!;
    const rc = m.recoveryCodes[0]!;
    await service().completeMfa({ mfaToken: await challenge(), code: rc.toUpperCase() });
    expect(
      (await rejects(service().completeMfa({ mfaToken: await challenge(), code: rc })))?.code,
    ).toBe("invalid_mfa_code");
    expect(await service().mfaStatus(m.id)).toEqual({ enabled: true, recoveryLeft: 9 });
    const t = await challenge();
    for (let i = 0; i < 8; i++)
      await rejects(service().completeMfa({ mfaToken: t, code: `${100000 + i}` }));
    expect(
      (await rejects(service().completeMfa({ mfaToken: t, code: m.recoveryCodes[1]! })))?.code,
    ).toBe("too_many_attempts");
  });

  it("turns off only with the password and a valid code, after which sign-in is single step", async () => {
    const m = await enrolled();
    expect(
      (
        await rejects(
          service().mfaDisable(m.id, { password: "wrong-password", code: await code(m.secret) }),
        )
      )?.code,
    ).toBe("invalid_credentials");
    expect(
      (await rejects(service().mfaDisable(m.id, { password: "password123", code: "000000" })))
        ?.code,
    ).toBe("invalid_mfa_code");
    await service().mfaDisable(m.id, { password: "password123", code: m.recoveryCodes[2]! });
    expect((await service().signIn({ email: m.e, password: "password123" })).user.mfa_enabled).toBe(
      false,
    );
  });

  it("serves the flow over HTTP and lets a platform admin reset a locked-out user", async () => {
    const m = await enrolled();
    const svc = service();
    const post = (path: string, body: unknown, bearer?: string) =>
      handleAuth(
        new Request(`https://x/api/auth/${path}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-lokalize-client": "1",
            ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
          },
          body: JSON.stringify(body),
        }),
        path,
        { service: svc, secret: SECRET },
      );
    const res = await post("signin", { email: m.e, password: "password123" });
    expect(res.status).toBe(401);
    const body = (await res.json()) as { code: string; mfa_token: string };
    expect(body.code).toBe("mfa_required");
    expect(res.headers.get("set-cookie")).toBeNull();
    clock += 31_000;
    const done = await post("signin/mfa", { mfaToken: body.mfa_token, code: await code(m.secret) });
    expect(done.status).toBe(200);
    expect(done.headers.get("set-cookie")).toContain("HttpOnly");
    expect((await post("mfa/status", {})).status).toBe(401);

    await db.admin.q("insert into public.platform_admins(user_id) values ($1)", [m.id]);
    await db.admin.q("select public.admin_reset_mfa($1, $1)", [m.id]);
    expect(await svc.mfaStatus(m.id)).toEqual({ enabled: false, recoveryLeft: 0 });
    expect((await svc.signIn({ email: m.e, password: "password123" })).user.id).toBe(m.id);
    await expect(db.admin.q("select public.admin_reset_mfa($1, $1)", [m.id])).rejects.toThrow(
      /no two-factor/,
    );
  });
});
