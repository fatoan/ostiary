import { eq, sql } from "drizzle-orm";
import { DatabaseError } from "pg";

import { db } from "@ostiary/core/db/index";
import { appSetting } from "@ostiary/core/db/schema";

export type SettingsTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Serializes writes that can change the set of available sign-in methods. */
export function changeSignInSettings<T>(change: (tx: SettingsTransaction) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('ostiary_sign_in_settings'))`);
    return change(tx);
  });
}

function appSettingQuery(key: string, connection: Pick<typeof db, "select">) {
  return connection.select({ value: appSetting.value }).from(appSetting).where(eq(appSetting.key, key)).limit(1);
}

/** The stored value of one `app_setting` row, undefined when it was never saved. */
export async function readAppSetting(key: string, connection: Pick<typeof db, "select"> = db): Promise<unknown> {
  const [row] = await appSettingQuery(key, connection);
  return row?.value;
}

/** A read with its own PostgreSQL statement deadline. Pool checkout has a separate timeout. */
export async function readAppSettingWithQueryTimeout(key: string, timeoutMs: number): Promise<unknown> {
  const { sql: text, params: values } = appSettingQuery(key, db).toSQL();
  const client = await db.$client.connect();
  let reusable = false;
  let connectionFailed = false;
  const onError = () => { connectionFailed = true; };
  client.on("error", onError);

  // Allow time to receive the server's cancellation; the client deadline still covers
  // a stalled connection, including during BEGIN, COMMIT, or ROLLBACK.
  const execute = (text: string, values?: unknown[]) => {
    const query = { text, values, query_timeout: timeoutMs + 500 };
    return client.query<{ value: unknown }>(query);
  };

  try {
    await execute("begin read only");
    // SET LOCAL, with a bound value. PostgreSQL stops a lock wait even if the client disconnects.
    await execute("select set_config('statement_timeout', $1, true)", [`${timeoutMs}ms`]);
    const { rows: [row] } = await execute(text, values);
    await execute("commit");
    reusable = true;
    return row?.value;
  } catch (error) {
    // A server error (including statement_timeout) leaves the transaction aborted. Reset it
    // before reuse. After a client/transport timeout we cannot rely on the connection to respond.
    if (error instanceof DatabaseError && !connectionFailed) {
      try {
        await execute("rollback");
        reusable = true;
      } catch {
        // Preserve the original read error and discard the connection.
      }
    }
    throw error;
  } finally {
    client.off("error", onError);
    client.release(!reusable || connectionFailed);
  }
}

/** Creates or replaces one `app_setting` row. */
export async function writeAppSetting(key: string, value: unknown, updatedBy: string | null, connection: Pick<typeof db, "insert"> = db): Promise<void> {
  const now = new Date();
  await connection
    .insert(appSetting)
    .values({ key, value, updatedAt: now, updatedBy })
    .onConflictDoUpdate({ target: appSetting.key, set: { value, updatedAt: now, updatedBy } });
}
