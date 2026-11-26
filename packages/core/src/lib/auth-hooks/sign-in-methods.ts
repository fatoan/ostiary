import { APIError, type createAuthMiddleware } from "better-auth/api";
import { eq } from "drizzle-orm";

import { db } from "@ostiary/core/db/index";
import { oauthClientBranding, user } from "@ostiary/core/db/schema";
import { isPlatformAdmin } from "@ostiary/core/lib/admin/user-has-admin-role";
import { verifyAppContextToken, verifySignedOAuthQuery } from "@ostiary/core/lib/app-branding/context";
import type { Bag } from "@ostiary/core/lib/auth-hooks/values";
import { env } from "@ostiary/core/lib/env";
import { isPlaceholderEmail, normalizeChinaPhone } from "@ostiary/core/lib/phone";
import { ADMIN_CALLBACK_HEADER, SMS_APP_CONTEXT_HEADER, allowsAdminSignInFallback, isAdminCallback, signInMethod } from "@ostiary/core/lib/sign-in-method-options";
import { currentSignInMethods } from "@ostiary/core/lib/sign-in-methods";
import { currentSmsProvider } from "@ostiary/core/lib/sms-provider";

const SMS_PATHS = new Set(["/phone-number/send-otp", "/phone-number/verify"]);
type Ctx = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];
type SignInContext = Pick<Ctx, "path" | "body" | "headers">;

function disabledMethod() {
  return new APIError("FORBIDDEN", { message: "This sign-in method is disabled.", code: "SIGN_IN_METHOD_DISABLED" });
}

function fallbackContext(ctx: SignInContext) {
  const body = (ctx.body ?? {}) as Bag;
  const callback = ctx.path === "/passkey/verify-authentication" ? ctx.headers?.get(ADMIN_CALLBACK_HEADER) : body.callbackURL;
  return {
    adminCallback: isAdminCallback(callback, env.ADMIN_APP_URL),
    hasAppContext: Boolean(body.oauth_query || ctx.headers?.get(SMS_APP_CONTEXT_HEADER)),
  };
}

export async function guardSignInMethods(ctx: Ctx) {
  const body = (ctx.body ?? {}) as Bag;
  const method = signInMethod(ctx.path);
  if (method && !(await currentSignInMethods())[method]) {
    if (!allowsAdminSignInFallback(ctx.path, fallbackContext(ctx))) throw disabledMethod();
    if (method === "password") {
      // Password sign-in can send a verification link that signs the recipient in. Confirm
      // the stored role before the password endpoint can initiate that flow as well.
      const email = ctx.path === "/sign-in/email";
      const identifier = email ? body.email : body.username;
      if (typeof identifier !== "string") throw disabledMethod();
      const [candidate] = await db.select({ role: user.role }).from(user)
        .where(eq(email ? user.email : user.username, identifier.toLowerCase())).limit(1);
      if (!isPlatformAdmin(candidate?.role)) {
        throw new APIError("UNAUTHORIZED", {
          message: email ? "Invalid email or password" : "Invalid username or password",
          code: email ? "INVALID_EMAIL_OR_PASSWORD" : "INVALID_USERNAME_OR_PASSWORD",
        });
      }
    }
  }
  if (ctx.path === "/sign-up/email" && typeof body.email === "string" && isPlaceholderEmail(body.email)) {
    throw new APIError("BAD_REQUEST", { message: "Use an email address that can receive mail.", code: "INVALID_EMAIL" });
  }
  if (!SMS_PATHS.has(ctx.path)) return;
  const provider = await currentSmsProvider();
  const app = (typeof body.oauth_query === "string" && verifySignedOAuthQuery(new URLSearchParams(body.oauth_query), env.BETTER_AUTH_SECRET)) ||
    verifyAppContextToken(ctx.headers?.get(SMS_APP_CONTEXT_HEADER), env.BETTER_AUTH_SECRET);
  const branding = app && await db.query.oauthClientBranding.findFirst({ columns: { smsSignIn: true }, where: eq(oauthClientBranding.clientId, app.clientId) });
  if (!provider || branding?.smsSignIn === false || isAdminCallback(ctx.headers?.get(ADMIN_CALLBACK_HEADER), env.ADMIN_APP_URL)) {
    throw new APIError("FORBIDDEN", { message: "SMS sign-in is unavailable.", code: "SMS_SIGN_IN_UNAVAILABLE" });
  }
  const phoneNumber = typeof body.phoneNumber === "string" && normalizeChinaPhone(body.phoneNumber);
  if (!phoneNumber) {
    throw new APIError("BAD_REQUEST", { message: "Enter a mainland China mobile number.", code: "INVALID_PHONE_NUMBER" });
  }
  if (body.updatePhoneNumber) {
    throw new APIError("BAD_REQUEST", { message: "Use this endpoint to sign in with SMS.", code: "INVALID_REQUEST" });
  }
  body.phoneNumber = phoneNumber;
}

export async function guardSignInSession(ctx: Ctx, userId: string) {
  const method = signInMethod(ctx.path);
  if (!method || (await currentSignInMethods())[method]) return;
  // An exact Admin origin only allows Better Auth to verify a password or passkey. The supplied
  // callback header/body is caller-controlled, so check the actual authenticated user's role
  // before Better Auth creates a session. OAuth continuations and sign-up get no exception.
  if (!allowsAdminSignInFallback(ctx.path, fallbackContext(ctx))) throw disabledMethod();
  const authenticated = await ctx.context.internalAdapter.findUserById(userId);
  if (!isPlatformAdmin((authenticated as { role?: string | null } | null)?.role)) throw disabledMethod();
}
