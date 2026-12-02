import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { Client } from "pg";

export const MIGRATIONS_TABLE = "platform_schema_migrations";

const MIGRATIONS_DIR = path.join(process.cwd(), "database", "migrations");
const MIGRATION_LOCK_ID = "stealth-platform-migrations";

function checksumOf(sql: string): string {
  return createHash("sha256").update(sql).digest("hex");
}

export async function runMigrations(connectionString: string): Promise<void> {
  const client = new Client({ connectionString });
  await client.connect();

  try {
    await client.query("SELECT pg_advisory_lock(hashtext($1))", [MIGRATION_LOCK_ID]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE} (
        id text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    // Added after the first deployments. Rows that predate it keep a null
    // checksum and are backfilled below, so this change does not reject a
    // database that is already up to date.
    await client.query(`ALTER TABLE ${MIGRATIONS_TABLE} ADD COLUMN IF NOT EXISTS checksum text`);

    const files = (await readdir(MIGRATIONS_DIR)).filter((file) => file.endsWith(".sql")).sort();

    for (const file of files) {
      const sql = await readFile(path.join(MIGRATIONS_DIR, file), "utf8");
      const checksum = checksumOf(sql);
      const applied = await client.query<{ checksum: string | null }>(
        `SELECT checksum FROM ${MIGRATIONS_TABLE} WHERE id = $1`,
        [file],
      );

      if (applied.rowCount) {
        const stored = applied.rows[0].checksum;
        if (stored && stored !== checksum) {
          // Editing an applied migration changes the schema on a fresh database
          // but not on a deployed one, so the two drift silently. Refuse to
          // start and ask for a new file instead.
          throw new Error(
            `Migration ${file} changed after it was applied (checksum mismatch). Add a new migration instead of editing this one.`,
          );
        }
        if (!stored) {
          await client.query(`UPDATE ${MIGRATIONS_TABLE} SET checksum = $2 WHERE id = $1`, [
            file,
            checksum,
          ]);
          console.warn(`migration ${file} predates checksums; recorded its current checksum`);
        }
        continue;
      }

      await client.query("BEGIN");

      try {
        await client.query(sql);
        await client.query(`INSERT INTO ${MIGRATIONS_TABLE} (id, checksum) VALUES ($1, $2)`, [
          file,
          checksum,
        ]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    }
  } finally {
    await client
      .query("SELECT pg_advisory_unlock(hashtext($1))", [MIGRATION_LOCK_ID])
      .catch(() => undefined);
    await client.end();
  }
}
