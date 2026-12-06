import type { Browser } from "@playwright/test";
import { personas } from "@/server/persona-runner/personas";
import { addKey, createProject, makePlatformAdmin, PASSWORD, signUp, signUpVerifiedWithOrg, sql, uniqueEmail } from "../support/app";

export interface LocalAccount { userId: string; email: string; password: string; role: string }
export interface LocalFixture { orgId: string; accounts: Record<string, LocalAccount> }

/** Seed only the disposable database started by e2e/serve.mjs; the organization is created through the app. */
export async function createLocalFixture(browser: Browser, baseURL: string): Promise<LocalFixture> {
  const accounts: Record<string, LocalAccount> = {};
  const ownerEmail = uniqueEmail("persona-owner");
  const ownerContext = await browser.newContext({ baseURL });
  try {
    const page = await ownerContext.newPage();
    await signUpVerifiedWithOrg(page, ownerEmail, "Persona test organization");
    const [owner] = await sql<{id:string}>("select id from auth.users where lower(email) = lower($1)", [ownerEmail]);
    if (!owner) throw new Error("Test owner was not created");
    const [org] = await sql<{id:string}>("select id from public.organizations where created_by = $1", [owner.id]);
    if (!org) throw new Error("Test organization was not created");
    accounts["owner"] = {userId:owner.id,email:ownerEmail,password:PASSWORD,role:"owner"};
    await createProject(page, "persona-fixture", "es, de");
    await addKey(page, "persona.welcome", "Hello there");
    const [key] = await sql<{id:string}>("select id from public.keys where org_id = $1 and name = 'persona.welcome'", [org.id]);
    if (!key) throw new Error("Test key was not created");
    await sql("select public.save_translation($2, 'es', 'Hola', null, true) from (select set_config('request.jwt.claim.sub', $1, false)) claim", [owner.id, key.id]);

    for (const persona of personas.filter((item) => item.id !== "owner")) {
      const email = uniqueEmail(`persona-${persona.id}`);
      const context = await browser.newContext({baseURL});
      try {
        await signUp(await context.newPage(), email);
        const [user] = await sql<{id:string}>("update auth.users set email_confirmed_at = now() where lower(email) = lower($1) returning id", [email]);
        if (!user) throw new Error(`Test account for ${persona.id} was not created`);
        await sql("insert into public.organization_members(org_id, user_id, role) values ($1, $2, $3::public.org_role)", [org.id, user.id, persona.role]);
        if (persona.platformAdmin) await makePlatformAdmin(email);
        accounts[persona.id] = {userId:user.id,email,password:PASSWORD,role:persona.role};
      } finally { await context.close(); }
    }
    return {orgId:org.id, accounts};
  } finally { await ownerContext.close(); }
}
