import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import type { GenericEndpointContext } from "@better-auth/core";
import { z } from "zod";

import { routing } from "@ostiary/core/i18n/routing";
import { createAppContextToken, resumeAuthorizePath, verifyAppContext } from "@ostiary/core/lib/app-branding/context";
import { recordAuthEvent } from "@ostiary/core/lib/auth-events";
import { currentDefaultLocale } from "@ostiary/core/lib/default-locale";
import { env } from "@ostiary/core/lib/env";
import { normalizeChinaPhone } from "@ostiary/core/lib/phone";
import { SIGN_IN_CODE_LENGTH } from "@ostiary/core/lib/sign-in-code";
import {
  appAllowsWechatPhone,
  completeWechatPhoneBinding,
  consumeWechatPhoneState,
  fetchWechatPhoneIdentity,
  matchesWechatBrowser,
  newWechatPhoneToken,
  resolveWechatPhoneIdentity,
  sendWechatPhoneCode,
  startWechatPhone,
  wechatPhoneBrowserCookie,
  wechatPhoneCallbackTarget,
  wechatPhoneTicketDetails,
  wechatPhoneToken,
} from "@ostiary/core/lib/wechat-phone-auth";
import { currentWechatPhoneProvider } from "@ostiary/core/lib/wechat-phone-provider";

const privateResponse = { noStore: true };
const phoneBody = z.object({ ticket: wechatPhoneToken, phoneNumber: z.string().max(64) });
const completeBody = phoneBody.extend({ code: z.string().length(SIGN_IN_CODE_LENGTH).regex(/^\d+$/) });
const unavailable = () => new APIError("FORBIDDEN", { code: "WECHAT_PHONE_UNAVAILABLE", message: "WeChat phone sign-in is unavailable." });
const invalidTicket = () => new APIError("BAD_REQUEST", { code: "WECHAT_PHONE_INVALID_TICKET", message: "The binding ticket is invalid or expired." });

async function sessionFor(ctx: GenericEndpointContext, owner: Parameters<typeof setSessionCookie>[1]["user"]) {
  const session = await ctx.context.internalAdapter.createSession(owner.id);
  if (!session) throw new APIError("UNAUTHORIZED", { code: "FAILED_TO_CREATE_SESSION", message: "Could not create the session." });
  await setSessionCookie(ctx, { session, user: owner });
}

export function wechatPhoneEndpoints(baseURL: string) {
  const { name: cookie, secure } = wechatPhoneBrowserCookie(baseURL);
  const ownOrigin = new URL(baseURL).origin;

  function privateHeaders(ctx: GenericEndpointContext) {
    ctx.setHeader("Referrer-Policy", "no-referrer");
  }

  function browserOf(ctx: GenericEndpointContext) {
    const value = ctx.getCookie(cookie);
    return matchesWechatBrowser(value) ? value : null;
  }

  function requirePost(ctx: GenericEndpointContext) {
    privateHeaders(ctx);
    if (ctx.headers?.get("origin") !== ownOrigin) {
      throw new APIError("FORBIDDEN", { code: "INVALID_ORIGIN", message: "Invalid request origin." });
    }
    const browser = browserOf(ctx);
    if (!browser) throw invalidTicket();
    const phone = normalizeChinaPhone(ctx.body.phoneNumber);
    if (!phone) throw new APIError("BAD_REQUEST", { code: "INVALID_PHONE_NUMBER", message: "Enter a mainland China mobile number." });
    return { browser, phone };
  }

  function redirect(ctx: GenericEndpointContext, destination: string) {
    ctx.setHeader("Location", new URL(destination, baseURL).href);
    ctx.setStatus(302);
    return ctx.json(null);
  }

  return {
    id: "ostiary-wechat-phone",
    endpoints: {
      wechatPhoneStart: createAuthEndpoint("/wechat-phone/start", { method: "GET", metadata: privateResponse, requireRequest: true }, async (ctx) => {
        privateHeaders(ctx);
        const provider = await currentWechatPhoneProvider();
        if (!provider) throw unavailable();
        const query = new URL(ctx.request.url).searchParams;
        const requestedLocale = query.get("locale");
        const locale = routing.locales.find((entry) => entry === requestedLocale) ?? (await currentDefaultLocale());
        const app = verifyAppContext(query, env.BETTER_AUTH_SECRET);
        if ((query.has("app") || query.has("sig")) && !app) {
          throw new APIError("BAD_REQUEST", { code: "WECHAT_PHONE_INVALID_CONTEXT", message: "The application sign-in request is invalid." });
        }
        const rawCallback = query.get("callbackURL");
        const next = rawCallback === null ? `/${locale}/dashboard` : wechatPhoneCallbackTarget(rawCallback, baseURL);
        if (!next) throw new APIError("BAD_REQUEST", { code: "WECHAT_PHONE_INVALID_CALLBACK", message: "Invalid sign-in destination." });
        const callback = app ? resumeAuthorizePath(app.authorizeQuery) : next;
        const target = new URL(callback, baseURL);
        const clientId = target.pathname === "/api/auth/oauth2/authorize" ? target.searchParams.get("client_id") : null;
        if (!(await appAllowsWechatPhone(clientId))) throw unavailable();
        const retry = new URL(`/${locale}/login`, baseURL);
        if (rawCallback !== null) retry.searchParams.set("callbackURL", next);
        if (query.get("addAccount") === "1") retry.searchParams.set("addAccount", "1");
        if (app) retry.searchParams.set("app", createAppContextToken(app, env.BETTER_AUTH_SECRET));
        const browser = browserOf(ctx) ?? newWechatPhoneToken();
        ctx.setCookie(cookie, browser, { path: "/", httpOnly: true, secure, sameSite: "lax", maxAge: 21 * 60 });
        const authorization = await startWechatPhone({ appId: provider.appId, locale, callback, clientId, retry: `${retry.pathname}${retry.search}` }, browser, baseURL);
        return redirect(ctx, authorization);
      }),

      wechatPhoneCallback: createAuthEndpoint("/wechat-phone/callback", { method: "GET", metadata: privateResponse, requireRequest: true }, async (ctx) => {
        privateHeaders(ctx);
        const query = new URL(ctx.request.url).searchParams;
        let retry = `/${await currentDefaultLocale()}/login`;
        function fail() {
          const url = new URL(retry, baseURL);
          url.searchParams.set("wechatPhoneError", "callback_failed");
          return redirect(ctx, url.href);
        }
        try {
          const browser = browserOf(ctx);
          const token = query.get("state");
          if (!browser || !matchesWechatBrowser(token)) return fail();
          const state = await consumeWechatPhoneState(token, browser);
          if (!state) return fail();
          retry = state.retry;
          const provider = await currentWechatPhoneProvider();
          const code = query.get("code");
          if (!provider || provider.appId !== state.appId || !code || code.length > 512 || !(await appAllowsWechatPhone(state.clientId))) return fail();
          const identity = await fetchWechatPhoneIdentity(code, provider);
          if (!identity) return fail();
          const result = await resolveWechatPhoneIdentity(state, identity);
          if (result.owner) {
            await sessionFor(ctx, result.owner);
            return redirect(ctx, state.callback);
          }
          return redirect(ctx, `/${state.locale}/bind-phone?ticket=${result.ticket}`);
        } catch {
          return fail();
        }
      }),

      wechatPhoneTicket: createAuthEndpoint("/wechat-phone/ticket", {
        method: "GET", query: z.object({ ticket: wechatPhoneToken }), metadata: privateResponse,
      }, async (ctx) => {
        privateHeaders(ctx);
        const browser = browserOf(ctx);
        const provider = await currentWechatPhoneProvider();
        const details = browser && provider && await wechatPhoneTicketDetails(ctx.query.ticket, browser, provider);
        if (!details) throw invalidTicket();
        return ctx.json(details);
      }),

      wechatPhoneSendCode: createAuthEndpoint("/wechat-phone/send-code", {
        method: "POST", body: phoneBody, metadata: { ...privateResponse, allowedMediaTypes: ["application/json"] },
      }, async (ctx) => {
        const { browser, phone } = requirePost(ctx);
        const provider = await currentWechatPhoneProvider();
        if (!provider) throw unavailable();
        const error = await sendWechatPhoneCode(ctx.body.ticket, browser, phone, provider);
        if (error === "invalidTicket") throw invalidTicket();
        if (error === "deliveryFailed") throw new APIError("BAD_GATEWAY", { code: "SMS_DELIVERY_FAILED", message: "Could not send a verification SMS." });
        if (error === "resendTooSoon") throw new APIError("TOO_MANY_REQUESTS", { code: "WECHAT_PHONE_RESEND_TOO_SOON", message: "Wait before requesting another verification code." });
        return ctx.json({ sent: true });
      }),

      wechatPhoneComplete: createAuthEndpoint("/wechat-phone/complete", {
        method: "POST", body: completeBody, metadata: { ...privateResponse, allowedMediaTypes: ["application/json"] },
      }, async (ctx) => {
        const { browser, phone } = requirePost(ctx);
        const provider = await currentWechatPhoneProvider();
        if (!provider) throw unavailable();
        const result = await completeWechatPhoneBinding(ctx.body.ticket, browser, phone, ctx.body.code, provider);
        if (result.error === "invalidTicket") throw invalidTicket();
        if (result.error === "invalidCode") throw new APIError("BAD_REQUEST", { code: "WECHAT_PHONE_INVALID_CODE", message: "The verification code is invalid or expired." });
        if (result.error === "signUpDisabled") throw new APIError("FORBIDDEN", { code: "WECHAT_PHONE_SIGN_UP_DISABLED", message: "WeChat phone registration is disabled." });
        if (result.error === "bindingConflict") throw new APIError("CONFLICT", { code: "WECHAT_PHONE_BINDING_CONFLICT", message: "The WeChat binding changed. Start again." });
        if (result.error === "accountUnavailable") throw unavailable();
        if (result.created) await recordAuthEvent("sign_up", result.owner.id);
        await sessionFor(ctx, result.owner);
        ctx.setHeader("x-ostiary-wechat-resume", result.callback);
        return ctx.json({ redirectTo: result.callback });
      }),
    },
  } satisfies BetterAuthPlugin;
}
