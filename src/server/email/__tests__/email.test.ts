// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createEmailSender, invitationEmail } from "@/server/email/sender";
import { sendInvitationEmail } from "@/server/email/invitation";

// Covers TEAM-2: invitation emails go only to the invited address, only for pending invitations created by the caller.
describe("email sender", () => {
  it("is unavailable until configured", () => {
    expect(createEmailSender({})).toBeNull();
    expect(createEmailSender({ EMAIL_API_KEY: "k" })).toBeNull();
  });

  it("posts the message to the provider with bearer auth and fails clearly on rejection", async () => {
    const f = vi.fn(async () => new Response("{}", { status: 200 }));
    const s = createEmailSender(
      { EMAIL_API_KEY: "key", EMAIL_FROM: "Bablefy <no-reply@x.dev>" },
      f as never,
    )!;
    await s.send({ to: "a@x.com", subject: "S", html: "<p>h</p>", text: "t" });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect((init.headers as Record<string, string>)["Authorization"]).toBe("Bearer key");
    expect(JSON.parse(init.body as string)).toMatchObject({
      from: "Bablefy <no-reply@x.dev>",
      to: ["a@x.com"],
      subject: "S",
    });
    const bad = createEmailSender(
      { EMAIL_API_KEY: "key", EMAIL_FROM: "f" },
      (async () => new Response("no", { status: 422 })) as never,
    )!;
    await expect(bad.send({ to: "a@x.com", subject: "S", html: "", text: "" })).rejects.toThrow(
      "HTTP 422",
    );
  });

  it("escapes HTML in the invitation template", () => {
    const m = invitationEmail({
      orgName: "<b>Evil</b>",
      role: "translator",
      link: "https://app/x?a=1&b=2",
    });
    expect(m.html).toContain("&lt;b&gt;Evil&lt;/b&gt;");
    expect(m.html).toContain("a=1&amp;b=2");
    expect(m.text).toContain("https://app/x?a=1&b=2");
    expect(m.subject).toBe("Join <b>Evil</b> on Bablefy");
  });
});

describe("sendInvitationEmail", () => {
  const invitation = {
    email: "new@x.com",
    role: "translator",
    status: "pending",
    invited_by: "u1",
    expires_at: new Date(Date.now() + 86_400_000).toISOString(),
    organizations: { name: "Acme" },
  };
  const admin = (inv: Record<string, unknown> | null) => ({
    rpc: async () => ({ data: "hash", error: null }),
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: inv, error: null }) }) }),
    }),
  });
  const token = "t".repeat(40);

  it("emails the invited address with an accept link", async () => {
    const send = vi.fn(async () => {});
    const out = await sendInvitationEmail(
      {
        admin: admin(invitation),
        sender: { send },
        userId: "u1",
        origin: "https://app.example.com",
      },
      { token },
    );
    expect(out).toEqual({ sent: true });
    const arg = send.mock.calls[0] as unknown as [{ to: string; text: string }];
    expect(arg[0].to).toBe("new@x.com");
    expect(arg[0].text).toContain(`https://app.example.com/accept-invite?token=${token}`);
  });

  it("returns the link when no provider is configured", async () => {
    const out = await sendInvitationEmail(
      { admin: admin(invitation), sender: null, userId: "u1", origin: "https://app" },
      { token },
    );
    expect(out).toEqual({ sent: false, link: `https://app/accept-invite?token=${token}` });
  });

  it("refuses other users' invitations, unknown tokens and non-pending invitations", async () => {
    const base = { sender: { send: vi.fn() }, origin: "https://app" };
    await expect(
      sendInvitationEmail({ ...base, admin: admin(invitation), userId: "intruder" }, { token }),
    ).rejects.toThrow(/not found/);
    await expect(
      sendInvitationEmail({ ...base, admin: admin(null), userId: "u1" }, { token }),
    ).rejects.toThrow(/not found/);
    await expect(
      sendInvitationEmail(
        { ...base, admin: admin({ ...invitation, status: "revoked" }), userId: "u1" },
        { token },
      ),
    ).rejects.toThrow(/no longer pending/);
    await expect(
      sendInvitationEmail(
        {
          ...base,
          admin: admin({ ...invitation, expires_at: new Date(Date.now() - 1000).toISOString() }),
          userId: "u1",
        },
        { token },
      ),
    ).rejects.toThrow(/no longer pending/);
    expect(base.sender.send).not.toHaveBeenCalled();
  });
});

it("returns a manual link and a safe delivery-failed state when the provider throws", async () => {
  const invitation = {
    email: "new@example.test",
    role: "translator",
    status: "pending",
    invited_by: "u1",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
  };
  const admin = {
    rpc: async () => ({ data: "hash", error: null }),
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: invitation, error: null }) }),
      }),
    }),
  };
  const out = await sendInvitationEmail(
    {
      admin,
      sender: {
        send: async () => {
          throw new Error("secret-value");
        },
      },
      userId: "u1",
      origin: "https://app.example.test",
    },
    { token: "test-token" },
  ).catch(() => ({ sent: "threw" }));
  expect(out).toEqual({
    sent: false,
    link: "https://app.example.test/accept-invite?token=test-token",
    reason: "delivery_failed",
  });
  expect(JSON.stringify(out)).not.toContain("secret-value");
});

it("does not expose provider network errors containing secrets", async () => {
  const sender = createEmailSender(
    { EMAIL_API_KEY: "secret-value", EMAIL_FROM: "from@example.test" },
    async () => {
      throw new Error("network secret-value");
    },
  );
  const error = await sender!
    .send({ to: "a@example.test", subject: "x", text: "x", html: "x" })
    .catch((value) => value as Error);
  expect(String(error)).not.toContain("secret-value");
  expect(String(error)).toMatch(/delivery/i);
});

it("sets a timeout on email delivery requests", async () => {
  const request = vi.fn(async (_url: string, _init?: RequestInit) => new Response("{}"));
  const sender = createEmailSender(
    { EMAIL_API_KEY: "key", EMAIL_FROM: "from@example.test" },
    request as typeof fetch,
  );
  await sender!.send({ to: "a@example.test", subject: "x", text: "x", html: "x" });
  expect(request.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
});
