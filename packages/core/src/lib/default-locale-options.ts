import { z } from "zod";

import { locales, routing, type AppLocale } from "@ostiary/core/i18n/routing";

export const DEFAULT_LOCALE: AppLocale = routing.defaultLocale;

export const defaultLocaleSchema = z.enum(locales);

export const defaultLocaleInputSchema = z.object({
  defaultLocale: defaultLocaleSchema,
});

export type DefaultLocaleSetting = z.infer<typeof defaultLocaleInputSchema>;

const storedSetting = z.object({
  defaultLocale: defaultLocaleSchema.catch(DEFAULT_LOCALE),
});

export function parseDefaultLocale(value: unknown): AppLocale {
  return storedSetting.safeParse(value).data?.defaultLocale ?? DEFAULT_LOCALE;
}
