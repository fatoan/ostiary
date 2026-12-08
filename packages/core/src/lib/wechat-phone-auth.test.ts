import path from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { eq, like } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

vi.mock("@ostiary/core/db/index", async () => {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const schema = await import("@ostiary/core/db/schema");
  const client = new PGlite();
  return { db: drizzle(client, { schema }), client };
});

vi.mock("@ostiary/core/lib/app-settings", async (importOriginal) => {
  const settings = await importOriginal<typeof import("@ostiary/core/lib/app-settings")>();
  // Keep the settings read against PGlite; the pg transaction is exercised separately.
  return { ...settings, readAppSettingWithQueryTimeout: (key: string) => settings.readAppSetting(key) };
});

import * as database from "@ostiary/core/db/index";
import * as schema from "@ostiary/core/db/schema";
import { createAppContextToken, verifyAppContext } from "@ostiary/core/lib/app-branding/context";
import { createAuth } from "@ostiary/core/lib/auth-factory";
import { env } from "@ostiary/core/lib/env";
import { saveSmsProvider, saveWechatPhoneProvider } from "@ostiary/core/lib/sign-in-methods";

const { db } = database;
const pg = (database as unknown as { client: PGlite }).client;
const base = "https://auth.example.test";
const issuer = `${base}/api/auth`;
const endpoint = `${issuer}/wechat-phone`;
const callbackURL = "/cn/dashboard";
const sms = { enabled: true, config: { url: "https://ffcs.example.test/send", custCode: "cust", spCode: "sp", template: "code {code}" }, password: "mock-password" };
const wechat = { enabled: true, config: { appId: "wx-test" }, appSecret: "mock-wechat-secret" };
const codes = new Map<string, string>();
let auth: ReturnType<typeof createAuth>;

beforeAll(async () => {
  await migrate(drizzle(pg), { migrationsFolder: path.resolve(import.meta.dirname, "../db/migrations") });
  auth = createAuth({ baseURL: base, trustedOrigins: [base, "https://admin.example.test"], cookieDomain: ".example.test", enableWechatPhone: true });
  await auth.$context;
  await saveSmsProvider(sms, null);
});
beforeEach(async () => {
  await saveWechatPhoneProvider(wechat, null);
  codes.clear();
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    if (url.href === sms.config.url) {
      const form = new URLSearchParams(String(init?.body));
      expect(form.has("addSerial")).toBe(false);
      codes.set(`+86${form.get("destMobiles")}`, form.get("content")!.slice(5));
      return Response.json({ respCode: "0" });
    }
    expect(url.origin).toBe("https://api.weixin.qq.com");
    expect(init?.redirect).toBe("error");
    if (url.pathname === "/sns/oauth2/access_token") {
      expect(url.searchParams.get("secret")).toBe(wechat.appSecret);
      return Response.json({ openid: url.searchParams.get("code"), access_token: "mock-token", unionid: "mock-unionid" });
    }
    expect(url.pathname).toBe("/sns/userinfo");
    return Response.json({ openid: url.searchParams.get("openid"), nickname: "Test WeChat", headimgurl: "http://thirdwx.qlogo.cn/avatar/0" });
  });
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => pg.close());

function get(route: string, query: Record<string, string>, cookie?: string) {
  return auth.handler(new Request(`${endpoint}/${route}?${new URLSearchParams(query)}`, { headers: cookie ? { cookie } : undefined }));
}

function post(route: string, body: Record<string, string>, cookie: string, origin = base) {
  return auth.handler(new Request(`${endpoint}/${route}`, {
    method: "POST", headers: { "content-type": "application/json", origin, cookie }, body: JSON.stringify(body),
  }));
}

function cookies(response: Response) {
  return response.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
}

async function start(next = callbackURL, query: Record<string, string> = {}) {
  const started = await get("start", { locale: "cn", callbackURL: next, ...query });
  expect(started.status, await started.clone().text()).toBe(302);
  const url = new URL(started.headers.get("location")!);
  expect(url.origin + url.pathname).toBe("https://open.weixin.qq.com/connect/qrconnect");
  expect(url.searchParams.get("redirect_uri")).toBe(`${endpoint}/callback`);
  expect(url.searchParams.get("scope")).toBe("snsapi_login");
  const state = url.searchParams.get("state")!;
  expect(state).toMatch(/^[\w-]{43}$/);
  expect(started.headers.getSetCookie()[0]).toContain("__Host-ostiary.wechat_phone_browser=");
  return { state, cookie: cookies(started) };
}

async function ticketFor(openid: string, next = callbackURL, query: Record<string, string> = {}) {
  const { state, cookie } = await start(next, query);
  const response = await get("callback", { code: openid, state }, cookie);
  const location = new URL(response.headers.get("location")!);
  expect(location.pathname, location.href).toBe("/cn/bind-phone");
  expect(response.status).toBe(302);
  const ticket = location.searchParams.get("ticket")!;
  expect(ticket).toBeTruthy();
  return { ticket, cookie };
}

async function sendCode(flow: { ticket: string; cookie: string }, phone: string) {
  const response = await post("send-code", { ticket: flow.ticket, phoneNumber: phone }, flow.cookie);
  expect(response.status, await response.clone().text()).toBe(200);
  const code = codes.get(phone)!;
  expect(code).toMatch(/^\d{6}$/);
  return code;
}

async function finish(flow: { ticket: string; cookie: string }, phone: string, code: string) {
  return post("complete", { ticket: flow.ticket, phoneNumber: phone, code }, flow.cookie);
}

async function linkedUser(openid: string) {
  const [row] = await db.select().from(schema.account).where(eq(schema.account.accountId, openid));
  return row;
}

it("rejects external, ambiguous and admin callbacks before contacting WeChat", async () => {
  for (const raw of ["https://evil.example.test/", "https://admin.example.test/", "//evil.example.test/", "/\\evil.example.test/", "/path/..//evil.example.test/"]) {
    const response = await get("start", { callbackURL: raw });
    expect(response.status, raw).toBe(400);
    expect(await response.json()).toMatchObject({ code: "WECHAT_PHONE_INVALID_CALLBACK" });
  }
  expect(fetch).not.toHaveBeenCalled();
  await saveWechatPhoneProvider({ ...wechat, enabled: false }, null);
  const disabled = await get("start", {});
  expect(disabled.status).toBe(403);
  expect(await disabled.json()).toMatchObject({ code: "WECHAT_PHONE_UNAVAILABLE" });
});

it("binds state to the browser, rejects replay and expiry, and never creates an account on scan alone", async () => {
  const { state, cookie } = await start();
  const mismatch = await get("callback", { state, code: "delayed" });
  expect(mismatch.headers.get("location")).toContain("wechatPhoneError=callback_failed");
  expect(fetch).not.toHaveBeenCalled();
  const results = await Promise.all([get("callback", { state, code: "delayed" }, cookie), get("callback", { state, code: "delayed" }, cookie)]);
  expect(results.map((result) => result.headers.get("location")?.includes("/bind-phone?")).sort()).toEqual([false, true]);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(await linkedUser("delayed")).toBeUndefined();
  expect(await db.select().from(schema.user)).toEqual([]);
  const ticket = new URL(results.find((result) => result.headers.get("location")?.includes("/bind-phone?"))!.headers.get("location")!).searchParams.get("ticket")!;
  const details = await get("ticket", { ticket }, cookie);
  expect(await details.clone().json()).toMatchObject({ nickname: "Test WeChat", avatar: "https://thirdwx.qlogo.cn/avatar/0" });
  expect(await details.text()).not.toMatch(/mock-token|openid|unionid|mock-wechat-secret/);
  expect((await get("ticket", { ticket })).status).toBe(400);
  await db.update(schema.verification).set({ expiresAt: new Date(0) }).where(like(schema.verification.id, "ostiary:wechat-phone:ticket:%"));
  expect((await get("ticket", { ticket }, cookie)).status).toBe(400);
  const stale = await start();
  await db.update(schema.verification).set({ expiresAt: new Date(0) }).where(like(schema.verification.id, "ostiary:wechat-phone:state:%"));
  expect((await get("callback", { state: stale.state, code: "expired" }, stale.cookie)).headers.get("location")).toContain("wechatPhoneError=callback_failed");
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("creates a verified phone user once, signs in with a shared cookie, and resumes OIDC", async () => {
  const clientId = "wechat-oidc-test";
  const redirectUri = "https://client.example.test/callback";
  await db.insert(schema.oauthClient).values({ id: clientId, clientId, redirectUris: [redirectUri], adminRegistered: true,
    skipConsent: true, tokenEndpointAuthMethod: "none", requirePKCE: true, scopes: ["openid", "email", "profile"] });
  const verifier = "abcdefghijklmnopqrstuvwxyz01234567890123456789";
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const query = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: "code", scope: "openid profile email",
    state: "rp-state", code_challenge_method: "S256", code_challenge: Buffer.from(hash).toString("base64url") });
  const app = createAppContextToken({ clientId, authorizeQuery: query.toString() }, env.BETTER_AUTH_SECRET);
  const flow = await ticketFor("first-openid", callbackURL, { app });
  const details = await get("ticket", { ticket: flow.ticket }, flow.cookie);
  const retry = new URL((await details.json()).retry, base);
  expect(verifyAppContext(retry.searchParams, env.BETTER_AUTH_SECRET)?.clientId).toBe(clientId);
  const phone = "+8613800138000";
  expect((await post("send-code", { ticket: flow.ticket, phoneNumber: phone }, flow.cookie, "https://evil.example.test")).status).toBe(403);
  const code = await sendCode(flow, phone);
  const [done, replay] = await Promise.all([finish(flow, phone, code), finish(flow, phone, code)]).then((responses) => responses.sort((a, b) => a.status - b.status));
  expect(done!.status, await done!.clone().text()).toBe(200);
  expect(replay!.status).toBe(400);
  const session = done!.headers.getSetCookie().find((value) => value.startsWith("__Secure-better-auth.session_token="));
  expect(session).toMatch(/Domain=\.example\.test/i);
  const binding = await linkedUser("first-openid");
  const [owner] = await db.select().from(schema.user).where(eq(schema.user.id, binding!.userId));
  expect(owner).toMatchObject({ phoneNumber: phone, phoneNumberVerified: true, email: "8613800138000@phone.invalid", emailVerified: false, name: "Test WeChat", image: "https://thirdwx.qlogo.cn/avatar/0" });
  const { redirectTo } = await done!.json();
  expect(redirectTo).toBe(`/api/auth/oauth2/authorize?${query}`);
  const authorized = await auth.handler(new Request(new URL(redirectTo, base), { headers: { cookie: cookies(done!) } }));
  const location = authorized.headers.get("location");
  expect(location, await authorized.clone().text()).toContain(redirectUri);
  const authorizationCode = new URL(location!).searchParams.get("code");
  expect(authorizationCode).toBeTruthy();
  const tokenResponse = await auth.handler(new Request(`${issuer}/oauth2/token`, { method: "POST", body: new URLSearchParams({
    grant_type: "authorization_code", code: authorizationCode!, client_id: clientId, redirect_uri: redirectUri, code_verifier: verifier,
  }) }));
  expect(tokenResponse.status, await tokenResponse.clone().text()).toBe(200);
  const tokens = await tokenResponse.json();
  const claims = JSON.parse(Buffer.from(tokens.id_token.split(".")[1], "base64url").toString());
  expect(claims).toMatchObject({ sub: owner!.id, phone_number: phone, phone_number_verified: true, preferred_username: phone });
  expect(claims).not.toHaveProperty("email");
  const userinfo = await auth.handler(new Request(`${issuer}/oauth2/userinfo`, { headers: { authorization: `Bearer ${tokens.access_token}` } }));
  expect(await userinfo.json()).toMatchObject({ sub: owner!.id, phone_number: phone, phone_number_verified: true });
  const scan = await start();
  const direct = await get("callback", { state: scan.state, code: "first-openid" }, scan.cookie);
  expect(direct.headers.get("location")).toBe(`${base}${callbackURL}`);
  expect(cookies(direct)).toContain("better-auth.session_token=");
}, 15_000);

it("links and replaces WeChat for an existing phone while preserving the user and native provider", async () => {
  const id = "existing-phone-user";
  const phone = "+8613900138000";
  await db.insert(schema.user).values({ id, name: "Existing", email: "existing@example.test", phoneNumber: phone });
  await db.insert(schema.account).values({ id: "native-wechat", userId: id, providerId: "wechat", accountId: "new-wechat", updatedAt: new Date() });
  await saveWechatPhoneProvider({ ...wechat, allowSignUp: false }, null);
  for (const openid of ["old-wechat", "new-wechat"]) {
    const flow = await ticketFor(openid);
    const code = await sendCode(flow, phone);
    const done = await finish(flow, phone, code);
    expect(done.status, await done.clone().text()).toBe(200);
  }
  const rows = await db.select().from(schema.account).where(eq(schema.account.userId, id));
  expect(rows.map(({ providerId, accountId }) => [providerId, accountId]).sort()).toEqual([["wechat", "new-wechat"], ["wechat-phone", "new-wechat"]]);
  const [owner] = await db.select().from(schema.user).where(eq(schema.user.id, id));
  expect(owner).toMatchObject({ name: "Existing", email: "existing@example.test", phoneNumberVerified: true });
  const unknown = await ticketFor("unknown-wechat");
  const unregistered = "+8613700138000";
  const rejected = await finish(unknown, unregistered, await sendCode(unknown, unregistered));
  expect(await rejected.json()).toMatchObject({ code: "WECHAT_PHONE_SIGN_UP_DISABLED" });
  expect(await linkedUser("unknown-wechat")).toBeUndefined();
});

it("keeps a pending WeChat identity from being attached to two users concurrently", async () => {
  const first = await ticketFor("racing-wechat");
  const second = await ticketFor("racing-wechat");
  const phones = ["+8613600138000", "+8613500138000"];
  const firstCode = await sendCode(first, phones[0]!);
  const secondCode = await sendCode(second, phones[1]!);
  const results = await Promise.all([finish(first, phones[0]!, firstCode), finish(second, phones[1]!, secondCode)]);
  expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
  const users = await db.select().from(schema.user);
  expect(users.filter((owner) => phones.includes(owner.phoneNumber ?? ""))).toHaveLength(1);
});

it("rejects hidden applications and limits OTP guesses", async () => {
  const clientId = "hidden-wechat";
  await db.insert(schema.oauthClient).values({ id: clientId, clientId, redirectUris: ["https://client.example.test/callback"], adminRegistered: true });
  await db.insert(schema.oauthClientBranding).values({ clientId, wechatPhoneSignIn: false });
  const hidden = await get("start", { callbackURL: `/api/auth/oauth2/authorize?client_id=${clientId}` });
  expect(hidden.status).toBe(403);
  const flow = await ticketFor("otp-guessing");
  const phone = "+8613400138000";
  const code = await sendCode(flow, phone);
  const wrong = code === "000000" ? "000001" : "000000";
  expect((await post("send-code", { ticket: flow.ticket, phoneNumber: phone }, flow.cookie)).status).toBe(429);
  for (const next of [wrong, wrong, wrong, code]) {
    expect(await (await finish(flow, phone, next)).json()).toMatchObject({ code: "WECHAT_PHONE_INVALID_CODE" });
  }
  expect(await linkedUser("otp-guessing")).toBeUndefined();
});

it("uses the existing authenticator challenge for both linked and newly bound sign-ins", async () => {
  const id = "wechat-with-2fa";
  const phone = "+8613300138000";
  await db.insert(schema.user).values({ id, name: "Two-factor test", email: "two-factor@example.test", phoneNumber: phone,
    phoneNumberVerified: true, twoFactorEnabled: true });
  const binding = await ticketFor("two-factor-wechat");
  const completed = await finish(binding, phone, await sendCode(binding, phone));
  expect(completed.status).toBe(200);
  expect(await completed.json()).toMatchObject({ twoFactorRedirect: true });
  expect(completed.headers.get("x-ostiary-wechat-resume")).toBe(callbackURL);
  expect(cookies(completed)).toMatch(/better-auth.two_factor=./);
  expect(cookies(completed)).not.toMatch(/better-auth\.session_token=[^;\s]+/);
  const oauth = await start();
  const direct = await get("callback", { state: oauth.state, code: "two-factor-wechat" }, oauth.cookie);
  expect(direct.status).toBe(302);
  const challenge = new URL(direct.headers.get("location")!);
  expect(challenge.pathname).toBe("/two-factor");
  expect(challenge.searchParams.get("callbackURL")).toBe(callbackURL);
  expect(cookies(direct)).not.toMatch(/better-auth\.session_token=[^;\s]+/);
  expect(await db.select().from(schema.session).where(eq(schema.session.userId, id))).toEqual([]);
});
