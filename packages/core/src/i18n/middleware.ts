import { match } from "@formatjs/intl-localematcher";
import Negotiator from "negotiator";
import createMiddleware from "next-intl/middleware";
import type { NextRequest, NextResponse } from "next/server";

import { isAppLocale, normalizeAcceptLanguageHeader } from "@ostiary/core/i18n/locale-detection";
import { routing, type AppLocale } from "@ostiary/core/i18n/routing";

const cookieSyncMiddleware = createMiddleware(routing);
const middlewareByLocale = new Map<AppLocale, ReturnType<typeof createMiddleware>>();
const orderedLocales = [...routing.locales].sort((a, b) => b.length - a.length);

/** Let next-intl construct the redirect or rewrite using the already resolved locale. */
function middlewareFor(locale: AppLocale) {
  let middleware = middlewareByLocale.get(locale);
  if (!middleware) {
    middleware = createMiddleware({ ...routing, defaultLocale: locale, localeDetection: false, localeCookie: false });
    middlewareByLocale.set(locale, middleware);
  }
  return middleware;
}

function browserLocale(acceptLanguage: string): AppLocale | undefined {
  if (!acceptLanguage) return undefined;
  const languages = new Negotiator({ headers: { "accept-language": acceptLanguage } }).languages();
  try {
    const locale = match(languages, orderedLocales, "");
    return isAppLocale(locale) ? locale : undefined;
  } catch {
    // Malformed language range, as in next-intl's matcher.
    return undefined;
  }
}

/** Feed normalized headers to cookie sync without consuming the request body. */
function syncLocaleCookie(request: NextRequest, normalized: string, original: string | null): NextResponse {
  if (original === null || normalized === original) return cookieSyncMiddleware(request);

  const headers = new Headers(request.headers);
  headers.set("accept-language", normalized);
  const response = cookieSyncMiddleware(new Proxy(request, {
    get(target, prop) {
      if (prop === "headers") return headers;
      const value = Reflect.get(target, prop);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }));
  if (response.headers.has("x-middleware-request-accept-language")) {
    response.headers.set("x-middleware-request-accept-language", original);
  }
  return response;
}

export async function handleI18nRequest(
  request: NextRequest,
  loadDefaultLocale: () => Promise<AppLocale>,
): Promise<NextResponse> {
  let pathname: string;
  try {
    pathname = decodeURI(request.nextUrl.pathname);
  } catch {
    // Let next-intl forward the invalid path to Next.js without looking up a default.
    return cookieSyncMiddleware(request);
  }
  const hasPrefix = isAppLocale(pathname.split("/").find(Boolean)?.toLowerCase());
  const cookie = request.cookies.get("NEXT_LOCALE")?.value;
  if (isAppLocale(cookie)) {
    return hasPrefix ? cookieSyncMiddleware(request) : middlewareFor(cookie)(request);
  }

  const original = request.headers.get("accept-language");
  const normalized = normalizeAcceptLanguageHeader(original ?? "");
  const preferred = browserLocale(normalized);
  if (!hasPrefix) {
    const locale = preferred ?? await loadDefaultLocale();
    return middlewareFor(locale)(request);
  }

  // The prefixed request after an automatic redirect has the same headers as a direct
  // visit. Without a usable browser or cookie preference, leave both visits cookie-free.
  // The language switcher writes the user's choice through next-intl's client navigation.
  return preferred ? syncLocaleCookie(request, normalized, original) : middlewareFor(routing.defaultLocale)(request);
}
