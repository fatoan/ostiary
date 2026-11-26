import { eq, sql } from "drizzle-orm";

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

/** The stored value of one `app_setting` row, undefined when it was never saved. */
export async function readAppSetting(key: string, connection: Pick<typeof db, "select"> = db): Promise<unknown> {
  const [row] = await connection
    .select({ value: appSetting.value })
    .from(appSetting)
    .where(eq(appSetting.key, key))
    .limit(1);
  return row?.value;
}

/** Creates or replaces one `app_setting` row. */
export async function writeAppSetting(key: string, value: unknown, updatedBy: string | null, connection: Pick<typeof db, "insert"> = db): Promise<void> {
  const now = new Date();
  await connection
    .insert(appSetting)
    .values({ key, value, updatedAt: now, updatedBy })
    .onConflictDoUpdate({ target: appSetting.key, set: { value, updatedAt: now, updatedBy } });
}
