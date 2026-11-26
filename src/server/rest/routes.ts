import { z } from "zod";
import { exportProject, FileError, importFile } from "@/server/import-export/files";
import { aiReview, aiTranslate, MAX_REVIEW, MAX_TRANSLATE } from "./ai";
import type { FileFormat } from "@/server/formats";
import { ENV_KEY } from "@/lib/projects/env-key";
import { created, HttpError, must, noContent, rpc, type Ctx, type Route } from "./core";

const uuid = z.string().uuid();
const locale = z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/, "Invalid locale code");
const env = z.string().regex(ENV_KEY, "Invalid environment identifier");
const ENV_QUERY = "Environment identifier (default: your default environment)";
const role = z.enum(["owner", "admin", "manager", "translator", "reviewer", "viewer"]);
const FORMATS = [
  "json",
  "yaml",
  "xliff",
  "po",
  "android_xml",
  "ios_strings",
  "properties",
  "arb",
  "csv",
  "resx",
] as const;

/** The requested environment, or the organization's default one when none is named. */
async function environmentFor(ctx: Ctx, requested?: string | null): Promise<string> {
  const { data, error } = await ctx.db
    .from("environments")
    .select("key, is_default, position")
    .eq("org_id", ctx.orgId)
    .order("position");
  if (error) must({ data: null, error });
  const all = (data ?? []) as { key: string; is_default: boolean }[];
  const found = requested ? all.find((e) => e.key === requested) : all.find((e) => e.is_default);
  if (!found)
    throw new HttpError(400, `environment must be one of: ${all.map((e) => e.key).join(", ")}`);
  return found.key;
}
const envParam = (ctx: Ctx) => environmentFor(ctx, ctx.query.get("environment"));
const intParam = (ctx: Ctx, name: string, def: number, min: number, max: number) => {
  const raw = ctx.query.get(name);
  if (raw === null) return def;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max)
    throw new HttpError(400, `${name} must be an integer between ${min} and ${max}`);
  return n;
};
const validId = (v: string, what: string) => {
  if (!uuid.safeParse(v).success) throw new HttpError(400, `Invalid ${what} id`);
  return v;
};

interface ProjectRow {
  id: string;
  org_id: string;
  source_locale: string;
  archived_at: string | null;
  [k: string]: unknown;
}
/** Loads a project and makes sure it belongs to the organization in the path (also for service-role callers). */
async function project(ctx: Ctx, write = false): Promise<ProjectRow> {
  const id = validId(ctx.params["projectId"]!, "project");
  const { data, error } = await ctx.db
    .from("projects")
    .select("id, org_id, name, format, source_locale, repo, archived_at, created_at")
    .eq("id", id)
    .eq("org_id", ctx.orgId)
    .maybeSingle();
  if (error) must({ data: null, error });
  if (!data) throw new HttpError(404, "Project not found");
  if (write && data.archived_at) throw new HttpError(409, "The project is archived and read-only");
  return data as ProjectRow;
}

interface KeyRow {
  id: string;
  org_id: string;
  project_id: string;
  environment: string;
}
async function keyInProject(ctx: Ctx, p: ProjectRow): Promise<KeyRow> {
  const id = validId(ctx.params["keyId"]!, "key");
  const { data, error } = await ctx.db
    .from("keys")
    .select("id, org_id, project_id, environment")
    .eq("id", id)
    .eq("project_id", p.id)
    .maybeSingle();
  if (error) must({ data: null, error });
  if (!data) throw new HttpError(404, "Key not found");
  return data as KeyRow;
}

/** The environment named in the path, only if it belongs to the organization in the path. */
async function environmentRow(ctx: Ctx): Promise<{ id: string; key: string; name: string }> {
  const id = validId(ctx.params["environmentId"]!, "environment");
  const { data, error } = await ctx.db
    .from("environments")
    .select("id, key, name")
    .eq("id", id)
    .eq("org_id", ctx.orgId)
    .maybeSingle();
  if (error) must({ data: null, error });
  if (!data) throw new HttpError(404, "Environment not found");
  return data as { id: string; key: string; name: string };
}

const encodeCursor = (name: string, id: string) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify([name, id]))))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
function decodeCursor(c: string | null): [string, string] | null {
  if (!c) return null;
  try {
    const v = JSON.parse(
      new TextDecoder().decode(
        Uint8Array.from(atob(c.replace(/-/g, "+").replace(/_/g, "/")), (ch) => ch.charCodeAt(0)),
      ),
    );
    if (Array.isArray(v) && typeof v[0] === "string" && uuid.safeParse(v[1]).success)
      return [v[0], v[1]];
  } catch {
    /* fall through */
  }
  throw new HttpError(400, "Invalid cursor");
}

const KEY_COLS = "id, name, source_text, max_length, plural, tags, context, updated_at";
const TR_COLS = "id, locale, status, value, version, outdated, updated_at";

const keyBody = z.object({
  environment: env.optional(),
  name: z.string().min(1).max(255),
  source_text: z.string().default(""),
  max_length: z.number().int().positive().nullable().optional(),
  plural: z.boolean().optional(),
  context: z.string().optional(),
  tags: z.array(z.string()).optional(),
});

export const routes: Route[] = [
  // Organizations & team (TEN, TEAM) -------------------------------------------------------
  {
    method: "GET",
    pattern: "/orgs",
    summary: "List the organizations you belong to",
    async run(ctx) {
      return {
        organizations: must(
          await ctx.db
            .from("organizations")
            .select("id, name, region, plan, created_at")
            .order("name"),
        ),
      };
    },
  },
  {
    method: "POST",
    pattern: "/orgs",
    summary: "Create an organization",
    body: z.object({ name: z.string().min(1).max(80), region: z.string().optional() }),
    async run(ctx) {
      const b = ctx.body as { name: string; region?: string };
      const id = await rpc(ctx, "create_organization", {
        _name: b.name,
        ...(b.region ? { _region: b.region } : {}),
      });
      return created({ id });
    },
  },
  {
    method: "GET",
    pattern: "/orgs/:orgId/members",
    summary: "List members",
    async run(ctx) {
      return { members: await rpc(ctx, "list_members", { _org: ctx.orgId }) };
    },
  },
  {
    method: "POST",
    pattern: "/orgs/:orgId/invitations",
    summary: "Invite someone by email",
    body: z.object({ email: z.string().email(), role }),
    async run(ctx) {
      const b = ctx.body as { email: string; role: string };
      return created(
        await rpc(ctx, "create_invitation", { _org: ctx.orgId, _email: b.email, _role: b.role }),
      );
    },
  },
  {
    method: "PATCH",
    pattern: "/orgs/:orgId/members/:userId",
    summary: "Change a member's role",
    body: z.object({ role }),
    async run(ctx) {
      await rpc(ctx, "change_member_role", {
        _org: ctx.orgId,
        _user: validId(ctx.params["userId"]!, "user"),
        _role: (ctx.body as { role: string }).role,
      });
      return noContent();
    },
  },
  {
    method: "DELETE",
    pattern: "/orgs/:orgId/members/:userId",
    summary: "Remove a member",
    async run(ctx) {
      await rpc(ctx, "remove_member", {
        _org: ctx.orgId,
        _user: validId(ctx.params["userId"]!, "user"),
      });
      return noContent();
    },
  },

  // Projects (PRJ) -----------------------------------------------------------------------------
  {
    method: "GET",
    pattern: "/orgs/:orgId/projects",
    summary: "List projects with key and locale counts and progress",
    key: true,
    id: "listProjects",
    query: [{ name: "archived", type: "boolean", description: "Include archived projects" }],
    async run(ctx) {
      const includeArchived = ctx.query.get("archived") === "true";
      let q = ctx.db
        .from("projects")
        .select("id, name, format, source_locale, repo, archived_at, created_at")
        .eq("org_id", ctx.orgId)
        .order("name");
      if (!includeArchived) q = q.is("archived_at", null);
      const projects = must<{ id: string }[]>(await q);
      const stats = must<
        { project_id: string; key_count: number; locale_count: number; progress: number }[]
      >(await ctx.db.rpc("project_stats", { _org: ctx.orgId }));
      const byId = new Map((stats ?? []).map((s) => [s.project_id, s]));
      return {
        projects: (projects ?? []).map((p) => {
          const s = byId.get(p.id);
          return {
            ...p,
            key_count: s?.key_count ?? 0,
            locale_count: s?.locale_count ?? 0,
            progress: s?.progress ?? 0,
          };
        }),
      };
    },
  },
  {
    method: "POST",
    pattern: "/orgs/:orgId/projects",
    summary: "Create a project",
    body: z.object({
      name: z.string().min(1).max(80),
      repo: z.string().default(""),
      format: z.enum(FORMATS),
      source_locale: locale,
      target_locales: z.array(locale).default([]),
    }),
    async run(ctx) {
      const b = ctx.body as {
        name: string;
        repo: string;
        format: string;
        source_locale: string;
        target_locales: string[];
      };
      const id = await rpc(ctx, "create_project", {
        _org: ctx.orgId,
        _name: b.name,
        _repo: b.repo,
        _format: b.format,
        _source: b.source_locale,
        _targets: b.target_locales,
      });
      return created({ id });
    },
  },
  {
    method: "GET",
    pattern: "/orgs/:orgId/projects/:projectId",
    summary: "Get a project with its locales",
    key: true,
    id: "getProject",
    async run(ctx) {
      const p = await project(ctx);
      const locales = must(
        await ctx.db
          .from("project_locales")
          .select("locale, is_source")
          .eq("project_id", p.id)
          .order("locale"),
      );
      return { ...p, locales };
    },
  },
  {
    method: "POST",
    pattern: "/orgs/:orgId/projects/:projectId/archive",
    summary: "Archive a project",
    async run(ctx) {
      const p = await project(ctx);
      await rpc(ctx, "archive_project", { _id: p.id });
      return noContent();
    },
  },
  {
    method: "POST",
    pattern: "/orgs/:orgId/projects/:projectId/restore",
    summary: "Restore an archived project",
    async run(ctx) {
      const p = await project(ctx);
      await rpc(ctx, "restore_project", { _id: p.id });
      return noContent();
    },
  },
  {
    method: "DELETE",
    pattern: "/orgs/:orgId/projects/:projectId",
    summary: "Delete a project (body: the project name as confirmation)",
    body: z.object({ confirm: z.string() }),
    async run(ctx) {
      const p = await project(ctx);
      await rpc(ctx, "delete_project", {
        _id: p.id,
        _confirm: (ctx.body as { confirm: string }).confirm,
      });
      return noContent();
    },
  },
  {
    method: "POST",
    pattern: "/orgs/:orgId/projects/:projectId/locales",
    summary: "Add a target locale",
    body: z.object({ locale, name: z.string().trim().max(60).optional() }),
    async run(ctx) {
      const p = await project(ctx);
      const b = ctx.body as { locale: string; name?: string };
      await rpc(ctx, "add_project_locale", {
        _project: p.id,
        _locale: b.locale,
        ...(b.name ? { _name: b.name } : {}),
      });
      return created({ locale: (ctx.body as { locale: string }).locale });
    },
  },
  {
    method: "DELETE",
    pattern: "/orgs/:orgId/projects/:projectId/locales/:locale",
    summary: "Remove a target locale",
    async run(ctx) {
      const p = await project(ctx);
      await rpc(ctx, "remove_project_locale", { _project: p.id, _locale: ctx.params["locale"]! });
      return noContent();
    },
  },
  // Environments --------------------------------------------------------------------------------------
  {
    method: "GET",
    pattern: "/orgs/:orgId/environments",
    summary: "List environments in release order; one is the default",
    key: true,
    id: "listEnvironments",
    async run(ctx) {
      return {
        environments: must(
          await ctx.db
            .from("environments")
            .select("id, key, name, position, is_default")
            .eq("org_id", ctx.orgId)
            .order("position"),
        ),
      };
    },
  },
  {
    method: "POST",
    pattern: "/orgs/:orgId/environments",
    summary: "Add an environment (it joins the pipeline just before the default one)",
    body: z.object({ key: env, name: z.string().trim().min(1).max(40) }),
    async run(ctx) {
      const b = ctx.body as { key: string; name: string };
      return created({
        id: await rpc(ctx, "create_environment", { _org: ctx.orgId, _key: b.key, _name: b.name }),
      });
    },
  },
  {
    method: "PATCH",
    pattern: "/orgs/:orgId/environments/:environmentId",
    summary: "Rename an environment, move it one step (move: -1 or 1) or make it the default",
    body: z.object({
      key: env.optional(),
      name: z.string().trim().min(1).max(40).optional(),
      move: z.union([z.literal(-1), z.literal(1)]).optional(),
      is_default: z.literal(true).optional(),
    }),
    async run(ctx) {
      const e = await environmentRow(ctx);
      const b = ctx.body as { key?: string; name?: string; move?: number; is_default?: true };
      if (b.key !== undefined || b.name !== undefined)
        await rpc(ctx, "update_environment", {
          _id: e.id,
          _name: b.name ?? e.name,
          _key: b.key ?? e.key,
        });
      if (b.move) await rpc(ctx, "move_environment", { _id: e.id, _step: b.move });
      if (b.is_default) await rpc(ctx, "set_default_environment", { _id: e.id });
      return noContent();
    },
  },
  {
    method: "DELETE",
    pattern: "/orgs/:orgId/environments/:environmentId",
    summary:
      "Remove an environment (body: delete_content true to also delete its strings, tasks and delivery URLs)",
    body: z.object({ delete_content: z.boolean().default(false) }),
    async run(ctx) {
      const e = await environmentRow(ctx);
      const b = ctx.body as { delete_content?: boolean };
      await rpc(ctx, "delete_environment", {
        _id: e.id,
        _delete_content: b.delete_content === true,
      });
      return noContent();
    },
  },
  {
    method: "POST",
    pattern: "/orgs/:orgId/projects/:projectId/promote",
    summary: "Promote keys between environments (one step up the pipeline)",
    body: z.object({ from: env, to: env }),
    async run(ctx) {
      const p = await project(ctx);
      const b = ctx.body as { from: string; to: string };
      return rpc(ctx, "promote_environment", { _project: p.id, _from: b.from, _to: b.to });
    },
  },
  {
    method: "GET",
    pattern: "/orgs/:orgId/projects/:projectId/environments/diff",
    summary: "Compare two environments (query: from, to); lists strings that a merge would change",
    async run(ctx) {
      const p = await project(ctx);
      return rpc(ctx, "diff_environments", {
        _project: p.id,
        _from: env.parse(ctx.query.get("from")),
        _to: env.parse(ctx.query.get("to")),
      });
    },
  },
  {
    method: "POST",
    pattern: "/orgs/:orgId/projects/:projectId/environments/merge",
    summary:
      "Merge chosen strings (or all, without `keys`) and their approved translations between environments",
    body: z.object({
      from: env,
      to: env,
      keys: z.array(z.string().min(1).max(255)).max(1000).optional(),
    }),
    async run(ctx) {
      const p = await project(ctx, true);
      const b = ctx.body as { from: string; to: string; keys?: string[] };
      return rpc(ctx, "merge_environments", {
        _project: p.id,
        _from: b.from,
        _to: b.to,
        ...(b.keys ? { _names: b.keys } : {}),
      });
    },
  },
  {
    method: "GET",
    pattern: "/orgs/:orgId/projects/:projectId/status-counts",
    summary: "Translation counts by status",
    async run(ctx) {
      const p = await project(ctx);
      const locales = ctx.query.get("locales");
      return {
        counts: await rpc(ctx, "status_counts", {
          _project: p.id,
          _env: await envParam(ctx),
          ...(locales ? { _locales: locales.split(",") } : {}),
        }),
      };
    },
  },

  // Keys & translations (CNT) -----------------------------------------------------------------------
  {
    method: "GET",
    pattern: "/orgs/:orgId/projects/:projectId/keys",
    summary: "List keys with translations (cursor pagination)",
    key: true,
    id: "listKeys",
    query: [
      {
        name: "environment",
        type: "string",
        description: ENV_QUERY,
      },
      { name: "limit", type: "integer", description: "Page size, 1-200 (default 50)" },
      { name: "cursor", type: "string", description: "next_cursor from the previous page" },
    ],
    async run(ctx) {
      const p = await project(ctx);
      const limit = intParam(ctx, "limit", 50, 1, 200);
      const after = decodeCursor(ctx.query.get("cursor"));
      const environment = await envParam(ctx);
      let rows: { name: string; id?: string | undefined; key_id?: string }[];
      if (ctx.actor.kind === "user") {
        const status = ctx.query.get("status");
        rows = await rpc(ctx, "list_keys", {
          _project: p.id,
          _env: environment,
          _limit: limit + 1,
          ...(status ? { _status: status } : {}),
          ...(ctx.query.get("locale") ? { _locale: ctx.query.get("locale") } : {}),
          ...(ctx.query.get("tag") ? { _tag: ctx.query.get("tag") } : {}),
          ...(ctx.query.get("q") ? { _q: ctx.query.get("q") } : {}),
          ...(after ? { _after_name: after[0], _after_id: after[1] } : {}),
        });
        rows = rows.map((r) => ({ ...r, id: r.key_id }));
      } else {
        // Service-role path: same shape, scoped to the key's organization and ordered by name.
        let q = ctx.db
          .from("keys")
          .select(`${KEY_COLS}, translations(${TR_COLS})`)
          .eq("org_id", ctx.orgId)
          .eq("project_id", p.id)
          .eq("environment", environment)
          .order("name")
          .limit(limit + 1);
        if (after) q = q.gt("name", after[0]);
        rows = must(await q);
      }
      const page = rows.slice(0, limit);
      const last = page[page.length - 1];
      return {
        keys: page,
        next_cursor: rows.length > limit && last ? encodeCursor(last.name, String(last.id)) : null,
      };
    },
  },
  {
    method: "POST",
    pattern: "/orgs/:orgId/projects/:projectId/keys",
    summary: "Create a key",
    key: true,
    id: "createKey",
    body: keyBody,
    async run(ctx) {
      const p = await project(ctx, true);
      const body = ctx.body as { environment?: string };
      const row = must<{ id: string }>(
        await ctx.db
          .from("keys")
          .insert({
            ...body,
            environment: await environmentFor(ctx, body.environment),
            org_id: ctx.orgId,
            project_id: p.id,
          })
          .select("id")
          .single(),
      );
      return created({ id: row.id });
    },
  },
  {
    method: "PATCH",
    pattern: "/orgs/:orgId/projects/:projectId/keys/:keyId",
    summary: "Edit a key's source text and metadata",
    body: keyBody.omit({ environment: true }).partial(),
    async run(ctx) {
      const p = await project(ctx, true);
      const k = await keyInProject(ctx, p);
      const patch = ctx.body as Record<string, unknown>;
      if (Object.keys(patch).length === 0) throw new HttpError(400, "Nothing to update");
      must(await ctx.db.from("keys").update(patch).eq("id", k.id).eq("org_id", ctx.orgId));
      return noContent();
    },
  },
  {
    method: "DELETE",
    pattern: "/orgs/:orgId/projects/:projectId/keys/:keyId",
    summary: "Delete a key",
    async run(ctx) {
      const p = await project(ctx, true);
      const k = await keyInProject(ctx, p);
      must(await ctx.db.from("keys").delete().eq("id", k.id).eq("org_id", ctx.orgId));
      return noContent();
    },
  },
  {
    method: "PUT",
    pattern: "/orgs/:orgId/projects/:projectId/keys/:keyId/translations/:locale",
    summary: "Save a translation (user: draft or submit; API key: stored as draft)",
    key: true,
    id: "saveTranslation",
    body: z.object({
      value: z.string(),
      expected_version: z.number().int().optional(),
      submit: z.boolean().optional(),
    }),
    async run(ctx) {
      const p = await project(ctx, true);
      const k = await keyInProject(ctx, p);
      const loc = ctx.params["locale"]!;
      const b = ctx.body as { value: string; expected_version?: number; submit?: boolean };
      if (ctx.actor.kind === "user") {
        return rpc(ctx, "save_translation", {
          _key: k.id,
          _locale: loc,
          _value: b.value,
          ...(b.expected_version !== undefined ? { _expected: b.expected_version } : {}),
          ...(b.submit ? { _submit: true } : {}),
        });
      }
      // Machine writes never skip review: they are drafts attributed to the API.
      if (!b.value.trim()) throw new HttpError(400, "Translation value must not be empty");
      if (loc === p.source_locale)
        throw new HttpError(400, "The source locale is edited on the key");
      const { data: row } = await ctx.db
        .from("translations")
        .select("id")
        .eq("key_id", k.id)
        .eq("locale", loc)
        .maybeSingle();
      if (!row) throw new HttpError(404, "Locale is not a target of this project");
      await rpc(ctx, "system_set_translation", {
        _key: k.id,
        _locale: loc,
        _value: b.value,
        _status: "draft",
        _source: "api",
      });
      return { id: row.id, status: "draft" };
    },
  },
  {
    method: "POST",
    pattern: "/orgs/:orgId/projects/:projectId/ai/translate",
    summary:
      "Translate untranslated strings with AI (optionally redo outdated AI text). Output needs review; call again while `remaining` is above 0",
    key: true,
    id: "aiTranslate",
    body: z.object({
      environment: env.optional(),
      locales: z.array(locale).max(100).optional(),
      include_outdated: z.boolean().default(false),
      limit: z.number().int().min(1).max(MAX_TRANSLATE).default(50),
      context: z.string().trim().max(1000).optional(),
    }),
    async run(ctx) {
      const p = await project(ctx, true);
      const b = ctx.body as {
        environment?: string;
        locales?: string[];
        include_outdated: boolean;
        limit: number;
        context?: string;
      };
      return aiTranslate(ctx, {
        projectId: p.id,
        sourceLocale: p.source_locale,
        environment: await environmentFor(ctx, b.environment),
        locales: b.locales,
        includeOutdated: b.include_outdated,
        limit: b.limit,
        context: b.context,
      });
    },
  },
  {
    method: "POST",
    pattern: "/orgs/:orgId/projects/:projectId/ai/review",
    summary:
      "Score translations that await review with AI. Never approves; results are AI-generated",
    key: true,
    id: "aiReview",
    body: z.object({
      environment: env.optional(),
      locales: z.array(locale).max(100).optional(),
      limit: z.number().int().min(1).max(MAX_REVIEW).default(10),
    }),
    async run(ctx) {
      const p = await project(ctx, true);
      const b = ctx.body as { environment?: string; locales?: string[]; limit: number };
      return aiReview(ctx, {
        projectId: p.id,
        environment: await environmentFor(ctx, b.environment),
        locales: b.locales,
        limit: b.limit,
      });
    },
  },
  {
    method: "POST",
    pattern: "/orgs/:orgId/projects/:projectId/pre-translate",
    summary: "Fill untranslated strings from translation memory as drafts",
    key: true,
    id: "preTranslate",
    body: z.object({
      environment: env.optional(),
      locales: z.array(locale).max(100).optional(),
      threshold: z.number().int().min(50).max(100).default(100),
    }),
    async run(ctx) {
      const p = await project(ctx, true);
      const b = ctx.body as { environment?: string; locales?: string[]; threshold: number };
      return rpc(ctx, "pre_translate_from_tm", {
        _project: p.id,
        _env: await environmentFor(ctx, b.environment),
        _threshold: b.threshold,
        ...(b.locales?.length ? { _locales: b.locales } : {}),
      });
    },
  },
  {
    method: "POST",
    pattern: "/orgs/:orgId/projects/:projectId/replace",
    summary:
      "Find and replace in one language's translations (dry_run defaults to true: preview first)",
    key: true,
    id: "replaceInTranslations",
    body: z.object({
      environment: env.optional(),
      locale,
      find: z.string().min(1).max(200),
      replace: z.string().max(2000).default(""),
      match_case: z.boolean().default(false),
      whole_word: z.boolean().default(false),
      dry_run: z.boolean().default(true),
      include_approved: z.boolean().default(false),
    }),
    async run(ctx) {
      const p = await project(ctx, true);
      const b = ctx.body as {
        environment?: string;
        locale: string;
        find: string;
        replace: string;
        match_case: boolean;
        whole_word: boolean;
        dry_run: boolean;
        include_approved: boolean;
      };
      return rpc(ctx, "bulk_replace_translations", {
        _project: p.id,
        _env: await environmentFor(ctx, b.environment),
        _locale: b.locale,
        _find: b.find,
        _replace: b.replace,
        _match_case: b.match_case,
        _whole_word: b.whole_word,
        _dry_run: b.dry_run,
        _include_approved: b.include_approved,
      });
    },
  },
  {
    method: "POST",
    pattern: "/orgs/:orgId/translations/:translationId/review",
    summary: "Approve or reject a translation",
    body: z.object({
      decision: z.enum(["approve", "reject"]),
      reason: z.string().optional(),
      expected_version: z.number().int().optional(),
    }),
    async run(ctx) {
      const b = ctx.body as { decision: string; reason?: string; expected_version?: number };
      return rpc(ctx, "review_translation", {
        _id: validId(ctx.params["translationId"]!, "translation"),
        _decision: b.decision,
        ...(b.reason ? { _reason: b.reason } : {}),
        ...(b.expected_version !== undefined ? { _expected: b.expected_version } : {}),
      });
    },
  },
  {
    method: "POST",
    pattern: "/orgs/:orgId/translations/bulk-submit",
    summary: "Submit many drafts for review",
    body: z.object({ ids: z.array(uuid).min(1).max(500) }),
    async run(ctx) {
      return rpc(ctx, "bulk_submit_translations", { _ids: (ctx.body as { ids: string[] }).ids });
    },
  },
  {
    method: "POST",
    pattern: "/orgs/:orgId/translations/bulk-review",
    summary: "Approve or reject many translations (outdated ones are refused for approval)",
    body: z.object({
      ids: z.array(uuid).min(1).max(500),
      decision: z.enum(["approve", "reject"]),
      reason: z.string().optional(),
    }),
    async run(ctx) {
      const b = ctx.body as { ids: string[]; decision: string; reason?: string };
      return rpc(ctx, "bulk_review_translations", {
        _ids: b.ids,
        _decision: b.decision,
        ...(b.reason ? { _reason: b.reason } : {}),
      });
    },
  },
  {
    method: "POST",
    pattern: "/orgs/:orgId/history/:historyId/restore",
    summary: "Restore a previous revision",
    body: z.object({ expected_version: z.number().int().optional() }),
    async run(ctx) {
      const b = ctx.body as { expected_version?: number };
      return rpc(ctx, "restore_revision", {
        _history: validId(ctx.params["historyId"]!, "history"),
        ...(b.expected_version !== undefined ? { _expected: b.expected_version } : {}),
      });
    },
  },

  // Import & export (CNT-11, CNT-12) -----------------------------------------------------------------
  {
    method: "POST",
    pattern: "/orgs/:orgId/projects/:projectId/import",
    summary:
      "Import a localization file for one locale (API keys: write scope; creates drafts only)",
    key: true,
    id: "importFile",
    body: z.object({
      environment: env.optional(),
      locale,
      format: z.enum(FORMATS),
      filename: z.string().min(1),
      text: z.string(),
      strategy: z.enum(["keep", "overwrite"]).default("keep"),
    }),
    async run(ctx) {
      const p = await project(ctx, true);
      const b = ctx.body as {
        environment?: string;
        locale: string;
        format: FileFormat;
        filename: string;
        text: string;
        strategy: "keep" | "overwrite";
      };
      try {
        return await importFile(ctx.db as never, {
          projectId: p.id,
          env: await environmentFor(ctx, b.environment),
          locale: b.locale,
          format: b.format,
          filename: b.filename,
          text: b.text,
          strategy: b.strategy,
        });
      } catch (e) {
        if (e instanceof FileError) throw new HttpError(400, e.message);
        throw e;
      }
    },
  },
  {
    method: "GET",
    pattern: "/orgs/:orgId/projects/:projectId/export",
    summary: "Export a locale as a localization file (approved translations unless all=true)",
    key: true,
    id: "exportFile",
    query: [
      { name: "locale", type: "string", required: true, description: "Language to export" },
      { name: "format", type: "string", description: "File format (default: the project's)" },
      {
        name: "environment",
        type: "string",
        description: ENV_QUERY,
      },
      { name: "all", type: "boolean", description: "Include unapproved translations" },
      { name: "pseudo", type: "boolean", description: "Pseudo-localize the output" },
    ],
    async run(ctx) {
      const p = await project(ctx);
      const l = locale.safeParse(ctx.query.get("locale"));
      if (!l.success) throw new HttpError(400, "locale is required");
      const fmt = ctx.query.get("format");
      if (fmt && !(FORMATS as readonly string[]).includes(fmt))
        throw new HttpError(400, "Unsupported format");
      try {
        return await exportProject(
          ctx.db as never,
          ctx.actor.kind === "user" ? ctx.actor.userId : null,
          {
            projectId: p.id,
            env: await envParam(ctx),
            locale: l.data,
            format: (fmt as FileFormat | null) ?? undefined,
            includeAll: ctx.query.get("all") === "true",
            pseudo: ctx.query.get("pseudo") === "true",
          },
        );
      } catch (e) {
        if (e instanceof FileError)
          throw new HttpError(/permission/i.test(e.message) ? 403 : 400, e.message);
        throw e;
      }
    },
  },

  // Glossary & translation memory (GLS, TM) -----------------------------------------------------------
  {
    method: "GET",
    pattern: "/orgs/:orgId/glossary/terms",
    summary: "List glossary terms with translations",
    key: true,
    id: "listGlossaryTerms",
    query: [{ name: "project_id", type: "string", description: "Only this project's terms" }],
    async run(ctx) {
      let q = ctx.db
        .from("glossary_terms")
        .select(
          "id, project_id, term, part_of_speech, do_not_translate, notes, glossary_term_translations(locale, translation)",
        )
        .eq("org_id", ctx.orgId)
        .order("term")
        .limit(intParam(ctx, "limit", 200, 1, 1000));
      const pid = ctx.query.get("project_id");
      if (pid) q = q.eq("project_id", validId(pid, "project"));
      return { terms: must(await q) };
    },
  },
  {
    method: "POST",
    pattern: "/orgs/:orgId/glossary/import",
    summary: "Import glossary terms",
    body: z.object({
      project_id: uuid.nullable().optional(),
      rows: z.array(z.record(z.string(), z.unknown())).min(1).max(5000),
    }),
    async run(ctx) {
      const b = ctx.body as { project_id?: string | null; rows: unknown[] };
      return rpc(ctx, "import_glossary_terms", {
        _org: ctx.orgId,
        _project: b.project_id ?? null,
        _rows: b.rows,
      });
    },
  },
  {
    method: "GET",
    pattern: "/orgs/:orgId/tm/lookup",
    summary: "Fuzzy translation-memory lookup",
    async run(ctx) {
      const text = ctx.query.get("text");
      const s = locale.safeParse(ctx.query.get("source_locale"));
      const t = locale.safeParse(ctx.query.get("target_locale"));
      if (!text || !s.success || !t.success)
        throw new HttpError(400, "source_locale, target_locale and text are required");
      return {
        matches: await rpc(ctx, "tm_lookup", {
          _org: ctx.orgId,
          _source_locale: s.data,
          _target_locale: t.data,
          _text: text,
          _threshold: intParam(ctx, "threshold", 70, 0, 100),
          _limit: intParam(ctx, "limit", 5, 1, 50),
        }),
      };
    },
  },
  {
    method: "GET",
    pattern: "/orgs/:orgId/tm/stats",
    summary: "Translation-memory statistics",
    async run(ctx) {
      return rpc(ctx, "tm_stats", { _org: ctx.orgId });
    },
  },
  {
    method: "POST",
    pattern: "/orgs/:orgId/tm/import",
    summary: "Import translation-memory segments",
    body: z.object({
      project_id: uuid.nullable().optional(),
      segments: z.array(z.record(z.string(), z.unknown())).min(1).max(20000),
    }),
    async run(ctx) {
      const b = ctx.body as { project_id?: string | null; segments: unknown[] };
      return rpc(ctx, "import_tm_segments", {
        _org: ctx.orgId,
        _project: b.project_id ?? null,
        _segments: b.segments,
      });
    },
  },
  {
    method: "GET",
    pattern: "/orgs/:orgId/tm/segments",
    summary:
      "Browse and search translation-memory segments (query: q, source_locale, target_locale, page)",
    key: true,
    id: "listTmSegments",
    query: [
      { name: "q", type: "string", description: "Search text" },
      { name: "source_locale", type: "string", description: "Source language" },
      { name: "target_locale", type: "string", description: "Target language" },
      { name: "page", type: "integer", description: "Page number" },
    ],
    async run(ctx) {
      const page = intParam(ctx, "page", 1, 1, 100000);
      const sl = ctx.query.get("source_locale");
      const tl = ctx.query.get("target_locale");
      return rpc(ctx, "tm_search", {
        _org: ctx.orgId,
        ...(ctx.query.get("q") ? { _q: ctx.query.get("q") } : {}),
        ...(sl ? { _source: locale.parse(sl) } : {}),
        ...(tl ? { _target: locale.parse(tl) } : {}),
        _limit: 25,
        _offset: (page - 1) * 25,
      });
    },
  },
  {
    method: "PUT",
    pattern: "/orgs/:orgId/tm/segments/:segmentId",
    summary: "Edit an imported translation-memory segment",
    body: z.object({ target_text: z.string().min(1).max(10000) }),
    async run(ctx) {
      await rpc(ctx, "tm_update", {
        _id: validId(ctx.params["segmentId"]!, "segment"),
        _target: (ctx.body as { target_text: string }).target_text,
      });
      return noContent();
    },
  },
  {
    method: "POST",
    pattern: "/orgs/:orgId/tm/segments/delete",
    summary: "Delete translation-memory segments",
    body: z.object({ ids: z.array(uuid).min(1).max(500) }),
    async run(ctx) {
      return {
        deleted: await rpc(ctx, "tm_delete", { _ids: (ctx.body as { ids: string[] }).ids }),
      };
    },
  },
  {
    method: "DELETE",
    pattern: "/orgs/:orgId/tm",
    summary: "Clear the translation memory",
    async run(ctx) {
      await rpc(ctx, "clear_translation_memory", { _org: ctx.orgId });
      return noContent();
    },
  },

  // Suggestions and voting. These act as a person (votes and authorship are per user), so API keys cannot use them.
  {
    method: "GET",
    pattern: "/orgs/:orgId/projects/:projectId/keys/:keyId/translations/:locale/suggestions",
    summary: "Open suggestions for a translation, best-voted first",
    async run(ctx) {
      const k = await keyInProject(ctx, await project(ctx));
      return rpc(ctx, "list_suggestions", {
        _key: k.id,
        _locale: locale.parse(ctx.params["locale"]),
      });
    },
  },
  {
    method: "POST",
    pattern: "/orgs/:orgId/projects/:projectId/keys/:keyId/translations/:locale/suggestions",
    summary: "Suggest a translation without changing the live one",
    body: z.object({ value: z.string().min(1).max(5000) }),
    async run(ctx) {
      const k = await keyInProject(ctx, await project(ctx, true));
      return rpc(ctx, "add_suggestion", {
        _key: k.id,
        _locale: locale.parse(ctx.params["locale"]),
        _value: (ctx.body as { value: string }).value,
      });
    },
  },
  {
    method: "POST",
    pattern: "/orgs/:orgId/suggestions/:suggestionId/vote",
    summary: "Vote on a suggestion: 1, -1, or 0 to withdraw",
    body: z.object({ vote: z.union([z.literal(1), z.literal(-1), z.literal(0)]) }),
    async run(ctx) {
      await rpc(ctx, "vote_suggestion", {
        _id: validId(ctx.params["suggestionId"]!, "suggestion"),
        _vote: (ctx.body as { vote: number }).vote,
      });
      return noContent();
    },
  },
  {
    method: "POST",
    pattern: "/orgs/:orgId/suggestions/:suggestionId/accept",
    summary: "Accept a suggestion; it becomes the translation as a draft",
    async run(ctx) {
      return rpc(ctx, "accept_suggestion", {
        _id: validId(ctx.params["suggestionId"]!, "suggestion"),
      });
    },
  },
  {
    method: "POST",
    pattern: "/orgs/:orgId/suggestions/:suggestionId/reject",
    summary: "Reject a suggestion (editors) or withdraw your own",
    async run(ctx) {
      await rpc(ctx, "reject_suggestion", {
        _id: validId(ctx.params["suggestionId"]!, "suggestion"),
      });
      return noContent();
    },
  },

  // Workflows (AIW) ----------------------------------------------------------------------------------
  {
    method: "GET",
    pattern: "/orgs/:orgId/workflows",
    summary: "List workflows with their steps",
    async run(ctx) {
      return {
        workflows: must(
          await ctx.db
            .from("workflows")
            .select("id, project_id, name, enabled, created_at, workflow_steps(*)")
            .eq("org_id", ctx.orgId)
            .order("name"),
        ),
      };
    },
  },
  {
    method: "PUT",
    pattern: "/orgs/:orgId/workflows/:workflowId/steps",
    summary: "Replace a workflow's steps",
    body: z.object({ steps: z.array(z.record(z.string(), z.unknown())).min(1).max(20) }),
    async run(ctx) {
      await rpc(ctx, "save_workflow_steps", {
        _workflow: validId(ctx.params["workflowId"]!, "workflow"),
        _steps: (ctx.body as { steps: unknown[] }).steps,
      });
      return noContent();
    },
  },
  {
    method: "POST",
    pattern: "/orgs/:orgId/workflows/:workflowId/runs",
    summary: "Start a workflow run",
    async run(ctx) {
      const id = await rpc(ctx, "start_workflow_run", {
        _workflow: validId(ctx.params["workflowId"]!, "workflow"),
        _trigger: "manual",
      });
      return created({ id });
    },
  },
  {
    method: "GET",
    pattern: "/orgs/:orgId/runs",
    summary: "List recent workflow runs",
    key: true,
    id: "listRuns",
    query: [{ name: "workflow_id", type: "string", description: "Only this workflow's runs" }],
    async run(ctx) {
      let q = ctx.db
        .from("workflow_runs")
        .select(
          "id, workflow_id, project_id, status, trigger, retry_of, error, counts, created_at, started_at, finished_at",
        )
        .eq("org_id", ctx.orgId)
        .order("created_at", { ascending: false })
        .limit(intParam(ctx, "limit", 50, 1, 200));
      const wf = ctx.query.get("workflow_id");
      if (wf) q = q.eq("workflow_id", validId(wf, "workflow"));
      return { runs: must(await q) };
    },
  },
  {
    method: "POST",
    pattern: "/orgs/:orgId/runs/:runId/retry",
    summary: "Retry a failed run",
    async run(ctx) {
      const id = await rpc(ctx, "retry_workflow_run", {
        _run: validId(ctx.params["runId"]!, "run"),
      });
      return created({ id });
    },
  },

  // Tasks ---------------------------------------------------------------------------------------------
  {
    method: "GET",
    pattern: "/orgs/:orgId/tasks",
    summary: "List tasks with progress (query: status=open|closed|all, project_id, mine=true)",
    async run(ctx) {
      const status = ctx.query.get("status") ?? "open";
      if (!["open", "closed", "all"].includes(status))
        throw new HttpError(400, "status must be open, closed or all");
      const pid = ctx.query.get("project_id");
      return {
        tasks: await rpc(ctx, "list_tasks", {
          _org: ctx.orgId,
          ...(pid ? { _project: validId(pid, "project") } : {}),
          _status: status === "all" ? null : status,
          _mine: ctx.query.get("mine") === "true",
        }),
      };
    },
  },
  {
    method: "POST",
    pattern: "/orgs/:orgId/tasks",
    summary: "Create a translate or review task over the matching strings",
    body: z.object({
      project_id: uuid,
      environment: env.optional(),
      kind: z.enum(["translate", "review"]),
      locale,
      title: z.string().min(1).max(120),
      description: z.string().max(2000).default(""),
      due_date: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .nullable()
        .optional(),
      assignees: z.array(uuid).max(50).default([]),
      key_ids: z.array(uuid).max(5000).optional(),
    }),
    async run(ctx) {
      const b = ctx.body as {
        project_id: string;
        environment?: string;
        kind: string;
        locale: string;
        title: string;
        description: string;
        due_date?: string | null;
        assignees: string[];
        key_ids?: string[];
      };
      const id = await rpc(ctx, "create_task", {
        _project: b.project_id,
        _env: await environmentFor(ctx, b.environment),
        _kind: b.kind,
        _locale: b.locale,
        _title: b.title,
        _description: b.description,
        _due: b.due_date ?? null,
        _assignees: b.assignees,
        ...(b.key_ids ? { _key_ids: b.key_ids } : {}),
      });
      return created({ id });
    },
  },
  {
    method: "GET",
    pattern: "/orgs/:orgId/tasks/:taskId",
    summary: "Task detail with its strings and progress",
    async run(ctx) {
      return rpc(ctx, "task_detail", { _task: validId(ctx.params["taskId"]!, "task") });
    },
  },
  {
    method: "PUT",
    pattern: "/orgs/:orgId/tasks/:taskId",
    summary: "Edit a task's title, notes, due date and assignees",
    body: z.object({
      title: z.string().min(1).max(120),
      description: z.string().max(2000).default(""),
      due_date: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .nullable()
        .optional(),
      assignees: z.array(uuid).max(50).default([]),
    }),
    async run(ctx) {
      const b = ctx.body as {
        title: string;
        description: string;
        due_date?: string | null;
        assignees: string[];
      };
      await rpc(ctx, "update_task", {
        _task: validId(ctx.params["taskId"]!, "task"),
        _title: b.title,
        _description: b.description,
        _due: b.due_date ?? null,
        _assignees: b.assignees,
      });
      return noContent();
    },
  },
  {
    method: "POST",
    pattern: "/orgs/:orgId/tasks/:taskId/status",
    summary: "Close or reopen a task",
    body: z.object({ status: z.enum(["open", "closed"]) }),
    async run(ctx) {
      await rpc(ctx, "set_task_status", {
        _task: validId(ctx.params["taskId"]!, "task"),
        _status: (ctx.body as { status: string }).status,
      });
      return noContent();
    },
  },

  // Reports -------------------------------------------------------------------------------------------
  {
    method: "GET",
    pattern: "/orgs/:orgId/reports/summary",
    summary:
      "Progress in words per language, contributors and daily activity (query: project_id, environment, from, to)",
    key: true,
    id: "reportSummary",
    query: [
      { name: "project_id", type: "string", description: "Limit to one project" },
      {
        name: "environment",
        type: "string",
        description: ENV_QUERY,
      },
      { name: "from", type: "string", description: "Start date (YYYY-MM-DD)" },
      { name: "to", type: "string", description: "End date (YYYY-MM-DD)" },
    ],
    async run(ctx) {
      const date = (name: string) => {
        const v = ctx.query.get(name);
        if (v === null) return {};
        if (!/^\d{4}-\d{2}-\d{2}$/.test(v))
          throw new HttpError(400, `${name} must be a date like 2026-01-31`);
        return { [name === "from" ? "_from" : "_to"]: v };
      };
      const pid = ctx.query.get("project_id");
      return rpc(ctx, "report_summary", {
        _org: ctx.orgId,
        ...(pid ? { _project: validId(pid, "project") } : {}),
        _env: await envParam(ctx),
        ...date("from"),
        ...date("to"),
      });
    },
  },
  {
    method: "GET",
    pattern: "/orgs/:orgId/reports/cost-estimate",
    summary:
      "Estimated cost per language with translation-memory leverage (query: rate_translate, rate_review, project_id, environment)",
    key: true,
    id: "costEstimate",
    query: [
      { name: "rate_translate", type: "number", description: "Price per word to translate" },
      { name: "rate_review", type: "number", description: "Price per word to review" },
      { name: "project_id", type: "string", description: "Limit to one project" },
      {
        name: "environment",
        type: "string",
        description: ENV_QUERY,
      },
    ],
    async run(ctx) {
      const rate = (name: string) => {
        const v = ctx.query.get(name);
        if (v === null) return 0;
        const n = Number(v);
        if (!Number.isFinite(n) || n < 0 || n > 1000)
          throw new HttpError(400, `${name} must be a number from 0 to 1000`);
        return n;
      };
      const pid = ctx.query.get("project_id");
      return rpc(ctx, "report_cost_estimate", {
        _org: ctx.orgId,
        ...(pid ? { _project: validId(pid, "project") } : {}),
        _env: await envParam(ctx),
        _rate_translate: rate("rate_translate"),
        _rate_review: rate("rate_review"),
      });
    },
  },

  // Platform (DASH, OPS) -----------------------------------------------------------------------------
  {
    method: "GET",
    pattern: "/orgs/:orgId/search",
    summary: "Search keys, projects and glossary terms",
    async run(ctx) {
      const q = ctx.query.get("q")?.trim();
      if (!q) throw new HttpError(400, "q is required");
      return { results: await rpc(ctx, "search_workspace", { _org: ctx.orgId, _q: q }) };
    },
  },
  {
    method: "GET",
    pattern: "/orgs/:orgId/usage",
    summary: "AI credit usage for the current period",
    async run(ctx) {
      return rpc(ctx, "usage_summary", { _org: ctx.orgId });
    },
  },
  ...(["kpis", "completion", "throughput"] as const).map((name): Route => ({
    method: "GET",
    pattern: `/orgs/:orgId/dashboard/${name}`,
    summary: `Dashboard ${name}`,
    async run(ctx) {
      const pid = ctx.query.get("project_id");
      return rpc(ctx, `dashboard_${name}`, {
        _org: ctx.orgId,
        ...(pid ? { _project: validId(pid, "project") } : {}),
        _env: await envParam(ctx),
        ...(name === "throughput" ? { _weeks: intParam(ctx, "weeks", 8, 1, 52) } : {}),
      });
    },
  })),
  {
    method: "GET",
    pattern: "/orgs/:orgId/dashboard/activity",
    summary: "Recent activity",
    async run(ctx) {
      return rpc(ctx, "dashboard_activity", {
        _org: ctx.orgId,
        _limit: intParam(ctx, "limit", 20, 1, 100),
      });
    },
  },
  {
    method: "GET",
    pattern: "/orgs/:orgId/audit",
    summary: "Audit log",
    async run(ctx) {
      return {
        entries: must(
          await ctx.db
            .from("audit_log")
            .select("*")
            .eq("org_id", ctx.orgId)
            .order("created_at", { ascending: false })
            .limit(intParam(ctx, "limit", 50, 1, 200)),
        ),
      };
    },
  },
  {
    method: "GET",
    pattern: "/notifications",
    summary: "Your notifications",
    async run(ctx) {
      return {
        notifications: must(
          await ctx.db
            .from("notifications")
            .select("*")
            .order("created_at", { ascending: false })
            .limit(intParam(ctx, "limit", 50, 1, 200)),
        ),
      };
    },
  },
  {
    method: "POST",
    pattern: "/notifications/read",
    summary: "Mark notifications read (all when ids is omitted)",
    body: z.object({ ids: z.array(uuid).optional() }),
    async run(ctx) {
      const ids = (ctx.body as { ids?: string[] }).ids;
      await rpc(ctx, "mark_notifications_read", ids ? { _ids: ids } : {});
      return noContent();
    },
  },
  {
    method: "GET",
    pattern: "/orgs/:orgId/api-keys",
    summary: "List API keys (never the secret)",
    async run(ctx) {
      return {
        api_keys: must(
          await ctx.db
            .from("api_keys")
            .select("id, name, prefix, scopes, last_used_at, revoked_at, created_at")
            .eq("org_id", ctx.orgId)
            .order("created_at", { ascending: false }),
        ),
      };
    },
  },
  {
    method: "POST",
    pattern: "/orgs/:orgId/api-keys",
    summary: "Create an API key; the secret is shown once",
    body: z.object({
      name: z.string().min(1).max(80),
      scopes: z.array(z.enum(["read", "write"])).min(1),
    }),
    async run(ctx) {
      const b = ctx.body as { name: string; scopes: string[] };
      return created(
        await rpc(ctx, "create_api_key", { _org: ctx.orgId, _name: b.name, _scopes: b.scopes }),
      );
    },
  },
  {
    method: "DELETE",
    pattern: "/orgs/:orgId/api-keys/:keyId",
    summary: "Revoke an API key",
    async run(ctx) {
      await rpc(ctx, "revoke_api_key", { _id: validId(ctx.params["keyId"]!, "api key") });
      return noContent();
    },
  },
  {
    method: "GET",
    pattern: "/orgs/:orgId/webhooks",
    summary: "List webhooks (never the signing secret)",
    async run(ctx) {
      return {
        webhooks: must(
          await ctx.db
            .from("webhooks")
            .select("id, url, events, enabled, format, created_at")
            .eq("org_id", ctx.orgId)
            .order("created_at"),
        ),
      };
    },
  },
  {
    method: "GET",
    pattern: "/orgs/:orgId/activity",
    summary: "Recent translation work, comments and suggestions (query: project_id, before)",
    async run(ctx) {
      const project = ctx.query.get("project_id");
      const before = ctx.query.get("before");
      if (before && Number.isNaN(Date.parse(before)))
        throw new HttpError(400, "before must be a timestamp");
      return {
        items: await rpc(ctx, "activity_feed", {
          _org: ctx.orgId,
          ...(project ? { _project: validId(project, "project") } : {}),
          ...(before ? { _before: before } : {}),
        }),
      };
    },
  },
  {
    method: "GET",
    pattern: "/orgs/:orgId/webhooks/deliveries",
    summary: "Webhook delivery log (query: webhook_id, status, page)",
    async run(ctx) {
      const page = intParam(ctx, "page", 1, 1, 100000);
      const hook = ctx.query.get("webhook_id");
      const status = ctx.query.get("status");
      return rpc(ctx, "list_webhook_deliveries", {
        _org: ctx.orgId,
        ...(hook ? { _webhook: validId(hook, "webhook") } : {}),
        ...(status ? { _status: status } : {}),
        _limit: 25,
        _offset: (page - 1) * 25,
      });
    },
  },
  {
    method: "POST",
    pattern: "/orgs/:orgId/webhooks/deliveries/:deliveryId/redeliver",
    summary: "Send a delivery again (queues a copy; the original stays in the log)",
    async run(ctx) {
      return {
        id: await rpc(ctx, "redeliver_webhook", {
          _id: validId(ctx.params["deliveryId"]!, "delivery"),
        }),
      };
    },
  },
  {
    method: "POST",
    pattern: "/orgs/:orgId/webhooks",
    summary: "Create a webhook; the signing secret is shown once",
    body: z.object({
      url: z.string().url(),
      events: z
        .array(
          z.enum([
            "translation.approved",
            "translation.rejected",
            "suggestion.created",
            "task.created",
            "translation.needs_attention",
            "digest.weekly",
            "run.finished",
            "import.completed",
          ]),
        )
        .min(1),
      format: z.enum(["json", "slack", "teams"]).optional(),
    }),
    async run(ctx) {
      const b = ctx.body as { url: string; events: string[]; format?: string };
      return created(
        await rpc(ctx, "create_webhook", {
          _org: ctx.orgId,
          _url: b.url,
          _events: b.events,
          ...(b.format ? { _format: b.format } : {}),
        }),
      );
    },
  },
];
