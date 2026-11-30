import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("DATABASE_URL tanımlı değil");
  process.exit(1);
}

const migrationsDir =
  process.env.MIGRATIONS_DIR ??
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../migrations");

const client = new pg.Client({ connectionString: databaseUrl });

await client.connect();

await client.query(`
  create table if not exists _migrations (
    name text primary key,
    applied_at timestamptz not null default now()
  )
`);

const files = (await readdir(migrationsDir))
  .filter((file) => file.endsWith(".sql"))
  .sort();

let applied = 0;

for (const file of files) {
  const done = await client.query(
    "select 1 from _migrations where name = $1",
    [file],
  );
  if ((done.rowCount ?? 0) > 0) continue;

  const sqlText = await readFile(path.join(migrationsDir, file), "utf8");

  await client.query("begin");
  try {
    await client.query(sqlText);
    await client.query("insert into _migrations (name) values ($1)", [file]);
    await client.query("commit");
    applied += 1;
    console.log(`applied ${file}`);
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}

await client.end();

console.log(
  applied === 0
    ? "veritabanı güncel, uygulanacak migration yok"
    : `${applied} migration uygulandı`,
);
