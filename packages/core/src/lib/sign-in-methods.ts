import { changeSignInSettings, readAppSetting, writeAppSetting, type SettingsTransaction } from "@ostiary/core/lib/app-settings";
import { refreshingCache } from "@ostiary/core/lib/refreshing-cache";
import { DEFAULT_SIGN_IN_METHODS, type SignInMethods } from "@ostiary/core/lib/sign-in-method-options";
import { loadSmsProvider, invalidateSmsProvider, writeSmsProvider, type SmsProviderInput } from "@ostiary/core/lib/sms-provider";
import { loadSocialProviders } from "@ostiary/core/lib/social-providers";

import { invalidateWechatPhoneProvider, loadWechatPhoneProvider, writeWechatPhoneProvider, type WechatPhoneProviderInput } from "@ostiary/core/lib/wechat-phone-provider";

const KEY = "sign_in_methods";
export const NO_GLOBAL_SIGN_IN = "noGlobalSignIn";

export async function loadSignInMethods(tx?: SettingsTransaction): Promise<SignInMethods> {
  const value = await readAppSetting(KEY, tx) as Partial<SignInMethods> | null | undefined;
  return {
    password: value?.password !== false,
    passkey: value?.passkey !== false,
    emailOtp: value?.emailOtp !== false,
  };
}

const methodsCache = refreshingCache({
  globalKey: "__ostiarySignInMethods",
  refreshMs: 30_000,
  initial: DEFAULT_SIGN_IN_METHODS,
  load: () => loadSignInMethods(),
  loadError: "Could not load built-in sign-in methods",
});

export const currentSignInMethods = methodsCache.get;

/** Check freshly stored settings in the same transaction as the change, across all providers. */
export async function withAvailableSignIn<T>(change: (tx: SettingsTransaction) => Promise<T>): Promise<T | typeof NO_GLOBAL_SIGN_IN> {
  const none = new Error(NO_GLOBAL_SIGN_IN);
  try {
    return await changeSignInSettings(async (tx) => {
      const result = await change(tx);
      const methods = await loadSignInMethods(tx);
      if (Object.values(methods).some(Boolean) || await loadWechatPhoneProvider(tx) || await loadSmsProvider(tx) || (await loadSocialProviders(tx)).enabled.length > 0) {
        return result;
      }
      throw none;
    });
  } catch (error) {
    if (error === none) return NO_GLOBAL_SIGN_IN;
    throw error;
  }
}

export async function saveSignInMethods(methods: SignInMethods, updatedBy: string | null) {
  const error = await withAvailableSignIn((tx) => writeAppSetting(KEY, methods, updatedBy, tx));
  if (!error) methodsCache.invalidate();
  return error;
}

export async function saveSmsProvider(input: SmsProviderInput, updatedBy: string | null) {
  const error = await withAvailableSignIn((tx) => writeSmsProvider(input, updatedBy, tx));
  if (!error) invalidateSmsProvider();
  return error;
}

export async function saveWechatPhoneProvider(input: WechatPhoneProviderInput, updatedBy: string | null) {
  const error = await withAvailableSignIn((tx) => writeWechatPhoneProvider(input, updatedBy, tx));
  if (!error) invalidateWechatPhoneProvider();
  return error;
}
