import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, inject } from "vitest";

export const pgUrl = inject("pgUrl");
/** True when a local Postgres binary was found; DB suites skip otherwise. */
export const hasDb = pgUrl !== null;

export interface Session {
  /** Run a query; throws on database errors. */
  q: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<T[]>;
  /** Run a query and return the error message instead of throwing (or null on success). */
  err: (sql: string, params?: unknown[]) => Promise<string | null>;
  close: () => Promise<void>;
}

async function open(url: string, setup: string[], params: unknown[][] = []): Promise<Session> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  for (const [i, statement] of setup.entries()) await c.query(statement, params[i]);
  return {
    q: async (sql, p) => (await c.query(sql, p)).rows,
    err: async (sql, p) => {
      try {
        await c.query(sql, p);
        return null;
      } catch (e) {
        return (e as Error).message;
      }
    },
    close: () => c.end(),
  };
}

export interface Db {
  /** Connection string of this suite's private database. */
  readonly url: string;
  /** Superuser connection (bypasses RLS). */
  admin: Session;
  /** Create an auth user and return its id. */
  user: (email?: string) => Promise<string>;
  /** Email an auth user was created with (after any uniqueness alias). */
  emailOf: (userId: string) => string;
  /** Connection acting as an authenticated user. */
  as: (userId: string) => Promise<Session>;
  /** Connection acting as the anon role. */
  anon: () => Promise<Session>;
  /** Connection acting as the service role. */
  service: () => Promise<Session>;
  /** Create an org through the RPC as `ownerId`; returns the org id. */
  org: (ownerId: string, name?: string, region?: string) => Promise<string>;
  /** Add a member directly (superuser) with a role. */
  member: (orgId: string, userId: string, role: string) => Promise<void>;
}

/** Registers hooks that give the suite a private database cloned from the migrated template. */
export function useDb(): Db {
  const name = `t_${randomUUID().replace(/-/g, "")}`;
  const sessions: Session[] = [];
  const cache = new Map<string, Promise<Session>>();
  const cached = (key: string, make: () => Promise<Session>) => {
    if (!cache.has(key)) cache.set(key, make());
    return cache.get(key)!;
  };
  const emails = new Map<string, string>();
  let admin!: Session;
  let url = "";

  beforeAll(async () => {
    if (!pgUrl) return;
    const root = await open(`${pgUrl}/postgres`, []);
    await root.q(`create database ${name} template tmpl`);
    await root.close();
    url = `${pgUrl}/${name}`;
    admin = await open(url, []);
    sessions.push(admin);
  });
  afterAll(async () => {
    await Promise.all(sessions.map((s) => s.close()));
    if (!pgUrl) return;
    const root = await open(`${pgUrl}/postgres`, []);
    await root.q(`drop database if exists ${name} with (force)`);
    await root.close();
  });

  const track = async (s: Promise<Session>) => {
    const session = await s;
    sessions.push(session);
    return session;
  };
  const db: Db = {
    get url() {
      return url;
    },
    get admin() {
      return admin;
    },
    user: async (wanted = `u${randomUUID().slice(0, 8)}@test.dev`) => {
      // Emails are unique per database; suites that call their setup repeatedly get a +n alias.
      const taken = new Set(emails.values());
      let email = wanted;
      for (let n = 2; taken.has(email); n++) email = wanted.replace("@", `+${n}@`);
      const [row] = await admin.q<{ id: string }>(
        "insert into auth.users(email, email_confirmed_at) values ($1, now()) returning id",
        [email],
      );
      if (!row) throw new Error("Missing test user after insertion");
      emails.set(row.id, email);
      return row.id;
    },
    emailOf: (userId) => emails.get(userId) ?? "",
    as: (userId) =>
      cached(`u:${userId}`, () =>
        track(
          open(
            url,
            [
              "select set_config('request.jwt.claim.sub', $1, false)",
              "select set_config('request.jwt.claim.email', $1, false)",
              "select set_config('request.jwt.claim.role', 'authenticated', false)",
              "set role authenticated",
            ],
            [[userId], [emails.get(userId) ?? ""], [], []],
          ),
        ),
      ),
    anon: () =>
      cached("anon", () =>
        track(
          open(url, [
            "select set_config('request.jwt.claim.role', 'anon', false)",
            "set role anon",
          ]),
        ),
      ),
    service: () =>
      cached("service", () =>
        track(
          open(url, [
            "select set_config('request.jwt.claim.role', 'service_role', false)",
            "set role service_role",
          ]),
        ),
      ),
    org: async (ownerId, orgName = "Acme Corp", region = "EU (Frankfurt)") => {
      const s = await db.as(ownerId);
      const [r] = await s.q<{ create_organization: string }>(
        "select public.create_organization($1, $2) as create_organization",
        [orgName, region],
      );
      if (!r) throw new Error("Test organization RPC returned no row");
      return r.create_organization;
    },
    member: async (orgId, userId, role) => {
      await admin.q(
        "insert into public.organization_members(org_id, user_id, role) values ($1, $2, $3::public.org_role)",
        [orgId, userId, role],
      );
    },
  };
  return db;
}
