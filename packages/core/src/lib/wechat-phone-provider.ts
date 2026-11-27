import { z } from "zod";

import { readAppSetting, writeAppSetting, type SettingsTransaction } from "@ostiary/core/lib/app-settings";
import { env } from "@ostiary/core/lib/env";
import { refreshingCache } from "@ostiary/core/lib/refreshing-cache";
import { openSecret, sealSecret } from "@ostiary/core/lib/secret-box";
import { currentSmsProvider, loadSmsProvider } from "@ostiary/core/lib/sms-provider";

const KEY = "wechat_phone_provider";
const PURPOSE = "wechat-phone-provider";

const storedSchema = z.object({
  enabled: z.boolean().default(false),
  allowSignUp: z.boolean().default(true),
  config: z.object({ appId: z.string().trim().max(128).default("") }).prefault({}),
  secrets: z.string().optional(),
});

export const wechatPhoneProviderInputSchema = storedSchema.omit({ secrets: true }).extend({
  appSecret: z.string().trim().max(1024).optional(),
});
export type WechatPhoneProviderInput = z.input<typeof wechatPhoneProviderInputSchema>;
type StoredProvider = z.output<typeof storedSchema>;
export type WechatPhoneProviderAdminView = Omit<StoredProvider, "secrets"> & { hasAppSecret: boolean };

async function loadStored(tx?: SettingsTransaction): Promise<StoredProvider> {
  return storedSchema.catch(storedSchema.parse({})).parse(await readAppSetting(KEY, tx));
}

function appSecret(sealed?: string): string | null {
  return sealed ? openSecret(sealed, env.BETTER_AUTH_SECRET, PURPOSE) : null;
}

async function loadCredentials(tx?: SettingsTransaction) {
  const settings = await loadStored(tx);
  const secret = appSecret(settings.secrets);
  const { appId } = settings.config;
  if (!settings.enabled || !appId || !secret) return null;
  return { appId, appSecret: secret, allowSignUp: settings.allowSignUp };
}

const cache = refreshingCache({
  globalKey: "__ostiaryWechatPhoneProvider",
  refreshMs: 30_000,
  initial: null,
  load: () => loadCredentials(),
  loadError: "Could not load the WeChat phone provider",
});

export const invalidateWechatPhoneProvider = cache.invalidate;

export async function currentWechatPhoneProvider() {
  const [credentials, sms] = await Promise.all([cache.get(), currentSmsProvider()]);
  return credentials && sms ? { ...credentials, sms } : null;
}

export async function loadWechatPhoneProvider(tx: SettingsTransaction) {
  const credentials = await loadCredentials(tx);
  return credentials && await loadSmsProvider(tx) ? credentials : null;
}

export async function loadWechatPhoneProviderAdminView(): Promise<WechatPhoneProviderAdminView> {
  const { secrets, ...settings } = await loadStored();
  return { ...settings, hasAppSecret: Boolean(appSecret(secrets)) };
}

/** Called under the sign-in settings lock. A blank AppSecret keeps the saved value. */
export async function writeWechatPhoneProvider(input: WechatPhoneProviderInput, actorId: string | null, tx: SettingsTransaction) {
  const { appSecret: replacement, ...fields } = wechatPhoneProviderInputSchema.parse(input);
  const existing = await loadStored(tx);
  const secrets = replacement ? sealSecret(replacement, env.BETTER_AUTH_SECRET, PURPOSE) : existing.secrets;
  if (fields.enabled) {
    if (!fields.config.appId || !appSecret(secrets)) return "missingWechatPhoneFields" as const;
    if (!(await loadSmsProvider(tx))) return "wechatPhoneNeedsSms" as const;
  }
  await writeAppSetting(KEY, { ...fields, secrets }, actorId, tx);
  return null;
}
