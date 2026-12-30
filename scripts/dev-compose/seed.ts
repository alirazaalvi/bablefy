import pg from "pg";
import { hashPassword } from "../../src/server/auth/password";

const password = "Bablefy-Dev-Only!";
const accounts = {
  owner: ["owner@bablefy.test", "Morgan, demo owner"],
  translator: ["translator@bablefy.test", "Sam, demo translator"],
  reviewer: ["reviewer@bablefy.test", "Alex, demo reviewer"],
} as const;

type Locale = "es" | "de";
type Cell = readonly [locale: Locale, status: "draft" | "review" | "approved", value: string];
type StringFixture = readonly [
  key: string,
  source: string,
  context: string,
  cells: readonly Cell[],
];

const storefront: StringFixture[] = [
  [
    "home.welcome",
    "Welcome, {name}!",
    "Greeting after sign-in.",
    [
      ["es", "approved", "¡Hola, {name}!"],
      ["de", "approved", "Willkommen, {name}!"],
    ],
  ],
  [
    "cart.title",
    "Shopping cart",
    "Title above the current order.",
    [
      ["es", "approved", "Carrito de compras"],
      ["de", "review", "Warenkorb"],
    ],
  ],
  [
    "cart.empty",
    "Your cart is empty.",
    "Empty state under the cart title.",
    [["es", "review", "Tu carrito está vacío."]],
  ],
  [
    "checkout.continue",
    "Continue to payment",
    "Primary action after entering a shipping address.",
    [
      ["es", "draft", "Continuar al pago"],
      ["de", "approved", "Weiter zur Zahlung"],
    ],
  ],
  [
    "checkout.order_total",
    "Order total: {amount}",
    "Label next to the final amount.",
    [["de", "draft", "Gesamtbetrag: {amount}"]],
  ],
  ["checkout.success", "Thanks for your order!", "Confirmation heading after purchase.", []],
];

const emails: StringFixture[] = [
  [
    "order.subject",
    "Your order is confirmed",
    "Subject line in the order receipt.",
    [
      ["es", "approved", "Tu pedido está confirmado"],
      ["de", "review", "Deine Bestellung ist bestätigt"],
    ],
  ],
  [
    "order.detail",
    "Order number: {number}",
    "Reference displayed in the email body.",
    [["es", "draft", "Número de pedido: {number}"]],
  ],
];

export async function seedDemo(client: pg.Client) {
  await client.query("begin");
  try {
    const {
      rows: [database],
    } = await client.query("select current_database() as name, current_user as username");
    if (database.name !== "bablefy_dev" || database.username !== "bablefy_dev")
      throw new Error("Demo seeding is restricted to the local Compose database.");

    await client.query("select pg_advisory_xact_lock(hashtext('bablefy-dev-demo-seed'))");
    await client.query("create schema if not exists bablefy_dev_seed");
    await client.query("revoke all on schema bablefy_dev_seed from public");
    await client.query(
      "create table if not exists bablefy_dev_seed.completed (name text primary key)",
    );
    const marker = await client.query(
      "select 1 from bablefy_dev_seed.completed where name = 'demo'",
    );
    if (marker.rowCount) {
      await client.query("commit");
      return;
    }
    const existing = await client.query("select 1 from auth.users where lower(email) = any($1)", [
      Object.values(accounts).map(([email]) => email),
    ]);
    if (existing.rowCount) {
      await client.query("rollback");
      console.warn("Demo seed skipped because a demo email is already in use.");
      return;
    }

    async function register([email, name]: readonly [string, string]) {
      const {
        rows: [{ id }],
      } = await client.query("select auth.register_user($1, $2, $3) as id", [
        email,
        await hashPassword(password),
        name,
      ]);
      await client.query("update auth.users set email_confirmed_at = now() where id = $1", [id]);
      return String(id);
    }
    async function actAs(id: string) {
      await client.query(
        "select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', 'authenticated', true)",
        [id],
      );
    }

    const owner = await register(accounts.owner);
    const translator = await register(accounts.translator);
    const reviewer = await register(accounts.reviewer);
    await actAs(owner);
    await client.query("set local role authenticated");
    const {
      rows: [{ id: org }],
    } = await client.query("select public.create_organization('Bablefy Demo') as id");
    await client.query("reset role");
    await client.query(
      "insert into public.organization_members(org_id, user_id, role) values ($1,$2,'translator'), ($1,$3,'reviewer')",
      [org, translator, reviewer],
    );
    await client.query("set local role authenticated");

    for (const [name, fixtures] of [
      ["Demo Storefront", storefront],
      ["Order Emails", emails],
    ] as const) {
      await actAs(owner);
      const {
        rows: [{ id: project }],
      } = await client.query(
        "select public.create_project($1, $2, '', 'json', 'en-US', array['es','de']) as id",
        [org, name],
      );
      for (const [key, source, context, cells] of fixtures) {
        await actAs(owner);
        const {
          rows: [{ id: keyId }],
        } = await client.query(
          "insert into public.keys(org_id,project_id,name,source_text,context) values ($1,$2,$3,$4,$5) returning id",
          [org, project, key, source, context],
        );
        for (const [locale, status, value] of cells) {
          await actAs(translator);
          const {
            rows: [{ id: translationId }],
          } = await client.query("select id from public.save_translation($1,$2,$3,null,$4)", [
            keyId,
            locale,
            value,
            status !== "draft",
          ]);
          if (status === "approved") {
            await actAs(reviewer);
            await client.query("select public.review_translation($1, 'approve')", [translationId]);
          }
        }
      }
    }

    await actAs(owner);
    await client.query(
      "insert into public.glossary_terms(org_id, term, do_not_translate, notes) values ($1, 'Bablefy', true, 'Keep the product name unchanged.')",
      [org],
    );
    await client.query("reset role");
    await client.query("insert into bablefy_dev_seed.completed values ('demo')");
    await client.query("commit");
    console.log("Created Bablefy Demo with sample translations and three local accounts.");
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}

if (import.meta.main) {
  const database = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
  if (
    process.env.BABLEFY_DEPLOYMENT_MODE !== "self-hosted" ||
    !database ||
    database.protocol !== "postgresql:" ||
    database.hostname !== "db" ||
    database.port !== "5432" ||
    database.pathname !== "/bablefy_dev" ||
    database.username !== "bablefy_dev" ||
    database.search ||
    database.hash
  )
    throw new Error("Demo seeding is restricted to the local Compose database.");

  const client = new pg.Client({ connectionString: database.href });
  try {
    await client.connect();
    await seedDemo(client);
  } finally {
    await client.end();
  }
}
