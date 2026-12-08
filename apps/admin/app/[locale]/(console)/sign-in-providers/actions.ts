"use server";

import { getFormatter, getTranslations } from "next-intl/server";

import { z } from "zod";

import { adminAction, input, type AdminActor } from "@/lib/admin-action";
import { isSocialProvider, SOCIAL_PROVIDER_META, type SocialProvider } from "@ostiary/core/lib/social-provider-meta";
import {
  deleteSocialProvider,
  invalidateSocialProviders,
  reorderSocialProviders,
  saveSocialProvider,
  type SaveResult,
  type SocialProviderInput,
} from "@ostiary/core/lib/social-providers";
import { NO_GLOBAL_SIGN_IN, saveSignInMethods, saveSmsProvider, withAvailableSignIn } from "@ostiary/core/lib/sign-in-methods";
import type { SignInMethods } from "@ostiary/core/lib/sign-in-method-options";
import { sendTestSms, smsProviderInputSchema, type SmsProviderInput } from "@ostiary/core/lib/sms-provider";
import { normalizeChinaPhone } from "@ostiary/core/lib/phone";
import { saveWechatPhoneProvider as persistWechatPhoneProvider } from "@ostiary/core/lib/sign-in-methods";
import { wechatPhoneProviderInputSchema, type WechatPhoneProviderInput } from "@ostiary/core/lib/wechat-phone-provider";
import type { ActionResult } from "@/lib/action-result";
import { defaultLocaleInputSchema, type DefaultLocaleSetting } from "@ostiary/core/lib/default-locale-options";
import { saveDefaultLocale } from "@ostiary/core/lib/default-locale";
import { loginDisplayInputSchema, type LoginDisplaySettings } from "@ostiary/core/lib/login-display-options";
import { saveLoginDisplaySettings } from "@ostiary/core/lib/login-display";

/*
 * Social sign-in providers (Google, Apple, Microsoft...). Settings live in `social_provider`,
 * secrets encrypted; the auth server picks a change up within 30 seconds, without a restart.
 * Secret values never come back to the browser and never go to the audit log: entries list
 * which fields changed.
 */

function target(id: SocialProvider) {
  return { type: "social_provider", id, label: SOCIAL_PROVIDER_META[id].name };
}

function strings(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object") return {};
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  );
}

/** A refused save, in the admin's language when the core gave a code (Better Auth's errors stay as they are). */
async function saveError(id: SocialProvider, result: Extract<SaveResult, { ok: false }>): Promise<string> {
  if (!result.code) return result.error;
  const t = await getTranslations("admin.pages.signInProviders");
  const format = await getFormatter();
  const label = (key: string) => {
    const translated = `providers.${id}.fields.${key}.label`;
    return t.has(translated) ? t(translated) : (SOCIAL_PROVIDER_META[id].fields.find((f) => f.key === key)?.label ?? key);
  };
  switch (result.code) {
    case "invalidOption":
      return t("errors.invalidOption", {
        field: label(result.field ?? ""),
        options: format.list(result.options ?? [], { type: "disjunction" }),
      });
    case "missingFields":
      return t("errors.missingFields", { fields: format.list((result.fields ?? []).map(label), { type: "unit" }) });
    default:
      return t(`errors.${result.code}`);
  }
}

const saveInput = z.tuple([
      input.id,
      z.object({
        enabled: z.boolean(),
        allowSignUp: z.boolean(),
        oneTap: z.boolean().optional(),
        config: z.record(z.string().max(100), z.string().max(10_000)),
        secrets: z.record(z.string().max(100), z.string().max(10_000).nullable()),
      }),
    ]);

export async function saveProvider(id: string, input: SocialProviderInput): Promise<ActionResult> {
  return adminAction(saveInput, [id, input], ([id, input], actor) => saveProviderRun(id, input, actor));
}

async function saveProviderRun(id: string, input: SocialProviderInput, actor: AdminActor): Promise<ActionResult> {
  const { session, audit } = actor;
  if (!isSocialProvider(id)) return { ok: false, error: (await getTranslations("admin.pages.signInProviders"))("errors.unknownProvider") };
  const secrets = Object.fromEntries(
    Object.entries(input.secrets ?? {}).filter(
      (entry): entry is [string, string | null] => typeof entry[1] === "string" || entry[1] === null,
    ),
  );
  const result = await withAvailableSignIn((tx) => saveSocialProvider(
    id,
    {
      enabled: Boolean(input.enabled),
      allowSignUp: input.allowSignUp !== false,
      oneTap: input.oneTap === true,
      config: strings(input.config),
      secrets,
    },
    session.user.id,
    tx,
  ));
  if (result === NO_GLOBAL_SIGN_IN) return settingsError(result);
  if (!result.ok) return { ok: false, error: await saveError(id, result) };
  invalidateSocialProviders();
  if (result.changed.length) {
    await audit({
      action: result.created ? "social_provider.create" : "social_provider.update",
      target: target(id),
      metadata: { changed: result.changed, enabled: Boolean(input.enabled) },
    });
  }
  return { ok: true };
}

const reorderInput = z.tuple([z.array(z.string().max(100)).max(200)]);

export async function reorderProviders(ids: string[]): Promise<ActionResult> {
  return adminAction(reorderInput, [ids], ([ids], actor) => reorderProvidersRun(ids, actor));
}

async function reorderProvidersRun(ids: string[], actor: AdminActor): Promise<ActionResult> {
  const { session, audit } = actor;
  const order = ids.filter(isSocialProvider).filter((id, i, all) => all.indexOf(id) === i);
  await reorderSocialProviders(order, session.user.id);
  await audit({ action: "social_provider.reorder", metadata: { order } });
  return { ok: true };
}

const providerInput = z.tuple([input.id]);

export async function removeProvider(id: string): Promise<ActionResult> {
  return adminAction(providerInput, [id], ([id], actor) => removeProviderRun(id, actor));
}

async function removeProviderRun(id: string, actor: AdminActor): Promise<ActionResult> {
  const { audit } = actor;
  if (!isSocialProvider(id)) return { ok: false, error: (await getTranslations("admin.pages.signInProviders"))("errors.unknownProvider") };
  const removed = await withAvailableSignIn((tx) => deleteSocialProvider(id, tx));
  if (removed === NO_GLOBAL_SIGN_IN) return settingsError(removed);
  invalidateSocialProviders();
  if (removed) await audit({ action: "social_provider.delete", target: target(id) });
  return { ok: true };
}

async function settingsError(key: string): Promise<{ ok: false; error: string }> {
  const t = await getTranslations("admin.pages.signInProviders.settings");
  return { ok: false, error: t(key) };
}

const methodsInput = z.object({ password: z.boolean(), passkey: z.boolean(), emailOtp: z.boolean() });

export async function saveMethods(methods: SignInMethods): Promise<ActionResult> {
  return adminAction(methodsInput, methods, async (value, { session, audit }) => {
    const error = await saveSignInMethods(value, session.user.id);
    if (error) return settingsError(error);
    await audit({ action: "sign_in_methods.update", metadata: value });
    return { ok: true };
  });
}

export async function saveLoginDisplay(settings: LoginDisplaySettings): Promise<ActionResult> {
  return adminAction(loginDisplayInputSchema, settings, async (value, { session, audit }) => {
    await saveLoginDisplaySettings(value, session.user.id);
    await audit({ action: "login_display.update", metadata: { showSso: value.showSso } });
    return { ok: true };
  });
}

export async function saveDefaultLocaleSetting(settings: DefaultLocaleSetting): Promise<ActionResult> {
  return adminAction(defaultLocaleInputSchema, settings, async (value, { session, audit }) => {
    await saveDefaultLocale(value.defaultLocale, session.user.id);
    await audit({ action: "default_locale.update", metadata: { defaultLocale: value.defaultLocale } });
    return { ok: true };
  });
}

export async function saveSmsSettings(settings: SmsProviderInput): Promise<ActionResult> {
  return adminAction(smsProviderInputSchema, settings, async (value, { session, audit }) => {
    const error = await saveSmsProvider(value, session.user.id);
    if (error) return settingsError(error);
    await audit({ action: "sms_provider.update", metadata: { enabled: value.enabled, allowSignUp: value.allowSignUp } });
    return { ok: true };
  });
}

export async function saveWechatPhoneProvider(settings: WechatPhoneProviderInput): Promise<ActionResult> {
  return adminAction(wechatPhoneProviderInputSchema, settings, async (value, { session, audit }) => {
    const error = await persistWechatPhoneProvider(value, session.user.id);
    if (error) return settingsError(error);
    await audit({ action: "wechat_phone_provider.update", metadata: { enabled: value.enabled, allowSignUp: value.allowSignUp } });
    return { ok: true };
  });
}

export async function testSms(phone: string): Promise<ActionResult> {
  return adminAction(z.string().max(64), phone, async (value, { audit }) => {
    const number = normalizeChinaPhone(value);
    if (!number) return settingsError("invalidPhone");
    try {
      if (!(await sendTestSms(number))) return settingsError("missingSmsFields");
    } catch {
      return settingsError("testFailed");
    }
    await audit({ action: "sms_provider.test" });
    return { ok: true };
  });
}
