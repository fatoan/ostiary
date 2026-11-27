import path from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@ostiary/core/db/index", async () => {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const schema = await import("@ostiary/core/db/schema");
  const client = new PGlite();
  return { db: drizzle(client, { schema }), client };
});

import * as database from "@ostiary/core/db/index";
import { appSetting } from "@ostiary/core/db/schema";
import { env } from "@ostiary/core/lib/env";
import { openSecret } from "@ostiary/core/lib/secret-box";
import { DEFAULT_SIGN_IN_METHODS } from "@ostiary/core/lib/sign-in-method-options";
import { saveSignInMethods, saveSmsProvider, saveWechatPhoneProvider } from "@ostiary/core/lib/sign-in-methods";
import { invalidateSmsProvider } from "@ostiary/core/lib/sms-provider";
import { currentWechatPhoneProvider, invalidateWechatPhoneProvider, loadWechatPhoneProviderAdminView } from "@ostiary/core/lib/wechat-phone-provider";

const { db } = database;
const pg = (database as unknown as { client: PGlite }).client;
const wechat = { enabled: true, config: { appId: "wx-test" }, appSecret: "fake-app-secret" };
const sms = { enabled: true, config: { url: "https://ffcs.example.test/send", custCode: "cust", spCode: "sp" }, password: "fake-ffcs-password" };

beforeAll(() => migrate(drizzle(pg), { migrationsFolder: path.resolve(import.meta.dirname, "../db/migrations") }));
beforeEach(async () => {
  await db.delete(appSetting);
  invalidateSmsProvider();
  invalidateWechatPhoneProvider();
});
afterAll(() => pg.close());

async function storedWechat() {
  const [row] = await db.select().from(appSetting).where(eq(appSetting.key, "wechat_phone_provider"));
  return row?.value as { enabled: boolean; secrets: string };
}

describe("WeChat phone provider settings", () => {
  it("requires enabled SMS with a decryptable password and complete WeChat credentials", async () => {
    expect(await saveWechatPhoneProvider({ ...wechat, appSecret: "" }, null)).toBe("missingWechatPhoneFields");
    expect(await saveWechatPhoneProvider(wechat, null)).toBe("wechatPhoneNeedsSms");
    expect(await saveSmsProvider(sms, null)).toBeNull();
    const [savedSms] = await db.select().from(appSetting).where(eq(appSetting.key, "sms_provider"));
    await db.update(appSetting).set({ value: { ...(savedSms!.value as object), secrets: "broken" } }).where(eq(appSetting.key, "sms_provider"));
    expect(await saveWechatPhoneProvider(wechat, null)).toBe("wechatPhoneNeedsSms");
    expect(await saveSmsProvider(sms, null)).toBeNull();
    expect(await saveWechatPhoneProvider(wechat, null)).toBeNull();
  });

  it("encrypts the AppSecret, preserves it on blank saves, and refreshes the runtime cache", async () => {
    expect(await currentWechatPhoneProvider()).toBeNull();
    await saveSmsProvider(sms, null);
    expect(await saveWechatPhoneProvider(wechat, null)).toBeNull();
    const saved = await storedWechat();
    expect(JSON.stringify(saved)).not.toContain(wechat.appSecret);
    expect(openSecret(saved.secrets, env.BETTER_AUTH_SECRET, "wechat-phone-provider")).toBe(wechat.appSecret);
    expect(await loadWechatPhoneProviderAdminView()).toEqual({ enabled: true, allowSignUp: true, config: wechat.config, hasAppSecret: true });
    expect(await saveWechatPhoneProvider({ ...wechat, appSecret: " " }, null)).toBeNull();
    expect(await storedWechat()).toEqual(saved);
    const now = Date.now();
    expect(await currentWechatPhoneProvider()).toMatchObject({ appSecret: wechat.appSecret });
    await db.update(appSetting).set({ value: { ...saved, enabled: false } }).where(eq(appSetting.key, "wechat_phone_provider"));
    const clock = vi.spyOn(Date, "now");
    try {
      clock.mockReturnValue(now + 20_000);
      expect(await currentWechatPhoneProvider()).not.toBeNull();
      clock.mockReturnValue(now + 31_000);
      expect(await currentWechatPhoneProvider()).toBeNull();
    } finally {
      clock.mockRestore();
    }
  });

  it("does not count a WeChat configuration whose SMS dependency would be disabled", async () => {
    await saveSmsProvider(sms, null);
    await saveWechatPhoneProvider(wechat, null);
    expect(await saveSignInMethods({ password: false, passkey: false, emailOtp: false }, null)).toBeUndefined();
    expect(await saveSmsProvider({ ...sms, enabled: false }, null)).toBe("noGlobalSignIn");
    expect(await currentWechatPhoneProvider()).not.toBeNull();
    await saveSignInMethods(DEFAULT_SIGN_IN_METHODS, null);
    expect(await saveSmsProvider({ ...sms, enabled: false }, null)).toBeNull();
    expect(await currentWechatPhoneProvider()).toBeNull();
    expect((await storedWechat()).enabled).toBe(true);
  });
});
