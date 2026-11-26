"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { saveMethods, saveSmsSettings, testSms } from "@/app/[locale]/(console)/sign-in-providers/actions";
import { Button } from "@ostiary/core/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@ostiary/core/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@ostiary/core/components/ui/field";
import { Input } from "@ostiary/core/components/ui/input";
import { Textarea } from "@ostiary/core/components/ui/textarea";
import type { SignInMethods } from "@ostiary/core/lib/sign-in-method-options";
import type { SmsProviderAdminView } from "@ostiary/core/lib/sms-provider";

const methods = ["password", "passkey", "emailOtp"] as const;
const fields = ["url", "custCode", "spCode", "addSerial", "signatureId"] as const;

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

export function SmsProviderCard({ initial }: { initial: SmsProviderAdminView }) {
  const t = useTranslations("admin.pages.signInProviders.settings");
  const common = useTranslations("admin.common");
  const [settings, setSettings] = useState(initial);
  const [password, setPassword] = useState("");
  const [phone, setPhone] = useState("");
  const [saving, save] = useTransition();
  const [testing, test] = useTransition();
  const pending = saving || testing;

  function configField(name: keyof SmsProviderAdminView["config"], value: string) {
    setSettings((current) => ({ ...current, config: { ...current.config, [name]: value } }));
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("smsTitle")}</CardTitle>
        <CardDescription>{t("smsDescription")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <form onSubmit={(event) => {
          event.preventDefault();
          save(async () => {
            try {
              const result = await saveSmsSettings({ enabled: settings.enabled, allowSignUp: settings.allowSignUp, config: settings.config, password });
              if (!result.ok) {
                toast.error(result.error);
                return;
              }
              if (password.trim()) setSettings((current) => ({ ...current, hasPassword: true }));
              setPassword("");
              toast.success(t("saved"));
            } catch {
              toast.error(t("saveFailed"));
            }
          });
        }}>
          <fieldset disabled={pending} className="space-y-4">
            <Toggle id="sms-enabled" label={t("smsEnabled")} checked={settings.enabled}
              onChange={(enabled) => setSettings({ ...settings, enabled })} />
            <Toggle id="sms-signup" label={t("smsAllowSignUp")} checked={settings.allowSignUp}
              onChange={(allowSignUp) => setSettings({ ...settings, allowSignUp })} />
            <div className="grid gap-4 sm:grid-cols-2">
              {fields.map((field) => (
                <Field key={field} className={field === "url" ? "sm:col-span-2" : undefined}>
                  <FieldLabel htmlFor={`sms-${field}`}>{t(field)}</FieldLabel>
                  <Input id={`sms-${field}`} type={field === "url" ? "url" : "text"} value={settings.config[field] ?? ""}
                    onChange={(event) => configField(field, event.target.value)} />
                </Field>
              ))}
              <Field className="sm:col-span-2">
                <FieldLabel htmlFor="sms-password">{t("gatewayPassword")}</FieldLabel>
                <Input id="sms-password" type="password" autoComplete="new-password" value={password}
                  onChange={(event) => setPassword(event.target.value)} />
                {settings.hasPassword && <FieldDescription>{t("keepPassword")}</FieldDescription>}
              </Field>
              <Field className="sm:col-span-2">
                <FieldLabel htmlFor="sms-template">{t("template")}</FieldLabel>
                <Textarea id="sms-template" value={settings.config.template} onChange={(event) => configField("template", event.target.value)} />
                <FieldDescription>{t("templateHint", { code: "{code}", minutes: "{minutes}" })}</FieldDescription>
              </Field>
            </div>
            <Button type="submit" loading={saving}>{common("save")}</Button>
          </fieldset>
        </form>
        <form className="border-t pt-5" onSubmit={(event) => {
          event.preventDefault();
          test(async () => {
            try {
              const result = await testSms(phone);
              if (result.ok) toast.success(t("testSent"));
              else toast.error(result.error);
            } catch {
              toast.error(t("testFailed"));
            }
          });
        }}>
          <Field>
            <FieldLabel htmlFor="sms-test-phone">{t("testPhone")}</FieldLabel>
            <div className="flex flex-wrap gap-2">
              <Input id="sms-test-phone" className="max-w-xs" type="tel" required value={phone}
                disabled={pending} onChange={(event) => setPhone(event.target.value)} />
              <Button type="submit" variant="outline" disabled={pending} loading={testing}>{t("sendTest")}</Button>
            </div>
            <FieldDescription>{t("testHint")}</FieldDescription>
          </Field>
        </form>
      </CardContent>
    </Card>
  );
}
