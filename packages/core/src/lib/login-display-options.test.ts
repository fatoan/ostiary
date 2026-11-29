import { describe, expect, it } from "vitest";

import {
  DEFAULT_LOGIN_DISPLAY_SETTINGS,
  LOGIN_BUTTON_LABEL_MAX_LENGTH,
  loginDisplayInputSchema,
  parseLoginDisplaySettings,
} from "@ostiary/core/lib/login-display-options";

const emptyLabels = { sms: "", wechatPhone: "", wechat: "", sso: "" };

describe("sign-in page display settings", () => {
  it.each([undefined, null, {}, { showSso: "false" }])("defaults legacy settings to the existing display (%j)", (value) => {
    expect(parseLoginDisplaySettings(value)).toEqual({ showSso: true, buttonLabels: emptyLabels });
  });

  it("recovers each stored label individually and preserves an explicit off switch", () => {
    expect(parseLoginDisplaySettings({
      showSso: false,
      buttonLabels: { sms: "  短信登录  ", wechatPhone: 42, wechat: "　", sso: "x".repeat(41) },
    })).toEqual({ showSso: false, buttonLabels: { ...emptyLabels, sms: "短信登录" } });
    expect(parseLoginDisplaySettings({ showSso: false }).showSso).toBe(false);
  });

  it("trims server input and keeps display text literal", () => {
    expect(loginDisplayInputSchema.parse({
      showSso: true,
      buttonLabels: { ...emptyLabels, sms: " \t　", wechat: "  <WeChat>  ", sso: "x".repeat(LOGIN_BUTTON_LABEL_MAX_LENGTH) },
    })).toEqual({
      showSso: true,
      buttonLabels: { ...emptyLabels, wechat: "<WeChat>", sso: "x".repeat(LOGIN_BUTTON_LABEL_MAX_LENGTH) },
    });
  });

  it.each(["x".repeat(LOGIN_BUTTON_LABEL_MAX_LENGTH + 1), "first\nsecond", "test\0label", false, null])(
    "rejects invalid label input (%j)", (invalidLabel) => {
      expect(loginDisplayInputSchema.safeParse({
        ...DEFAULT_LOGIN_DISPLAY_SETTINGS,
        buttonLabels: { ...emptyLabels, wechat: invalidLabel },
      }).success).toBe(false);
    },
  );
});
