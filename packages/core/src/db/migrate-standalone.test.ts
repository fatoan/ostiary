import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";

import {
  normalizeSslMode,
  oauthResourceIdentifiers,
  readMigrationEntries,
  runMigrations,
  seedOAuthResources,
} from "./migrate-standalone.mjs";

const migrationsDir = path.resolve(import.meta.dirname, "migrations");

describe("migrate-standalone", () => {
  it("normalizes aliased sslmodes without touching uselibpqcompat", () => {
    expect(normalizeSslMode("postgresql://u:p@h/db?sslmode=require")).toBe(
      "postgresql://u:p@h/db?sslmode=verify-full",
    );
    expect(normalizeSslMode("postgresql://u:p@h/db?sslmode=require&uselibpqcompat=true")).toBe(
      "postgresql://u:p@h/db?sslmode=require&uselibpqcompat=true",
    );
  });

  it("collects unique oauth resource identifiers", () => {
    expect(
      oauthResourceIdentifiers("https://auth.example.com/", "https://api.example.com, https://auth.example.com"),
    ).toEqual(["https://auth.example.com", "https://api.example.com"]);
  });

  it("applies all migrations through 0018 and stays idempotent on re-run", async () => {
    const entries = readMigrationEntries(migrationsDir);
    expect(entries.length).toBeGreaterThanOrEqual(19);
    expect(entries.at(-1)?.tag).toBe("0018_app_brand_identity");

    const pg = new PGlite();
    const client = {
      async query(text: string, params?: unknown[]) {
        const res = await pg.query<Record<string, unknown>>(text, params);
        return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
      },
    };

    try {
      const first = await runMigrations(client, migrationsDir);
      expect(first.applied).toBe(entries.length);
      expect(first.latest).toBe("0018_app_brand_identity");

      const second = await runMigrations(client, migrationsDir);
      expect(second.applied).toBe(0);
      expect(second.latest).toBe("0018_app_brand_identity");

      const recorded = await pg.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM "drizzle"."__drizzle_migrations"`,
      );
      expect(Number(recorded.rows[0]?.count)).toBe(entries.length);

      await seedOAuthResources(client, "https://auth.example.com", "https://api.example.com");
      await seedOAuthResources(client, "https://auth.example.com", "https://api.example.com");

      const resources = await pg.query<{ identifier: string }>(
        `SELECT identifier FROM oauth_resource ORDER BY identifier`,
      );
      expect(resources.rows.map((r) => r.identifier)).toEqual([
        "https://api.example.com",
        "https://auth.example.com",
      ]);
    } finally {
      await pg.close();
    }
  });
});
