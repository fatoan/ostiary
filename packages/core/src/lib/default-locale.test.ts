import { beforeEach, describe, expect, it, vi } from "vitest";

const { readAppSettingWithQueryTimeout, writeAppSetting } = vi.hoisted(() => ({
  readAppSettingWithQueryTimeout: vi.fn(),
  writeAppSetting: vi.fn(),
}));

vi.mock("@ostiary/core/lib/app-settings", () => ({
  readAppSettingWithQueryTimeout,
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
    readAppSettingWithQueryTimeout.mockResolvedValueOnce(null);
    expect(await loadDefaultLocale()).toBe("en");
    expect(readAppSettingWithQueryTimeout).toHaveBeenCalledWith("default_locale", 2_000);

    readAppSettingWithQueryTimeout.mockResolvedValueOnce({ defaultLocale: "cn" });
    expect(await loadDefaultLocale()).toBe("cn");
  });

  it("caches currentDefaultLocale and reloads after saveDefaultLocale", async () => {
    const { currentDefaultLocale, saveDefaultLocale } = await loadModule();
    readAppSettingWithQueryTimeout.mockResolvedValueOnce({ defaultLocale: "ja" });
    expect(await currentDefaultLocale()).toBe("ja");
    expect(await currentDefaultLocale()).toBe("ja");
    expect(readAppSettingWithQueryTimeout).toHaveBeenCalledTimes(1);

    writeAppSetting.mockResolvedValueOnce(undefined);
    await saveDefaultLocale("cn", "admin-1");
    expect(writeAppSetting).toHaveBeenCalledWith("default_locale", { defaultLocale: "cn" }, "admin-1");

    readAppSettingWithQueryTimeout.mockResolvedValueOnce({ defaultLocale: "cn" });
    expect(await currentDefaultLocale()).toBe("cn");
    expect(readAppSettingWithQueryTimeout).toHaveBeenCalledTimes(2);
  });

  it("bounds cold and expired cache waits while a single shared query continues", async () => {
    const { currentDefaultLocale } = await loadModule();
    vi.useFakeTimers();
    try {
      readAppSettingWithQueryTimeout.mockImplementationOnce(() => new Promise((resolve) => {
        setTimeout(() => resolve({ defaultLocale: "cn" }), 500);
      }));
      const cold = currentDefaultLocale();
      const concurrent = currentDefaultLocale();
      await vi.advanceTimersByTimeAsync(200);
      expect(await cold).toBe("en");
      expect(await concurrent).toBe("en");
      expect(await currentDefaultLocale()).toBe("en");
      expect(readAppSettingWithQueryTimeout).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(300);
      expect(await currentDefaultLocale()).toBe("cn");

      await vi.advanceTimersByTimeAsync(30_000);
      readAppSettingWithQueryTimeout.mockImplementationOnce(() => new Promise((resolve) => {
        setTimeout(() => resolve({ defaultLocale: "fr" }), 500);
      }));
      const refresh = currentDefaultLocale();
      await vi.advanceTimersByTimeAsync(200);
      expect(await refresh).toBe("cn");
      expect(await currentDefaultLocale()).toBe("cn");
      expect(readAppSettingWithQueryTimeout).toHaveBeenCalledTimes(2);

      await vi.advanceTimersByTimeAsync(300);
      expect(await currentDefaultLocale()).toBe("fr");
    } finally {
      vi.useRealTimers();
    }
  });

  it("falls back to en on an initial DB failure and keeps the last known locale on later failures", async () => {
    const { currentDefaultLocale, invalidateDefaultLocale } = await loadModule();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      readAppSettingWithQueryTimeout.mockRejectedValueOnce(new Error("db down"));
      expect(await currentDefaultLocale()).toBe("en");

      readAppSettingWithQueryTimeout.mockResolvedValueOnce({ defaultLocale: "cn" });
      expect(await currentDefaultLocale()).toBe("cn");

      invalidateDefaultLocale();
      readAppSettingWithQueryTimeout.mockRejectedValueOnce(new Error("db down again"));
      expect(await currentDefaultLocale()).toBe("cn");
    } finally {
      errorSpy.mockRestore();
    }
  });
});
