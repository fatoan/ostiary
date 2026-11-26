import { z } from "zod";

import { readAppSetting, writeAppSetting, type SettingsTransaction } from "@ostiary/core/lib/app-settings";
import { env } from "@ostiary/core/lib/env";
import { refreshingCache } from "@ostiary/core/lib/refreshing-cache";
import { generateRandomString } from "better-auth/crypto";
import { openSecret, sealSecret } from "@ostiary/core/lib/secret-box";
import { SIGN_IN_CODE_LENGTH, SIGN_IN_CODE_MINUTES } from "@ostiary/core/lib/sign-in-code";
import { formatOtpSmsContent, sendFfcsSms, type FfcsConfig } from "@ostiary/core/sms/ffcs-sms";

const KEY = "sms_provider";
const PURPOSE = "ffcs-sms-provider";
const DEFAULT_TEMPLATE = "【Ostiary】您的验证码是{code}，{minutes}分钟内有效，请勿泄露给他人。";

const configSchema = z.object({
  url: z.string().trim().max(2048).default(""),
  custCode: z.string().trim().max(256).default(""),
  spCode: z.string().trim().max(256).default(""),
  addSerial: z.string().trim().max(256).optional(),
  signatureId: z.string().trim().max(256).optional(),
  template: z.string().trim().max(1000).default(DEFAULT_TEMPLATE).transform((value) => value || DEFAULT_TEMPLATE),
});
const storedSchema = z.object({
  enabled: z.boolean().default(false),
  provider: z.literal("ffcs").default("ffcs"),
  allowSignUp: z.boolean().default(true),
  config: configSchema.prefault({}),
  secrets: z.string().optional(),
});
export const smsProviderInputSchema = storedSchema.omit({ provider: true, secrets: true }).extend({
  password: z.string().max(1024).optional(),
});
export type SmsProviderInput = z.input<typeof smsProviderInputSchema>;
type StoredProvider = z.output<typeof storedSchema>;
export type SmsProviderAdminView = Omit<StoredProvider, "secrets"> & { hasPassword: boolean };
type RuntimeProvider = { allowSignUp: boolean; config: FfcsConfig & { password: string } };

async function loadStored(tx?: SettingsTransaction): Promise<StoredProvider> {
  return storedSchema.catch(storedSchema.parse({})).parse(await readAppSetting(KEY, tx));
}

function readPassword(settings: StoredProvider): string | null {
  return settings.secrets ? openSecret(settings.secrets, env.BETTER_AUTH_SECRET, PURPOSE) : null;
}

function validGatewayURL(value: string): boolean {
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password && !url.hash;
  } catch {
    return false;
  }
}

function runtimeProvider(settings: StoredProvider): RuntimeProvider | null {
  const { url, custCode, spCode } = settings.config;
  const password = readPassword(settings);
  if (!validGatewayURL(url) || !custCode || !spCode || !password) return null;
  return { allowSignUp: settings.allowSignUp, config: { ...settings.config, password } };
}

export async function loadSmsProvider(tx?: SettingsTransaction): Promise<RuntimeProvider | null> {
  const settings = await loadStored(tx);
  return settings.enabled ? runtimeProvider(settings) : null;
}

const smsCache = refreshingCache({
  globalKey: "__ostiarySmsProvider",
  refreshMs: 30_000,
  initial: null,
  load: () => loadSmsProvider(),
  loadError: "Could not load the FFCS SMS provider",
});

export const currentSmsProvider = smsCache.get;
export const invalidateSmsProvider = smsCache.invalidate;

export async function loadSmsProviderAdminView(): Promise<SmsProviderAdminView> {
  const { secrets, ...settings } = await loadStored();
  return { ...settings, hasPassword: Boolean(readPassword({ ...settings, secrets })) };
}

export type SmsSettingsError = "missingSmsFields" | "invalidSmsUrl" | "invalidSmsTemplate";

/** Called under the sign-in settings lock. Leave a blank password to keep the existing ciphertext. */
export async function writeSmsProvider(input: SmsProviderInput, updatedBy: string | null, tx: SettingsTransaction): Promise<SmsSettingsError | null> {
  const { password, ...fields } = smsProviderInputSchema.parse(input);
  const existing = await loadStored(tx);
  const sealed = password?.trim() ? sealSecret(password, env.BETTER_AUTH_SECRET, PURPOSE) : existing.secrets;
  const settings = { ...fields, provider: "ffcs" as const, secrets: sealed };
  if (settings.config.url && !validGatewayURL(settings.config.url)) return "invalidSmsUrl";
  if (!settings.config.template.includes("{code}")) return "invalidSmsTemplate";
  if (settings.enabled && !runtimeProvider(settings)) return "missingSmsFields";
  await writeAppSetting(KEY, settings, updatedBy, tx);
  return null;
}

export async function sendSmsOtp(provider: RuntimeProvider, phone: string, code: string) {
  await sendFfcsSms(provider.config, phone, formatOtpSmsContent(provider.config.template, code, SIGN_IN_CODE_MINUTES));
}

/** Tests the saved configuration, including before it is enabled. The read finishes before HTTP starts. */
export async function sendTestSms(phone: string): Promise<boolean> {
  const provider = runtimeProvider(await loadStored());
  if (!provider) return false;
  await sendSmsOtp(provider, phone, generateRandomString(SIGN_IN_CODE_LENGTH, "0-9"));
  return true;
}
