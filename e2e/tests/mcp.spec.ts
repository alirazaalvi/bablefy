import { expect, test } from "@playwright/test";
import {
  addKey,
  createProject,
  signUpVerifiedWithOrg,
  signUpWithOrg,
  sql,
  uniqueEmail,
} from "../support/app";
import { createApiKey, mcpClient } from "../support/mcp";

test.describe("MCP server for AI agents", () => {
  test("Settings gives a ready-to-paste setup that contains the new key and the server address", async ({
    page,
  }) => {
    await signUpWithOrg(page, uniqueEmail(), "Connect Co");
    await page.goto("/settings");
    const generic = page.getByText("Connect an AI agent (MCP)");
    await generic.click();
    await expect(page.getByText("/api/public/mcp").first()).toBeVisible();
    await expect(page.getByRole("group", { name: "MCP setup for Claude Code" })).toContainText(
      "<your API key>",
    );

    const key = await createApiKey(page, "assistant", ["read", "propose"]);
    // The key dialog was closed; create another and look at the setup while it is open.
    await page.getByRole("button", { name: "Create API key" }).click();
    const dialog = page.getByRole("dialog", { name: "Create API key" });
    await dialog.getByRole("textbox", { name: /name/i }).fill("second");
    await dialog.getByRole("button", { name: "Create key" }).click();
    const reveal = page.getByRole("dialog", { name: "Copy your API key" });
    const second = await reveal.getByRole("textbox", { name: "API key" }).inputValue();
    expect(second).not.toBe(key);
    await reveal.getByText("Connect an AI agent (MCP)").click();
    const code = reveal.getByRole("group", { name: "MCP setup for Claude Code" });
    await expect(code).toContainText(`claude mcp add --transport http bablefy`);
    await expect(code).toContainText("/api/public/mcp");
    await expect(code).toContainText(`Authorization: Bearer ${second}`);
    await expect(code).not.toContainText("<your API key>");
    await expect(
      reveal.getByRole("group", { name: "MCP setup for Cursor and most other clients" }),
    ).toContainText(`"Authorization": "Bearer ${second}"`);
    await expect(reveal.getByRole("group", { name: "MCP setup for Claude Desktop" })).toContainText(
      "mcp-remote",
    );
  });

  test("an agent with a write key reads, translates, reviews and is recorded in the audit log", async ({
    page,
    request,
  }) => {
    await signUpVerifiedWithOrg(page, uniqueEmail(), "Agent Co");
    await createProject(page, "agent-app", "es");
    await addKey(page, "agent.hello", "Hello");
    await addKey(page, "agent.bye", "Goodbye");
    const key = await createApiKey(page, "claude", ["read", "propose", "write"]);
    const mcp = mcpClient(request, key);

    const init = await mcp.initialize();
    expect(init).toMatchObject({
      protocolVersion: "2025-06-18",
      serverInfo: { name: "bablefy" },
      capabilities: { tools: {} },
    });
    expect(init.instructions).toContain("propose_translation");
    expect(await mcp.rpc("ping")).toMatchObject({ result: {} });
    expect(await mcp.tools()).toEqual(
      expect.arrayContaining([
        "list_projects",
        "project_overview",
        "find_strings",
        "get_string",
        "glossary_lookup",
        "review_queue",
        "open_questions",
        "autopilot_accuracy",
        "propose_translation",
        "save_draft",
        "ai_translate",
        "ai_review",
        "answer_question",
      ]),
    );

    const { projects } = (await mcp.call("list_projects")).value;
    expect(projects).toHaveLength(1);
    const projectId = projects[0].id as string;
    expect((await mcp.call("project_overview", { projectId })).isError).toBe(false);

    const found = (await mcp.call("find_strings", { projectId, query: "hello" })).value;
    const hello = found.results.find((s: { name: string }) => s.name === "agent.hello");
    expect(hello).toBeTruthy();
    const detail = (await mcp.call("get_string", { projectId, keyId: hello.id })).value;
    expect(detail.key).toMatchObject({ name: "agent.hello", source_text: "Hello" });
    expect(detail.sourceLocale).toBe("en-US");
    expect(detail.translations.map((t: { locale: string }) => t.locale)).toEqual(["es"]);
    expect(
      (await mcp.call("glossary_lookup", { projectId, locale: "es", text: "Hello" })).value,
    ).toEqual({
      terms: [],
    });

    // Fill-only translation with the organization's AI.
    const tr = (
      await mcp.call("ai_translate", {
        projectId,
        items: [{ keyId: hello.id, locale: "es" }],
        context: "A greeting on the welcome screen",
      })
    ).value;
    expect(tr.results[0]).toMatchObject({ status: "ai", value: "ES(Hello)" });
    const again = (
      await mcp.call("ai_translate", { projectId, items: [{ keyId: hello.id, locale: "es" }] })
    ).value;
    expect(again.results[0].status).toBe("skipped");

    const review = (await mcp.call("review_queue", { projectId })).value;
    expect(Array.isArray(review.translations)).toBe(true);

    // save_draft fills an empty string and refuses to replace existing text.
    const bye = (await mcp.call("find_strings", { projectId, query: "agent.bye" })).value
      .results[0];
    expect(
      (await mcp.call("save_draft", { projectId, keyId: bye.id, locale: "es", value: "Adiós" }))
        .value,
    ).toEqual({ saved: true });
    const refused = await mcp.call("save_draft", {
      projectId,
      keyId: bye.id,
      locale: "es",
      value: "Chao",
    });
    expect(refused.isError).toBe(true);
    expect(refused.value).toMatchObject({
      error: expect.stringContaining("already has a translation"),
    });

    // What the agent did is what a person sees.
    await page.goto("/strings");
    await page
      .getByRole("row", { name: /^agent\.hello\b/ })
      .getByRole("button", { name: "Edit" })
      .click();
    const editor = page.getByRole("dialog", { name: "agent.hello" });
    await expect(editor.getByRole("textbox", { name: "Translation (es)" })).toHaveValue(
      "ES(Hello)",
    );
    await editor.getByRole("button", { name: "Close editor" }).click();

    // Every write is recorded against the key, nothing in the audit trail carries the secret.
    const audit = await sql<{ action: string; summary: { tool: string } }>(
      "select action, summary from public.audit_log where action like 'mcp.tool%' order by seq",
    );
    const mine = audit.filter((a) => ["ai_translate", "save_draft"].includes(a.summary.tool));
    expect(mine.map((a) => `${a.summary.tool}:${a.action}`)).toEqual([
      "ai_translate:mcp.tool",
      "ai_translate:mcp.tool",
      "save_draft:mcp.tool",
      "save_draft:mcp.tool_failed",
    ]);
    expect(JSON.stringify(audit)).not.toContain(key);
  });

  test("a suggestion from an agent is labelled with its reason, and a person decides", async ({
    page,
    request,
  }) => {
    await signUpWithOrg(page, uniqueEmail(), "Propose Co");
    await createProject(page, "prop-app", "es");
    await addKey(page, "prop.save", "Save changes");
    const key = await createApiKey(page, "cursor", ["read", "propose"]);
    const mcp = mcpClient(request, key);
    await mcp.initialize();
    // A propose key never sees tools that change live text.
    const tools = await mcp.tools();
    expect(tools).toContain("propose_translation");
    expect(tools).not.toContain("save_draft");
    expect(tools).not.toContain("ai_translate");

    const projectId = (await mcp.call("list_projects")).value.projects[0].id;
    const keyId = (await mcp.call("find_strings", { projectId, query: "prop.save" })).value
      .results[0].id;
    const sent = (
      await mcp.call("propose_translation", {
        projectId,
        keyId,
        locale: "es",
        value: "Guardar cambios",
        rationale: "Matches the button label used in the settings screen",
      })
    ).value;
    expect(sent.status).toBe("open");

    await page.goto("/strings");
    await page
      .getByRole("row", { name: /^prop\.save\b/ })
      .getByRole("button", { name: "Edit" })
      .click();
    const editor = page.getByRole("dialog", { name: "prop.save" });
    // Nothing changed until a person says so.
    await expect(editor.getByRole("textbox", { name: "Translation (es)" })).toHaveValue("");
    await editor.getByRole("tab", { name: "Suggestions" }).click();
    await expect(editor.getByText("AI agent", { exact: true })).toBeVisible();
    await expect(editor.getByText("Guardar cambios")).toBeVisible();
    await expect(
      editor.getByText("Reason: Matches the button label used in the settings screen"),
    ).toBeVisible();
    await editor.getByRole("button", { name: "Accept" }).click();
    await expect(page.getByText("Suggestion accepted as a draft")).toBeVisible();
    await expect(editor.getByRole("textbox", { name: "Translation (es)" })).toHaveValue(
      "Guardar cambios",
    );
  });

  test("a read key cannot see or call write tools, and bad credentials are refused", async ({
    page,
    request,
  }) => {
    await signUpWithOrg(page, uniqueEmail(), "Scope Co");
    await createProject(page, "scope-app", "es");
    await addKey(page, "scope.one", "One");
    const key = await createApiKey(page, "reader", ["read"]);
    const mcp = mcpClient(request, key);
    await mcp.initialize();
    const tools = await mcp.tools();
    expect(tools).toContain("find_strings");
    for (const hidden of [
      "propose_translation",
      "save_draft",
      "ai_translate",
      "ai_review",
      "answer_question",
    ])
      expect(tools).not.toContain(hidden);
    const blocked = await mcp.call("save_draft", {});
    expect(blocked.protocolError).toMatchObject({
      code: -32602,
      message: expect.stringContaining("Unknown tool"),
    });
    // Bad input is explained to the agent, not turned into a server error.
    const bad = await mcp.call("find_strings", { projectId: "not-a-uuid" });
    expect(bad.isError).toBe(true);
    expect(bad.value).toMatchObject({ error: "Invalid arguments" });

    const anon = mcpClient(request, null);
    const none = await anon.post({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(none.status()).toBe(401);
    expect(none.headers()["www-authenticate"]).toContain("Bearer");
    const wrong = await mcpClient(request, "lk_not_a_real_key").post({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
    });
    expect(wrong.status()).toBe(401);
    const get = await request.get("/api/public/mcp", {
      headers: { authorization: `Bearer ${key}` },
    });
    expect(get.status()).toBe(405);
    const junk = await request.post("/api/public/mcp", {
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      data: Buffer.from("{not json"),
    });
    expect(junk.status()).toBe(400);
  });

  test("a key only ever sees its own organization, and revoking it ends access", async ({
    page,
    request,
    browser,
  }) => {
    await signUpWithOrg(page, uniqueEmail(), "Org One");
    await createProject(page, "one-app", "es");
    await addKey(page, "one.secret", "Only for org one");
    const keyOne = await createApiKey(page, "one", ["read", "write"]);
    const other = await browser.newPage();
    await signUpWithOrg(other, uniqueEmail(), "Org Two");
    await createProject(other, "two-app", "es");
    await addKey(other, "two.secret", "Only for org two");
    const keyTwo = await createApiKey(other, "two", ["read", "write"]);

    const one = mcpClient(request, keyOne);
    const two = mcpClient(request, keyTwo);
    await one.initialize();
    await two.initialize();
    const p1 = (await one.call("list_projects")).value.projects;
    const p2 = (await two.call("list_projects")).value.projects;
    expect(p1.map((p: { name: string }) => p.name)).toEqual(["one-app"]);
    expect(p2.map((p: { name: string }) => p.name)).toEqual(["two-app"]);
    // Org two's key cannot read or write org one's project, even with the exact id.
    const probe = await two.call("find_strings", { projectId: p1[0].id, query: "secret" });
    expect(probe.isError).toBe(true);
    expect(JSON.stringify(probe.value)).not.toContain("Only for org one");
    const write = await two.call("ai_translate", {
      projectId: p1[0].id,
      items: [{ keyId: p1[0].id, locale: "es" }],
    });
    expect(write.isError).toBe(true);
    await other.close();

    await page.goto("/settings");
    await page.getByRole("button", { name: "Revoke one" }).click();
    await expect(page.getByText("revoked", { exact: true })).toBeVisible();
    await expect
      .poll(async () => (await one.post({ jsonrpc: "2.0", id: 9, method: "tools/list" })).status())
      .toBe(401);
  });
});
