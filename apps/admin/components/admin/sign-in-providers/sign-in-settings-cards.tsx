"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { saveMethods } from "@/app/[locale]/(console)/sign-in-providers/actions";
import { Button } from "@ostiary/core/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@ostiary/core/components/ui/card";
import { FieldLabel } from "@ostiary/core/components/ui/field";
import type { SignInMethods } from "@ostiary/core/lib/sign-in-method-options";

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
