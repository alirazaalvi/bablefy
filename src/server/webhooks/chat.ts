// Slack / Microsoft Teams payloads for webhook events: short, plain-text messages with no markup from user content.

export type ChatFormat = "slack" | "teams";

const clean = (v: unknown, max = 200) =>
  String(v ?? "")
    .split("")
    .map((c) => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? " " : c))
    .join("")
    .replace(/ {2,}/g, " ")
    .replace(/[<>&]/g, (c) => ({ "<": "‹", ">": "›", "&": "＆" })[c]!)
    .trim()
    .slice(0, max);

/** One line describing an event. Unknown events fall back to their name. */
export function chatText(event: string, data: Record<string, unknown>): string {
  const where = `${clean(data["key"])} (${clean(data["locale"])}) in ${clean(data["project"])}`;
  switch (event) {
    case "translation.approved":
      return `✅ Approved: ${where}`;
    case "translation.rejected":
      return `❌ Rejected: ${where}${data["reason"] ? ` — ${clean(data["reason"])}` : ""}`;
    case "suggestion.created":
      return `💡 New suggestion for ${where}: “${clean(data["value"], 120)}”`;
    case "task.created":
      return `📋 New ${clean(data["kind"])} task “${clean(data["title"], 120)}” for ${clean(data["locale"])} in ${clean(data["project"])}${data["due_date"] ? `, due ${clean(data["due_date"], 10)}` : ""}`;
    case "translation.needs_attention":
      return `⚠️ Needs attention (AI score ${clean(data["score"], 3)}): ${where}${data["summary"] ? ` — ${clean(data["summary"])}` : ""}`;
    case "digest.weekly":
      // Says it is AI-written to whoever reads the chat (EU AI Act, Article 50).
      return `📊 Weekly localization digest (AI-generated): ${clean(data["summary"], 1200)}`;
    case "run.finished":
      return `⚙️ Workflow run ${clean(data["status"])}`;
    case "import.completed":
      return `📥 Import completed`;
    default:
      return clean(event);
  }
}

export function chatBody(format: ChatFormat, event: string, data: Record<string, unknown>) {
  const text = chatText(event, data);
  if (format === "slack") return { text };
  // Teams "Workflows" webhooks take an Adaptive Card in a message envelope.
  return {
    type: "message",
    attachments: [
      {
        contentType: "application/vnd.microsoft.card.adaptive",
        content: {
          $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
          type: "AdaptiveCard",
          version: "1.4",
          body: [{ type: "TextBlock", text, wrap: true }],
        },
      },
    ],
  };
}
