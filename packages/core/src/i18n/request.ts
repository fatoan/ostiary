import { hasLocale } from "next-intl";
import { getRequestConfig } from "next-intl/server";

import { APP_TIME_ZONE } from "@ostiary/core/i18n/constants";
import { routing } from "@ostiary/core/i18n/routing";
import { currentDefaultLocale } from "@ostiary/core/lib/default-locale";

export default getRequestConfig(async ({ requestLocale }) => {
  const requested = await requestLocale;
  const locale = hasLocale(routing.locales, requested)
    ? requested
    : await currentDefaultLocale();

  return {
    locale,
    timeZone: APP_TIME_ZONE,
    messages: (await import(`../../messages/${locale}.json`)).default,
  };
});
