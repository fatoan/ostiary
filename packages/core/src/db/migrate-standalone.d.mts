export type MigrationEntry = {
  tag: string;
  when: number;
  hash: string;
  statements: string[];
};

export type QueryResult = {
  rows: Record<string, unknown>[];
  rowCount?: number | null;
};

export type QueryClient = {
  query(text: string, params?: unknown[]): Promise<QueryResult>;
};

export function normalizeSslMode(url: string): string;
export function oauthResourceIdentifiers(baseURL: string, rawAudiences?: string): string[];
export function readMigrationEntries(migrationsFolder: string): MigrationEntry[];
export function runMigrations(
  client: QueryClient,
  migrationsFolder: string,
): Promise<{ applied: number; total: number; latest: string | null }>;
export function seedOAuthResources(
  client: QueryClient,
  baseURL: string,
  rawAudiences?: string,
): Promise<void>;
