import { describe, expect, it } from "vitest";

import {
  isAppLocale,
  mapLanguageTagToAppLocale,
  normalizeAcceptLanguageHeader,
} from "@ostiary/core/i18n/locale-detection";
import { locales } from "@ostiary/core/i18n/routing";

describe("isAppLocale", () => {
  it("accepts all 20 configured locales and rejects unknown values", () => {
    for (const locale of locales) {
      expect(isAppLocale(locale)).toBe(true);
    }
    expect(isAppLocale("zh")).toBe(false);
    expect(isAppLocale("zh-CN")).toBe(false);
    expect(isAppLocale("nb")).toBe(false);
    expect(isAppLocale("")).toBe(false);
    expect(isAppLocale(undefined)).toBe(false);
  });
});

describe("mapLanguageTagToAppLocale", () => {
  it.each([
    "zh",
    "zh-CN",
    "zh-Hans",
    "zh-Hans-CN",
    "zh-SG",
    "zh_CN",
    "ZH-CN",
    "zh-TW",
    "zh-HK",
    "zh-Hant",
    "zh-Hant-TW",
    "zh-MO",
  ])("maps Chinese tag %s to cn", (tag) => {
    expect(mapLanguageTagToAppLocale(tag)).toBe("cn");
  });

  it.each(["no", "nb", "nb-NO", "nn", "nn-NO", "NB_NO"])("maps Norwegian tag %s to no", (tag) => {
    expect(mapLanguageTagToAppLocale(tag)).toBe("no");
  });

  it.each([
    ["en-US", "en"],
    ["en-GB", "en"],
    ["fr-CA", "fr"],
    ["de-AT", "de"],
    ["es-419", "es"],
    ["it-CH", "it"],
    ["pt-BR", "pt"],
    ["nl-BE", "nl"],
    ["pl-PL", "pl"],
    ["ru-RU", "ru"],
    ["ja-JP", "ja"],
    ["ko-KR", "ko"],
    ["ar-SA", "ar"],
    ["hi-IN", "hi"],
    ["tr-TR", "tr"],
    ["sv-SE", "sv"],
    ["da-DK", "da"],
    ["fi-FI", "fi"],
    ["cs-CZ", "cs"],
  ] as const)("maps standard BCP-47 tag %s to %s", (tag, expected) => {
    expect(mapLanguageTagToAppLocale(tag)).toBe(expected);
  });

  it.each(["zha", "zha-CN", "uk-UA", "xx-YY", "*", "", "zh/cn", "en us"])(
    "returns undefined for unsupported or malformed tag %j",
    (tag) => {
      expect(mapLanguageTagToAppLocale(tag)).toBeUndefined();
    },
  );
});

describe("normalizeAcceptLanguageHeader", () => {
  it("rewrites zh, nb, and nn tags while preserving weights and order", () => {
    expect(normalizeAcceptLanguageHeader("zh-CN,zh;q=0.9,en;q=0.8")).toBe("cn,cn;q=0.9,en;q=0.8");
    expect(normalizeAcceptLanguageHeader("en-US;q=0.7, zh-Hans-CN;q=0.9, zh-TW;q=0.8")).toBe(
      "en-US;q=0.7, cn;q=0.9, cn;q=0.8",
    );
    expect(normalizeAcceptLanguageHeader("nn-NO, nb-NO;q=0.9, en;q=0.8")).toBe("no, no;q=0.9, en;q=0.8");
    expect(normalizeAcceptLanguageHeader("zh_CN; q=0.9, en; q=0.5")).toBe("cn; q=0.9, en; q=0.5");
  });

  it("leaves concrete language ranges untouched and removes wildcards before matching", () => {
    expect(normalizeAcceptLanguageHeader("en-US,en;q=0.9,fr-CA;q=0.8")).toBe("en-US,en;q=0.9,fr-CA;q=0.8");
    expect(normalizeAcceptLanguageHeader("zha, uk-UA;q=0.8, *;q=0.1")).toBe("zha, uk-UA;q=0.8");
    expect(normalizeAcceptLanguageHeader("*;q=0.9,fr-FR;q=0.8,*,zh-Hans;q=0.7")).toBe("fr-FR;q=0.8,cn;q=0.7");
    expect(normalizeAcceptLanguageHeader("*")).toBe("");
  });
});
