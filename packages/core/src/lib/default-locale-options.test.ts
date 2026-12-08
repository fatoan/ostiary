import { describe, expect, it } from "vitest";

import { locales } from "@ostiary/core/i18n/routing";
import {
  DEFAULT_LOCALE,
  defaultLocaleInputSchema,
  parseDefaultLocale,
} from "@ostiary/core/lib/default-locale-options";

describe("default locale options", () => {
  it("parses every supported locale and falls back to en for unset or invalid values", () => {
    for (const locale of locales) {
      expect(parseDefaultLocale({ defaultLocale: locale })).toBe(locale);
    }
    expect(parseDefaultLocale(undefined)).toBe(DEFAULT_LOCALE);
    expect(parseDefaultLocale(null)).toBe(DEFAULT_LOCALE);
    expect(parseDefaultLocale({})).toBe(DEFAULT_LOCALE);
    expect(parseDefaultLocale("cn")).toBe(DEFAULT_LOCALE);
    expect(parseDefaultLocale({ defaultLocale: "zh-CN" })).toBe(DEFAULT_LOCALE);
    expect(parseDefaultLocale({ defaultLocale: "xx" })).toBe(DEFAULT_LOCALE);
  });

  it("validates admin input strictly against the 20 supported locales", () => {
    for (const locale of locales) {
      expect(defaultLocaleInputSchema.parse({ defaultLocale: locale })).toEqual({ defaultLocale: locale });
    }
    for (const invalid of ["zh", "zh-CN", "nb", "", "xx", null, undefined, 42]) {
      expect(defaultLocaleInputSchema.safeParse({ defaultLocale: invalid }).success).toBe(false);
    }
  });
});
