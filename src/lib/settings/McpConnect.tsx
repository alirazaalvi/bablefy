import { useEffect, useState } from "react";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { KEY_PLACEHOLDER, MCP_PATH, mcpSnippets, SCOPE_HELP } from "@/lib/settings/mcp-config";

/** How to connect an AI agent to this organization over MCP. With a key at hand the snippets contain it. */
export function McpConnect({
  apiKey,
  defaultOpen = false,
}: {
  apiKey?: string;
  defaultOpen?: boolean;
}) {
  const [origin, setOrigin] = useState("https://<your-host>");
  useEffect(() => setOrigin(window.location.origin), []);
  const snippets = mcpSnippets(origin, apiKey ?? KEY_PLACEHOLDER);
  return (
    <details className="rounded-md border border-border p-3 text-sm" open={defaultOpen}>
      <summary className="cursor-pointer font-medium">Connect an AI agent (MCP)</summary>
      <div className="mt-3 space-y-3">
        <p className="text-xs text-muted-foreground">
          Claude, Cursor and other agents can read and propose translations through the Model
          Context Protocol. Server address: <code className="font-mono">{origin + MCP_PATH}</code>
          {apiKey ? "" : `. Replace ${KEY_PLACEHOLDER} with a key you create here.`}
        </p>
        {snippets.map((s) => (
          <div
            key={s.id}
            className="space-y-1"
            role="group"
            aria-label={`MCP setup for ${s.title}`}
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium">
                {s.title} <span className="font-normal text-muted-foreground">· {s.where}</span>
              </p>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-label={`Copy setup for ${s.title}`}
                onClick={() =>
                  navigator.clipboard?.writeText(s.text).then(() => toast.success("Copied"))
                }
              >
                <Copy />
              </Button>
            </div>
            <pre className="overflow-x-auto rounded bg-muted p-2 text-xs">{s.text}</pre>
          </div>
        ))}
        <ul className="space-y-0.5 text-xs text-muted-foreground">
          {Object.entries(SCOPE_HELP).map(([scope, help]) => (
            <li key={scope}>
              <span className="font-mono">{scope}</span>: {help}
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}
