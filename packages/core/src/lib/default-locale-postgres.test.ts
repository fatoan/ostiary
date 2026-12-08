import { Pool } from "pg";
import { expect, it, vi } from "vitest";

import { db } from "@ostiary/core/db/index";
import { currentDefaultLocale, loadDefaultLocale } from "@ostiary/core/lib/default-locale";

vi.mock("@ostiary/core/db/index", async () => {
  const { Pool } = await import("pg");
  const { drizzle } = await import("drizzle-orm/node-postgres");
  return { db: drizzle(new Pool({
    connectionString: process.env.OSTIARY_TEST_PG_URL,
    application_name: `ostiary-locale-timeout-${process.pid}`,
    max: 1,
    connectionTimeoutMillis: 3_000,
    statement_timeout: 8_000,
  })) };
});

// Requires a migrated, isolated PostgreSQL database. CI runs this before starting the apps.
it.skipIf(!process.env.OSTIARY_TEST_PG_URL)("cancels consecutive PostgreSQL lock waits without leaving blocked sessions", async () => {
  const observer = new Pool({
    connectionString: process.env.OSTIARY_TEST_PG_URL,
    max: 2,
    connectionTimeoutMillis: 3_000,
    statement_timeout: 8_000,
  });
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  const blocked = async () => {
    const { rows: [row] } = await observer.query<{ count: number }>(
      `select count(*)::int as count from pg_stat_activity
       where application_name = $1 and state = 'active' and wait_event_type = 'Lock'`,
      [db.$client.options.application_name],
    );
    return row?.count;
  };
  const session = () => db.$client.query("select pg_backend_pid() as pid, current_setting('statement_timeout') as timeout")
    .then(({ rows: [row] }) => row);

  try {
    const originalSession = await session();
    const storedLocale = await loadDefaultLocale();
    expect(await session()).toEqual(originalSession);

    const locker = await observer.connect();
    try {
      await locker.query("begin");
      await locker.query("lock table app_setting in access exclusive mode");
      for (let attempt = 1; attempt <= 2; attempt++) {
        const request = currentDefaultLocale();
        const concurrent = currentDefaultLocale();
        await expect.poll(blocked, { timeout: 1_500 }).toBe(1);
        expect(await request).toBe("en");
        expect(await concurrent).toBe("en");

        await expect.poll(() => errors.mock.calls.length, { timeout: 4_000 }).toBe(attempt);
        // SQLSTATE 57014 comes from PostgreSQL, not pg's client-side read timeout.
        expect(errors.mock.calls[attempt - 1]?.[1]).toMatchObject({ code: "57014" });
        expect(await blocked()).toBe(0);
        // The checked-out connection was rolled back and retained its original timeout.
        expect(await session()).toEqual(originalSession);
      }
    } finally {
      try {
        await locker.query("rollback");
      } finally {
        locker.release();
      }
    }

    expect(await currentDefaultLocale()).toBe(storedLocale);
  } finally {
    errors.mockRestore();
    await Promise.all([db.$client.end(), observer.end()]);
  }
}, 15_000);
