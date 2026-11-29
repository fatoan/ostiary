/**
 * Self-contained production database migrator and OAuth resource seeder for Docker deployments.
 *
 * Uses the exact same schema/table/hash protocol as `drizzle-kit migrate`
 * (`drizzle.__drizzle_migrations`) and the same idempotent `oauth_resource` seed as
 * `packages/core/src/db/seed-resources.ts`, with zero devDependencies (only `pg` and Node built-ins).
 */
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ALIASED_SSL_MODES = new Set(["prefer", "require", "verify-ca"]);
const MIGRATION_LOCK_KEY = 7691234567890;

export function normalizeSslMode(url) {
  const query = url.indexOf("?");
  if (query === -1) return url;
  const params = url.slice(query + 1).split("#")[0].split("&");
  if (params.some((p) => p.split("=")[0].toLowerCase() === "uselibpqcompat")) return url;
  return url.replace(/([?&]sslmode=)([^&#]*)/gi, (match, key, mode) =>
    ALIASED_SSL_MODES.has(mode.toLowerCase()) ? `${key}verify-full` : match,
  );
}

function generateId() {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  return Array.from(randomBytes(32), (byte) => alphabet[byte % alphabet.length]).join("");
}

export function oauthResourceIdentifiers(baseURL, rawAudiences = "") {
  const normalizedBase = baseURL.replace(/\/$/, "");
  const apiAudiences = rawAudiences
    .split(",")
    .map((audience) => audience.trim())
    .filter(Boolean);
  return [...new Set([normalizedBase, ...apiAudiences])];
}

function loadPg() {
  const roots = [
    process.cwd(),
    path.resolve(process.cwd(), "apps/auth"),
    path.resolve(process.cwd(), "packages/core"),
  ];
  const candidates = [];
  for (const root of roots) {
    candidates.push(path.join(root, "node_modules/pg/package.json"));
  }
  // Next.js standalone keeps the pnpm virtual store under node_modules/.pnpm:
  // resolve the pg package inside each store directory directly.
  const pnpmRoot = path.join(process.cwd(), "node_modules/.pnpm");
  try {
    for (const dir of fs.readdirSync(pnpmRoot)) {
      if (dir.startsWith("pg@")) {
        candidates.push(path.join(pnpmRoot, dir, "node_modules/pg/package.json"));
      }
    }
  } catch {
    // No .pnpm layout: skip.
  }
  for (const entry of candidates) {
    try {
      if (!fs.existsSync(entry)) continue;
      const mod = createRequire(entry)(entry.replace(/package\.json$/, ""));
      return mod.default ?? mod;
    } catch {
      // Try the next candidate.
    }
  }
  throw new Error("Could not resolve 'pg' package from standalone runtime");
}

async function connectWithRetry(pg, connectionString) {
  net.setDefaultAutoSelectFamilyAttemptTimeout(2_000);
  for (let attempt = 1; ; attempt++) {
    const client = new pg.Client({
      connectionString: normalizeSslMode(connectionString),
      connectionTimeoutMillis: 15_000,
    });
    try {
      await client.connect();
      return client;
    } catch (error) {
      await client.end().catch(() => {});
      if (attempt >= 5) throw error;
      console.warn(`[migrate] Database connection failed (attempt ${attempt}/5), retrying...`);
      await new Promise((resolve) => setTimeout(resolve, attempt * 1_000));
    }
  }
}

export function readMigrationEntries(migrationsFolder) {
  const journalPath = path.join(migrationsFolder, "meta", "_journal.json");
  if (!fs.existsSync(journalPath)) {
    throw new Error(`Migration journal not found: ${journalPath}`);
  }
  const journal = JSON.parse(fs.readFileSync(journalPath, "utf8"));
  return journal.entries.map((entry) => {
    const sqlPath = path.join(migrationsFolder, `${entry.tag}.sql`);
    const rawSql = fs.readFileSync(sqlPath, "utf8");
    const statements = rawSql
      .split("--> statement-breakpoint")
      .map((s) => s.trim())
      .filter(Boolean);
    const hash = createHash("sha256").update(rawSql).digest("hex");
    return {
      tag: entry.tag,
      when: Number(entry.when),
      hash,
      statements,
    };
  });
}

function resolveMigrationsFolder() {
  if (process.env.MIGRATIONS_DIR) {
    return path.resolve(process.env.MIGRATIONS_DIR);
  }
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(process.cwd(), "migrations"),
    path.resolve(scriptDir, "../migrations"),
    path.resolve(scriptDir, "migrations"),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "meta", "_journal.json"))) {
      return dir;
    }
  }
  throw new Error(`Could not locate Drizzle migrations folder (checked: ${candidates.join(", ")})`);
}

export async function runMigrations(client, migrationsFolder) {
  const entries = readMigrationEntries(migrationsFolder);
  await client.query(`CREATE SCHEMA IF NOT EXISTS "drizzle"`);
  await client.query(`
    CREATE TABLE IF NOT EXISTS "drizzle"."__drizzle_migrations" (
      id SERIAL PRIMARY KEY,
      hash text NOT NULL,
      created_at bigint
    )
  `);

  const { rows } = await client.query(
    `SELECT id, hash, created_at FROM "drizzle"."__drizzle_migrations" ORDER BY created_at DESC LIMIT 1`,
  );
  const lastAppliedAt = rows[0] ? Number(rows[0].created_at) : null;
  const pending = entries.filter((entry) => lastAppliedAt === null || lastAppliedAt < entry.when);

  if (pending.length === 0) {
    const latest = entries[entries.length - 1];
    console.log(
      `[migrate] Database is already up to date (${entries.length} migrations, latest: ${latest?.tag ?? "none"}).`,
    );
    return { applied: 0, total: entries.length, latest: latest?.tag ?? null };
  }

  await client.query("BEGIN");
  try {
    for (const entry of pending) {
      for (const stmt of entry.statements) {
        await client.query(stmt);
      }
      await client.query(
        `INSERT INTO "drizzle"."__drizzle_migrations" ("hash", "created_at") VALUES ($1, $2)`,
        [entry.hash, entry.when],
      );
      console.log(`[migrate] Applied ${entry.tag}`);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }

  const latest = pending[pending.length - 1];
  console.log(`[migrate] Applied ${pending.length} migration(s) (latest: ${latest.tag}).`);
  return { applied: pending.length, total: entries.length, latest: latest.tag };
}

export async function seedOAuthResources(client, baseURL, rawAudiences = "") {
  const { rows } = await client.query(`SELECT to_regclass('public.oauth_resource') AS table_name`);
  if (!rows[0]?.table_name) {
    throw new Error("oauth_resource table not found after migrations");
  }
  const identifiers = oauthResourceIdentifiers(baseURL, rawAudiences);
  for (const identifier of identifiers) {
    const { rowCount } = await client.query(
      `INSERT INTO oauth_resource (id, identifier, name, dpop_bound_access_tokens_required, disabled, policy_version, created_at, updated_at)
       VALUES ($1, $2, $2, false, false, 1, now(), now())
       ON CONFLICT (identifier) DO NOTHING`,
      [generateId(), identifier],
    );
    console.log(`[migrate] oauth_resource ${identifier}: ${rowCount ? "registered" : "already registered"}`);
  }
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required");
  }
  const baseURL = (
    process.env.AUTH_APP_URL ||
    process.env.BETTER_AUTH_URL ||
    `http://localhost:${process.env.PORT || "3000"}`
  ).trim();
  const migrationsFolder = resolveMigrationsFolder();
  const pg = loadPg();
  const client = await connectWithRetry(pg, databaseUrl);
  try {
    await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_KEY]);
    try {
      await runMigrations(client, migrationsFolder);
      await seedOAuthResources(client, baseURL, process.env.OAUTH_API_AUDIENCES ?? "");
    } finally {
      await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_KEY]).catch(() => {});
    }
  } finally {
    await client.end();
  }
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  main().catch((error) => {
    console.error("[migrate] Failed:", error);
    process.exit(1);
  });
}
