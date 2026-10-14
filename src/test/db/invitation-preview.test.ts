// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasDb, useDb } from "./harness";

// Supports TEAM-3: anonymous token holders can see the invitation context, nothing else.
describe.skipIf(!hasDb)("invitation preview", () => {
  const db = useDb();

  it("shows organization, role and state for a valid token and nothing for unknown ones", async () => {
    const owner = await db.user();
    const org = await db.org(owner, "Acme Corp");
    const [{ r }] = await (
      await db.as(owner)
    ).q<{ r: { id: string; token: string } }>(
      "select public.create_invitation($1, 'new@x.com', 'reviewer') as r",
      [org],
    );
    const anon = await db.anon();
    expect(await anon.q("select * from public.preview_invitation($1)", [r.token])).toEqual([
      {
        email: "new@x.com",
        org_name: "Acme Corp",
        role: "reviewer",
        status: "pending",
        expired: false,
      },
    ]);
    expect(await anon.q("select * from public.preview_invitation('bogus')")).toEqual([]);
    await (await db.as(owner)).q("select public.revoke_invitation($1)", [r.id]);
    expect(
      (
        await anon.q<{ status: string }>("select status from public.preview_invitation($1)", [
          r.token,
        ])
      )[0]?.status,
    ).toBe("revoked");
    expect(await anon.err("select * from public.invitations")).toMatch(/permission denied/);
  });
});
