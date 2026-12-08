import { locales, type AppLocale } from "@ostiary/core/i18n/routing";

/**
 * BCP-47 primary language subtags whose Ostiary locale code differs or needs explicit mapping:
 * - `zh` (Simplified and Traditional Chinese: `zh`, `zh-CN`, `zh-Hans`, `zh-SG`, `zh-TW`, `zh-HK`,
 *   `zh-Hant`, `zh-MO`) -> `cn`, because Ostiary uses `"cn"` (ISO 3166-1 country code, not a
 *   BCP-47 language subtag) for its single Simplified Chinese bundle.
 * - `nb` / `nn` (Norwegian Bokmål / Nynorsk) -> `no`, so Norwegian browsers with `nn-NO` (or
 *   `nb-NO` paired with another supported language) consistently resolve to `no`.
 *
 * All other 18 Ostiary locale codes are standard BCP-47 ISO 639-1 primary language subtags.
 */
const PRIMARY_LANGUAGE_ALIASES: Readonly<Record<string, AppLocale>> = {
  zh: "cn",
  nb: "no",
  nn: "no",
};

const LANGUAGE_TAG_PATTERN = /^[a-z]{1,8}(?:[-_][a-z0-9]{1,8})*$/i;

export function isAppLocale(value: string | undefined): value is AppLocale {
  return value !== undefined && (locales as readonly string[]).includes(value);
}

/**
 * Maps a single BCP-47 language tag (e.g. `zh-CN`, `zh-Hans-CN`, `zh-TW`, `nb-NO`, `fr-CA`) to
 * an Ostiary `AppLocale`, if supported.
 */
export function mapLanguageTagToAppLocale(tag: string): AppLocale | undefined {
  const trimmed = tag.trim();
  if (!LANGUAGE_TAG_PATTERN.test(trimmed)) return undefined;
  const primary = trimmed.toLowerCase().split(/[-_]/)[0];
  if (!primary) return undefined;
  const alias = PRIMARY_LANGUAGE_ALIASES[primary];
  if (alias) return alias;
  return isAppLocale(primary) ? primary : undefined;
}

/**
 * Rewrites non-BCP-47 / aliased language tags inside an `Accept-Language` header (`zh` -> `cn`,
 * `nb`/`nn` -> `no`) while preserving weights (`;q=...`), ordering, and all other tags so
 * `next-intl`'s standard locale negotiation handles them natively.
 */
export function normalizeAcceptLanguageHeader(header: string): string {
  return header
    .split(",")
    .map((entry) => {
      const [rawTag, ...params] = entry.split(";");
      const trimmed = rawTag?.trim() ?? "";
      if (!LANGUAGE_TAG_PATTERN.test(trimmed)) return entry;
      const primary = trimmed.toLowerCase().split(/[-_]/)[0];
      const mapped = primary ? PRIMARY_LANGUAGE_ALIASES[primary] : undefined;
      if (!mapped) return entry;
      const rewrittenTag = rawTag ? rawTag.replace(trimmed, mapped) : mapped;
      return params.length > 0 ? `${rewrittenTag};${params.join(";")}` : rewrittenTag;
    })
    .join(",");
}
