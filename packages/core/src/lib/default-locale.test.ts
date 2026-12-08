import { beforeEach, describe, expect, it, vi } from "vitest";

const { readAppSetting, writeAppSetting } = vi.hoisted(() => ({
  readAppSetting: vi.fn(),
  writeAppSetting: vi.fn(),
}));

vi.mock("@ostiary/core/lib/app-settings", () => ({
  readAppSetting,
  writeAppSetting,
}));

async function loadModule() {
  vi.resetModules();
  delete (globalThis as Record<string, unknown>).__ostiaryDefaultLocale;
  return import("@ostiary/core/lib/default-locale");
}

describe("default locale setting", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns en when unset and reads the stored locale when configured", async () => {
    const { loadDefaultLocale } = await loadModule();
    readAppSetting.mockResolvedValueOnce(null);
    expect(await loadDefaultLocale()).toBe("en");
    expect(readAppSetting).toHaveBeenCalledWith("default_locale");

    readAppSetting.mockResolvedValueOnce({ defaultLocale: "cn" });
    expect(await loadDefaultLocale()).toBe("cn");
  });

  it("caches currentDefaultLocale and reloads after saveDefaultLocale", async () => {
    const { currentDefaultLocale, saveDefaultLocale } = await loadModule();
    readAppSetting.mockResolvedValueOnce({ defaultLocale: "ja" });
    expect(await currentDefaultLocale()).toBe("ja");
    expect(await currentDefaultLocale()).toBe("ja");
    expect(readAppSetting).toHaveBeenCalledTimes(1);

    writeAppSetting.mockResolvedValueOnce(undefined);
    await saveDefaultLocale("cn", "admin-1");
    expect(writeAppSetting).toHaveBeenCalledWith("default_locale", { defaultLocale: "cn" }, "admin-1");

    readAppSetting.mockResolvedValueOnce({ defaultLocale: "cn" });
    expect(await currentDefaultLocale()).toBe("cn");
    expect(readAppSetting).toHaveBeenCalledTimes(2);
  });

  it("falls back to en on an initial DB failure and keeps the last known locale on later failures", async () => {
    const { currentDefaultLocale, invalidateDefaultLocale } = await loadModule();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      readAppSetting.mockRejectedValueOnce(new Error("db down"));
      expect(await currentDefaultLocale()).toBe("en");

      readAppSetting.mockResolvedValueOnce({ defaultLocale: "cn" });
      expect(await currentDefaultLocale()).toBe("cn");

      invalidateDefaultLocale();
      readAppSetting.mockRejectedValueOnce(new Error("db down again"));
      expect(await currentDefaultLocale()).toBe("cn");
    } finally {
      errorSpy.mockRestore();
    }
  });
});
