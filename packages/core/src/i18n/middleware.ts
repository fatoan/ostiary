import createMiddleware from "next-intl/middleware";
import type { NextRequest, NextResponse } from "next/server";

import { normalizeAcceptLanguageHeader } from "@ostiary/core/i18n/locale-detection";
import { routing, type AppLocale } from "@ostiary/core/i18n/routing";

type IntlMiddleware = (request: NextRequest) => NextResponse;

const middlewareByDefaultLocale = new Map<AppLocale, IntlMiddleware>();

function middlewareFor(defaultLocale: AppLocale): IntlMiddleware {
  let middleware = middlewareByDefaultLocale.get(defaultLocale);
  if (!middleware) {
    middleware = createMiddleware({ ...routing, defaultLocale });
    middlewareByDefaultLocale.set(defaultLocale, middleware);
  }
  return middleware;
}

/**
 * Wraps `request` so `next-intl` reads the normalized `Accept-Language` header without touching
 * the request body stream or mutating the incoming `request.headers` (which also carry CSP/nonce
 * headers injected by `withCsp`).
 */
function withNormalizedAcceptLanguage(request: NextRequest, normalizedAcceptLanguage: string): NextRequest {
  const headers = new Headers(request.headers);
  headers.set("accept-language", normalizedAcceptLanguage);
  return new Proxy(request, {
    get(target, prop, receiver) {
      if (prop === "headers") return headers;
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/**
 * Runs `next-intl` middleware with the configured runtime `defaultLocale` and BCP-47 alias
 * normalization (`zh` -> `cn`, `nb`/`nn` -> `no`).
 */
export function handleI18nRequest(
  request: NextRequest,
  defaultLocale: AppLocale = routing.defaultLocale,
): NextResponse {
  const middleware = middlewareFor(defaultLocale);
  const originalAcceptLanguage = request.headers.get("accept-language");
  if (!originalAcceptLanguage) return middleware(request);

  const normalizedAcceptLanguage = normalizeAcceptLanguageHeader(originalAcceptLanguage);
  if (normalizedAcceptLanguage === originalAcceptLanguage) return middleware(request);

  const response = middleware(withNormalizedAcceptLanguage(request, normalizedAcceptLanguage));
  // Preserve the client's original Accept-Language for downstream routes / server components.
  if (response.headers.has("x-middleware-request-accept-language")) {
    response.headers.set("x-middleware-request-accept-language", originalAcceptLanguage);
  }
  return response;
}
