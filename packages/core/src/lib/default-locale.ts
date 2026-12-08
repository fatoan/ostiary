import { readAppSettingWithQueryTimeout, writeAppSetting } from "@ostiary/core/lib/app-settings";
import { refreshingCache } from "@ostiary/core/lib/refreshing-cache";
import { DEFAULT_LOCALE, parseDefaultLocale } from "@ostiary/core/lib/default-locale-options";
import type { AppLocale } from "@ostiary/core/i18n/routing";

export {
  DEFAULT_LOCALE,
  defaultLocaleInputSchema,
  defaultLocaleSchema,
  parseDefaultLocale,
  type DefaultLocaleSetting,
} from "@ostiary/core/lib/default-locale-options";

const KEY = "default_locale";
const QUERY_TIMEOUT_MS = 2_000;

export async function loadDefaultLocale(): Promise<AppLocale> {
  return parseDefaultLocale(await readAppSettingWithQueryTimeout(KEY, QUERY_TIMEOUT_MS));
}

/** Each instance reloads at most once every 30 seconds, matching other app settings. */
const defaultLocaleCache = refreshingCache({
  globalKey: "__ostiaryDefaultLocale",
  refreshMs: 30_000,
  // Keep locale redirects responsive while the database connects or refreshes.
  maxWaitMs: 200,
  initial: DEFAULT_LOCALE,
  load: loadDefaultLocale,
  loadError: "Could not load the default language setting",
});

export function currentDefaultLocale(): Promise<AppLocale> {
  return defaultLocaleCache.get();
}

export function invalidateDefaultLocale(): void {
  defaultLocaleCache.invalidate();
}

export async function saveDefaultLocale(defaultLocale: AppLocale, updatedBy: string | null): Promise<void> {
  await writeAppSetting(KEY, { defaultLocale }, updatedBy);
  defaultLocaleCache.invalidate();
}
