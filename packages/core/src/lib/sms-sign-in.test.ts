import path from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { hashPassword } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.ADMIN_APP_URL = "http://localhost:3101";
  process.env.REQUIRE_ADMIN_2FA = "false";
});
vi.mock("@ostiary/core/db/index", async () => {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const schema = await import("@ostiary/core/db/schema");
  const client = new PGlite();
  return { db: drizzle(client, { schema }), client };
});

import * as dbModule from "@ostiary/core/db/index";
import * as schema from "@ostiary/core/db/schema";
import { createAuth } from "@ostiary/core/lib/auth-factory";
import { createAppContextToken } from "@ostiary/core/lib/app-branding/context";
import { env } from "@ostiary/core/lib/env";
import { openSecret } from "@ostiary/core/lib/secret-box";
import { DEFAULT_SIGN_IN_METHODS } from "@ostiary/core/lib/sign-in-method-options";
import { currentSignInMethods, saveSignInMethods, saveSmsProvider } from "@ostiary/core/lib/sign-in-methods";
import { currentSmsProvider, loadSmsProviderAdminView } from "@ostiary/core/lib/sms-provider";
import { idTokenIdentityClaims, phoneClaims } from "@ostiary/core/lib/oidc-identity-claims";

const { db } = dbModule;
const pg = (dbModule as unknown as { client: PGlite }).client;
const base = "http://localhost:3100";
const issuer = `${base}/api/auth`;
const adminUrl = env.ADMIN_APP_URL!;
const sms = {
  enabled: true,
  config: { url: "https://gateway.example.test/Sendsms", custCode: "cust", spCode: "sp", template: "code {code}" },
  password: "gateway-password",
};
let auth: ReturnType<typeof createAuth>;

beforeAll(async () => {
  await migrate(drizzle(pg), { migrationsFolder: path.resolve(import.meta.dirname, "../db/migrations") });
  auth = createAuth({ baseURL: base, trustedOrigins: [base, adminUrl] });
  await auth.$context;
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => pg.close());

function post(endpoint: string, body: Record<string, unknown>, init?: HeadersInit) {
  const headers = new Headers(init);
  headers.set("content-type", "application/json");
  headers.set("origin", base);
  return auth.handler(new Request(issuer + endpoint, { method: "POST", headers, body: JSON.stringify(body) }));
}

function sessionCookie(response: Response): string {
  return response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");
}

async function provisionUser(role: string) {
  const id = `test-${role}`;
  const email = `${id}@example.test`;
  const password = "valid-test-password";
  await db.insert(schema.user).values({ id, name: id, email, role, emailVerified: true });
  await db.insert(schema.account).values({ id, userId: id, providerId: "credential", accountId: id, password: await hashPassword(password), updatedAt: new Date() });
  return { email, password };
}

describe("runtime sign-in settings and phone sign-in", () => {
  it("encrypts saved gateway credentials, retains an empty replacement, and refreshes the cache every 30 seconds", async () => {
    expect(await currentSmsProvider()).toBeNull();
    expect(await saveSmsProvider(sms, null)).toBeNull();
    const [row] = await db.select().from(schema.appSetting).where(eq(schema.appSetting.key, "sms_provider"));
    const value = row!.value as { secrets: string };
    expect(JSON.stringify(value)).not.toContain(sms.password);
    expect(openSecret(value.secrets, env.BETTER_AUTH_SECRET, "ffcs-sms-provider")).toBe(sms.password);
    expect(await loadSmsProviderAdminView()).toEqual({ provider: "ffcs", enabled: true, allowSignUp: true, config: sms.config, hasPassword: true });
    expect(await currentSmsProvider()).toMatchObject({ config: { password: sms.password } });
    expect(await saveSmsProvider({ ...sms, password: "" }, null)).toBeNull();
    const [saved] = await db.select().from(schema.appSetting).where(eq(schema.appSetting.key, "sms_provider"));
    expect(saved!.value).toEqual(value);
    const timestamp = Date.now();
    expect(await currentSmsProvider()).not.toBeNull();
    await db.update(schema.appSetting).set({ value: { ...value, enabled: false } }).where(eq(schema.appSetting.key, "sms_provider"));
    const clock = vi.spyOn(Date, "now");
    clock.mockReturnValue(timestamp + 20_000);
    expect(await currentSmsProvider()).not.toBeNull();
    clock.mockReturnValue(timestamp + 31_000);
    expect(await currentSmsProvider()).toBeNull();
    clock.mockRestore();
    expect(await saveSmsProvider(sms, null)).toBeNull();
  });

  it("checks the last global method and limits the admin fallback to existing admin credentials", async () => {
    const disabled = { password: false, passkey: false, emailOtp: false };
    const admin = await provisionUser("admin");
    const user = await provisionUser("user");
    expect(await currentSignInMethods()).toEqual(DEFAULT_SIGN_IN_METHODS);
    expect(await saveSignInMethods(disabled, null)).toBeUndefined();
    try {
      expect(await saveSmsProvider({ ...sms, enabled: false }, null)).toBe("noGlobalSignIn");
      expect((await post("/sign-in/email", admin)).status).toBe(403);
      expect((await post("/sign-in/email", { ...user, callbackURL: `${adminUrl}/console` })).status).toBe(401);
      expect((await post("/sign-in/email", { ...admin, callbackURL: `${adminUrl}/console`, oauth_query: "client_id=another-app" })).status).toBe(403);
      expect((await post("/sign-in/email", { ...admin, callbackURL: `${adminUrl}.example.test` })).status).toBe(403);
      const allowed = await post("/sign-in/email", { ...admin, callbackURL: `${adminUrl}/console` });
      expect(allowed.status, await allowed.clone().text()).toBe(200);
      expect((await post("/email-otp/send-verification-otp", { email: admin.email, type: "sign-in" })).status).toBe(403);
      expect((await post("/passkey/verify-authentication", { response: { id: "arbitrary" } })).status).toBe(403);
      expect((await post("/sign-up/email", { ...admin, name: "Name", callbackURL: `${adminUrl}/console` })).status).toBe(403);
    } finally {
      await saveSignInMethods(DEFAULT_SIGN_IN_METHODS, null);
    }
  });

  it("registers and signs in from a normalized phone, and returns phone claims without the placeholder in both OIDC responses", async () => {
    let code = "";
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      expect(url).toBe(sms.config.url);
      const form = new URLSearchParams(String(init?.body));
      expect(form.get("destMobiles")).toBe("13800138000");
      code = form.get("content")!.split(" ")[1]!;
      // A separate database query completes while the gateway request is still in progress.
      // PGlite serializes queries behind open transactions.
      await db.select({ id: schema.verification.id }).from(schema.verification);
      return Response.json({ respCode: 0 });
    });
    const sent = await post("/phone-number/send-otp", { phoneNumber: "138 0013-8000" });
    expect(sent.status, await sent.clone().text()).toBe(200);
    expect(code).toMatch(/^\d{6}$/);
    const verified = await post("/phone-number/verify", { phoneNumber: "+8613800138000", code });
    expect(verified.status, await verified.clone().text()).toBe(200);
    const [user] = await db.select().from(schema.user).where(eq(schema.user.phoneNumber, "+8613800138000"));
    expect(user).toMatchObject({ email: "8613800138000@phone.invalid", emailVerified: false, phoneNumberVerified: true, role: "user" });
    const adminResponse = await post("/sign-in/email", { email: "test-admin@example.test", password: "valid-test-password" });
    expect(adminResponse.status).toBe(200);
    const redirectUri = "https://client.example.test/callback";
    const client = await auth.api.adminCreateOAuthClient({
      headers: new Headers({ cookie: sessionCookie(adminResponse) }),
      body: { redirect_uris: [redirectUri], token_endpoint_auth_method: "client_secret_post", require_pkce: false, skip_consent: true, scope: "openid profile email phone" },
    });
    const [row] = await db.select().from(schema.oauthClient).where(eq(schema.oauthClient.clientId, client.client_id));
    expect(row).toMatchObject({ requirePKCE: false, tokenEndpointAuthMethod: "client_secret_post" });
    await db.update(schema.oauthClient).set({ adminRegistered: true }).where(eq(schema.oauthClient.clientId, client.client_id));
    const query = new URLSearchParams({ client_id: client.client_id, response_type: "code", redirect_uri: redirectUri, scope: "openid profile email", state: "test-state" });
    const authorized = await auth.handler(new Request(`${issuer}/oauth2/authorize?${query}`, { headers: { cookie: sessionCookie(verified) } }));
    const location = authorized.headers.get("location");
    expect(location, await authorized.clone().text()).toContain(redirectUri);
    const authorizationCode = new URL(location!).searchParams.get("code");
    expect(authorizationCode).toBeTruthy();
    const response = await auth.handler(new Request(`${issuer}/oauth2/token`, {
      method: "POST",
      body: new URLSearchParams({ grant_type: "authorization_code", code: authorizationCode!, client_id: client.client_id, client_secret: client.client_secret!, redirect_uri: redirectUri }),
    }));
    expect(response.status, await response.clone().text()).toBe(200);
    const tokens = await response.json();
    const idToken = JSON.parse(Buffer.from(tokens.id_token.split(".")[1], "base64url").toString("utf8"));
    const identity = { phone_number: "+8613800138000", phone_number_verified: true, preferred_username: "+8613800138000" };
    expect(idToken).toMatchObject(identity);
    expect(idToken).not.toHaveProperty("email");
    const userInfo = await auth.handler(new Request(`${issuer}/oauth2/userinfo`, { headers: { authorization: `Bearer ${tokens.access_token}` } }));
    expect(userInfo.status, await userInfo.clone().text()).toBe(200);
    const claims = await userInfo.json();
    expect(claims).toMatchObject(identity);
    expect(claims).not.toHaveProperty("email");
    expect(claims).not.toHaveProperty("email_verified");
  }, 15_000);

  it("applies provider and application availability to sending and verification", async () => {
    const phoneNumber = "+8613900138000";
    await db.insert(schema.oauthClient).values({ id: "no-sms", clientId: "no-sms", redirectUris: ["https://client.example.test/callback"], adminRegistered: true });
    await db.insert(schema.oauthClientBranding).values({ clientId: "no-sms", smsSignIn: false });
    const context = createAppContextToken({ clientId: "no-sms", authorizeQuery: "client_id=no-sms" }, env.BETTER_AUTH_SECRET);
    const fetch = vi.spyOn(globalThis, "fetch");
    expect((await post("/phone-number/send-otp", { phoneNumber }, { "x-ostiary-app-context": context })).status).toBe(403);
    expect(fetch).not.toHaveBeenCalled();
    await saveSmsProvider({ ...sms, enabled: false }, null);
    try {
      expect((await post("/phone-number/send-otp", { phoneNumber })).status).toBe(403);
      expect((await post("/phone-number/verify", { phoneNumber, code: "123456" })).status).toBe(403);
    } finally {
      await saveSmsProvider(sms, null);
    }
  });

  it("respects the automatic registration toggle after verifying the SMS code", async () => {
    const phoneNumber = "+8613700138000";
    let code = "";
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_, init) => {
      code = new URLSearchParams(String(init?.body)).get("content")!.split(" ")[1]!;
      return Response.json({ respCode: "0" });
    });
    await saveSmsProvider({ ...sms, allowSignUp: false }, null);
    try {
      expect((await post("/phone-number/send-otp", { phoneNumber })).status).toBe(200);
      const verify = await post("/phone-number/verify", { phoneNumber, code });
      expect(verify.status).toBe(403);
      expect(await verify.json()).toMatchObject({ code: "SMS_SIGN_UP_DISABLED" });
      expect(await db.select().from(schema.user).where(eq(schema.user.phoneNumber, phoneNumber))).toEqual([]);
    } finally {
      await saveSmsProvider(sms, null);
    }
  });

  it("includes only verified phone claims in the applicable scopes and respects custom usernames", () => {
    const user = { name: "Test", email: "8613800138000@phone.invalid", username: "custom", phoneNumber: "+8613800138000", phoneNumberVerified: true };
    for (const scope of ["openid", "profile", "phone"]) {
      expect(phoneClaims(user, [scope])).toEqual({ phone_number: user.phoneNumber, phone_number_verified: true, preferred_username: "custom" });
    }
    expect(phoneClaims({ ...user, phoneNumberVerified: false }, ["openid"])).toEqual({});
    expect(idTokenIdentityClaims({ ...user, email: "real@example.test", emailVerified: true }, ["email"]))
      .toEqual({ email: "real@example.test", email_verified: true });
  });
});
