import { AuthFormFallback } from "@/components/auth/auth-form-fallback";
import { AuthScreen } from "@/components/auth/auth-screen";
import { captchaConfig } from "@ostiary/core/lib/captcha";
import { env } from "@ostiary/core/lib/env";
import { currentLoginDisplaySettings } from "@ostiary/core/lib/login-display";
import { DEFAULT_LOGIN_DISPLAY_SETTINGS } from "@ostiary/core/lib/login-display-options";
import { isAdminCallback } from "@ostiary/core/lib/sign-in-method-options";
import { currentSignInMethods } from "@ostiary/core/lib/sign-in-methods";
import { currentSmsProvider } from "@ostiary/core/lib/sms-provider";
import { currentWechatPhoneProvider } from "@ostiary/core/lib/wechat-phone-provider";
import { Suspense } from "react";

import { LoginForm } from "@/components/auth/login-form";
import { authScreenApp } from "@/lib/app-context";
import { appLinkOf, appShowsProvider, appSocialProviders } from "@/lib/app-links";
import { enabledSocialProviders, googleOneTap } from "@ostiary/core/lib/social-providers";

// Providers enabled from the admin console are read at request time.
export const dynamic = "force-dynamic";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  const query = await searchParams;
  const [app, providers, methods, sms, wechatPhone] = await Promise.all([authScreenApp(query), enabledSocialProviders(), currentSignInMethods(), currentSmsProvider(), currentWechatPhoneProvider()]);
  const admin = !app && isAdminCallback(query.callbackURL, env.ADMIN_APP_URL);
  // An app whose branding hides Google also gets no One Tap prompt.
  const [oneTap, loginDisplay] = await Promise.all([
    appShowsProvider(app, "google") ? googleOneTap() : null,
    admin ? DEFAULT_LOGIN_DISPLAY_SETTINGS : currentLoginDisplaySettings(),
  ]);

  return (
    <AuthScreen locale={locale} app={app} appIntent="signIn">
      <Suspense fallback={<AuthFormFallback />}>
        <LoginForm
          socialProviders={appSocialProviders(providers, app)}
          captcha={captchaConfig()}
          oneTap={oneTap}
          appLink={appLinkOf(app)}
          methods={admin ? { ...methods, password: true, passkey: true } : methods}
          smsEnabled={!admin && Boolean(sms) && app?.smsSignIn !== false}
          wechatPhoneEnabled={!admin && Boolean(wechatPhone) && app?.wechatPhoneSignIn !== false}
          loginDisplay={loginDisplay}
          admin={admin}
          adminAppUrl={env.ADMIN_APP_URL ?? null}
        />
      </Suspense>
    </AuthScreen>
  );
}
