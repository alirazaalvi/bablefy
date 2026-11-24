// Ready-to-paste connection settings for the MCP server, so connecting an AI agent is a copy and a paste.
export const MCP_PATH = "/api/public/mcp";
export const KEY_PLACEHOLDER = "<your API key>";

export interface McpSnippet {
  id: "claude-code" | "cursor" | "claude-desktop";
  title: string;
  /** Where to put it. */
  where: string;
  text: string;
}

/** `origin` is the app's own address (https://host, no trailing slash); `key` is the real key when it is at hand. */
export function mcpSnippets(origin: string, key: string = KEY_PLACEHOLDER): McpSnippet[] {
  const url = `${origin.replace(/\/+$/, "")}${MCP_PATH}`;
  const header = `Authorization: Bearer ${key}`;
  return [
    {
      id: "claude-code",
      title: "Claude Code",
      where: "Run in a terminal",
      text: `claude mcp add --transport http bablefy ${url} --header "${header}"`,
    },
    {
      id: "cursor",
      title: "Cursor and most other clients",
      where: "Add to the client's MCP settings (mcp.json)",
      text: JSON.stringify(
        {
          mcpServers: {
            bablefy: { type: "http", url, headers: { Authorization: `Bearer ${key}` } },
          },
        },
        null,
        2,
      ),
    },
    {
      id: "claude-desktop",
      title: "Claude Desktop",
      where: "Add to claude_desktop_config.json (uses the mcp-remote bridge)",
      text: JSON.stringify(
        {
          mcpServers: {
            bablefy: { command: "npx", args: ["-y", "mcp-remote", url, "--header", header] },
          },
        },
        null,
        2,
      ),
    },
  ];
}

/** What a key can do over MCP, in the words the key dialog uses. */
export const SCOPE_HELP: Record<string, string> = {
  read: "Look at projects, strings, glossary terms and the review queue.",
  propose:
    "Also suggest translations. A person accepts them; live text never changes. The safe choice for agents.",
  write: "Also save drafts, run AI translation and review, and answer the AI's questions.",
};
