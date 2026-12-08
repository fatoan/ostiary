"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { saveDefaultLocaleSetting, saveLoginDisplay, saveMethods } from "@/app/[locale]/(console)/sign-in-providers/actions";
import { useAdminAction } from "@/components/admin/common/use-admin-action";
import { Button } from "@ostiary/core/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@ostiary/core/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@ostiary/core/components/ui/field";
import { Input } from "@ostiary/core/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@ostiary/core/components/ui/select";
import { locales, type AppLocale } from "@ostiary/core/i18n/routing";
import { LOGIN_BUTTON_LABEL_MAX_LENGTH, parseLoginDisplaySettings, type LoginDisplaySettings } from "@ostiary/core/lib/login-display-options";
import type { SignInMethods } from "@ostiary/core/lib/sign-in-method-options";
import { SOCIAL_PROVIDER_META } from "@ostiary/core/lib/social-provider-meta";

const methods = ["password", "passkey", "emailOtp"] as const;

function Toggle({ id, label, checked, onChange }: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <input id={id} type="checkbox" role="switch" className="size-4 accent-primary"
        checked={checked} onChange={(event) => onChange(event.target.checked)} />
    </div>
  );
}

export function BuiltInSignInCard({ initial }: { initial: SignInMethods }) {
  const t = useTranslations("admin.pages.signInProviders.settings");
  const common = useTranslations("admin.common");
  const [value, setValue] = useState(initial);
  const [pending, start] = useTransition();

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("builtInTitle")}</CardTitle>
        <CardDescription>{t("builtInDescription")}</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="space-y-4" onSubmit={(event) => {
          event.preventDefault();
          start(async () => {
            try {
              const result = await saveMethods(value);
              if (result.ok) toast.success(t("saved"));
              else toast.error(result.error);
            } catch {
              toast.error(t("saveFailed"));
            }
          });
        }}>
          <fieldset disabled={pending} className="space-y-4">
            {methods.map((method) => (
              <Toggle key={method} id={`sign-in-${method}`} label={t(method)} checked={value[method]}
                onChange={(checked) => setValue({ ...value, [method]: checked })} />
            ))}
            <Button type="submit" loading={pending}>{common("save")}</Button>
          </fieldset>
        </form>
      </CardContent>
    </Card>
  );
}

export function LoginDisplayCard({ initial }: { initial: LoginDisplaySettings }) {
  const t = useTranslations("admin.pages.signInProviders.loginDisplay");
  const settings = useTranslations("admin.pages.signInProviders.settings");
  const common = useTranslations("admin.common");
  const sso = useTranslations("sso");
  const login = useTranslations("auth.login");
  const wechatPhone = useTranslations("auth.wechatPhone");
  const social = useTranslations("auth.social");
  const [value, setValue] = useState(initial);
  const { busy, run } = useAdminAction();
  const defaultLabels = {
    sms: login("smsCode"),
    wechatPhone: wechatPhone("name"),
    wechat: social("continueWith", { provider: SOCIAL_PROVIDER_META.wechat.name }),
    sso: sso("signInLink"),
  };
  const labelKeys = Object.keys(defaultLabels) as (keyof typeof defaultLabels)[];

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={async (event) => {
          event.preventDefault();
          const saved = await run(() => saveLoginDisplay(value), settings("saved"), settings("saveFailed"));
          if (saved) setValue(parseLoginDisplaySettings(value));
        }}>
          <fieldset disabled={busy} className="space-y-4">
            <Toggle id="login-display-sso" label={t("showSso")} checked={value.showSso}
              onChange={(showSso) => setValue({ ...value, showSso })} />
            <fieldset className="space-y-2" aria-describedby="login-display-labels-hint">
              <legend className="text-sm font-medium">{t("buttonLabels")}</legend>
              <FieldDescription id="login-display-labels-hint">{t("buttonLabelsHint")}</FieldDescription>
              <div className="grid gap-4 sm:grid-cols-2">
                {labelKeys.map((key) => (
                  <Field key={key}>
                    <FieldLabel htmlFor={`login-display-label-${key}`}>{defaultLabels[key]}</FieldLabel>
                    <Input id={`login-display-label-${key}`} maxLength={LOGIN_BUTTON_LABEL_MAX_LENGTH}
                      value={value.buttonLabels[key]}
                      onChange={(event) => setValue({ ...value, buttonLabels: { ...value.buttonLabels, [key]: event.target.value } })} />
                  </Field>
                ))}
              </div>
            </fieldset>
            <Button type="submit" loading={busy}>{common("save")}</Button>
          </fieldset>
        </form>
      </CardContent>
    </Card>
  );
}

export function DefaultLocaleCard({ initial }: { initial: AppLocale }) {
  const t = useTranslations("admin.pages.signInProviders.defaultLocale");
  const localeNames = useTranslations("common.localeNames");
  const common = useTranslations("admin.common");
  const [value, setValue] = useState<AppLocale>(initial);
  const { busy, run } = useAdminAction();

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={async (event) => {
          event.preventDefault();
          await run(() => saveDefaultLocaleSetting({ defaultLocale: value }), t("saved"), t("saveFailed"));
        }}>
          <fieldset disabled={busy} className="space-y-4">
            <Field>
              <FieldLabel htmlFor="default-locale-select">{t("label")}</FieldLabel>
              <Select value={value} onValueChange={(next) => setValue(next as AppLocale)} disabled={busy}>
                <SelectTrigger id="default-locale-select" className="w-full sm:max-w-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {locales.map((loc) => (
                    <SelectItem key={loc} value={loc}>
                      {localeNames(loc)} ({loc})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Button type="submit" loading={busy}>{common("save")}</Button>
          </fieldset>
        </form>
      </CardContent>
    </Card>
  );
}
