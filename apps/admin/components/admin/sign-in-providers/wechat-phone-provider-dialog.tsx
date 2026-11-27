"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";

import { saveWechatPhoneProvider } from "@/app/[locale]/(console)/sign-in-providers/actions";
import { useAdminAction } from "@/components/admin/common/use-admin-action";
import { CopyField } from "@/components/admin/sign-in-providers/provider-dialog";
import { Badge } from "@ostiary/core/components/ui/badge";
import { Button } from "@ostiary/core/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@ostiary/core/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@ostiary/core/components/ui/field";
import { Input } from "@ostiary/core/components/ui/input";
import type { WechatPhoneProviderAdminView } from "@ostiary/core/lib/wechat-phone-provider";

export function WechatPhoneProviderDialog({ open, initial, smsAvailable, callbackURL, onClose }: {
  open: boolean;
  initial: WechatPhoneProviderAdminView;
  smsAvailable: boolean;
  callbackURL: string;
  onClose: () => void;
}) {
  const t = useTranslations("admin.pages.signInProviders.settings");
  const tp = useTranslations("admin.pages.signInProviders.panel");
  const tc = useTranslations("admin.common");
  const label = useTranslations("auth.wechatPhone")("name");
  const [enabled, setEnabled] = useState(initial.enabled);
  const [allowSignUp, setAllowSignUp] = useState(initial.allowSignUp);
  const [appId, setAppId] = useState(initial.config.appId);
  const [appSecret, setAppSecret] = useState("");
  const { busy, run } = useAdminAction(onClose);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {label}
            <Badge variant={enabled ? "default" : "outline"}>{tc(enabled ? "on" : "off")}</Badge>
          </DialogTitle>
          <DialogDescription>{t("wechatPhoneDescription")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => {
          event.preventDefault();
          void run(() => saveWechatPhoneProvider({ enabled, allowSignUp, config: { appId }, appSecret }), tp("saved", { name: label }));
        }}>
          <FieldGroup>
            <Field>
              <label className="flex items-center gap-2 text-sm font-medium">
                <input type="checkbox" role="switch" className="size-4 accent-primary" checked={enabled}
                  onChange={(event) => setEnabled(event.target.checked)} disabled={busy || (!smsAvailable && !enabled)} />
                {t("wechatPhoneEnabled")}
              </label>
              {!smsAvailable && <FieldDescription role="status">{t("wechatPhoneNeedsSms")}</FieldDescription>}
            </Field>
            <Field>
              <label className="flex items-center gap-2 text-sm font-medium">
                <input type="checkbox" role="switch" className="size-4 accent-primary" checked={allowSignUp}
                  onChange={(event) => setAllowSignUp(event.target.checked)} disabled={busy} />
                {t("smsAllowSignUp")}
              </label>
            </Field>
            <Field>
              <FieldLabel htmlFor="wechat-phone-app-id">AppID</FieldLabel>
              <Input id="wechat-phone-app-id" value={appId} maxLength={128} required={enabled} disabled={busy}
                onChange={(event) => setAppId(event.target.value)} />
            </Field>
            <Field>
              <FieldLabel htmlFor="wechat-phone-secret">AppSecret</FieldLabel>
              <Input id="wechat-phone-secret" type="password" autoComplete="new-password" value={appSecret}
                maxLength={1024} required={enabled && !initial.hasAppSecret} disabled={busy}
                onChange={(event) => setAppSecret(event.target.value)} />
              {initial.hasAppSecret && <FieldDescription>{t("keepWechatPhoneSecret")}</FieldDescription>}
            </Field>
            {callbackURL && <Field>
              <FieldLabel htmlFor="wechat-phone-callback">{tp("callbackUrl")}</FieldLabel>
              <CopyField id="wechat-phone-callback" value={callbackURL} />
            </Field>}
          </FieldGroup>
          <DialogFooter className="mt-6">
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>{tc("cancel")}</Button>
            <Button type="submit" loading={busy} disabled={busy || (enabled && !smsAvailable)}>{tc("save")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
