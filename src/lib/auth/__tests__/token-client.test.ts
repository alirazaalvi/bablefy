import { describe, expect, it, vi } from "vitest";
import { createTokenClient, type Post } from "../token-client";

const session = (token: string, expiresIn = 900) => ({
  status: 200,
  body: {
    access_token: token,
    expires_in: expiresIn,
    user: { id: "u1", email: "a@b.co", display_name: null },
  },
});
const unauth = { status: 401, body: { error: "expired", code: "invalid_refresh_token" } };

function setup(
  handlers: Record<
    string,
    (
      body: unknown,
      token?: string | null,
    ) => ReturnType<Post> | { status: number; body: Record<string, unknown> }
  >,
) {
  let t = 0;
  const calls: { path: string; body: unknown; token?: string | null | undefined }[] = [];
  const post: Post = async (path, body, token) => {
    calls.push({ path, body, token });
    const h = handlers[path];
    if (!h) throw new Error(`unexpected ${path}`);
    return h(body, token);
  };
  return { tokens: createTokenClient(post, () => t), calls, advance: (ms: number) => (t += ms) };
}

describe("token client", () => {
  it("restores the session from the refresh cookie on first use, once", async () => {
    const { tokens, calls } = setup({ "/api/auth/refresh": () => session("t1") });
    const [a, b] = await Promise.all([tokens.getSession(), tokens.getSession()]);
    expect(a?.accessToken).toBe("t1");
    expect(b?.accessToken).toBe("t1");
    expect(calls.filter((c) => c.path === "/api/auth/refresh")).toHaveLength(1);
    await tokens.getSession();
    expect(calls).toHaveLength(1);
  });

  it("is signed out when there is no valid refresh cookie", async () => {
    const { tokens } = setup({ "/api/auth/refresh": () => unauth });
    expect(await tokens.getSession()).toBeNull();
    expect(await tokens.accessToken()).toBeNull();
  });

  it("refreshes shortly before the access token expires and announces it", async () => {
    let n = 0;
    const { tokens, advance } = setup({ "/api/auth/refresh": () => session(`t${++n}`, 100) });
    const events: string[] = [];
    tokens.onChange((e) => events.push(e));
    expect(await tokens.accessToken()).toBe("t1");
    advance(60_000);
    expect(await tokens.accessToken()).toBe("t1");
    advance(40_000); // 10 s left: inside the 30 s skew
    expect(await tokens.accessToken()).toBe("t2");
    expect(events).toContain("TOKEN_REFRESHED");
  });

  it("signs out when a refresh is rejected after being signed in, but keeps the session on network errors", async () => {
    let mode: "ok" | "reject" | "offline" = "ok";
    const { tokens } = setup({
      "/api/auth/refresh": () => {
        if (mode === "offline") throw new Error("offline");
        return mode === "ok" ? session("t1") : unauth;
      },
    });
    const events: string[] = [];
    tokens.onChange((e) => events.push(e));
    await tokens.getSession();
    mode = "offline";
    expect((await tokens.refresh())?.accessToken).toBe("t1");
    mode = "reject";
    expect(await tokens.refresh()).toBeNull();
    expect(events).toContain("SIGNED_OUT");
  });

  it("signs in and out, sending the access token on sign-out", async () => {
    const signout = vi.fn(() => ({ status: 200, body: { ok: true } }));
    const { tokens } = setup({
      "/api/auth/signin": () => session("in"),
      "/api/auth/signout": signout,
    });
    const r = await tokens.signIn("a@b.co", "pw");
    expect("session" in r && r.session.user.email).toBe("a@b.co");
    await tokens.signOut(true);
    expect(signout).toHaveBeenCalledWith({ scope: "global" }, "in");
    expect(tokens.peek()).toBeNull();
  });

  it("reports sign-in failures with the server's code", async () => {
    const { tokens } = setup({
      "/api/auth/signin": () => ({
        status: 400,
        body: { error: "Invalid login credentials", code: "invalid_credentials" },
      }),
    });
    expect(await tokens.signIn("a@b.co", "x")).toEqual({
      error: { message: "Invalid login credentials", code: "invalid_credentials", status: 400 },
    });
    expect(tokens.peek()).toBeNull();
  });

  it("turns network failures into a readable error", async () => {
    const { tokens } = setup({ "/api/auth/signup": () => Promise.reject(new Error("down")) });
    const r = await tokens.signUp("a@b.co", "password1");
    expect("error" in r && r.error.code).toBe("network");
  });

  describe("after verifying an email address", () => {
    const user = (verified: boolean) => ({
      status: 200,
      body: {
        access_token: verified ? "fresh" : "stale",
        expires_in: 900,
        user: { id: "u1", email: "a@b.co", display_name: null, email_verified: verified },
      },
    });

    it("refreshes the session so the user is shown as verified", async () => {
      let verified = false;
      const { tokens } = setup({
        "/api/auth/refresh": () => user(verified),
        "/api/auth/verify": () => ((verified = true), { status: 200, body: {} }),
      });
      await tokens.getSession();
      expect(tokens.peek()?.user.email_verified).toBe(false);
      expect(await tokens.verifyEmail("tok")).toBeNull();
      expect(tokens.peek()?.user.email_verified).toBe(true);
    });

    it("does not keep a stale claim when the session was still being restored while the link was verified", async () => {
      let verified = false;
      let releaseFirst!: () => void;
      const firstRefreshHeld = new Promise<void>((r) => (releaseFirst = r));
      let refreshes = 0;
      const { tokens } = setup({
        // The page-load refresh reads the account before the verification is recorded, and answers late.
        "/api/auth/refresh": async () => {
          refreshes++;
          if (refreshes === 1) {
            const answer = user(verified);
            await firstRefreshHeld;
            return answer;
          }
          return user(verified);
        },
        "/api/auth/verify": () => ((verified = true), { status: 200, body: {} }),
      });
      const restoring = tokens.getSession(); // starts the first refresh, with the old claim
      const verifying = tokens.verifyEmail("tok");
      releaseFirst();
      await Promise.all([restoring, verifying]);
      expect(refreshes).toBe(2);
      expect(tokens.peek()?.user.email_verified).toBe(true);
    });

    it("reports an invalid link without touching the session", async () => {
      const { tokens, calls } = setup({
        "/api/auth/refresh": () => user(false),
        "/api/auth/verify": () => ({
          status: 400,
          body: { error: "expired", code: "invalid_token" },
        }),
      });
      await tokens.getSession();
      expect(await tokens.verifyEmail("bad")).toMatchObject({ code: "invalid_token" });
      expect(calls.filter((c) => c.path === "/api/auth/refresh")).toHaveLength(1);
    });
  });
});

it("exposes only the installation-wide reset unavailable response", async () => {
  const unavailable = setup({
    "/api/auth/reset": () => ({
      status: 503,
      body: { error: "Password recovery unavailable", code: "mail_unavailable" },
    }),
  });
  expect(await unavailable.tokens.requestReset("known@example.test")).toMatchObject({
    status: 503,
    code: "mail_unavailable",
  });
  const other = setup({
    "/api/auth/reset": () => ({
      status: 404,
      body: { error: "User not found", code: "not_found" },
    }),
  });
  expect(await other.tokens.requestReset("unknown@example.test")).toBeNull();
});
