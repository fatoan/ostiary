import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

import { handleI18nRequest } from "@ostiary/core/i18n/middleware";
import type { AppLocale } from "@ostiary/core/i18n/routing";

function requestFor(path: string, headers: Record<string, string> = {}) {
  return new NextRequest(`https://auth.example.com${path}`, { headers });
}

async function redirectPath(path: string, headers: Record<string, string> = {}, defaultLocale: AppLocale = "en") {
  const response = await handleI18nRequest(requestFor(path, headers), async () => defaultLocale);
  const location = response.headers.get("location");
  return location ? new URL(location).pathname + new URL(location).search : null;
}

describe("handleI18nRequest", () => {
  it.each([
    "zh",
    "zh-CN",
    "zh-CN,zh;q=0.9,en;q=0.8",
    "zh-Hans",
    "zh-Hans-CN,en-US;q=0.8",
    "zh-SG",
    "zh-TW,zh;q=0.9,en;q=0.8",
    "zh-HK",
    "zh-Hant",
    "zh-MO",
  ])("maps Accept-Language %s to /cn", async (acceptLanguage) => {
    expect(await redirectPath("/", { "accept-language": acceptLanguage })).toBe("/cn");
    expect(await redirectPath("/login?callbackURL=%2Fapp", { "accept-language": acceptLanguage })).toBe(
      "/cn/login?callbackURL=%2Fapp",
    );
  });

  it("maps Norwegian Bokmål and Nynorsk to /no even when English is also accepted", async () => {
    expect(await redirectPath("/", { "accept-language": "nb-NO,en;q=0.9" })).toBe("/no");
    expect(await redirectPath("/", { "accept-language": "nn-NO,en;q=0.9" })).toBe("/no");
    expect(await redirectPath("/", { "accept-language": "nn" })).toBe("/no");
  });

  it("respects Accept-Language quality ordering and q=0 exclusions", async () => {
    expect(await redirectPath("/", { "accept-language": "en-US,en;q=0.9,zh-CN;q=0.8" })).toBe("/en");
    expect(await redirectPath("/", { "accept-language": "en-US;q=0.7,zh-CN;q=0.9" })).toBe("/cn");
    expect(await redirectPath("/", { "accept-language": "zh-CN;q=0,en;q=0.8" })).toBe("/en");
    expect(await redirectPath("/", { "accept-language": "zha,en;q=0.8" })).toBe("/en");
  });

  it.each([
    ["en-US", "/en"],
    ["fr-CA", "/fr"],
    ["zh-CN", "/cn"],
    ["de-DE", "/de"],
    ["es-419", "/es"],
    ["it-IT", "/it"],
    ["pt-BR", "/pt"],
    ["nl-NL", "/nl"],
    ["pl-PL", "/pl"],
    ["ru-RU", "/ru"],
    ["ja-JP", "/ja"],
    ["ko-KR", "/ko"],
    ["ar-SA", "/ar"],
    ["hi-IN", "/hi"],
    ["tr-TR", "/tr"],
    ["sv-SE", "/sv"],
    ["da-DK", "/da"],
    ["nb-NO", "/no"],
    ["fi-FI", "/fi"],
    ["cs-CZ", "/cs"],
  ] as const)("negotiates standard browser tag %s to %s", async (acceptLanguage, expected) => {
    expect(await redirectPath("/", { "accept-language": acceptLanguage })).toBe(expected);
  });

  it("uses the configured defaultLocale when Accept-Language is missing, wildcard, or unsupported", async () => {
    expect(await redirectPath("/", {}, "cn")).toBe("/cn");
    expect(await redirectPath("/", { "accept-language": "th-TH,th;q=0.9" }, "cn")).toBe("/cn");
    expect(await redirectPath("/", { "accept-language": "*" }, "ja")).toBe("/ja");
    expect(await redirectPath("/login", { "accept-language": "vi-VN" }, "de")).toBe("/de/login");
  });

  it("prefers browser Accept-Language and NEXT_LOCALE cookie over the configured defaultLocale", async () => {
    expect(await redirectPath("/", { "accept-language": "fr-FR,fr;q=0.9" }, "cn")).toBe("/fr");
    expect(await redirectPath("/", { "accept-language": "zh-CN", cookie: "NEXT_LOCALE=de" }, "ja")).toBe("/de");
    expect(await redirectPath("/", { cookie: "NEXT_LOCALE=en" }, "cn")).toBe("/en");
  });

  it.each([
    ["fr-FR,*;q=0.1", "/fr"],
    ["*,fr-FR;q=0.2", "/fr"],
    ["fr-FR;q=0.2,*;q=0.9,de-DE;q=0.8", "/de"],
    ["*,zh-TW;q=0.2", "/cn"],
    ["fr-FR;q=0,*;q=0.1", "/ja"],
  ])("negotiates concrete languages before the wildcard in %s", async (header, expected) => {
    expect(await redirectPath("/", { "accept-language": header }, "ja")).toBe(expected);
  });

  it.each([undefined, "*", "th-TH", "th-TH,*;q=0.1"])(
    "keeps fallback visits cookie-free with Accept-Language %s",
    async (header) => {
      const headers: Record<string, string> = { "sec-fetch-dest": "document" };
      if (header !== undefined) headers["accept-language"] = header;
      const loadDefaultLocale = vi.fn<() => Promise<AppLocale>>().mockResolvedValueOnce("en").mockResolvedValueOnce("cn");

      for (const locale of ["en", "cn"]) {
        const redirect = await handleI18nRequest(requestFor("/login", headers), loadDefaultLocale);
        expect(redirect.headers.get("location")).toBe(`https://auth.example.com/${locale}/login`);
        expect(redirect.headers.has("set-cookie")).toBe(false);

        const landing = await handleI18nRequest(requestFor(`/${locale}/login`, headers), loadDefaultLocale);
        expect(landing.status).toBe(200);
        expect(landing.headers.has("set-cookie")).toBe(false);
      }
      expect(loadDefaultLocale).toHaveBeenCalledTimes(2);
    },
  );

  it("never waits for the default when the URL, cookie, or browser provides a locale", async () => {
    const loadDefaultLocale = vi.fn(() => Promise.reject(new Error("unexpected default lookup")));
    const explicit = await handleI18nRequest(requestFor("/cn/bind-phone"), loadDefaultLocale);
    expect(explicit.status).toBe(200);
    expect(explicit.headers.get("x-middleware-request-x-next-intl-locale")).toBe("cn");

    const cookie = await handleI18nRequest(requestFor("/", { cookie: "NEXT_LOCALE=de" }), loadDefaultLocale);
    expect(cookie.headers.get("location")).toBe("https://auth.example.com/de");
    expect(cookie.headers.has("set-cookie")).toBe(false);

    const language = await handleI18nRequest(requestFor("/", { "accept-language": "fr-FR,*;q=0.1" }), loadDefaultLocale);
    expect(language.headers.get("location")).toBe("https://auth.example.com/fr");
    expect(language.headers.has("set-cookie")).toBe(false);
    expect(loadDefaultLocale).not.toHaveBeenCalled();
  });

  it("lets an explicit URL override an existing preference without loading the default", async () => {
    const loadDefaultLocale = vi.fn(() => Promise.reject(new Error("unexpected default lookup")));
    const response = await handleI18nRequest(requestFor("/cn/login", {
      cookie: "NEXT_LOCALE=de",
      "sec-fetch-dest": "document",
    }), loadDefaultLocale);
    expect(response.cookies.get("NEXT_LOCALE")?.value).toBe("cn");
    expect(loadDefaultLocale).not.toHaveBeenCalled();
  });

  it("keeps cookie sync accurate for zh-CN visitors and restores original Accept-Language downstream", async () => {
    const zhOnCn = requestFor("/cn/login", {
      "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
      "sec-fetch-dest": "document",
      "x-nonce": "nonce-123",
      "content-security-policy": "default-src 'self'",
    });
    const cnRes = await handleI18nRequest(zhOnCn, async () => "en");
    expect(cnRes.status).toBe(200);
    expect(cnRes.cookies.get("NEXT_LOCALE")).toBeUndefined();
    expect(cnRes.headers.get("x-middleware-request-accept-language")).toBe("zh-CN,zh;q=0.9,en;q=0.8");
    expect(cnRes.headers.get("x-middleware-request-x-nonce")).toBe("nonce-123");
    expect(cnRes.headers.get("x-middleware-request-content-security-policy")).toBe("default-src 'self'");

    const zhOnEn = requestFor("/en/login", {
      "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
      "sec-fetch-dest": "document",
    });
    const enRes = await handleI18nRequest(zhOnEn, async () => "en");
    expect(enRes.status).toBe(200);
    expect(enRes.cookies.get("NEXT_LOCALE")?.value).toBe("en");
  });

  it("does not lock or consume POST request bodies when normalizing Accept-Language", async () => {
    const req = new NextRequest("https://auth.example.com/cn/login", {
      method: "POST",
      headers: { "accept-language": "zh-CN,zh;q=0.9", "content-type": "application/json" },
      body: JSON.stringify({ ok: true }),
    });
    const res = await handleI18nRequest(req, async () => "en");
    expect(res.status).toBe(200);
    expect(req.bodyUsed).toBe(false);
    expect(await req.json()).toEqual({ ok: true });
  });
});
