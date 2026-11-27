import { cookies } from "next/headers";
import { getTranslations } from "next-intl/server";

import { AuthScreen } from "@/components/auth/auth-screen";
import { SmsCodeSignIn } from "@/components/auth/sms-code-sign-in";
import { Link } from "@/i18n/navigation";
import { Button } from "@ostiary/core/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@ostiary/core/components/ui/card";
import { captchaConfig } from "@ostiary/core/lib/captcha";
import { env } from "@ostiary/core/lib/env";
import { getBaseURL } from "@ostiary/core/lib/url";
import { matchesWechatBrowser, wechatPhoneBrowserCookie, wechatPhoneTicketDetails } from "@ostiary/core/lib/wechat-phone-auth";
import { currentWechatPhoneProvider } from "@ostiary/core/lib/wechat-phone-provider";

export const dynamic = "force-dynamic";

export default async function BindPhonePage({ params, searchParams }: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ ticket?: string | string[] }>;
}) {
  const [{ locale }, { ticket }, cookieStore, provider] = await Promise.all([params, searchParams, cookies(), currentWechatPhoneProvider()]);
  const t = await getTranslations({ locale, namespace: "auth.wechatPhone" });
  const browser = cookieStore.get(wechatPhoneBrowserCookie(env.AUTH_APP_URL ?? getBaseURL()).name)?.value;
  const details = provider && matchesWechatBrowser(ticket) && matchesWechatBrowser(browser)
    ? await wechatPhoneTicketDetails(ticket, browser, provider)
    : null;

  return (
    <AuthScreen locale={locale}>
      {details && typeof ticket === "string" ? (
        <SmsCodeSignIn binding={{ ticket, ...details }} captcha={captchaConfig()} />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>{t("title")}</CardTitle>
            <CardDescription role="alert">{t("expired")}</CardDescription>
            <Button asChild variant="outline" className="mt-3 w-fit"><Link href="/login">{t("retry")}</Link></Button>
          </CardHeader>
        </Card>
      )}
    </AuthScreen>
  );
}
