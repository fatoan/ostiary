import { afterEach, describe, expect, it, vi } from "vitest";

import { buildFfcsForm, ffcsAccepted, formatFfcsTimestamp, sendFfcsSms } from "@ostiary/core/sms/ffcs-sms";

const config = {
  url: "https://gateway.example.test/Sendsms", custCode: "C1", spCode: "SP1",
  password: "密钥", signatureId: "S1", addSerial: "09", template: "{code}",
};

afterEach(() => vi.restoreAllMocks());

describe("China Telecom FFCS", () => {
  it("signs the UTF-8 fields in TreeMap order and keeps the password out of the form", () => {
    const form = buildFfcsForm(config, "+86 138-0013-8000", "验证码 012345", "2026-11-2712:34:56");
    expect(form.get("sign")).toBe("7C7070682820EE6AF1AC35D28250ED40");
    expect(form.get("addSerial")).toBe("09");
    expect(form.get("destMobiles")).toBe("13800138000");
    expect(form.has("password")).toBe(false);
    expect(formatFfcsTimestamp(new Date("2026-11-26T20:34:56Z"))).toBe("2026-11-2704:34:56");
  });

  it("omits addSerial from both the signature and POST form when empty or undefined", () => {
    const withEmpty = buildFfcsForm({ ...config, addSerial: "" }, "13800138000", "验证码 012345", "2026-11-2712:34:56");
    const withUndefined = buildFfcsForm({ ...config, addSerial: undefined }, "13800138000", "验证码 012345", "2026-11-2712:34:56");
    const withNonEmpty = buildFfcsForm(config, "13800138000", "验证码 012345", "2026-11-2712:34:56");
    for (const form of [withEmpty, withUndefined]) {
      expect(form.has("addSerial")).toBe(false);
      expect(form.toString()).not.toContain("addSerial=");
    }
    expect(withEmpty.get("sign")).toBe(withUndefined.get("sign"));
    expect(withEmpty.get("sign")).not.toBe(withNonEmpty.get("sign"));
  });

  it.each([['{"respCode":"0"}', true], ['{"respCode":0}', true], ['{"respCode":false}', false], ['{"respCode":"00"}', false], ['{"code":0}', false], ["OK", false], ["null", false]])("interprets %s as %s", (body, expected) => {
    expect(ffcsAccepted(body)).toBe(expected);
  });

  it("posts form-encoded fields and logs only the HTTP status on rejection", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response('{"respCode":"3","message":"secret phone code"}', { status: 200 }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(sendFfcsSms(config, "13800138000", "验证码 012345")).rejects.toThrow("FFCS SMS gateway did not accept");
    expect(fetch).toHaveBeenCalledWith(config.url, expect.objectContaining({ method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" } }));
    expect(warn).toHaveBeenCalledWith("FFCS SMS delivery failed", { status: 200 });
  });
});
