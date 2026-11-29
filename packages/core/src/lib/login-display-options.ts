import { z } from "zod";

export const LOGIN_BUTTON_LABEL_MAX_LENGTH = 40;

const buttonLabel = z.string().trim().max(LOGIN_BUTTON_LABEL_MAX_LENGTH).regex(/^[^\p{Cc}\p{Zl}\p{Zp}]*$/u);
const buttonLabels = z.object({
  sms: buttonLabel,
  wechatPhone: buttonLabel,
  wechat: buttonLabel,
  sso: buttonLabel,
});

export const loginDisplayInputSchema = z.object({
  showSso: z.boolean(),
  buttonLabels,
});

export type LoginDisplaySettings = z.infer<typeof loginDisplayInputSchema>;

const storedLabel = buttonLabel.catch("");
const storedSettings = z.object({
  showSso: z.boolean().catch(true),
  buttonLabels: z.object({
    sms: storedLabel,
    wechatPhone: storedLabel,
    wechat: storedLabel,
    sso: storedLabel,
  }).catch({ sms: "", wechatPhone: "", wechat: "", sso: "" }),
});

export function parseLoginDisplaySettings(value: unknown): LoginDisplaySettings {
  return storedSettings.safeParse(value).data ?? storedSettings.parse({});
}

export const DEFAULT_LOGIN_DISPLAY_SETTINGS = parseLoginDisplaySettings(undefined);
