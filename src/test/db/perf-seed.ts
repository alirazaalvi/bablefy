import { hasDb, useDb, type Db, type Session } from "./harness";

export { hasDb, useDb };

export interface Seeded {
  org: string;
  project: string;
  owner: string;
  viewer: string;
  keys: number;
  locales: string[];
}

/** Seeds `keys` keys with one translation per target locale using set-based SQL (triggers that run per row are skipped). */
export async function seedLarge(db: Db, keys: number, locales: string[]): Promise<Seeded> {
  const owner = await db.user();
  const org = await db.org(owner);
  const viewer = await db.user();
  await db.member(org, viewer, "viewer");
  await db.admin.q("update public.plan_limits set projects = 100, members = 100");
  const so = await db.as(owner);
  const [{ id: project }] = await so.q<{ id: string }>(
    "select public.create_project($1, 'Big', '', 'json', 'en-US', $2::text[]) as id",
    [org, locales],
  );
  const a: Session = db.admin;
  await a.q("alter table public.keys disable trigger user");
  await a.q(
    `insert into public.keys(org_id, project_id, environment, name, source_text, tags, created_by)
     select $1, $2, 'production', 'ns' || (g % 50) || '.key' || g, 'Source text number ' || g || ' with {name}', case when g % 10 = 0 then array['checkout'] else array['mobile'] end, $3
     from generate_series(1, $4::int) g`,
    [org, project, owner, keys],
  );
  await a.q("alter table public.keys enable trigger user");
  await a.q("alter table public.translations disable trigger user");
  await a.q(
    `insert into public.translations(org_id, project_id, key_id, locale, value, status, author_id)
     select k.org_id, k.project_id, k.id, l.locale,
       case when r < 0.7 then 'translated' else '' end,
       case when r < 0.4 then 'approved' when r < 0.5 then 'review' when r < 0.6 then 'draft' when r < 0.7 then 'ai' else 'untranslated' end::public.translation_status,
       $2
     from public.keys k cross join public.project_locales l cross join lateral (select random() as r) rnd
     where k.project_id = $1 and not l.is_source`,
    [project, owner],
  );
  await a.q(
    `insert into public.translation_history(org_id, translation_id, key_id, locale, actor_id, prev_value, new_value, prev_status, new_status, source, created_at)
     select t.org_id, t.id, t.key_id, t.locale, $2, '', t.value, 'untranslated', t.status, 'edit', now() - (random() * interval '55 days')
     from (select * from public.translations where project_id = $1 and status in ('approved', 'ai') limit 60000) t`,
    [project, owner],
  );
  await a.q("alter table public.translations enable trigger user");
  await a.q("analyze public.keys");
  await a.q("analyze public.translations");
  await a.q("analyze public.translation_history");
  return { org, project, owner, viewer, keys, locales };
}

export function percentile(samples: number[], p: number): number {
  const s = [...samples].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]!;
}

export async function time<T>(fn: () => Promise<T>): Promise<number> {
  const t = performance.now();
  await fn();
  return performance.now() - t;
}
