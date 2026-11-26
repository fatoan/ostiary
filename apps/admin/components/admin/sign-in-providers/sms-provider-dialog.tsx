"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@ostiary/core/components/ui/badge";
import { Button } from "@ostiary/core/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@ostiary/core/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@ostiary/core/components/ui/field";
import { Input } from "@ostiary/core/components/ui/input";
import { Textarea } from "@ostiary/core/components/ui/textarea";
import type { SmsProviderAdminView } from "@ostiary/core/lib/sms-provider";
import { saveSmsSettings, testSms } from "@/app/[locale]/(console)/sign-in-providers/actions";
import { useAdminAction } from "@/components/admin/common/use-admin-action";

const fields = ["url", "custCode", "spCode", "addSerial", "signatureId"] as const;

function Toggle({ id, label, checked, disabled, onChange }: {
  id: string;
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <input id={id} type="checkbox" role="switch" className="size-4 accent-primary"
        checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
    </div>
  );
}

/**
 * The China Telecom FFCS SMS provider's dialog: gateway fields, the encrypted password, the
 * template, sign-up and enable toggles, and a test message to the saved configuration.
 */
export function SmsProviderDialog({
  open,
  initial,
  onClose,
}: {
  open: boolean;
  initial: SmsProviderAdminView;
  onClose: () => void;
}) {
  const t = useTranslations("admin.pages.signInProviders.settings");
  const tp = useTranslations("admin.pages.signInProviders.panel");
  const tc = useTranslations("admin.common");
  const [settings, setSettings] = React.useState(initial);
  const [password, setPassword] = React.useState("");
  const [phone, setPhone] = React.useState("");
  const { busy: saving, run } = useAdminAction(() => onClose());
  const { busy: testing, run: runTest } = useAdminAction(undefined, { refresh: false });
  const pending = saving || testing;

  function configField(name: keyof SmsProviderAdminView["config"], value: string) {
    setSettings((current) => ({ ...current, config: { ...current.config, [name]: value } }));
  }

  function save(event: React.FormEvent) {
    event.preventDefault();
    void run(async () => {
      const result = await saveSmsSettings({
        enabled: settings.enabled,
        allowSignUp: settings.allowSignUp,
        config: settings.config,
        password,
      });
      if (result.ok && password.trim()) {
        setSettings((current) => ({ ...current, hasPassword: true }));
        setPassword("");
      }
      return result;
    }, tp("saved", { name: t("smsTitle") }));
  }

  function sendTest(event: React.FormEvent) {
    event.preventDefault();
    void runTest(async () => testSms(phone), t("testSent"), t("testFailed"));
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {t("smsTitle")}
            {settings.enabled ? <Badge>{tc("on")}</Badge> : <Badge variant="outline" className="font-normal">{tc("off")}</Badge>}
          </DialogTitle>
          <DialogDescription>{t("smsDescription")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={save}>
          <FieldGroup>
            <Field>
              <Toggle id="sms-enabled" label={t("smsEnabled")} checked={settings.enabled}
                disabled={saving} onChange={(enabled) => setSettings({ ...settings, enabled })} />
            </Field>
            <Field>
              <Toggle id="sms-signup" label={t("smsAllowSignUp")} checked={settings.allowSignUp}
                disabled={saving} onChange={(allowSignUp) => setSettings({ ...settings, allowSignUp })} />
            </Field>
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
          </FieldGroup>
          <DialogFooter className="mt-6">
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
              {tc("cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {saving ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {tc("save")}
            </Button>
          </DialogFooter>
        </form>
        <form className="border-t pt-5" onSubmit={sendTest}>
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
      </DialogContent>
    </Dialog>
  );
}
