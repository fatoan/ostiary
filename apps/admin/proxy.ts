import { NextRequest, NextResponse } from "next/server";

import { adminAccess } from "@ostiary/core/lib/admin/admin-access";
import { currentDefaultLocale } from "@ostiary/core/lib/default-locale";
import { env } from "@ostiary/core/lib/env";
import { withCsp } from "@ostiary/core/lib/with-csp";
import { localizedUrl, splitLocalePath } from "@ostiary/core/i18n/locale-path";
import { handleI18nRequest } from "@ostiary/core/i18n/middleware";
import { auth } from "@/lib/auth";

// lib/auth.ts refuses to start without both URLs.
const authAppUrl = env.AUTH_APP_URL!;

/**
 * Sends signed-out visitors to sign in on the auth app, then back to the page they asked for,
 * signed-in non-admins to their account dashboard, and admins without two-factor
 * authentication (when REQUIRE_ADMIN_2FA is on) to its setup there. The (console) layout
 * repeats these checks as a second gate.
 */
async function route(request: NextRequest): Promise<NextResponse> {
  const defaultLocale = await currentDefaultLocale();
  const intlResponse = handleI18nRequest(request, defaultLocale);
  if (intlResponse.status >= 300 && intlResponse.status < 400) {
    return intlResponse;
  }

  const { pathname, search } = request.nextUrl;
  const { locale } = splitLocalePath(pathname, defaultLocale);
  const session = await auth.api.getSession({ headers: request.headers });
  switch (adminAccess(session?.user)) {
    case "signed_out": {
      const back = `${env.ADMIN_APP_URL}${pathname}${search}`;
      return NextResponse.redirect(localizedUrl(authAppUrl, locale, `/login?callbackURL=${encodeURIComponent(back)}`));
    }
    case "not_admin":
      return NextResponse.redirect(localizedUrl(authAppUrl, locale, "/dashboard"));
    case "needs_2fa":
      return NextResponse.redirect(localizedUrl(authAppUrl, locale, "/dashboard#two-factor"));
    case "ok":
      return intlResponse;
  }
}

/** A fresh nonce and the CSP that carries it on every page (packages/core/src/lib/with-csp.ts). */
export const proxy = withCsp(route);

export const config = {
  // Generated icons and metadata files are served as-is (no locale prefix, no sign-in).
  matcher: ["/((?!api|_next|_vercel|icon|apple-icon|manifest|opengraph-image|twitter-image|.*\\..*).*)"],
};
