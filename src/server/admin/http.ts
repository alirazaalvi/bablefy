// Platform administration API (/api/admin/*). Every request must carry a valid access token of a user listed in
// public.platform_admins; the work itself runs as the service role through SQL functions that also write the audit log.
import { BodyTooLarge, readLimitedJson, readLimitedText } from "@/server/http/body";
import { z } from "zod";
import type { Identity } from "@/server/db/types";
import { identityFromRequest } from "@/server/auth/http";
import type { AuthService, Sql } from "@/server/auth/service";

export interface AdminDeps {
  sql: Sql;
  secret: string | undefined;
  auth: Pick<AuthService, "requestReset">;
  /** Sends a plain email; null when no provider is configured. */
  sendEmail:
    ((m: { to: string; subject: string; text: string; html: string }) => Promise<void>) | null;
}

const uuid = z.string().uuid();
const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const json = (status: number, body: unknown) =>
  new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: {
      "cache-control": "no-store",
      ...(body === null ? {} : { "content-type": "application/json" }),
    },
  });

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

interface Ctx {
  actor: string;
  actorEmail: string;
  params: Record<string, string>;
  query: URLSearchParams;
  body: Record<string, unknown>;
  origin: string;
  deps: AdminDeps;
}
interface Route {
  method: "GET" | "POST" | "PUT";
  pattern: string;
  body?: z.ZodType;
  run(c: Ctx): Promise<unknown>;
}

/** Calls one SQL function and returns its single `data` column. */
async function fn(c: Ctx, call: string, params: unknown[]): Promise<unknown> {
  try {
    return (await c.deps.sql(`select ${call} as data`, params))[0]?.["data"] ?? null;
  } catch (e) {
    const code = (e as { code?: string }).code;
    const message = (e as Error).message;
    if (code === "P0002") throw new HttpError(404, message);
    if (code === "22023") throw new HttpError(400, message);
    if (code === "23505") throw new HttpError(409, message);
    throw e;
  }
}
const page = (c: Ctx, size = 25) => {
  const n = Math.max(1, Number(c.query.get("page") ?? 1) || 1);
  return { limit: size, offset: (n - 1) * size };
};
const opt = (c: Ctx, name: string) => c.query.get(name) || null;
const id = (c: Ctx, name: string) => {
  const v = c.params[name]!;
  if (!uuid.safeParse(v).success) throw new HttpError(400, `Invalid ${name}`);
  return v;
};
const ROLES = ["owner", "admin", "manager", "translator", "reviewer", "viewer"] as const;

const NUDGES = {
  start: {
    subject: "Get started with Bablefy",
    text: (org: string, url: string) =>
      `Hi,\n\nYour organization ${org} is set up on Bablefy, but nothing has been added yet. Create your first project and import your strings to get going:\n${url}/projects\n\nIf you need a hand, just reply to this email.`,
  },
  next: {
    subject: "Next steps for your Bablefy workspace",
    text: (org: string, url: string) =>
      `Hi,\n\nYou are close to getting value out of ${org} on Bablefy. Invite your translators and try the AI workflows to speed things up:\n${url}/team\n\nIf you need a hand, just reply to this email.`,
  },
} as const;

const routes: Route[] = [
  {
    method: "GET",
    pattern: "/me",
    run: async (c) => ({ is_platform_admin: true, email: c.actorEmail }),
  },
  { method: "GET", pattern: "/overview", run: (c) => fn(c, "public.admin_overview()", []) },

  {
    method: "GET",
    pattern: "/tenants",
    run: (c) => {
      const p = page(c);
      return fn(c, "public.admin_list_tenants($1, $2, $3, $4, $5)", [
        opt(c, "q"),
        opt(c, "plan"),
        opt(c, "status"),
        p.limit,
        p.offset,
      ]);
    },
  },
  {
    method: "GET",
    pattern: "/tenants/:orgId",
    run: (c) => fn(c, "public.admin_tenant_detail($1::uuid)", [id(c, "orgId")]),
  },
  {
    method: "POST",
    pattern: "/tenants/:orgId/plan",
    body: z.object({ plan: z.string().min(1).max(40) }),
    run: async (c) => {
      await fn(c, "public.admin_set_plan($1::uuid, $2::uuid, $3)", [
        c.actor,
        id(c, "orgId"),
        c.body["plan"],
      ]);
      return { ok: true };
    },
  },
  {
    method: "POST",
    pattern: "/tenants/:orgId/suspend",
    body: z.object({ reason: z.string().max(300).optional() }),
    run: async (c) => {
      await fn(c, "public.admin_suspend_org($1::uuid, $2::uuid, $3)", [
        c.actor,
        id(c, "orgId"),
        c.body["reason"] ?? null,
      ]);
      return { ok: true };
    },
  },
  {
    method: "POST",
    pattern: "/tenants/:orgId/unsuspend",
    run: async (c) => {
      await fn(c, "public.admin_unsuspend_org($1::uuid, $2::uuid)", [c.actor, id(c, "orgId")]);
      return { ok: true };
    },
  },
  {
    method: "POST",
    pattern: "/tenants/:orgId/delete",
    body: z.object({ confirm: z.string() }),
    run: async (c) => {
      await fn(c, "public.admin_delete_org($1::uuid, $2::uuid, $3)", [
        c.actor,
        id(c, "orgId"),
        c.body["confirm"],
      ]);
      return { ok: true };
    },
  },
  {
    method: "POST",
    pattern: "/tenants/:orgId/members",
    body: z.object({ email: z.string().email(), role: z.enum(ROLES) }),
    run: async (c) => {
      await fn(c, "public.admin_set_member($1::uuid, $2::uuid, $3, $4::public.org_role)", [
        c.actor,
        id(c, "orgId"),
        c.body["email"],
        c.body["role"],
      ]);
      return { ok: true };
    },
  },
  {
    method: "POST",
    pattern: "/tenants/:orgId/members/:userId/remove",
    run: async (c) => {
      await fn(c, "public.admin_remove_member($1::uuid, $2::uuid, $3::uuid)", [
        c.actor,
        id(c, "orgId"),
        id(c, "userId"),
      ]);
      return { ok: true };
    },
  },
  {
    method: "POST",
    pattern: "/tenants/:orgId/nudge",
    body: z.object({ template: z.enum(["start", "next"]) }),
    run: async (c) => {
      const org = (await fn(c, "public.admin_org_summary($1::uuid)", [id(c, "orgId")])) as {
        name: string;
        owner_email: string | null;
      } | null;
      if (!org) throw new HttpError(404, "Organization not found");
      if (!org.owner_email) throw new HttpError(400, "This organization has no owner to email");
      if (!c.deps.sendEmail)
        throw new HttpError(
          400,
          "No email provider is configured (set EMAIL_API_KEY and EMAIL_FROM)",
        );
      const t = NUDGES[c.body["template"] as keyof typeof NUDGES];
      const text = t.text(org.name, c.origin);
      await c.deps.sendEmail({
        to: org.owner_email,
        subject: t.subject,
        text,
        // The organization's name is its own text, so the whole message is escaped before it becomes markup.
        html: `<p>${escapeHtml(text).replace(/\n\n/g, "</p><p>").replace(/\n/g, "<br>")}</p>`,
      });
      await fn(c, "public.admin_record_nudge($1::uuid, $2::uuid, $3, $4)", [
        c.actor,
        id(c, "orgId"),
        c.body["template"],
        org.owner_email,
      ]);
      return { ok: true, sent_to: org.owner_email };
    },
  },

  {
    method: "GET",
    pattern: "/users",
    run: (c) => {
      const p = page(c);
      return fn(c, "public.admin_list_users($1, $2, $3, $4)", [
        opt(c, "q"),
        opt(c, "status"),
        p.limit,
        p.offset,
      ]);
    },
  },
  {
    method: "GET",
    pattern: "/users/:userId",
    run: (c) => fn(c, "public.admin_user_detail($1::uuid)", [id(c, "userId")]),
  },
  {
    method: "POST",
    pattern: "/users/:userId/disable",
    body: z.object({ reason: z.string().max(300).optional() }),
    run: async (c) => {
      await fn(c, "public.admin_disable_user($1::uuid, $2::uuid, $3)", [
        c.actor,
        id(c, "userId"),
        c.body["reason"] ?? null,
      ]);
      return { ok: true };
    },
  },
  {
    method: "POST",
    pattern: "/users/:userId/enable",
    run: async (c) => {
      await fn(c, "public.admin_enable_user($1::uuid, $2::uuid)", [c.actor, id(c, "userId")]);
      return { ok: true };
    },
  },
  {
    method: "POST",
    pattern: "/users/:userId/reset-mfa",
    run: async (c) => {
      await fn(c, "public.admin_reset_mfa($1::uuid, $2::uuid)", [c.actor, id(c, "userId")]);
      return { ok: true };
    },
  },
  {
    method: "POST",
    pattern: "/users/:userId/revoke-sessions",
    run: async (c) => {
      await fn(c, "public.admin_revoke_sessions($1::uuid, $2::uuid)", [c.actor, id(c, "userId")]);
      return { ok: true };
    },
  },
  {
    method: "POST",
    pattern: "/users/:userId/reset-password",
    run: async (c) => {
      const user = (await fn(c, "public.admin_user_row($1::uuid)", [id(c, "userId")])) as {
        email: string;
      } | null;
      if (!user) throw new HttpError(404, "User not found");
      await c.deps.auth.requestReset(user.email, c.origin);
      await fn(
        c,
        "public.platform_audit($1::uuid, 'user.reset_requested', 'user', $2, '{}'::jsonb)",
        [c.actor, id(c, "userId")],
      );
      return { ok: true, sent: !!c.deps.sendEmail };
    },
  },
  {
    method: "POST",
    pattern: "/users/:userId/delete",
    body: z.object({ confirm: z.string() }),
    run: async (c) => {
      await fn(c, "public.admin_delete_user($1::uuid, $2::uuid, $3)", [
        c.actor,
        id(c, "userId"),
        c.body["confirm"],
      ]);
      return { ok: true };
    },
  },

  { method: "GET", pattern: "/issues", run: (c) => fn(c, "public.admin_issues()", []) },
  {
    method: "POST",
    pattern: "/issues/resolve",
    body: z.object({
      type: z.enum(["job", "run", "webhook"]),
      id: uuid,
      action: z.enum(["retry", "cancel", "fail", "requeue"]),
    }),
    run: async (c) => {
      await fn(c, "public.admin_resolve_issue($1::uuid, $2, $3::uuid, $4)", [
        c.actor,
        c.body["type"],
        c.body["id"],
        c.body["action"],
      ]);
      return { ok: true };
    },
  },
  { method: "GET", pattern: "/onboarding", run: (c) => fn(c, "public.admin_onboarding()", []) },
  {
    method: "GET",
    pattern: "/plans",
    run: async (c) => ({
      plans: await c.deps.sql(
        "select plan, mt_credits, members, projects, (select count(*) from public.organizations o where o.plan = pl.plan)::int as organizations from public.plan_limits pl order by mt_credits",
        [],
      ),
    }),
  },
  {
    method: "PUT",
    pattern: "/plans/:plan",
    body: z.object({
      mt_credits: z.number().int().min(0),
      members: z.number().int().min(1),
      projects: z.number().int().min(1),
    }),
    run: async (c) => {
      await fn(c, "public.admin_set_plan_limits($1::uuid, $2, $3, $4, $5)", [
        c.actor,
        c.params["plan"],
        c.body["mt_credits"],
        c.body["members"],
        c.body["projects"],
      ]);
      return { ok: true };
    },
  },
  {
    method: "GET",
    pattern: "/audit",
    run: (c) => {
      const p = page(c, 50);
      return fn(c, "public.admin_audit($1, $2)", [p.limit, p.offset]);
    },
  },
];

function match(pattern: string, path: string): Record<string, string> | null {
  const p = pattern.split("/").filter(Boolean);
  const s = path.split("/").filter(Boolean);
  if (p.length !== s.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < p.length; i++) {
    if (p[i]!.startsWith(":")) {
      try {
        params[p[i]!.slice(1)] = decodeURIComponent(s[i]!);
      } catch {
        return null;
      }
    } else if (p[i] !== s[i]) return null;
  }
  return params;
}

export async function handleAdmin(
  request: Request,
  path: string,
  deps: AdminDeps,
): Promise<Response> {
  try {
    const who: (Identity & { sub: string; email: string; sid: string }) | null =
      await identityFromRequest(request, deps.secret);
    if (!who) return json(401, { error: "Not signed in" });
    const active = (
      await deps.sql("select auth.session_active($1, $2) as data", [who.sid, who.sub])
    )[0]?.["data"];
    if (!active) return json(401, { error: "Not signed in" });
    const isAdmin = (
      await deps.sql("select public.admin_is_platform_admin($1::uuid) as data", [who.sub])
    )[0]?.["data"];
    if (!isAdmin) return json(403, { error: "Platform administrator access required" });

    const method = request.method.toUpperCase();
    let route: Route | undefined;
    let params: Record<string, string> | null = null;
    let pathMatched = false;
    for (const r of routes) {
      const m = match(r.pattern, path);
      if (!m) continue;
      pathMatched = true;
      if (r.method === method) {
        route = r;
        params = m;
        break;
      }
    }
    if (!route || !params)
      return json(pathMatched ? 405 : 404, {
        error: pathMatched ? "Method not allowed" : "Not found",
      });
    if (method !== "GET" && request.headers.get("x-lokalize-client") !== "1")
      return json(400, { error: "Invalid request" });

    let body: Record<string, unknown> = {};
    if (method !== "GET") {
      let text: string;
      try {
        text = await readLimitedText(request, 20_000);
      } catch (e) {
        if (e instanceof BodyTooLarge) return json(413, { error: "Request body is too large" });
        throw e;
      }
      try {
        body = text.trim() ? JSON.parse(text) : {};
      } catch {
        return json(400, { error: "Request body must be valid JSON" });
      }
      if (route.body) {
        const parsed = route.body.safeParse(body);
        if (!parsed.success)
          return json(400, {
            error: "Invalid request",
            details: parsed.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`),
          });
        body = parsed.data as Record<string, unknown>;
      }
    }
    const url = new URL(request.url);
    const out = await route.run({
      actor: who.sub,
      actorEmail: who.email,
      params,
      query: url.searchParams,
      body,
      origin: url.origin,
      deps,
    });
    return json(200, out ?? null);
  } catch (e) {
    if (e instanceof HttpError) return json(e.status, { error: e.message });
    console.error("[admin] unexpected error", e);
    return json(500, { error: "Internal error" });
  }
}
