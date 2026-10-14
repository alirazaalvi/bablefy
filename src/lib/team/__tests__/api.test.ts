import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseMock } from "@/test/helpers/supabase-mock";

vi.mock("@/integrations/supabase/client", async () => ({
  supabase: (await import("@/test/helpers/supabase-mock")).supabaseMock.client,
}));

import * as api from "@/lib/team/api";

// Covers TEAM-1..TEAM-8 and TEN-4 client API.
describe("team api", () => {
  beforeEach(() => supabaseMock.reset());

  it("loads the member directory from list_members", async () => {
    supabaseMock.onRpc("list_members", () => [
      {
        user_id: "u1",
        display_name: "Maria",
        email: "m@x.com",
        role: "translator",
        last_active_at: null,
        joined_at: "2026-01-01",
      },
    ]);
    expect((await api.fetchMembers("org1"))[0]).toMatchObject({
      email: "m@x.com",
      role: "translator",
    });
    expect(supabaseMock.rpcCalls[0]).toEqual({ name: "list_members", args: { _org: "org1" } });
  });

  it("validates invitations before calling the backend", async () => {
    expect(api.validateInvite("not-an-email", "viewer")).toMatch(/valid email/);
    expect(api.validateInvite("a@x.com", "owner")).toMatch(/Owners cannot be invited/);
    expect(api.validateInvite(" a@x.com ", "viewer")).toBeNull();
    await expect(api.createInvitation("org1", "bad", "viewer")).rejects.toThrow(/valid email/);
    expect(supabaseMock.rpcCalls).toEqual([]);
  });

  it("creates, resends, revokes and accepts invitations through RPCs", async () => {
    supabaseMock.onRpc("create_invitation", () => ({
      id: "i1",
      token: "tok",
      expires_at: "x",
      email: "a@x.com",
    }));
    expect((await api.createInvitation("org1", " a@x.com ", "translator")).token).toBe("tok");
    await api.resendInvitation("i1");
    await api.revokeInvitation("i1");
    await api.acceptInvitation("tok");
    expect(supabaseMock.rpcCalls.map((c) => [c.name, c.args])).toEqual([
      ["create_invitation", { _org: "org1", _email: "a@x.com", _role: "translator" }],
      ["resend_invitation", { _id: "i1" }],
      ["revoke_invitation", { _id: "i1" }],
      ["accept_invitation", { _token: "tok" }],
    ]);
  });

  it("surfaces duplicate and permission errors with the backend message", async () => {
    supabaseMock.onRpc("create_invitation", () => ({
      data: null,
      error: { message: "A pending invitation already exists for this email" },
    }));
    await expect(api.createInvitation("org1", "a@x.com", "viewer")).rejects.toThrow(
      "A pending invitation already exists for this email",
    );
  });

  it("lists only pending invitations for the organization", async () => {
    supabaseMock.onTable("invitations", () => [
      {
        id: "i1",
        email: "a@x.com",
        role: "viewer",
        status: "pending",
        expires_at: "x",
        created_at: "y",
      },
    ]);
    expect(await api.fetchInvitations("org1")).toHaveLength(1);
    expect(supabaseMock.calls[0]?.filters).toEqual(
      expect.arrayContaining([
        ["eq", "org_id", "org1"],
        ["eq", "status", "pending"],
      ]),
    );
  });

  it("previews an invitation for a token", async () => {
    supabaseMock.onRpc("preview_invitation", () => [
      { email: "a@x.com", org_name: "Acme", role: "viewer", status: "pending", expired: false },
    ]);
    expect(await api.previewInvitation("tok")).toMatchObject({ org_name: "Acme" });
    supabaseMock.onRpc("preview_invitation", () => []);
    expect(await api.previewInvitation("nope")).toBeNull();
  });

  it("runs role changes, removal, leaving and ownership transfer through RPCs", async () => {
    await api.changeMemberRole("org1", "u2", "manager");
    await api.removeMember("org1", "u2");
    await api.leaveOrganization("org1");
    await api.transferOwnership("org1", "u3");
    expect(supabaseMock.rpcCalls.map((c) => c.name)).toEqual([
      "change_member_role",
      "remove_member",
      "leave_organization",
      "transfer_ownership",
    ]);
  });

  it("builds the permission matrix and refuses to edit the owner row", async () => {
    supabaseMock.onTable("permissions", () => [
      { key: "translations.ai", description: "Run AI translation" },
    ]);
    supabaseMock.onTable("role_permissions", (c) =>
      c.op === "select"
        ? [
            { role: "translator", permission: "translations.ai", allowed: true },
            { role: "viewer", permission: "translations.ai", allowed: false },
          ]
        : null,
    );
    const m = await api.fetchMatrix("org1");
    expect(m.matrix["translations.ai"]).toEqual({ translator: true, viewer: false });
    await api.setPermission("org1", "viewer", "translations.ai", true);
    const upd = supabaseMock.calls.find((c) => c.op === "update")!;
    expect(upd.payload).toEqual({ allowed: true });
    expect(upd.filters).toEqual(
      expect.arrayContaining([
        ["eq", "role", "viewer"],
        ["eq", "permission", "translations.ai"],
      ]),
    );
    await expect(api.setPermission("org1", "owner", "audit.read", false)).rejects.toThrow(
      /Owner permissions/,
    );
  });

  it("manages language assignments and the restriction flag", async () => {
    supabaseMock.onTable("language_assignments", () => [
      { id: "a1", project_id: "p1", user_id: "u1", source_locale: "en-US", target_locale: "es" },
    ]);
    expect(await api.fetchAssignments("org1")).toHaveLength(1);
    await api.addAssignment("org1", {
      project_id: "p1",
      user_id: "u1",
      source_locale: "en-US",
      target_locale: "de",
    });
    expect(supabaseMock.calls.find((c) => c.op === "insert")?.payload).toEqual({
      org_id: "org1",
      project_id: "p1",
      user_id: "u1",
      source_locale: "en-US",
      target_locale: "de",
    });
    await api.removeAssignment("a1");
    await api.setRestriction("org1", true);
    expect(
      supabaseMock.calls.find((c) => c.table === "organizations" && c.op === "update")?.payload,
    ).toEqual({ restrict_language_pairs: true });
    supabaseMock.onTable("organizations", () => ({ restrict_language_pairs: true }));
    expect(await api.fetchRestriction("org1")).toBe(true);
  });
});
