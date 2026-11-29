import { Pool, type PoolClient } from "pg";

/**
 * The single PostgreSQL pool shared by every platform module and the deployment
 * worker. One pool per module would keep a separate connection set open against
 * the same database for no isolation benefit and would risk exhausting
 * `max_connections` as the module count grows.
 */
export const pool = new Pool({ connectionString: process.env.DATABASE_URL });

/** The subset of a client a module needs to run one statement. */
export type Queryable = {
  query<R extends Record<string, unknown> = Record<string, unknown>>(
    queryText: string,
    values?: unknown[],
  ): Promise<{ rows: R[]; rowCount?: number | null }>;
};

/**
 * Runs `work` inside one transaction on one connection. A module that changes
 * several rows and then reads them back is the reason this exists: each
 * BEGIN/COMMIT pair written by hand is a chance to split an invariant across
 * two connections.
 */
export async function withTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
