import { invitationEmail, type EmailSender } from "@/server/email/sender";

type Result<T> = PromiseLike<{ data: T | null; error: { message: string } | null }>;
export interface InvitationAdmin {
  rpc(name: "hash_token", args: { _token: string }): Result<string>;
  from(table: string): {
    select(cols: string): {
      eq(col: string, v: unknown): { maybeSingle(): Result<Record<string, unknown>> };
    };
  };
}

/** Result when no provider is configured: the inviter gets the link to share manually. */
export type SendOutcome =
  { sent: true } | { sent: false; link: string; reason?: "delivery_failed" };

export async function sendInvitationEmail(
  deps: { admin: InvitationAdmin; sender: EmailSender | null; userId: string; origin: string },
  input: { token: string },
): Promise<SendOutcome> {
  const hash = await deps.admin.rpc("hash_token", { _token: input.token });
  if (hash.error || !hash.data) throw new Error("Invitation not found");
  const { data: inv } = await deps.admin
    .from("invitations")
    .select("email, role, status, invited_by, expires_at, organizations(name)")
    .eq("token_hash", hash.data)
    .maybeSingle();
  // Only the member who created the invitation may trigger delivery, and only to the invited address.
  if (!inv || inv["invited_by"] !== deps.userId) throw new Error("Invitation not found");
  if (inv["status"] !== "pending" || new Date(String(inv["expires_at"])) < new Date())
    throw new Error("This invitation is no longer pending");
  const link = `${deps.origin}/accept-invite?token=${encodeURIComponent(input.token)}`;
  if (!deps.sender) return { sent: false, link };
  const org = inv["organizations"] as { name: string } | null;
  const msg = invitationEmail({
    orgName: org?.name ?? "your organization",
    role: String(inv["role"]),
    link,
  });
  try {
    await deps.sender.send({ to: String(inv["email"]), ...msg });
    return { sent: true };
  } catch {
    console.error("[email] invitation delivery failed");
    return { sent: false, link, reason: "delivery_failed" };
  }
}
