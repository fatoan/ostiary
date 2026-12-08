import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { handleI18nRequest } from "@ostiary/core/i18n/middleware";
import type { AppLocale } from "@ostiary/core/i18n/routing";

function requestFor(path: string, headers: Record<string, string> = {}) {
  return new NextRequest(`https://auth.example.com${path}`, { headers });
}

function redirectPath(path: string, headers: Record<string, string> = {}, defaultLocale?: AppLocale): string | null {
  const response = handleI18nRequest(requestFor(path, headers), defaultLocale);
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
  ])("maps Accept-Language %s to /cn", (acceptLanguage) => {
    expect(redirectPath("/", { "accept-language": acceptLanguage })).toBe("/cn");
    expect(redirectPath("/login?callbackURL=%2Fapp", { "accept-language": acceptLanguage })).toBe(
      "/cn/login?callbackURL=%2Fapp",
    );
  });

  it("maps Norwegian Bokmål and Nynorsk to /no even when English is also accepted", () => {
    expect(redirectPath("/", { "accept-language": "nb-NO,en;q=0.9" })).toBe("/no");
    expect(redirectPath("/", { "accept-language": "nn-NO,en;q=0.9" })).toBe("/no");
    expect(redirectPath("/", { "accept-language": "nn" })).toBe("/no");
  });

  it("respects Accept-Language quality ordering and q=0 exclusions", () => {
    expect(redirectPath("/", { "accept-language": "en-US,en;q=0.9,zh-CN;q=0.8" })).toBe("/en");
    expect(redirectPath("/", { "accept-language": "en-US;q=0.7,zh-CN;q=0.9" })).toBe("/cn");
    expect(redirectPath("/", { "accept-language": "zh-CN;q=0,en;q=0.8" })).toBe("/en");
    expect(redirectPath("/", { "accept-language": "zha,en;q=0.8" })).toBe("/en");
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
  ] as const)("negotiates standard browser tag %s to %s", (acceptLanguage, expected) => {
    expect(redirectPath("/", { "accept-language": acceptLanguage })).toBe(expected);
  });

  it("uses the configured defaultLocale when Accept-Language is missing, wildcard, or unsupported", () => {
    expect(redirectPath("/", {}, "cn")).toBe("/cn");
    expect(redirectPath("/", { "accept-language": "th-TH,th;q=0.9" }, "cn")).toBe("/cn");
    expect(redirectPath("/", { "accept-language": "*" }, "ja")).toBe("/ja");
    expect(redirectPath("/login", { "accept-language": "vi-VN" }, "de")).toBe("/de/login");
  });

  it("prefers browser Accept-Language and NEXT_LOCALE cookie over the configured defaultLocale", () => {
    expect(redirectPath("/", { "accept-language": "fr-FR,fr;q=0.9" }, "cn")).toBe("/fr");
    expect(redirectPath("/", { "accept-language": "zh-CN", cookie: "NEXT_LOCALE=de" }, "ja")).toBe("/de");
    expect(redirectPath("/", { cookie: "NEXT_LOCALE=en" }, "cn")).toBe("/en");
  });

  it("keeps cookie sync accurate for zh-CN visitors and restores original Accept-Language downstream", () => {
    const zhOnCn = requestFor("/cn/login", {
      "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
      "sec-fetch-dest": "document",
      "x-nonce": "nonce-123",
      "content-security-policy": "default-src 'self'",
    });
    const cnRes = handleI18nRequest(zhOnCn, "en");
    expect(cnRes.status).toBe(200);
    expect(cnRes.cookies.get("NEXT_LOCALE")).toBeUndefined();
    expect(cnRes.headers.get("x-middleware-request-accept-language")).toBe("zh-CN,zh;q=0.9,en;q=0.8");
    expect(cnRes.headers.get("x-middleware-request-x-nonce")).toBe("nonce-123");
    expect(cnRes.headers.get("x-middleware-request-content-security-policy")).toBe("default-src 'self'");

    const zhOnEn = requestFor("/en/login", {
      "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
      "sec-fetch-dest": "document",
    });
    const enRes = handleI18nRequest(zhOnEn, "en");
    expect(enRes.status).toBe(200);
    expect(enRes.cookies.get("NEXT_LOCALE")?.value).toBe("en");
  });

  it("does not lock or consume POST request bodies when normalizing Accept-Language", async () => {
    const req = new NextRequest("https://auth.example.com/cn/login", {
      method: "POST",
      headers: { "accept-language": "zh-CN,zh;q=0.9", "content-type": "application/json" },
      body: JSON.stringify({ ok: true }),
    });
    const res = handleI18nRequest(req, "en");
    expect(res.status).toBe(200);
    expect(req.bodyUsed).toBe(false);
    expect(await req.json()).toEqual({ ok: true });
  });
});
