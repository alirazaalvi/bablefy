// Email delivery behind a small interface so the transactional provider is swappable (design D13).

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}
export interface EmailSender {
  send(message: EmailMessage): Promise<void>;
}

export interface EmailEnv {
  EMAIL_API_KEY?: string | undefined;
  EMAIL_FROM?: string | undefined;
  EMAIL_API_URL?: string | undefined;
}

/**
 * Default provider: Resend-compatible HTTP API. Returns null when not configured so callers can
 * degrade to showing a copyable link instead of silently dropping the message.
 */
export function createEmailSender(
  env: EmailEnv,
  fetchImpl: typeof fetch = fetch,
): EmailSender | null {
  if (!env.EMAIL_API_KEY || !env.EMAIL_FROM) return null;
  const url = env.EMAIL_API_URL ?? "https://api.resend.com/emails";
  return {
    async send(m) {
      let res: Response;
      try {
        res = await fetchImpl(url, {
          method: "POST",
          signal: AbortSignal.timeout(10_000),
          headers: {
            Authorization: `Bearer ${env.EMAIL_API_KEY}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from: env.EMAIL_FROM,
            to: [m.to],
            subject: m.subject,
            html: m.html,
            text: m.text,
          }),
        });
      } catch {
        throw new Error("Email delivery failed");
      }
      if (!res.ok) throw new Error(`Email provider rejected the message (HTTP ${res.status})`);
    },
  };
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function invitationEmail(p: {
  orgName: string;
  role: string;
  link: string;
  inviter?: string | null;
}): Omit<EmailMessage, "to"> {
  const who = p.inviter ? `${p.inviter} invited you` : "You have been invited";
  const subject = `Join ${p.orgName} on Bablefy`;
  const text = `${who} to join ${p.orgName} as ${p.role}.\n\nAccept the invitation: ${p.link}\n\nThe link expires in 7 days.`;
  const html = `<p>${esc(who)} to join <strong>${esc(p.orgName)}</strong> as ${esc(p.role)}.</p><p><a href="${esc(p.link)}">Accept the invitation</a></p><p>The link expires in 7 days.</p>`;
  return { subject, html, text };
}
