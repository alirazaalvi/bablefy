/* eslint-disable @typescript-eslint/no-explicit-any -- tool results are JSON of many shapes; each test asserts the fields it uses */
import { expect, type APIRequestContext, type Page } from "@playwright/test";

/** Creates an API key in Settings with the given scopes and returns the secret (shown once). */
export async function createApiKey(page: Page, name: string, scopes: string[]): Promise<string> {
  await page.goto("/settings");
  await page.getByRole("button", { name: "Create API key" }).click();
  const dialog = page.getByRole("dialog", { name: "Create API key" });
  await dialog.getByRole("textbox", { name: /name/i }).fill(name);
  for (const s of ["read", "propose", "write"]) {
    const box = dialog.getByRole("checkbox", { name: s, exact: true });
    if ((await box.isChecked()) !== scopes.includes(s)) await box.click();
  }
  await dialog.getByRole("button", { name: "Create key" }).click();
  const reveal = page.getByRole("dialog", { name: "Copy your API key" });
  const key = await reveal.getByRole("textbox", { name: "API key" }).inputValue();
  expect(key).toMatch(/^lk_[A-Za-z0-9_]+$/);
  await reveal.getByRole("button", { name: "Close" }).click();
  return key;
}

interface Rpc {
  jsonrpc: "2.0";
  id?: number;
  result?: any;
  error?: { code: number; message: string };
}

/** A minimal MCP client over HTTP: the same requests and headers a real client such as Claude or Cursor sends. */
export function mcpClient(request: APIRequestContext, key: string | null) {
  let n = 0;
  const headers = () => ({
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": "2025-06-18",
    ...(key ? { authorization: `Bearer ${key}` } : {}),
  });
  const post = (data: unknown) => request.post("/api/public/mcp", { headers: headers(), data });
  const rpc = async (method: string, params?: Record<string, unknown>): Promise<Rpc> => {
    const res = await post({ jsonrpc: "2.0", id: ++n, method, ...(params ? { params } : {}) });
    expect(res.status(), `${method} status`).toBe(200);
    return (await res.json()) as Rpc;
  };
  return {
    post,
    rpc,
    /** The handshake every client performs first. */
    async initialize() {
      const init = await rpc("initialize", {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "playwright", version: "1.0.0" },
      });
      const done = await post({ jsonrpc: "2.0", method: "notifications/initialized" });
      expect(done.status()).toBe(202);
      return init.result as {
        protocolVersion: string;
        serverInfo: { name: string };
        capabilities: Record<string, unknown>;
        instructions: string;
      };
    },
    async tools(): Promise<string[]> {
      return ((await rpc("tools/list")).result.tools as { name: string }[]).map((t) => t.name);
    },
    /** Calls a tool and parses its JSON text result. */
    async call<T = any>(name: string, args: Record<string, unknown> = {}) {
      const r = await rpc("tools/call", { name, arguments: args });
      if (r.error) return { protocolError: r.error, isError: true as const, value: undefined as T };
      const text = r.result.content[0].text as string;
      return {
        isError: r.result.isError === true,
        value: JSON.parse(text) as T,
        protocolError: undefined,
      };
    },
  };
}
