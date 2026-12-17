import { createHash } from "node:crypto";
import { readdir, readFile, lstat } from "node:fs/promises";
import { resolve, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** Validate that the database history is an exact prefix and bind the plan to file contents. */
export function migrationPlan(migrations, applied) {
  const ordered = [...migrations].sort((a, b) => a.name.localeCompare(b.name, "en"));
  const names = ordered.map(({ name }) => name);
  if (!names.length || names.some((name) => !/^\d{4}_[a-z0-9_]+\.sql$/.test(name)))
    throw new Error("Invalid migration files");
  if (new Set(names).size !== names.length || new Set(applied).size !== applied.length)
    throw new Error("Duplicate migration names");
  const recorded = new Set(applied);
  if (applied.some((name) => !names.includes(name))) throw new Error("Unknown database migration");
  if (names.some((name, index) => recorded.has(name) !== index < applied.length))
    throw new Error("Database migration history has a gap");
  const pending = names.slice(applied.length);
  const filesDigest = createHash("sha256")
    .update(
      JSON.stringify(
        ordered.map(({ name, contents }) => [
          name,
          createHash("sha256").update(contents).digest("hex"),
        ]),
      ),
    )
    .digest("hex");
  const digest = createHash("sha256")
    .update(JSON.stringify({ filesDigest, applied: names.slice(0, applied.length) }))
    .digest("hex");
  return { applied: names.slice(0, applied.length), pending, filesDigest, digest };
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
  const directory = join(root, "drizzle/migrations");
  const names = (await readdir(directory)).filter((name) => name.endsWith(".sql"));
  const migrations = await Promise.all(
    names.map(async (name) => {
      const path = join(directory, name);
      if (!(await lstat(path)).isFile()) throw new Error("Migration must be a regular file");
      return { name, contents: await readFile(path) };
    }),
  );
  const { default: pg } = await import("pg");
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  try {
    await client.connect();
    const result = await client.query("select name from public.schema_migrations order by name");
    return migrationPlan(
      migrations,
      result.rows.map((row) => row.name),
    );
  } finally {
    await client.end().catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    process.stdout.write(`${JSON.stringify(await main(), null, 2)}\n`);
  } catch {
    // Database exceptions may include connection details. Never echo them.
    process.stderr.write(
      "Migration planning failed; check the database connection and migration history.\n",
    );
    process.exitCode = 1;
  }
}
